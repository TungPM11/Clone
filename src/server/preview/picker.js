// Element picker of the visual editor, served on the preview origin. Idle until
// the app turns editing on. It only ever talks to the app that framed the page.
(() => {
  const script = document.currentScript;
  const appOrigin = script?.dataset.appOrigin;
  if (!appOrigin || window.parent === window) {
    return;
  }
  const hashes = JSON.parse(script.dataset.hashes || "{}");
  const ATTR = "data-hpt-loc";
  const BLOCKED = [
    "click",
    "dblclick",
    "submit",
    "mousedown",
    "mouseup",
    "pointerdown",
    "pointerup",
  ];
  const MAX_LAYERS = 2000;
  const MAX_TEXT = 2000;

  let enabled = false;
  let selected = null; // { loc, index }
  let pending = { changes: [], css: [] };
  let touched = new Map(); // element -> { style, texts }
  let themeNames = [];
  let observer = null;
  let frame = 0;
  let placing = 0;
  let markers = []; // the user's comments: { loc, index, tag, text, comment }
  let markerBoxes = [];
  let hoverBox = null;
  let selectBox = null;
  let chip = null;
  let dropLine = null;
  let drag = null; // { element, drop: { element, after } | null }
  let dragged = false;
  let moved = []; // [element, parent, nextSibling] to put back

  const send = (message) => window.parent.postMessage(message, appOrigin);
  const byLoc = (loc) => [
    ...document.querySelectorAll(`[${ATTR}="${CSS.escape(loc)}"]`),
  ];
  const selectedElement = () =>
    selected ? (byLoc(selected.loc)[selected.index] ?? null) : null;

  const canvas = document.createElement("canvas");
  canvas.width = 1;
  canvas.height = 1;
  const paint = canvas.getContext("2d", { willReadFrequently: true });
  /** Any CSS colour (oklch included) as #rrggbb, or "transparent". */
  const toHex = (color) => {
    paint.clearRect(0, 0, 1, 1);
    paint.fillStyle = "#000000";
    paint.fillStyle = color;
    paint.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = paint.getImageData(0, 0, 1, 1).data;
    if (a === 0) {
      return "transparent";
    }
    return `#${[r, g, b].map((n) => n.toString(16).padStart(2, "0")).join("")}`;
  };

  const round = (number, digits = 2) => Number(number.toFixed(digits));
  const px = (value) => `${round(Number.parseFloat(value) || 0)}px`;

  const textNodes = (element) =>
    [...element.childNodes].filter((node) => node.nodeType === Node.TEXT_NODE);

  /** The text of a text-only element, as the page first rendered it. */
  const originalText = (element) => {
    if (element.firstElementChild) {
      return null;
    }
    const texts = touched.get(element)?.texts;
    const value = texts ? texts.join("") : element.textContent;
    return value.length > MAX_TEXT ? null : value;
  };

  const familyOf = (value) => {
    const family = value.toLowerCase();
    if (/mono|courier|consolas/.test(family)) {
      return "mono";
    }
    return /(^|[^-])serif|georgia|times/.test(family) ? "serif" : "sans";
  };

  const stylesOf = (element) => {
    const css = getComputedStyle(element);
    const size = Number.parseFloat(css.fontSize) || 16;
    const styles = {
      fontFamily: familyOf(css.fontFamily),
      fontSize: px(css.fontSize),
      fontWeight: css.fontWeight,
      fontStyle: css.fontStyle,
      lineHeight:
        css.lineHeight === "normal"
          ? "1.5"
          : String(round((Number.parseFloat(css.lineHeight) || size) / size)),
      letterSpacing: `${round((Number.parseFloat(css.letterSpacing) || 0) / size, 3)}em`,
      textAlign:
        { start: "left", end: "right" }[css.textAlign] ?? css.textAlign,
      textTransform: css.textTransform,
      textDecoration: css.textDecorationLine,
      color: toHex(css.color),
      backgroundColor: toHex(css.backgroundColor),
      display: css.display,
      width: px(css.width),
      height: px(css.height),
      borderColor: toHex(css.borderTopColor),
      borderStyle: css.borderTopStyle,
      borderWidth: px(css.borderTopWidth),
      opacity: String(round(Number(css.opacity) * 100, 0)),
      borderRadius: px(css.borderTopLeftRadius),
      boxShadow: css.boxShadow === "none" ? "none" : "custom",
    };
    for (const side of ["Top", "Right", "Bottom", "Left"]) {
      styles[`margin${side}`] = px(css[`margin${side}`]);
      styles[`padding${side}`] = px(css[`padding${side}`]);
    }
    return styles;
  };

  const rectOf = (element) => {
    const { top, left, width, height } = element.getBoundingClientRect();
    return { top, left, width, height };
  };

  const sendSelected = () => {
    const element = selectedElement();
    if (!element) {
      selected = null;
      send({ type: "hpt-edit:selected", element: null });
      return;
    }
    send({
      type: "hpt-edit:selected",
      element: {
        loc: selected.loc,
        index: selected.index,
        tag: element.localName,
        text: originalText(element),
        count: byLoc(selected.loc).length,
        styles: stylesOf(element),
        rect: rectOf(element),
      },
    });
  };

  const sendLayers = () => {
    let count = 0;
    const seen = new Map();
    const visit = (element, into) => {
      const loc = element.getAttribute(ATTR);
      let children = into;
      if (loc && count < MAX_LAYERS) {
        count += 1;
        const index = seen.get(loc) ?? 0;
        seen.set(loc, index + 1);
        const node = { loc, index, tag: element.localName, children: [] };
        into.push(node);
        children = node.children;
      }
      for (const child of element.children) {
        visit(child, children);
      }
    };
    const tree = [];
    visit(document.body, tree);
    send({ type: "hpt-edit:layers", tree });
  };

  /** Theme variables declared by the page's stylesheets. */
  const collectTheme = () => {
    const names = new Set();
    const visit = (rules) => {
      for (const rule of rules) {
        if (rule.style && /:root|:host/.test(rule.selectorText ?? "")) {
          for (const name of rule.style) {
            if (/^--((color|text|tracking)-[a-z0-9-]+|spacing)$/.test(name)) {
              names.add(name);
            }
          }
        }
        if (rule.cssRules) {
          visit(rule.cssRules);
        }
      }
    };
    for (const sheet of document.styleSheets) {
      try {
        visit(sheet.cssRules);
      } catch {
        // a sheet the page may not read
      }
    }
    // `--text-xl--line-height` and friends are not editable on their own.
    themeNames = [...names].filter((name) => !name.slice(2).includes("--"));
  };

  const sendTheme = () => {
    const css = getComputedStyle(document.documentElement);
    const variables = themeNames
      .sort()
      .slice(0, 200)
      .map((name) => {
        const value = css.getPropertyValue(name).trim();
        return {
          name,
          value: name.startsWith("--color-") ? toHex(value) : value,
        };
      });
    send({ type: "hpt-edit:theme", variables });
  };

  const restore = () => {
    for (const [element, parent, next] of moved.reverse()) {
      parent.insertBefore(element, next);
    }
    moved = [];
    for (const [element, before] of touched) {
      if (before.style === null) {
        element.removeAttribute("style");
      } else {
        element.setAttribute("style", before.style);
      }
      if (before.texts) {
        textNodes(element).forEach((node, index) => {
          node.nodeValue = before.texts[index] ?? "";
        });
      }
    }
    touched = new Map();
    for (const name of themeNames) {
      document.documentElement.style.removeProperty(name);
    }
  };

  const touch = (element) => {
    let before = touched.get(element);
    if (!before) {
      before = { style: element.getAttribute("style"), texts: null };
      touched.set(element, before);
    }
    return before;
  };

  const observe = () => {
    observer?.observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true,
    });
  };

  const applyMove = ({ loc, target, position }) => {
    for (const element of byLoc(loc)) {
      const next = byLoc(target).find(
        (item) => item.parentElement === element.parentElement,
      );
      if (next) {
        moved.push([element, element.parentElement, element.nextSibling]);
        next[position === "before" ? "before" : "after"](element);
      }
    }
  };

  const applyChange = (change) => {
    if (change.kind === "move") {
      applyMove(change);
    } else if (change.kind === "theme") {
      document.documentElement.style.setProperty(change.name, change.value);
    } else if (change.kind === "delete") {
      for (const element of byLoc(change.loc)) {
        touch(element);
        element.style.setProperty("display", "none", "important");
      }
    } else if (change.kind === "text") {
      for (const element of byLoc(change.loc)) {
        // Looped elements share a loc: only the one showing that text.
        if (originalText(element) !== change.original) {
          continue;
        }
        const nodes = textNodes(element);
        touch(element).texts = nodes.map((node) => node.nodeValue);
        nodes.forEach((node, index) => {
          node.nodeValue = index === 0 ? change.value : "";
        });
      }
    }
  };

  /** Puts the page back, then shows every pending change on top of it. */
  const apply = () => {
    observer?.disconnect();
    restore();
    pending.changes.forEach(applyChange);
    for (const [loc, property, value] of pending.css) {
      for (const element of byLoc(loc)) {
        touch(element);
        element.style.setProperty(property, value, "important");
      }
    }
    observe();
  };

  const place = (box, element) => {
    // Also hidden elements (a pending delete): they have no box to outline.
    if (!element?.getClientRects().length) {
      box.style.display = "none";
      return;
    }
    const rect = element.getBoundingClientRect();
    Object.assign(box.style, {
      display: "block",
      top: `${rect.top}px`,
      left: `${rect.left}px`,
      width: `${rect.width}px`,
      height: `${rect.height}px`,
    });
  };

  const drawSelection = () => {
    if (!selectBox) {
      return;
    }
    const element = selectedElement();
    place(selectBox, element);
    if (element) {
      chip.firstChild.textContent = element.localName;
      const top = element.getBoundingClientRect().top;
      chip.style.top = top < 24 ? "0" : "-22px";
    }
  };

  /** The commented element; after a rebuild its loc may have moved. */
  const commented = ({ loc, index, tag, text }) => {
    const same = (element) =>
      element?.localName === tag &&
      (text === null || originalText(element) === text);
    const at = byLoc(loc)[index];
    if (same(at)) {
      return at;
    }
    return [...document.querySelectorAll(`${CSS.escape(tag)}[${ATTR}]`)].find(
      same,
    );
  };

  const drawMarkers = () => {
    for (const box of markerBoxes) {
      box.remove();
    }
    markerBoxes = markers.flatMap((marker, number) => {
      const element = commented(marker);
      if (!element?.getClientRects().length) {
        return [];
      }
      const { top, right } = element.getBoundingClientRect();
      const at = Math.max(0, Math.min(right + 6, window.innerWidth - 230));
      const box = outline(
        `display:block;max-width:224px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;padding:0 10px;border-radius:11px;background:#2563eb;color:#fff;font:600 12px/22px system-ui;top:${Math.max(0, top - 24)}px;left:${at}px`,
      );
      box.textContent = `${number + 1} · ${marker.comment}`;
      return [box];
    });
  };

  const select = (next, scroll) => {
    selected = next;
    if (scroll) {
      selectedElement()?.scrollIntoView({ block: "nearest" });
    }
    drawSelection();
    sendSelected();
  };

  const own = (node) => node instanceof Node && selectBox?.contains(node);

  const pick = (target) => {
    const element = target.closest?.(`[${ATTR}]`);
    if (!element) {
      return null;
    }
    const loc = element.getAttribute(ATTR);
    return { loc, index: byLoc(loc).indexOf(element) };
  };

  /** The sibling under the pointer, and which side of it the drop is on. */
  const dropAt = (element, x, y) => {
    let over = document.elementFromPoint(x, y);
    while (over && over.parentElement !== element.parentElement) {
      over = over.parentElement;
    }
    const loc = over?.getAttribute(ATTR);
    if (!loc || loc === element.getAttribute(ATTR)) {
      return null;
    }
    const rect = over.getBoundingClientRect();
    const from = element.getBoundingClientRect();
    // Side by side when the two share a row, stacked otherwise.
    const row = Math.abs(rect.top - from.top) < rect.height / 2;
    const after = row
      ? x > rect.left + rect.width / 2
      : y > rect.top + rect.height / 2;
    return { element: over, after, row };
  };

  const drawDrop = (drop) => {
    if (!drop) {
      dropLine.style.display = "none";
      return;
    }
    const rect = drop.element.getBoundingClientRect();
    const edge = drop.after ? 1 : 0;
    Object.assign(dropLine.style, {
      display: "block",
      top: `${drop.row ? rect.top : rect.top + rect.height * edge - 1}px`,
      left: `${drop.row ? rect.left + rect.width * edge - 1 : rect.left}px`,
      width: drop.row ? "3px" : `${rect.width}px`,
      height: drop.row ? `${rect.height}px` : "3px",
    });
  };

  const endDrag = () => {
    drag = null;
    drawDrop(null);
    document.documentElement.style.cursor = "";
  };

  const startDrag = (event) => {
    const element = event.target.closest?.(`[${ATTR}]`);
    if (!(element && (event.ctrlKey || event.altKey || event.metaKey))) {
      return;
    }
    drag = { element, drop: null };
    document.documentElement.style.cursor = "grabbing";
    select(pick(element), false);
  };

  const dragMove = (event) => {
    if (!drag) {
      return;
    }
    if (event.buttons === 0) {
      endDrag();
      return;
    }
    dragged = true;
    drag.drop = dropAt(drag.element, event.clientX, event.clientY);
    drawDrop(drag.drop);
  };

  const finishDrag = () => {
    if (drag?.drop) {
      send({
        type: "hpt-edit:moved",
        loc: drag.element.getAttribute(ATTR),
        target: drag.drop.element.getAttribute(ATTR),
        position: drag.drop.after ? "after" : "before",
      });
    }
    if (drag) {
      endDrag();
    }
  };

  // While editing, the page's own links, buttons and forms do nothing.
  const block = (event) => {
    if (own(event.target)) {
      return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.type === "pointerdown") {
      dragged = false;
      startDrag(event);
    } else if (event.type === "pointerup") {
      finishDrag();
    } else if (event.type === "click" && !dragged) {
      select(pick(event.target), false);
    }
  };
  const hover = (event) => {
    if (!own(event.target)) {
      place(hoverBox, event.target.closest?.(`[${ATTR}]`));
    }
  };
  const leave = () => {
    hoverBox.style.display = "none";
  };
  const keydown = (event) => {
    if (event.key !== "Escape") {
      return;
    }
    if (drag) {
      endDrag();
    } else {
      select(null, false);
    }
  };
  const reposition = () => {
    drawSelection();
    drawMarkers();
    leave();
    // The app's toolbar follows the element: report where it went.
    if (selected) {
      cancelAnimationFrame(placing);
      placing = requestAnimationFrame(sendSelected);
    }
  };

  const outline = (style) => {
    const box = document.createElement("div");
    box.style.cssText = `position:fixed;display:none;pointer-events:none;z-index:2147483647;box-sizing:border-box;${style}`;
    document.documentElement.append(box);
    return box;
  };

  const listeners = [
    ["mouseover", hover],
    ["pointermove", dragMove],
    ["pointercancel", endDrag],
    ["keydown", keydown],
    ["scroll", reposition],
    ["resize", reposition],
    ...BLOCKED.map((type) => [type, block]),
  ];

  const start = () => {
    enabled = true;
    hoverBox = outline("border:1px dashed #2563eb");
    selectBox = outline("border:2px solid #2563eb");
    dropLine = outline("background:#2563eb");
    chip = document.createElement("div");
    chip.style.cssText =
      "position:absolute;left:-2px;display:flex;gap:6px;align-items:center;padding:2px 6px;background:#2563eb;color:#fff;font:600 11px/16px ui-monospace,monospace;pointer-events:auto;white-space:nowrap";
    const close = document.createElement("button");
    close.type = "button";
    close.textContent = "×";
    close.setAttribute("aria-label", "Clear selection");
    close.style.cssText =
      "all:unset;cursor:pointer;color:#fff;font:600 13px/16px system-ui";
    close.addEventListener("click", () => select(null, false));
    chip.append(document.createElement("span"), close);
    selectBox.append(chip);
    for (const [type, handler] of listeners) {
      window.addEventListener(type, handler, true);
    }
    document.documentElement.addEventListener("mouseleave", leave);
    // The page may re-render on its own: keep the preview and tree in step.
    observer = new MutationObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        apply();
        drawSelection();
        drawMarkers();
        sendLayers();
      });
    });
    observe();
    collectTheme();
  };

  const enable = () => {
    if (!enabled) {
      start();
    }
    send({ type: "hpt-edit:ready", hashes });
    sendLayers();
    sendTheme();
    sendSelected();
  };

  const disable = (keep) => {
    if (!enabled) {
      return;
    }
    enabled = false;
    cancelAnimationFrame(frame);
    cancelAnimationFrame(placing);
    observer.disconnect();
    observer = null;
    if (!keep) {
      restore();
    }
    touched = new Map();
    moved = [];
    pending = { changes: [], css: [] };
    selected = null;
    markers = [];
    drawMarkers();
    for (const [type, handler] of listeners) {
      window.removeEventListener(type, handler, true);
    }
    document.documentElement.removeEventListener("mouseleave", leave);
    endDrag();
    hoverBox.remove();
    dropLine.remove();
    selectBox.remove();
    selectBox = null;
  };

  window.addEventListener("message", (event) => {
    if (event.source !== window.parent || event.origin !== appOrigin) {
      return;
    }
    const message = event.data;
    if (message?.type === "hpt-edit:enable") {
      enable();
    } else if (message?.type === "hpt-edit:disable") {
      disable(message.keep);
    } else if (enabled && message?.type === "hpt-edit:notes") {
      markers = message.markers;
      drawMarkers();
    } else if (enabled && message?.type === "hpt-edit:select") {
      select(
        message.loc ? { loc: message.loc, index: message.index } : null,
        true,
      );
    } else if (enabled && message?.type === "hpt-edit:apply") {
      pending = { changes: message.changes, css: message.css };
      apply();
      drawSelection();
      drawMarkers();
      sendSelected();
      sendLayers();
    }
  });
})();

# Edit trực quan và giao diện Publish: kế hoạch thực hiện

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Người dùng bấm vào phần tử trên bản xem trước, chỉnh bằng bảng, bấm Save thì mã được sửa và build lại; thêm giao diện Publish (không chạy thật).

**Architecture:** Plugin Vite trong sandbox gắn `data-hpt-loc` lên thẻ HTML. Proxy xem trước chèn script chọn phần tử, nói chuyện với ứng dụng qua `postMessage`. Máy chủ sửa mã bằng `@babel/parser` rồi ghi qua `replaceFiles` và `requestBuild`.

**Tech Stack:** Next.js 16, React 19 (React Compiler), TypeScript, Vitest, Biome, zod, Vite 8 + Tailwind v4 trong sandbox, `@babel/parser` 7.29.9.

**Spec:** `docs/superpowers/specs/2026-12-07-visual-edit-design.md` (mục 6 đã hoãn).

## Global Constraints

- Luôn dùng `npx -y pnpm@10.34.9`. Nhánh làm việc `feat/visual-edit`; commit cục bộ, **không push, không PR** khi chưa được đồng ý.
- Đọc hướng dẫn trong `node_modules/next/dist/docs/` trước khi viết mã Next.
- React Compiler không nhận `try/finally` trong component hoặc hook: dùng `runSettled` (`src/features/plugins/lib/run-settled.ts`).
- Test chỉ nhặt `src/**/*.test.ts`, môi trường `node` (không có DOM).
- CSP của bản xem trước giữ nguyên từng dòng. Tin nhắn từ iframe là dữ liệu không tin cậy.
- Client không bao giờ gửi chuỗi class thô; mọi giá trị qua `validateValue`.
- Nhãn giao diện bằng tiếng Anh. Không làm ô "Describe a change", Theme, kéo thả, thay ảnh.
- Trước khi coi là xong: `test`, `check`, `node node_modules/typescript/bin/tsc --noEmit` (chạy `exec next typegen` trước), `lint:react`.

## Review Focus

1. File có CRLF, tiếng Việt, emoji trước phần tử: vẫn sửa đúng chỗ (test ở Task 5).
2. `text-lg/7 md:text-2xl` rồi đổi cỡ chữ: không còn class cỡ nào cũ (Task 4).
3. Mã do AI tự viết `data-hpt-loc` hoặc `{...props}`: nhãn của HPT thắng (Task 1).
4. Vừa sửa một phần tử vừa xóa cha của nó: không hỏng mã (Task 5).
5. `sessionStorage` hỏng JSON hoặc bị chặn: Edit vẫn mở, không crash (Task 8).

## Cấu trúc file

| File | Trách nhiệm |
|---|---|
| `docker/sandbox/hpt-loc.mjs` | Gắn nhãn vị trí vào JSX |
| `src/server/hpt/source-hash.ts` | Hash nội dung file |
| `src/server/preview/picker.js` | Script chạy trong iframe |
| `src/lib/visual-edit/{properties,protocol}.ts` | Dùng chung client, server |
| `src/server/visual-edit/{classes,source-edit}.ts` | Đổi class; sửa mã |
| `src/app/api/chats/[chatId]/visual-edit/route.ts` | API đọc khả năng sửa và lưu |
| `src/features/visual-edit/` | Trạng thái, bảng Edit, Layers |
| `src/features/publish/` | Giao diện Publish |

---

### Task 1: Gắn nhãn vị trí khi build

**Files:** Create `docker/sandbox/hpt-loc.mjs`, `src/server/hpt/__tests__/hpt-loc.test.ts`. Modify `docker/sandbox/{vite.config.ts,Dockerfile,package.json,package-lock.json}`, root `package.json` (`sandbox:image` → `hpt-sandbox:2`; dependency `"@babel/parser": "7.29.9"`), `src/server/hpt/sandbox.ts` (`SANDBOX_IMAGE = "hpt-sandbox:2"`), `docs/SETUP.vi.md` (thẻ `2`).

**Interfaces:** Produces `tagJsx(code: string, relPath: string, parse: typeof import("@babel/parser").parse): string`. Nhãn: `data-hpt-loc="<relPath>:<line>:<column>"`, line bắt đầu từ 1, column từ 0, là vị trí dấu `<` trong **mã gốc**.

- [ ] **Step 1: Test**

```ts
const tag = (code: string) => tagJsx(code, "src/App.tsx", parse);
it("tags intrinsic elements only", () => {
  const out = tag(`const A = () => <div><Card /><motion.p /><br/></div>;`);
  expect(out).toContain(`<div data-hpt-loc="src/App.tsx:1:16">`);
  expect(out).toContain(`<br data-hpt-loc="src/App.tsx:1:41"/>`);
  expect(out).toContain("<Card />");
  expect(out).toContain("<motion.p />");
});
it("wins over an author attribute and a spread", () => {
  const out = tag(`const A = (p) => <p data-hpt-loc="x" {...p}>a</p>;`);
  expect(out).toMatch(/\{\.\.\.p\} data-hpt-loc="src\/App\.tsx:1:17">/);
});
it("leaves unparsable code unchanged", () => {
  expect(tag("const = <")).toBe("const = <");
});
```

- [ ] **Step 2:** `npx -y pnpm@10.34.9 test hpt-loc` → FAIL (chưa có module).
- [ ] **Step 3:** Viết `tagJsx`: parse với plugins `["jsx","typescript"]`; với mỗi `JSXOpeningElement` có tên `JSXIdentifier` chữ thường đầu, chèn ngay trước `>` hoặc `/>`; chèn từ cuối file lên.
- [ ] **Step 4:** `vite.config.ts` thêm plugin `{ name: "hpt-loc", enforce: "pre", transform }` cho file `.jsx|.tsx` dưới `/app/src/`, `relPath` bắt đầu bằng `src/`, trả `{ code, map: null }`. Thêm `@babel/parser` 7.29.9 vào `docker/sandbox/package.json`, cập nhật lock (`npm install --package-lock-only` trong thư mục đó), `COPY hpt-loc.mjs` trong Dockerfile.
- [ ] **Step 5:** `test hpt-loc` → PASS. `npx -y pnpm@10.34.9 sandbox:image` rồi `test:e2e` → PASS.
- [ ] **Step 6:** Commit `feat: tag preview elements with source locations`.

### Task 2: Hash lúc build và chèn script vào bản xem trước

**Files:** Create `src/server/hpt/source-hash.ts`, `src/server/preview/picker.js` (rỗng, một comment), `src/server/preview/__tests__/proxy-picker.test.ts`. Modify `src/server/hpt/build-queue.ts`, `src/server/preview/proxy-preview.ts`, `src/server/hpt/__tests__/build-queue.test.ts`.

**Interfaces:** Produces `sourceHash(content: string): string` (16 ký tự hex đầu của sha256); `BuildQueue.getServedSources(chatId): Record<string,string> | null` (cũng thêm vào `PreviewQueue`). HTML được chèn: `<script src="__hpt/picker.js" data-app-origin="…" data-hashes="{…json đã escape}" defer></script>` ngay sau thẻ `<base>`.

- [ ] **Step 1: Test.** build-queue: sau build thành công `getServedSources` bằng `{ "src/App.tsx": sourceHash(content) }`; build sau thất bại giữ hash cũ. proxy: HTML chứa `src="__hpt/picker.js"` và `data-app-origin`; GET `["__hpt","picker.js"]` trả 200, `Content-Type` JavaScript, `Content-Security-Policy` **bằng đúng** CSP của `index.html`; token sai vẫn 403.
- [ ] **Step 2:** Chạy → FAIL.
- [ ] **Step 3:** Cài đặt. Hàng đợi tính hash từ `files` đã đọc cho lần build và chỉ gán khi `result.ok`. Proxy xử lý `__hpt/picker.js` trước `serveFile`, đọc từ `path.join(process.cwd(), "src/server/preview/picker.js")` (shortcut: giả định chạy từ gốc repo).
- [ ] **Step 4:** `test` → PASS. Commit `feat: record build sources and inject the preview picker`.

### Task 3: Thuộc tính và giao thức dùng chung

**Files:** Create `src/lib/visual-edit/properties.ts`, `protocol.ts`, `__tests__/properties.test.ts`.

**Interfaces:** Produces:

```ts
export type EditProperty = "fontFamily"|"fontSize"|"fontWeight"|"fontStyle"|"lineHeight"|"letterSpacing"
 |"textAlign"|"textTransform"|"textDecoration"|"color"|"backgroundColor"|"display"|"width"|"height"
 |"marginTop"|"marginRight"|"marginBottom"|"marginLeft"|"paddingTop"|"paddingRight"|"paddingBottom"
 |"paddingLeft"|"borderColor"|"borderStyle"|"borderWidth"|"opacity"|"borderRadius"|"boxShadow";
export function validateValue(property: EditProperty, value: string): string | null; // null = từ chối
export function previewCss(property: EditProperty, value: string): [cssProperty: string, cssValue: string];
export type Change =
  | { loc: string; kind: "style"; property: EditProperty; value: string }
  | { loc: string; kind: "text"; value: string }
  | { loc: string; kind: "delete" };
// protocol.ts (zod): changeSchema; locSchema /^(src\/[A-Za-z0-9_.@\/-]+):(\d{1,6}):(\d{1,6})$/
// app → picker: {type:"hpt-edit:enable"} | {type:"hpt-edit:disable"} | {type:"hpt-edit:select",loc,index}
//             | {type:"hpt-edit:apply",changes:Change[]}   // toàn bộ danh sách, không phải phần thêm
// picker → app: {type:"hpt-edit:ready",hashes} | {type:"hpt-edit:selected",element:SelectedElement|null}
//             | {type:"hpt-edit:layers",tree:LayerNode[]}
// SelectedElement {loc,index,tag,text,count,styles:Partial<Record<EditProperty,string>>}
// LayerNode {loc,index,tag,children:LayerNode[]}   // tối đa 2000 nút
```

Giá trị hợp lệ: `fontFamily` sans|serif|mono; `fontWeight` 100…900; `fontStyle` normal|italic; `textAlign` left|center|right|justify; `textTransform` none|capitalize|uppercase|lowercase; `textDecoration` none|underline|line-through|overline; `display` block|inline|inline-block|flex|inline-flex|grid|none; `borderStyle` solid|dashed|dotted|none; `boxShadow` none|sm|md|lg|xl; màu `#rrggbb` (nền thêm `transparent`); `width|height` `auto` hoặc số + px|%|rem; margin px (cho phép âm), padding/`borderWidth`/`borderRadius`/`fontSize` px không âm; `lineHeight` số 0.5–5; `letterSpacing` số + em từ -0.5 đến 2; `opacity` 0–100. Văn bản `text` tối đa 2000 ký tự.

- [ ] **Step 1: Test:** `validateValue("fontSize","17px")==="17px"`; `("fontSize","17px] bg-[url(x)")===null`; `("color","red")===null`; `("marginTop","-8px")==="-8px"`; `("paddingTop","-8px")===null`; `previewCss("opacity","55")` bằng `["opacity","0.55"]`; `locSchema` từ chối `"../x:1:1"` và `"src/../x:1:1"`.
- [ ] **Step 2–4:** FAIL → cài đặt → PASS. Commit `feat: shared visual edit properties and protocol`.

### Task 4: Đổi class Tailwind

**Files:** Create `src/server/visual-edit/classes.ts`, `__tests__/classes.test.ts`.

**Interfaces:** Consumes `EditProperty` (giá trị đã qua `validateValue`). Produces `applyClass(className: string, property: EditProperty, value: string): string`.

Quy tắc: tách biến thể theo `:` ngoài ngoặc vuông; **xóa** class cùng nhóm khi mọi biến thể thuộc `sm|md|lg|xl|2xl|max-*|dark` hoặc không có; giữ nếu có biến thể trạng thái. Thêm class mới ở cuối. Phân biệt `text-*` (cỡ, màu, căn lề), `font-*` (đậm, họ), `border-*` (màu, kiểu, dày), `shadow-*` (độ lớn, không đụng màu bóng). Đổi `backgroundColor` thì xóa cả gradient (`bg-linear-*`, `bg-gradient-*`, `from-*`, `via-*`, `to-*`). Đổi một phía margin/padding thì tách `m|mx|my|p|px|py` thành các phía còn lại, giữ biến thể; `size-*` tách thành `w-*`/`h-*`.

Class sinh ra: `text-[17px]`, `font-semibold`, `font-mono`, `italic`/`not-italic`, `leading-[1.5]`, `tracking-[-0.02em]`, `text-center`, `normal-case`, `no-underline`, `text-[#112233]`, `bg-[#112233]`, `bg-transparent`, `hidden` (display none), `w-[120px]`, `w-auto`, `mt-[-8px]`, `border-[#112233]`, `border-dashed`, `border-[2px]`, `opacity-[0.55]`, `rounded-[8px]`, `shadow-md`.

- [ ] **Step 1: Test**

```ts
it.each([
  ["text-lg/7 md:text-2xl text-red-500 hover:text-sm", "fontSize", "17px", "text-red-500 hover:text-sm text-[17px]"],
  ["text-center text-xl text-white dark:text-slate-900", "color", "#112233", "text-center text-xl text-[#112233]"],
  ["p-4 md:p-8", "paddingTop", "2px", "pr-4 pb-4 pl-4 md:pr-8 md:pb-8 md:pl-8 pt-[2px]"],
  ["px-4 -mt-2", "paddingLeft", "0px", "pr-4 -mt-2 pl-[0px]"],
  ["flex flex-col flex-1", "display", "grid", "flex-col flex-1 grid"],
  ["bg-linear-to-r from-red-500 to-blue-500 p-1", "backgroundColor", "#000000", "p-1 bg-[#000000]"],
  ["shadow-lg shadow-red-500", "boxShadow", "none", "shadow-red-500 shadow-none"],
  ["size-4 font-bold", "width", "auto", "h-4 font-bold w-auto"],
])("%s + %s", (from, property, value, to) => {
  expect(applyClass(from, property as EditProperty, value)).toBe(to);
});
```

- [ ] **Step 2–4:** FAIL → cài đặt (một bảng "nhóm → điều kiện khớp") → PASS. Commit `feat: rewrite tailwind classes for one property`.

### Task 5: Đọc khả năng sửa và sửa mã

**Files:** Create `src/server/visual-edit/source-edit.ts`, `__tests__/source-edit.test.ts`.

**Interfaces:** Consumes `applyClass`, `Change`. Produces:

```ts
export interface Capabilities { found: boolean; text: boolean; deletable: boolean; locked: EditProperty[] }
export function inspectElement(content: string, line: number, column: number): Capabilities;
export function editSource(content: string, changes: Change[]): // mọi change cùng một file
  { ok: true; content: string } | { ok: false; loc: string; reason: string };
```

Quy tắc khóa: `text` chỉ khi mọi con là `JSXText` và có ít nhất một đoạn không trắng. `locked` = tất cả thuộc tính nếu `className` không phải chuỗi cố định, có spread, hoặc `style` không phải object literal khóa tĩnh; nếu là object literal thì khóa đúng thuộc tính tương ứng (`margin`, `padding`, `border`, `background` khóa cả nhóm). `deletable` chỉ khi cha là `JSXElement` hoặc `JSXFragment`. Chữ mới chứa `{}<>` ghi thành `{"…"}`; giữ khoảng trắng đầu cuối cũ. Sửa bằng cắt ghép theo offset từ cuối lên, **không** in lại AST. Xóa một phần tử thì bỏ mọi thay đổi nằm bên trong nó. Kết quả phải parse lại được.

- [ ] **Step 1: Test** (mỗi dòng một `it`):
  - Đổi `fontSize` chỉ đổi giá trị `className`; phần còn lại của file bằng từng byte.
  - Thẻ chưa có `className`: thêm `className="text-[17px]"`.
  - File CRLF có `<p>Xin chào 👋</p>` phía trên: đổi chữ phần tử bên dưới đúng chỗ, vẫn CRLF.
  - Chữ `a < b` ghi thành `{"a < b"}`.
  - `<p>{name}</p>`: `inspectElement().text === false`, `editSource` kind text trả `ok:false`.
  - `className={clsx("a")}`: `locked` chứa `fontSize`; sửa style trả `ok:false`.
  - `style={{ color: "red" }}`: `locked` có `color`, không có `fontSize`.
  - `return <div/>`: `deletable === false`.
  - Xóa cha + sửa con trong cùng lần: `ok:true`, kết quả parse được, không còn con.
  - Loc không có phần tử nào: `found === false`, `ok:false`.
- [ ] **Step 2–4:** FAIL → cài đặt → PASS. Commit `feat: edit element source by location`.

### Task 6: API đọc và lưu

**Files:** Create `src/app/api/chats/[chatId]/visual-edit/route.ts`, `src/server/visual-edit/__tests__/route.test.ts` (theo mẫu `src/server/chats/__tests__/chat-routes.test.ts`). Modify `src/server/chats/schemas.ts`, `src/features/chat/lib/chat-api.ts` (`chatUrls.visualEdit`).

**Interfaces:**
- `GET ?loc=<loc>` → `Capabilities`.
- `POST { changes: Change[] (1..200), hashes: Record<string,string> }` → `200 {}` | `409 { error: string, staleFiles: string[] }` | `400 { error: string, loc?: string }`.

Luồng POST: `authorizeChatRoute` → `acquireGeneration` → `listFiles` → file nào được sửa mà `sourceHash(content) !== hashes[path]` (hoặc không còn) thì 409, không ghi → `validateValue` từng giá trị → `editSource` theo từng file → `partitionProjectFiles` như `PATCH files` → `replaceFiles` một lần → release → `requestBuild`.

- [ ] **Step 1: Test:** người khác → 403/404 như các route chat; hash đúng → 200 và file đã đổi; hash cũ ở một trong hai file → 409, `staleFiles` đúng, **cả hai file không đổi**; một change bị khóa trong lô → 400, không ghi gì; giá trị `"17px] x"` → 400; đang sinh → 409 không có `staleFiles`.
- [ ] **Step 2–4:** FAIL → cài đặt → PASS. Commit `feat: visual edit API`.

### Task 7: Script chọn phần tử

**Files:** Modify `src/server/preview/picker.js`.

**Interfaces:** Consumes giao thức Task 3 (viết tay bằng JS, không import) và thuộc tính `data-*` của Task 2.

Hành vi: khi tải, gửi `ready {hashes}` tới `parent` với `targetOrigin = data-app-origin`; chỉ nhận tin có `event.source === parent` và `event.origin === data-app-origin`. Khi `enable`: bắt ở capture phase và chặn `click`, `submit`, `pointerdown`, `mousedown`, `mouseup`; rê chuột viền xanh; bấm chọn phần tử gần nhất có `data-hpt-loc`, hiện nhãn thẻ có ×; `Esc` bỏ chọn; gửi `selected` (computed style quy về dạng của `validateValue`: màu `#rrggbb`, độ dài px) và `layers`. `apply`: trả mọi phần tử về nguyên trạng rồi áp cả danh sách lên **mọi** phần tử cùng loc (`delete` = `display:none`). Dùng `MutationObserver` (gộp bằng `requestAnimationFrame`) để gửi lại `layers` và áp lại khi trang tự render lại. `disable`: dọn sạch. Viền và nhãn là phần tử `position:fixed` của HPT, không có trong `layers`.

- [ ] **Step 1:** Viết script. `getComputedStyle` cho `color` có thể trả `oklch()` (Tailwind v4): đổi sang hex bằng canvas 1×1.
- [ ] **Step 2:** `check` → không lỗi. Kiểm tra bằng trình duyệt thuộc Task 9.
- [ ] **Step 3:** Commit `feat: preview element picker`.

### Task 8: Trạng thái thay đổi chờ lưu

**Files:** Create `src/features/visual-edit/lib/changes.ts`, `__tests__/changes.test.ts`.

**Interfaces:** Produces:

```ts
export interface EditState { changes: Change[]; past: Change[][]; future: Change[][]; hashes: Record<string,string> }
export function emptyState(hashes?: Record<string,string>): EditState;
export function addChange(s: EditState, c: Change): EditState; // gộp theo (loc, kind, property); xóa future
export function undo(s: EditState): EditState;
export function redo(s: EditState): EditState;
export function reset(s: EditState): EditState;
export function rebase(s: EditState, hashes: Record<string,string>): { state: EditState; staleFiles: string[] };
export function saveState(chatId: string, s: EditState, storage?: Storage): void; // khóa "hpt-edit:<chatId>"
export function loadState(chatId: string, storage?: Storage): EditState | null;   // chỉ lưu changes + hashes
```

- [ ] **Step 1: Test:** hai lần đổi cùng thuộc tính → một change với giá trị sau; `undo` trả giá trị trước; `redo`; `addChange` sau `undo` xóa `future`; `rebase` bỏ change của file đổi hash, giữ file khác, trả đúng `staleFiles`; `loadState` với `"{oops"`, với dữ liệu sai schema, và với storage ném lỗi → `null`.
- [ ] **Step 2–4:** FAIL → cài đặt → PASS. Commit `feat: pending visual edit state`.

### Task 9: Chế độ Edit và bảng chỉnh

**Files:** Create `src/features/visual-edit/hooks/use-visual-edit.ts`, `components/edit-panel.tsx`, `components/property-fields.tsx`. Modify `src/features/chat/components/{preview-panel,chat-workspace,prompt-composer,code-panel}.tsx`.

**Interfaces:** Consumes Task 3, 6, 8. Produces `useVisualEdit({ chatId, iframeRef, origin, onSaved }) => { isOn, toggle, selected, layers, select(loc,index), isDirty, ... }`; `EditPanel` nhận kết quả hook, có hai tab, tab Layers để trống cho Task 10.

Yêu cầu:
- Nút **Edit** (tooltip "Annotate and Design") trên thanh xem trước; disabled khi không có target, đang sinh, đang build, build lỗi, hoặc dưới `md`.
- Chỉ nhận tin đúng `origin` và `iframe.contentWindow`, parse bằng zod, sai thì bỏ.
- Nhóm và mục theo bảng ở mục 4 của spec; mỗi lần đổi: `addChange` → gửi `apply`. Mục khóa (GET capabilities) bị disabled kèm dòng giải thích. `count > 1` hiện "Applies to N elements".
- Thanh dưới: Undo, Redo, Delete, Reset, **Save**. 409 có `staleFiles`: hộp thoại nêu tên file, "Reload preview" (`rebase`) hoặc "Cancel". Thành công: xóa trạng thái, `onSaved()`.
- Khi `isDirty`: `usePreviewTarget` không đổi target/reloadKey; composer không gửi được (kèm chú thích "Save or reset your edits first"); code panel không lưu được; `beforeunload` hỏi; tắt Edit thì hỏi bằng `alert-dialog`.
- Trạng thái lưu vào `sessionStorage` và khôi phục khi nhận `ready` (qua `rebase`; file bị bỏ thì toast).
- Ô nhập có label; nút chỉ có biểu tượng có `aria-label`.

- [ ] **Step 1:** Cài đặt.
- [ ] **Step 2:** `test`, `check`, `tsc`, `lint:react` → sạch (cảnh báo cũ được phép).
- [ ] **Step 3: Thử thật** trên `localhost:3000` với một chat đã có trang: bật Edit; chọn tiêu đề; đổi cỡ chữ thấy ngay; Undo/Redo; Save; bản build mới giữ cỡ chữ; tab Code thấy `text-[…px]`; bấm link trong lúc Edit không chuyển trang; tải lại tab khi còn thay đổi thì bị hỏi.
- [ ] **Step 4:** Commit `feat: visual edit mode`.

### Task 10: Tab Layers

**Files:** Create `src/features/visual-edit/components/layers-tree.tsx`. Modify `edit-panel.tsx`.

**Interfaces:** Consumes `layers: LayerNode[]`, `selected`, `select(loc,index)`.

Cây thụt lề, gập mở được, mục đang chọn được tô và tự cuộn tới, điều khiển được bằng bàn phím (`role="tree"`/`treeitem`).

- [ ] **Step 1:** Cài đặt. **Step 2:** `check`, `tsc`, `lint:react` sạch; thử trên trình duyệt: chọn hai chiều. **Step 3:** Commit `feat: layers tab`.

### Task 11: Tab Theme và chữ từ dữ liệu (thay cho Publish, xem "Bổ sung" trong spec)

**Interfaces:**
- `Change` thêm `{ kind: "theme"; name: string; value: string }` (`name` khớp `^--(color|text|tracking)-[a-z0-9-]+$|^--spacing$`; màu `#rrggbb`, còn lại số + px|rem|em).
- `themeCss(existing: string, changes): string` ghi `:root { … }` vào `src/theme.css`; mẫu build nạp file này sau Tailwind nếu có.
- `text` change thêm `original: string`: khi phần tử không có chữ tĩnh, tìm chuỗi cố định bằng đúng `original` trong mọi file `src/`; đúng một chỗ thì sửa, ngược lại lỗi.
- Picker gửi `{type:"hpt-edit:theme", variables:{name,value}[]}`.

- [ ] Test: `themeCss` giữ biến cũ và ghi đè biến trùng; chuỗi dữ liệu khớp 1 chỗ thì sửa, 0 hoặc 2 chỗ thì từ chối. FAIL → cài đặt → PASS. Commit `feat: theme tab and data text editing`.

### Task 12: Tài liệu và kiểm tra cuối

**Files:** Create `docs/visual-edit.md` (cách dùng, giới hạn, phải chạy lại `sandbox:image`). Modify `docs/BAN-GIAO.vi.md` (trạng thái dự án 4, giai đoạn 2 hoãn).

- [ ] **Step 1:** Viết tài liệu. **Step 2:** `test`, `test:e2e`, `check`, `tsc`, `lint:react` → đạt. **Step 3:** Commit `docs: visual edit`. Sau đó review cả nhánh.

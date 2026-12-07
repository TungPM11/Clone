"use client";

import { useState } from "react";
import { cn } from "@/lib/utils";
import type { LayerNode, SelectedElement } from "@/lib/visual-edit/protocol";

const idOf = (node: { loc: string; index: number }) =>
  `${node.loc}#${node.index}`;

interface TreeProps {
  nodes: LayerNode[];
  depth: number;
  selectedId: string | null;
  collapsed: Set<string>;
  onToggle: (id: string) => void;
  onSelect: (loc: string, index: number) => void;
}

const scrollIntoView = (element: HTMLElement | null) =>
  element?.scrollIntoView({ block: "nearest" });

function Nodes(props: TreeProps) {
  const { nodes, depth, selectedId, collapsed, onToggle, onSelect } = props;
  return (
    <ul>
      {nodes.map((node) => {
        const id = idOf(node);
        const hasChildren = node.children.length > 0;
        const isOpen = !collapsed.has(id);
        const isSelected = id === selectedId;
        return (
          <li key={id}>
            <div
              className={cn(
                "flex items-center gap-1 rounded",
                isSelected && "bg-primary/15 text-primary",
              )}
              style={{ paddingLeft: depth * 12 }}
            >
              <button
                type="button"
                className="w-5 shrink-0 text-muted-foreground disabled:invisible"
                disabled={!hasChildren}
                aria-expanded={isOpen}
                aria-label={`${isOpen ? "Collapse" : "Expand"} ${node.tag}`}
                onClick={() => onToggle(id)}
              >
                {isOpen ? "▾" : "▸"}
              </button>
              <button
                type="button"
                ref={isSelected ? scrollIntoView : undefined}
                aria-current={isSelected || undefined}
                className="flex-1 truncate py-0.5 text-left font-mono text-xs"
                onClick={() => onSelect(node.loc, node.index)}
              >
                {node.tag}
              </button>
            </div>
            {hasChildren && isOpen && (
              <Nodes {...props} nodes={node.children} depth={depth + 1} />
            )}
          </li>
        );
      })}
    </ul>
  );
}

export function LayersTree({
  nodes,
  selected,
  onSelect,
}: {
  nodes: LayerNode[];
  selected: SelectedElement | null;
  onSelect: (loc: string, index: number) => void;
}) {
  const [collapsed, setCollapsed] = useState(() => new Set<string>());
  const toggle = (id: string) =>
    setCollapsed((current) => {
      const next = new Set(current);
      if (!next.delete(id)) {
        next.add(id);
      }
      return next;
    });
  return (
    <nav aria-label="Layers" className="p-2">
      <Nodes
        nodes={nodes}
        depth={0}
        selectedId={selected ? idOf(selected) : null}
        collapsed={collapsed}
        onToggle={toggle}
        onSelect={onSelect}
      />
    </nav>
  );
}

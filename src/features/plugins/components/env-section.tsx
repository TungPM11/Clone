"use client";

import { Key01Icon, PackageIcon } from "@hugeicons/core-free-icons";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/item";
import { EnvDialog, type EnvScreen } from "./env-dialog";
import { IconTile } from "./plugin-logo";
import { PluginRowList, PluginSection } from "./plugin-section";

const ROWS = [
  {
    screen: "npm",
    title: "npm",
    icon: PackageIcon,
    description:
      "Add a shared NPM_TOKEN or NPM_RC to install private packages.",
    note: "Not applied to builds yet (the sandbox has no network).",
  },
  {
    screen: "general",
    title: "Environment Variables",
    icon: Key01Icon,
    description: "View and manage environment variables.",
    note: null,
  },
] as const;

/** The two Environment Variables rows (npm, Environment Variables). */
export function EnvSection({ hidden }: { hidden?: boolean }) {
  const [screen, setScreen] = useState<EnvScreen>("npm");
  const [open, setOpen] = useState(false);
  const triggers = useRef<Partial<Record<EnvScreen, HTMLButtonElement | null>>>(
    {},
  );

  return (
    <PluginSection
      id="plugins-env"
      title="Environment Variables"
      hidden={hidden}
    >
      <PluginRowList data-catalog-kind="env">
        {ROWS.map((row) => (
          <Item
            key={row.screen}
            role="listitem"
            className="rounded-none px-4 py-3"
          >
            <ItemMedia>
              <IconTile icon={row.icon} />
            </ItemMedia>
            <ItemContent className="min-w-0 gap-0.5">
              <ItemTitle className="text-sm">{row.title}</ItemTitle>
              <ItemDescription className="line-clamp-none">
                {row.description}
                {row.note && (
                  <span className="block text-muted-foreground/80 italic">
                    {row.note}
                  </span>
                )}
              </ItemDescription>
            </ItemContent>
            <ItemActions>
              <Button
                ref={(node) => {
                  triggers.current[row.screen] = node;
                }}
                type="button"
                variant="outline"
                size="sm"
                aria-label={`Manage ${row.title}`}
                onClick={() => {
                  setScreen(row.screen);
                  setOpen(true);
                }}
              >
                Manage
              </Button>
            </ItemActions>
          </Item>
        ))}
      </PluginRowList>
      <EnvDialog
        key={screen}
        screen={screen}
        open={open}
        onOpenChange={setOpen}
        onCloseAutoFocus={(event) => {
          const trigger = triggers.current[screen];
          if (trigger) {
            event.preventDefault();
            trigger.focus();
          }
        }}
      />
    </PluginSection>
  );
}

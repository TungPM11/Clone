"use client";

import {
  ArrowDown01Icon,
  LinkSquare02Icon,
  Tick02Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useCallback, useRef, useState } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/item";
import { Spinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { useSkills } from "../hooks/use-skills";
import { closeIfCurrent } from "../lib/dialog-guard";
import { connectCatalogSkill, setSkillEnabled } from "../lib/plugins-api";
import { runSettled } from "../lib/run-settled";
import {
  catalogSkillFor,
  ownSkills,
  skillSourceLabel,
  withSkill,
  withSkillEnabled,
} from "../lib/skill-forms";
import {
  EXTERNAL_LINK_ATTRS,
  SKILLS_MENU_ITEMS,
  type SkillsMenuItemId,
} from "../lib/skills-menu";
import type { CatalogEntry, PublicSkill } from "../lib/types";
import { readableError } from "./connection-fields";
import { LoadError } from "./load-error";
import { SkillIcon } from "./plugin-logo";
import { PluginRowList, PluginSection } from "./plugin-section";
import {
  CreateSkillDialog,
  ImportSkillDialog,
  ManageSkillDialog,
} from "./skill-dialogs";

export const SKILLS_NOTE =
  "Enabled skills are added to HPT's prompt (a short excerpt, within a size limit).";

const catalogKey = (catalogId: string) => `catalog:${catalogId}`;
const ownKey = (skillId: string) => `skill:${skillId}`;

/** Focuses a skill row's main action ("Connect" or "Manage"), if on screen. */
function focusSkillRow(key: string): boolean {
  const button = document.querySelector<HTMLButtonElement>(
    `[data-skill-key="${CSS.escape(key)}"] [data-row-action]`,
  );
  if (button && !button.closest("[hidden]")) {
    button.focus();
    return true;
  }
  return false;
}

/** "Connected" (catalog rows), the enable switch and "Manage". */
function SkillControls({
  skill,
  catalog,
  toggling,
  onToggle,
  onManage,
}: {
  skill: PublicSkill;
  catalog: boolean;
  toggling: boolean;
  onToggle: (skill: PublicSkill, enabled: boolean) => void;
  onManage: (skill: PublicSkill) => void;
}) {
  return (
    <>
      {catalog && (
        <Badge variant="secondary" className="max-sm:hidden">
          <HugeiconsIcon
            icon={Tick02Icon}
            strokeWidth={2}
            data-icon="inline-start"
          />
          Connected
        </Badge>
      )}
      <Switch
        checked={skill.enabled}
        disabled={toggling}
        aria-busy={toggling || undefined}
        aria-label={`Enable ${skill.name}`}
        onCheckedChange={(checked) => onToggle(skill, checked)}
      />
      <Button
        type="button"
        variant="outline"
        size="sm"
        data-row-action=""
        aria-label={`Manage ${skill.name}`}
        onClick={() => onManage(skill)}
      >
        Manage
      </Button>
    </>
  );
}

function CatalogSkillRow({
  entry,
  skill,
  connecting,
  connectDisabled,
  toggling,
  onConnect,
  onToggle,
  onManage,
}: {
  entry: CatalogEntry;
  skill: PublicSkill | undefined;
  connecting: boolean;
  connectDisabled: boolean;
  toggling: boolean;
  onConnect: (entry: CatalogEntry) => void;
  onToggle: (skill: PublicSkill, enabled: boolean) => void;
  onManage: (skill: PublicSkill) => void;
}) {
  const meta = entry.skill;
  return (
    <Item
      role="listitem"
      className="rounded-none px-4 py-3"
      data-skill-key={catalogKey(entry.id)}
    >
      <ItemMedia>
        <SkillIcon />
      </ItemMedia>
      <ItemContent className="min-w-0 gap-0.5">
        <ItemTitle className="block w-full max-w-full truncate text-sm">
          {entry.name}
        </ItemTitle>
        {meta && (
          <ItemDescription className="line-clamp-none truncate">
            <a href={meta.href} {...EXTERNAL_LINK_ATTRS}>
              by {meta.author} — {meta.installs} installs
              <span className="sr-only"> (opens in a new tab)</span>
            </a>
          </ItemDescription>
        )}
      </ItemContent>
      <ItemActions>
        {skill ? (
          <SkillControls
            skill={skill}
            catalog
            toggling={toggling}
            onToggle={onToggle}
            onManage={onManage}
          />
        ) : (
          <Button
            type="button"
            variant="outline"
            size="sm"
            data-row-action=""
            aria-label={`Connect ${entry.name}`}
            disabled={connectDisabled || connecting}
            aria-busy={connecting || undefined}
            onClick={() => onConnect(entry)}
          >
            {connecting && <Spinner data-icon="inline-start" />}
            Connect
          </Button>
        )}
      </ItemActions>
    </Item>
  );
}

function OwnSkillRow({
  skill,
  toggling,
  onToggle,
  onManage,
}: {
  skill: PublicSkill;
  toggling: boolean;
  onToggle: (skill: PublicSkill, enabled: boolean) => void;
  onManage: (skill: PublicSkill) => void;
}) {
  return (
    <Item
      role="listitem"
      className="rounded-none px-4 py-3"
      data-skill-key={ownKey(skill.id)}
    >
      <ItemMedia>
        <SkillIcon />
      </ItemMedia>
      <ItemContent className="min-w-0 gap-0.5">
        <ItemTitle className="flex w-full min-w-0 max-w-full items-center gap-2 text-sm">
          <span className="truncate">{skill.name}</span>
          <Badge variant="outline" className="shrink-0">
            {skillSourceLabel(skill.source)}
          </Badge>
        </ItemTitle>
        {skill.description && (
          <ItemDescription
            className="line-clamp-none truncate"
            title={skill.description}
          >
            {skill.description}
          </ItemDescription>
        )}
      </ItemContent>
      <ItemActions>
        <SkillControls
          skill={skill}
          catalog={false}
          toggling={toggling}
          onToggle={onToggle}
          onManage={onManage}
        />
      </ItemActions>
    </Item>
  );
}

function ConnectSkillMenu({
  triggerRef,
  onSelect,
}: {
  triggerRef: React.Ref<HTMLButtonElement>;
  onSelect: (id: Exclude<SkillsMenuItemId, "skills-sh">) => void;
}) {
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button ref={triggerRef} type="button" variant="outline" size="sm">
          Connect skill
          <HugeiconsIcon
            icon={ArrowDown01Icon}
            strokeWidth={2}
            data-icon="inline-end"
          />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-auto min-w-48">
        {SKILLS_MENU_ITEMS.map((item) =>
          "href" in item ? (
            <span key={item.id} className="contents">
              <DropdownMenuSeparator />
              <DropdownMenuItem asChild>
                <a href={item.href} {...EXTERNAL_LINK_ATTRS}>
                  {item.label}
                  <HugeiconsIcon
                    icon={LinkSquare02Icon}
                    strokeWidth={2}
                    className="ml-auto"
                  />
                  <span className="sr-only"> (opens in a new tab)</span>
                </a>
              </DropdownMenuItem>
            </span>
          ) : (
            <DropdownMenuItem key={item.id} onSelect={() => onSelect(item.id)}>
              {item.label}
            </DropdownMenuItem>
          ),
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

interface ManageTarget {
  key: string | null;
  skillId: string | null;
  open: boolean;
}

const NO_MANAGE: ManageTarget = { key: null, skillId: null, open: false };

/**
 * The Skills section: the five catalog skills ("Connect" fetches the
 * skill's SKILL.md; then "Connected", the enable switch and "Manage"), the
 * user's own skills below them (badge "Custom" or "ZIP"), and the "Connect
 * skill" menu (Create a skill, Import from ZIP, View all on skills.sh).
 * Enable/disable is optimistic and rolls back on failure.
 */
export function SkillsSection({
  entries,
  hidden,
}: {
  entries: readonly CatalogEntry[];
  hidden?: boolean;
}) {
  const { skills, loaded, error, isValidating, mutate } = useSkills();
  const menuTriggerRef = useRef<HTMLButtonElement>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [manage, setManage] = useState<ManageTarget>(NO_MANAGE);
  const [connecting, setConnecting] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [toggling, setToggling] = useState<ReadonlySet<string>>(
    () => new Set(),
  );

  const own = ownSkills(skills);
  const managed = manage.skillId
    ? skills.find((s) => s.id === manage.skillId)
    : undefined;

  const connect = async (entry: CatalogEntry) => {
    if (connecting.has(entry.id)) {
      return;
    }
    setConnecting((current) => new Set(current).add(entry.id));
    await runSettled(
      async () => {
        const skill = await connectCatalogSkill(entry.id);
        await mutate((data) => withSkill(data, skill), { revalidate: false });
        toast.success(`Connected ${entry.name}`);
        requestAnimationFrame(() => focusSkillRow(catalogKey(entry.id)));
      },
      (caught) => {
        // 409 "Already connected", 502 "Could not download ...": readable.
        toast.error(readableError(caught, "Failed to connect the skill"));
        mutate();
      },
      () => {
        setConnecting((current) => {
          const next = new Set(current);
          next.delete(entry.id);
          return next;
        });
      },
    );
  };

  const toggle = useCallback(
    async (skill: PublicSkill, enabled: boolean) => {
      setToggling((current) => new Set(current).add(skill.id));
      await runSettled(
        async () => {
          await mutate(
            async (data) =>
              withSkill(data, await setSkillEnabled(skill.id, enabled)),
            {
              optimisticData: (data) =>
                withSkillEnabled(data, skill.id, enabled),
              rollbackOnError: true,
              populateCache: true,
              revalidate: false,
            },
          );
        },
        (caught) => {
          toast.error(readableError(caught, "Failed to update the skill"));
        },
        () => {
          setToggling((current) => {
            const next = new Set(current);
            next.delete(skill.id);
            return next;
          });
        },
      );
    },
    [mutate],
  );

  const openManage = (skill: PublicSkill) => {
    setManage({
      key:
        skill.source === "catalog" && skill.catalogId
          ? catalogKey(skill.catalogId)
          : ownKey(skill.id),
      skillId: skill.id,
      open: true,
    });
  };

  const focusMenu = (event: Event) => {
    event.preventDefault();
    menuTriggerRef.current?.focus();
  };

  return (
    <PluginSection
      id="plugins-skill"
      title="Skills"
      hidden={hidden}
      action={
        <ConnectSkillMenu
          triggerRef={menuTriggerRef}
          onSelect={(id) =>
            id === "create" ? setCreateOpen(true) : setImportOpen(true)
          }
        />
      }
    >
      <p className="-mt-1 text-muted-foreground text-xs">{SKILLS_NOTE}</p>
      {error && (
        <LoadError
          message={`${error.message}. Your skills could not be loaded.`}
          retrying={isValidating}
          onRetry={() => mutate()}
        />
      )}
      <PluginRowList data-catalog-kind="skill">
        {entries.map((entry) => {
          const skill = catalogSkillFor(skills, entry.id);
          return (
            <CatalogSkillRow
              key={entry.id}
              entry={entry}
              skill={skill}
              connecting={connecting.has(entry.id)}
              connectDisabled={!loaded}
              toggling={skill ? toggling.has(skill.id) : false}
              onConnect={connect}
              onToggle={toggle}
              onManage={openManage}
            />
          );
        })}
        {own.map((skill) => (
          <OwnSkillRow
            key={skill.id}
            skill={skill}
            toggling={toggling.has(skill.id)}
            onToggle={toggle}
            onManage={openManage}
          />
        ))}
      </PluginRowList>

      <CreateSkillDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        onCloseAutoFocus={focusMenu}
      />
      <ImportSkillDialog
        open={importOpen}
        onOpenChange={setImportOpen}
        onCloseAutoFocus={focusMenu}
      />
      <ManageSkillDialog
        skill={managed}
        open={manage.open}
        toggling={managed ? toggling.has(managed.id) : false}
        onOpenChange={(open) =>
          setManage((current) =>
            open ? { ...current, open } : closeIfCurrent(current, undefined),
          )
        }
        onDone={(skillId) =>
          setManage((current) =>
            current.skillId === skillId
              ? closeIfCurrent(current, current.key ?? undefined)
              : current,
          )
        }
        onToggle={toggle}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (!(manage.key && focusSkillRow(manage.key))) {
            menuTriggerRef.current?.focus();
          }
        }}
      />
    </PluginSection>
  );
}

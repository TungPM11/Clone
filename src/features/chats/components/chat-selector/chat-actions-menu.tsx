"use client";

import { useChatMenu } from "@/features/projects/components/item-menus";
import { ButtonMenu } from "@/features/projects/components/menu";
import type { ChatSummary } from "../../types";

export function ChatActionsMenu({ chat }: { chat: ChatSummary }) {
  const menu = useChatMenu(chat);
  return (
    <>
      <ButtonMenu label="Chat options" entries={menu.headerEntries} />
      {menu.dialogs}
    </>
  );
}

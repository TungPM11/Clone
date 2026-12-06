import type { Metadata } from "next";
import { Suspense } from "react";
import { AppHeader } from "@/components/layout/app-header";
import { PageContainer } from "@/components/layout/page-container";
import { PageHeader } from "@/components/layout/page-header";
import { ChatsBrowser } from "@/features/chats/components/chats-browser";
import { ChatsSkeleton } from "@/features/chats/components/chats-skeleton";
import { requireSessionUserId } from "@/server/auth/session";
import { listUserChats } from "@/server/chats/list-user-chats";

export const metadata: Metadata = { title: "Chats" };

async function ChatsContent() {
  const userId = await requireSessionUserId();
  const chats = await listUserChats(userId);

  return <ChatsBrowser chats={chats} />;
}

export default function ChatsPage() {
  return (
    <PageContainer header={<AppHeader />}>
      <PageHeader
        title="Chats"
        description="Pick up any conversation right where you left off."
      />
      <Suspense fallback={<ChatsSkeleton />}>
        <ChatsContent />
      </Suspense>
    </PageContainer>
  );
}

import type { Metadata } from "next";
import { Suspense } from "react";
import { AppHeader } from "@/components/layout/app-header";
import { PageContainer } from "@/components/layout/page-container";
import { PageHeader } from "@/components/layout/page-header";
import { ProjectsBrowser } from "@/features/projects/components/projects-browser";
import { requireSessionUserId } from "@/server/auth/session";

export const metadata: Metadata = { title: "Projects" };

async function ProjectsContent() {
  await requireSessionUserId();
  return <ProjectsBrowser />;
}

export default function ProjectsPage() {
  return (
    <PageContainer header={<AppHeader />}>
      <PageHeader title="Projects" />
      <Suspense fallback={null}>
        <ProjectsContent />
      </Suspense>
    </PageContainer>
  );
}

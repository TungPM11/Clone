import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { AppHeader } from "@/components/layout/app-header";
import { PageContainer } from "@/components/layout/page-container";
import { ProjectDetail } from "@/features/projects/components/project-detail";
import { requireSessionUserId } from "@/server/auth/session";
import { projectIdSchema } from "@/server/chats/schemas";

export const metadata: Metadata = { title: "Project" };

type Params = PageProps<"/projects/[projectId]">["params"];

// Ownership is enforced by the API: the page only lists the user's own.
async function ProjectContent({ params }: { params: Params }) {
  const [{ projectId }] = await Promise.all([params, requireSessionUserId()]);
  if (!projectIdSchema.safeParse(projectId).success) {
    notFound();
  }
  return <ProjectDetail projectId={projectId} />;
}

export default function ProjectPage({
  params,
}: PageProps<"/projects/[projectId]">) {
  return (
    <PageContainer header={<AppHeader />}>
      <Suspense fallback={null}>
        <ProjectContent params={params} />
      </Suspense>
    </PageContainer>
  );
}

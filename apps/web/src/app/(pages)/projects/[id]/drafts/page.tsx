import { ProjectDrafts } from "@/app/components/projects/ProjectDrafts";

export default async function MatterDraftsPage({ searchParams }: {
    searchParams: Promise<{ intake?: string | string[] }>;
}) {
    return <ProjectDrafts noticeIntake={(await searchParams).intake === "notice"} />;
}

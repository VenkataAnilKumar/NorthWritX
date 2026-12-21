import { ProjectDrafts } from "@/app/components/projects/ProjectDrafts";

export default async function MatterDraftsPage({ searchParams }: {
    searchParams: Promise<{ intake?: string | string[]; product?: string | string[] }>;
}) {
    const { intake, product } = await searchParams;
    const initialProduct = typeof product === "string" && /^[a-f0-9-]{36}$/i.test(product) ? product : undefined;
    return <ProjectDrafts noticeIntake={intake === "notice"} initialProduct={initialProduct} />;
}

import type { Metadata } from "next";
import { AgentHome } from "@/app/components/agents/AgentHome";

export const metadata: Metadata = { title: "LexHub | NorthWrit" };

export default function LexHubPage() {
    return <AgentHome catalog />;
}

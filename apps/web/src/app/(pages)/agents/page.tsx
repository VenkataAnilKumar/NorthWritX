import type { Metadata } from "next";
import { AgentHome } from "@/app/components/agents/AgentHome";

export const metadata: Metadata = { title: "Agents | NorthWrit" };

export default function AgentsPage() {
    return <AgentHome />;
}

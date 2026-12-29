import type { AgentLibrary, AgentLibraryAction } from "@northwrit/contracts";
import { BookOpen, FileCheck2 } from "lucide-react";

export type LibraryProps = {
    data: AgentLibrary;
    busy: boolean;
    change: (action: AgentLibraryAction) => Promise<boolean>;
};

export const sampleNotice = { original: 30, amended: 47, ceiling: 45 } as const;

const publisher = "NorthWrit Official";

export function agentStarters(path: string, research: boolean) {
    const starters = [{
        id: "contract-notice@1" as const, publisher,
        name: "Contract Review", icon: FileCheck2, skill: "Notice period comparison", skillId: "notice-report@1",
        processing: "Rule-based. No model call.",
        access: "Requires Matter edit access. No external actions.",
        purpose: "Compare an amended notice period with the ceiling in your playbook.",
        inputs: "A saved draft with the agreement and amendment, both notice clauses and a rule you own.",
        method: "Evidence Review checks both pinned excerpts. Contract Review calculates the difference. Work Product Drafting prepares the report.",
        scope: "notice-report@1 · Rule-based · No model call",
        output: "A private report. You decide whether to share a draft with the Matter.",
        href: path + "/drafts?intake=notice",
    }];
    const memo = {
        id: "research-ai@1" as const, publisher,
        name: "Research Memo", icon: BookOpen, skill: "Ontario email formation", skillId: "research@2",
        processing: "Local Ollama Qwen2.5 3B",
        access: "Restricted to the designated Ontario pilot Matter and reviewer.",
        purpose: "Assess how two businesses may express an offer and acceptance by email.",
        inputs: "A synthetic Ontario scenario and five statutory provisions as of November 27, 2026.",
        method: "The model applies section 19 to the facts. NorthWrit inserts the statutory passages. You assess six claims in CiteCheck.",
        scope: "research@2 · Local Ollama Qwen2.5 3B",
        output: "A private memo. Approval shares it with the Matter and enables the Folio handoff.",
        href: path + "/agents?starter=memo",
    };
    return research ? [...starters, memo] : starters;
}

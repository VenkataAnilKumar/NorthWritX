import type { ReactNode } from "react";
import { WorkspaceWaves } from "../shared/WorkspaceGreeting";

export function AgentPageIntro({ title, description, children }: {
    title: string; description: string; children?: ReactNode;
}) {
    return <header className="agent-intro">
        <WorkspaceWaves />
        <h2 className="font-serif">{title}</h2>
        <p>{description}</p>
        {children}
    </header>;
}

"use client";

import { useRef, type RefObject } from "react";
import { AgentActivityButton } from "@/app/components/agents/AgentActivity";
import { SvgAssetIcon } from "@/app/components/ui/svg-asset-icon";
import quickActionsIcon from "../../../../public/icons/features/quick-actions.svg";
import { MoreHorizontal } from "lucide-react";
import { WorkspaceGreeting, WorkspaceWaves } from "../shared/WorkspaceGreeting";
import { useUserProfile } from "@/app/contexts/UserProfileContext";
import { LIQUID_GLASS_HOVER_CLASS, LIQUID_GLASS_SUBTLE_CLASS } from "@northwrit/ui";
import { ChatInput, type ChatInputHandle } from "./ChatInput";
import type { Document, Message, QuickAction } from "../shared/types";

interface InitialViewProps {
    showAgentActivity: boolean;
    onSubmit: (message: Message) => void;
    inputRef?: RefObject<ChatInputHandle | null>;
    onDocumentClick?: (document: Document) => void;
    quickActions: QuickAction[];
    onEditQuickActions: () => void;
}

export function InitialView({
    showAgentActivity,
    onSubmit,
    onDocumentClick,
    inputRef,
    quickActions,
    onEditQuickActions,
}: InitialViewProps) {
    const { profile } = useUserProfile();
    const localInputRef = useRef<ChatInputHandle>(null);
    const chatInputRef = inputRef ?? localInputRef;

    const visibleQuickActions = quickActions.filter((action) => action.enabled);

    function handleQuickAction(action: QuickAction) {
        const workflow = action.workflow;
        if (action.document_upload) {
            // The template-drafting default should open the picker on the
            // Templates tab, as the pre-database quick action did. Title is
            // the only stable handle the quick-action row exposes today; if
            // the user renames their copy the picker falls back to Files.
            const wantsTemplates =
                workflow.title.trim().toLowerCase() === "draft from template";
            chatInputRef.current?.startWorkflowDocumentSelection(
                workflow,
                action.prompt,
                wantsTemplates
                    ? { initialDocumentTab: "templates" }
                    : undefined,
            );
        } else {
            chatInputRef.current?.startWorkflow(workflow, action.prompt);
        }
    }

    return (
        <div className="workspace-welcome h-full w-full overflow-auto px-4 sm:px-6">
            <WorkspaceWaves />
            <WorkspaceGreeting assistant />
            <div className="mx-auto mt-8 w-full max-w-4xl xl:px-8">
                <ChatInput
                    ref={chatInputRef}
                    onSubmit={onSubmit}
                    onDocumentClick={onDocumentClick}
                    onCancel={() => {}}
                    isLoading={false}
                />
            </div>

            <div className="mx-auto w-full max-w-4xl px-0 pt-1 pb-3 xl:px-8">
                <div className="mb-6 flex flex-col items-center gap-2 text-center">
                    <p className="py-2 text-xs text-gray-500">
                        AI can make mistakes. Answers are not legal advice.
                    </p>
                    {showAgentActivity && <AgentActivityButton />}
                </div>

                {profile?.quickActionsVisible !== false && (
                    <div className="flex flex-col items-center">
                        <div className="group relative flex h-5 items-center justify-center">
                            <span className="flex items-center gap-1.5 text-xs font-medium text-gray-800">
                                <SvgAssetIcon
                                    src={quickActionsIcon}
                                    width={14}
                                    height={14}
                                    aria-hidden="true"
                                    className="h-3.5 w-3.5 shrink-0"
                                />
                                Quick actions
                            </span>
                            <button
                                type="button"
                                onClick={onEditQuickActions}
                                aria-label="Configure quick actions"
                                className="absolute left-full ml-1.5 flex h-5 w-5 items-center justify-center text-gray-400 opacity-0 transition-all hover:text-gray-700 group-hover:opacity-100 focus:opacity-100"
                            >
                                <MoreHorizontal className="h-3.5 w-3.5" />
                            </button>
                        </div>
                        <div className="mt-3 flex flex-wrap justify-center gap-2 text-xs">
                            {visibleQuickActions.map((action) => (
                                <button
                                    key={action.id}
                                    type="button"
                                    onClick={() => handleQuickAction(action)}
                                    className={`inline-flex h-8 items-center justify-center rounded-full px-3 font-medium text-gray-600 ${LIQUID_GLASS_SUBTLE_CLASS} ${LIQUID_GLASS_HOVER_CLASS} transition-all hover:text-gray-900 active:scale-[0.98] disabled:cursor-default disabled:opacity-45 disabled:active:scale-100`}
                                >
                                    {action.name?.trim() ||
                                        action.workflow.title}
                                </button>
                            ))}
                        </div>
                    </div>
                )}
            </div>
        </div>
    );
}

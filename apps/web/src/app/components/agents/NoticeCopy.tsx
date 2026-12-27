import { useEffect, useState } from "react";
import type { AgentPreset, LibraryRun, NoticeRun } from "@northwrit/contracts";
import { PillButtonUI } from "@northwrit/ui";
import { noticeRunApi } from "@/app/lib/northwritApi";
import { FieldLabel, FORM_CONTROL_GLASS_CLASS } from "../ui/form-field";
import { NoticeEvidence } from "./NoticeComparison";
import type { LibraryProps } from "./starters";

type Props = Pick<LibraryProps, "busy" | "change"> & { preset: AgentPreset; sources: LibraryRun[] };

export function NoticeCopy({ sources, ...props }: Props) {
    const [selected, setSelected] = useState("");
    const source = sources.find(row => row.id === selected);
    return <>
        <div>
            <FieldLabel htmlFor="preset-source">Review without a setup</FieldLabel>
            <select id="preset-source" className={FORM_CONTROL_GLASS_CLASS + " h-10"} value={source?.id ?? ""}
                disabled={props.busy} onChange={event => setSelected(event.target.value)}>
                <option value="">Choose a review</option>
                {sources.map(row => <option key={row.id} value={row.id}>
                    {row.matter} · {row.pending ? "Private" : "Saved"} · {new Date(row.created_at).toLocaleString()} · {row.id.slice(0, 8)}
                </option>)}
            </select>
        </div>
        {source && <Destination key={JSON.stringify([source.id, source.review_until, source.status])} {...props} source={source} cancel={() => setSelected("")} />}
    </>;
}

function Destination({ preset, source, busy, change, cancel }: Omit<Props, "sources"> & {
    source: LibraryRun; cancel: () => void;
}) {
    const [review, setReview] = useState<NoticeRun | null>();
    const { id, product_id, version_id, project_id, pending } = source;
    useEffect(() => {
        if (!pending || !product_id || !version_id) return;
        const controller = new AbortController();
        const { signal } = controller;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const client = noticeRunApi(project_id, product_id, version_id);
        client.read(id, signal).then(row => {
            if (signal.aborted) return;
            const remaining = Date.parse(row.review_until ?? "") - Date.now();
            if (row.id !== id || row.status !== "review" || !row.current_scope || row.expired ||
                !row.checkpoint || !row.finding || !(remaining > 0)) {
                setReview(null);
                return;
            }
            setReview(row);
            timer = setTimeout(() => setReview(null), remaining);
        }).catch(() => { if (!signal.aborted) setReview(null); });
        return () => {
            clearTimeout(timer);
            controller.abort();
        };
    }, [id, project_id, product_id, version_id, pending]);

    return <>
        <p>Copy settings to <strong>{source.matter}</strong> as a private draft. Test the evidence there before enabling it.</p>
        {preset.workflow?.instructions && <p className="whitespace-pre-wrap">Private reviewer instructions · {preset.workflow.instructions}</p>}
        {pending && (review?.finding ? <>
            <NoticeEvidence finding={review.finding} expanded />
            <p>The report stays private. Review by {new Date(review.review_until!).toLocaleString()}.
                Stopping the source review or letting it expire blocks this setup.</p>
        </> : review === undefined && product_id && version_id ? <p role="status">Checking evidence…</p>
            : <p role="alert">This review is unavailable or has changed. Cancel and choose a current review.</p>)}
        <div className="flex flex-wrap gap-2">
            <PillButtonUI tone="black" className="agent-action" disabled={busy || (pending && !review?.checkpoint)}
                onClick={() => void change({ action: "copy", revision: preset.revision, preset_id: preset.id,
                    source_run: id, ...(pending && review?.checkpoint && { private_checkpoint: review.checkpoint }) })}>
                Copy to Matter draft
            </PillButtonUI>
            <PillButtonUI tone="white" disabled={busy} onClick={cancel}>Cancel copy</PillButtonUI>
        </div>
    </>;
}

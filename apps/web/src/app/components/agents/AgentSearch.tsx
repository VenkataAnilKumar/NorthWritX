"use client";

import { useRef } from "react";
import { Search, X } from "lucide-react";
import { FormTextInput } from "@/app/components/ui/form-field";

export function AgentSearch({ label, value, onChange }: {
    label: string; value: string; onChange: (value: string) => void;
}) {
    const input = useRef<HTMLInputElement>(null);
    return <div className="agent-search relative mx-auto">
        <Search className="pointer-events-none absolute left-5 top-1/2 size-[18px] -translate-y-1/2" aria-hidden />
        <FormTextInput ref={input} className="pl-12 pr-12" type="search" aria-label={label} placeholder={label + "…"}
            value={value} onChange={event => onChange(event.target.value)} />
        {value && <button type="button" aria-label="Clear search" className="absolute right-3 top-1/2 -translate-y-1/2 rounded-full p-2 hover:bg-app-surface-active"
            onClick={() => {
                input.current?.focus();
                onChange("");
            }}><X size={16} aria-hidden /></button>}
    </div>;
}

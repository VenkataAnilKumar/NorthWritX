"use client";

import { useEffect, useState } from "react";
import { useUserProfile } from "@/app/contexts/UserProfileContext";

function salutation() {
    const hour = new Date().getHours();
    return hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
}

// The server may be in another time zone. Use local time only after mounting.
export function WorkspaceGreeting({ assistant = false }: { assistant?: boolean }) {
    const { profile } = useUserProfile();
    const [greeting, setGreeting] = useState("Welcome");
    useEffect(() => {
        const update = () => setGreeting(salutation());
        update();
        const timer = setInterval(update, 60000);
        return () => clearInterval(timer);
    }, []);
    const Heading = assistant ? "h1" : "h2";
    const name = profile?.displayName?.trim();
    return <Heading className="workspace-greeting font-serif">
        {greeting}{name && <>, <span>{name}</span></>}.
    </Heading>;
}

// Keep the curves stationary around the writing area when motion is reduced.
export function WorkspaceWaves() {
    return <svg className="workspace-waves" aria-hidden="true" viewBox="0 0 1200 420" preserveAspectRatio="none">
        {["translate(0 14)", "translate(1200 -12) scale(-1 1)"].map(transform =>
            <g key={transform} transform={transform} fill="none" stroke="currentColor" strokeWidth=".8">
                {Array.from({ length: 36 }, (_, index) => {
                    const t = index / 35;
                    return <path key={index} opacity={0.31 - 0.13 * t}
                        d={`M-25 ${55 + t * 271} C113 ${40 + t * 270} 151 ${255 - t * 130} 263 ${214 + t * 55} S425 ${216 + t * 168} 628 ${287 + t * 48}`} />;
                })}
            </g>)}
    </svg>;
}

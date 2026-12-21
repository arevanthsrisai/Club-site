"use client";

import { useEffect, useRef } from "react";

// Original 50-star distribution, seeded so server and client agree on first paint.
function constellation() {
    let seed = 1977;
    const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
    return Array.from({ length: 50 }, (_, id) => ({
        id,
        size: ["small", "medium", "large"][id % 3],
        style: {
            top: `${random() * 100}%`, left: `${random() * 100}%`,
            animationDuration: `${2 + random() * 3}s`, animationDelay: `${random() * 2}s`,
        },
    }));
}
const stars = constellation();

export default function StarBackground() {
    const sky = useRef<HTMLDivElement>(null);
    useEffect(() => {
        const layer = sky.current!;
        const enabled = matchMedia("(pointer:fine) and (prefers-reduced-motion:no-preference)");
        function move(event: PointerEvent) {
            if (event.pointerType !== "mouse") return;
            layer.style.setProperty("--dx", `${(event.clientX / innerWidth - .5) * 32}px`);
            layer.style.setProperty("--dy", `${(event.clientY / innerHeight - .5) * 24}px`);
        }
        function configure() {
            window.removeEventListener("pointermove", move);
            if (enabled.matches) window.addEventListener("pointermove", move, { passive: true });
        }
        configure();
        enabled.addEventListener("change", configure);
        return () => {
            enabled.removeEventListener("change", configure);
            window.removeEventListener("pointermove", move);
        };
    }, []);
    return (
        <div ref={sky} className="stars" aria-hidden="true">
            {[0, 1].map(depth => (
                <div key={depth} className="sky-plane">
                    {stars.filter(star => Number(star.size === "large") === depth).map(star => (
                        <div key={star.id} className={`star ${star.size}`} style={star.style} />
                    ))}
                </div>
            ))}
            <div className="shooting-star" style={{ top: "20%", left: "30%" }} />
            <div className="shooting-star" style={{ top: "60%", left: "70%", animationDelay: "2s" }} />
        </div>
    );
}

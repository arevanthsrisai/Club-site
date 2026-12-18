"use client";
import { useEffect, useRef } from "react";

export default function Metric({value}: {value:number}) {
    const ref = useRef<HTMLSpanElement>(null);
    useEffect(() => {
        const label = ref.current!;
        const reduce = matchMedia('(prefers-reduced-motion: reduce)');
        if (!('IntersectionObserver' in window) || reduce.matches || !value || document.documentElement.hasAttribute('data-lite')) return;
        let frame = 0;
        const observer = new IntersectionObserver(([entry]) => {
            if (!entry.isIntersecting) return;
            observer.disconnect();
            const start = performance.now();
            function tick(now:number) {
                const t = reduce.matches ? 1 : Math.min(1, Math.max(0,(now-start)/480));
                label.textContent = String(Math.round(value * (1 - (1-t)**3)));
                if (t < 1) frame = requestAnimationFrame(tick);
            }
            frame = requestAnimationFrame(tick);
        });
        observer.observe(label);
        return () => { observer.disconnect(); cancelAnimationFrame(frame); };
    },[value]);
    // The parent link independently announces the final number, never a partial count.
    return <span ref={ref} aria-hidden="true" className="block text-3xl tabular-nums font-bold text-white leading-none">{value}</span>;
}

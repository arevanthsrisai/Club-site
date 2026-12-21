"use client";

import { useEffect } from "react";
import { animate, motion, useMotionValue, useTransform } from "motion/react";

export default function Metric({ value }: { value: number }) {
    // Show the first snapshot immediately. Live updates start from the current
    // frame, even when another snapshot arrives before the count settles.
    const count = useMotionValue(value);
    const rounded = useTransform(count, (current) => Math.round(current));

    useEffect(() => {
        if (count.get() === value) return;
        const preference = window.matchMedia("(prefers-reduced-motion: reduce)");
        if (preference.matches || document.documentElement.hasAttribute("data-lite")) {
            count.jump(value);
            return;
        }

        const animation = animate(count, value, { duration: 0.32, ease: "easeOut" });
        const finish = () => count.jump(value);
        preference.addEventListener("change", finish);
        return () => {
            preference.removeEventListener("change", finish);
            animation.stop();
        };
    }, [count, value]);

    // The parent link independently announces the final number, never a partial count.
    return <motion.span aria-hidden="true" className="metric-value">{rounded}</motion.span>;
}

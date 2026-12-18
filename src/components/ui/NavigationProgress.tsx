"use client";

import { Suspense, useEffect, useRef, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";

// Route and query-only transitions share a delayed, transform-only progress
// indicator. No interval or React renders while the bar is moving.
function ProgressBar() {
    const pathname = usePathname();
    const search = useSearchParams();
    const [visible, setVisible] = useState(false);
    const timer = useRef<number | undefined>(undefined);

    useEffect(() => {
        setVisible(false);
        const start = () => {
            window.clearTimeout(timer.current);
            timer.current = window.setTimeout(() => {
                setVisible(true);
                timer.current = window.setTimeout(() => setVisible(false), 10000);
            }, 120);
        };
        const onClick = (event: MouseEvent) => {
            if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
            const anchor = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>("a[href]") : null;
            if (!anchor || anchor.target === "_blank" || anchor.hasAttribute("download")) return;
            if (anchor.origin !== location.origin) return;
            if (anchor.pathname === location.pathname && anchor.search === location.search) return;
            start();
        };
        const onPopState = () => {
            if (location.pathname !== pathname || new URLSearchParams(location.search).toString() !== search.toString()) start();
        };
        document.addEventListener("click", onClick, true);
        window.addEventListener("popstate", onPopState);
        return () => {
            document.removeEventListener("click", onClick, true);
            window.removeEventListener("popstate", onPopState);
            window.clearTimeout(timer.current);
        };
    }, [pathname, search]);

    return visible ? <div aria-hidden="true" className="navigation-progress" /> : null;
}

export default function NavigationProgress() {
    return <Suspense fallback={null}><ProgressBar /></Suspense>;
}

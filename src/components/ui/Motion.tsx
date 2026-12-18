"use client";

import { useEffect } from 'react';
import { usePathname } from 'next/navigation';

// Progressive enhancement: content never starts hidden. Observe only added subtrees,
// including streamed route segments and late Firestore results, not style changes.
export default function Motion() {
    const path = usePathname();
    useEffect(() => {
        const reduce = matchMedia('(prefers-reduced-motion: reduce)');
        const nav = navigator as Navigator & {deviceMemory?: number; connection?: {saveData?: boolean}};
        const lite = nav.connection?.saveData || (nav.deviceMemory ?? 8) <= 4 || (nav.hardwareConcurrency || 8) <= 4;
        if (!('IntersectionObserver' in window)) return;
        const root = document.documentElement;
        const selector = '[data-reveal], main section:not(.masthead), main .section-title, main .surface:not(.team-tile > .surface), .team-tile, .event-card, .gallery-tile';
        const observer = new IntersectionObserver(entries => {
            let index = 0;
            for (const { target, isIntersecting } of entries) {
                if (!isIntersecting) continue;
                observer.unobserve(target);
                if (target.hasAttribute('data-seen') || target.matches(':focus-within')) continue;
                target.setAttribute('data-seen', '');
                if (!reduce.matches && !lite && !target.closest('dialog') && index < 10) {
                    target.animate([{opacity:.45, translate:'0 12px'}, {opacity:1, translate:'0 0'}], {
                        duration:380, delay:Math.min(index++, 4)*38, fill:'backwards', easing:'cubic-bezier(.16,.8,.25,1)'
                    });
                }
            }
        });
        function watch(node: Element) {
            if (node.matches(selector)) observer.observe(node);
            node.querySelectorAll(selector).forEach(el => observer.observe(el));
        }
        const changes = new MutationObserver(records => {
            for (const record of records) {
                for (const node of record.removedNodes) if (node instanceof Element) {
                    observer.unobserve(node);
                    node.querySelectorAll(selector).forEach(el => observer.unobserve(el));
                }
                for (const node of record.addedNodes) if (node instanceof Element) watch(node);
            }
        });
        function configure() {
            root.toggleAttribute('data-lite', !!lite);
            if (reduce.matches || lite) {
                observer.disconnect(); changes.disconnect();
            } else {
                watch(document.body);
                changes.observe(document.body, {childList:true, subtree:true});
            }
        }
        configure();
        reduce.addEventListener('change',configure);
        return () => {
            reduce.removeEventListener('change',configure);
            changes.disconnect(); observer.disconnect();
        };
    }, [path]);
    return null;
}

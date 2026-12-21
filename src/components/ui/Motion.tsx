"use client";

import { useEffect } from 'react';
import { usePathname } from 'next/navigation';

// Streamed links may still be hydrating when the observer runs. Keep reveal
// state off React-owned DOM nodes and let removed elements be collected.
const revealed = new WeakSet<Element>();

// Progressive enhancement: content never starts hidden. Observe only added subtrees,
// including streamed route segments and late Firestore results, not style changes.
export default function Motion() {
    const path = usePathname();
    useEffect(() => {
        const reduce = matchMedia('(prefers-reduced-motion: reduce)');
        const nav = navigator as Navigator & {deviceMemory?: number; connection?: {saveData?: boolean}};
        const lite = nav.connection?.saveData || (nav.deviceMemory ?? 8) <= 2;
        if (!('IntersectionObserver' in window)) return;
        const root = document.documentElement;
        const selector = '[data-reveal], #main-content .section-title, .reading section, .contact-grid .surface, .directory-empty, .alumni-profile, .event-cover + section, .resource-card, .club-feed > *, .team-tile, [aria-label="Open forms"] a, .profile-sheet, .auth-sheet, .response-sheet';
        const running = new Set<Animation>();
        function stopReveals() {
            for (const animation of running) animation.cancel();
            running.clear();
        }
        const observer = new IntersectionObserver(entries => {
            let index = 0;
            for (const { target, isIntersecting } of entries) {
                if (!isIntersecting) continue;
                observer.unobserve(target);
                if (revealed.has(target) || target.matches(':focus-within')) continue;
                revealed.add(target);
                if (!reduce.matches && !target.closest('dialog') && index < 10) {
                    const animation = target.animate([{opacity:.28, translate:'0 20px'}, {opacity:1, translate:'0 0'}], {
                        duration:lite ? 320 : 620, delay:Math.min(index++, 4)*68, fill:'backwards', easing:'cubic-bezier(.16,.8,.25,1)'
                    });
                    running.add(animation);
                    animation.onfinish = animation.oncancel = () => { running.delete(animation); };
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
            if (reduce.matches) {
                stopReveals();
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
            stopReveals();
            changes.disconnect(); observer.disconnect();
        };
    }, [path]);
    return null;
}

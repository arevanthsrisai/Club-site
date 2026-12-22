"use client";

import { useLayoutEffect, useRef, type ReactNode } from "react";

/** Mount only while open. The browser owns focus containment, nested Escape
 * handling, and focus restoration, including on route changes. */
export default function Modal({ children, label, labelledBy, describedBy, onDismiss, className = "items-center justify-center p-3 sm:p-5" }: {
    children: ReactNode;
    label?: string;
    labelledBy?: string;
    describedBy?: string;
    onDismiss: () => void;
    className?: string;
}) {
    const ref = useRef<HTMLDialogElement>(null);

    useLayoutEffect(() => {
        const dialog = ref.current!;
        dialog.showModal();
        dialog.querySelector<HTMLElement>("[data-initial-focus]")?.focus();
        return () => dialog.close();
    }, []);

    return (
        <dialog
            ref={ref}
            aria-label={label}
            aria-labelledby={labelledBy}
            aria-describedby={describedBy}
            className={`relu-modal ${className}`}
            onCancel={(event) => {
                event.preventDefault();
                onDismiss();
            }}
            onClick={(event) => {
                if (event.target === event.currentTarget) onDismiss();
            }}
        >
            {children}
        </dialog>
    );
}
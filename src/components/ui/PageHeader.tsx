import React from "react";

/**
 * Shared admin page header. Keeps every tab's title block, subtitle and
 * primary action aligned on one baseline with identical spacing.
 */
export default function PageHeader({
    title,
    subtitle,
    icon,
    actions,
}: {
    title: string;
    subtitle?: string;
    icon?: React.ReactNode;
    actions?: React.ReactNode;
}) {
    return (
        <div className="workspace-heading flex flex-wrap items-end justify-between gap-4 mb-6 border-b border-white/10 pb-5 sm:mb-8">
            <div className="min-w-0">
                <h1 className="text-2xl md:text-3xl tracking-tight font-bold flex items-center gap-3">
                    {icon && <span aria-hidden="true" className="text-blue-400 shrink-0">{icon}</span>}
                    <span className="min-w-0">{title}</span>
                </h1>
                {subtitle && <p className="text-gray-400 mt-1.5 text-sm md:text-base">{subtitle}</p>}
            </div>
            {actions && <div className="flex max-w-full flex-wrap items-center gap-2">{actions}</div>}
        </div>
    );
}

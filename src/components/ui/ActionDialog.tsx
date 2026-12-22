"use client";

import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import Modal from "./Modal";

type Options = {
    title: string;
    description: string;
    action: string;
    destructive?: boolean;
    field?: { label: string; initial?: string; maxLength?: number; multiline?: boolean; validate?: (value: string) => boolean };
};
type Request = { options: Options; owner: symbol; pathname: string; resolve: (value: string | null) => void };
const DialogContext = createContext<{ open: (request: Request) => void; cancel: (owner: symbol) => void } | null>(null);

export function useActionDialog() {
    const context = useContext(DialogContext);
    if (!context) throw new Error("ActionDialogProvider is missing.");
    const { open, cancel } = context;
    const [owner] = useState(() => Symbol());
    const mounted = useRef(false);
    const pathname = usePathname();
    useEffect(() => {
        mounted.current = true;
        return () => { mounted.current = false; cancel(owner); };
    }, [cancel, owner]);
    return useCallback(async (options: Options) => {
        const result = await new Promise<string | null>(resolve => open({ options, owner, pathname, resolve }));
        return mounted.current ? result : null;
    }, [open, owner, pathname]);
}

export function ActionDialogProvider({ children }: { children: ReactNode }) {
    const pathname = usePathname();
    const [request, setRequest] = useState<Request | null>(null);
    const pending = useRef<Request | null>(null);
    const settle = useCallback((value: string | null) => {
        const current = pending.current;
        pending.current = null;
        setRequest(null);
        current?.resolve(value);
    }, []);
    const open = useCallback((next: Request) => {
        if (pending.current) { next.resolve(null); return; }
        pending.current = next;
        setRequest(next);
    }, []);
    useEffect(() => {
        if (pending.current && pending.current.pathname !== pathname) settle(null);
    }, [pathname, settle]);
    useEffect(() => () => { pending.current?.resolve(null); pending.current = null; }, []);
    const cancel = useCallback((owner: symbol) => { if (pending.current?.owner === owner) settle(null); }, [settle]);
    return <DialogContext.Provider value={{ open, cancel }}>
        {children}
        {request && request.pathname === pathname && <ActionPanel options={request.options} settle={settle} />}
    </DialogContext.Provider>;
}

function ActionPanel({ options, settle }: { options: Options; settle: (value: string | null) => void }) {
    const uid = useId();
    const { field } = options;
    const [value, setValue] = useState(field?.initial ?? "");
    const valid = !field || (field.validate ? field.validate(value) : Boolean(value.trim()));
    const inputClass = "mt-2 w-full rounded-xl border border-white/20 bg-white/5 p-3 text-white";
    return <Modal labelledBy={`${uid}-title`} describedBy={`${uid}-description`} onDismiss={() => settle(null)}>
        <form onSubmit={(event) => { event.preventDefault(); if (valid) settle(value); }}
            className="w-full max-w-md max-h-[calc(100dvh-2rem)] overflow-y-auto rounded-2xl border border-white/10 bg-[#0c0f19] p-5 text-white shadow-2xl sm:p-6">
            <h2 id={`${uid}-title`} className="text-xl font-bold">{options.title}</h2>
            <p id={`${uid}-description`} className="mt-2 whitespace-pre-line [overflow-wrap:anywhere] text-sm text-gray-300">{options.description}</p>
            {field && <label className="mt-4 block text-sm font-medium">
                {field.label}
                {field.multiline ? <textarea data-initial-focus={!options.destructive ? "" : undefined} className={inputClass} rows={4} maxLength={field.maxLength} value={value} onChange={event => setValue(event.target.value)} />
                    : <input data-initial-focus={!options.destructive ? "" : undefined} className={inputClass} type="text" autoComplete="off" maxLength={field.maxLength} value={value} onChange={event => setValue(event.target.value)} />}
            </label>}
            <div className="mt-5 flex flex-wrap justify-end gap-2">
                <button type="button" data-initial-focus={!field || options.destructive ? "" : undefined} onClick={() => settle(null)}
                    className="rounded-xl border border-white/20 px-4 py-2.5 text-sm font-semibold hover:bg-white/10">Cancel</button>
                <button type="submit" disabled={!valid}
                    className={`rounded-xl px-4 py-2.5 text-sm font-semibold disabled:opacity-50 ${options.destructive ? "bg-red-700 hover:bg-red-600" : "bg-blue-700 hover:bg-blue-600"}`}>{options.action}</button>
            </div>
        </form>
    </Modal>;
}

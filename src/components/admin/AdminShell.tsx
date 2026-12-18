"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { Menu } from "lucide-react";
import { useAuth } from "@/lib/auth";
import Modal from "@/components/ui/Modal";
import Sidebar from "./Sidebar";

export default function AdminShell({ children }: { children: React.ReactNode }) {
    const { user, profile, loading } = useAuth();
    const pathname = usePathname();
    const [open, setOpen] = useState(false);
    const [desktop, setDesktop] = useState(false);

    useEffect(() => {
        const breakpoint = window.matchMedia("(min-width: 1024px)");
        const sync = () => {
            setDesktop(breakpoint.matches);
            setOpen(false);
        };
        sync();
        breakpoint.addEventListener("change", sync);
        return () => breakpoint.removeEventListener("change", sync);
    }, []);

    useEffect(() => { setOpen(false); }, [pathname]);

    if (profile?.status === "onboarding" || profile?.role === "pending" || !user || !profile || loading) {
        return <main className="min-h-dvh bg-[#0a0a0a] text-white">{children}</main>;
    }

    return (
        <div className="flex min-h-dvh bg-[#090b12] text-white">
            <a href="#admin-content" className="skip-link">Skip to content</a>
            <div className="sticky top-0 hidden h-dvh w-64 shrink-0 lg:block">
                {desktop && <Sidebar profile={profile} email={user.email} />}
            </div>
            <div className="min-w-0 flex-1">
                <header className="sticky top-0 z-40 flex items-center justify-between border-b border-white/10 bg-[#0c0f19] px-4 py-2 lg:hidden">
                    <span className="min-w-0 truncate text-lg font-semibold">ReLU <span className="text-blue-300">{profile.displayName}</span></span>
                    <button
                        type="button"
                        aria-label="Open navigation"
                        aria-expanded={open}
                        aria-haspopup="dialog"
                        onClick={() => setOpen(true)}
                        className="ml-2 grid size-11 shrink-0 place-items-center rounded-xl bg-white/10"
                    >
                        <Menu size={20} aria-hidden="true" />
                    </button>
                </header>
                {open && !desktop && (
                    <Modal label="Account navigation" onDismiss={() => setOpen(false)} className="justify-start pr-8">
                        <Sidebar profile={profile} email={user.email} onClose={() => setOpen(false)} />
                    </Modal>
                )}
                <main id="admin-content" tabIndex={-1} className="mx-auto w-full max-w-[100rem] overflow-x-auto p-4 sm:p-6 xl:p-8">
                    {children}
                </main>
            </div>
        </div>
    );
}

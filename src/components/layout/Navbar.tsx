"use client";

import Link from "next/link";
import Image from "next/image";
import dynamic from "next/dynamic";
import { usePathname } from "next/navigation";
import { useState, useEffect, useRef } from "react";
import { useAuth } from "@/lib/auth";
import { db } from "@/lib/firebase";
import { doc, onSnapshot } from "firebase/firestore";
import { Book, Bot, ChevronDown, Code, GraduationCap, History, Home, Mail, Menu, Megaphone, Users, X } from "lucide-react";
import Modal from "@/components/ui/Modal";

const NotificationBell = dynamic(() => import("@/components/public/NotificationBell"));
const links = [
    { name: "Home", path: "/", icon: Home },
    { name: "About", path: "/about", icon: Users },
    { name: "Ex-Core", path: "/ex-core", icon: History },
    { name: "Events", path: "/events", icon: Megaphone },
    { name: "Alumni", path: "/alumni", icon: GraduationCap },
];
const contact = { name: "Contact", path: "/contact", icon: Mail };
const resources = [
    { name: "All Resources", path: "/resources", icon: Book },
    { name: "AI/ML", path: "/resources?category=AIML", icon: Bot },
    { name: "DSA", path: "/resources?category=DSA", icon: Code },
];

function StudentAccount({ uid, initial }: { uid: string; initial: string }) {
    const [avatar, setAvatar] = useState<string | null>(null);
    useEffect(() => onSnapshot(doc(db, "users", uid), (snapshot) => {
        setAvatar(snapshot.data()?.photoURL || null);
    }, () => setAvatar(null)), [uid]);

    return (
        <>
            <NotificationBell uid={uid} />
            <Link href="/profile" aria-label="My Profile" className="grid h-11 w-11 place-items-center rounded-full hover:bg-white/10">
                {avatar ? (
                    <Image src={avatar} alt="" width={32} height={32} className="size-8 rounded-full object-cover" />
                ) : (
                    <span className="grid size-8 place-items-center rounded-full bg-gradient-to-br from-blue-600 to-purple-700 text-sm font-bold">{initial}</span>
                )}
            </Link>
        </>
    );
}

export default function Navbar() {
    const pathname = usePathname();
    const { user, profile, loading } = useAuth();
    const [mobileOpen, setMobileOpen] = useState(false);
    const [resourcesOpen, setResourcesOpen] = useState(false);
    const disclosure = useRef<HTMLDivElement>(null);
    const trigger = useRef<HTMLButtonElement>(null);

    useEffect(() => {
        setMobileOpen(false);
        setResourcesOpen(false);
    }, [pathname]);

    useEffect(() => {
        if (!resourcesOpen && !mobileOpen) return;
        const breakpoint = window.matchMedia("(min-width: 1024px)");
        const close = () => {
            setMobileOpen(false);
            setResourcesOpen(false);
        };
        const outside = (event: PointerEvent) => {
            if (!disclosure.current?.contains(event.target as Node)) setResourcesOpen(false);
        };
        breakpoint.addEventListener("change", close);
        if (resourcesOpen) document.addEventListener("pointerdown", outside);
        return () => {
            breakpoint.removeEventListener("change", close);
            document.removeEventListener("pointerdown", outside);
        };
    }, [resourcesOpen, mobileOpen]);

    function current(path: string) {
        if (pathname === path) return "page";
        if (path !== "/" && pathname.startsWith(`${path}/`)) return "location";
        return undefined;
    }

    return (
        <header className="fixed inset-x-0 top-3 z-50 px-3 sm:top-5 sm:px-6">
            <nav aria-label="Main" className="relative mx-auto flex max-w-5xl items-center justify-between gap-1 rounded-full border border-white/15 bg-[#0b0e18]/95 py-1.5 pl-5 pr-2 shadow-xl shadow-black/25 lg:gap-3 lg:pl-6 lg:pr-3">
                <Link href="/" aria-label="ReLU home" className="inline-flex min-h-11 items-center rounded-lg">
                    <Image src="/images/light_text_logo.png" loading="eager" width={80} height={37} alt="ReLU" className="w-[4.25rem] sm:w-20" />
                </Link>
                <div className="hidden items-center lg:flex">
                    {links.map(({ name, path }) => (
                        <Link key={path} href={path} aria-current={current(path)} className="nav-item">{name}</Link>
                    ))}
                    <div
                        ref={disclosure}
                        className="relative"
                        onBlur={(event) => {
                            if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setResourcesOpen(false);
                        }}
                        onKeyDown={(event) => {
                            if (event.key === "Escape" && resourcesOpen) {
                                setResourcesOpen(false);
                                trigger.current?.focus();
                            }
                        }}
                    >
                        <button
                            ref={trigger}
                            type="button"
                            onClick={() => setResourcesOpen((open) => !open)}
                            aria-expanded={resourcesOpen}
                            aria-controls="resources-menu"
                            aria-current={current("/resources")}
                            className="nav-item"
                        >
                            Resources <ChevronDown size={14} aria-hidden="true" className={resourcesOpen ? "rotate-180" : ""} />
                        </button>
                        <div hidden={!resourcesOpen} id="resources-menu" className="absolute left-1/2 top-full mt-3 max-h-[calc(100dvh-6rem)] w-52 -translate-x-1/2 overflow-y-auto rounded-2xl border border-white/15 bg-[#10131e] p-2 shadow-2xl">
                            {resources.map(({ name, path, icon: Icon }) => (
                                <Link key={path} href={path} onClick={() => setResourcesOpen(false)} className="nav-item w-full justify-start rounded-xl">
                                    <Icon size={16} aria-hidden="true" /> {name}
                                </Link>
                            ))}
                        </div>
                    </div>
                    <Link href={contact.path} aria-current={current(contact.path)} className="nav-item">{contact.name}</Link>
                </div>
                <div className="ml-auto flex items-center justify-end gap-1 lg:ml-0 lg:min-w-28">
                    {loading ? <span className="w-20" /> : user ? (
                        profile ? (
                            <a href="/api/session" className="nav-item bg-white/10" aria-label="Admin Dashboard">
                                <span className="hidden sm:inline">Admin</span> Dashboard
                            </a>
                        ) : <StudentAccount key={user.uid} uid={user.uid} initial={user.email?.charAt(0).toUpperCase() || "U"} />
                    ) : (
                        <Link href="/auth/login" className="inline-flex min-h-11 items-center rounded-full bg-white px-4 text-sm font-bold text-slate-950 transition-colors hover:bg-blue-100 sm:px-6">Sign In</Link>
                    )}
                    <button
                        type="button"
                        onClick={() => setMobileOpen(true)}
                        aria-label="Open menu"
                        aria-haspopup="dialog"
                        aria-expanded={mobileOpen}
                        className="grid size-11 place-items-center rounded-full bg-white/10 lg:hidden"
                    >
                        <Menu size={20} aria-hidden="true" />
                    </button>
                </div>
            </nav>
            {mobileOpen && (
                <Modal label="Navigation" onDismiss={() => setMobileOpen(false)} className="items-start justify-center p-3 sm:p-5">
                    <nav aria-label="Mobile" className="w-full max-w-xl rounded-3xl border border-white/15 bg-[#10131e] p-3 shadow-2xl">
                        <div className="mb-2 flex items-center justify-between pl-3">
                            <span className="font-semibold">ReLU Club</span>
                            <button type="button" aria-label="Close menu" onClick={() => setMobileOpen(false)} className="grid size-11 place-items-center rounded-full bg-white/10">
                                <X size={20} aria-hidden="true" />
                            </button>
                        </div>
                        <div className="grid gap-1 sm:grid-cols-2">
                            {[...links, contact, ...resources].map(({ name, path, icon: Icon }) => (
                                <Link key={path} href={path} aria-current={current(path)} onClick={() => setMobileOpen(false)} className="nav-item justify-start gap-3 rounded-xl">
                                    <Icon size={17} aria-hidden="true" />{name}
                                </Link>
                            ))}
                        </div>
                    </nav>
                </Modal>
            )}
        </header>
    );
}

"use client";

/* eslint-disable @next/next/no-img-element */
import Link, { useAccess, useWorkspace } from "@/components/admin/Workspace";
import { useRouter, usePathname } from "next/navigation";
import type { AdminProfile } from "@/types";
import { useSignOut } from "@/lib/auth";
import { subscribeToMessages } from "@/services/messages";
import { unsolvedCount } from "@/lib/messageWorkflow";
import { EX_CORE_ROLE } from "@/lib/roles";
import { useEffect, useState } from "react";
import {
    Mail, LogOut, LayoutDashboard, Calendar, ClipboardList, Users,
    BookOpen, Image as ImageIcon, Images, Shield, Home, Skull, X, MessageSquare,
    GraduationCap, Activity, History, UserRound, Search
} from "lucide-react";

export default function Sidebar({ profile, email, onClose }: {
    profile: AdminProfile;
    email: string | null;
    onClose?: () => void;
}) {
    const signOut = useSignOut();
    const router = useRouter();
    const [term,setTerm] = useState('');
    const { isCTO, permissions } = useAccess();
    const [unresolvedCount, setUnresolvedCount] = useState(0);
    // Ex-Core hand-off accounts have zero admin control: they only get their
    // own profile and their Ex-Core settings in the sidebar.
    const isExCore = profile.role === EX_CORE_ROLE.id || Boolean(profile.exCoreAt);

    useEffect(() => {
        // Messages are admin-only (Firestore rules deny Ex-Core reads), so the
        // badge subscription must not run for Ex-Core accounts.
        if (isExCore || (!isCTO && !permissions.includes("messages.manage"))) return;
        const unsubscribe = subscribeToMessages((msgs) => {
            setUnresolvedCount(unsolvedCount(msgs));
        });
        return () => unsubscribe();
    }, [profile.uid, isExCore, isCTO, permissions]);

    const handleLogout = async () => {
        if (await signOut())
            router.push("/auth/login");
    };

    return (
        <aside
            className="flex h-full w-full max-w-80 flex-col overflow-y-auto border-r border-white/10 bg-[#0c0f19] p-4"
            onClick={(event) => {
                if ((event.target as Element).closest("a")) onClose?.();
            }}
        >
            <div className="mb-4 flex items-center justify-between pl-2">
                <h2 className="text-xl font-bold tracking-tight text-blue-200">
                    {isExCore ? "ReLU Member" : "ReLU Admin"}
                </h2>
                {onClose && (
                    <button type="button" onClick={onClose} aria-label="Close navigation" className="grid size-11 place-items-center rounded-xl bg-white/10">
                        <X size={20} aria-hidden="true" />
                    </button>
                )}
            </div>
            {!isExCore && (
                <label className="workspace-search">
                    <Search size={16} aria-hidden="true" />
                    <input type="search" aria-label="Find an admin tool" placeholder="Find an admin tool…"
                        value={term} onChange={e => setTerm(e.target.value)} />
                </label>
            )}
            <nav aria-label="Account" className="mb-5 flex-1 space-y-1">
                {isExCore ? (
                    /* Ex-Core accounts: own profile + own Ex-Core settings only. */
                    <>
                        <NavLink search={term} href="~/ex-core/settings" icon={<History size={20} />} label="Ex-Core Settings" />
                        <NavLink search={term} href="~/profile" icon={<UserRound size={20} />} label="My Profile" />
                    </>
                ) : (
                    <>
                        <NavLink search={term} href="~" icon={<LayoutDashboard size={20} />} label="Dashboard" />
                        <NavLink search={term} href="~/events" icon={<Calendar size={20} />} label="Events" />
                        <NavLink search={term} href="~/students" icon={<GraduationCap size={20} />} label="Students" />
                        <NavLink search={term} href="~/settings" icon={<BookOpen size={20} />} label="Settings" />
                        <NavLink search={term} href="~/invitations" icon={<Mail size={20} />} label="Invitations" />
                        <NavLink search={term} href="~/team" icon={<Users size={20} />} label="Team Members" />
                        <NavLink search={term} href="~/forms" icon={<ClipboardList size={20} />} label="Forms" />
                        <div className="h-px bg-white/10 my-2" />
                        <NavLink search={term} href="~/resources" icon={<BookOpen size={20} />} label="Resources" />
                        <NavLink search={term} href="~/gallery" icon={<ImageIcon size={20} />} label="Gallery" />
                        <NavLink search={term} href="~/image-stash" icon={<Images size={20} />} label="Image Stash" />
                        <NavLink search={term} href="~/messages" icon={<MessageSquare size={20} />} label="Messages" badge={unresolvedCount > 0 ? unresolvedCount : undefined} />
                        <NavLink search={term} href="~/alumni" icon={<GraduationCap size={20} />} label="Alumni" />
                        <NavLink search={term} href="~/logs" icon={<Activity size={20} />} label="Activity Log" />

                        {/* Ex-Core manager - CTO only (feature permission: excore.manage) */}
                        {(isCTO || permissions.includes('excore.manage')) && (
                            <>
                                <div className="h-px bg-white/10 my-2" />
                                <NavLink search={term} href="~/ex-core" icon={<History size={20} />} label="Ex-Core" />
                            </>
                        )}

                        {/* Manage Admins - CTO Only */}
                                                {isCTO && (
                            <>
                                <div className="h-px bg-white/10 my-2" />
                                <NavLink search={term} href="~/admins" icon={<Shield size={20} />} label="Manage Admins" />
                            </>
                        )}

                        {/* Doomsday Link - CTO Only */}
                                                {isCTO && (
                            <>
                                <div className="h-px bg-red-500/30 my-2" />
                                <NavLink search={term} href="~/doomsday" icon={<Skull size={20} className="text-red-500" />} label="Doomsday" className="text-red-400 hover:bg-red-500/10 hover:text-red-500" />
                            </>
                        )}
                    </>
                )}
                {term.trim() && <p className="workspace-no-results" role="status">No matching tools. Try another name.</p>}
            </nav>

            <div className="pt-4 border-t border-white/10 space-y-2 mt-auto">
                {/* Profile Summary */}
                <Link href="~/profile" className="flex items-center gap-3 p-2 rounded-lg hover:bg-white/5 transition-colors group">
                    <div className="w-8 h-8 rounded-full bg-blue-500 flex items-center justify-center overflow-hidden shrink-0">
                        {profile.photoURL ? (
                            <img src={profile.photoURL} alt="" className="w-full h-full object-cover" />
                        ) : (
                            <span className="font-bold">{email?.[0].toUpperCase()}</span>
                        )}
                    </div>
                    <div className="overflow-hidden">
                        <p className="text-sm font-bold truncate text-white">{profile.displayName || "Admin"}</p>
                        <p className="text-xs text-gray-400 truncate">{email}</p>
                    </div>
                </Link>

                <div className="space-y-1">
                    <Link href="/" className="flex items-center gap-3 text-gray-400 hover:text-white transition-colors w-full min-h-11 p-2 text-sm">
                        <Home size={16} />
                        <span>View Site</span>
                    </Link>
                    <button
                        onClick={handleLogout}
                        className="flex items-center gap-3 text-red-400 hover:text-red-300 transition-colors w-full min-h-11 p-2 text-left text-sm"
                    >
                        <LogOut size={16} />
                        <span>Sign Out</span>
                    </button>
                </div>
            </div>
        </aside>
    );
}

function NavLink({ search, href, icon, label, className, badge }: { search:string; href: string; icon: React.ReactNode; label: string; className?: string; badge?: number }) {
    const pathname = usePathname();
    // Stay highlighted on nested routes (e.g. Events while creating /admin/events/new or opening a detail page).
    const base = useWorkspace();
    if (!label.toLowerCase().includes(search.trim().toLowerCase())) return null;
    const target = base + href.slice(1);
    const isActive = pathname === target || (target !== base && pathname.startsWith(target + "/"));

    return (
        <Link
            href={href}
            prefetch={false}
            className={`workspace-link flex items-center gap-3 min-h-11 px-3 py-2 rounded-xl text-sm font-medium transition-colors ${isActive ? "bg-blue-600 text-white" : className || "text-gray-300 hover:bg-white/5 hover:text-white"}`}
            aria-current={isActive ? "page" : undefined}
        >
            <span aria-hidden="true">{icon}</span>
            <span>{label}</span>
            {badge ? (
                <span
                    className="ml-auto text-[10px] font-bold bg-amber-400 text-black px-1.5 py-0.5 rounded-full min-w-[18px] text-center"
                    aria-label={`${badge} unresolved messages`}
                >
                    {badge > 99 ? "99+" : badge}
                </span>
            ) : null}
        </Link>
    );
}

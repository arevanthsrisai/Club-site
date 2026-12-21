"use client";

import { useMemo, useState } from "react";
import { AdminProfile } from "@/types";
import Image from "next/image";
import { ChevronRight } from "lucide-react";
import TeamMemberCard from "@/components/public/TeamCards";
import { ClubRole, DEFAULT_ROLE_ID, roleLabel, sortMembersByRole } from "@/lib/roles";
import MemberModal, { RoleIcon } from "@/components/public/MemberModal";

interface AboutClientProps {
    team: AdminProfile[];
    roles: ClubRole[];
}

/**
 * Public /about team section. Every member category — Core Team, Activators
 * and any future group rendered here — uses the SAME interaction as the admin
 * team page: click/keyboard-activate a card to open the shared member detail
 * dialog. Ordering is the canonical role precedence, with a stable member
 * order inside each role. Only public-safe fields reach this page.
 */
export default function AboutClient({ team, roles }: AboutClientProps) {
    const { coreTeam, activators } = useMemo(() => {
        // Canonical ordering + grouping. Other categories (e.g. any role that
        // is not "Activator") land in Core Team automatically.
        const sorted = sortMembersByRole(team, roles);
        const core = sorted.filter(u => u.role !== DEFAULT_ROLE_ID && u.role !== "pending");
        const acts = sorted.filter(u => u.role === DEFAULT_ROLE_ID);
        return { coreTeam: core, activators: acts };
    }, [team, roles]);

    const [selectedMember, setSelectedMember] = useState<AdminProfile | null>(null);

    return (
        <div className="about-section min-h-screen pt-32 md:pt-36 pb-20 relative z-[1]">

            <header className="story mx-auto max-w-7xl px-5">
                <h1>Inside ReLU</h1>
                <p>At Amrita Amaravati, students learn machine learning and algorithms together. Meet the people behind our workshops, hackathons and talks.</p>
            </header>

            {/* CORE TEAM — interactive cards */}
            {coreTeam.length > 0 && (
                <>
                    <h2 className="section-title mb-8">
                        Core Team
                    </h2>
                    <div className="max-w-7xl mx-auto px-4 mb-16">
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-6 justify-items-center items-stretch">
                            {coreTeam.map(u => (
                                <TeamMemberCard
                                    key={u.uid}
                                    member={{ name: u.displayName || "Member", role: roleLabel(roles, u.role), image: u.photoURL || "" }}
                                    icon={<RoleIcon role={u.role} />}
                                    onOpen={() => setSelectedMember(u)}
                                />
                            ))}
                        </div>
                    </div>
                </>
            )}

            {/* ACTIVATORS — now interactive cards too */}
            {activators.length > 0 && (
                <>
                    <h2 className="section-title mb-10 px-4">
                        Activators
                    </h2>
                    <div className="max-w-5xl mx-auto px-4 mb-16">
                        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                            {activators.map(u => (
                                <button
                                    key={u.uid}
                                    type="button"
                                    onClick={() => setSelectedMember(u)}
                                    aria-label={`View contact details for ${u.displayName || u.email}`}
                                    className="h-full flex flex-col justify-between bg-white/5 border border-white/10 rounded-lg p-4 text-center hover:bg-white/10 hover:border-blue-500/30 transition-all duration-300 hover:-translate-y-1 focus-visible:ring-2 focus-visible:ring-blue-400 focus-visible:-translate-y-1 group cursor-pointer"
                                >
                                    <h3 className="font-bold text-gray-200 text-sm group-hover:text-blue-400 transition-colors break-words">
                                        {u.displayName || "Activator"}
                                    </h3>
                                    <p className="mt-1.5 text-[10px] uppercase tracking-widest text-gray-500 group-hover:text-blue-400/80 transition-colors flex items-center justify-center gap-1">
                                        Details <ChevronRight size={10} className="group-hover:translate-x-0.5 transition-transform" aria-hidden="true" />
                                    </p>
                                </button>
                            ))}
                        </div>
                    </div>
                </>
            )}

            {/* FOUNDERS - Legacy Section */}
            <h2 className="section-title mb-10 px-4 text-amber-200">
                The Founders
            </h2>
            <div className="max-w-7xl mx-auto px-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6 justify-items-center items-stretch">
                    {[
                        { name: "Janke Yashwanth Reddy", img: "janke-yashwanth-reddy.jpg" },
                        { name: "Jerripothula Rakesh Naidu", img: "jerripothula-rakesh-naidu.jpg" },
                        { name: "Sricharan Vangoori", img: "sricharan-vangoori.jpg" },
                        { name: "Talasu Sai Nithin", img: "talasu-sai-nithin.png" },
                        { name: "Vadde Venkatasai", img: "vadde-venkatasai.jpg" },
                        { name: "Vivek Vignesh Baggam", img: "vivek-vignesh-baggam.jpg" }
                    ].map((founder, i) => (
                        <div key={i} data-reveal className="relative group w-full max-w-sm h-full">
                            <div className="relative h-full bg-amber-400/5 rounded-2xl p-6 border border-amber-300/20 flex flex-col items-center text-center">
                                <div className="w-24 h-24 rounded-full border-2 border-yellow-500/50 mb-4 overflow-hidden shadow-[0_0_15px_rgba(234,179,8,0.3)] relative">
                                    <Image
                                        src={`/images/founders/${founder.img}`}
                                        alt=""
                                        fill
                                        sizes="96px"
                                        className="object-cover"
                                    />
                                </div>
                                <h3 className="text-lg font-bold text-yellow-500 mb-1">{founder.name}</h3>
                                <p className="text-xs text-amber-100/80 uppercase tracking-widest font-mono">Founding Member</p>
                            </div>
                        </div>
                    ))}
                </div>
            </div>

            {/* Shared detail dialog — same layout hierarchy as /admin/team */}
            {selectedMember && (
                <MemberModal
                    member={selectedMember}
                    roles={roles}
                    publicView
                    onClose={() => setSelectedMember(null)}
                />
            )}
        </div>
    );
}

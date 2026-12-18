import Activation from "@/components/public/Activation";
import Image from "next/image";
import Link from "next/link";
import { ArrowRight, BookOpen } from "lucide-react";
import { JoinLink, NextEvent } from "@/components/public/HomeActions";

export default function Home() {
    return (
        <div className="landing">
            <section className="masthead" aria-label="ReLU Club">
                <div className="intro">
                    <h1 className="relative aspect-[3.65/1]">
                        <Image src="/images/light_text_logo.png" alt="ReLU" fill priority
                            sizes="(max-width: 640px) 85vw, 480px" className="object-cover object-[center_56%]" />
                    </h1>
                    <p className="motto">Refining Logic and <br/>Unleashing AI</p>
                    <p className="blurb">Amrita Amaravati’s AI/ML and DSA club. Learn together through student-led workshops, hackathons and talks.</p>
                    <div className="actions flex flex-wrap gap-3">
                        <Link href="/events" className="btn btn-md btn-primary">Explore Events <ArrowRight size={17} aria-hidden="true" /></Link>
                        <Link href="/about" className="btn btn-md btn-secondary">Meet the Team</Link>
                        <JoinLink />
                    </div>
                </div>
                <Activation />
            </section>
            <div className="club-feed grid gap-4 text-left md:grid-cols-2">
                <Link href="/resources" className="surface group flex min-h-36 flex-col justify-center gap-2 p-5 transition-colors hover:border-blue-400/50 hover:bg-blue-400/10 sm:p-6">
                    <div className="flex items-center gap-3 text-blue-300">
                        <BookOpen size={18} aria-hidden="true" />
                        <h2 className="text-lg font-semibold text-white">Club Resources</h2>
                        <ArrowRight size={18} className="ml-auto" aria-hidden="true" />
                    </div>
                    <p className="text-sm leading-relaxed text-slate-300">Browse AI/ML and DSA learning material, PDFs and links selected by the team.</p>
                </Link>
                <NextEvent />
            </div>
        </div>
    );
}

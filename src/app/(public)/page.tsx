import Image from "next/image";
import Link from "next/link";
import { ArrowRight, BookOpen } from "lucide-react";
import { JoinLink, NextEvent } from "@/components/public/HomeActions";

export default function Home() {
    return (
        <div className="relative mx-auto flex w-full max-w-5xl flex-1 flex-col items-center justify-center px-4 pb-16 pt-28 text-center sm:px-6 sm:pt-32 lg:pb-20">
            <h1 className="relative w-full max-w-[38rem] aspect-[3.65/1]">
                <Image
                    src="/images/light_text_logo.png"
                    alt="ReLU"
                    fill
                    sizes="(max-width: 640px) calc(100vw - 32px), 608px"
                    className="object-cover object-[center_56%]"
                    priority
                />
            </h1>
            <p className="mt-6 text-balance font-mono text-[clamp(1.1rem,2.3vw,1.65rem)] font-medium uppercase tracking-[0.12em] text-blue-100">
                Refining Logic and Unleashing AI
            </p>
            <p className="mt-4 max-w-[55ch] text-pretty leading-relaxed text-slate-300 sm:text-lg">
                The AI/ML and DSA student club at Amrita Vishwa Vidyapeetham, Amaravathi.
                Workshops, hackathons and talks — run by students, for students.
            </p>
            <div className="mt-8 flex w-full flex-col justify-center gap-3 min-[480px]:w-auto min-[480px]:flex-row min-[480px]:flex-wrap">
                <Link href="/events" className="btn btn-lg btn-primary">
                    Explore Events <ArrowRight size={18} aria-hidden="true" />
                </Link>
                <Link href="/about" className="btn btn-lg btn-secondary">Meet the Team</Link>
                <JoinLink />
            </div>

            {/* A ReLU activation trace separates the wordmark from the club feed. */}
            <svg aria-hidden="true" viewBox="0 0 880 48" className="mt-6 w-full max-w-4xl" fill="none">
                <defs>
                    <linearGradient id="trace">
                        <stop stopColor="#60a5fa" stopOpacity="0" />
                        <stop offset=".47" stopColor="#60a5fa" />
                        <stop offset=".53" stopColor="#c4b5fd" />
                        <stop offset="1" stopColor="#c4b5fd" stopOpacity="0" />
                    </linearGradient>
                </defs>
                <path d="M0 32 H432 L452 12 H880" stroke="url(#trace)" />
                <circle cx="432" cy="32" r="3" fill="#93c5fd" />
                <circle cx="452" cy="12" r="3" fill="#c4b5fd" />
            </svg>
            <div className="mt-5 grid w-full max-w-4xl gap-4 text-left md:grid-cols-2">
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

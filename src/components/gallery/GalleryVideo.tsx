"use client";

import { useEffect, useRef, useState } from "react";
import { localMediaKey, mobileVideoKey, mediaUrl } from "@/lib/mediaVariants";

interface Props {
    src: string;
    poster?: string;
    alt: string;
    captions?: { src: string; label: string; srcLang: string }[];
}

function chooseSource(src: string) {
    const mobile = mobileVideoKey(localMediaKey(src));
    const connection = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
    return mobile && (window.innerWidth <= 640 || connection?.saveData || /2g|3g/.test(connection?.effectiveType ?? ""))
        ? mediaUrl(mobile) : src;
}

export default function GalleryVideo(props: Props) {
    return <Player key={props.src} {...props} />;
}

function Player({ src, poster, alt, captions }: Props) {
    const [selected, select] = useState("");
    const [broken, setBroken] = useState(false);
    const [posterFailed, setPosterFailed] = useState(false);
    const ref = useRef<HTMLVideoElement>(null);
    useEffect(() => {
        const video = ref.current;
        if (!video || !selected) return;
        const visibility = () => { if (document.hidden) video.pause(); };
        const observer = typeof IntersectionObserver === "undefined" ? null : new IntersectionObserver(entries => {
            if (!entries[0]?.isIntersecting && document.fullscreenElement !== video) video.pause();
        });
        observer?.observe(video);
        document.addEventListener("visibilitychange", visibility);
        video.src = selected;
        video.focus({ preventScroll: true });
        void video.play().catch(() => { /* Native controls remain available if playback needs another gesture. */ });
        return () => {
            observer?.disconnect();
            document.removeEventListener("visibilitychange", visibility);
            video.pause();
            video.removeAttribute("src");
            video.load();
        };
    }, [selected]);

    if (broken) return <p role="status" className="p-4 text-white">Video unavailable.</p>;
    if (!selected) return <button type="button" aria-label={`Play ${alt}`} onClick={() => select(chooseSource(src))}
        className="relative grid aspect-video w-full place-items-center overflow-hidden bg-black text-white focus-visible:ring-2 focus-visible:ring-inset">
        {/* Native lazy image instead of the browser's eager video poster request. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {poster && !posterFailed && <img src={poster} alt="" loading="lazy" decoding="async" width={640} height={360}
            onError={() => setPosterFailed(true)} className="absolute inset-0 h-full w-full object-cover" />}
        <span aria-hidden="true" className="relative rounded-full bg-black/80 px-4 py-2">▶ Play</span>
    </button>;
    return <video ref={ref} controls playsInline preload="none" aria-label={alt} className="aspect-video w-full bg-black object-contain"
        onError={() => selected !== src ? select(src) : setBroken(true)}>
        {captions?.map(track => <track key={track.src} kind="captions" {...track} />)}
    </video>;
}

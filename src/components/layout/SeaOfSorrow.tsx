"use client";

import Image from "next/image";
import { useState, useRef, useEffect, useCallback } from "react";

const GIF_SRC = "/images/seaofsorrow/hornet.gif";
const HORNET_JUMP_SRC = "/images/seaofsorrow/hornet_jump.mp3";
const CRYSTAL_SRC = "/images/seaofsorrow/crystal.mp3";
const HORNET_JUMP_DELAY_MS = 1350;

// Under-John image sequence — shown (one at a time) after crystal.mp3 starts.
// Order: dude -> crystal -> beauty -> sun. Each is shown for its duration, then removed.
// Under-John image sequence sources (all 3000x3000, scaled down).
const DUDE_SRC = "/images/seaofsorrow/dude.png";
const CRYSTAL_PNG_SRC = "/images/seaofsorrow/crystal.png";
const BEAUTY_SRC = "/images/seaofsorrow/beauty.png";
const SUN_SRC = "/images/seaofsorrow/sun.png";

const DUDE_DURATION_MS = 2500;
const CRYSTAL_DURATION_MS = 3200;
const BEAUTY_DURATION_MS = 2600;
const SUN_DURATION_MS = 2400;

// Random "spawn" of John: on a fresh page load (no active spawn in localStorage),
// John appears with a set probability. Once spawned, it persists across reloads
// and stays for at most SPAWN_DURATION_MS, after which it is removed so the next
// page load can roll again.
const SPAWN_CHANCE = 1 / 1000; // e.g. 1 / 10 for much more frequent spawns, or 1 / 250 for rarer
const SPAWN_DURATION_MS = 60_000;
const SPAWN_STORAGE_KEY = "seaofsorrow-spawn-v1";

const UNDER_JOHN_IMAGES: Record<"dude" | "crystal" | "beauty" | "sun", string> = {
    dude: DUDE_SRC,
    crystal: CRYSTAL_PNG_SRC,
    beauty: BEAUTY_SRC,
    sun: SUN_SRC,
};

/**
 * "seaofsorrow" — a collection of custom emblem/branding graphics rendered directly
 * under the navbar "Sign In" button.
 *
 * Desktop only: hidden whenever the viewport is below `lg` (1024px), i.e. on mobile.
 *
 * To add more elements under this name, append to the `seaofsorrow` list below
 * (and drop the new asset into /public/images/seaofsorrow/).
 */
const seaofsorrow = [
    {
        id: "seaofsorrow",
        src: "/images/seaofsorrow/john.png",
        alt: "Sea of Sorrow emblem",
        width: 142,
        height: 77,
    },
];

export default function SeaOfSorrow() {
    const [showGif, setShowGif] = useState(false);
    const [gifKey, setGifKey] = useState(0);
    // Which under-John image is currently shown. `null` = none showing.
    const [showImage, setShowImage] = useState<
        null | "dude" | "crystal" | "beauty" | "sun"
    >(null);

    const hornetAudioRef = useRef<HTMLAudioElement | null>(null);
    const crystalAudioRef = useRef<HTMLAudioElement | null>(null);
    const delayTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const imageTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const isRunning = useRef(false);

    // Random John spawn: `null` = not yet resolved, `true` = showing.
    const [showJohn, setShowJohn] = useState<boolean | null>(null);
    const spawnTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    // Resolve the spawn once on mount (client-only):
    // - if an active spawn is in localStorage, continue it (persists across reloads);
    // - otherwise roll SPAWN_CHANCE and, if it hits, record the spawn timestamp.
    // Either way, John is removed again after at most SPAWN_DURATION_MS, at which
    // point the storage entry is cleared so the next page load can roll again.
    useEffect(() => {
        if (typeof window === "undefined") return;
        let remainingMs: number | null = null;
        const stored = window.localStorage.getItem(SPAWN_STORAGE_KEY);
        if (stored !== null) {
            const ts = Number(stored);
            const remaining = Number.isFinite(ts) ? SPAWN_DURATION_MS - (Date.now() - ts) : null;
            if (remaining !== null && remaining > 0) {
                remainingMs = remaining;
            } else {
                // Spawn already expired (e.g. tab was closed before it faded out).
                window.localStorage.removeItem(SPAWN_STORAGE_KEY);
            }
        }
        if (remainingMs === null) {
            if (Math.random() < SPAWN_CHANCE) {
                window.localStorage.setItem(SPAWN_STORAGE_KEY, String(Date.now()));
                remainingMs = SPAWN_DURATION_MS;
            } else {
                return; // No spawn this visit.
            }
        }
        setShowJohn(true);
        spawnTimerRef.current = setTimeout(() => {
            setShowJohn(false);
            window.localStorage.removeItem(SPAWN_STORAGE_KEY);
            spawnTimerRef.current = null;
        }, remainingMs);
        return () => {
            if (spawnTimerRef.current) {
                clearTimeout(spawnTimerRef.current);
                spawnTimerRef.current = null;
            }
        };
    }, []);

    const clearTimers = useCallback(() => {
        if (delayTimerRef.current) {
            clearTimeout(delayTimerRef.current);
            delayTimerRef.current = null;
        }
        if (imageTimerRef.current) {
            clearTimeout(imageTimerRef.current);
            imageTimerRef.current = null;
        }
    }, []);

    const stopSequence = useCallback(() => {
        isRunning.current = false;
        clearTimers();
        if (hornetAudioRef.current) {
            hornetAudioRef.current.pause();
            hornetAudioRef.current.currentTime = 0;
        }
        if (crystalAudioRef.current) {
            crystalAudioRef.current.pause();
            crystalAudioRef.current.currentTime = 0;
        }
        setShowGif(false);
        setShowImage(null);
    }, [clearTimers]);

    // Under-John image sequence, triggered when crystal.mp3 starts.
    const startUnderJohnSequence = useCallback(() => {
        const show = (id: "dude" | "crystal" | "beauty" | "sun") => {
            setShowImage(id);
        };

        // dude -> crystal -> beauty -> sun, each shown for its duration, then removed.
        const chain: Array<{ id: "dude" | "crystal" | "beauty" | "sun"; ms: number }> = [
            { id: "dude", ms: DUDE_DURATION_MS },
            { id: "crystal", ms: CRYSTAL_DURATION_MS },
            { id: "beauty", ms: BEAUTY_DURATION_MS },
            { id: "sun", ms: SUN_DURATION_MS },
        ];

        const run = (index: number) => {
            if (index >= chain.length) return;
            const { id, ms } = chain[index];
            show(id);
            imageTimerRef.current = setTimeout(() => {
                if (index + 1 >= chain.length) {
                    // Last image (sun): remove it after its duration.
                    setShowImage(null);
                } else {
                    run(index + 1);
                }
            }, ms);
        };

        run(0);
    }, []);

    const startSequence = useCallback(() => {
        // Reset any in-flight sequence, then start a fresh one.
        stopSequence();
        isRunning.current = true;

        // Restart the GIF animation from the first frame.
        setGifKey((key) => key + 1);
        setShowGif(true);
        setShowImage(null);

        // Hornet jump sound — fires straight from the click (allowed by the user gesture).
        hornetAudioRef.current?.play().catch(() => {
            /* Autoplay can be blocked if the transient user-activation window expired; nothing to do. */
        });

        // Crystal sound — fires after the hornet jump. When it starts, the under-John
        // image sequence (dude -> crystal -> beauty -> sun) begins.
        delayTimerRef.current = setTimeout(() => {
            crystalAudioRef.current?.play().catch(() => {
                /* Autoplay can be blocked if the transient user-activation window expired; nothing to do. */
            });
            startUnderJohnSequence();
        }, HORNET_JUMP_DELAY_MS);
    }, [stopSequence, startUnderJohnSequence]);

    // A left click anywhere on the page (except the John button, which stops
    // propagation) resets the sequence: while it's running it stops the audio and
    // timer, and it always removes the GIF — including after the song has finished
    // and the hornet is still showing on screen.
    useEffect(() => {
        const onDocumentClick = (event: MouseEvent) => {
            // A click on the John button (or its image) already (re)starts the sequence via the
            // button's own handler — don't treat that click as a stop.
            const target = event.target instanceof HTMLElement ? event.target : null;
            if (target && target.closest("[data-oss-btn]")) return;

            if (isRunning.current) {
                // A sequence is playing: stop the audio + pending crystal timer and hide the GIF.
                stopSequence();
            } else {
                // The sequence already finished but the GIF is still showing — remove it.
                setShowGif(false);
            }
        };
        document.addEventListener("click", onDocumentClick);
        return () => document.removeEventListener("click", onDocumentClick);
    }, [stopSequence]);

    // Once the crystal sound finishes, the sequence is fully complete.
    useEffect(() => {
        const audio = crystalAudioRef.current;
        if (!audio) return;
        const onEnd = () => {
            isRunning.current = false;
        };
        audio.addEventListener("ended", onEnd);
        return () => audio.removeEventListener("ended", onEnd);
    }, []);

    return (
        <>
            <div
                className="seaofsorrow pointer-events-none absolute top-full left-1/2 -translate-x-1/2 mt-1 hidden w-fit flex-col items-center gap-1 lg:flex"
            >
                {showJohn && seaofsorrow.map(({ id, src, alt, width, height }) => (
                    <button
                        key={id}
                        type="button"
                        data-oss-btn
                        onClick={(event) => {
                            // This is the "John" press: start the sequence. Stop propagation so the
                            // global click handler below doesn't treat this as a stop (it also
                            // explicitly ignores clicks on this button via [data-oss-btn]).
                            event.stopPropagation();
                            startSequence();
                        }}
                        className="pointer-events-auto cursor-pointer bg-transparent p-0"
                        aria-label="Play Sea of Sorrow animation"
                    >
                        <Image src={src} alt={alt} width={width} height={height} className="block h-auto w-[50px] max-w-none" />
                    </button>
                ))}
                {showImage && showImage !== "dude" && (
                    // Under-John images (crystal -> beauty -> sun): shown right under John,
                    // a bit to the left (and a touch lower). One at a time, each removed
                    // after its duration (see startUnderJohnSequence).
                    <Image
                        key={showImage}
                        src={UNDER_JOHN_IMAGES[showImage]}
                        alt=""
                        width={3000}
                        height={3000}
                        className="pointer-events-none block h-auto w-[104px] max-w-none -translate-x-[54px] translate-y-[0px]"
                    />
                )}
            </div>
            {showGif && (
                // Positioning context for the hornet + the "near hornet" image (dude), so
                // dude.png is placed relative to the gif itself.
                <div className="fixed bottom-0 left-0 pointer-events-none z-50 w-[180px]">
                    {/* eslint-disable-next-line @next/next/no-img-element -- plain <img> so the GIF's native loop count (1) drives play-once + freeze */}
                    <img
                        key={gifKey}
                        // Cache-bust with gifKey so each John press loads a fresh copy and replays
                        // from the first frame, instead of reusing the cached (frozen) last frame.
                        src={`${GIF_SRC}?t=${gifKey}`}
                        alt="Animation"
                        className="block h-auto w-full max-w-none"
                    />
                    {showImage === "dude" && (
                        // The first image (dude): appears near the hornet, at the gif's center,
                        // a bit to the bottom right.
                        <Image
                            key="dude"
                            src={UNDER_JOHN_IMAGES.dude}
                            alt=""
                            width={3000}
                            height={3000}
                            className="pointer-events-none absolute left-[100%] top-[52%] -translate-x-1/2 -translate-y-1/2 h-auto w-[104px] max-w-none"
                        />
                    )}
                </div>
            )}
            <audio ref={hornetAudioRef} src={HORNET_JUMP_SRC} preload="auto" className="hidden" />
            <audio ref={crystalAudioRef} src={CRYSTAL_SRC} preload="auto" className="hidden" />
        </>
    );
}

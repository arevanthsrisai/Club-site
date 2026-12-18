"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { Cookie } from "lucide-react";
import { enableAnalytics } from "@/lib/firebase";

const CONSENT_KEY = "relu_cookie_consent";

function readConsent() {
    try {
        return localStorage.getItem(CONSENT_KEY);
    } catch {
        return null;
    }
}

function saveConsent(value: "accepted" | "declined") {
    try {
        localStorage.setItem(CONSENT_KEY, value);
    } catch { }
}

export default function CookieConsent() {
    const [visible, setVisible] = useState(false);

    useEffect(() => {
        const consent = readConsent();
        if (consent === "accepted") {
            enableAnalytics();
            return;
        }
        if (consent === "declined") return;

        // Present the choice as soon as local preferences are known, not after
        // the visitor has already started interacting with the page.
        const frame = requestAnimationFrame(() => setVisible(true));
        return () => cancelAnimationFrame(frame);
    }, []);

    const handleAccept = () => {
        saveConsent("accepted");
        enableAnalytics();
        setVisible(false);
    };

    const handleDecline = () => {
        saveConsent("declined");
        setVisible(false);
    };

    if (!visible) return null;

    return (
        <div role="region" aria-label="Cookie preferences" className="cookie-banner fixed bottom-0 left-0 right-0 z-40 p-2 sm:p-4 pb-[max(.5rem,env(safe-area-inset-bottom))] pointer-events-none">
            <div className="pointer-events-auto mx-auto max-h-[45dvh] max-w-4xl overflow-y-auto rounded-2xl border border-white/15 bg-[#10131e] p-3 shadow-2xl sm:p-4">
                <div className="flex flex-col sm:flex-row items-start sm:items-center gap-3">
                    {/* Icon + Text */}
                    <div className="flex items-start gap-3 flex-1">
                        <div className="hidden sm:block p-2 rounded-lg bg-purple-500/10 border border-purple-500/20 shrink-0">
                            <Cookie className="text-purple-400" size={20} />
                        </div>
                        <p className="text-sm text-gray-300 leading-relaxed">
                            Sign-in needs cookies. Allow optional Firebase Analytics to help us understand site usage?{" "}
                            <Link
                                href="/privacy"
                                className="text-blue-400 hover:text-blue-300 underline underline-offset-2 font-medium transition-colors"
                            >
                                Privacy Policy
                            </Link>
                        </p>
                    </div>

                    {/* Buttons */}
                    <div className="flex items-center gap-2 shrink-0 w-full sm:w-auto">
                        <button
                            onClick={handleDecline}
                            className="flex-1 sm:flex-none min-h-11 px-4 py-2 border border-white/15 text-gray-300 hover:text-white hover:bg-white/5 text-sm font-bold rounded-lg transition-colors"
                        >
                            Decline
                        </button>
                        <button
                            onClick={handleAccept}
                            className="flex-1 sm:flex-none min-h-11 px-4 py-2 bg-gradient-to-r from-blue-600 to-purple-600 hover:from-blue-700 hover:to-purple-700 text-white text-sm font-bold rounded-lg transition-all shadow-lg shadow-blue-900/20"
                        >
                            Accept
                        </button>
                    </div>
                </div>
            </div>
        </div>
    );
}

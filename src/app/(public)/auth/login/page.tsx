"use client";

import { assertWritable, preview } from "@/lib/preview";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { signInWithEmailAndPassword, sendPasswordResetEmail, getMultiFactorResolver, TotpMultiFactorGenerator, type MultiFactorResolver } from "firebase/auth";
import { auth } from "@/lib/firebase";

import Link from "next/link";
import { Mail, Lock, ArrowRight, AlertTriangle, KeyRound, CheckCircle, ShieldAlert, Timer, X } from "lucide-react";
import { useLoginRateLimit } from "@/hooks/useLoginRateLimit";

export default function LoginPage() {
    const router = useRouter();
    const [factor, setFactor] = useState<MultiFactorResolver | null>(null);
    const [otp, setOtp] = useState("");
    const [email, setEmail] = useState("");
    const [password, setPassword] = useState("");
    const [error, setError] = useState("");
    const [loading, setLoading] = useState(false);
    const [showResetModal, setShowResetModal] = useState(false);
    const [resetEmail, setResetEmail] = useState("");
    const [resetStatus, setResetStatus] = useState<"idle" | "sending" | "sent" | "error">("idle");
    const [resetError, setResetError] = useState("");
    const rateLimit = useLoginRateLimit("public");

    const handleLogin = async (e: React.FormEvent) => {
        e.preventDefault();
        setError("");
        setLoading(true);

        if (rateLimit.isLockedOut) {
            setError(`Too many failed attempts. Try again in ${rateLimit.formattedTime}.`);
            setLoading(false);
            return;
        }

        try {
            const hint = factor?.hints.find(item => item.factorId === TotpMultiFactorGenerator.FACTOR_ID);
            const { user } = factor && hint
                ? await factor.resolveSignIn(TotpMultiFactorGenerator.assertionForSignIn(hint.uid, otp))
                : await signInWithEmailAndPassword(auth, email.trim(), password);
            setFactor(null);
            setOtp("");
            setPassword("");
            const { getAdminProfile } = await import("@/services/admin");
            if (await getAdminProfile(user.uid)) {
                const response = await fetch('/api/session', {
                    method: 'POST', headers: { 'X-ReLU-Session': '1', Authorization: 'Bearer ' + await user.getIdToken() },
                });
                if (!response.ok) {
                    await auth.signOut();
                    setError(
                        response.status === 429
                            ? "Too many sign-in attempts. Please wait a moment and try again."
                            : "Admin sign-in could not be completed. Please verify your account status and try again, or contact the club."
                    );
                    return;
                }
                const { destination } = await response.json();
                rateLimit.resetAttempts();
                window.location.replace(destination);
                return;
            }
            rateLimit.resetAttempts();
            // Only resume the known events flow, never a free-form redirect URL.
            const query = new URLSearchParams(window.location.search);
            const event = query.get("event") || "";
            const destination = query.get("redirect") === "/events"
                ? (/^[\w-]{1,500}$/.test(event) ? `/events?event=${event}` : "/events")
                : "/profile";
            router.replace(user.emailVerified ? destination : "/auth/verify-email");
        } catch (err: any) {
            if (err.code === 'auth/multi-factor-auth-required') {
                const resolver = getMultiFactorResolver(auth, err);
                if (resolver.hints.some(h => h.factorId === TotpMultiFactorGenerator.FACTOR_ID)) setFactor(resolver);
                else setError('This sign-in requires an authenticator app. Contact the club for help.');
            } else if (factor) {
                rateLimit.recordFailedAttempt();
                setError('Verification failed. Check the code or restart sign-in.');
            } else if (err.code === "auth/invalid-credential" || err.code === "auth/user-not-found" || err.code === "auth/wrong-password") {
                rateLimit.recordFailedAttempt();
                setError("Invalid email or password.");
            } else if (err.code === "auth/too-many-requests") {
                setError("Too many attempts. Please try again later.");
            } else {
                setError("Failed to login. Please try again.");
            }
        } finally {
            setLoading(false);
        }
    };

    const handlePasswordReset = async (e: React.FormEvent) => {
        e.preventDefault();
        setResetStatus("sending");
        setResetError("");

        try {
            assertWritable();
            await sendPasswordResetEmail(auth, resetEmail);
            setResetStatus("sent");
        } catch (err: any) {

            if (err.code === "auth/user-not-found") {
                setResetStatus("sent");
                return;
            } else if (err.code === "auth/invalid-email") {
                setResetError("Please enter a valid email address.");
            } else {
                setResetError("Failed to send reset email. Please try again.");
            }
            setResetStatus("error");
        }
    };

    return (
        <div className="min-h-screen flex items-center justify-center pt-24 pb-12 px-4">
            <div className="auth-sheet w-full max-w-md bg-black/50 backdrop-blur-xl border border-white/10 rounded-2xl p-8 shadow-2xl relative overflow-hidden">
                <div className="absolute top-0 left-0 w-full h-1 bg-gradient-to-r from-blue-500 to-purple-500"></div>

                <div className="text-center mb-8">
                    <h1 className="text-3xl font-bold bg-clip-text text-transparent bg-gradient-to-r from-white to-gray-400">Welcome Back</h1>
                    <p className="text-gray-400 mt-2 text-sm">Sign in to continue to your ReLU account or admin dashboard.</p>
                </div>

                <form onSubmit={handleLogin} aria-busy={loading} className="space-y-6">
                    <div className="space-y-2">
                        <label htmlFor="login-email" className="text-xs font-bold text-gray-500 uppercase tracking-wider">Email</label>
                        <div className="relative group">
                            <Mail className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500 group-focus-within:text-blue-500 transition-colors" size={18} />
                            <input
                                id="login-email"
                                type="email"
                                autoComplete="email"
                                value={email}
                                onChange={(e) => setEmail(e.target.value)}
                                className="w-full bg-white/5 border border-white/10 rounded-xl py-3 pl-10 pr-4 text-white placeholder-gray-600 focus:outline-none focus:border-blue-500/50 focus:bg-white/10 transition-all font-mono text-sm"
                                placeholder="you@example.com"
                                required
                            />
                        </div>
                    </div>

                    <div className="space-y-2">
                        <div className="flex items-center justify-between">
                            <label htmlFor="login-password" className="text-xs font-bold text-gray-500 uppercase tracking-wider">Password</label>
                            {!preview && <button
                                type="button"
                                onClick={() => {
                                    setShowResetModal(true);
                                    setResetEmail(email);
                                    setResetStatus("idle");
                                    setResetError("");
                                }}
                                className="text-xs text-blue-400 hover:text-blue-300 font-medium transition-colors"
                            >
                                Forgot Password?
                            </button>}
                        </div>
                        <div className="relative group">
                            <Lock className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500 group-focus-within:text-blue-500 transition-colors" size={18} />
                            <input
                                id="login-password"
                                type="password"
                                autoComplete="current-password"
                                onChange={(e) => setPassword(e.target.value)}
                                className="w-full bg-white/5 border border-white/10 rounded-xl py-3 pl-10 pr-4 text-white placeholder-gray-600 focus:outline-none focus:border-blue-500/50 focus:bg-white/10 transition-all font-mono text-sm"
                                placeholder="••••••••"
                                required
                            />
                        </div>
                    </div>

                    {error && (
                        <div role="alert" className="bg-red-500/10 border border-red-500/20 rounded-lg p-3 flex items-start gap-3">
                            <AlertTriangle className="text-red-500 shrink-0" size={18} />
                            <p className="text-red-200 text-sm leading-relaxed">{error}</p>
                        </div>
                    )}

                    {rateLimit.isLockedOut && (
                        <div className="bg-red-500/10 border border-red-500/20 rounded-lg p-3 flex items-start gap-3">
                            <Timer className="text-red-500 shrink-0 mt-0.5" size={18} />
                            <div>
                                <p className="text-red-400 text-xs font-bold">Account temporarily locked</p>
                                <p className="text-red-400/70 text-[11px] mt-1">Too many failed attempts. Try again in {rateLimit.formattedTime}.</p>
                            </div>
                        </div>
                    )}

                    {rateLimit.showWarning && (
                        <div className="bg-yellow-500/10 border border-yellow-500/20 rounded-lg p-3 flex items-start gap-3">
                            <ShieldAlert className="text-yellow-500 shrink-0 mt-0.5" size={18} />
                            <p className="text-yellow-400 text-xs font-bold">
                                {rateLimit.attemptsRemaining} attempt{rateLimit.attemptsRemaining !== 1 ? "s" : ""} remaining before temporary lockout.
                            </p>
                        </div>
                    )}

                    {factor && <div className="space-y-2">
                        <label htmlFor="totp">Authenticator code</label>
                        <input id="totp" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" required
                            className="w-full rounded-xl border border-white/30 bg-black px-3 py-3" value={otp} onChange={e => setOtp(e.target.value)} />
                        <button type="button" onClick={() => { setFactor(null); setOtp(''); }}>Restart sign-in</button>
                    </div>}
                    <button
                        type="submit"
                        disabled={loading || rateLimit.isLockedOut}
                        className="w-full bg-gradient-to-r from-blue-600 to-purple-600 hover:from-blue-500 hover:to-purple-500 text-white font-bold py-3 rounded-xl shadow-lg shadow-blue-500/20 transition-all transform hover:scale-[1.02] active:scale-[0.98] flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                        {loading ? "Signing in…" : <>{factor ? "Verify code" : "Sign in"} <ArrowRight size={18} aria-hidden="true" /></>}
                    </button>
                </form>

                {preview ? <p className="mt-6 text-sm text-blue-200">Use your existing club account. Changes are disabled here. Signing out revokes other Firebase sessions for this account.</p> : <div className="mt-6 text-center">
                    <p className="text-gray-400 text-sm">
                        Don&apos;t have an account?{" "}
                        <Link href="/auth/signup" className="text-blue-400 hover:text-blue-300 font-bold transition-colors">
                            Sign up here
                        </Link>
                    </p>
                    <Link href="/auth/request" className="mt-3 inline-block text-sm text-blue-300 hover:underline">Request admin access</Link>
                </div>}
            </div>

            {/* Password Reset Modal */}
            {showResetModal && (
                <div
                    className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm"
                    role="dialog"
                    aria-modal="true"
                    aria-labelledby="reset-title"
                    onClick={(e) => { if (e.target === e.currentTarget) setShowResetModal(false); }}
                    onKeyDown={(e) => { if (e.key === "Escape") setShowResetModal(false); }}
                >
                    <div className="w-full max-w-sm bg-[#0a0a0a] border border-white/10 rounded-2xl p-6 relative">
                        <button
                            onClick={() => setShowResetModal(false)}
                            aria-label="Close password reset"
                            className="absolute top-4 right-4 text-gray-400 hover:text-white transition-colors"
                        >
                            <X size={18} aria-hidden="true" />
                        </button>

                        <div className="flex items-center gap-3 mb-4">
                            <div className="p-2 rounded-lg bg-blue-500/10 border border-blue-500/20">
                                <KeyRound className="text-blue-400" size={20} />
                            </div>
                            <h2 id="reset-title" className="text-lg font-bold">Reset Password</h2>
                        </div>

                        {resetStatus === "sent" ? (
                            <div className="text-center py-4">
                                <CheckCircle className="text-green-400 mx-auto mb-3" size={40} />
                                <p className="text-green-400 font-bold mb-2">Check your inbox</p>
                                <p className="text-gray-400 text-sm">
                                    If this address is registered, a password reset link will arrive shortly.
                                </p>
                                <button
                                    onClick={() => setShowResetModal(false)}
                                    className="mt-4 px-6 py-2 rounded-lg bg-white/5 border border-white/10 text-sm hover:bg-white/10 transition-colors"
                                >
                                    Close
                                </button>
                            </div>
                        ) : (
                            <form onSubmit={handlePasswordReset}>
                                <p className="text-gray-400 text-sm mb-4">
                                    Enter your email address and we&apos;ll send you a link to reset your password.
                                </p>
                                <div className="relative group mb-3">
                                    <Mail className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500 group-focus-within:text-blue-500 transition-colors" size={18} />
                                    <input
                                        type="email"
                                        aria-label="Recovery email" autoComplete="email" value={resetEmail}
                                        onChange={(e) => setResetEmail(e.target.value)}
                                        className="w-full bg-white/5 border border-white/10 rounded-xl py-3 pl-10 pr-4 text-white placeholder-gray-600 focus:outline-none focus:border-blue-500/50 focus:bg-white/10 transition-all font-mono text-sm"
                                        placeholder="your@email.com"
                                        required
                                    />
                                </div>

                                {resetError && (
                                    <div className="bg-red-500/10 border border-red-500/20 rounded-lg p-3 flex items-start gap-3 mb-3">
                                        <AlertTriangle className="text-red-500 shrink-0" size={16} />
                                        <p className="text-red-400 text-xs font-bold">{resetError}</p>
                                    </div>
                                )}

                                <button
                                    type="submit"
                                    disabled={resetStatus === "sending"}
                                    className="w-full bg-gradient-to-r from-blue-600 to-purple-600 hover:from-blue-500 hover:to-purple-500 text-white font-bold py-3 rounded-xl shadow-lg transition-all disabled:opacity-50"
                                >
                                    {resetStatus === "sending" ? "Sending..." : "Send Reset Link"}
                                </button>
                            </form>
                        )}
                    </div>
                </div>
            )}
        </div>
    );
}

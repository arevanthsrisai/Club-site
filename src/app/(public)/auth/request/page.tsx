"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { onAuthStateChanged, sendEmailVerification, type User } from "firebase/auth";
import { auth } from "@/lib/firebase";
import { signUp, useSignOut } from "@/lib/auth";
import { createPendingRegistration, getAdminProfile, type AdminProfile } from "@/lib/api";
import { normalizeEmail } from "@/lib/normalizeEmail";
import Link from "next/link";
import { useToast } from "@/components/ui/Toast";
import { isPasswordStrong } from "@/lib/schemas";
import { PasswordStrengthIndicator } from "@/components/ui/PasswordStrengthIndicator";
import { Clock, CheckCircle2, RefreshCw, LogOut, ShieldAlert } from "lucide-react";

export default function AdminSignupPage() {
    const signOut = useSignOut();
    const [email, setEmail] = useState("");
    const [password, setPassword] = useState("");
    const [confirmPass, setConfirmPass] = useState("");
    const [error, setError] = useState("");
    const [loading, setLoading] = useState(false);
    const [checkingAuth, setCheckingAuth] = useState(true);
    const [currentUser, setCurrentUser] = useState<User | null>(null);
    const [adminProfile, setAdminProfile] = useState<AdminProfile | null>(null);
    const router = useRouter();
    const toast = useToast();

    const loadStatus = async (user: User | null) => {
        if (!user) {
            setAdminProfile(null);
            setCheckingAuth(false);
            return;
        }
        setCheckingAuth(true);
        try {
            const profile = await getAdminProfile(user.uid);
            setAdminProfile(profile);
        } finally {
            setCheckingAuth(false);
        }
    };

    useEffect(() => {
        const unsubscribe = onAuthStateChanged(auth, (user) => {
            setCurrentUser(user);
            void loadStatus(user);
        });
        return () => unsubscribe();
    }, []);

    const handleSignup = async (e: React.FormEvent) => {
        e.preventDefault();
        if (password !== confirmPass) {
            setError("Passwords do not match");
            return;
        }
        if (!isPasswordStrong(password)) {
            setError("Password does not meet the security requirements.");
            return;
        }

        const normalizedEmail = normalizeEmail(email);
        if (!normalizedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
            setError("Please enter a valid email address.");
            return;
        }

        setLoading(true);
        setError("");

        try {
            // 1. Create Auth User + the pending admins/{uid} profile (signUp does both)
            const user = await signUp(normalizedEmail, password);
            if (user) {
                // 2. Send email verification (best-effort)
                try {
                    await sendEmailVerification(user);
                } catch (verifyError) {
                    console.warn("Verification email could not be sent:", verifyError);
                }

                // 3. Create the separate pending-request record. The CTO list
                // reads both this and the pending admin profile, so a failure
                // here must not tell the user their (already-created) account
                // failed — the request stays visible through the profile.
                try {
                    await createPendingRegistration(user.uid, normalizedEmail);
                } catch (registrationError) {
                    console.warn("Pending registration record was not created:", registrationError);
                }

                // 4. Sign Out immediately (they are not approved yet)
                await signOut();

                // 5. Show Success Message
                toast.success("Request submitted! Sign in anytime to check your approval status.");
                router.push("/auth/login");
            }
        } catch (err: any) {
            console.error(err);
            if (err.code === "auth/email-already-in-use" || err.message === "Email is already registered.") {
                setError("An account with this email already exists. Sign in to check your request status, or use a separate email for admin access.");
            } else {
                setError("Failed to create account. Try again.");
            }
        } finally {
            setLoading(false);
        }
    };

    if (checkingAuth) {
        return (
            <div className="min-h-screen flex items-center justify-center bg-black px-4 pt-20">
                <div className="bg-white/5 border border-white/10 p-8 rounded-xl w-full max-w-md backdrop-blur-sm text-center text-gray-300">
                    Checking account status…
                </div>
            </div>
        );
    }

    if (currentUser) {
        const isPending = adminProfile?.role === "pending";
        const isApproved = Boolean(adminProfile && adminProfile.role !== "pending");

        return (
            <div className="min-h-screen flex items-center justify-center bg-black px-4 pt-20">
                <div className="bg-white/5 border border-white/10 p-8 rounded-xl w-full max-w-md backdrop-blur-sm space-y-6">
                    <div className="text-center space-y-2">
                        <div className="mx-auto w-12 h-12 rounded-full bg-blue-500/15 border border-blue-500/30 flex items-center justify-center">
                            {isApproved ? (
                                <CheckCircle2 className="text-green-400" size={24} />
                            ) : isPending ? (
                                <Clock className="text-yellow-400" size={24} />
                            ) : (
                                <ShieldAlert className="text-blue-400" size={24} />
                            )}
                        </div>
                        <h1 className="text-2xl font-bold text-white">
                            {isApproved ? "Admin Access Active" : isPending ? "Request Pending Approval" : "Separate Account Required"}
                        </h1>
                        <p className="text-sm text-gray-400">
                            Signed in as <span className="text-white font-mono">{currentUser.email}</span>
                        </p>
                    </div>

                    {isPending && (
                        <div className="rounded-lg border border-yellow-500/30 bg-yellow-500/10 p-4 text-sm text-yellow-100 space-y-2">
                            <p className="font-semibold text-yellow-300">Status: Pending CTO Approval</p>
                            <p className="text-yellow-100/80">
                                Your request has been received. An authorized administrator must approve your account before any admin privileges are granted.
                            </p>
                        </div>
                    )}

                    {isApproved && (
                        <div className="rounded-lg border border-green-500/30 bg-green-500/10 p-4 text-sm text-green-100 space-y-2">
                            <p className="font-semibold text-green-300">Role: {adminProfile?.role}</p>
                            <p className="text-green-100/80">
                                Your account is approved. Open the admin dashboard or sign in again to refresh your session.
                            </p>
                        </div>
                    )}

                    {!adminProfile && (
                        <div className="rounded-lg border border-white/15 bg-white/5 p-4 text-sm text-gray-300 space-y-2">
                            <p>
                                Student accounts and admin access requests are kept separate. Sign out and submit an admin access request using a separate email address.
                            </p>
                        </div>
                    )}

                    <div className="space-y-3">
                        {isApproved && (
                            <a
                                href="/api/session"
                                className="block w-full py-3 bg-blue-600 hover:bg-blue-500 text-white font-bold rounded-lg text-center transition-all"
                            >
                                Open Admin Dashboard
                            </a>
                        )}

                        {isPending && (
                            <button
                                type="button"
                                onClick={() => void loadStatus(currentUser)}
                                className="w-full py-2.5 bg-white/10 hover:bg-white/15 text-white font-medium rounded-lg transition-all flex items-center justify-center gap-2"
                            >
                                <RefreshCw size={16} /> Refresh Status
                            </button>
                        )}

                        <button
                            type="button"
                            onClick={async () => {
                                if (await signOut()) router.push("/auth/login");
                            }}
                            className="w-full py-2.5 bg-white/5 hover:bg-white/10 border border-white/10 text-gray-300 font-medium rounded-lg transition-all flex items-center justify-center gap-2"
                        >
                            <LogOut size={16} /> Sign Out
                        </button>
                    </div>
                </div>
            </div>
        );
    }

    return (
        <div className="min-h-screen flex items-center justify-center bg-black px-4 pt-20">
            <div className="bg-white/5 border border-white/10 p-8 rounded-xl w-full max-w-md backdrop-blur-sm">
                <h1 className="text-3xl font-bold text-center text-white mb-2">Request Admin Access</h1>
                <p className="text-gray-400 text-center mb-8 text-sm">
                    Create an account with your personal or college email to request ReLU admin access.
                </p>

                <form onSubmit={handleSignup} className="space-y-6">
                    <div>
                        <label htmlFor="request-email" className="block text-sm font-bold text-gray-400 mb-2">Email</label>
                        <input
                            id="request-email"
                            type="email"
                            autoComplete="email"
                            placeholder="you@example.com"
                            required
                            autoFocus
                            className="w-full bg-black/40 border border-white/10 rounded-lg p-3 text-white focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
                            value={email}
                            onChange={(e) => setEmail(e.target.value)}
                        />
                        <p className="text-xs text-gray-500 mt-1">Personal or college email addresses are supported. Approval by an administrator is required.</p>
                    </div>

                    <div>
                        <label htmlFor="request-password" className="block text-sm font-bold text-gray-400 mb-2">Password</label>
                        <input
                            id="request-password"
                            type="password"
                            autoComplete="new-password"
                            required
                            className="w-full bg-black/40 border border-white/10 rounded-lg p-3 text-white focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
                            value={password}
                            onChange={(e) => setPassword(e.target.value)}
                        />
                        <PasswordStrengthIndicator password={password} />
                    </div>

                    <div>
                        <label htmlFor="request-confirm-password" className="block text-sm font-bold text-gray-400 mb-2">Confirm Password</label>
                        <input
                            id="request-confirm-password"
                            type="password"
                            autoComplete="new-password"
                            required
                            className="w-full bg-black/40 border border-white/10 rounded-lg p-3 text-white focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
                            value={confirmPass}
                            onChange={(e) => setConfirmPass(e.target.value)}
                        />
                    </div>

                    {error && <p role="alert" className="text-red-400 text-sm text-center bg-red-500/10 py-2 px-3 rounded">{error}</p>}

                    <button
                        type="submit"
                        disabled={loading}
                        className="w-full py-3 bg-blue-600 hover:bg-blue-500 text-white font-bold rounded-lg transition-all disabled:opacity-50 flex items-center justify-center"
                    >
                        {loading ? (
                            <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                        ) : (
                            "Request Access"
                        )}
                    </button>

                    <div className="text-center text-sm text-gray-400">
                        Already have an account? <Link href="/auth/login" className="text-blue-400 hover:underline">Log In</Link>
                    </div>
                </form>
            </div>
        </div>
    );
}

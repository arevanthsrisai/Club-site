import { assertWritable } from "@/lib/preview";
import { auth } from "./firebase";
import {
    signInWithEmailAndPassword,
    createUserWithEmailAndPassword,
    signOut as firebaseSignOut,
    onAuthStateChanged,
    User,
    updatePassword,
    reauthenticateWithCredential,
    EmailAuthProvider
} from "firebase/auth";
import { useCallback, useEffect, useState } from "react";
import { useToast } from "@/components/ui/Toast";
import { normalizeEmail } from "./normalizeEmail";

import { createAdminProfile, getAdminProfile, AdminProfile, checkTenure } from "./api";

/**
 * Every account-creation path normalizes the email before it reaches Firebase
 * Auth or Firestore. Firebase Auth's email-already-in-use is case-insensitive,
 * but our own lookups are not, so a single shared helper keeps writes and
 * queries consistent and prevents `Admin@x.com` / `admin@x.com` duplicates.
 */
function normalizeIncomingEmail(email: string): string {
    const normalized = normalizeEmail(email);
    if (!normalized) throw new Error("Email is required.");
    return normalized;
}

// --- Auth Actions ---

export async function signIn(email: string, pass: string) {
    try {
        return await signInWithEmailAndPassword(auth, normalizeIncomingEmail(email) ?? email, pass);
    } catch (error: any) {
        console.error("Login failed:", error.code, error.message);
        throw error;
    }
}

export async function signUp(email: string, pass: string) {
    const normalized = normalizeIncomingEmail(email);
    try {
        assertWritable();
        const userCredential = await createUserWithEmailAndPassword(auth, normalized, pass);
        // Create user profile in Firestore using the normalized address
        await createAdminProfile(userCredential.user.uid, normalized);
        return userCredential.user;
    } catch (error: any) {
        console.error("Signup failed:", error.code, error.message);
        throw error;
    }
}

async function signOut() {
    try {
        const response = await fetch('/api/session', { method: 'DELETE', headers: { 'X-ReLU-Session': '1' } });
        if (!response.ok) throw new Error('Session revocation failed');
    } finally {
        await firebaseSignOut(auth);
    }
}

export function useSignOut() {
    const toast = useToast();
    return useCallback(async () => {
        try { await signOut(); return true; }
        catch {
            toast.error("Sign-out could not be confirmed. Reconnect and sign out again.");
            return false;
        }
    }, [toast]);
}

const endingTenure = new WeakSet<User>();

// --- Auth Hook ---

export function useAuth() {
    const endSession = useSignOut();
    const toast = useToast();
    const [user, setUser] = useState<User | null>(null);
    const [profile, setProfile] = useState<AdminProfile | null>(null);
    const [loading, setLoading] = useState(true);

    useEffect(() => {
        let revision = 0;
        const unsubscribe = onAuthStateChanged(auth, async (currentUser) => {
            const ticket = ++revision;
            const current = () => ticket === revision && auth.currentUser?.uid === currentUser?.uid;
            setLoading(!!currentUser);
            setProfile(null);
            setUser(currentUser);
            if (!currentUser) return;
            try {
                const profile = await getAdminProfile(currentUser.uid);
                if (!current()) return;
                if (profile) {
                    const expired = await checkTenure(profile);
                    if (!current()) return;
                    if (!expired) { setProfile(profile); return; }
                } else {
                    const { getUserProfile, checkUserTenure } = await import("./api");
                    const student = await getUserProfile(currentUser.uid);
                    if (!student || !await checkUserTenure(student) || !current()) return;
                }
                if (endingTenure.has(currentUser)) return;
                endingTenure.add(currentUser);
                if (await endSession()) toast.warning(profile ? "Your admin tenure has ended (2 Years). Thank you for your service."
                    : "Your account membership period (3 Years) has ended.");
            } catch {
                if (current()) console.warn("Account details unavailable.");
            } finally {
                if (current()) setLoading(false);
            }
        });
        return () => { revision++; unsubscribe(); };
    }, [endSession, toast]);

    return { user, profile, loading };
}

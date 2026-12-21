import { assertWritable } from "@/lib/preview";
import { db } from "@/lib/firebase";
import { doc, getDoc, setDoc, serverTimestamp, collection, getCountFromServer } from "firebase/firestore";
import { getAuthHeaders } from "@/lib/authHeaders";
import { normalizeEmail } from "@/lib/normalizeEmail";
import { UserProfile } from "@/types";

// --- Public User API ---

export async function createUserProfile(uid: string, email: string, rollNo?: string) {
    const normalized = normalizeEmail(email) ?? email;
    const randomAvatar = await getRandomDefaultAvatar();
    const userProfile = {
        uid,
        email: normalized,
        photoURL: randomAvatar,
        isVerified: false,
        ...(rollNo ? { rollNo } : {}),
        createdAt: serverTimestamp()
    };
    assertWritable();
    await setDoc(doc(db, "users", uid), userProfile);
}

// Helper to get a random avatar
async function getRandomDefaultAvatar(): Promise<string> {
    try {
        // Fetch available avatars from API
        const response = await fetch('/api/avatars');
        if (!response.ok) return getDefaultFallbackAvatar();

        const avatarsMap = await response.json();
        const categories = Object.keys(avatarsMap);

        if (categories.length === 0) return getDefaultFallbackAvatar();

        // Pick random category
        const randomCategory = categories[Math.floor(Math.random() * categories.length)];
        const avatars = avatarsMap[randomCategory];

        if (!avatars || avatars.length === 0) return getDefaultFallbackAvatar();

        // Pick random avatar from category
        return avatars[Math.floor(Math.random() * avatars.length)];
    } catch (error) {
        console.warn("Failed to fetch random avatar:", error);
        return getDefaultFallbackAvatar();
    }
}

function getDefaultFallbackAvatar(): string {
    return '/avatars/robot/robot_01.jpeg';
}

export async function getUserProfile(uid: string): Promise<UserProfile | null> {
    try {
        const docRef = doc(db, "users", uid);
        const docSnap = await getDoc(docRef);
        if (docSnap.exists()) {
            return { ...docSnap.data(), uid: docSnap.id } as UserProfile;
        }
        return null;
    } catch (error) {
        console.warn("Error fetching user profile:", error);
        return null;
    }
}

export async function updateUserProfile(uid: string, data: Partial<UserProfile>) {
    // The profile form also handles recovery when initial creation failed.
    // Never send undefined fields or change sign-in identity on ordinary edits.
    const { email, createdAt, ...profile } = data;
    const fields: Record<string, unknown> = Object.fromEntries(Object.entries(profile).filter(([, value]) => value !== undefined));
    if (createdAt) {
        fields.uid = uid;
        fields.email = normalizeEmail(email);
        fields.createdAt = serverTimestamp();
    }
    assertWritable();
    await setDoc(doc(db, "users", uid), fields, { merge: true });
}

// A read may report expiry, never erase identity or historical data.
export async function checkUserTenure(user: UserProfile): Promise<boolean> {
    const start = user.createdAt?.toMillis?.();
    return Number.isFinite(start) && Date.now() - start >= 3 * 365 * 86400000;
}

// Explicit account deletion only. The server verifies the caller and removes
// Auth access before cleaning up Firestore. A failed request is not success.
export async function deleteUserData(uid: string) {
    const headers = await getAuthHeaders();
    if (!headers) throw new Error("Sign in again.");
    const response = await fetch(`/api/admin/delete-user?uid=${encodeURIComponent(uid)}`, {
        method: "DELETE", headers,
    });
    if (!response.ok) throw new Error(`Account deletion failed (${response.status}).`);
}

export function subscribeToTotalUsers(callback: (count: number) => void) {
    // Use getCountFromServer to avoid downloading all user documents.
    // Poll every 30 seconds instead of real-time snapshot for a count display.
    let stopped = false;
    let pending = false;
    const fetchCount = async () => {
        if (stopped || pending) return;
        pending = true;
        try {
            const countSnap = await getCountFromServer(collection(db, "users"));
            if (!stopped) callback(countSnap.data().count);
        } catch {
            if (!stopped) console.warn("Student count unavailable");
        } finally {
            pending = false;
        }
    };

    fetchCount(); // Initial fetch
    const interval = setInterval(fetchCount, 30000); // Poll every 30s

    // Return unsubscribe function (clears the interval)
    return () => { stopped = true; clearInterval(interval); };
}

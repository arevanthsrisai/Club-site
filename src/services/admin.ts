import { assertWritable } from "@/lib/preview";
import { auth, db } from "@/lib/firebase";
import { onAuthStateChanged } from "firebase/auth";
import { collection, doc, getDoc, getDocs, setDoc, updateDoc, query, orderBy, where, onSnapshot, serverTimestamp, getCountFromServer } from "firebase/firestore";
import { AdminProfile, PendingRegistration } from "@/types";
import { changeAccess } from "./roles";

import { isPasswordStrong } from "@/lib/schemas";
import { ClubRole, CTO_ROLE, DEFAULT_ROLE_ID, DEFAULT_ROLES, EX_CORE_ROLE } from "@/lib/roles";

import { normalizeEmail } from "@/lib/normalizeEmail";
import { accountScope } from "@/lib/accessPolicy";

function normalizeIncomingEmail(email: string): string {
    const normalized = normalizeEmail(email);
    if (!normalized) throw new Error("Email is required.");
    return normalized;
}

// --- Helpers ---

async function checkRoleLimit(role: string): Promise<boolean> {
    let limit: number | null;
    if (role === CTO_ROLE.id) {
        limit = CTO_ROLE.limit;
    } else {
        const snap = await getDoc(doc(db, "club_roles", role));
        const def = snap.exists() ? snap.data() as ClubRole : DEFAULT_ROLES.find(r => r.id === role);
        if (!def) throw new Error(`Unknown role: ${role}`);
        limit = def.limit;
    }
    if (limit === null) return true;

    const q = query(collection(db, "admins"), where("role", "==", role), where("status", "==", "active"));
    const snapshot = await getCountFromServer(q);

    return snapshot.data().count < limit;
}

// Expiry is an authorization decision, not a request to delete an account.
export async function checkTenure(admin: AdminProfile): Promise<boolean> {
    if (admin.role === "CTO" || admin.role === "pending" || admin.role === EX_CORE_ROLE.id || "exCoreAt" in admin) return false;
    return accountScope({ ...admin, status: "active" }) !== "admin";
}

// --- Admin Management API (RBAC) ---

export async function createAdminProfile(uid: string, email: string) {
    const normalized = normalizeEmail(email) ?? email;
    assertWritable();
    await setDoc(doc(db, "admins", uid), {
        uid,
        email: normalized,
        role: "pending",
        createdAt: serverTimestamp()
    });
}

export async function getAdminProfile(uid: string): Promise<AdminProfile | null> {
    try {
        const docRef = doc(db, "admins", uid);
        const docSnap = await getDoc(docRef);
        if (docSnap.exists()) {
            return { ...docSnap.data(), uid: docSnap.id } as AdminProfile;
        }
        return null;
    } catch (error) {
        console.warn("Error fetching admin profile:", error);
        return null;
    }
}

export async function getAllAdmins(): Promise<AdminProfile[]> {
    try {
        const user = auth.currentUser;
        if (!user) return [];
        const profile = await getAdminProfile(user.uid);
        if (profile?.role !== "CTO") return await readDirectory();
        const q = query(collection(db, "admins"), orderBy("createdAt", "desc"));
        const querySnapshot = await getDocs(q);
        return querySnapshot.docs.map(d => ({ ...d.data(), uid: d.id } as AdminProfile));
    } catch (error) {
        console.warn("Error fetching all admins:", error);
        return [];
    }
}

async function readDirectory(signal?: AbortSignal): Promise<AdminProfile[]> {
    const headers = await getAuthHeaders();
    if (!headers || signal?.aborted) return [];
    const response = await fetch("/api/admin/team-directory", { headers, signal, cache: "no-store" });
    if (!response.ok) return [];
    const result = await response.json();
    return result.members;
}

export function subscribeToAllAdmins(callback: (admins: AdminProfile[]) => void) {
    // Only the CTO needs raw, live profiles for account management. Other
    // team pages refresh the safe projection, not a client-side filtered list.
    let cancel = () => {};
    const unsubscribe = onAuthStateChanged(auth, user => {
        cancel();
        callback([]);
        if (!user) return;
        let stop = () => {};
        const watch = onSnapshot(doc(db, "admins", user.uid), { includeMetadataChanges: true }, snapshot => {
            if (snapshot.metadata.fromCache || snapshot.metadata.hasPendingWrites) return;
            stop();
            const profile = snapshot.data();
            if (accountScope(profile) !== "admin") return callback([]);
            if (profile?.role === "CTO") {
                const q = query(collection(db, "admins"), orderBy("createdAt", "desc"));
                stop = onSnapshot(q, { includeMetadataChanges: true }, list => {
                    if (!list.metadata.fromCache) callback(list.docs.map(d => ({ ...d.data(), uid: d.id } as AdminProfile)));
                }, () => callback([]));
                return;
            }
            const controller = new AbortController();
            let timer: ReturnType<typeof setTimeout>;
            const refresh = async () => {
                const members = await readDirectory(controller.signal).catch(() => []);
                if (controller.signal.aborted) return;
                callback(members);
                timer = setTimeout(refresh, 30000);
            };
            void refresh();
            stop = () => { controller.abort(); clearTimeout(timer); };
        }, () => { stop(); callback([]); });
        cancel = () => { watch(); stop(); };
    });
    return () => { unsubscribe(); cancel(); };
}

export async function isSystemInitialized(): Promise<boolean> {
    try {
        const snapshot = await getCountFromServer(collection(db, "admins"));
        return snapshot.data().count > 0;
    } catch (error) {
        // Fail closed: only admins can list admins, so an error must never make the caller the first CTO.
        console.warn("Error checking system initialization:", error);
        return true;
    }
}

export async function updateAdminRole(uid: string, role: string, actorUid?: string, actorName?: string) {
    await changeAccess({action:'assign',uid,role});
}
export async function replaceRoleHolder(uid: string, replace: string, role: string, actorUid?: string, actorName?: string) {
    await changeAccess({action:'assign',uid,replace,role});
}

export async function updateAdminProfileData(uid: string, data: Partial<AdminProfile>) {
    assertWritable();
    await updateDoc(doc(db, "admins", uid), data);
}

export async function deleteAdmin(uid: string) {
    const headers = await getAuthHeaders();
    if (!headers) throw new Error("Sign in again.");

    const res = await fetch(`/api/admin/delete-admin?uid=${encodeURIComponent(uid)}`, {
        method: "DELETE",
        headers: { ...headers },
    });

    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
        throw new Error(json.error || `Revoke failed (${res.status}).`);
    }
}

// --- Pending Registrations (The "Dummy Table") ---

export async function createPendingRegistration(uid: string, email: string) {
    const normalized = normalizeIncomingEmail(email);
    // We use the UID as the document ID so we can easily link it to the Auth user
    assertWritable();
    await setDoc(doc(db, "pending_registrations", uid), {
        email: normalized,
        requestedAt: serverTimestamp()
    });
}

export async function getPendingRegistrations(): Promise<PendingRegistration[]> {
    try {
        const q = query(collection(db, "pending_registrations"));
        const querySnapshot = await getDocs(q);
        const regs = querySnapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() } as PendingRegistration));
        regs.sort((a, b) => { // Client side sort
            return (b.requestedAt?.seconds || 0) - (a.requestedAt?.seconds || 0);
        });
        return regs;
    } catch (error) {
        console.warn("Error fetching pending registrations:", error);
        return [];
    }
}

export function subscribeToPendingRegistrations(callback: (regs: PendingRegistration[]) => void) {
    const q = query(collection(db, "pending_registrations"));
    return onSnapshot(q, (snapshot) => {
        const regs = snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() } as PendingRegistration));
        // Client-side sort
        regs.sort((a, b) => {
            const tA = a.requestedAt?.seconds || 0;
            const tB = b.requestedAt?.seconds || 0;
            return tB - tA;
        });
        callback(regs);
    }, () => callback([]));
}

export async function approveRegistration(uid: string, actorUid?: string, actorName?: string) {
    await changeAccess({action:'approve',uid});
}
export async function rejectRegistration(uid: string, actorUid?: string, actorName?: string) {
    await changeAccess({action:'reject',uid});
}

// --- Data Purge ---

import { writeBatch } from "firebase/firestore";

export async function purgeEventData(eventId: string) {
    // 1. Delete Registrations
    const regsQuery = query(collection(db, "registrations"), where("eventId", "==", eventId));
    const regsSnap = await getDocs(regsQuery);

    // 2. Delete Feedbacks
    const feedQuery = query(collection(db, "feedbacks"), where("eventId", "==", eventId));
    const feedSnap = await getDocs(feedQuery);

    assertWritable();
    const batch = writeBatch(db);

    regsSnap.docs.forEach((d) => batch.delete(d.ref));
    feedSnap.docs.forEach((d) => batch.delete(d.ref));

    await batch.commit();
}

// --- Direct User Creation (server-side via Firebase Admin SDK) ---
import { getAuthHeaders } from "@/lib/authHeaders";

export async function createAdminDirectly(email: string, pass: string, role: string, actorUid?: string, actorName?: string) {
    const normalized = normalizeIncomingEmail(email);
    if (!isPasswordStrong(pass)) {
        throw new Error("Password must be at least 8 characters with uppercase, lowercase, a number and a special character.");
    }

    // 0. Check Role Limit First (client-side pre-check; server re-verifies CTO)
    if (!(await checkRoleLimit(role))) {
        throw new Error(`Role limit reached for ${role}. Cannot create.`);
    }

    const headers = await getAuthHeaders();
    if (!headers) throw new Error("Sign in again.");

    const res = await fetch("/api/admin/create-admin", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify({ email: normalized, password: pass, role }),
    });

    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
        throw new Error(json.error || `Create failed (${res.status}).`);
    }
    return json.uid as string;
}

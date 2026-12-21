import { assertWritable } from "@/lib/preview";
import { db } from "@/lib/firebase";
import { addDoc, collection, query, orderBy, onSnapshot, limit, serverTimestamp } from "firebase/firestore";
import { AuditLog } from "@/types";

// Keep client annotations distinguishable from verified server activity.
// Client code cannot prune the log. Never download
// everyone's audit history or evict server events to record one profile edit.
export async function logActivity(actorUid: string, actorName: string, action: string, details: Record<string, unknown> = {}) {
    try {
        assertWritable();
        await addDoc(collection(db, "audit_logs"), {
            source: "client",
            action,
            actorUid,
            actorName,
            details,
            timestamp: serverTimestamp(),
        });
    } catch {
        console.warn("Could not record client activity.");
    }
}

export function subscribeToActivity(callback: (logs: AuditLog[]) => void) {
    const q = query(collection(db, "audit_logs"), orderBy("timestamp", "desc"), limit(50));
    return onSnapshot(q, (snapshot) => {
        const logs = snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() } as AuditLog));
        callback(logs);
    });
}

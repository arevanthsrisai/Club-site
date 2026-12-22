import { db } from "@/lib/firebase";
import { collection, getDocs, onSnapshot, type Firestore } from "firebase/firestore";
import { ClubRole, withBuiltIns } from "@/lib/roles";
import { getAuthHeaders } from "@/lib/authHeaders";

// Helper to get the roles collection reference lazily (avoids module-scope
// initialization which would trigger Firestore SDK instanceof checks before
// the database ID is available during Next.js build-time page-data collection).
function rolesCollection(dbInstance: Firestore) {
    return collection(dbInstance, "club_roles");
}

export function subscribeToRoles(callback: (roles: ClubRole[]) => void) {
    return onSnapshot(rolesCollection(db), snap => {
        callback(withBuiltIns(snap.docs.map(d => ({ ...d.data(), id: d.id } as ClubRole))));
    }, err => {
        console.warn("Error loading roles:", err);
        callback(withBuiltIns([]));
    });
}

export async function changeAccess(command: Record<string,unknown>) {
    const headers = await getAuthHeaders();
    if (!headers) throw new Error('Sign in again.');
    const res = await fetch('/api/admin/role',{method:'POST',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify(command)});
    if (res.status === 401) throw new Error('Your session is no longer valid. Sign in again.');
    if (!res.ok) throw new Error((await res.json().catch(()=>null))?.error || 'Access change failed.');
}
export async function seedDefaultRoles() {
    if ((await getDocs(rolesCollection(db))).empty) await changeAccess({action:'seed'});
}
export async function saveRole(role:ClubRole, actorUid?:string, actorName?:string) {
    await changeAccess({action:'save',role});
}
export async function deleteRole(id:string, actorUid?:string, actorName?:string) {
    await changeAccess({action:'delete',id});
}

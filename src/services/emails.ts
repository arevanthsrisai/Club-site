import { normalizeEmail } from "@/lib/normalizeEmail";

/**
 * Compatibility preflight only. An anonymous browser cannot safely enumerate
 * accounts, nor could a preflight query prevent races. Firebase Auth rejects
 * duplicates atomically during createUserWithEmailAndPassword. Admin-created
 * accounts have their additional checks in /api/admin/create-admin.
 */
export async function assertEmailNotInUse(email: string): Promise<void> {
    if (!normalizeEmail(email)) throw new Error("Email is required.");
}

import { assertWritable } from "@/lib/preview";
import { storage } from "@/lib/firebase";
import { ref, uploadBytesResumable, getDownloadURL, deleteObject } from "firebase/storage";

// --- Image Upload API ---

export async function uploadImage(file: File, path: string, onProgress?: (progress: number) => void): Promise<string> {
    try {
        const storageRef = ref(storage, `${path}/${Date.now()}-${file.name}`);
        assertWritable();
        const uploadTask = uploadBytesResumable(storageRef, file);

        return new Promise((resolve, reject) => {
            uploadTask.on(
                "state_changed",
                (snapshot) => {
                    const progress = (snapshot.bytesTransferred / snapshot.totalBytes) * 100;
                    if (onProgress) onProgress(progress);
                },
                (error) => {
                    console.error("Error uploading image:", error);
                    reject(error);
                },
                async () => {
                    const downloadURL = await getDownloadURL(uploadTask.snapshot.ref);
                    resolve(downloadURL);
                }
            );
        });
    } catch (error) {
        console.error("Error uploading image:", error);
        throw error;
    }
}

// Helper to extract storage path and delete file
export async function deleteFileByUrl(url: string | undefined | null, { strict = false } = {}) {
    if (!url) return;

    // Safety check: only delete files from our firebase storage
    try {
        if (new URL(url).hostname !== "firebasestorage.googleapis.com") return;
    } catch { return; }

    try {
        // Create a reference from the HTTPS URL directly
        // Firebase SDK handles parsing the URL to find the object location
        const fileRef = ref(storage, url);
        assertWritable();
        await deleteObject(fileRef);

    } catch (error: any) {
        // Ignore "Object not found" errors (already deleted), throw others
        if (error.code === 'storage/object-not-found') {

            return;
        }
        console.error("Error deleting file from storage:", error);
        if (strict) throw error;
    }
}

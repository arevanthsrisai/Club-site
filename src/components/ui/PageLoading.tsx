import { Loader2 } from "lucide-react";

// Route-level public loading state: centered spinner consistent with the site theme.
// Rendered inside the public layout, so Navbar/Footer stay visible while loading.
export default function PageLoading() {
    return (
        <div className="min-h-[70vh] flex flex-col items-center justify-center gap-4 relative z-10">
            <Loader2 size={28} className="animate-spin text-blue-300" aria-hidden="true" />
            <p className="text-gray-400 text-sm" role="status">Loading…</p>
        </div>
    );
}

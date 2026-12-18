// Route-level public loading state: moving line consistent with the site theme.
// Rendered inside the public layout, so Navbar/Footer stay visible while loading.
export default function PageLoading() {
    return (
        <div className="min-h-[70vh] flex flex-col items-center justify-center gap-4 relative z-10">
            <span className="load-track" aria-hidden="true" />
            <p className="text-gray-400 text-sm" role="status">Loading…</p>
        </div>
    );
}

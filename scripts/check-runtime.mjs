// Cloud Run must fail readiness rather than serve a locked-out staff site.
if (process.env.K_SERVICE) {
    if (!process.env.FIRESTORE_DATABASE_ID?.trim()) throw new Error('Missing FIRESTORE_DATABASE_ID');
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]{11,63}$/.test(process.env.ADMIN_ENTRY_SEGMENT || '')) {
        throw new Error('Missing or invalid ADMIN_ENTRY_SEGMENT secret');
    }
    const origin = process.env.APP_ORIGIN || '';
    if (!/^https:\/\/[a-z0-9.-]+(?::[0-9]+)?$/.test(origin) || new URL(origin).origin !== origin) {
        throw new Error('APP_ORIGIN must be the canonical HTTPS origin');
    }
}

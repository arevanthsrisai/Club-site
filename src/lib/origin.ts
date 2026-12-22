function parseOrigin(raw?: string | null): string | null {
    const value = raw?.trim();
    if (!value) return null;
    try {
        const url = new URL(value);
        if (url.origin !== value) return null;
        if (url.protocol === 'https:' || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(value)) {
            return value;
        }
    } catch {
        // Ignore malformed origin entries.
    }
    return null;
}

export function allowedOrigins(): Set<string> {
    const origins = new Set<string>();
    for (const raw of [process.env.APP_ORIGIN, ...(process.env.ALLOWED_ORIGINS || '').split(',')]) {
        const parsed = parseOrigin(raw);
        if (parsed) origins.add(parsed);
    }
    return origins;
}

export function isAllowedRequestOrigin(
    origin: string | null,
    host: string | null,
    forwardedHost?: string | null,
): boolean {
    const normalizedOrigin = parseOrigin(origin);
    if (!normalizedOrigin) return false;

    const requestHosts = new Set(
        [host, forwardedHost]
            .flatMap(v => (v || '').split(','))
            .map(v => v.trim())
            .filter(Boolean),
    );

    const matchesHost =
        [...requestHosts].some(h => normalizedOrigin === `https://${h}`) ||
        (/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(normalizedOrigin) &&
            [...requestHosts].some(h => normalizedOrigin === `http://${h}`));

    if (!matchesHost) return false;

    const configured = allowedOrigins();
    if (configured.size > 0) return configured.has(normalizedOrigin);
    return true;
}

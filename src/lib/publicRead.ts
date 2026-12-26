// Only use for fixed, viewer-independent public queries. This is a bounded,
// per-instance cache, not a publication/authorization check or realtime feed.
// Expiry is a hard deadline measured from the beginning of the read; failures
// and slow results never extend freshness. ttlMs=0 shares in-flight work only.
export function publicRead<T>(load: () => Promise<T>, ttlMs = 0, now = Date.now) {
    let cached: { value: T; expires: number } | undefined;
    let pending: Promise<T> | undefined;
    return function read(): Promise<T> {
        const start = now();
        if (cached && start < cached.expires) return Promise.resolve(cached.value);
        cached = undefined;
        if (pending) return pending;
        pending = Promise.resolve().then(load).then(value => {
            if (now() < start + ttlMs) cached = { value, expires: start + ttlMs };
            return value;
        }).finally(() => { pending = undefined; });
        return pending;
    };
}

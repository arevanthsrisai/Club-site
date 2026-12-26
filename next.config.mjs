import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const bundled = ['images', 'avatars'].flatMap(dir => {
    const root = join(import.meta.dirname, 'public', dir);
    return readdirSync(root, { recursive: true, withFileTypes: true })
        .filter(entry => entry.isFile())
        .map(entry => `/${dir}/${join(entry.parentPath, entry.name).slice(root.length + 1).replaceAll('\\', '/')}`)
        .filter(path => /^\/(?:images|avatars)\/(?:[\w-]+\/)*[\w.-]+$/.test(path));
});
// Next.js App Router metadata images (no favicon.ico is shipped).
const icons = ['/icon.png', '/apple-icon.png'].filter(path => existsSync(join(import.meta.dirname, 'src/app', path)));

/** @type {import('next').NextConfig} */
const nextConfig = {
    output: "standalone",
    // Parent workspaces may also contain lockfiles. Keep the standalone entry at its expected root.
    outputFileTracingRoot: import.meta.dirname,
    turbopack: { root: import.meta.dirname },
    // Keep sharp as a runtime dependency (not bundled) so its native binaries
    // are traced/copied verbatim into the standalone output. Bundling sharp
    // drops the platform-specific libvips DLLs, breaking dlopen on Windows.
    serverExternalPackages: ["sharp"],
    outputFileTracingIncludes: {
        "*": [
            "./node_modules/sharp/**/*",
            "./node_modules/@img/**/*",
        ],
    },
    poweredByHeader: false,
    // Stop next dev from writing AGENTS.md into the repo.
    agentRules: false,
    skipProxyUrlNormalize: true,
    experimental: { agentUpgrade: false },
    images: {
        formats: ['image/avif', 'image/webp'],
        maximumRedirects: 0,
        remotePatterns: [],
        // Next caps localPatterns at 25 entries; a glob alternation preserves
        // exact file matching without letting a prefix authorize a new route.
        localPatterns: ['images', 'avatars'].flatMap(dir => {
            const files = bundled.filter(path => path.startsWith(`/${dir}/`) && /\.(?:avif|gif|jpe?g|png|webp)$/i.test(path));
            return files.length ? [{ pathname: files.length === 1 ? files[0] : `{${files.join(',')}}`, search: '' }] : [];
        }),
    },
    async headers() {
        return [
            {
                source: '/:path*',
                headers: [
                    {
                        key: 'X-DNS-Prefetch-Control',
                        value: 'on'
                    },
                    {
                        key: 'Strict-Transport-Security',
                        value: 'max-age=63072000; includeSubDomains; preload'
                    },
                    {
                        key: 'X-XSS-Protection',
                        value: '1; mode=block'
                    },
                    {
                        key: 'X-Frame-Options',
                        value: 'DENY'
                    },
                    {
                        key: 'X-Content-Type-Options',
                        value: 'nosniff'
                    },
                    {
                        key: 'Referrer-Policy',
                        value: 'strict-origin-when-cross-origin'
                    },
                    {
                        key: 'Permissions-Policy',
                        value: 'camera=(), microphone=(), geolocation=()'
                    },
                    // Vercel only hosts the staging copy; keep it out of search results.
                    ...(process.env.VERCEL ? [{ key: 'X-Robots-Tag', value: 'noindex, nofollow' }] : []),
                ]
            },
            // Next sets its own Cache-Control on successful bundled optimizations.
            // Rejected optimizer inputs must not inherit Firebase's default error TTL.
            { source: '/_next/image', headers: [{ key: 'Cache-Control', value: 'private, no-store' }] },
            // Match the actual shipped files, not missing lookalike URLs or routes.
            ...['/images/:path*', '/avatars/:path*', ...icons].map(source => ({
                source, headers: [{ key: 'Cache-Control', value: 'private, no-store' }],
            })),
            ...[...bundled, ...icons].map(source => ({
                source,
                missing: ['range', 'if-match', 'if-unmodified-since'].map(key => ({ type: 'header', key })),
                headers: [
                    { key: 'Cache-Control', value: 'public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800' },
                    { key: 'Vary', value: 'Range, If-Match, If-Unmodified-Since' },
                ],
            })),
        ];
    },
};

export default nextConfig;

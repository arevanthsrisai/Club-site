const [origin, version, clientDb, serverDb, approved] = process.argv.slice(2);
if (approved !== 'true') throw new Error('Deployment disabled. Use the approved release trigger.');
let url;
try { url = new URL(origin); } catch { /* fail below without logging inputs */ }
if (!url || url.protocol !== 'https:' || url.origin !== origin || !/^[a-z0-9.-]+$/i.test(url.hostname)) {
    throw new Error('Set _NEXT_PUBLIC_SITE_URL to the canonical HTTPS origin without a trailing slash.');
}
if (!/^[1-9][0-9]*$/.test(version)) throw new Error('Pin _ADMIN_ENTRY_VERSION to a numeric Secret Manager version.');
if (!clientDb || clientDb !== serverDb) throw new Error('Client and server database IDs must match.');

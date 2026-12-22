const [origin, version, clientDb, serverDb, approved] = process.argv.slice(2);
if (approved !== 'true') throw new Error('Deployment disabled. Use the approved release trigger.');
let url;
try { url = new URL(origin); } catch { /* fail below without logging inputs */ }
if (!url || url.protocol !== 'https:' || url.origin !== origin || !/^[a-z0-9.-]+$/i.test(url.hostname)) {
    throw new Error('Set _NEXT_PUBLIC_SITE_URL to the canonical HTTPS origin without a trailing slash.');
}
if (!/^[1-9][0-9]*$/.test(version)) throw new Error('Pin _ADMIN_ENTRY_VERSION to a numeric Secret Manager version.');
if (!clientDb || clientDb !== serverDb) throw new Error('Client and server database IDs must match.');
for (const field of ['API_KEY','PROJECT_ID','AUTH_DOMAIN','STORAGE_BUCKET','MESSAGING_SENDER_ID','APP_ID']) {
    const name = `NEXT_PUBLIC_FIREBASE_${field}`;
    if (!process.env[name]?.trim()) throw new Error(`Required release input missing: _${name}`);
}
if (process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID.startsWith('demo-')) {
    throw new Error('Emulator-only projects cannot be released.');
}

async function verifyCloudBuildApproval() {
    const buildId = process.env.CLOUD_BUILD_ID?.trim();
    if (!buildId) return;

    const projectId = process.env.CLOUD_BUILD_PROJECT?.trim();
    const location = process.env.CLOUD_BUILD_LOCATION?.trim() || 'global';
    if (!projectId) {
        throw new Error('Missing Cloud Build project context ($PROJECT_ID).');
    }

    const testOrigin = process.env.RELU_TEST_CLOUD_BUILD_ORIGIN?.trim();
    if (testOrigin && !/^http:\/\/127\.0\.0\.1:\d+$/.test(testOrigin)) {
        throw new Error('Invalid test Cloud Build origin.');
    }

    const metadataBase = testOrigin || 'http://metadata.google.internal';
    const apiBase = testOrigin || 'https://cloudbuild.googleapis.com';

    const tokenRes = await fetch(
        `${metadataBase}/computeMetadata/v1/instance/service-accounts/default/token`,
        { headers: { 'Metadata-Flavor': 'Google' }, signal: AbortSignal.timeout(10000) },
    );
    if (!tokenRes.ok) {
        throw new Error(`Unable to obtain Cloud Build service account token (HTTP ${tokenRes.status}).`);
    }
    const { access_token: accessToken } = await tokenRes.json();
    if (!accessToken) {
        throw new Error('Cloud Build metadata server returned an empty access token.');
    }

    const buildPath = location === 'global'
        ? `/v1/projects/${encodeURIComponent(projectId)}/builds/${encodeURIComponent(buildId)}`
        : `/v1/projects/${encodeURIComponent(projectId)}/locations/${encodeURIComponent(location)}/builds/${encodeURIComponent(buildId)}`;

    const buildRes = await fetch(`${apiBase}${buildPath}`, {
        headers: { Authorization: `Bearer ${accessToken}` },
        signal: AbortSignal.timeout(10000),
    });
    if (!buildRes.ok) {
        throw new Error(
            `Unable to verify Cloud Build approval status (HTTP ${buildRes.status}). ` +
            'Ensure the Cloud Build service account has cloudbuild.builds.get permission.',
        );
    }

    const build = await buildRes.json();
    if (!build.buildTriggerId) {
        throw new Error('Deployment requires an approved Cloud Build trigger; ad-hoc builds are blocked.');
    }
    if (build.approval?.config?.approvalRequired !== true) {
        throw new Error('Cloud Build trigger must require manual approval (approvalRequired=true).');
    }
    if (build.approval?.state !== 'APPROVED') {
        throw new Error(`Cloud Build approval is required before deployment (state: ${build.approval?.state || 'UNSPECIFIED'}).`);
    }
}

await verifyCloudBuildApproval();

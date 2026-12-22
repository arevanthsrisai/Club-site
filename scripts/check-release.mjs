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

const EXPECTED_PROJECT_ID = 'relu-480416';
const EXPECTED_TRIGGER_ID = '70a6a913-f360-4232-a5ba-ee2b476164bc';
const EXPECTED_TRIGGER_NAME = 'deploy-main';
const EXPECTED_REPO_FULL_NAME = 'reluavv/Club-site';
const EXPECTED_REPO_URL = 'https://github.com/reluavv/Club-site.git';
const EXPECTED_BRANCH = 'main';
const EXPECTED_SERVICE_ACCOUNT = 'projects/relu-480416/serviceAccounts/cloud-build-deployer@relu-480416.iam.gserviceaccount.com';

async function verifyCloudBuildTrigger() {
    const buildId = process.env.CLOUD_BUILD_ID?.trim();
    if (!buildId) return;

    const projectId = process.env.CLOUD_BUILD_PROJECT?.trim();
    const location = process.env.CLOUD_BUILD_LOCATION?.trim() || 'global';
    if (projectId !== EXPECTED_PROJECT_ID) {
        throw new Error(`Unauthorized Cloud Build project: ${projectId || 'missing'}.`);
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
            `Unable to verify Cloud Build trigger provenance (HTTP ${buildRes.status}). ` +
            'Ensure the deployment service account has cloudbuild.builds.get permission.',
        );
    }

    const build = await buildRes.json();
    if (build.projectId && build.projectId !== EXPECTED_PROJECT_ID) {
        throw new Error(`Unauthorized Cloud Build project in build record: ${build.projectId}.`);
    }
    if (build.buildTriggerId !== EXPECTED_TRIGGER_ID) {
        throw new Error('Deployment requires the designated production Cloud Build trigger; ad-hoc or unauthorized triggers are blocked.');
    }
    if (build.substitutions?.TRIGGER_NAME !== EXPECTED_TRIGGER_NAME) {
        throw new Error(`Unexpected Cloud Build trigger name: ${build.substitutions?.TRIGGER_NAME || 'missing'}.`);
    }
    if (build.sourceProvenance?.resolvedGitSource?.url !== EXPECTED_REPO_URL) {
        throw new Error('Deployment source must originate from the official reluavv/Club-site repository.');
    }
    if (build.substitutions?.REPO_FULL_NAME !== EXPECTED_REPO_FULL_NAME) {
        throw new Error(`Unauthorized repository: ${build.substitutions?.REPO_FULL_NAME || 'missing'}.`);
    }
    if (build.substitutions?.BRANCH_NAME !== EXPECTED_BRANCH || build.substitutions?._PR_NUMBER) {
        throw new Error('Production deployment is restricted to direct main-branch builds (pull requests and other branches are blocked).');
    }
    if (build.serviceAccount !== EXPECTED_SERVICE_ACCOUNT) {
        throw new Error('Deployment must execute under the designated least-privilege deployment service account.');
    }
}

await verifyCloudBuildTrigger();

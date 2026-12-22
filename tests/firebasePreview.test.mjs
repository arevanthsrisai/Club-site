import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, spawn } from 'node:child_process';
import http from 'node:http';
import { previewAllows } from '../src/lib/preview.ts';

test('live preview blocks edits and even GET-based jobs', async () => {
    for (const path of ['/api/admin/events', '/api/forms/submit', '/api/cron/birthdays', '/api/admin/maintenance', '/api/media/upload']) {
        for (const method of ['GET','POST','PATCH','DELETE']) assert.equal(previewAllows(path, method), false);
    }
    assert.ok(previewAllows('/api/session','POST'));
    assert.ok(previewAllows('/api/session','DELETE'));
    assert.ok(previewAllows('/api/birthday-send','GET'));
    assert.ok(!previewAllows('/api/birthday-send','POST'));
    assert.ok(!previewAllows('/auth/signup','GET'));
    assert.ok(previewAllows('/auth/login','GET'));
    const result = spawnSync(process.execPath, ['--input-type=module','-e',
        `import { assertWritable } from './src/lib/preview.ts'; import assert from 'node:assert/strict'; assert.throws(assertWritable,/Read-only/);`],
        {env:{...process.env,NEXT_PUBLIC_RELU_PREVIEW:'readonly'}});
    assert.equal(result.status,0);
});

test('release requires a pinned secret version, HTTPS origin, and matching databases', () => {
    const env = { ...process.env, NEXT_PUBLIC_FIREBASE_API_KEY:'fixture', NEXT_PUBLIC_FIREBASE_PROJECT_ID:'test-club',
        NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN:'test.example', NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET:'test-bucket',
        NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID:'123', NEXT_PUBLIC_FIREBASE_APP_ID:'test-app' };
    const check = (...args) => spawnSync(process.execPath, ['scripts/check-release.mjs',...args,'true'],{env}).status;
    const origin = 'https://club.example';
    assert.equal(spawnSync(process.execPath,['scripts/check-release.mjs',origin,'2','demo-db','demo-db','false'],{env}).status,1);
    assert.equal(check(origin,'2','demo-db','demo-db'),0);
    for (const version of ['', 'latest', '0']) assert.equal(check(origin,version,'demo-db','demo-db'),1);
    assert.equal(check(origin,'2','demo-db','other'),1);
    assert.equal(check(origin+'/','2','demo-db','demo-db'),1);
    env.NEXT_PUBLIC_FIREBASE_PROJECT_ID = 'demo-relu';
    assert.equal(check(origin,'2','demo-db','demo-db'),1);
    env.NEXT_PUBLIC_FIREBASE_PROJECT_ID = '';
    assert.equal(check(origin,'2','demo-db','demo-db'),1);
    const start = segment => spawnSync(process.execPath, ['--import','./scripts/check-runtime.mjs','-e',''],
        {env:{...process.env,K_SERVICE:'fixture',FIRESTORE_DATABASE_ID:'demo-db',APP_ORIGIN:origin,ADMIN_ENTRY_SEGMENT:segment}}).status;
    assert.equal(start(''),1);
    assert.equal(start('bad/segment'),1);
    assert.equal(start('a'.repeat(48)),0);
});

function runReleaseCheckAsync(args, env) {
    return new Promise((resolve, reject) => {
        const child = spawn(process.execPath, ['scripts/check-release.mjs', ...args], { env });
        let stderr = '';
        child.stderr.on('data', chunk => { stderr += chunk; });
        child.on('error', reject);
        child.on('close', status => resolve({ status, stderr }));
    });
}

test('Cloud Build release gate authorizes only the designated production trigger, repo, branch and service account', async () => {
    let buildResponse = { status: 200, body: {} };
    const server = http.createServer((req, res) => {
        if (req.url === '/computeMetadata/v1/instance/service-accounts/default/token') {
            assert.equal(req.headers['metadata-flavor'], 'Google');
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ access_token: 'test-token' }));
            return;
        }
        if (req.url === '/v1/projects/relu-480416/locations/us-central1/builds/build-123') {
            assert.equal(req.headers.authorization, 'Bearer test-token');
            res.writeHead(buildResponse.status, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify(buildResponse.body));
            return;
        }
        res.writeHead(404);
        res.end();
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    try {
        const env = {
            ...process.env,
            NEXT_PUBLIC_FIREBASE_API_KEY: 'fixture',
            NEXT_PUBLIC_FIREBASE_PROJECT_ID: 'relu-480416',
            NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN: 'relu-480416.firebaseapp.com',
            NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET: 'relu-480416.firebasestorage.app',
            NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID: '735268143198',
            NEXT_PUBLIC_FIREBASE_APP_ID: 'test-app',
            CLOUD_BUILD_ID: 'build-123',
            CLOUD_BUILD_PROJECT: 'relu-480416',
            CLOUD_BUILD_LOCATION: 'us-central1',
            CLOUD_BUILD_TRIGGER: 'deploy-main',
            RELU_TEST_CLOUD_BUILD_ORIGIN: `http://127.0.0.1:${port}`,
        };
        const args = ['https://relu-website-service-asia-735268143198.asia-south1.run.app', '1', '(default)', '(default)', 'true'];
        const validBuild = {
            id: 'build-123',
            projectId: 'relu-480416',
            buildTriggerId: '70a6a913-f360-4232-a5ba-ee2b476164bc',
            serviceAccount: 'projects/relu-480416/serviceAccounts/cloud-build-deployer@relu-480416.iam.gserviceaccount.com',
            sourceProvenance: { resolvedGitSource: { url: 'https://github.com/reluavv/Club-site.git' } },
            substitutions: { TRIGGER_NAME: 'deploy-main', REPO_FULL_NAME: 'reluavv/Club-site', BRANCH_NAME: 'main' },
        };

        // Ad-hoc gcloud builds submit (no buildTriggerId) must be blocked even with _RELEASE_APPROVED=true.
        buildResponse = { status: 200, body: { ...validBuild, buildTriggerId: '' } };
        assert.equal((await runReleaseCheckAsync(args, env)).status, 1);

        // Unauthorized trigger ID must be blocked.
        buildResponse = { status: 200, body: { ...validBuild, buildTriggerId: 'other-trigger' } };
        assert.equal((await runReleaseCheckAsync(args, env)).status, 1);

        // Fork repository must be blocked.
        buildResponse = { status: 200, body: { ...validBuild, sourceProvenance: { resolvedGitSource: { url: 'https://github.com/arevanthsrisai/Club-site.git' } } } };
        assert.equal((await runReleaseCheckAsync(args, env)).status, 1);

        // Non-main branch and pull requests must be blocked.
        buildResponse = { status: 200, body: { ...validBuild, substitutions: { ...validBuild.substitutions, BRANCH_NAME: 'staging' } } };
        assert.equal((await runReleaseCheckAsync(args, env)).status, 1);
        buildResponse = { status: 200, body: { ...validBuild, substitutions: { ...validBuild.substitutions, _PR_NUMBER: '12' } } };
        assert.equal((await runReleaseCheckAsync(args, env)).status, 1);

        // Wrong deployment service account must be blocked.
        buildResponse = { status: 200, body: { ...validBuild, serviceAccount: 'projects/relu-480416/serviceAccounts/735268143198-compute@developer.gserviceaccount.com' } };
        assert.equal((await runReleaseCheckAsync(args, env)).status, 1);

        // Cloud Build API permission failure must fail closed.
        buildResponse = { status: 403, body: { error: { message: 'Permission denied' } } };
        assert.equal((await runReleaseCheckAsync(args, env)).status, 1);

        // Designated automatic production trigger succeeds without manual approval.
        buildResponse = { status: 200, body: validBuild };
        assert.equal((await runReleaseCheckAsync(args, env)).status, 0);
    } finally {
        await new Promise(resolve => server.close(resolve));
    }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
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

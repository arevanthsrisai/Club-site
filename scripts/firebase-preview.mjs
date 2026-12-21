// A separate snapshot keeps Next's dev lock, caches, environment and browser
// origin independent of the emulator. Never copy an env file into the snapshot.
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { randomBytes, createPrivateKey } from 'node:crypto';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseEnv } from 'node:util';

const root = resolve(import.meta.dirname, '..');
const source = process.env.RELU_FIREBASE_ENV || process.argv[2];
if (!source) throw new Error('Pass the private Firebase config path: npm run dev:firebase -- <path>');
const config = parseEnv(readFileSync(resolve(source), 'utf8'));
if (config.FIREBASE_AUTH_EMULATOR_HOST || config.FIRESTORE_EMULATOR_HOST) throw new Error('Pass a non-emulator Firebase config.');
const env = {};
for (const [name, value] of Object.entries(process.env)) {
    if (/^(PATH|PATHEXT|SYSTEMROOT|COMSPEC|WINDIR|USERPROFILE|APPDATA|LOCALAPPDATA|HOME|TMP|TEMP|TMPDIR|LANG)$/i.test(name)) env[name] = value;
}
for (const name of ['NEXT_PUBLIC_FIREBASE_API_KEY', 'NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN',
    'NEXT_PUBLIC_FIREBASE_PROJECT_ID', 'NEXT_PUBLIC_FIREBASE_APP_ID', 'NEXT_PUBLIC_FIRESTORE_DATABASE_ID',
    'FIRESTORE_DATABASE_ID', 'FIREBASE_ADMIN_KEY']) {
    if (!config[name]) throw new Error(`Missing ${name}`);
    env[name] = config[name];
}
try {
    const key = JSON.parse(Buffer.from(env.FIREBASE_ADMIN_KEY, 'base64').toString('utf8'));
    createPrivateKey(key.private_key);
    if (!key.client_email || key.project_id !== env.NEXT_PUBLIC_FIREBASE_PROJECT_ID ||
        key.project_id.startsWith('demo-') || !/^[a-z0-9-]+$/.test(key.project_id) ||
        !/^[a-z0-9.-]+$/.test(env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN) ||
        !/^(?:[a-z0-9-]+|\(default\))$/.test(env.FIRESTORE_DATABASE_ID) ||
        env.FIRESTORE_DATABASE_ID !== env.NEXT_PUBLIC_FIRESTORE_DATABASE_ID) throw new Error();
} catch { throw new Error('Invalid Firebase credential, project or database mismatch.'); }
const segment = process.env.RELU_PREVIEW_SEGMENT || randomBytes(24).toString('hex');
if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{11,63}$/.test(segment) || segment === config.ADMIN_ENTRY_SEGMENT) {
    throw new Error('Use a valid separate private preview segment.');
}
Object.assign(env, {
    NEXT_PUBLIC_RELU_PREVIEW: 'readonly', NEXT_TELEMETRY_DISABLED: '1',
    ADMIN_ENTRY_SEGMENT: segment, APP_ORIGIN: 'http://localhost:3425',
    ADMIN_REQUIRE_MFA: config.ADMIN_REQUIRE_MFA === 'true' || process.env.ADMIN_REQUIRE_MFA === 'true' ? 'true' : 'false',
});
const dir = mkdtempSync(join(process.env.TMPDIR || tmpdir(), 'relu-preview-'));
try {
    for (const name of ['src', 'public', 'tsconfig.json', 'package.json', 'package-lock.json',
        'next.config.mjs', 'postcss.config.js', 'tailwind.config.ts']) {
        cpSync(join(root, name), join(dir, name), { recursive: true, filter: file => {
            if (/(^|[\\/])\.env|\.(?:pem|key)$/i.test(file)) return false;
            return true;
        }});
    }
    symlinkSync(join(root, 'node_modules'), join(dir, 'node_modules'), 'junction');
    const child = spawn(process.execPath, [join(root, 'node_modules/next/dist/bin/next'),
        'dev', '--webpack', '-H', '127.0.0.1', '-p', '3425'], { cwd: dir, env, stdio: ['ignore','pipe','pipe'] });
    // Next dev normally logs every private path. Only forward safe startup signals.
    child.stdout.on('data', chunk => {
        if (chunk.toString().includes('Ready in')) console.log('Read-only preview ready: http://localhost:3425/auth/login');
    });
    child.stderr.on('data', chunk => {
        if (chunk.toString().includes('EADDRINUSE')) console.error('Preview port 3425 is busy.');
    });
    for (const signal of ['SIGINT','SIGTERM']) process.once(signal, () => child.kill(signal));
    process.exitCode = await new Promise((done, reject) => {
        child.on('error', reject);
        child.on('exit', code => done(code ?? 1));
    });
} finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
}

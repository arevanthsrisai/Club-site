import test from 'node:test';
import assert from 'node:assert/strict';
import { workspacePath, canOpen, accountScope, mayVisit, isRecent } from '../src/lib/accessPolicy.ts';
import { isAllowedRequestOrigin } from '../src/lib/origin.ts';
import { checkRateLimit } from '../src/lib/rateLimit.ts';

test('workflow grants do not implicitly allow edits, exports or maintenance', () => {
    const staff = (...permissions) => ({scope:'admin',isCTO:false,permissions});
    assert.equal(canOpen(staff('forms.approve'),'/forms/registrations'),true);
    assert.equal(canOpen(staff('forms.approve'),'/forms/a/edit'),false);
    assert.equal(canOpen(staff('forms.create'),'/forms/registrations'),false);
    assert.equal(canOpen(staff('events.create'),'/events/new'),true);
    assert.equal(canOpen(staff('events.create'),'/events/a/registrations'),false);
    assert.equal(canOpen(staff('events.export'),'/events/a'),false);
    assert.equal(canOpen(staff('events.manage'),'/doomsday'),false);
});

test('only a single safe segment can become the workspace', () => {
    for (const v of ['', 'admin', 'ADMIN', 'auth/login', '../out', 'https://wrong.invalid', 'short', 'has space here', undefined]) assert.equal(workspacePath(v), null);
    assert.equal(workspacePath('fixture-only-01'), '/fixture-only-01');
});
test('inactive, expired and former admins have no management access', () => {
    const current = { role:'CTO', status:'active' };
    assert.equal(accountScope(current), 'admin');
    for (const status of [undefined, 'disabled','suspended','revoked','deleted']) assert.equal(accountScope({...current,status}), null);
    assert.equal(accountScope({...current, exCoreAt:new Date()}), 'former');
    assert.equal(accountScope({role:'Team',status:'active',createdAt:{toMillis:()=>1}}), null);
    assert.equal(accountScope({role:'Team',status:'active',approvedAt:{toMillis:()=>Date.now()}}), 'admin');
    assert.equal(mayVisit('former','/students'),false);
    assert.equal(mayVisit('former','/profile'),true);
    assert.equal(mayVisit('onboarding','/'),false);
    assert.equal(mayVisit('onboarding','/onboarding'),true);
    assert.equal(mayVisit(null,'/'),false);
    assert.equal(isRecent(0),false);
    assert.equal(isRecent(Math.floor(Date.now()/1000)),true);
});
test('custom limits apply to form submissions even without a built-in default', async () => {
    const limit = { max: 1, windowMs: 60_000 };
    assert.equal((await checkRateLimit('one','formSubmit',limit)).allowed,true);
    assert.equal((await checkRateLimit('one','formSubmit',limit)).allowed,false);
});

test('origin validation allows configured custom and Cloud Run origins while blocking cross-origin requests', () => {
    const prevOrigin = process.env.APP_ORIGIN;
    const prevAllowed = process.env.ALLOWED_ORIGINS;
    try {
        process.env.APP_ORIGIN = 'https://relu-website-service-asia-735268143198.asia-south1.run.app';
        process.env.ALLOWED_ORIGINS = 'https://reluclub.cloud.run,https://relu-website-service-asia-7izwcfkkqq-el.a.run.app';

        assert.equal(isAllowedRequestOrigin('https://reluclub.cloud.run', 'reluclub.cloud.run'), true);
        assert.equal(isAllowedRequestOrigin('https://relu-website-service-asia-735268143198.asia-south1.run.app', 'relu-website-service-asia-735268143198.asia-south1.run.app'), true);
        assert.equal(isAllowedRequestOrigin('https://reluclub.cloud.run', '0.0.0.0:8080', 'reluclub.cloud.run'), true);

        // Cross-origin or untrusted origins must be rejected.
        assert.equal(isAllowedRequestOrigin('https://evil.example', 'evil.example'), false);
        assert.equal(isAllowedRequestOrigin('https://reluclub.cloud.run', 'relu-website-service-asia-735268143198.asia-south1.run.app'), false);
        assert.equal(isAllowedRequestOrigin(null, 'reluclub.cloud.run'), false);

        // Local loopback dev origin works when configured.
        process.env.APP_ORIGIN = 'http://127.0.0.1:3422';
        process.env.ALLOWED_ORIGINS = '';
        assert.equal(isAllowedRequestOrigin('http://127.0.0.1:3422', '127.0.0.1:3422'), true);
        assert.equal(isAllowedRequestOrigin('http://evil.example', 'evil.example'), false);
    } finally {
        if (prevOrigin === undefined) delete process.env.APP_ORIGIN;
        else process.env.APP_ORIGIN = prevOrigin;
        if (prevAllowed === undefined) delete process.env.ALLOWED_ORIGINS;
        else process.env.ALLOWED_ORIGINS = prevAllowed;
    }
});

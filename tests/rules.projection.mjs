import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { resolve } from './alias-resolver.mjs';
registerHooks({ resolve });
const { projectTeamCard } = await import('../src/services/teamProjection.ts');

const profile = {
  uid: 'private-id', role: 'Mentor', status: 'active', createdAt: { toMillis: () => Date.now() - 1000 },
  displayName: 'Example', email: 'private@example.org', dob: '2000-01-01', rollNo: 'private-roll',
  socials: { github: 'https://example.org/', linkedin: 'javascript:bad()', unexpected: 'private-link' },
  photoURL: '//untrusted.example.org', internal: 'private-value',
};

test('directory cards use an explicit field list, nested allowlist and safe identity by default', () => {
  const card = projectTeamCard(profile, 7);
  assert.deepEqual(card, {
    uid: 'member-7', email: '', status: 'active', role: 'Mentor', createdAt: null,
    displayName: 'Example', photoURL: null, socials: { github: 'https://example.org/' },
  });
  const forTransfer = projectTeamCard(profile, 7, 'trusted-doc-id');
  assert.equal(forTransfer.uid, 'trusted-doc-id');
  assert.equal(forTransfer.email, '');
  assert.equal(projectTeamCard({ ...profile, displayName: '' }, 0).displayName, 'Team member');
});

test('directory cards omit pending, former, suspended, incomplete and expired accounts', () => {
  for (const data of [
    { role: 'pending' }, { role: 'ExCoreMember' }, { exCoreAt: {} }, { status: 'onboarding' },
    { status: 'suspended', role: 'CTO' }, { createdAt: undefined }, { approvedAt: { toMillis: () => 1 } },
  ]) assert.equal(projectTeamCard({ ...profile, ...data }, 1), null);
  assert.equal(projectTeamCard({ ...profile, role: 'CTO', createdAt: undefined }, 1).role, 'CTO');
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createStore } from '../src/store.js';

function tempDir() {
  return mkdtempSync(join(tmpdir(), 'stream-alert-admin-'));
}

test('a fresh store starts with empty admin state', () => {
  const store = createStore(tempDir());
  assert.deepEqual(store.state.rolePanels, {});
  assert.deepEqual(store.state.verifyPanels, {});
  assert.deepEqual(store.state.inviteCache, {});
  assert.deepEqual(store.state.invitedBy, {});
});

test('role and verify panels persist across reloads and can be removed', () => {
  const dir = tempDir();
  const store = createStore(dir);
  store.setRolePanel('c1', { messageId: 'm1', title: 'Pick roles', roles: [{ roleId: 'r1', label: 'Twitch' }] });
  store.setVerifyPanel('c2', { messageId: 'm2', verifiedRoleId: 'r2', unverifiedRoleId: null });

  const reloaded = createStore(dir);
  assert.equal(reloaded.state.rolePanels.c1.roles[0].roleId, 'r1');
  assert.equal(reloaded.state.verifyPanels.c2.verifiedRoleId, 'r2');
  assert.equal(reloaded.removeRolePanel('c1'), true);
  assert.equal(reloaded.removeVerifyPanel('c2'), true);
  assert.equal(reloaded.removeRolePanel('c1'), false);
  assert.equal(reloaded.state.rolePanels.c1, undefined);
});

test('the invite cache and invite attribution persist and can be removed', () => {
  const dir = tempDir();
  const store = createStore(dir);
  store.setInviteCache('g1', { abc: { uses: 2, inviterId: 'u9' } });
  store.setInvitedBy('g1', 'u1', { inviterId: 'u9', code: 'abc' });

  const reloaded = createStore(dir);
  assert.deepEqual(reloaded.state.inviteCache.g1.abc, { uses: 2, inviterId: 'u9' });
  assert.equal(reloaded.state.invitedBy.g1.u1.inviterId, 'u9');
  assert.equal(reloaded.removeInvitedBy('g1', 'u1'), true);
  assert.equal(reloaded.removeInvitedBy('g1', 'u1'), false);
});

test('a state file without the admin fields loads with empty defaults', () => {
  const dir = tempDir();
  writeFileSync(join(dir, 'state.json'), JSON.stringify({ initialized: true, watchers: [], guilds: {}, live: {} }));
  const store = createStore(dir);
  assert.deepEqual(store.state.rolePanels, {});
  assert.deepEqual(store.state.verifyPanels, {});
  assert.deepEqual(store.state.invitedBy, {});
  assert.deepEqual(store.state.inviteCache, {});
});

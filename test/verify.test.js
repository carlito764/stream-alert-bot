import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createStore } from '../src/store.js';
import { VERIFY_BUTTON_ID, buildVerifyPanelPayload, handleVerifyButton, postVerifyPanel } from '../src/verify.js';

function makeStore() {
  return createStore(mkdtempSync(join(tmpdir(), 'stream-alert-verify-')));
}

function makeChannel() {
  const sent = [];
  return {
    id: 'c1',
    sent,
    messages: { async fetch() { throw new Error('Unknown Message'); } },
    async send(payload) {
      sent.push(payload);
      return { id: `m${sent.length}` };
    },
  };
}

function makeButton({ customId = VERIFY_BUTTON_ID, channelId = 'c1', hasUnverified = true, addThrows = null } = {}) {
  const added = [];
  const removed = [];
  const replies = [];
  const roles = new Set(hasUnverified ? ['unv'] : []);
  const member = {
    id: 'u1',
    roles: {
      cache: { has: (id) => roles.has(id) },
      add: async (id) => {
        if (addThrows) throw new Error(addThrows);
        roles.add(id);
        added.push(id);
      },
      remove: async (id) => {
        roles.delete(id);
        removed.push(id);
      },
    },
  };
  const logChannel = { id: 'log1', send: async () => {} };
  const interaction = {
    customId,
    channelId,
    member,
    user: { id: 'u1', tag: 'zaza#0001' },
    guild: { id: 'g1', channels: { async fetch(id) { return id === 'log1' ? logChannel : null; } } },
    replies,
    async reply(payload) {
      replies.push(payload);
    },
  };
  return { interaction, added, removed, replies, roles };
}

const silent = { warn() {}, error() {}, info() {} };

test('the verify panel carries the button and names the role', () => {
  const payload = buildVerifyPanelPayload({ roleName: 'Verified' });
  assert.equal(payload.embeds[0].color, 0x00ff66);
  assert.match(payload.embeds[0].title, /ZERO TRACE/i);
  assert.match(payload.embeds[0].description, /Verified/);
  const buttons = payload.components[0].components;
  assert.equal(buttons.length, 1);
  assert.equal(buttons[0].data.custom_id, VERIFY_BUTTON_ID);
});

test('postVerifyPanel stores the panel with its roles', async () => {
  const store = makeStore();
  const channel = makeChannel();
  const message = await postVerifyPanel({ channel, store, roleId: 'r1', unverifiedRoleId: 'unv', log: silent });
  assert.equal(message.id, 'm1');
  assert.deepEqual(store.state.verifyPanels.c1, { messageId: 'm1', verifiedRoleId: 'r1', unverifiedRoleId: 'unv' });
});

test('clicking verify grants the role, drops the unverified role and logs it', async () => {
  const store = makeStore();
  store.setVerifyPanel('c1', { messageId: 'm1', verifiedRoleId: 'r1', unverifiedRoleId: 'unv' });
  store.setGuild('g1', { logChannelId: 'log1' });
  const { interaction, added, removed, replies } = makeButton();

  assert.equal(await handleVerifyButton(interaction, { store, log: silent }), true);
  assert.deepEqual(added, ['r1']);
  assert.deepEqual(removed, ['unv']);
  assert.match(replies.at(-1).content, /verified/i);
});

test('verify says so when the member already has the role', async () => {
  const store = makeStore();
  store.setVerifyPanel('c1', { messageId: 'm1', verifiedRoleId: 'r1', unverifiedRoleId: null });
  const { interaction, added, replies } = makeButton({ hasUnverified: false });
  interaction.member.roles.cache.has = () => true;

  await handleVerifyButton(interaction, { store, log: silent });
  assert.deepEqual(added, []);
  assert.match(replies.at(-1).content, /already verified/i);
});

test('verify refuses when the panel is gone and when the role cannot be granted', async () => {
  const store = makeStore();
  const orphan = makeButton();
  assert.equal(await handleVerifyButton(orphan.interaction, { store, log: silent }), true);
  assert.match(orphan.replies.at(-1).content, /no longer/i);
  assert.deepEqual(orphan.added, []);

  store.setVerifyPanel('c1', { messageId: 'm1', verifiedRoleId: 'r1', unverifiedRoleId: null });
  const broken = makeButton({ addThrows: 'Missing Permissions' });
  assert.equal(await handleVerifyButton(broken.interaction, { store, log: silent }), true);
  assert.match(broken.replies.at(-1).content, /Missing Permissions/);
});

test('other buttons are left alone', async () => {
  const { interaction, replies } = makeButton({ customId: 'livestreams:live-now' });
  assert.equal(await handleVerifyButton(interaction, { store: makeStore(), log: silent }), false);
  assert.equal(replies.length, 0);
});

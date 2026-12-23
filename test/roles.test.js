import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createStore } from '../src/store.js';
import {
  MAX_PANEL_ROLES,
  buildRolePanelPayload,
  handleRoleButton,
  parseRoleButtonId,
  postRolePanel,
  roleButtonId,
} from '../src/roles.js';

function makeStore() {
  return createStore(mkdtempSync(join(tmpdir(), 'stream-alert-roles-')));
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

function makeButton({ customId = roleButtonId('r1'), has = false, addThrows = null, managed = false } = {}) {
  const added = [];
  const removed = [];
  const replies = [];
  const held = new Set(has ? [customId.includes('r1') ? 'r1' : 'x'] : []);
  const member = {
    id: 'u1',
    roles: {
      cache: { has: (id) => held.has(id) },
      add: async (id) => {
        if (addThrows) throw new Error(addThrows);
        held.add(id);
        added.push(id);
      },
      remove: async (id) => {
        held.delete(id);
        removed.push(id);
      },
    },
  };
  const interaction = {
    customId,
    channelId: 'c1',
    member,
    user: { id: 'u1', tag: 'zaza#0001' },
    guild: { id: 'g1', roles: { cache: { get: (id) => (id === 'r1' ? { id, name: 'Twitch', managed } : null) } } },
    replies,
    async reply(payload) {
      replies.push(payload);
    },
  };
  return { interaction, added, removed, replies };
}

const silent = { warn() {}, error() {}, info() {} };

function seedPanel(store, roles = [{ roleId: 'r1', label: 'Twitch' }]) {
  store.setRolePanel('c1', { messageId: 'm1', title: 'Pick roles', roles });
}

test('button ids round-trip through parseRoleButtonId', () => {
  assert.equal(roleButtonId('123'), 'zerotrace:role:123');
  assert.equal(parseRoleButtonId('zerotrace:role:123'), '123');
  assert.equal(parseRoleButtonId('zerotrace:role:'), null);
  assert.equal(parseRoleButtonId('livestreams:live-now'), null);
  assert.equal(parseRoleButtonId(undefined), null);
});

test('the role panel lists every role on buttons', () => {
  const payload = buildRolePanelPayload({ title: 'Pick roles', roles: [{ roleId: 'r1', label: 'Twitch' }, { roleId: 'r2', label: 'Kick' }] });
  assert.equal(payload.embeds[0].color, 0x00ff66);
  assert.equal(payload.embeds[0].title, 'Pick roles');
  const buttons = payload.components.flatMap((row) => row.components);
  assert.deepEqual(buttons.map((b) => b.data.custom_id), ['zerotrace:role:r1', 'zerotrace:role:r2']);
  assert.deepEqual(buttons.map((b) => b.data.label), ['Twitch', 'Kick']);
});

test('the role panel refuses an empty list, too many roles, and managed roles', () => {
  assert.throws(() => buildRolePanelPayload({ title: 'x', roles: [] }), /at least one/i);
  const many = Array.from({ length: MAX_PANEL_ROLES + 1 }, (_, i) => ({ roleId: `r${i}`, label: `R${i}` }));
  assert.throws(() => buildRolePanelPayload({ title: 'x', roles: many }), new RegExp(String(MAX_PANEL_ROLES)));
  assert.throws(() => buildRolePanelPayload({ title: 'x', roles: [{ roleId: 'r1', label: 'Bot', managed: true }] }), /managed/i);
});

test('postRolePanel stores the panel', async () => {
  const store = makeStore();
  const channel = makeChannel();
  const message = await postRolePanel({ channel, store, title: 'Pick roles', roles: [{ roleId: 'r1', label: 'Twitch' }], log: silent });
  assert.equal(message.id, 'm1');
  assert.equal(store.state.rolePanels.c1.messageId, 'm1');
  assert.equal(store.state.rolePanels.c1.roles[0].label, 'Twitch');
});

test('clicking a role button adds the role, clicking again removes it', async () => {
  const store = makeStore();
  seedPanel(store);

  const first = makeButton();
  assert.equal(await handleRoleButton(first.interaction, { store, log: silent }), true);
  assert.deepEqual(first.added, ['r1']);
  assert.match(first.replies.at(-1).content, /added/i);
  assert.match(first.replies.at(-1).content, /Twitch/);

  const second = makeButton({ has: true });
  await handleRoleButton(second.interaction, { store, log: silent });
  assert.deepEqual(second.removed, ['r1']);
  assert.match(second.replies.at(-1).content, /removed/i);
});

test('role buttons refuse roles that are not on the panel', async () => {
  const store = makeStore();
  seedPanel(store);
  const { interaction, added, replies } = makeButton({ customId: roleButtonId('r9') });

  assert.equal(await handleRoleButton(interaction, { store, log: silent }), true);
  assert.deepEqual(added, []);
  assert.match(replies.at(-1).content, /no longer/i);
});

test('role buttons report when the role cannot be granted', async () => {
  const store = makeStore();
  seedPanel(store);
  const { interaction, replies } = makeButton({ addThrows: 'Missing Permissions' });

  await handleRoleButton(interaction, { store, log: silent });
  assert.match(replies.at(-1).content, /Missing Permissions/);
});

test('other buttons are left alone', async () => {
  const { interaction, replies } = makeButton({ customId: 'zerotrace:verify' });
  assert.equal(await handleRoleButton(interaction, { store: makeStore(), log: silent }), false);
  assert.equal(replies.length, 0);
});

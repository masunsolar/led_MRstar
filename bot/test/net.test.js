import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';
import { createBridgeServer, parseAppMessage } from '../src/bridge.js';
import { Twitch, EventSub, SCOPES } from '../src/twitch.js';
import { createBridge, handleCommand } from '../../app/js/twitch-bridge.js';

const TOKEN = 'token-de-teste-1234567890';
const ORIGIN = 'http://127.0.0.1:8787';
const until = async (ok) => { for (let i = 0; i < 200 && !ok(); i++) await new Promise((r) => setTimeout(r, 5)); assert.ok(ok()); };

test('mensagens WebSocket do app são validadas', () => {
  assert.ok(parseAppMessage('{"type":"status","ble":true}'));
  assert.ok(parseAppMessage('{"type":"result","id":1,"ok":false}'));
  for (const bad of ['x', 'null', '{"type":"eval"}', '{"type":"status","ble":"sim"}', '{"type":"result","id":"1","ok":true}']) {
    assert.equal(parseAppMessage(bad), null, bad);
  }
});

test('o app recusa pedidos fora da lista, pausado ou sem fita', async () => {
  const calls = [];
  const control = { modes: () => [{ id: 'th-hearth' }], paused: () => false, bleReady: () => true, color: async (v) => { calls.push(v); return true; } };
  for (const bad of [{ action: 'eval', value: 'x' }, { action: 'constructor' }, { action: 'color', value: { hue: 999, sat: 1 } }, { action: 'brightness', value: '50' }, { action: 'scene', value: 'sunrise' }]) {
    assert.equal((await handleCommand(bad, control)).error, 'pedido inválido');
  }
  const cmd = { action: 'color', value: { hue: 10, sat: 1 } };
  assert.equal((await handleCommand(cmd, { ...control, bleReady: () => false })).error, 'fita desconectada');
  assert.match((await handleCommand(cmd, { ...control, paused: () => true })).error, /pausado/);
  assert.equal(calls.length, 0);
  assert.deepEqual(await handleCommand(cmd, control), { ok: true });
});

test('ponte de ponta a ponta: servidor do bot + cliente do app', async (t) => {
  let paused = null;
  const server = createBridgeServer({ port: 0, token: TOKEN, allowedOrigins: [ORIGIN], onPause: (p) => { paused = p; }, log: () => {} });
  const port = await server.ready;
  class AppSocket extends WebSocket { constructor(url) { super(url, { origin: ORIGIN }); } }
  let info = {};
  let ble = true;
  const got = [];
  const app = createBridge({
    control: { modes: () => [{ id: 'a', name: 'Vela', cat: 'fire', catName: 'Fogo' }], paused: () => false, bleReady: () => ble, brightness: async (v) => { got.push(v); return true; } },
    onChange: (i) => { info = i; },
    WebSocketImpl: AppSocket,
  });
  t.after(async () => { app.stop(); await server.close(); });

  assert.equal((await server.send({ action: 'brightness', value: 1 })).ok, false, 'sem app');
  app.connect({ port, token: TOKEN });
  await until(() => server.connected && server.ble);
  assert.deepEqual(await server.send({ action: 'brightness', value: 40, label: 'brilho 40' }), { ok: true, error: undefined });
  assert.deepEqual(got, [40]);
  await until(() => server.modes.length === 1);
  server.setStatus({ twitch: true });
  await until(() => info.twitch && info.result === 'feito');
  app.setPaused(true);
  await until(() => paused === true);
  ble = false;
  app.status();
  await until(() => !server.ble);
  assert.equal((await server.send({ action: 'brightness', value: 40 })).error, 'fita desconectada');

  const closed = (ws) => new Promise((r) => { ws.on('close', r); ws.on('error', () => {}); });
  const intruder = new WebSocket(`ws://127.0.0.1:${port}`, { origin: ORIGIN });
  intruder.on('open', () => intruder.send('{"type":"hello","token":"errado-errado-errado"}'));
  assert.equal(await closed(intruder), 4001);
  assert.equal(await closed(new WebSocket(`ws://127.0.0.1:${port}`, { origin: 'https://mal.example' })), 1006);
  const big = new WebSocket(`ws://127.0.0.1:${port}`, { origin: ORIGIN });
  big.on('open', () => big.send('x'.repeat(20000)));
  assert.equal(await closed(big), 1009);
  assert.ok(server.connected, 'o app legítimo continua');
});

test('recupera a conexão com a Twitch e segue o session_reconnect', async () => {
  const sockets = [];
  class Fake { constructor(url) { this.url = url; sockets.push(this); } close() { if (!this.closed) { this.closed = true; this.onclose?.(); } } }
  const emit = (ws, type, payload) => ws.onmessage({ data: JSON.stringify({ metadata: { message_type: type }, payload }) });
  const welcome = { session: { id: 's', keepalive_timeout_seconds: 30 } };
  const subs = [], states = [], events = [];
  const es = new EventSub({ types: ['channel.chat.message'], subscribe: async (t) => subs.push(t), onEvent: (t, e) => events.push(e), onState: (s) => states.push(s), WebSocketImpl: Fake, baseDelay: 5, log: () => {} });
  es.start();
  emit(sockets[0], 'session_welcome', welcome);
  await until(() => states.at(-1) === true);
  sockets[0].close();
  await until(() => sockets.length === 2);
  emit(sockets[1], 'session_welcome', welcome);
  await until(() => subs.length === 2 && states.at(-1) === true);
  emit(sockets[1], 'session_reconnect', { session: { reconnect_url: 'wss://novo' } });
  assert.equal(sockets[2].url, 'wss://novo');
  emit(sockets[2], 'session_welcome', welcome);
  assert.ok(sockets[1].closed);
  assert.equal(subs.length, 2, 'não assina de novo');
  emit(sockets[2], 'notification', { subscription: { type: 'channel.chat.message' }, event: { ok: 1 } });
  assert.equal(events.length, 1);
  emit(sockets[2], 'session_reconnect', { session: { reconnect_url: 'wss://outro' } });
  emit(sockets[3], 'session_welcome', welcome);
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(sockets.length, 4, 'a 2ª transferência não derruba a conexão nova');
  assert.equal(es.ws, sockets[3]);
  es.stop();
});

test('token expirado é renovado e gravado', async () => {
  const tokenFile = join(await mkdtemp(join(tmpdir(), 'bot-')), 't.json');
  await writeFile(tokenFile, '{"access_token":"velho","refresh_token":"r1"}');
  const reply = (status, body) => ({ ok: status < 300, status, json: async () => body });
  const twitch = new Twitch({
    clientId: 'id',
    tokenFile,
    fetchImpl: async (url, opt) => {
      if (url.endsWith('/token')) return reply(200, { access_token: 'novo', refresh_token: 'r2' });
      if (opt.headers.Authorization.endsWith('velho')) return reply(401, { message: 'invalid access token' });
      return url.endsWith('/validate') ? reply(200, { scopes: SCOPES, user_id: '7', login: 'canal' }) : reply(200, { data: [] });
    },
  });
  await twitch.validate();
  assert.equal(twitch.userId, '7');
  assert.equal(JSON.parse(await readFile(tokenFile)).refresh_token, 'r2');
  assert.equal(await twitch.isFollower('9'), false);
});

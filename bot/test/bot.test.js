import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { hexToColor, parseCommand, Limiter, Vote } from '../src/logic.js';
import { Bot } from '../src/bot.js';

const config = JSON.parse(readFileSync(new URL('../config.json', import.meta.url)));
const tick = () => new Promise((r) => setTimeout(r, 10));
let seq = 0;

function setup(over = {}, deps = {}) {
  const sent = [], said = [], settled = [];
  const bridge = { connected: true, ble: true, send: async (r) => { sent.push(r); return { ok: true }; } };
  const clock = { t: 1_000_000 };
  const bot = new Bot({
    config: { ...structuredClone(config), globalCooldownSeconds: 0, ...over },
    bridge,
    say: (m) => said.push(m),
    isFollower: async (id) => id !== 'estranho',
    settle: async (e, ok) => { settled.push([e.id, ok]); return true; },
    broadcasterId: 'dono',
    log: () => {},
    now: () => clock.t,
    ...deps,
  });
  return { bot, bridge, sent, said, settled, clock };
}
const chat = (user, text, badges = []) => ({ message_id: `m${++seq}`, chatter_user_id: user, chatter_user_login: user, message: { text }, badges });
const redeem = (reward, user = 'ana', input = '', id = `r${++seq}`) => ({ id, user_id: user, user_login: user, user_input: input, reward: { id: reward } });

test('cores hexadecimais', () => {
  assert.deepEqual(hexToColor('#FF0000'), { hue: 0, sat: 1 });
  assert.equal(Math.round(hexToColor('#8a2be2').hue), 271);
  for (const bad of ['#000000', '#fff', 'FF0000', '#GG0000', '#FF00000', '']) assert.equal(hexToColor(bad), null, bad);
});

test('comandos válidos e inválidos', () => {
  const p = (t) => parseCommand(t, config);
  assert.equal(p('!led Vermelho').action, 'color');
  assert.equal(p('!LED #8A2BE2').action, 'color');
  assert.equal(p('!led aleatório').action, 'color');
  assert.equal(p('!led off').value, false);
  assert.equal(p('!led RED').label, 'vermelho');
  assert.equal(p('!led sky blue').label, 'celeste');
  assert.equal(p('!led random').action, 'color');
  assert.equal(p('!led rainbow').value, 'rainbow');
  assert.equal(p('!brightness 50').value, 50);
  assert.equal(p('!vote purple').vote, 'roxo');
  for (const name of Object.values(config.aliases)) assert.ok(Object.hasOwn(config.colors, name), name);
  for (const white of ['!led 255,255,255', '!led 255, 255, 255', '!led 255 255 255', '!led rgb(255, 255, 255)', '!led FFFFFF', '!led #ffffff']) {
    assert.deepEqual(p(white).value, { hue: 0, sat: 0 }, white);
  }
  assert.equal(p('!led 138,43,226').label, '#8a2be2');
  assert.equal(p('!led arco\u0301iris').value, 'rainbow');
  assert.equal(p('!brilho 50').value, 50);
  for (const bad of ['!led', '!led marrom', '!led #12', '!led azul agora', '!led constructor', '!led 256,0,0', '!led 255,255', '!led 0,0,0', '!led 1,2,3,4', '!led -1,0,0', '!led FFFFF', '!led on agora', '!brilho', '!brilho -10', '!brilho 5', '!brilho 101', '!brilho 1e2', '!brilho 50%']) {
    assert.ok(p(bad).error, bad);
  }
  for (const other of ['oi', '!outro', 'x'.repeat(600), undefined]) assert.equal(p(other), null);
});

test('só seguidores; API fora nega; dono passa', async () => {
  const a = setup();
  await a.bot.onChat(chat('estranho', '!led azul'));
  await tick();
  assert.equal(a.sent.length, 0);
  assert.match(a.said[0], /seguidores/);
  await a.bot.onChat(chat('estranho', '!led azul'));
  assert.equal(a.said.length, 1, 'não repete o aviso');

  let calls = 0;
  const b = setup({}, { isFollower: async () => { calls++; throw new Error('503'); } });
  await b.bot.onChat(chat('ana', '!led azul'));
  await b.bot.onChat(chat('dono', '!led azul'));
  await tick();
  assert.equal(b.sent.length, 1);
  assert.equal(calls, 1);

  const c = setup({ userCooldownSeconds: 0 }, { isFollower: async () => { calls++; return true; } });
  calls = 0;
  await c.bot.onChat(chat('ana', '!led azul'));
  await c.bot.onChat(chat('ana', '!led verde'));
  assert.equal(calls, 1, 'cache de seguidor');
});

test('cooldown individual e limite por minuto', () => {
  let t = 0;
  const l = new Limiter({ userCooldownSeconds: 30, maxPerMinute: 3 }, () => t);
  assert.equal(l.take('a'), null);
  assert.match(l.take('a'), /30 s/);
  assert.equal(l.take('b'), null);
  assert.equal(l.take('c'), null);
  assert.match(l.take('d'), /muitos/);
  t = 61_000;
  assert.equal(l.take('a'), null);
});

test('cooldown global espaça as mudanças e a fila é limitada', async () => {
  const times = [];
  const s = setup({ globalCooldownSeconds: 0.08, maxQueue: 2 }, { now: Date.now });
  s.bridge.send = async () => { times.push(Date.now()); return { ok: true }; };
  for (const [u, c] of [['a', 'azul'], ['b', 'verde'], ['c', 'roxo'], ['d', 'rosa'], ['e', 'ciano']]) await s.bot.onChat(chat(u, `!led ${c}`));
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(times.length, 3, '1 executando + 2 na fila');
  assert.ok(times[1] - times[0] >= 70);
  assert.ok(s.said.some((m) => /fila cheia/.test(m)));
});

test('contagem de votos e empate', () => {
  const v = new Vote(['azul', 'roxo'], { allowChange: true, tie: 'first' });
  assert.equal(v.winner(), null);
  v.cast('1', 'roxo');
  v.cast('1', 'azul');
  v.cast('2', 'roxo');
  assert.equal(v.cast('3', 'verde'), false);
  assert.deepEqual(v.counts(), { azul: 1, roxo: 1 });
  assert.equal(v.winner(), 'azul');
  v.tie = 'random';
  v.random = () => 0.9;
  assert.equal(v.winner(), 'roxo');
  const fixed = new Vote(['azul', 'roxo'], { allowChange: false });
  fixed.cast('1', 'azul');
  assert.equal(fixed.cast('1', 'roxo'), false);
});

test('votação: só moderador inicia, vencedora vai para a fita', async () => {
  const s = setup();
  await s.bot.onChat(chat('ana', '!votacao iniciar'));
  assert.equal(s.bot.vote, null);
  await s.bot.onChat(chat('mod', '!votacao iniciar azul roxo', [{ set_id: 'moderator' }]));
  await s.bot.onChat(chat('ana', '!votar roxo'));
  await s.bot.onChat(chat('estranho', '!votar azul'));
  await s.bot.onChat(chat('mod', '!votacao encerrar', [{ set_id: 'moderator' }]));
  await tick();
  assert.equal(s.sent[0].label, 'roxo');
  assert.ok(s.said.some((m) => /Venceu roxo \(1/.test(m)));
  await s.bot.onChat(chat('dono', '!votacao iniciar'));
  await s.bot.onChat(chat('dono', '!votacao cancelar'));
  assert.equal(s.bot.vote, null);
});

const rewards = { verm: { action: 'color', value: 'vermelho' }, livre: { action: 'input-color' }, arco: { action: 'rainbow' } };

test('recompensas: aplica, conclui, reembolsa o que não dá', async () => {
  const s = setup({ rewards });
  await s.bot.onRedemption(redeem('verm', 'ana', 'azul', 'A'));
  await s.bot.onRedemption(redeem('livre', 'ana', '#00ff00', 'B'));
  await s.bot.onRedemption(redeem('arco', 'ana', '', 'C'));
  await s.bot.onRedemption(redeem('livre', 'ana', 'banana', 'D'));
  await s.bot.onRedemption(redeem('verm', 'estranho', '', 'E'));
  await s.bot.onRedemption(redeem('outra', 'ana', '', 'F'));
  await tick();
  assert.deepEqual(s.sent.map((r) => r.label), ['vermelho', '#00ff00', 'arco-íris']);
  assert.deepEqual(Object.fromEntries(s.settled), { A: true, B: true, C: true, D: false, E: false });
});

test('evento repetido executa uma vez só', async () => {
  const s = setup({ rewards, userCooldownSeconds: 0 });
  const r = redeem('verm');
  const m = chat('ana', '!led azul');
  await s.bot.onRedemption(r);
  await s.bot.onRedemption(r);
  await s.bot.onChat(m);
  await s.bot.onChat(m);
  await s.bot.onChat({ ...chat('ana', '!led verde'), channel_points_custom_reward_id: 'livre' });
  await tick();
  assert.equal(s.sent.length, 2);
});

for (const [name, patch, why] of [['app desconectado', { connected: false }, /app/], ['Bluetooth desconectado', { ble: false }, /fita está desconectada/]]) {
  test(name, async () => {
    const s = setup({ rewards });
    Object.assign(s.bridge, patch);
    await s.bot.onChat(chat('ana', '!led azul'));
    await s.bot.onRedemption(redeem('verm', 'bia', '', 'Z'));
    await tick();
    assert.equal(s.sent.length, 0);
    assert.match(s.said[0], why);
    assert.deepEqual(s.settled, [['Z', false]]);
  });
}

test('pausa: só admin, descarta a fila e reembolsa', async () => {
  const s = setup({ rewards, globalCooldownSeconds: 0.05 }, { now: Date.now });
  await s.bot.onChat(chat('ana', '!led azul'));
  await s.bot.onRedemption(redeem('verm', 'bia', '', 'P'));
  await s.bot.onChat(chat('ana', '!led pausar'));
  assert.equal(s.bot.paused, false);
  await s.bot.onChat(chat('dono', '!led pausar'));
  await s.bot.onChat(chat('cris', '!led verde'));
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(s.sent.length, 1);
  assert.deepEqual(s.settled, [['P', false]]);
});

test('modos: lista, escolhe por nome ou categoria e confirma no chat', async () => {
  const s = setup({ userCooldownSeconds: 0 });
  s.bridge.modes = [
    { id: 'campfire', name: '🏕️ Lareira', cat: 'rpg', catName: '🎲 RPG' },
    { id: 'th-hearth', name: '🪵 Lareira', cat: 'fire', catName: '🔥 Fogo' },
  ];
  await s.bot.onChat(chat('a', '!modos'));
  await s.bot.onChat(chat('b', '!modos fogo'));
  await s.bot.onChat(chat('c', '!modo lareira'));
  await s.bot.onChat(chat('d', '!modo fogo lareira'));
  await s.bot.onChat(chat('e', '!modo microfone'));
  await s.bot.onChat(chat('f', '!comandos'));
  await tick();
  assert.deepEqual(s.sent.map((r) => r.value), ['campfire', 'th-hearth']);
  const all = s.said.join('\n');
  for (const part of [/categorias: rpg, fogo/, /modos de fogo: lareira/, /não achei/, /Controle a fita/, /@c ✨ modo/]) assert.match(all, part);
});

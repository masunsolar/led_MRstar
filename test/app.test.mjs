// Rodar: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { inventory } from './inventory.mjs';

const APP = fileURLToPath(new URL('../app', import.meta.url));
const base = JSON.parse(readFileSync(new URL('./inventario-base.json', import.meta.url)));
const now = await inventory(APP);
globalThis.document ??= { visibilityState: 'visible' };
const { LedConnection } = await import('../app/js/ble.js');
const { THEMES } = await import('../app/js/themes.js');
const { LightTimer } = await import('../app/js/timer.js');
const L = await import('../app/js/lights.js');
const P = await import('../app/js/protocol.js');

for (const [kind, items] of Object.entries(base)) {
  test(`nada sumiu nem mudou de nome: ${kind} (${items.length})`, () => {
    assert.deepEqual(items.filter((x) => !now[kind].includes(x)), []);
  });
}

test('temas novos: 6, marcados e com cor e brilho sempre válidos', () => {
  const novos = THEMES.filter((t) => t.novo);
  assert.equal(novos.length, 6);
  assert.equal(now.cenas.length, base.cenas.length + 6);
  for (const th of novos) {
    const ctx = { mem: {}, opt: { speed: 1, intensity: 1, events: 1 } };
    for (let t = 0; t < 700; t += 0.04) {
      const f = th.run(t, ctx);
      assert.ok(Number.isFinite(f.hue) && f.sat >= 0 && f.sat <= 1 && f.bri >= 0 && f.bri <= 100, `${th.id} em ${t}: ${JSON.stringify(f)}`);
    }
  }
});

test('brancos: valores iniciais e calibragem do celular', () => {
  assert.equal(P.toHex(P.color(L.presetLight('aconchego').hue, L.presetLight('aconchego').sat, 'RGB')).startsWith('BC 04'), true);
  assert.deepEqual(L.fromRgb(255, 147, 41), { hue: 30, sat: 0.84 });
  assert.deepEqual(L.fromRgb(255, 214, 170), { hue: 31, sat: 0.33 });
  assert.equal(L.presetLight('leitura', { leitura: { hue: 40, sat: 0.2 } }).hue, 40);
  assert.equal(L.presetLight('relaxar', { relaxar: { hue: 40, sat: 0.2 } }).hue, L.PRESETS[2].hue);
});

test('agenda do Dormir: só escurece, só comandos conhecidos e termina desligando', () => {
  const agenda = L.sleepSteps({ from: 0, until: 1_800_000, now: 0, light: { hue: 28, sat: 1, brightness: 8 }, order: 'GRB' });
  assert.equal(agenda.length, 61);
  assert.deepEqual(agenda.at(-1), { at: 1_800_000, frames: ['bc01010055'] });
  const known = new Set([P.OP.POWER, P.OP.COLOR, P.OP.BRIGHTNESS]);
  for (const s of agenda) for (const f of s.frames) assert.ok(known.has(parseInt(f.slice(2, 4), 16)));
  assert.equal(L.sleepSteps({ from: 0, until: 9, now: 0, light: null, order: 'GRB' }).length, 1);
});

test('erros viram instrução, sem texto técnico', () => {
  const t = (name, message = '', known = false) => L.explain({ name, message }, { known }).title;
  assert.equal(t('BluetoothOff'), 'O Bluetooth está desligado');
  assert.equal(t('NotFoundError', 'Bluetooth adapter not available.'), 'O Bluetooth está desligado');
  assert.equal(t('Error', 'Permission denied.'), 'Falta uma permissão');
  assert.equal(t('NotFoundError', 'User cancelled the requestDevice() chooser.'), 'Nenhuma luz escolhida');
  assert.equal(L.explain({ name: 'TimeoutError', message: '' }, { known: true }).busy, true);
});

/* ---------------- conexão, com uma fita de mentira ---------------- */
function fakeStrip({ fail = 0 } = {}) {
  const sent = [];
  let onDrop;
  let left = fail;
  const device = {
    name: 'GATT--DEMO',
    addEventListener: (_, fn) => { onDrop = fn; },
    removeEventListener() {},
    gatt: {
      connected: false,
      async connect() {
        if (left-- > 0) throw Object.assign(new Error('GATT error'), { name: 'NetworkError' });
        this.connected = true;
        const char = { writeValueWithoutResponse: async (b) => { sent.push(P.toHex(b)); } };
        return { getPrimaryService: async () => ({ getCharacteristic: async () => char }) };
      },
      disconnect() { if (this.connected) { this.connected = false; onDrop(); } },
    },
  };
  Object.defineProperty(navigator, 'bluetooth', { configurable: true, value: { getAvailability: async () => true, requestDevice: async () => device } });
  return { sent, device, drop() { device.gatt.connected = false; onDrop(); } };
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

test('conectar não acende: a fila antiga some, menos o "desligar"', async () => {
  const s = fakeStrip();
  const c = new LedConnection();
  c.send(P.power(true)); c.send(P.color(10, 1, 'GRB')); c.send(P.brightness(50));
  await c.pick();
  await wait(300);
  assert.deepEqual(s.sent, []);
  const c2 = new LedConnection();
  c2.send(P.color(10, 1, 'GRB')); c2.send(P.power(false));
  await c2.pick();
  await wait(300);
  assert.deepEqual(s.sent, ['BC 01 01 00 55']);
});

test('sair da tela entrega o último toque, solta a fita e volta depois', async () => {
  const s = fakeStrip();
  const c = new LedConnection();
  await c.pick();
  c.send(P.brightness(30));
  await c.release();
  assert.equal(s.sent.length, 1);
  assert.equal(c.state, 'pausado');
  assert.equal(s.device.gatt.connected, false);
  await wait(1200);
  assert.equal(c.state, 'pausado', 'soltar de propósito não pode disparar a reconexão');
  await c.resume();
  assert.equal(c.state, 'conectado');
});

test('voltou à tela antes de soltar: continua conectado', async () => {
  fakeStrip();
  const c = new LedConnection();
  await c.pick();
  await c.release(() => false);
  assert.equal(c.state, 'conectado');
});

test('queda no meio do uso reconecta sozinha e entrega o que ficou na fila', async () => {
  const s = fakeStrip();
  const c = new LedConnection();
  await c.pick();
  s.drop();
  c.send(P.brightness(77));
  await wait(1400);
  assert.equal(c.state, 'conectado');
  assert.equal(s.sent.length, 1);
});

test('fita ocupada: tenta de novo e depois explica; ordem do timer é entregue', async () => {
  let s = fakeStrip({ fail: 99 });
  const c = new LedConnection();
  await assert.rejects(c.pick());
  assert.equal(c.state, 'desconectado');
  assert.equal(L.explain(c.error.e, c.error).busy, true);
  s = fakeStrip();
  c.useDevice(s.device);
  c.send(P.power(true));
  await c.retry({ keep: true });
  await wait(200);
  assert.deepEqual(s.sent, ['BC 01 01 01 55']);
});

test('Bluetooth desligado: nem abre a lista', async () => {
  fakeStrip();
  navigator.bluetooth.getAvailability = async () => false;
  const c = new LedConnection();
  await assert.rejects(c.pick());
  assert.equal(L.explain(c.error.e, c.error).title, 'O Bluetooth está desligado');
});

test('timer atrasado mais de 30 min não apaga a luz de outra pessoa', () => {
  const run = (minutesLate) => {
    const calls = [];
    const cfg = { sleepUntil: Date.now() - minutesLate * 60_000 };
    const t = new LightTimer(cfg, (on) => calls.push(on), () => {});
    clearInterval(t.handle);
    t.check();
    assert.equal(cfg.sleepUntil, null);
    return calls;
  };
  assert.deepEqual(run(1), [false]);
  assert.deepEqual(run(31), []);
});

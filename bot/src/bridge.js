// bridge.js: servidor WebSocket só em 127.0.0.1. O app é o cliente; só um por vez.
import { WebSocketServer } from 'ws';
import { timingSafeEqual } from 'node:crypto';

const sameToken = (a, b) => typeof a === 'string'
  && Buffer.byteLength(a) === Buffer.byteLength(b) && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/** Mensagem do app -> objeto conhecido, ou null. */
export function parseAppMessage(raw) {
  let m;
  try { m = JSON.parse(raw); } catch { return null; }
  if (!m || typeof m !== 'object') return null;
  if (m.type === 'hello' && typeof m.token === 'string') return m;
  const text = (v) => typeof v === 'string' && v.length <= 60;
  if (m.type === 'modes' && Array.isArray(m.modes) && m.modes.length <= 200
    && m.modes.every((x) => x && text(x.id) && text(x.name) && text(x.cat) && text(x.catName))) return m;
  if (m.type === 'status' && typeof m.ble === 'boolean') return m;
  if (m.type === 'pause' && typeof m.paused === 'boolean') return m;
  if (m.type === 'result' && Number.isInteger(m.id) && typeof m.ok === 'boolean') return m;
  return null;
}

export function createBridgeServer({ port, token, allowedOrigins, timeoutMs = 5000, onPause = () => {}, log = console.log }) {
  if (!token || token.length < 16) throw new Error('BRIDGE_TOKEN precisa ter 16 ou mais caracteres (veja .env.example)');
  let client = null;
  let nextId = 1;
  const pending = new Map();
  let status = { twitch: false, paused: false, error: '' };

  const server = new WebSocketServer({
    host: '127.0.0.1',
    port,
    maxPayload: 16384, // a lista de modos tem uns 6 KB
    verifyClient: ({ origin }) => allowedOrigins.includes(origin) && server.clients.size < 5,
  });

  const bridge = {
    ble: false,
    modes: [],
    get connected() { return client?.readyState === 1; },
    ready: new Promise((resolve, reject) => { server.once('listening', () => resolve(server.address().port)); server.once('error', reject); }),
    setStatus(next) {
      status = { ...status, ...next };
      if (bridge.connected) client.send(JSON.stringify({ type: 'status', ...status }));
    },
    send(req) {
      if (!bridge.connected) return Promise.resolve({ ok: false, error: 'o app da fita não está conectado ao bot' });
      const id = nextId++;
      return new Promise((resolve) => {
        const finish = (res) => { clearTimeout(timer); pending.delete(id); resolve(res); };
        const timer = setTimeout(finish, timeoutMs, { ok: false, error: 'o app não respondeu' });
        pending.set(id, finish);
        client.send(JSON.stringify({ type: 'cmd', id, action: req.action, value: req.value, label: req.label }));
      });
    },
    close() {
      for (const ws of server.clients) ws.terminate();
      return new Promise((r) => server.close(r));
    },
  };

  const drop = () => {
    client = null;
    bridge.ble = false;
    bridge.modes = [];
    for (const finish of [...pending.values()]) finish({ ok: false, error: 'o app desconectou' });
  };

  server.on('connection', (ws) => {
    const authTimer = setTimeout(() => ws.close(4001, 'sem token'), 5000);
    ws.on('error', (e) => log(`Ponte: ${e.message}`));
    ws.on('message', (raw) => {
      const m = parseAppMessage(String(raw));
      if (ws !== client) {
        if (m?.type !== 'hello' || !sameToken(m.token, token)) return ws.close(4001, 'token inválido');
        clearTimeout(authTimer);
        client?.close(4002, 'outra janela assumiu');
        drop();
        client = ws;
        ws.send(JSON.stringify({ type: 'welcome' }));
        bridge.setStatus({});
        log('App conectado à ponte');
        return;
      }
      if (m?.type === 'status') bridge.ble = m.ble;
      else if (m?.type === 'modes') bridge.modes = m.modes;
      else if (m?.type === 'pause') onPause(m.paused);
      else if (m?.type === 'result') pending.get(m.id)?.({ ok: m.ok, error: typeof m.error === 'string' ? m.error.slice(0, 100) : undefined });
    });
    ws.on('close', () => {
      clearTimeout(authTimer);
      if (ws === client) { drop(); log('App desconectou da ponte'); }
    });
  });

  return bridge;
}

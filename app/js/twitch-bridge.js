/**
 * twitch-bridge.js: liga o app ao bot da Twitch (pasta bot/) por WebSocket local.
 *
 * O app é o CLIENTE: o navegador não consegue abrir um servidor. O bot só pede;
 * quem fala com a fita continua sendo só o app (uma única conexão Bluetooth).
 * Este arquivo não toca na tela ao ser importado, para poder ser testado no Node.
 */

/**
 * Valida um pedido do bot e executa pelo `control` do app. Lista fechada de ações.
 * @returns {Promise<{ok:boolean, error?:string}>}
 */
export async function handleCommand(msg, control) {
  const { action, value } = msg;
  const fail = (error) => ({ ok: false, error });
  const valid = {
    color: () => Number.isFinite(value?.hue) && value.hue >= 0 && value.hue <= 360
      && Number.isFinite(value?.sat) && value.sat >= 0 && value.sat <= 1,
    brightness: () => Number.isInteger(value) && value >= 1 && value <= 100,
    power: () => typeof value === 'boolean',
    scene: () => control.modes().some((m) => m.id === value),
  };
  if (!Object.hasOwn(valid, action) || !valid[action]()) return fail('pedido inválido');
  if (control.paused()) return fail('controle da comunidade pausado');
  // Recusa antes de enfileirar: senão o comando sairia sozinho na reconexão.
  if (!control.bleReady()) return fail('fita desconectada');
  try {
    return (await control[action](value)) ? { ok: true } : fail('a fita não confirmou o envio');
  } catch (e) {
    return fail(e.message);
  }
}

/** Espera o ble.js avisar que um quadro que passa em `match` foi escrito na fita. */
export function waitSent(conn, match, timeoutMs = 2000) {
  return new Promise((resolve) => {
    const done = (ok) => {
      clearTimeout(timer);
      conn.removeEventListener('sent', onSent);
      resolve(ok);
    };
    const onSent = (e) => { if (match(e.detail)) done(true); };
    const timer = setTimeout(() => done(false), timeoutMs);
    conn.addEventListener('sent', onSent);
  });
}

/**
 * Mantém a ligação com o bot e avisa a tela.
 * @param {{control:object, onChange:(info:object)=>void, WebSocketImpl?:Function}} opts
 */
export function createBridge({ control, onChange, WebSocketImpl = globalThis.WebSocket }) {
  const info = { bot: false, twitch: false, paused: false, last: '', result: '', error: '' };
  let ws = null;
  let cfg = null; // { port, token }
  let retry = null;
  let wait = 1000;

  const emit = () => onChange({ ...info });
  const send = (m) => { if (ws?.readyState === 1) ws.send(JSON.stringify(m)); };
  const status = () => send({ type: 'status', ble: control.bleReady() });

  function open() {
    clearTimeout(retry);
    const sock = new WebSocketImpl(`ws://127.0.0.1:${cfg.port}`);
    ws = sock;
    sock.onopen = () => send({ type: 'hello', token: cfg.token });
    sock.onmessage = async (ev) => {
      let msg;
      try { msg = JSON.parse(ev.data); } catch { return; }
      if (msg?.type === 'welcome') {
        wait = 1000;
        info.bot = true;
        info.error = '';
        send({ type: 'modes', modes: control.modes() });
        status();
      } else if (msg?.type === 'status') {
        info.twitch = !!msg.twitch;
        info.paused = !!msg.paused;
        info.error = String(msg.error || '');
      } else if (msg?.type === 'cmd' && info.bot) {
        info.last = String(msg.label || msg.action).slice(0, 80);
        const res = await handleCommand(msg, control);
        info.result = res.ok ? 'feito' : res.error;
        send({ type: 'result', id: msg.id, ...res });
      } else return;
      emit();
    };
    sock.onclose = (ev) => {
      if (ws !== sock) return;
      info.bot = info.twitch = false;
      if (ev.code === 4001) info.error = 'token recusado pelo bot';
      else if (ev.code === 4002) info.error = 'outra janela do app assumiu o bot';
      emit();
      // 4001/4002: insistir não adianta (ou faria duas janelas se derrubarem sem fim)
      if (cfg && ev.code !== 4001 && ev.code !== 4002) {
        retry = setTimeout(open, wait);
        wait = Math.min(wait * 2, 15000);
      }
    };
    sock.onerror = () => {}; // o onclose vem em seguida
  }

  return {
    connect(next) { this.stop(); cfg = next; wait = 1000; open(); },
    stop() {
      cfg = null;
      clearTimeout(retry);
      const old = ws;
      ws = null;
      old?.close();
      Object.assign(info, { bot: false, twitch: false, error: '' });
      emit();
    },
    setPaused(paused) { send({ type: 'pause', paused }); },
    status,
  };
}

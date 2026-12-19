// twitch.js: APIs oficiais da Twitch (OAuth Device Code Flow, Helix e EventSub WebSocket).
import { readFile, writeFile, rename } from 'node:fs/promises';

const AUTH = 'https://id.twitch.tv/oauth2';
const HELIX = 'https://api.twitch.tv/helix';

export const SCOPES = [
  'user:read:chat', // ler o chat pelo EventSub
  'user:write:chat', // responder
  'moderator:read:followers', // saber quem segue
  'channel:manage:redemptions', // ouvir, concluir e reembolsar resgates
];

async function json(res) {
  const body = await res.json().catch(() => ({}));
  if (res.ok) return body;
  throw Object.assign(new Error(`Twitch ${res.status}: ${body.message ?? res.statusText}`), { status: res.status, reason: body.message });
}

export class Twitch {
  constructor({ clientId, tokenFile, fetchImpl = fetch }) {
    if (!clientId) throw new Error('Falta TWITCH_CLIENT_ID no .env');
    Object.assign(this, { clientId, tokenFile, fetch: fetchImpl, token: null, refreshing: null });
  }

  form(path, params) {
    return this.fetch(`${AUTH}/${path}`, { method: 'POST', body: new URLSearchParams(params), signal: AbortSignal.timeout(10000) }).then(json);
  }

  async save(t) {
    this.token = { access_token: t.access_token, refresh_token: t.refresh_token };
    // o refresh token só vale uma vez: grava por troca de arquivo, para não ficar pela metade
    await writeFile(`${this.tokenFile}.tmp`, JSON.stringify(this.token), { mode: 0o600 });
    await rename(`${this.tokenFile}.tmp`, this.tokenFile);
  }

  async login(show, sleep = (ms) => new Promise((r) => setTimeout(r, ms))) {
    const scopes = SCOPES.join(' ');
    const d = await this.form('device', { client_id: this.clientId, scopes });
    show(d.verification_uri, d.user_code);
    const end = Date.now() + d.expires_in * 1000;
    while (Date.now() < end) {
      await sleep((d.interval || 5) * 1000);
      try {
        return await this.save(await this.form('token', {
          client_id: this.clientId, scopes, device_code: d.device_code, grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
        }));
      } catch (e) {
        if (e.reason !== 'authorization_pending') throw e;
      }
    }
    throw new Error('O código expirou. Rode o login de novo.');
  }

  refresh() {
    this.refreshing ??= this.form('token', { client_id: this.clientId, grant_type: 'refresh_token', refresh_token: this.token.refresh_token })
      .then((t) => this.save(t))
      .finally(() => { this.refreshing = null; });
    return this.refreshing;
  }

  /** Lê o token salvo e confirma com a Twitch (exigido ao iniciar e de hora em hora). */
  async validate() {
    this.token ??= await readFile(this.tokenFile, 'utf8').then(JSON.parse).catch(() => { throw new Error('Sem login. Rode: npm run login'); });
    const check = () => this.fetch(`${AUTH}/validate`, { headers: { Authorization: `OAuth ${this.token.access_token}` }, signal: AbortSignal.timeout(10000) }).then(json);
    let v;
    try {
      v = await check();
    } catch (e) {
      if (e.status !== 401) throw e;
      await this.refresh();
      v = await check();
    }
    const missing = SCOPES.filter((s) => !v.scopes.includes(s));
    if (missing.length) throw new Error(`Faltam permissões (${missing.join(', ')}). Rode: npm run login`);
    this.userId = v.user_id; // a conta que fez login é o canal
    this.login_name = v.login;
    return v;
  }

  async api(path, { method = 'GET', query, body } = {}, retry = true) {
    const url = `${HELIX}/${path}${query ? `?${new URLSearchParams(query)}` : ''}`;
    const res = await this.fetch(url, {
      method,
      headers: { Authorization: `Bearer ${this.token.access_token}`, 'Client-Id': this.clientId, ...(body && { 'Content-Type': 'application/json' }) },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(10000),
    });
    if (res.status === 401 && retry) {
      await this.refresh();
      return this.api(path, { method, query, body }, false);
    }
    return res.status === 204 ? {} : json(res);
  }

  async isFollower(userId) {
    const r = await this.api('channels/followers', { query: { broadcaster_id: this.userId, user_id: userId } });
    return r.data.length > 0;
  }

  say(message) {
    return this.api('chat/messages', { method: 'POST', body: { broadcaster_id: this.userId, sender_id: this.userId, message: message.slice(0, 500) } });
  }

  /** Conclui ou reembolsa. A Twitch só permite em recompensas criadas por ESTE app. */
  async settle(event, ok) {
    try {
      await this.api('channel_points/custom_rewards/redemptions', {
        method: 'PATCH',
        query: { id: event.id, broadcaster_id: this.userId, reward_id: event.reward.id },
        body: { status: ok ? 'FULFILLED' : 'CANCELED' },
      });
      return true;
    } catch (e) {
      console.log(`Resgate ${event.id} não pôde ser ${ok ? 'concluído' : 'reembolsado'}: ${e.message}`);
      return false;
    }
  }

  subscribe(type, sessionId) {
    const condition = { broadcaster_user_id: this.userId, ...(type === 'channel.chat.message' && { user_id: this.userId }) };
    return this.api('eventsub/subscriptions', { method: 'POST', body: { type, version: '1', condition, transport: { method: 'websocket', session_id: sessionId } } });
  }
}

/**
 * EventSub por WebSocket: assina ao receber o welcome, vigia o keepalive,
 * segue o session_reconnect e tenta de novo com espera crescente.
 */
export class EventSub {
  constructor({ types, subscribe, onEvent, onState = () => {}, log = console.log, WebSocketImpl = WebSocket, url = 'wss://eventsub.wss.twitch.tv/ws', baseDelay = 1000 }) {
    Object.assign(this, { types, subscribe, onEvent, onState, log, WebSocketImpl, url, baseDelay, delay: baseDelay, ws: null, stopped: false });
  }

  start() { this.stopped = false; this.open(this.url, false); }

  stop() {
    this.stopped = true;
    clearTimeout(this.retry);
    clearTimeout(this.watchdog);
    this.ws?.close();
  }

  /** resumed: sessão transferida pelo session_reconnect, as assinaturas continuam valendo. */
  open(url, resumed) {
    const ws = new this.WebSocketImpl(url);
    const previous = this.ws;
    if (!resumed) this.ws = ws;
    let keepalive = 10;
    const fail = () => {
      if (this.stopped || (ws !== this.ws && !resumed)) return;
      this.ws = null;
      clearTimeout(this.watchdog);
      this.onState(false);
      clearTimeout(this.retry);
      this.retry = setTimeout(() => this.open(this.url, false), this.delay);
      this.delay = Math.min(this.delay * 2, this.baseDelay * 30);
      previous?.close();
      ws.close();
    };
    const watch = () => {
      clearTimeout(this.watchdog);
      this.watchdog = setTimeout(fail, (keepalive + 5) * 1000);
    };
    ws.onclose = fail;
    ws.onerror = () => {}; // o onclose vem em seguida
    ws.onmessage = async (ev) => {
      let m;
      try { m = JSON.parse(ev.data); } catch { return; }
      const type = m.metadata?.message_type;
      if (type === 'session_welcome') {
        keepalive = m.payload.session.keepalive_timeout_seconds || keepalive;
        const transferred = resumed;
        resumed = false; // daqui em diante é a conexão atual, como qualquer outra
        if (transferred) { this.ws = ws; previous?.close(); }
        watch();
        if (!transferred) {
          let ok = 0;
          for (const t of this.types) {
            try { await this.subscribe(t, m.payload.session.id); ok++; }
            catch (e) { this.log(`Assinatura ${t} recusada: ${e.message}`); }
          }
          if (!ok || this.ws !== ws) return ws.close();
        }
        this.delay = this.baseDelay;
        this.onState(true);
        return;
      }
      if (ws !== this.ws) return;
      watch();
      if (type === 'notification') {
        Promise.resolve(this.onEvent(m.payload.subscription.type, m.payload.event)).catch((e) => this.log(`Erro no evento: ${e.message}`));
      } else if (type === 'session_reconnect') this.open(m.payload.session.reconnect_url, true);
      else if (type === 'revocation') this.log(`Assinatura revogada: ${m.payload.subscription.type} (${m.payload.subscription.status}). Rode: npm run login`);
    };
  }
}

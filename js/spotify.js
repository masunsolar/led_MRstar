/**
 * spotify.js: lê a música que está tocando no seu Spotify e extrai as cores
 * da capa do álbum. Opcional: o resto do app funciona sem isso.
 *
 * O QUE A API DO SPOTIFY PERMITE (verificado em dez/2026)
 * - "Get Currently Playing Track" continua disponível, mas a API NÃO dá
 *   mais batidas/ritmo das músicas (audio-analysis foi cortado em 2024).
 *   Por isso a sincronia com a batida vem do "Áudio do PC", e o Spotify
 *   entra com as CORES da capa.
 * - Apps em "Development Mode" exigem que o dono tenha Spotify Premium e
 *   aceitam até 5 usuários. Para uso pessoal é o suficiente.
 * - O endereço de retorno (redirect URI) não pode ser "localhost": precisa
 *   ser http://127.0.0.1:PORTA. Por isso o atalho abre o app em 127.0.0.1.
 *
 * LOGIN SEM SERVIDOR: OAuth "Authorization Code com PKCE"
 * É o fluxo recomendado pelo Spotify para apps só no navegador. Não existe
 * "senha do app" (client secret) guardada no código. No lugar dela, o app
 * cria um segredo aleatório por login (code_verifier) e manda só o hash dele
 * (code_challenge). Quem interceptar o código de retorno não consegue
 * trocá-lo por um token sem o segredo original.
 */

const AUTH_URL = 'https://accounts.spotify.com/authorize';
const TOKEN_URL = 'https://accounts.spotify.com/api/token';
const API = 'https://api.spotify.com/v1';
const SCOPES = 'user-read-currently-playing user-read-playback-state';
const POLL_MS = 5000;
const LS = 'spotify';

const b64url = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)))
  .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

export class SpotifyLink extends EventTarget {
  constructor() {
    super();
    this.cfg = JSON.parse(localStorage.getItem(LS) || '{}'); // { clientId, access, refresh, expires }
    this.track = null;
    this.palette = null;
    this.lastImage = null;
    this.poll = null;
  }

  save() { localStorage.setItem(LS, JSON.stringify(this.cfg)); }

  get redirectUri() { return location.origin + location.pathname; }

  get loggedIn() { return !!this.cfg.refresh; }

  setClientId(id) {
    this.cfg.clientId = id.trim();
    this.save();
  }

  /** Passo 1: manda o usuário para a tela de login do Spotify. */
  async login() {
    // Estas checagens existem porque o erro "INVALID_CLIENT" aparece na
    // PÁGINA DO SPOTIFY, fora do nosso app: lá não temos como explicar nada.
    // Então barramos aqui, antes de sair, os erros mais comuns.
    if (!this.cfg.clientId) throw new Error('Informe o Client ID nas configurações');
    if (!/^[0-9a-f]{32}$/i.test(this.cfg.clientId)) {
      throw new Error('Client ID inválido: são 32 letras/números, copiados de "Client ID" no painel do Spotify (não use o "Client secret")');
    }
    if (location.hostname === 'localhost') {
      throw new Error('Abra o app pelo atalho (http://127.0.0.1:8787/): o Spotify não aceita "localhost"');
    }
    if (location.protocol === 'http:' && location.hostname !== '127.0.0.1') {
      throw new Error(`Endereço ${location.origin} não é aceito pelo Spotify. Abra pelo atalho (http://127.0.0.1:8787/)`);
    }
    const verifier = b64url(crypto.getRandomValues(new Uint8Array(48)));
    const challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
    sessionStorage.setItem('spotify-verifier', verifier);
    const q = new URLSearchParams({
      response_type: 'code',
      client_id: this.cfg.clientId,
      scope: SCOPES,
      code_challenge_method: 'S256',
      code_challenge: challenge,
      redirect_uri: this.redirectUri,
    });
    location.href = `${AUTH_URL}?${q}`;
  }

  /** Passo 2: ao voltar do Spotify com ?code=..., troca o código por tokens. */
  async handleRedirect() {
    const q = new URLSearchParams(location.search);
    const code = q.get('code');
    const err = q.get('error');
    if (!code && !err) return;
    history.replaceState(null, '', location.pathname); // limpa a URL
    if (err) throw new Error(err === 'access_denied' ? 'Você cancelou o login no Spotify' : `Spotify recusou: ${err}`);
    await this.tokenRequest({
      grant_type: 'authorization_code',
      code,
      redirect_uri: this.redirectUri,
      code_verifier: sessionStorage.getItem('spotify-verifier') || '',
    });
  }

  async tokenRequest(params) {
    const res = await fetch(TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: this.cfg.clientId, ...params }),
    });
    const j = await res.json();
    if (!res.ok) {
      const why = j.error_description || j.error;
      if (j.error === 'invalid_client') throw new Error(`Spotify: Client ID não reconhecido (${why}). Confira o ID no painel`);
      if (/redirect/i.test(why || '')) throw new Error(`Spotify: o Redirect URI do painel precisa ser exatamente ${this.redirectUri}`);
      throw new Error(`Spotify: ${why}`);
    }
    this.cfg.access = j.access_token;
    if (j.refresh_token) this.cfg.refresh = j.refresh_token; // o Spotify pode girar o refresh token
    this.cfg.expires = Date.now() + (j.expires_in - 60) * 1000;
    this.save();
  }

  /** O access token dura 1 h; o refresh token renova sem novo login. */
  async token() {
    if (!this.cfg.access || Date.now() > this.cfg.expires) {
      await this.tokenRequest({ grant_type: 'refresh_token', refresh_token: this.cfg.refresh });
    }
    return this.cfg.access;
  }

  logout() {
    this.stop();
    this.cfg = { clientId: this.cfg.clientId };
    this.save();
    this.emit();
  }

  start() {
    if (this.poll || !this.loggedIn) return;
    this.tick();
    this.poll = setInterval(() => this.tick(), POLL_MS);
  }

  stop() {
    clearInterval(this.poll);
    this.poll = null;
  }

  async tick() {
    try {
      const res = await fetch(`${API}/me/player/currently-playing`, {
        headers: { Authorization: `Bearer ${await this.token()}` },
      });
      if (res.status === 204) { this.track = null; this.emit(); return; } // nada tocando
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const j = await res.json();
      const item = j.item;
      if (!item?.album) { this.track = null; this.emit(); return; } // podcast etc.
      this.track = { name: item.name, artist: item.artists.map((a) => a.name).join(', '), playing: j.is_playing };
      const imgs = item.album.images;
      const url = imgs[imgs.length - 1]?.url; // a menor imagem basta para achar cores
      if (url && url !== this.lastImage) {
        this.lastImage = url;
        this.palette = await paletteFromImage(url);
      }
      this.emit();
    } catch (e) {
      this.dispatchEvent(new CustomEvent('error', { detail: e.message }));
    }
  }

  emit() { this.dispatchEvent(new Event('change')); }
}

/**
 * Extrai até 4 cores marcantes de uma imagem.
 * Desenha a capa em 32x32, converte cada pixel para HSV, ignora pixels
 * quase cinza/escuros (não dão uma luz bonita), e agrupa os matizes em
 * 12 "fatias" de 30°. As fatias com mais peso (saturação x brilho) ganham.
 */
export async function paletteFromImage(url) {
  const img = new Image();
  img.crossOrigin = 'anonymous'; // sem isso, o canvas fica "contaminado" e não deixa ler os pixels
  img.src = url;
  await img.decode();
  const c = document.createElement('canvas');
  c.width = 32; c.height = 32;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, 32, 32);
  const px = ctx.getImageData(0, 0, 32, 32).data;
  const bins = Array.from({ length: 12 }, () => ({ w: 0, x: 0, y: 0, s: 0 }));
  for (let i = 0; i < px.length; i += 4) {
    const r = px[i] / 255; const g = px[i + 1] / 255; const b = px[i + 2] / 255;
    const max = Math.max(r, g, b); const min = Math.min(r, g, b); const d = max - min;
    const s = max ? d / max : 0;
    if (s < 0.25 || max < 0.2) continue;
    let h = d === 0 ? 0 : max === r ? 60 * (((g - b) / d) % 6) : max === g ? 60 * ((b - r) / d + 2) : 60 * ((r - g) / d + 4);
    if (h < 0) h += 360;
    const w = s * max;
    const bin = bins[Math.floor(h / 30) % 12];
    // média de ângulos pelo vetor (cos, sin): evita o erro 359° + 1° = 180°
    bin.w += w; bin.s += s * w;
    bin.x += Math.cos((h * Math.PI) / 180) * w;
    bin.y += Math.sin((h * Math.PI) / 180) * w;
  }
  const pal = bins.filter((b) => b.w > 0.5).sort((a, b) => b.w - a.w).slice(0, 4)
    .map((b) => ({ hue: (Math.atan2(b.y, b.x) * 180 / Math.PI + 360) % 360, sat: Math.min(1, b.s / b.w + 0.15) }));
  return pal.length ? pal : [{ hue: 40, sat: 0.3 }]; // capa preto e branco: luz quente suave
}

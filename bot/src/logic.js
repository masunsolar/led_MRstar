// logic.js: regras sem rede (cores, comandos, limites, votação).

export const norm = (s) => String(s ?? '').trim().toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');

/** "#RRGGBB" -> {hue 0-360, sat 0-1}. A fita só recebe matiz e saturação; preto não tem cor. */
export function hexToColor(hex) {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (!m) return null;
  const [r, g, b] = m.slice(1).map((x) => parseInt(x, 16) / 255);
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  if (!max) return null;
  const h = !d ? 0 : max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { hue: (h * 60 + 360) % 360, sat: d / max };
}

/** "255,255,255", "rgb(255 255 255)", "#FFFFFF" ou "FFFFFF" -> "#rrggbb" (ou null). */
function toHexCode(text) {
  const rgb = /^(?:rgb)?\s*\(?\s*(\d{1,3})[\s,;]+(\d{1,3})[\s,;]+(\d{1,3})\s*\)?$/.exec(text);
  if (rgb) {
    const parts = rgb.slice(1).map(Number);
    return parts.every((n) => n <= 255) ? `#${parts.map((n) => n.toString(16).padStart(2, '0')).join('')}` : null;
  }
  return /^#?[0-9a-f]{6}$/.test(text) ? `#${text.replace('#', '')}` : null;
}

/** "🕯️ Vela (20 min)" -> "vela": como a pessoa digita no chat. */
export const plain = (s) => norm(String(s).replace(/\(.*?\)/g, '')).replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim();

/** "vela" ou "fogo vela" (categoria + nome) -> o modo, ou undefined. */
export function findMode(query, modes) {
  const q = plain(query);
  return modes.find((m) => plain(m.name) === q)
    ?? modes.find((m) => `${plain(m.catName)} ${plain(m.name)}` === q);
}

/** Nome em inglês -> nome da lista. Os outros textos voltam como vieram. */
const unalias = (name, config) => (Object.hasOwn(config.aliases ?? {}, name) ? config.aliases[name] : name);

/** Nome da lista, código RGB ou hex, ou "aleatorio" -> ação de cor (ou null). */
export function colorAction(text, config, random = Math.random) {
  const name = unalias(norm(text), config);
  let value = null;
  let label = name;
  if (name === 'aleatorio' || name === 'random') value = { hue: Math.floor(random() * 360), sat: 1 };
  else if (Object.hasOwn(config.colors, name)) value = hexToColor(config.colors[name]);
  else {
    label = toHexCode(name);
    value = label && hexToColor(label);
  }
  return value && { action: 'color', value, label };
}

/**
 * Mensagem do chat -> null (não é para o bot), {error} ou um pedido.
 */
export function parseCommand(text, config, random) {
  if (typeof text !== 'string' || text.length > 500) return null;
  const [cmd, arg = '', ...rest] = norm(text).split(/\s+/);
  const on = config.features;
  const invalid = (error) => ({ error });
  const extra = () => invalid(`Formato inválido. Ex.: !led azul, !led #8A2BE2, !led 255,0,0, !brilho 50`);

  if (cmd === '!led') {
    if (!arg) return extra();
    const color = [arg, ...rest].join(' '); // RGB pode vir com espaços: "255, 255, 255"
    if (!rest.length) {
      if (arg === 'pausar' || arg === 'retomar') return { admin: arg };
      if (arg === 'on' || arg === 'off') return on.power ? { action: 'power', value: arg === 'on', label: `led ${arg}` } : invalid('Ligar/desligar está desativado.');
      if (arg === 'arcoiris' || arg === 'rainbow') return on.rainbow ? { action: 'scene', value: 'rainbow', label: 'arco-íris' } : invalid('Arco-íris está desativado.');
    }
    if (!on.color) return invalid('Cores desativadas.');
    return colorAction(color, config, random) ?? invalid(`Cor inválida. Use: ${Object.keys(config.colors).join(', ')}, aleatorio, #RRGGBB ou R,G,B (0 a 255).`);
  }
  if (cmd === '!comandos' || cmd === '!led' && (arg === 'ajuda' || arg === 'help')) return { help: true };
  if (cmd === '!modos' || cmd === '!modes') return { listModes: [arg, ...rest].join(' ') };
  if (cmd === '!modo' || cmd === '!mode') {
    if (!on.modes) return invalid('Modos desativados.');
    return arg ? { mode: [arg, ...rest].join(' ') } : { listModes: '' };
  }
  if (cmd === '!brilho' || cmd === '!brightness') {
    const { min, max } = config.brightness;
    if (!on.brightness) return invalid('Brilho desativado.');
    if (rest.length || !/^\d{1,3}$/.test(arg) || arg < min || arg > max) return invalid(`Brilho: um número de ${min} a ${max}.`);
    return { action: 'brightness', value: Number(arg), label: `brilho ${arg}` };
  }
  if (cmd === '!votar' || cmd === '!vote') return !arg ? extra() : { vote: unalias([arg, ...rest].join(' '), config) };
  if (cmd === '!votacao') {
    if (arg === 'iniciar') return { admin: 'vote-start', options: rest.map((o) => unalias(o, config)) };
    if (rest.length) return extra();
    if (arg === 'encerrar') return { admin: 'vote-end' };
    if (arg === 'cancelar') return { admin: 'vote-cancel' };
    if (arg === 'status' || !arg) return { voteStatus: true };
    return extra();
  }
  return null;
}

/** Cooldown por usuário e teto de pedidos por minuto. */
export class Limiter {
  constructor(config, now = Date.now) {
    this.config = config;
    this.now = now;
    this.users = new Map();
    this.recent = [];
  }

  /** Devolve null se pode, ou o motivo. Só conta quando aceita. */
  take(userId) {
    const t = this.now();
    const wait = (this.users.get(userId) ?? -Infinity) + this.config.userCooldownSeconds * 1000 - t;
    if (wait > 0) return `espere ${Math.ceil(wait / 1000)} s`;
    this.recent = this.recent.filter((x) => t - x < 60000);
    if (this.recent.length >= this.config.maxPerMinute) return 'muitos pedidos agora, tente em instantes';
    this.recent.push(t);
    this.users.delete(userId);
    this.users.set(userId, t);
    if (this.users.size > 1000) this.users.delete(this.users.keys().next().value);
    return null;
  }
}

export class Vote {
  constructor(options, { allowChange, tie }, random = Math.random) {
    Object.assign(this, { options, allowChange, tie, random, ballots: new Map() });
  }

  cast(userId, choice) {
    if (!this.options.includes(choice)) return false;
    if (this.ballots.has(userId) && !this.allowChange) return false;
    this.ballots.set(userId, choice);
    return true;
  }

  counts() {
    const c = Object.fromEntries(this.options.map((o) => [o, 0]));
    for (const o of this.ballots.values()) c[o]++;
    return c;
  }

  /** Vencedora, ou null se ninguém votou. Empate: "random" sorteia, "first" pega a 1ª da lista. */
  winner() {
    if (!this.ballots.size) return null;
    const c = this.counts();
    const top = Math.max(...Object.values(c));
    const tied = this.options.filter((o) => c[o] === top);
    return tied[this.tie === 'random' ? Math.floor(this.random() * tied.length) : 0];
  }
}

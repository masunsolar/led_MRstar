/**
 * themes.js: temas de fogo e ambiente (abas "🔥 Fogo" e "🏰 Ambientes").
 *
 * COMO FUNCIONAM (para ajustar depois)
 * Cada tema é run(t, ctx) -> { hue, sat, bri }, chamado ~25x por segundo.
 *   t        segundos, já multiplicados pelo slider "Velocidade do tema"
 *   ctx.opt  { events } = multiplicador do slider "Eventos raros"
 *            (o slider "Intensidade" é aplicado depois, pelo motor, no brilho)
 *   hue 0-360 (vermelho 0, laranja ~25, amarelo ~45, verde 120, azul 220)
 *   sat 0-1 (0 = branco), bri 0-100
 *
 * 1. BRILHO: ruído suave (noise), não Math.random puro. noise(t * rapidez)
 *    devolve 0..1 sem saltos; somar 2 ou 3 ruídos de rapidez diferente
 *    (lento = respiração da chama, rápido = tremor) dá a chama natural.
 * 2. COR: fogo fica entre hue ~22 e ~38 (≈ 2000-2700 K). Um ruído BEM lento
 *    acima de 0,85 puxa a cor para o vermelho: raro e passageiro.
 * 3. EVENTOS (faísca, relâmpago, clarão da brasa, lâmpada caindo):
 *    every(mem, nome, t, média) sorteia o próximo instante em torno da
 *    "média" em segundos (dividida pelo slider de eventos) e devolve true
 *    quando chega a hora. pulse() dá o envelope: sobe na hora e apaga em
 *    "dur" segundos.
 *
 * FITA: esta fita (MR Star) recebe UMA cor para a fita toda, não LED por LED.
 * Por isso "tochas", "vagalumes" etc. são feitos no tempo, não no espaço:
 * várias chamas/vagalumes independentes somados numa luz só.
 */

/* ---------------- ferramentas ---------------- */
const lerp = (a, b, k) => a + (b - a) * k;
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));

/** Ruído suave 1D com semente: cada chama/vagalume tem o seu. */
function noise(seed) {
  const v = Array.from({ length: 256 }, (_, i) => { const x = Math.sin(i * 127.1 + seed * 311.7) * 43758.5453; return x - Math.floor(x); });
  return (t) => { const i = Math.floor(t); const f = t - i; const s = f * f * (3 - 2 * f); return v[i & 255] * (1 - s) + v[(i + 1) & 255] * s; };
}
const N = Array.from({ length: 12 }, (_, i) => noise(i + 11));

/** Evento aleatório: true no instante em que acontece; média em segundos de tema. */
function every(mem, key, t, mean, opt) {
  mem[key] ??= t + mean * (0.3 + 1.4 * Math.random()) / opt.events;
  if (t < mem[key]) return false;
  mem[key] = t + mean * (0.3 + 1.4 * Math.random()) / opt.events;
  return true;
}
/** Envelope 0..1 de um evento que começou em mem[key+'At']: sobe na hora, apaga em dur s. */
const pulse = (mem, key, t, dur) => { const at = mem[`${key}At`]; return at === undefined || t < at ? 0 : Math.exp(-(t - at) / dur) * (t - at < dur * 4); };

/** Mistura duas cores de verdade (em RGB), para azul+laranja não passar pelo verde. */
function mix(a, b, k) {
  const A = rgb(a); const B = rgb(b);
  return hsv(lerp(A[0], B[0], k), lerp(A[1], B[1], k), lerp(A[2], B[2], k));
}
function rgb({ hue, sat, bri }) {
  const v = bri / 100; const c = v * sat; const h = hue / 60; const x = c * (1 - Math.abs((h % 2) - 1)); const m = v - c;
  const [r, g, b] = h < 1 ? [c, x, 0] : h < 2 ? [x, c, 0] : h < 3 ? [0, c, x] : h < 4 ? [0, x, c] : h < 5 ? [x, 0, c] : [c, 0, x];
  return [r + m, g + m, b + m];
}
function hsv(r, g, b) {
  const max = Math.max(r, g, b); const d = max - Math.min(r, g, b);
  let h = 0;
  if (d) h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { hue: (h * 60 + 360) % 360, sat: max ? d / max : 0, bri: max * 100 };
}

/**
 * Chama base: brilho entre lo e hi (40-100 % do jeito que o pedido descreve),
 * com respiração lenta + tremor rápido; quedas curtas aleatórias.
 */
function flame(t, n, { lo = 40, hi = 100, slow = 0.7, fast = 4, h1 = 24, h2 = 36 }) {
  const b = 0.55 * N[n](t * slow) + 0.35 * N[n + 1](t * fast) + 0.1 * N[n + 2](t * fast * 2.3);
  const dip = N[n + 2](t * 1.7) > 0.88 ? 0.6 : 1; // queda curta
  const red = clamp((N[n + 3](t * 0.07) - 0.85) / 0.1); // raro: puxa para o vermelho
  return { hue: lerp(lerp(h1, h2, N[n + 1](t * 0.9)), 8, red), sat: 1 - 0.1 * b, bri: lerp(lo, hi, b) * dip };
}

/* ---------------- temas ---------------- */
// tick 40 ms = 25 quadros/s; fade 0,4 s na troca de tema
const T = (cat, id, name, run, extra = {}) => ({ cat, id, name, run, themed: true, tick: 40, fade: 0.4, ...extra });

export const THEME_CATEGORIES = [
  { id: 'fire', name: '🔥 Fogo' },
  { id: 'ambient', name: '🏰 Ambientes' },
];

export const THEMES = [
  /* ---------------- Fogo e chama ---------------- */
  T('fire', 'th-hearth', '🪵 Lareira', (t) => flame(t, 0, { lo: 45, hi: 100, h1: 26, h2: 38 })),

  T('fire', 'th-bonfire', '🔥 Fogueira', (t, { mem, opt }) => {
    // ondas lentas que sobem e descem + chama mais irregular e mais laranja
    const f = flame(t, 3, { lo: 35, hi: 100, fast: 5, h1: 18, h2: 30 });
    f.bri *= 0.55 + 0.45 * N[9](t * 0.18);
    if (every(mem, 'spark', t, 4, opt)) mem.sparkAt = t;
    const s = pulse(mem, 'spark', t, 0.06); // faísca: um estouro curtíssimo
    return s > 0.05 ? { hue: 40, sat: lerp(f.sat, 0.45, s), bri: lerp(f.bri, 100, s) } : f;
  }),

  T('fire', 'th-candle', '🕯️ Vela', (t) => ({ hue: 30 + 4 * N[4](t * 0.5), sat: 0.92, bri: 32 + 14 * N[5](t * 0.4) + 4 * N[6](t * 1.5) })),

  T('fire', 'th-candle-wind', '🕯️ Vela com vento', (t, { mem, opt }) => {
    if (every(mem, 'gust', t, 7, opt)) mem.gustAt = t;
    const g = pulse(mem, 'gust', t, 1.2); // rajada: a chama dança forte e volta
    const tremor = g * (N[7](t * 9) - 0.5) * 40;
    return { hue: 30 + 4 * N[4](t * 0.5) - 6 * g, sat: 0.92, bri: 32 + 14 * N[5](t * 0.4) + tremor };
  }),

  T('fire', 'th-lantern', '🏮 Lampião', (t) => ({ hue: 34, sat: 0.88, bri: 62 + 3 * N[8](t * 0.3) + 2 * N[9](t * 6) })),

  T('fire', 'th-torches', '🔦 Tochas', (t) => {
    // 4 tochas, cada uma com o seu ritmo; a fita mostra a soma delas
    const f = [0, 2, 4, 6].map((n, i) => flame(t * (0.8 + 0.15 * i), n, { lo: 30, hi: 100, h1: 22, h2: 34 }));
    return { hue: f.reduce((s, x) => s + x.hue, 0) / 4, sat: 1, bri: f.reduce((s, x) => s + x.bri, 0) / 4 };
  }),

  T('fire', 'th-embers', '♨️ Brasas', (t, { mem, opt }) => {
    if (every(mem, 'flare', t, 6, opt)) mem.flareAt = t;
    const fl = pulse(mem, 'flare', t, 0.8); // carvão "respira" e clareia
    return { hue: lerp(6 + 10 * N[0](t * 0.2), 26, fl), sat: 1, bri: 4 + 6 * N[1](t * 0.3) + 35 * fl };
  }),

  /* ---------------- Medieval e RPG ---------------- */
  T('ambient', 'th-dungeon', '🗝️ Masmorra', (t) => {
    // fundo azul frio quase apagado; a tocha distante aparece e some devagar
    const cold = { hue: 215, sat: 0.7, bri: 5 + 2 * N[2](t * 0.2) };
    const torch = flame(t, 5, { lo: 8, hi: 22, h1: 20, h2: 30 });
    return mix(cold, torch, 0.35 + 0.35 * N[10](t * 0.05));
  }),

  T('ambient', 'th-tavern', '🍺 Taverna', (t) => {
    const f = flame(t * 0.6, 1, { lo: 30, hi: 60, slow: 0.4, fast: 2.5, h1: 26, h2: 36 });
    return { ...f, bri: f.bri * (0.8 + 0.2 * N[11](t * 0.08)) };
  }),

  T('ambient', 'th-castle-moon', '🏰 Luar de castelo', (t) => ({ hue: 222, sat: 0.55, bri: 7 + 3 * (0.5 - 0.5 * Math.cos(t * 0.8)) })),

  T('ambient', 'th-alchemy', '⚗️ Laboratório alquímico', (t) => {
    const c = mix({ hue: 120, sat: 1, bri: 100 }, { hue: 285, sat: 1, bri: 100 }, N[3](t * 0.12));
    return { ...c, bri: 25 + 30 * N[4](t * 0.3) };
  }),

  /* ---------------- Natureza e atmosfera ---------------- */
  T('ambient', 'th-sunset', '🌇 Pôr do sol', (t) => {
    // laranja -> rosa -> roxo e volta, num ciclo de 4 min (velocidade 1x)
    const k = 0.5 - 0.5 * Math.cos((2 * Math.PI * t) / 240);
    return { hue: lerp(25, -85, k), sat: 0.9, bri: lerp(70, 35, k) };
  }),

  T('ambient', 'th-aurora', '🌌 Aurora boreal', (t) => ({ hue: 120 + 165 * N[5](t * 0.1), sat: 0.85, bri: 25 + 45 * N[6](t * 0.22) })),

  T('ambient', 'th-forest-moon', '🌲 Luar na floresta', (t) => ({ hue: 210 + 15 * N[7](t * 0.08), sat: 0.25 + 0.2 * N[8](t * 0.1), bri: 14 + 10 * N[9](t * 0.15) })),

  T('ambient', 'th-fireflies', '✨ Vagalumes', (t, { mem, opt }) => {
    // cada vagalume acende e apaga devagar (~1,2 s); vários se sobrepõem
    mem.flies ??= [];
    if (every(mem, 'fly', t, 1.4, opt)) mem.flies.push({ at: t, dur: 0.8 + 0.8 * Math.random(), amp: 0.4 + 0.6 * Math.random() });
    mem.flies = mem.flies.filter((f) => t < f.at + f.dur);
    const glow = Math.min(1, mem.flies.reduce((s, f) => s + f.amp * Math.sin((Math.PI * (t - f.at)) / f.dur), 0));
    return { hue: 68, sat: 0.9, bri: 2 + 60 * glow };
  }),

  T('ambient', 'th-storm', '⛈️ Tempestade', (t, { mem, opt }) => {
    if (every(mem, 'boltNext', t, 12, opt)) mem.bolt = { at: t, strokes: [0, 0.15, 0.35].slice(0, 1 + Math.floor(Math.random() * 3)) };
    const b = mem.bolt;
    if (b && b.strokes.some((s) => t - b.at >= s && t - b.at < s + 0.08)) return { hue: 210, sat: 0.15, bri: 100 };
    return { hue: 225 + 10 * N[0](t * 0.3), sat: 0.9, bri: 8 + 8 * N[1](t * 0.5) };
  }),

  T('ambient', 'th-rain', '🌧️ Chuva', (t, { mem }) => {
    if (Math.random() < 0.12) mem.dropAt = t; // gota: pequeno clarão que some em 0,2 s
    return { hue: 205 + 12 * N[2](t * 0.2), sat: 0.7, bri: 18 + 8 * N[3](t * 0.4) + 10 * pulse(mem, 'drop', t, 0.2) };
  }),

  /* ---------------- Terror ---------------- */
  T('ambient', 'th-bulb', '💡 Lâmpada falhando', (t, { mem, opt }) => {
    const on = { hue: 45, sat: 0.3, bri: 50 + 3 * N[4](t * 3) };
    if (mem.darkUntil > t) return { ...on, bri: 1 }; // longo apagão
    if (every(mem, 'dark', t, 25, opt)) { mem.darkUntil = t + 3 + 7 * Math.random(); return { ...on, bri: 1 }; }
    if (every(mem, 'burst', t, 6, opt)) mem.burstUntil = t + 0.5 + Math.random();
    if (mem.burstUntil > t) return { ...on, bri: Math.random() < 0.5 ? 1 : 20 + 40 * Math.random() }; // pisca irregular
    if (every(mem, 'drop', t, 4, opt)) mem.dropUntil = t + 0.15 + 0.3 * Math.random();
    if (mem.dropUntil > t) return { ...on, bri: 15 }; // queda brusca
    return on;
  }),
];

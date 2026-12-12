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
 * 2. COR: fogo entre hue 6 e 24 (vermelho -> laranja), sempre saturado.
 *    Quanto mais fraca a chama, mais vermelha; amarelo (~26) só nos picos.
 *    Brilho passa pela curva do olho (eye): veja flame() abaixo.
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
 * Chama base. Devolve { hue, sat, bri } já com:
 *  - v 0..1 = "força" da chama: respiração lenta bem visível + tremor rápido,
 *    com quedas curtas e fundas (até ~25 % do brilho que a gente enxerga);
 *  - COR pela força: chama fraca = vermelho (hue ~4), média = laranja
 *    (h1..h2), e só nos picos encosta no amarelo (hue ~26) por um instante.
 *    Na fita RGB o verde é forte demais, então hue acima de ~25 já parece
 *    amarelo-esverdeado: por isso o fogo mora entre 6 e 24;
 *  - CURVA DO OLHO: o olho não vê brilho em linha reta. Mandamos
 *    100 * (pct/100)^2, assim uma queda de 100 para 50 % parece queda mesmo.
 */
function flame(t, n, { lo = 40, hi = 100, slow = 0.6, fast = 4, h1 = 10, h2 = 20, peak = 26 }) {
  let v = 0.6 * N[n](t * slow) + 0.3 * N[n + 1](t * fast) + 0.1 * N[n + 2](t * fast * 2.3);
  v = clamp((v - 0.2) / 0.65); // espalha: a respiração vai do quase apagado ao pico
  const d = N[n + 2](t * 1.7); // queda curta e funda
  if (d > 0.85) v *= lerp(1, 0.5, clamp((d - 0.85) / 0.08));
  const hue = v < 0.25 ? lerp(4, h1, v / 0.25) : v < 0.9 ? lerp(h1, h2, (v - 0.25) / 0.65) : lerp(h2, peak, (v - 0.9) / 0.1);
  return { hue, sat: 1, bri: eye(lerp(lo, hi, v)) };
}
/** Curva de percepção: pct 0-100 que você quer VER -> brilho a mandar. */
const eye = (pct) => 100 * (pct / 100) ** 2;
/* ---------------- temas ---------------- */
// tick 40 ms = 25 quadros/s; fade 0,4 s na troca de tema
const T = (cat, id, name, run, extra = {}) => ({ cat, id, name, run, themed: true, tick: 40, fade: 0.4, ...extra });

export const THEME_CATEGORIES = [
  { id: 'fire', name: '🔥 Fogo' },
  { id: 'ambient', name: '🏰 Ambientes' },
];

export const THEMES = [
  /* ---------------- Fogo e chama ---------------- */
  T('fire', 'th-hearth', '🪵 Lareira', (t) => flame(t, 0, { lo: 35, hi: 100, h1: 12, h2: 21 })),

  T('fire', 'th-bonfire', '🔥 Fogueira', (t, { mem, opt }) => {
    // mais alta e irregular que a lareira, em ondas lentas, mais laranja
    const f = flame(t, 3, { lo: 25, hi: 100, fast: 5, h1: 13, h2: 22, peak: 27 });
    f.bri *= 0.45 + 0.55 * N[9](t * 0.15);
    if (every(mem, 'spark', t, 4, opt)) mem.sparkAt = t;
    const s = pulse(mem, 'spark', t, 0.06); // faísca: estouro amarelo curtíssimo
    return s > 0.05 ? { hue: lerp(f.hue, 28, s), sat: 1, bri: lerp(f.bri, 100, s) } : f;
  }),

  T('fire', 'th-candle', '🕯️ Vela', (t) => {
    const v = 0.7 * N[4](t * 0.35) + 0.3 * N[6](t * 1.3);
    return { hue: lerp(14, 22, v), sat: 1, bri: eye(38 + 22 * v) };
  }),

  T('fire', 'th-candle-wind', '🕯️ Vela com vento', (t, { mem, opt }) => {
    if (every(mem, 'gust', t, 7, opt)) mem.gustAt = t;
    const g = pulse(mem, 'gust', t, 1.2); // rajada: a chama dança forte, encolhe e volta
    const v = clamp(0.7 * N[4](t * 0.35) + 0.3 * N[6](t * 1.3) + g * (N[7](t * 9) - 0.65) * 1.6);
    return { hue: lerp(14, 22, v), sat: 1, bri: eye(30 + 30 * v) };
  }),

  T('fire', 'th-lantern', '🏮 Lampião', (t) => ({ hue: 18 + 2 * N[8](t * 0.3), sat: 1, bri: eye(70 + 4 * N[8](t * 0.3) + 3 * N[9](t * 6)) })),

  T('fire', 'th-torches', '🔦 Tochas', (t) => {
    // 4 tochas, cada uma com o seu ritmo; a fita mostra a soma delas
    const f = [0, 2, 4, 6].map((n, i) => flame(t * (0.8 + 0.15 * i), n, { lo: 30, hi: 100, h1: 11, h2: 20 }));
    return { hue: f.reduce((s, x) => s + x.hue, 0) / 4, sat: 1, bri: f.reduce((s, x) => s + x.bri, 0) / 4 };
  }),

  T('fire', 'th-embers', '♨️ Brasas', (t, { mem, opt }) => {
    if (every(mem, 'flare', t, 6, opt)) mem.flareAt = t;
    const fl = pulse(mem, 'flare', t, 0.8); // carvão "respira" e clareia
    return { hue: lerp(2 + 4 * N[0](t * 0.2), 10, fl), sat: 1, bri: eye(14 + 8 * N[1](t * 0.3) + 35 * fl) };
  }),

  // VELAS ANDANDO: usam o efeito de fábrica "Running" (1 LED aceso a cada ~5,
  // andando devagar). O app liga o efeito e depois só manda BRILHO com o
  // tremor da chama; mandar cor desligaria o efeito. A cor aqui é só para a tela.
  T('fire', 'th-walk-candles', '🕯️ Velas andando', (t) => ({ ...flame(t, 1, { lo: 40, hi: 100 }), hue: 45 }), { effect: 87 }), // Yellow running
  T('fire', 'th-walk-torches', '🔥 Tochas andando', (t) => ({ ...flame(t, 4, { lo: 40, hi: 100, fast: 5 }), hue: 5 }), { effect: 85 }), // Green running: sai vermelho na fita GRB

  /* ---------------- Medieval e RPG ---------------- */
  T('ambient', 'th-dungeon', '🗝️ Masmorra', (t) => {
    // fundo azul frio quase apagado; a tocha distante aparece e some devagar
    const cold = { hue: 215, sat: 0.7, bri: 5 + 2 * N[2](t * 0.2) };
    const torch = flame(t, 5, { lo: 25, hi: 45, h1: 10, h2: 18 });
    return mix(cold, torch, 0.35 + 0.35 * N[10](t * 0.05));
  }),

  T('ambient', 'th-tavern', '🍺 Taverna', (t) => {
    const f = flame(t * 0.6, 1, { lo: 45, hi: 75, slow: 0.4, fast: 2.5, h1: 10, h2: 20, peak: 22 });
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

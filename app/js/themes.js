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
 * (Fogo: veja fire() abaixo, que explica ritmo, cor, piso e eventos.)
 * 1. BRILHO: ruído suave (noise), não Math.random puro. noise(t * rapidez)
 *    devolve 0..1 sem saltos; somar 2 ou 3 ruídos de rapidez diferente
 *    (lento = respiração da chama, rápido = tremor) dá a chama natural.
 * 2. COR: fogo entre hue 3 e ~27 (vermelho -> laranja), sempre saturado;
 *    a explicação completa do fogo está em fire(), mais abaixo.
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
 * FOGO DE VERDADE (o "motor" das chamas). Cada chama guarda o seu estado em st.
 *
 * 1. RITMO: o tremor de uma chama real fica entre 1 e 4 Hz, com mais força nas
 *    frequências baixas (espectro 1/f). Somamos 3 ruídos (0,5 · 1,1 · 2,3 Hz,
 *    cada um mais fraco que o anterior) e NADA acima de ~4 Hz: na fita isso
 *    viraria degrau. Esse ruído não vai direto para a luz: ele EMPURRA uma
 *    mola amortecida (hz = frequência natural, zeta = amortecimento). A mola
 *    passa um pouco do ponto e volta: é o "lambe e volta" da labareda.
 * 2. COR PRESA AO BRILHO, COM ATRASO: chama forte = laranja/amarelo, fraca =
 *    vermelho fundo. A cor segue o brilho com ~220 ms de atraso (o calor
 *    demora a mudar). Na fita RGB o verde é forte, então hue > ~25 já parece
 *    amarelo: o fogo mora entre 3 e ~27.
 * 3. PISO DE BRASA: nas quedas o brilho nunca passa de "floor" (~13 %, vermelho
 *    escuro): o fogo afunda, mas não apaga.
 * 4. VIDA EM MINUTOS: uma deriva bem lenta (~4 min) faz o fogo crescer e
 *    diminuir; eventos raros: "lenha acomodando" (queda de 30-40 % que volta
 *    em 2-4 s) e "labareda" (sobe em 1-2 s e fica mais amarela). As médias
 *    (settle, flare, em segundos) são divididas pelo slider "Eventos raros".
 * 5. ESTALO DO SOM: com o som ambiente ligado, cada estalo forte da lareira
 *    marca st.crackAt e a luz dá um clarão curtíssimo.
 */
function fire(t, st, opt, { n = 0, hz = 2.2, zeta = 0.35, amp = 1, floor = 13, hi = 100, h2 = 20, peak = 27, life = true, settle = 45, flare = 30 } = {}) {
  const dt = clamp(t - (st.t ?? t), 0, 0.1);
  st.t = t;
  // ruído 1/f limitado a ~2,3 Hz, centrado em 0
  const x = 0.6 + 0.42 * amp * (1.1 * (N[n](t * 0.5) - 0.5) + 0.65 * (N[n + 1](t * 1.1) - 0.5) + 0.35 * (N[n + 2](t * 2.3) - 0.5));
  // mola amortecida empurrada pelo ruído (4 passos por quadro para ficar estável)
  const w = 2 * Math.PI * hz;
  st.y ??= x; st.vel ??= 0;
  for (let i = 0, h = dt / 4; i < 4; i++) {
    st.vel += (w * w * (x - st.y) - 2 * zeta * w * st.vel) * h;
    st.y += st.vel * h;
  }
  // vida do fogo e eventos raros
  const grow = life ? 0.82 + 0.3 * N[n + 3](t / 240) : 1;
  if (settle && every(st, 'settleNext', t, settle, opt)) { st.settleAt = t; st.settleDepth = 0.3 + 0.1 * Math.random(); }
  const dip = st.settleAt === undefined ? 1 : 1 - st.settleDepth * Math.exp(-(t - st.settleAt) / 1);
  if (flare && every(st, 'flareNext', t, flare, opt)) { st.flareAt = t; st.flareDur = 1 + Math.random(); }
  const fp = st.flareAt === undefined ? 1 : (t - st.flareAt) / st.flareDur;
  const fl = fp < 1 ? Math.sin(Math.PI * fp) : 0;
  const crack = st.crackAt === undefined ? 0 : Math.exp(-Math.max(0, t - st.crackAt) / 0.08);
  const v = clamp(st.y * grow * dip * (1 + 0.35 * fl) + 0.3 * crack, 0, 1.2);
  // cor segue o brilho com atraso de ~220 ms
  st.hv ??= v;
  st.hv += (v - st.hv) * (1 - Math.exp(-dt / 0.22));
  const hv = clamp(st.hv, 0, 1.2);
  const hue = 3 + (h2 - 3) * Math.min(1, hv) ** 1.3 + (peak - h2) * clamp((hv - 0.9) / 0.25) + 5 * fl + 4 * crack;
  return { hue: Math.min(hue, peak + 2), sat: 1, bri: floor + (hi - floor) * Math.min(1, v) ** 1.8 };
}
/** Curva de percepção: pct 0-100 que você quer VER -> brilho a mandar. */
const eye = (pct) => 100 * (pct / 100) ** 2;
/** Estalo do som da lareira -> clarão curto em todas as chamas do tema. */
const crackle = (ev, { mem }) => {
  if (ev.type !== 'crackle') return null;
  for (const st of Object.values(mem)) if (st && typeof st === 'object' && 't' in st) st.crackAt = st.t;
  return null; // o próximo quadro (40 ms) já mostra o clarão
};
/* ---------------- temas ---------------- */
// tick 40 ms = 25 quadros/s; fade 0,4 s na troca de tema
const T = (cat, id, name, run, extra = {}) => ({ cat, id, name, run, themed: true, tick: 40, fade: 0.4, ...extra });

export const THEME_CATEGORIES = [
  { id: 'fire', name: '🔥 Fogo' },
  { id: 'ambient', name: '🏰 Ambientes' },
];

export const THEMES = [
  /* ---------------- Fogo e chama ---------------- */
  T('fire', 'th-hearth', '🪵 Lareira', (t, { mem, opt }) => fire(t, mem.f ??= {}, opt, { n: 0, h2: 21 }),
    { sound: ['hearth'], onSound: crackle }),

  T('fire', 'th-bonfire', '🔥 Fogueira', (t, { mem, opt }) => {
    // mais alta, irregular e laranja que a lareira; labaredas mais frequentes e faíscas
    const f = fire(t, mem.f ??= {}, opt, { n: 3, hz: 1.8, zeta: 0.28, amp: 1.25, h2: 23, peak: 28, flare: 15, settle: 35 });
    if (every(mem, 'spark', t, 4, opt)) mem.sparkAt = t;
    const s = pulse(mem, 'spark', t, 0.08); // faísca: estouro amarelo curto
    return s > 0.05 ? { hue: lerp(f.hue, 27, s), sat: 1, bri: lerp(f.bri, 100, s) } : f;
  }, { sound: ['camp'], onSound: crackle }),

  T('fire', 'th-candle', '🕯️ Vela', (t, { mem, opt }) => {
    // quase parada; de vez em quando uma "tremida" de 0,5-1 s
    if (every(mem, 'shiverNext', t, 9, opt)) { mem.shiverAt = t; mem.shiverDur = 0.5 + 0.5 * Math.random(); }
    const sp = mem.shiverAt === undefined ? 1 : (t - mem.shiverAt) / mem.shiverDur;
    const shiver = sp < 1 ? Math.sin(Math.PI * sp) * (N[7](t * 3.5) - 0.5) * 0.5 : 0;
    const v = clamp(0.75 + 0.22 * (N[4](t * 0.25) - 0.5) + 0.05 * (N[6](t * 0.9) - 0.5) + shiver);
    return { hue: 14 + 7 * v, sat: 1, bri: eye(30 + 30 * v) };
  }),

  T('fire', 'th-candle-wind', '🕯️ Vela com vento', (t, { mem, opt }) => {
    // vela, mas o vento entra: a chama encolhe, dança e volta (mola pouco amortecida)
    if (every(mem, 'gustNext', t, 6, opt)) mem.gustAt = t;
    const g = pulse(mem, 'gust', t, 1.4);
    const f = fire(t, mem.f ??= {}, opt, { n: 5, hz: 1.2 + 1.5 * g, zeta: 0.25, amp: 0.4 + 1.4 * g, floor: 10, hi: 55, h2: 21, peak: 23, life: false, settle: 0, flare: 0 });
    return { ...f, hue: 14 + 7 * clamp((f.bri - 10) / 45), bri: f.bri * (1 - 0.35 * g * N[8](t * 2)) };
  }),

  T('fire', 'th-lantern', '🏮 Lampião', (t) => ({ hue: 18 + N[8](t * 0.2), sat: 1, bri: eye(72 + 2 * N[8](t * 0.2) + 1.2 * N[9](t * 2.5)) })),

  T('fire', 'th-torches', '🔦 Tochas', (t, { mem, opt }) => {
    // 4 tochas, cada uma com o seu ritmo e a sua vida; a fita mostra a soma delas
    const f = [0, 2, 4, 6].map((n, i) => fire(t, mem[`f${i}`] ??= {}, opt, { n, hz: 1.8 + 0.3 * i, h2: 20, settle: 90, flare: 60 }));
    return { hue: f.reduce((s, x) => s + x.hue, 0) / 4, sat: 1, bri: f.reduce((s, x) => s + x.bri, 0) / 4 };
  }),

  T('fire', 'th-embers', '♨️ Brasas', (t, { mem, opt }) => {
    // respiração muito lenta, vermelho escuro; às vezes o carvão "acorda"
    if (every(mem, 'flareNext', t, 8, opt)) mem.flareAt = t;
    const fp = mem.flareAt === undefined ? 1 : (t - mem.flareAt) / 2.5;
    const fl = fp < 1 ? Math.sin(Math.PI * fp) ** 2 : 0; // acorda e volta devagar, sem degrau
    const breath = 0.5 - 0.5 * Math.cos(t * 0.5) * (0.7 + 0.3 * N[0](t * 0.05));
    return { hue: 1 + 4 * breath + 7 * fl, sat: 1, bri: 8 + 8 * breath + 25 * fl };
  }),

  /* ---------------- Medieval e RPG ---------------- */
  T('ambient', 'th-dungeon', '🗝️ Masmorra', (t, { mem, opt }) => {
    // fundo azul frio quase apagado; a tocha distante aparece e some devagar
    const cold = { hue: 215, sat: 0.7, bri: 5 + 2 * N[2](t * 0.2) };
    const torch = fire(t, mem.f ??= {}, opt, { n: 5, floor: 6, hi: 22, h2: 18, settle: 0, flare: 0 });
    torch.hue = Math.max(torch.hue, 14); // tocha longe: laranja, senão a mistura com o azul vira roxo
    return mix(cold, torch, 0.35 + 0.35 * N[10](t * 0.05));
  }),

  T('ambient', 'th-tavern', '🍺 Taverna', (t, { mem, opt }) => {
    // muitas velas e uma lareira: mais calmo e mais baixo
    const f = fire(t, mem.f ??= {}, opt, { n: 1, hz: 1.2, zeta: 0.5, amp: 0.6, floor: 18, hi: 58, h2: 19, peak: 21, settle: 70, flare: 60 });
    return { ...f, bri: f.bri * (0.85 + 0.15 * N[11](t * 0.05)) };
  }, { sound: ['hearth'], onSound: crackle }),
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

  /* ---------------- Novos (30/12/2026): só no modo Completo ---------------- */
  T('ambient', 'th-lighthouse', '🗼 Farol', (t) => {
    // mar à noite; o facho gira a cada 9 s: chega devagar, passa e vai embora
    const d = Math.abs(((t % 9) / 9) - 0.5) * 9; // segundos até o meio da passagem
    const beam = Math.exp(-((d / 0.7) ** 2));
    const sea = { hue: 218 + 8 * N[0](t * 0.1), sat: 0.95, bri: 5 + 4 * N[1](t * 0.25) };
    return mix(sea, { hue: 45, sat: 0.25, bri: 90 }, beam);
  }, { novo: true, sound: ['ocean'] }),

  T('ambient', 'th-train', '🚂 Trem noturno', (t, { mem }) => {
    // cabine âmbar; o trem acelera e freia num ciclo de 90 s e as luzes de fora
    // passam no ritmo dele. A posição é a soma da velocidade ao longo do tempo.
    const dt = clamp(t - (mem.t ?? t), 0, 0.2);
    mem.t = t;
    const v = 0.12 + 0.75 * (0.5 - 0.5 * Math.cos((2 * Math.PI * t) / 90)); // luzes por segundo
    mem.pos = (mem.pos ?? 0) + v * dt;
    const lamp = Math.exp(-((((mem.pos % 1) - 0.5) / 0.13) ** 2));
    const cabin = { hue: 24, sat: 1, bri: 14 + 3 * N[2](t * 1.5) };
    return mix(cabin, { hue: 40, sat: 0.55, bri: 75 }, lamp);
  }, { novo: true }),

  T('ambient', 'th-aquarium', '🐠 Aquário', (t, { mem, opt }) => {
    // reflexo da água: dois ruídos multiplicados dão brilhos curtos e irregulares
    const shine = N[3](t * 0.9) * N[4](t * 1.3);
    const water = { hue: 184 + 16 * N[5](t * 0.12), sat: 0.85, bri: 22 + 45 * shine };
    if (every(mem, 'fishNext', t, 14, opt)) mem.fishAt = t;
    const p = mem.fishAt === undefined ? 1 : (t - mem.fishAt) / 2.6;
    const fish = p < 1 ? Math.sin(Math.PI * p) ** 2 : 0; // o peixe laranja chega e some devagar
    return mix(water, { hue: 18, sat: 1, bri: 60 }, 0.85 * fish);
  }, { novo: true }),

  T('ambient', 'th-meteors', '☄️ Chuva de meteoros', (t, { mem, opt }) => {
    // céu quase preto; o risco nasce branco, esverdeia (níquel queimando) e apaga
    if (every(mem, 'meteorNext', t, 7, opt)) { mem.meteorAt = t; mem.meteorAmp = 0.4 + 0.6 * Math.random(); }
    const sky = { hue: 245, sat: 1, bri: 3 + 2 * N[6](t * 0.2) };
    const age = mem.meteorAt === undefined ? 9 : t - mem.meteorAt;
    if (age > 1.6) return sky;
    const trail = { hue: 150, sat: clamp(age / 0.5) * 0.8, bri: 95 * mem.meteorAmp };
    return mix(sky, trail, Math.exp(-age / 0.4));
  }, { novo: true, sound: ['crickets'] }),

  T('ambient', 'th-eclipse', '🌘 Eclipse', (t) => {
    // ciclo de 5 min: dia dourado -> vermelho escuro -> clarão do "anel de diamante" -> dia
    const s = t % 300;
    const day = { hue: 38, sat: 0.6, bri: 80 };
    const dark = { hue: 4, sat: 1, bri: 7 + 2 * N[7](t * 0.3) };
    const cover = clamp((s - 40) / 110); // a lua vai cobrindo entre 40 s e 150 s
    if (s < 200) return mix(day, dark, cover * cover * (3 - 2 * cover));
    const back = clamp((s - 200) / 90);
    const flash = Math.exp(-(s - 200) / 1.5);
    return mix(mix(dark, day, back * back * (3 - 2 * back)), { hue: 48, sat: 0.12, bri: 100 }, flash);
  }, { novo: true }),

  T('ambient', 'th-cinema', '🎬 Sessão de cinema', (t, { mem, opt }) => {
    // cada corte sorteia o clima da próxima tomada, como a luz de um filme na parede
    if (!mem.shot || every(mem, 'cut', t, 4.5, opt)) {
      const [hue, sat, bri] = [[212, 0.6, 35], [205, 0.35, 60], [30, 0.75, 45], [24, 0.9, 25], [170, 0.45, 30], [45, 0.25, 75], [225, 0.85, 12]][Math.floor(Math.random() * 7)];
      mem.shot = { hue, sat, bri };
    }
    return { ...mem.shot, bri: mem.shot.bri * (0.88 + 0.24 * N[8](t * 1.2)) };
  }, { novo: true }),
];

/**
 * scenes.js: cenas animadas feitas PELO APP (não pelo controlador).
 *
 * POR QUE FAZER NO APP
 * O controlador só tem os efeitos de fábrica, mas aceita "mude para esta
 * cor" e "mude para este brilho" quantas vezes quisermos. Então o app vira
 * o "maestro": a cada TICK_MS calcula a cor do momento e manda. Dá para
 * inventar qualquer animação sem enviar comando desconhecido: só usamos
 * cor (04) e brilho (05). LIMITE: só roda com o app aberto e conectado.
 *
 * Cada cena é uma função run(t, ctx) -> { hue, sat, bri } (ou null = sem mudança)
 *   t   = segundos desde o início, já multiplicados pela velocidade
 *   ctx = { base, rnd, audio, palette, mem, snd }
 *   snd = { energy 0-1, thunder 0-1 } quando o som ambiente está tocando
 *         (null sem som): é por ele que a luz segue o que você ouve
 * Cenas podem ter onSound(ev) para reagir a um evento do som (gota, estalo).
 *   hue 0-360, sat 0-1, bri 0-100 (opcional: sem bri, vale o slider)
 *
 * Gatilhos (TRIGGERS) são animações curtas (relâmpago, dano...) que passam
 * POR CIMA da cena atual e depois devolvem o controle para ela.
 */

import { makeClock } from './clock.js';
import { THEMES, THEME_CATEGORIES } from './themes.js';

const TICK_MS = 140; // ~7 atualizações/s: fluido sem engasgar a fita

const wrap = (h) => ((h % 360) + 360) % 360;
const wave = (t, period) => 0.5 - 0.5 * Math.cos((2 * Math.PI * t) / period); // 0..1 suave
const lerp = (a, b, k) => a + (b - a) * k;

/** Ruído suave 1D (value noise): aleatório, mas sem saltos bruscos. */
function makeNoise(seed) {
  const vals = Array.from({ length: 256 }, (_, i) => {
    const x = Math.sin(i * 127.1 + seed * 311.7) * 43758.5453;
    return x - Math.floor(x);
  });
  return (t) => {
    const i = Math.floor(t);
    const f = t - i;
    const s = f * f * (3 - 2 * f);
    return vals[i & 255] * (1 - s) + vals[(i + 1) & 255] * s;
  };
}
const n1 = makeNoise(1);
const n2 = makeNoise(2);
const n3 = makeNoise(3);

/**
 * Tempestade. Luz e som nascem do MESMO evento "raio":
 *  - a cena sorteia a distância (near) e já calcula quando o trovão toca;
 *  - a luz faz o clarão com 1 a 4 "descargas" (raios reais piscam assim);
 *  - o som é agendado para logo depois do clarão: perto = ~0,15 s, longe =
 *    até ~1 s (a luz chega antes do som, como na vida real). O atraso já
 *    desconta o tempo que o comando leva para chegar à fita via Bluetooth;
 *  - depois do clarão a luz volta logo ao azul escuro (sem ficar branca).
 * Roda em tempo real (não acelera com o slider) para não perder a sincronia.
 */
function storm(t, { rnd, mem, snd }, bmax) {
  // fundo azul escuro: com som ligado, a energia da chuva também puxa o brilho
  const dark = {
    hue: 225 + 15 * n1(t * 0.5), sat: 1,
    bri: snd ? bmax * (0.3 + 0.3 * n2(t) + 0.4 * snd.energy) : bmax * 0.4 + bmax * 0.6 * n2(t),
  };
  mem.next ??= 1.5 + 3 * rnd();
  if (t >= mem.next) {
    // distância real em km (mais raios longe que perto); o som anda ~343 m/s,
    // então chega ~2,9 s por km depois da luz: perto é quase junto, longe demora
    const km = 0.05 + 4.5 * rnd() ** 1.6;
    const near = 1 - (km - 0.05) / 4.5;
    const delay = km * 2.9;
    // 1 a 3 descargas; cada clarão dura UM quadro (~140 ms) e entre elas volta o escuro
    const strokes = [0];
    for (let i = 0, k = Math.floor(rnd() * 3); i < k; i++) strokes.push(strokes.at(-1) + 0.28 + 0.2 * rnd());
    mem.strike = { t0: t, near, strokes };
    // às vezes vem uma rajada: outro raio logo em seguida e os roncos se somam
    mem.next = t + (rnd() < 0.3 ? 0.7 + 2.5 * rnd() : 6 + 14 * rnd());
    const long = near < 0.4 || rnd() < 0.35; // ronco que demora para ir embora
    return { hue: 220, sat: 0.12, bri: 45 + 55 * near, sfx: { thunder: near, delay, strokes, long } };
  }
  const sk = mem.strike;
  if (sk) {
    const dt = t - sk.t0;
    const last = sk.strokes.at(-1);
    // descargas seguintes: clarão curto
    if (sk.strokes.some((s) => s > 0 && dt >= s && dt < s + 0.12)) return { hue: 220, sat: 0.12, bri: 50 + 40 * sk.near };
    // sem som: depois do último clarão, volta ao azul escuro apagando em ~0,6 s
    const after = dt - last;
    if (!snd && after > 0 && after < 0.6) return { ...dark, bri: dark.bri + (25 * sk.near) * (1 - after / 0.6) };
    if (dt > last + (snd ? 0.2 : 0.6)) mem.strike = null;
  }
  // COM SOM: o brilho azul segue o VOLUME DO TROVÃO (medido no áudio). O
  // clarão branco é só o instante do raio; o resto é um azul que cresce com o
  // ronco e apaga junto com ele. Trovão longe = fraco, então a luz também.
  if (snd?.thunder > 0.02) return { ...dark, bri: dark.bri + bmax * 2.5 * snd.thunder };
  return dark;
}

/** Chama de fogo genérica: matiz entre h1 e h2, brilho tremendo. */
const flame = (t, rnd, h1, h2, bmin, bmax) => ({
  hue: lerp(h1, h2, n1(t * 3)), sat: 1, bri: lerp(bmin, bmax, 0.7 * n2(t * 4) + 0.3 * rnd()),
});

/**
 * LUZ DOS SONS GRAVADOS: cada som solto avisa a luz na hora exata em que toca
 * (já adiantado pelo "atraso da luz"). O efeito passa POR CIMA da cor da cena,
 * sem trocar o padrão dela:
 *  clink  brinde: faísca quente bem curta
 *  growl  rosnado: pulso vermelho escuro que cresce e some junto com o som
 *  steps  passos correndo: a luz escurece como uma sombra passando
 */
const FX = {
  clink: (f, p) => (p < 1 ? { hue: lerp(f.hue, 40, 0.6), sat: f.sat * 0.6, bri: Math.min(100, (f.bri ?? 50) + 30 * (1 - p)) } : f),
  growl: (f, p) => { const k = Math.sin(Math.PI * Math.min(1, p)); return { hue: lerp(f.hue, 0, k), sat: 1, bri: lerp(f.bri ?? 30, 12 + 28 * k, k) }; },
  boom: (f, p) => { const k = Math.exp(-4 * p); return { hue: lerp(f.hue, 28, k), sat: 1, bri: Math.min(100, (f.bri ?? 50) + 60 * k) }; }, // erupção: clarão laranja que apaga devagar
  steps: (f, p) => ({ ...f, bri: Math.max(1, (f.bri ?? 30) * (1 - 0.75 * Math.sin(Math.PI * Math.min(1, p)))) }),
};
const FX_DUR = { clink: 0.15 };
function applyFx(f, mem) {
  if (!f || !mem.fx) return f;
  const now = performance.now();
  mem.fx = mem.fx.filter((x) => now < x.at + x.dur * 1000);
  for (const x of mem.fx) f = FX[x.type]?.(f, (now - x.at) / (x.dur * 1000)) ?? f;
  return f;
}
/** Dá a uma cena a reação aos sons gravados (run + onSound), sem mudar o padrão de cor dela. */
function withFx(run) {
  return {
    run: (t, c) => { const f = run(t, c); c.mem.base = f; return applyFx(f, c.mem); },
    onSound: (ev, { mem }) => {
      if (!FX[ev.type]) return null;
      (mem.fx ??= []).push({ type: ev.type, at: performance.now(), dur: FX_DUR[ev.type] ?? ev.dur ?? 1 });
      return applyFx(mem.base, mem); // já manda o 1º quadro do efeito, sem esperar o próximo tique
    },
  };
}

export const CATEGORIES = [
  { id: 'rpg', name: '🎲 RPG' },
  ...THEME_CATEGORIES,
  { id: 'relax', name: '🧘 Relaxar' },
  { id: 'love', name: '💋 A dois' },
  { id: 'music', name: '🎵 Música' },
  { id: 'weather', name: '🌦️ Climas' },
  { id: 'classic', name: '✨ Clássicas' },
  { id: 'game', name: '🎮 Jogos' },
];

/**
 * Amanhecer: p 0..1 ao longo de 30 min. Começa vermelho quase apagado e vai
 * para um branco quente forte, como o sol nascendo (o brilho cresce ao quadrado
 * porque o olho sente pouco a diferença no começo).
 */
export const SUNRISE_S = 1800;
const sunrise = (t) => {
  const p = Math.min(1, t / SUNRISE_S);
  return { hue: lerp(0, 32, Math.sqrt(p)), sat: lerp(1, 0.45, p * p), bri: 1 + 99 * p * p };
};

/** Luz do dia: [hora, matiz, saturação, brilho]. Branco frio à tarde, âmbar à noite. */
const DAYLIGHT = [[0, 25, 0.95, 25], [6, 30, 0.7, 50], [9, 40, 0.25, 90], [13, 210, 0.06, 100], [17, 35, 0.4, 85], [20, 28, 0.75, 55], [23, 25, 0.95, 30], [24, 25, 0.95, 25]];
const daylight = () => {
  const d = new Date();
  const h = d.getHours() + d.getMinutes() / 60;
  const i = DAYLIGHT.findIndex((r) => r[0] > h);
  const [h0, a0, s0, b0] = DAYLIGHT[i - 1]; const [h1, a1, s1, b1] = DAYLIGHT[i];
  const k = (h - h0) / (h1 - h0);
  const dh = ((a1 - a0 + 540) % 360) - 180;
  return { hue: a0 + dh * k, sat: lerp(s0, s1, k), bri: lerp(b0, b1, k) };
};

/**
 * Luz da tela (tipo Ambilight): lê a tela compartilhada em miniatura (32x18) e
 * tira a cor que domina. Pixels vivos pesam mais que cinza/preto, senão a cor
 * de um jogo escuro viraria sempre "cinza". Ataque rápido, soltura mais lenta.
 */
export class ScreenReader {
  async start() {
    this.stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 15 }, audio: false });
    this.video = Object.assign(document.createElement('video'), { muted: true, playsInline: true, srcObject: this.stream });
    await this.video.play();
    this.cv = Object.assign(document.createElement('canvas'), { width: 32, height: 18 });
    this.cx = this.cv.getContext('2d', { willReadFrequently: true });
    this.out = null;
  }

  read() {
    if (!this.video || this.video.readyState < 2) return this.out;
    this.cx.drawImage(this.video, 0, 0, 32, 18);
    const px = this.cx.getImageData(0, 0, 32, 18).data;
    let r = 0, g = 0, b = 0, w = 0, lum = 0;
    for (let i = 0; i < px.length; i += 4) {
      const R = px[i], G = px[i + 1], B = px[i + 2];
      const mx = Math.max(R, G, B), mn = Math.min(R, G, B);
      const wt = ((mx - mn) / 255) ** 2 * (mx / 255) + 0.01; // vivo e claro pesa mais
      r += R * wt; g += G * wt; b += B * wt; w += wt; lum += mx;
    }
    const hsv = rgbToHsv(r / w, g / w, b / w);
    const bri = Math.max(3, Math.min(100, (lum / (px.length / 4) / 255) * 130));
    const o = this.out;
    if (!o) { this.out = { ...hsv, bri }; return this.out; }
    const dh = ((hsv.hue - o.hue + 540) % 360) - 180;
    const k = bri > o.bri ? 0.7 : 0.3; // clarão na tela aparece na hora; apagar é mais suave
    this.out = { hue: o.hue + dh * 0.5, sat: lerp(o.sat, hsv.sat, 0.5), bri: lerp(o.bri, bri, k) };
    return this.out;
  }

  stop() {
    this.stream?.getTracks().forEach((tr) => tr.stop());
    this.video = null;
  }
}
const rgbToHsv = (r, g, b) => {
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  let h = 0;
  if (d) h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { hue: wrap(h * 60), sat: mx ? Math.min(1, (d / mx) * 1.3) : 0 }; // 1,3: LED fica mais bonito um pouco mais saturado
};

/* ---------- ajudantes das cenas de batida ---------- */
const HOT = [0, 10, 22, 330, 345, 300]; // vermelho, laranja, magenta: paleta "pesada"
const pickOther = (list, cur) => { let h; do h = list[Math.floor(Math.random() * list.length)]; while (h === cur && list.length > 1); return h; };

/**
 * Quão pesada está a música (0 = calma, 1 = pancadaria), pela quantidade de
 * batidas nos últimos 3 s. Rock/eletrônica pesada dão 4+ ataques por segundo;
 * uma balada dá 1 ou 2. Volume não serve, porque o ganho automático deixa
 * tudo "alto".
 */
function heaviness(mem, now, isHit = false) {
  mem.hits = (mem.hits ?? []).filter((x) => now - x < 3000);
  if (isHit) mem.hits.push(now);
  const perSec = mem.hits.length / 3;
  const target = Math.min(1, Math.max(0, (perSec - 1.2) / 3));
  mem.heavy = (mem.heavy ?? 0) * 0.8 + target * 0.2; // suaviza para não alternar a cada batida
  return mem.heavy;
}

/** Brilho que cai depois de cada batida. Pesado: cai rápido até quase apagar. */
function decay(mem, now, heavy) {
  const floor = 3 + 17 * (1 - heavy); // fundo: 3% no pesado, 20% no calmo
  const tau = 70 + 230 * (1 - heavy); // ms: 70 ms no pesado (estalo), 300 ms no calmo (pulso)
  const age = now - (mem.at ?? -1e9);
  if (age > 90) mem.sat = mem.baseSat ?? 1; // o flash branco dura um quadro e a cor volta
  return { sat: mem.sat ?? 1, bri: floor + Math.max(0, (mem.peak ?? 0) - floor) * Math.exp(-age / tau) };
}

export const SCENES = [
  /* ---------------- RPG: ambientação de mesa ---------------- */
  { cat: 'rpg', id: 'tavern', sound: ['tavern'], extras: ['tavern_voices'], name: '🍺 Taverna', ...withFx((t, { rnd }) => flame(t * 0.6, rnd, 22, 38, 45, 80)) },
  { cat: 'rpg', id: 'campfire', sound: ['camp'],  name: '🏕️ Acampamento', run: (t, { rnd }) => flame(t, rnd, 12, 30, 25, 65) },
  {
    cat: 'rpg', id: 'dungeon', sound: ['dungeon'], extras: ['dungeon_creatures'], name: '🗝️ Masmorra',
    // frio e escuro; de vez em quando uma tocha distante "acende"
    ...withFx((t) => {
      const torch = n3(t * 0.4) > 0.75;
      return torch ? { hue: 25, sat: 1, bri: 25 + 15 * n1(t * 5) } : { hue: 195 + 20 * n1(t * 0.3), sat: 0.8, bri: 10 + 10 * n2(t * 0.5) };
    }),
  },
  { cat: 'rpg', id: 'forest', sound: ['woodland'],  name: '🌲 Floresta', run: (t) => ({ hue: 85 + 50 * n1(t * 0.4), sat: 0.9, bri: 35 + 45 * n2(t * 0.8) }) },
  { cat: 'rpg', id: 'swamp', sound: ['swamp'],  name: '🐸 Pântano', run: (t) => ({ hue: 70 + 25 * n1(t * 0.3), sat: 0.85, bri: 15 + 25 * n2(t * 0.4) }) },
  { cat: 'rpg', id: 'storm', name: '⛈️ Tempestade', realTime: true, sound: ['heavyrain', 'wind'], run: (t, c) => storm(t, c, 20) },
  { cat: 'rpg', id: 'battle', sound: ['battle'],  name: '⚔️ Batalha', run: (t) => ({ hue: 20 * n1(t * 2), sat: 1, bri: 40 + 60 * wave(t, 0.7) }) },
  {
    cat: 'rpg', id: 'arcane', sound: ['arcane'], name: '🔮 Magia arcana',
    run: (t, { rnd }) => (rnd() < 0.05
      ? { hue: 280, sat: 0.2, bri: 100 } // faísca
      : { hue: 255 + 60 * n1(t * 0.8), sat: 1, bri: 45 + 45 * n2(t * 1.3) }),
  },
  {
    cat: 'rpg', id: 'necro', sound: ['necro'],  name: '💀 Necromancia',
    run: (t) => (n3(t * 0.25) > 0.8 ? { hue: 285, sat: 1, bri: 30 } : { hue: 105 + 20 * n1(t * 0.5), sat: 1, bri: 12 + 35 * wave(t, 3) }),
  },
  { cat: 'rpg', id: 'dragon', sound: ['dragon'],  name: '🐉 Covil do dragão', run: (t, { rnd }) => ({ ...flame(t, rnd, 0, 22, 20, 60), bri: 15 + 85 * wave(t, 5) ** 2 }) },
  { cat: 'rpg', id: 'ice', sound: ['ice'],  name: '🧊 Caverna de gelo', run: (t) => ({ hue: 180 + 25 * n1(t * 0.5), sat: 0.35 + 0.4 * n2(t * 0.7), bri: 45 + 35 * n3(t * 1.5) }) },
  { cat: 'rpg', id: 'temple', sound: ['temple'], name: '⛪ Templo sagrado', run: (t) => ({ hue: 42 + 8 * n1(t * 0.3), sat: 0.55, bri: 65 + 30 * wave(t, 6) }) },
  { cat: 'rpg', id: 'abyss', sound: ['hell'],  name: '🔥 Inferno', ...withFx((t, { rnd }) => ({ hue: 8 * n1(t * 2), sat: 1, bri: 20 + 70 * wave(t, 2.5) * (0.8 + 0.2 * rnd()) })) },
  { cat: 'rpg', id: 'night', sound: ['nightroad'],  name: '🌙 Noite na estrada', run: (t) => ({ hue: 230 + 10 * n1(t * 0.2), sat: 0.75, bri: 10 + 10 * n2(t * 0.3) }) },

  /* ---------------- Relaxar ---------------- */
  { cat: 'relax', id: 'meditate', sound: ['bowls'], name: '🧘 Meditação', run: (t) => ({ hue: 175 + 15 * wave(t, 30), sat: 0.8, bri: 10 + 50 * wave(t, 10) }) },
  { cat: 'relax', id: 'fireplace', sound: ['hearth'],  name: '🪵 Lareira', run: (t, { rnd }) => flame(t * 0.5, rnd, 15, 32, 30, 60) },
  // chuva: mesmas cores; com som, o brilho faz um pulso lento que segue a energia da chuva
  { cat: 'relax', id: 'rain', sound: ['rain'],  name: '🌧️ Chuva calma', run: (t, { snd }) => ({ hue: 205 + 20 * n1(t * 0.4), sat: 0.7, bri: snd ? 16 + 12 * n2(t * 0.5) + 22 * snd.energy : 20 + 25 * n2(t * 1.2) }) },
  { cat: 'relax', id: 'moon', sound: ['crickets'],  name: '🌕 Luar', run: (t) => ({ hue: 215, sat: 0.3 + 0.1 * n1(t * 0.2), bri: 18 + 8 * n2(t * 0.2) }) },
  { cat: 'relax', id: 'lava', name: '🫧 Lâmpada de lava', run: (t) => ({ hue: wrap(lerp(-60, 40, n1(t * 0.15))), sat: 1, bri: 40 + 30 * n2(t * 0.2) }) },
  { cat: 'relax', id: 'aurora', name: '🌌 Aurora', run: (t) => ({ hue: wrap(130 + 160 * n1(t * 0.35)), sat: 0.85 + 0.15 * n2(t), bri: 45 + 55 * n2(t * 0.5) }) },
  { cat: 'relax', id: 'ocean', sound: ['ocean'],  name: '🌊 Oceano', run: (t) => ({ hue: 185 + 40 * wave(t, 7), sat: 0.75 + 0.25 * wave(t, 3.3), bri: 40 + 60 * wave(t + 1, 5) }) },
  {
    cat: 'relax', id: 'sleep', name: '😴 Dormir (20 min)', realTime: true,
    // âmbar quente que vai apagando em 20 min e desliga a fita no fim
    run: (t) => (t >= 1200 ? { off: true } : { hue: 28, sat: 1, bri: Math.max(3, 40 * (1 - t / 1200)) }),
  },
  { cat: 'relax', id: 'sunrise', name: '🌅 Amanhecer (30 min)', realTime: true, run: sunrise },
  { cat: 'relax', id: 'daylight', name: '☀️ Luz do dia', realTime: true, run: daylight },

  /* ---------------- Jogos ---------------- */
  { cat: 'game', id: 'screen', name: '🖥️ Luz da tela', screen: true, realTime: true, run: (t, { screen }) => screen?.read() ?? null },

  /* ---------------- Climas: som + luz baixa, para dormir ---------------- */
  { cat: 'weather', id: 'w-rain', name: '🌧️ Chuva', sound: ['rain'], run: (t, { snd }) => ({ hue: 215 + 10 * n1(t * 0.2), sat: 0.8, bri: snd ? 5 + 3 * n2(t * 0.3) + 6 * snd.energy : 6 + 6 * n2(t * 0.3) }) },
  { cat: 'weather', id: 'w-storm', name: '⛈️ Tempestade', realTime: true, sound: ['heavyrain', 'wind'], run: (t, c) => storm(t, c, 10) },
  { cat: 'weather', id: 'w-forest', name: '🌳 Floresta', sound: ['forest', 'stream'], run: (t) => ({ hue: 100 + 30 * n1(t * 0.2), sat: 0.8, bri: 8 + 8 * n2(t * 0.3) }) },
  { cat: 'weather', id: 'w-wind', name: '🌬️ Vento', sound: ['wind'], run: (t) => ({ hue: 190, sat: 0.3 + 0.2 * n1(t * 0.2), bri: 6 + 8 * n2(t * 0.15) }) },
  { cat: 'weather', id: 'w-ocean', name: '🌊 Mar', sound: ['ocean'], run: (t) => ({ hue: 195 + 15 * wave(t, 9), sat: 0.8, bri: 5 + 10 * wave(t, 9) }) },
  { cat: 'weather', id: 'w-fire', name: '🔥 Lareira', sound: ['hearth'], run: (t, { rnd }) => flame(t * 0.4, rnd, 15, 30, 6, 18) },
  { cat: 'weather', id: 'w-night', name: '🦗 Noite de grilos', sound: ['crickets', 'wind'], run: (t) => ({ hue: 230, sat: 0.7, bri: 4 + 4 * n1(t * 0.2) }) },
  { cat: 'weather', id: 'w-stream', name: '💧 Riacho', sound: ['stream', 'forest'], run: (t) => ({ hue: 170 + 20 * n1(t * 0.3), sat: 0.7, bri: 6 + 8 * n2(t * 0.5) }) },
  { cat: 'weather', id: 'w-tent', name: '⛺ Chuva na barraca', sound: ['tent', 'wind'], run: (t, { rnd }) => flame(t * 0.3, rnd, 25, 35, 4, 10) },

  /* ---------------- A dois ---------------- */
  { cat: 'love', id: 'romance', name: '🌹 Romance', run: (t) => ({ hue: wrap(-15 + 15 * n1(t * 0.3)), sat: 1, bri: 25 + 30 * wave(t, 6) }) },
  { cat: 'love', id: 'velvet', name: '🍷 Veludo', run: (t) => ({ hue: 310 + 30 * n1(t * 0.25), sat: 1, bri: 20 + 35 * wave(t, 8) }) },
  { cat: 'love', id: 'neon', name: '💗 Neon rosa', run: (t) => ({ hue: lerp(300, 330, wave(t, 5)), sat: 0.9, bri: 55 + 25 * wave(t, 2.5) }) },
  { cat: 'love', id: 'redcandle', name: '🕯️ Vela vermelha', run: (t, { rnd }) => flame(t * 0.7, rnd, 350, 365, 15, 40) },
  {
    cat: 'love', id: 'pulse', name: '💓 Pulsação',
    run: (t) => {
      const p = t % 1.4;
      const beat = p < 0.15 ? 1 : p < 0.3 ? 0.35 : p < 0.45 ? 0.8 : 0.2;
      return { hue: 330, sat: 1, bri: 10 + 50 * beat };
    },
  },
  { cat: 'love', id: 'sunsetlove', name: '🌅 Fim de tarde', run: (t) => ({ hue: wrap(-20 + 50 * wave(t, 20)), sat: 0.9, bri: 30 + 30 * wave(t, 20) }) },

  /* ---------------- Música ---------------- */
  {
    cat: 'music', id: 'mic', name: '🎤 Microfone', audio: 'mic',
    run: (t, { audio }) => (audio ? { hue: audio.hue, sat: 1, bri: 6 + 94 * audio.level } : null),
  },
  {
    cat: 'music', id: 'pcaudio', name: '🔊 Áudio do PC', audio: 'system',
    // o áudio que sai do PC (Spotify, YouTube, jogo...): sincronia exata, sem ruído da sala
    run: (t, { audio }) => (audio ? { hue: audio.hue, sat: 1, bri: 6 + 94 * audio.level } : null),
  },
  {
    cat: 'music', id: 'bass', name: '🥁 Batida (graves)', audio: 'system',
    // cor fixa que troca a cada batida forte; o brilho segue o grave
    run: (t, { audio, mem }) => {
      if (!audio) return null;
      if (audio.beat) mem.hue = wrap((mem.hue ?? 0) + 70 + 40 * Math.random());
      return { hue: mem.hue ?? 0, sat: 1, bri: 5 + 95 * audio.bass };
    },
  },
  {
    cat: 'music', id: 'heavy', name: '🤘 Pesado', audio: 'system',
    // Feita para rock e batida pesada. A luz é EMPURRADA pelas batidas (onBeat,
    // na hora do ataque) e aqui no run só vai apagando. Música pesada: apagado
    // entre as batidas, estouro de luz cheia no bumbo e flash branco na caixa.
    // Trecho calmo: fundo aceso e pulsos suaves, sem estroboscópio.
    onBeat: (ev, { mem }) => {
      const heavy = heaviness(mem, ev.time, true);
      if (ev.type === 'kick') {
        mem.hue = pickOther(HOT, mem.hue);
        mem.sat = mem.baseSat = 1;
      } else {
        if (heavy < 0.45) return null; // caixa só vira flash branco quando o som está pesado
        mem.sat = 0.05;
      }
      mem.peak = 45 + 55 * Math.max(heavy, ev.strength * 0.8);
      mem.at = ev.time;
      return { hue: mem.hue, sat: mem.sat, bri: mem.peak };
    },
    run: (t, { mem }) => {
      const now = performance.now();
      const heavy = heaviness(mem, now);
      return { hue: mem.hue ?? 0, ...decay(mem, now, heavy) };
    },
  },
  {
    cat: 'music', id: 'spotify', name: '🟢 Spotify: batida', audio: 'system', needsSpotify: true,
    // A batida vem do som do PC (o Spotify não fornece mais ritmo pela API).
    // A cada bumbo a cor salta para outra cor da CAPA do álbum que está tocando.
    onBeat: (ev, { mem, palette }) => {
      const heavy = heaviness(mem, ev.time, true);
      if (ev.type !== 'kick') return null;
      const pal = palette?.length ? palette : [{ hue: 140, sat: 1 }, { hue: 280, sat: 1 }, { hue: 200, sat: 1 }];
      mem.i = ((mem.i ?? 0) + 1 + Math.floor(Math.random() * (pal.length - 1 || 1))) % pal.length;
      mem.hue = pal[mem.i].hue;
      mem.sat = mem.baseSat = Math.max(0.6, pal[mem.i].sat);
      mem.peak = 50 + 50 * Math.max(heavy, ev.strength * 0.8);
      mem.at = ev.time;
      return { hue: mem.hue, sat: mem.sat, bri: mem.peak };
    },
    run: (t, { mem, palette }) => {
      const now = performance.now();
      const heavy = heaviness(mem, now);
      if (mem.hue === undefined) { mem.hue = palette?.[0]?.hue ?? 140; mem.sat = 1; }
      return { hue: mem.hue, sat: mem.sat, bri: decay(mem, now, heavy).bri };
    },
  },

  /* ---------------- Clássicas ---------------- */
  { cat: 'classic', id: 'rainbow', name: '🌈 Arco-íris', run: (t) => ({ hue: wrap(t * 40), sat: 1 }) },
  { cat: 'classic', id: 'breathe', name: '🫁 Respirar', run: (t, { base }) => ({ ...base, bri: 8 + 92 * wave(t, 4) }) },
  { cat: 'classic', id: 'candle', name: '🕯️ Vela', run: (t, { rnd }) => ({ hue: 18 + 14 * n1(t * 3), sat: 1, bri: 35 + 50 * n2(t * 4) + 15 * rnd() }) },
  { cat: 'classic', id: 'fire', name: '🔥 Fogo', run: (t, { rnd }) => ({ hue: 5 + 30 * n1(t * 6), sat: 1, bri: 50 + 50 * rnd() }) },
  {
    cat: 'classic', id: 'heart', name: '❤️ Batimento',
    run: (t) => {
      const p = t % 1.2;
      const beat = p < 0.12 ? 1 : p < 0.24 ? 0.2 : p < 0.36 ? 0.8 : 0.08;
      return { hue: 350, sat: 1, bri: 8 + 92 * beat };
    },
  },
  { cat: 'classic', id: 'police', name: '🚨 Polícia', run: (t) => ({ hue: Math.floor(t * 3) % 2 ? 240 : 0, sat: 1, bri: 100 }) },
  { cat: 'classic', id: 'party', name: '🎉 Festa', run: (t) => ({ hue: Math.floor(Math.abs(Math.sin(Math.floor(t * 2.5) * 999)) * 12) * 30, sat: 1, bri: 100 }) },
  ...THEMES,
];

/**
 * Gatilhos de RPG: duram `dur` segundos (tempo real, não muda com a
 * velocidade) e depois a cena anterior continua de onde estava.
 */
export const TRIGGERS = [
  {
    // pisca branco 2x e volta EXATAMENTE para o que estava (restore), sem trocar de cor no meio
    id: 'lightning', name: '⚡ Relâmpago', dur: 0.6, sfx: { thunder: 0.95, delay: 0.15, strokes: [0, 0.28] },
    run: (t) => (t < 0.14 || (t >= 0.28 && t < 0.42) ? { hue: 220, sat: 0.05, bri: 100 } : { restore: true }),
  },
  { id: 'damage', name: '🩸 Dano', dur: 1.2, run: (t) => ({ hue: 0, sat: 1, bri: 100 * (1 - t / 1.2) + 5 }) },
  { id: 'crit', name: '🎯 Crítico!', dur: 1.8, run: (t) => ({ hue: 45, sat: 0.9, bri: Math.floor(t * 6) % 2 ? 15 : 100 }) },
  { id: 'heal', name: '💚 Cura', dur: 2.5, run: (t) => ({ hue: 120, sat: 0.7, bri: 10 + 90 * Math.sin((Math.PI * t) / 2.5) }) },
  { id: 'fireball', name: '☄️ Bola de fogo', dur: 1.6, run: (t) => ({ hue: 25 * (t / 1.6), sat: 1, bri: t < 0.2 ? 100 : 100 * (1 - t / 1.6) + 10 }) },
  { id: 'teleport', name: '🌀 Teleporte', dur: 1.5, run: (t) => ({ hue: wrap(270 + t * 480), sat: 1, bri: 100 * Math.abs(Math.cos(t * 6)) }) },
  { id: 'poison', name: '☠️ Veneno', dur: 2.0, run: (t) => ({ hue: 95, sat: 1, bri: 20 + 60 * wave(t, 0.5) }) },
  { id: 'death', name: '⚰️ Morte', dur: 3.5, run: (t) => ({ hue: 0, sat: 1, bri: Math.max(1, 60 * (1 - t / 2.5)) }) },
];

/* ------------------------------------------------------------------ */
/* Áudio                                                               */
/* ------------------------------------------------------------------ */

/**
 * Lê áudio com a Web Audio API e devolve números simples para as cenas.
 *  source 'mic'    -> microfone (getUserMedia)
 *  source 'system' -> áudio do PC (getDisplayMedia). O Chrome/Edge no
 *    Windows permite compartilhar "Tela inteira" com "Compartilhar áudio do
 *    sistema". Descartamos o vídeo e ficamos só com o som: sincroniza com o
 *    Spotify (ou qualquer coisa tocando) sem ruído da sala.
 *
 * Saída de read():
 *  level 0-1  volume geral (com ganho automático)
 *  bass  0-1  energia dos graves (~40-160 Hz)
 *  beat  bool batida: grave subiu bem acima da média recente
 *  hue   0-300 "tom": centroide espectral (grave = vermelho, agudo = roxo)
 */
export class AudioReader {
  async start(source) {
    // Celular (e o APK) não conseguem capturar o som do aparelho: lá as cenas
    // de batida ouvem pelo microfone, o que funciona bem com a caixa de som perto.
    if (source === 'system' && !navigator.mediaDevices?.getDisplayMedia) source = 'mic';
    if (source === 'system') {
      this.stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true, systemAudio: 'include' });
      this.stream.getVideoTracks().forEach((tr) => tr.stop()); // só queremos o som
      if (!this.stream.getAudioTracks().length) {
        throw new Error('Sem áudio: escolha "Tela inteira" e marque "Compartilhar áudio do sistema"');
      }
    } else {
      this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    }
    this.ac = new AudioContext();
    this.an = this.ac.createAnalyser();
    this.an.fftSize = 2048;
    this.an.smoothingTimeConstant = 0.5;
    const src = this.ac.createMediaStreamSource(this.stream);
    src.connect(this.an);
    this.buf = new Uint8Array(this.an.frequencyBinCount);
    this.peak = 0.05;
    this.bassPeak = 0.05;
    this.bassAvg = 0;

    // DETECTOR DE BATIDAS (bumbo e caixa)
    // Por que separado: as cenas rodam a cada 140 ms, e um bumbo dura uns 30 ms.
    // Olhando só a cada 140 ms, metade das batidas de um rock rápido passava
    // batida. Aqui o som é dividido em duas faixas por filtros e olhado a cada
    // ~12 ms: bumbo = grave (até ~130 Hz), caixa = médio-agudo (~1,8 kHz, onde
    // fica o "estalo" da caixa e quase nada do chimbal). Um "ataque" (onset) é
    // quando a energia da faixa sobe de repente bem acima da média recente.
    this.bands = [
      { type: 'kick', filter: 'lowpass', freq: 130, q: 0.7, gap: 110 },
      { type: 'snare', filter: 'bandpass', freq: 1800, q: 0.9, gap: 120 },
    ].map((b) => {
      const f = this.ac.createBiquadFilter();
      f.type = b.filter; f.frequency.value = b.freq; f.Q.value = b.q;
      const an = this.ac.createAnalyser();
      an.fftSize = 1024; // ~21 ms de janela: pega o ataque sem atrasar
      src.connect(f).connect(an);
      return { ...b, an, buf: new Float32Array(an.fftSize), slow: 0, prev: 0, peak: 1e-4, last: 0 };
    });
    this.kickPending = false;
    this.detectClock = makeClock(12, () => this.detect());
  }

  /** Roda a cada ~12 ms: procura ataques de bumbo e caixa e avisa na hora. */
  detect() {
    const now = performance.now();
    let kickAt = 0;
    for (const b of this.bands) {
      b.an.getFloatTimeDomainData(b.buf);
      let s = 0;
      for (const v of b.buf) s += v * v;
      const e = Math.sqrt(s / b.buf.length); // energia (RMS) da faixa agora
      const rise = e - b.prev;
      b.prev = e;
      b.slow = b.slow * 0.97 + e * 0.03; // média dos últimos ~0,4 s
      b.peak = Math.max(e, b.peak * 0.998, 1e-4); // referência que decai em ~6 s (ganho automático)
      const hit = e > b.slow * 1.4 && rise > 0.1 * b.peak && e > 0.3 * b.peak && now - b.last > b.gap;
      // estalo do bumbo também vaza para o médio: caixa colada num bumbo não conta
      if (!hit || (b.type === 'snare' && now - kickAt < 40)) continue;
      b.last = now;
      if (b.type === 'kick') { kickAt = now; this.kickPending = true; }
      this.onOnset?.({ type: b.type, strength: Math.min(1, e / b.peak), time: now });
    }
  }

  read() {
    if (!this.an) return null;
    this.an.getByteFrequencyData(this.buf);
    const hzPerBin = this.ac.sampleRate / this.an.fftSize;
    const n = Math.floor(8000 / hzPerBin); // até 8 kHz
    let sum = 0; let weighted = 0; let bass = 0;
    const b0 = Math.ceil(40 / hzPerBin); const b1 = Math.floor(160 / hzPerBin);
    for (let i = 1; i < n; i++) {
      sum += this.buf[i];
      weighted += this.buf[i] * i;
      if (i >= b0 && i <= b1) bass += this.buf[i];
    }
    const avg = sum / n / 255;
    const bassNow = bass / (b1 - b0 + 1) / 255;
    // ganho automático: compara com o pico recente, que decai devagar
    this.peak = Math.max(avg, this.peak * 0.995, 0.02);
    this.bassPeak = Math.max(bassNow, this.bassPeak * 0.99, 0.03);
    // batida: bumbo detectado desde a última leitura (ou o método antigo, por média)
    const beat = this.kickPending || (bassNow > this.bassAvg * 1.35 && bassNow > 0.25 * this.bassPeak);
    this.kickPending = false;
    this.bassAvg = this.bassAvg * 0.85 + bassNow * 0.15;
    const centroid = sum ? weighted / sum / n : 0;
    return {
      level: Math.min(1, (avg / this.peak) ** 1.5),
      bass: Math.min(1, (bassNow / this.bassPeak) ** 2),
      beat,
      hue: Math.min(300, centroid * 1000),
    };
  }

  stop() {
    this.detectClock?.stop();
    this.onOnset = null;
    this.stream?.getTracks().forEach((tr) => tr.stop());
    this.ac?.close();
    this.an = null;
  }
}

const FADE_S = 2.5;
/** Mistura dois quadros (k 0..1), girando a cor pelo caminho mais curto da roda. */
const blend = (a, b, k, bri = 100) => {
  const e = k * k * (3 - 2 * k); // começa e termina devagar
  const dh = ((b.hue - a.hue + 540) % 360) - 180;
  return { hue: a.hue + dh * e, sat: lerp(a.sat, b.sat, e), bri: lerp(a.bri ?? bri, b.bri ?? bri, e) };
};

/** Garante faixas válidas: cenas podem passar um pouco do limite nas contas. */
const normalize = (f) => ({
  hue: wrap(f.hue),
  sat: Math.min(1, Math.max(0, f.sat)),
  ...(f.bri === undefined ? {} : { bri: Math.min(100, Math.max(1, f.bri)) }),
});

/* ------------------------------------------------------------------ */
/* Motor                                                               */
/* ------------------------------------------------------------------ */

export class SceneRunner {
  /** @param {(frame:{hue,sat,bri?,off?}) => void} output */
  constructor(output) {
    // guarda o último quadro mandado: é de onde parte a troca suave da próxima cena
    this.output = (f) => { if (!f.off) this.lastOut = f; output(f); };
    this.timer = null;
    this.current = null;
    this.speed = 1;
    this.audio = null;
    this.audioSource = null;
    this.palette = null; // preenchido pelo módulo do Spotify
    this.trigger = null;
    this.themeOpts = { speed: 1, level: 1, events: 1 }; // o app troca pelos sliders dos temas
  }

  async start(scene, getBase) {
    const from = this.current && !this.idle ? this.lastOut : null; // havia cena: troca suave
    this.stop();
    const want = scene.audio === 'system-optional' ? null : scene.audio;
    if (want) await this.ensureAudio(want); // pode lançar erro (permissão negada)
    if (scene.screen && !this.screen) { // pede para compartilhar a tela (só a imagem)
      const s = new ScreenReader();
      await s.start();
      this.screen = s;
    }
    this.current = scene;
    this.idle = false;
    this.lastFrame = null;
    const mem = {};
    this.mem = mem;
    if (this.audio) this.audio.onOnset = (ev) => this.onset(ev);
    let t = 0;
    let last = performance.now();
    const t0 = last;
    const fadeS = scene.fade ?? FADE_S;
    this.timer = makeClock(scene.tick ?? TICK_MS, () => {
      const now = performance.now();
      const dt = (now - last) / 1000;
      last = now;
      const opt = this.themeOpts; // temas: velocidade, intensidade e eventos têm sliders próprios
      t += dt * (scene.realTime ? 1 : scene.themed ? opt.speed : this.speed);
      const audio = this.audio?.read() ?? null;
      let frame;
      if (this.trigger) {
        // avalia ANTES de avançar o tempo: o 1º quadro do gatilho é o instante 0
        frame = this.trigger.def.run(this.trigger.t);
        this.trigger.t += dt;
        // "restore": repete o último quadro da cena (ou a cor fixa), para o gatilho
        // piscar por cima sem mudar a cor de fundo
        if (frame?.restore) frame = { bri: this.defaultBri?.(), ...(this.lastFrame ?? this.idleBase?.()) };
        if (this.trigger.t >= this.trigger.def.dur) {
          this.trigger = null;
          this.onTriggerEnd?.(); // o app devolve o brilho do slider
          if (this.idle) { this.stop(); return; } // não havia cena: volta à cor fixa
        }
      } else {
        const snd = this.soundState?.() ?? null; // { energy, thunder } quando o som ambiente toca
        frame = scene.run(t, { base: getBase(), rnd: Math.random, audio, palette: this.palette, mem, snd, screen: this.screen, opt, level: opt.level });
        if (frame && scene.themed && frame.bri !== undefined) frame = { ...frame, bri: frame.bri * opt.level };
        if (frame && !frame.off) this.lastFrame = { ...frame, sfx: undefined };
      }
      if (frame?.sfx) this.onSfx?.(frame.sfx);
      // TROCA SUAVE: nos primeiros FADE_S a luz desliza da cena anterior para a
      // nova (cenas de música não, para a batida já sair certa)
      const k = (now - t0) / 1000 / fadeS;
      if (frame && !frame.off && from && k < 1 && !this.trigger && !scene.audio) frame = blend(from, normalize(frame), k, this.defaultBri?.());
      if (frame) this.output(frame.off ? frame : normalize(frame));
    });
  }

  /**
   * Um ataque (bumbo/caixa) chegou. Cenas com onBeat respondem NA HORA, sem
   * esperar o próximo quadro de 140 ms: é isso que deixa a luz "na batida".
   */
  onset(ev) {
    const scene = this.current;
    if (!this.timer || this.trigger || !scene?.onBeat) return;
    const frame = scene.onBeat(ev, { mem: this.mem, palette: this.palette });
    if (!frame) return;
    this.lastFrame = frame;
    this.output(normalize(frame));
  }

  /**
   * Um evento do SOM chegou (gota na masmorra, estalo da lareira...). Ele já
   * vem adiantado pelo "atraso da luz", então é só mandar o quadro agora.
   */
  soundEvent(ev) {
    const scene = this.current;
    if (!this.timer || this.trigger || !scene?.onSound) return;
    const frame = scene.onSound(ev, { mem: this.mem, snd: this.soundState?.() ?? null });
    if (!frame) return;
    this.lastFrame = frame;
    this.output(normalize(frame));
  }

  /** Liga a fonte de áudio (reaproveita se já for a mesma). */
  async ensureAudio(source) {
    if (this.audio && this.audioSource === source) return;
    this.stopAudio();
    const a = new AudioReader();
    await a.start(source);
    this.audio = a;
    this.audioSource = source;
  }

  stopAudio() {
    this.audio?.stop();
    this.audio = null;
    this.audioSource = null;
  }

  /**
   * Dispara um gatilho por cima da cena atual. Se nenhuma cena estiver
   * rodando, liga o motor com uma cena "parada" só para tocar o gatilho.
   */
  fire(def) {
    if (def.sfx) this.onSfx?.(def.sfx);
    if (!this.timer) {
      this.start({ id: 'idle', run: () => null }, () => ({}));
      this.idle = true;
    }
    this.trigger = { def, t: 0 };
  }

  stop() {
    this.timer?.stop();
    this.timer = null;
    this.current = null;
    this.trigger = null;
    this.idle = false;
    this.screen?.stop(); // a tela compartilhada só fica ligada enquanto a cena dela roda
    this.screen = null;
    // O áudio do PC fica ligado entre cenas de música (evita pedir a tela de novo),
    // mas o microfone é desligado sempre: privacidade.
    if (this.audioSource === 'mic') this.stopAudio();
  }
}

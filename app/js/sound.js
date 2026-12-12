/**
 * sound.js: sons ambientes gerados na hora com a Web Audio API (v2).
 *
 * POR QUE GERAR EM VEZ DE USAR ARQUIVOS MP3
 * Nenhum arquivo nem licença, e nunca repete igual: cada gota, onda e
 * trovão é sorteado. Quase todo som da natureza é RUÍDO passando por
 * FILTROS, com volume e filtro mudando ao longo do tempo.
 *
 * O QUE DEIXA O SOM REALISTA (o que mudou da v1, que soava "xoxa")
 * 1. Estéreo: cada gota, pássaro e grilo nasce num ponto diferente da
 *    esquerda para a direita (StereoPannerNode). Som mono parece "falso".
 * 2. Reverberação: um ConvolverNode com uma "resposta de sala" gerada por
 *    código dá espaço e distância. Sem isso tudo parece colado no ouvido.
 * 3. Variação aleatória em vez de senoides: na v1 o vento subia e descia
 *    como um relógio. Agora os parâmetros "passeiam" para valores
 *    sorteados em tempos sorteados (função wander).
 * 4. Eventos de verdade: o mar são ondas individuais (sobe, quebra, espuma,
 *    recua); o riacho são milhares de bolhas (tom que sobe rápido, que é
 *    como uma bolha soa de fato); o trovão é só ronco (sem estalo, a pedido).
 * 5. Limitador no fim: o trovão pode ser bem alto sem estourar a caixa.
 *
 * RUÍDOS
 * branco = todas as frequências iguais (chiado); rosa = cai 3 dB por oitava
 * (soa "natural", como chuva e cachoeira); marrom = bem grave (trovão, mar).
 *
 * AGENDAMENTO COM ANTECEDÊNCIA
 * Eventos são marcados no relógio do AudioContext até 3 s à frente. Com a
 * janela minimizada o setInterval roda só 1x/s, mas o som já agendado toca
 * no tempo certo.
 */

import { makeClock } from './clock.js';

const LOOKAHEAD = 3;
const rand = (a, b) => a + Math.random() * (b - a);
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

export const SOUNDS = {
  rain: 'Chuva', heavyrain: 'Chuva forte', tent: 'Chuva na lona', thunder: 'Trovões distantes',
  wind: 'Vento', forest: 'Floresta', ocean: 'Mar', fire: 'Fogo', crickets: 'Grilos',
  stream: 'Riacho', drips: 'Gotas (caverna)', rumble: 'Ronco grave',
  tavern: 'Taverna', camp: 'Acampamento', dungeon: 'Masmorra', woodland: 'Floresta (pica-pau)',
  swamp: 'Pântano', battle: 'Batalha', arcane: 'Magia', necro: 'Necromancia', dragon: 'Covil do dragão',
  ice: 'Caverna de gelo', temple: 'Templo', hell: 'Inferno', nightroad: 'Noite na estrada',
  hearth: 'Lareira', bowls: 'Tigelas tibetanas',
  tavern_voices: 'Taverna: vozes', dungeon_creatures: 'Masmorra: criaturas',
};

/**
 * Ajuste fino de volume por ambiente. Medi o volume médio (RMS) de cada um
 * no navegador: iam de -36 dB (tigelas) a -18 dB (batalha). Sem isto, trocar
 * de cena dava saltos de volume. Os números puxam todos para perto de -28 dB.
 */
const LEVEL = { battle: 0.45, hell: 1, swamp: 1.6, woodland: 1.4, nightroad: 1.8, bowls: 2, temple: 1.2, dungeon: 1.2 };

/**
 * MIXER POR CAMADA: o volume de cada parte de cada som, num lugar só.
 * 1 = normal, 0 = desligado, 2 = dobro. Para ajustar sem mexer no código,
 * salve no navegador, por exemplo no console (F12):
 *   localStorage.setItem('sound-mix', JSON.stringify({ rain: { drops: 0.5 } }))
 * e recarregue. O que estiver salvo vence o valor daqui.
 */
export const MIX = {
  rain: { rec: 1, synth: 0.15, body: 1, drizzle: 1, drops: 1, leaves: 1, rumble: 1 }, // rec = gravação; synth = quanto da síntese fica por baixo dela
  wind: { rec: 1, breeze: 1, gusts: 1, howl: 1 },
  thunder: { level: 1, rec: 1 },
  tavern: { fire: 1, synthfire: 0.25, lute: 1, clinks: 1, bells: 1, creaks: 1, synthcreaks: 1, mugdrop: 1, steps: 1, crowd: 1, laughs: 1, chairs: 1 }, // crowd/laughs/chairs = camada Vozes
  hell: { inferno: 1, synthfire: 1, wind: 1, rumble: 1, drone: 1, flares: 1, lava: 1, steam: 1, eruptions: 1, beasts: 1, chains: 1 },
  dungeon: { drips: 1, synthdrips: 0.25, wind: 1, drone: 1, chains: 1, synthchains: 1, door: 1, echosteps: 1, growls: 1, run: 1, murmurs: 1 }, // growls/run/murmurs = camada Criaturas
};
// Sons antigos (sintetizados) que agora têm versão gravada: continuam no painel, mas começam desligados
const MIX_OFF_DEFAULT = new Set(['tavern.bells', 'tavern.synthcreaks', 'dungeon.synthchains']);

/**
 * PAINEL DE SOM: o que aparece na tela para cada camada, na ordem. Cada item
 * tem liga/desliga e volume (0 a 200%). O que você muda fica salvo neste
 * navegador ('sound-mix') e vence o valor do MIX.
 */
export const PANEL = {
  rain: [['rain', 'rec', '🌧️ Chuva gravada'], ['rain', 'synth', '🌫️ Chuva sintetizada (por baixo)'], ['rain', 'drops', '💧 Gotas em poça e telhado'], ['rain', 'leaves', '🍃 Gotas pesadas em folhas'], ['rain', 'rumble', '〰️ Ronco distante']],
  heavyrain: [['rain', 'rec', '🌧️ Chuva forte gravada'], ['rain', 'synth', '🌫️ Chuva sintetizada (por baixo)'], ['rain', 'drops', '💧 Gotas em poça e telhado'], ['rain', 'leaves', '🍃 Gotas pesadas em folhas'], ['rain', 'rumble', '〰️ Ronco distante'], ['thunder', 'rec', '⚡ Trovão gravado'], ['thunder', 'level', '⚡ Trovão sintetizado']],
  wind: [['wind', 'rec', '🌬️ Uivo gravado'], ['wind', 'breeze', '🍃 Brisa'], ['wind', 'gusts', '💨 Rajadas'], ['wind', 'howl', '🎐 Assobio das rajadas']],
  tavern: [['tavern', 'fire', '🔥 Lareira gravada'], ['tavern', 'synthfire', '🔥 Fogo sintetizado'], ['tavern', 'lute', '🪕 Alaúde'], ['tavern', 'clinks', '🍻 Copos e canecas (gravados)'], ['tavern', 'bells', '🔔 Canecas sintetizadas'], ['tavern', 'creaks', '🪵 Madeira rangendo (gravada)'], ['tavern', 'synthcreaks', '🪵 Rangido sintetizado'], ['tavern', 'mugdrop', '🍺 Caneca batendo na mesa'], ['tavern', 'steps', '👣 Passos no assoalho']],
  tavern_voices: [['tavern', 'crowd', '🗣️ Burburinho'], ['tavern', 'laughs', '😂 Risadas'], ['tavern', 'chairs', '🪑 Cadeiras arrastando']],
  dungeon: [['dungeon', 'drips', '💧 Gotas gravadas'], ['dungeon', 'synthdrips', '💧 Gotas sintetizadas'], ['dungeon', 'wind', '🌬️ Vento baixo'], ['dungeon', 'drone', '〰️ Zumbido grave'], ['dungeon', 'chains', '⛓️ Correntes (gravadas)'], ['dungeon', 'synthchains', '⛓️ Correntes sintetizadas'], ['dungeon', 'door', '🚪 Porta rangendo'], ['dungeon', 'echosteps', '👣 Passos ecoando']],
  hell: [['hell', 'inferno', '🔥 Muralha de fogo (gravada)'], ['hell', 'synthfire', '🔥 Estalos de fogo'], ['hell', 'flares', '🌋 Labaredas subindo'], ['hell', 'lava', '🫧 Lava borbulhando'], ['hell', 'steam', '♨️ Vapor nas fendas'], ['hell', 'eruptions', '💥 Erupções ao longe'], ['hell', 'beasts', '👹 Feras rosnando'], ['hell', 'chains', '⛓️ Correntes e grilhões'], ['hell', 'wind', '🌬️ Vento do abismo'], ['hell', 'rumble', '〰️ Ronco da terra'], ['hell', 'drone', '🎻 Zumbido dissonante']],
  dungeon_creatures: [['dungeon', 'growls', '🐺 Rosnados'], ['dungeon', 'run', '🏃 Passos correndo'], ['dungeon', 'murmurs', '👥 Murmúrios ao longe']],
};

let MIX_SAVED = {};
try { MIX_SAVED = JSON.parse(localStorage.getItem('sound-mix') || '{}'); } catch { /* ignora */ }
/** Liga/desliga e volume salvos de um item do painel. */
export function mixGet(group, key) {
  const s = MIX_SAVED[group]?.[key];
  const on = typeof s === 'object' ? s.on : !MIX_OFF_DEFAULT.has(`${group}.${key}`);
  const vol = typeof s === 'object' ? s.vol : (typeof s === 'number' ? s : MIX[group]?.[key] ?? 1);
  return { on, vol, def: MIX[group]?.[key] ?? 1 };
}
export function mixSet(group, key, { on, vol }) {
  (MIX_SAVED[group] ??= {})[key] = { on, vol };
  localStorage.setItem('sound-mix', JSON.stringify(MIX_SAVED));
}
const mix = (group, key) => { const m = mixGet(group, key); return m.on ? m.vol : 0; };

/**
 * MEDIDOR DE ENERGIA (o som comandando o brilho)
 * Ataque rápido: quando o som cresce (gota pesada, trovão), a luz acompanha
 * em ~30 ms. Release lento: quando o som cai, a luz apaga em ~0,7 s. É assim
 * que os medidores de VU e os compressores funcionam, e é o que deixa a luz
 * viva sem "piscar nervosa" a cada gotinha.
 */
const ATTACK_MS = 30;
const RELEASE_MS = 700;
const PEAK_MEMORY_MS = 120000; // referência de "volume máximo" lembra ~2 min

/** Prepara uma gravação: corta silêncio, normaliza volume e calcula o envelope (ver sampleBuf). */
const TARGET_RMS = 0.15;
const ENV_STEP = 0.02; // s
export function prepareSample(ac, b) {
  const sr = b.sampleRate; const step = Math.round(sr * ENV_STEP);
  const chans = [...Array(b.numberOfChannels)].map((_, c) => b.getChannelData(c));
  const frames = Math.floor(b.length / step);
  const rms = new Float32Array(frames);
  let peak = 0;
  for (let f = 0; f < frames; f++) {
    let s = 0;
    for (const d of chans) for (let i = f * step; i < (f + 1) * step; i++) { s += d[i] * d[i]; peak = Math.max(peak, Math.abs(d[i])); }
    rms[f] = Math.sqrt(s / (step * chans.length));
  }
  const loud = Math.max(...rms, 1e-6);
  // silêncio = abaixo de -45 dB do trecho mais alto
  let a = 0; let z = frames - 1;
  while (a < z && rms[a] < loud * 0.0056) a++;
  while (z > a && rms[z] < loud * 0.0056) z--;
  const act = [...rms.slice(a, z + 1)].filter((v) => v > loud * 0.1);
  const actRms = Math.sqrt(act.reduce((s, v) => s + v * v, 0) / Math.max(1, act.length)) || loud;
  const gain = Math.min(TARGET_RMS / actRms, 0.95 / Math.max(peak, 1e-6));
  const len = (z - a + 1) * step;
  const out = ac.createBuffer(b.numberOfChannels, len, sr);
  const fade = Math.min(len >> 1, Math.round(sr * 0.01)); // 10 ms nas pontas: sem estalo no corte
  chans.forEach((d, c) => {
    const o = out.getChannelData(c);
    for (let i = 0; i < len; i++) o[i] = d[a * step + i] * gain * Math.min(1, i / fade, (len - 1 - i) / fade);
  });
  const env = rms.slice(a, z + 1).map((v) => v * gain);
  // ATAQUES (onde um som começa: um brinde, um passo, um rosnado). Servem para
  // tocar só um pedaço de um arquivo que tem vários sons seguidos.
  const onsets = [];
  for (let f = 3; f < env.length - 5; f++) {
    const before = (env[f - 1] + env[f - 2] + env[f - 3]) / 3;
    if (env[f] > before * 3 && env[f] > TARGET_RMS * 0.3 && (!onsets.length || f - onsets.at(-1) / ENV_STEP > 15)) onsets.push(f * ENV_STEP);
  }
  return { buf: out, env, onsets };
}

/** Distorção (WaveShaper): "raspa" a voz, deixando rouca/monstruosa. */
function distortionCurve(amount) {
  const n = 1024; const c = new Float32Array(n);
  for (let i = 0; i < n; i++) { const x = (i / n) * 2 - 1; c[i] = ((1 + amount) * x) / (1 + amount * Math.abs(x)); }
  return c;
}

export class SoundEngine {
  constructor() {
    this.ac = null;
    this.layers = new Map();
    this.volume = 0.8;
    this.build = null; // camada sendo montada (coleta fontes e tarefas)
    this.lightDelay = 80; // ms que a fita leva para mostrar um comando (Bluetooth)
    this.energy = 0; // 0-1: volume do ambiente, suavizado (ataque rápido, release lento)
    this.thunderLevel = 0; // 0-1: volume do trovão agora (para o clarão apagar junto)
    this.onLight = null; // (evento) => void: som avisando a luz
    this.lightQueue = [];
  }

  /* ================= infraestrutura ================= */

  /** O navegador só libera áudio depois de um clique: chamamos isto num clique. */
  ensure() {
    if (this.ac) { this.ac.resume(); return; }
    const ac = new AudioContext();
    this.ac = ac;
    // limitador: segura picos (trovão perto) para não distorcer
    const lim = ac.createDynamicsCompressor();
    lim.threshold.value = -6; lim.knee.value = 4; lim.ratio.value = 12;
    lim.attack.value = 0.003; lim.release.value = 0.25;
    lim.connect(ac.destination);
    this.master = ac.createGain();
    this.master.gain.value = this.volume;
    this.master.connect(lim);
    // Tudo do ambiente passa por mixBus ANTES do volume do usuário: assim o
    // medidor de energia (e a luz) não muda quando você mexe no volume.
    this.mixBus = ac.createGain();
    this.mixBus.connect(this.master);
    // o trovão tem barramento próprio: o clarão segue SÓ o trovão
    this.thunderBus = ac.createGain();
    this.thunderBus.connect(this.master);
    // trovão gravado: fora do medidor ao vivo; a luz usa o envelope calculado (sabe o futuro)
    this.thunderRecBus = ac.createGain();
    this.thunderRecBus.connect(this.master);
    this.thunderEnvs = [];
    // reverberação gerada: ruído estéreo com decaimento exponencial (~3 s)
    this.reverb = ac.createConvolver();
    this.reverb.buffer = this.impulse(3.2, 2.6);
    this.reverb.connect(this.mixBus);
    this.globalRev = ac.createGain(); // envio de reverb para eventos fora de camada (trovão)
    this.globalRev.connect(this.reverb);
    this.buf = { white: this.noiseBuffer('white'), pink: this.noiseBuffer('pink'), brown: this.noiseBuffer('brown') };
    this.sched = setInterval(() => this.tick(), 250);
    // medidores: AnalyserNode só "escuta", não altera o som
    this.anMix = ac.createAnalyser(); this.anMix.fftSize = 1024; this.mixBus.connect(this.anMix);
    this.anThunder = ac.createAnalyser(); this.anThunder.fftSize = 1024; this.thunderBus.connect(this.anThunder);
    this.mBuf = new Float32Array(1024);
    this.env = 0; this.envPeak = 0.02; this.thEnv = 0;
    this.meterClock = makeClock(20, () => this.meter());
  }

  /** Volume (RMS) do que passa por um medidor agora. */
  rms(an) {
    an.getFloatTimeDomainData(this.mBuf);
    let s = 0;
    for (const v of this.mBuf) s += v * v;
    return Math.sqrt(s / this.mBuf.length);
  }

  /** Roda a cada 20 ms: mede a energia e dispara os eventos de luz na hora. */
  meter() {
    const now = performance.now();
    const dt = Math.min(200, now - (this.lastMeter ?? now)) || 20;
    this.lastMeter = now;
    // seguidor de envelope: sobe rápido, desce devagar
    const e = this.rms(this.anMix);
    this.env += (e - this.env) * (1 - Math.exp(-dt / (e > this.env ? ATTACK_MS : RELEASE_MS)));
    // normaliza pelo "mais alto recente", para a cena usar 0-1 em qualquer volume
    this.envPeak = Math.max(this.env, this.envPeak * Math.exp(-dt / PEAK_MEMORY_MS), 0.02);
    this.energy = this.env / this.envPeak;
    // trovão: aqui o volume absoluto importa (trovão longe = clarão fraco)
    const th = this.rms(this.anThunder);
    this.thEnv += (th - this.thEnv) * (1 - Math.exp(-dt / (th > this.thEnv ? 20 : 250)));
    // trovão gravado: lê o envelope lightDelay ms À FRENTE, para a luz chegar junto com o som
    const lat = this.ac.outputLatency || this.ac.baseLatency || 0;
    const ahead = this.ac.currentTime + this.lightDelay / 1000 - lat;
    let rec = 0;
    this.thunderEnvs = this.thunderEnvs.filter((x) => {
      const i = Math.floor(((ahead - x.t0) * x.rate) / ENV_STEP);
      if (i >= x.env.length) return false;
      if (i >= 0) rec = Math.max(rec, (x.env[i] * x.vol) / TARGET_RMS);
      return true;
    });
    this.thunderLevel = Math.min(1, Math.max(this.thEnv / 0.65, rec)); // 0,65 = trovão sintetizado bem em cima de você
    // eventos de luz: saem lightDelay ms ANTES do som, para chegarem juntos
    const q = this.lightQueue;
    while (q.length && q[0].at - this.lightDelay <= now) this.onLight?.(q.shift().ev);
  }

  /**
   * Um som agendado avisa a luz. Como agendamos o som até 3 s à frente,
   * sabemos o FUTURO: a luz é mandada antes, descontando o atraso do
   * Bluetooth (lightDelay) e o atraso da placa de som (outputLatency).
   */
  emitLight(audioTime, ev) {
    const lat = this.ac.outputLatency || this.ac.baseLatency || 0;
    const at = performance.now() + (audioTime - this.ac.currentTime + lat) * 1000;
    const q = this.lightQueue;
    let i = q.length;
    while (i > 0 && q[i - 1].at > at) i--;
    q.splice(i, 0, { at, ev });
  }

  noiseBuffer(kind) {
    // 10 s (antes 6): com o início sorteado e a velocidade variando um pouco,
    // o ouvido não acha o ponto em que a fita recomeça
    const len = this.ac.sampleRate * 10;
    const buf = this.ac.createBuffer(2, len, this.ac.sampleRate); // estéreo: canais independentes
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      let b0 = 0; let b1 = 0; let b2 = 0; let last = 0;
      for (let i = 0; i < len; i++) {
        const w = Math.random() * 2 - 1;
        if (kind === 'white') d[i] = w;
        else if (kind === 'pink') { // filtro de Paul Kellet (aproximação clássica de ruído rosa)
          b0 = 0.99765 * b0 + w * 0.099046; b1 = 0.963 * b1 + w * 0.2965164; b2 = 0.57 * b2 + w * 1.0526913;
          d[i] = (b0 + b1 + b2 + w * 0.1848) * 0.22;
        } else { last = (last + 0.02 * w) / 1.02; d[i] = last * 3.5; } // marrom: branco integrado
      }
    }
    return buf;
  }

  /** "Resposta de sala" para a reverberação: ruído que decai. */
  impulse(seconds, decay) {
    const rate = this.ac.sampleRate;
    const len = rate * seconds;
    const buf = this.ac.createBuffer(2, len, rate);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len) ** decay;
    }
    return buf;
  }

  /** Fonte de ruído em loop começando num ponto sorteado. */
  noise(kind, when = 0, dur) {
    const s = this.ac.createBufferSource();
    s.buffer = this.buf[kind];
    s.loop = dur === undefined;
    if (s.loop) s.playbackRate.value = rand(0.96, 1.04); // cada cópia em loop numa velocidade
    s.start(when || this.ac.currentTime, rand(0, 9.5), dur);
    if (dur === undefined) this.build?.nodes.push(s);
    return s;
  }

  filt(type, freq, q = 0.7) {
    const f = this.ac.createBiquadFilter();
    f.type = type; f.frequency.value = freq; f.Q.value = q;
    return f;
  }

  amp(v) { const g = this.ac.createGain(); g.gain.value = v; return g; }

  /**
   * Saída posicionada: pan -1 (esquerda) a 1 (direita) e quanto vai para a
   * reverberação (rev 0..1). Tudo da camada passa pelo `bus` dela.
   */
  place(bus, pan = 0, rev = 0.2) {
    const p = this.ac.createStereoPanner();
    p.pan.value = pan;
    p.connect(bus);
    if (rev > 0) { const s = this.amp(rev); p.connect(s).connect(this.build?.revIn ?? this.globalRev); }
    return p;
  }

  /**
   * Faz um parâmetro "passear" entre min e max, mudando para um valor
   * sorteado a cada dt sorteado, de forma suave. É o que tira o jeito de
   * máquina das variações.
   */
  wander(param, min, max, dtMin, dtMax) {
    this.task((t) => {
      const dt = rand(dtMin, dtMax);
      param.setTargetAtTime(rand(min, max), t, dt / 3);
      return t + dt;
    });
  }

  /** Registra uma tarefa agendada da camada em construção. */
  task(fn) { this.build.tasks.push({ fn, next: this.ac.currentTime }); }

  /* ================= gravações reais (sounds/, lista em sounds/sounds.json) ================= */

  /**
   * Baixa e prepara uma gravação UMA vez (só quando a cena que usa abre):
   *  - corta o silêncio do começo e do fim;
   *  - normaliza: todas ficam com o mesmo volume "ativo" (RMS das partes com
   *    som), sem deixar o pico passar de ~0,95;
   *  - calcula o ENVELOPE (volume a cada 20 ms), para a luz poder seguir o som
   *    sabendo o futuro (e descontar o atraso do Bluetooth).
   * Se o arquivo faltar ou falhar, `buf` fica null e quem chamou segue com a síntese.
   */
  sampleBuf(key) {
    this.samples ??= new Map();
    if (this.samples.has(key)) return this.samples.get(key);
    const entry = { buf: null, env: null };
    this.manifest ??= fetch('sounds/sounds.json').then((r) => r.json()).catch(() => ({}));
    entry.ready = this.manifest
      .then((m) => fetch(`sounds/${m[key]?.file ?? `${key}.mp3`}`))
      .then((r) => { if (!r.ok) throw new Error(r.status); return r.arrayBuffer(); })
      .then((a) => this.ac.decodeAudioData(a))
      .then((b) => Object.assign(entry, prepareSample(this.ac, b)))
      .catch(() => {});
    this.samples.set(key, entry);
    return entry;
  }

  /**
   * Base contínua com uma gravação: trechos sorteados de 20-40 s que se
   * cruzam em 2,5 s. Não tem "emenda de loop" e nunca repete na mesma ordem.
   * onReady() avisa quando a gravação entrou (para baixar a síntese de reserva).
   */
  sampleBed(dest, keys, vol = 1, onReady = null) {
    const list = [].concat(keys).map((k) => this.sampleBuf(k));
    const XF = 2.5;
    let started = false;
    this.task((t) => {
      const ready = list.filter((e) => e.buf);
      if (!ready.length) return t + 0.5; // ainda baixando: tenta de novo
      const e = pick(ready);
      const d = e.buf.duration;
      const len = Math.min(d - 0.1, rand(20, 40));
      const off = rand(0, Math.max(0, d - len));
      const s = this.ac.createBufferSource();
      s.buffer = e.buf;
      s.playbackRate.value = rand(0.97, 1.03);
      const g = this.amp(0);
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(vol, t + XF);
      g.gain.setValueAtTime(vol, t + len - XF);
      g.gain.linearRampToValueAtTime(0, t + len);
      s.connect(g).connect(dest);
      s.start(t, off, len);
      if (!started) { started = true; onReady?.(t); }
      return t + len - XF;
    });
  }

  /**
   * Toca SÓ UM PEDAÇO de uma gravação, começando num ataque sorteado (um
   * brinde de um arquivo com vários brindes, um passo, um rosnado). Até
   * `max` s, com fade no fim. Devolve a duração tocada (0 = não carregou).
   */
  slice(dest, keys, t, { max = 1.5, vol = 1, rate = 1, light = null } = {}) {
    const e = this.sampleBuf(pick([].concat(keys)));
    if (!e.buf) return 0;
    const at = e.onsets.length ? pick(e.onsets) : rand(0, Math.max(0, e.buf.duration - max));
    const off = Math.max(0, at - 0.01);
    const len = Math.min(max, e.buf.duration - off);
    const s = this.ac.createBufferSource();
    s.buffer = e.buf; s.playbackRate.value = rate;
    const g = this.amp(0);
    g.gain.setValueAtTime(vol, t);
    g.gain.setValueAtTime(vol, t + len * 0.7 / rate);
    g.gain.linearRampToValueAtTime(0, t + len / rate);
    s.connect(g).connect(dest);
    s.start(t, off, len + 0.05);
    if (light) this.emitLight(t, { ...light, dur: len / rate });
    return len / rate;
  }

  /**
   * Toca uma gravação uma vez no instante t (se já carregou). Devolve a
   * duração tocada (ou 0). `light` = evento mandado à luz no MESMO instante.
   */
  sampleOnce(dest, key, t, { vol = 1, rate = 1, light = null } = {}) {
    const e = this.sampleBuf(key);
    if (!e.buf) return 0;
    const s = this.ac.createBufferSource();
    s.buffer = e.buf; s.playbackRate.value = rate;
    s.connect(this.amp(vol)).connect(dest);
    s.start(t);
    if (light) this.emitLight(t, light);
    return e.buf.duration / rate;
  }

  setVolume(v) {
    this.volume = v;
    if (this.master) this.master.gain.setTargetAtTime(v, this.ac.currentTime, 0.1);
  }

  /** Troca as camadas tocando, com fade, sem cortar as que continuam. */
  play(names = []) {
    if (names.length) this.ensure();
    if (!this.ac) return;
    for (const [n, layer] of this.layers) {
      if (!names.includes(n)) { layer.stop(); this.layers.delete(n); }
    }
    for (const n of names) {
      if (this.layers.has(n) || !this[`make_${n}`]) continue;
      const bus = this.amp(0);
      bus.connect(this.mixBus);
      // envio de reverb da camada (desligado junto no fade)
      const revIn = this.amp(1);
      revIn.connect(this.reverb);
      this.build = { nodes: [], tasks: [], bus, revIn };
      this[`make_${n}`](bus);
      const { nodes, tasks } = this.build;
      this.build = null;
      const level = LEVEL[n] ?? 1;
      bus.gain.setTargetAtTime(level, this.ac.currentTime, 0.8);
      const layer = {
        level,
        tasks,
        bus,
        stop: () => {
          const now = this.ac.currentTime;
          bus.gain.setTargetAtTime(0, now, 0.7);
          revIn.gain.setTargetAtTime(0, now, 0.7);
          layer.tasks = [];
          nodes.dead = true; // gravação que ainda está carregando não começa mais
          setTimeout(() => { nodes.forEach((s) => { try { s.stop(); } catch { /* já parado */ } }); bus.disconnect(); revIn.disconnect(); }, 5000);
        },
      };
      this.layers.set(n, layer);
    }
    this.tick();
  }

  stopAll() { this.play([]); }

  /** Como sampleBed, mas numa velocidade fixa (mais lento = mais grave e maior). */
  sampleBedRate(dest, key, vol, rate) {
    const e = this.sampleBuf(key);
    const XF = 2.5;
    this.task((t) => {
      if (!e.buf) return t + 0.5;
      const d = e.buf.duration;
      const len = Math.min(d / rate - 0.1, rand(20, 40));
      const off = rand(0, Math.max(0, d - len * rate));
      const s = this.ac.createBufferSource();
      s.buffer = e.buf; s.playbackRate.value = rate * rand(0.97, 1.03);
      const g = this.amp(0);
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + XF);
      g.gain.setValueAtTime(vol, t + len - XF); g.gain.linearRampToValueAtTime(0, t + len);
      s.connect(g).connect(dest);
      s.start(t, off, len * rate);
      return t + len - XF;
    });
  }

  /** Painel de som mudou: remonta as camadas tocando (troca com fade de ~1 s). */
  remix() {
    const names = this.playing;
    this.play([]);
    this.play(names);
  }

  get playing() { return [...this.layers.keys()]; }

  tick() {
    const now = this.ac.currentTime;
    const until = now + LOOKAHEAD;
    for (const layer of this.layers.values()) {
      for (const tk of layer.tasks) {
        if (tk.next < now) tk.next = now; // a janela dormiu: não "despeja" eventos atrasados
        while (tk.next < until) tk.next = tk.fn(tk.next);
      }
    }
  }

  /* ================= eventos curtos (reutilizados) ================= */

  /** Rajada curta de ruído filtrado: gota, estalo, respingo. */
  burst(dest, t, { kind = 'white', type = 'bandpass', freq = 3000, q = 1, vol = 0.2, len = 0.02, attack = 0.001 }) {
    const s = this.noise(kind, t, len + 0.02);
    const f = this.filt(type, freq, q);
    const g = this.amp(0);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0005, t + len);
    s.connect(f).connect(g).connect(dest);
  }

  /** Tom curto com varredura de frequência (bolha, plic, pio). */
  chirp(dest, t, { f0, f1, len, vol, type = 'sine', vib = 0, vibDepth = 0 }) {
    const o = this.ac.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(f1, t + len);
    if (vib) { // vibrato: um 2º oscilador mexendo na frequência do 1º (FM)
      const m = this.ac.createOscillator(); m.frequency.value = vib;
      const md = this.amp(vibDepth); m.connect(md).connect(o.frequency);
      m.start(t); m.stop(t + len + 0.02);
    }
    const g = this.amp(0);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol, t + Math.min(0.01, len / 4));
    g.gain.exponentialRampToValueAtTime(0.0005, t + len);
    o.connect(g).connect(dest);
    o.start(t); o.stop(t + len + 0.02);
  }

  /* ================= camadas ================= */

  /**
   * Textura de chuva "de verdade": um trecho de alguns segundos montado gota a
   * gota, em memória, e tocado em loop. Por que assim: o "chiado" vinha de
   * ruído branco/rosa contínuo, que soa como TV fora do ar. Chuva real é
   * feita de milhares de impactos separados: muitos pequenos e poucos
   * grandes, cada um com um "tuc" abafado e, às vezes, uma bolhinha que soa
   * (a gota prende ar ao cair na água e ele vibra, de ~1 a 3 kHz).
   *  rate  gotas por segundo
   *  dark  0-1: quanto o impacto é abafado (gota grossa caindo no chão)
   */
  rainTexture(sec, rate, dark = 0.6) {
    // montar a textura custa ~0,1-0,4 s de CPU: guardamos e reaproveitamos
    // na próxima vez que a cena abrir (sem engasgar a luz de novo)
    const key = `${sec}|${Math.round(rate)}|${dark}`;
    this.texCache ??= new Map();
    if (this.texCache.has(key)) return this.texCache.get(key);
    const sr = this.ac.sampleRate;
    const n = Math.floor(sec * sr);
    const buf = this.ac.createBuffer(2, n, sr);
    const L = buf.getChannelData(0); const R = buf.getChannelData(1);
    const drops = Math.floor(sec * rate);
    for (let k = 0; k < drops; k++) {
      const start = Math.floor(Math.random() * n);
      const size = Math.random() ** 2.5; // muitas gotinhas, poucas gotas grandes
      const amp = 0.04 + 0.5 * size;
      const pan = Math.random();
      const gl = Math.sqrt(1 - pan); const gr = Math.sqrt(pan);
      // impacto: estouro de ruído curto passado num filtro passa-baixa de 1 polo;
      // gota maior = mais longo e mais grave ("tuc" em vez de "tic")
      const len = Math.floor(sr * (0.002 + 0.01 * size + 0.004 * Math.random()));
      const a = 1 - Math.exp(-2 * Math.PI * (900 + 3500 * (1 - dark) * (1 - size)) / sr);
      let y = 0;
      for (let i = 0; i < len; i++) {
        y += a * ((Math.random() * 2 - 1) - y);
        const v = y * amp * Math.exp(-5 * i / len);
        const idx = (start + i) % n; // dá a volta: o loop não tem emenda
        L[idx] += v * gl; R[idx] += v * gr;
      }
      // bolhinha que "canta" (só em parte das gotas, como na água de verdade)
      if (Math.random() < 0.015) { // poucas: muitas bolhas cantando viram "riacho"
        const f0 = 700 + 2200 * Math.random() * (1 - 0.5 * size);
        const blen = Math.floor(sr * (0.015 + 0.03 * Math.random()));
        let ph = 0;
        for (let i = 0; i < blen; i++) {
          ph += (2 * Math.PI * f0 * (1 + 0.6 * i / blen)) / sr; // sobe um pouco o tom
          const v = Math.sin(ph) * amp * 0.15 * Math.exp(-6 * i / blen);
          const idx = (start + len + i) % n;
          L[idx] += v * gl; R[idx] += v * gr;
        }
      }
    }
    this.texCache.set(key, buf);
    return buf;
  }

  /**
   * CHUVA EM CAMADAS (cada uma com volume próprio no MIX.rain):
   *  body    corpo grave: água batendo no chão e escorrendo (ruído marrom + rosa,
   *          sem agudos, para não virar "chiado");
   *  drizzle garoa: textura montada gota a gota (rainTexture), 3 cópias em
   *          velocidades diferentes, então a soma nunca se repete igual;
   *  drops   gotas pesadas em superfícies: folha (ploc grave em sequência),
   *          telhado/calha (tic metálico) e poça (blop com bolha);
   *  rumble  ronco distante bem grave, quase sentido mais que ouvido;
   * Tudo passa por uma "FRENTE DE CHUVA": um volume comum que aperta e alivia
   * devagar (40 a 120 s), como chuva de verdade. É isso que tira a sensação
   * de "loop": a chuva muda de caráter ao longo dos minutos.
   */
  rainCore(bus, { level = 1, bright = 3000, density = 1, plips = true, dark = 0.6, rumble = 0.4, rec = null } = {}) {
    const m = (k) => mix('rain', k) * level;
    const front = this.amp(0.8);
    front.connect(bus);
    this.wander(front.gain, 0.55, 1, 40, 120);
    // GRAVAÇÃO REAL como base; a chuva sintetizada (corpo + garoa) fica de
    // reserva: toca até a gravação carregar e depois baixa para só um fundo
    const synth = this.amp(1);
    synth.connect(front);
    if (rec && m('rec') > 0) {
      this.sampleBed(this.place(front, 0, 0.08), rec, 1.1 * m('rec'),
        (t) => synth.gain.setTargetAtTime(mix('rain', 'synth'), t, 1.5));
    }

    // body
    const body = this.noise('brown');
    const bl = this.filt('lowpass', 700);
    const bg = this.amp(0.35 * m('body'));
    body.connect(bl).connect(bg).connect(this.place(synth, 0, 0.15));
    const bed = this.noise('pink');
    const bp = this.filt('bandpass', 900, 0.6);
    const g = this.amp(0.18 * m('body'));
    bed.connect(bp).connect(g).connect(this.place(synth, 0, 0.15));
    this.wander(g.gain, 0.16 * m('body'), 0.2 * m('body'), 20, 40); // corpo estável: oscilar rápido soa como água correndo
    this.wander(bg.gain, 0.3 * m('body'), 0.38 * m('body'), 20, 40);

    // drizzle: 12 s de gotas, 3 cópias defasadas e em velocidades diferentes
    const tex = this.rainTexture(12, 900 * density, dark);
    const tl = this.filt('lowpass', bright);
    const tg = this.amp(1.1 * m('drizzle'));
    tl.connect(tg).connect(this.place(synth, 0, 0.2));
    for (const rate of [1, 0.97, 1.035]) {
      const src = this.ac.createBufferSource();
      src.buffer = tex; src.loop = true;
      src.playbackRate.value = rate;
      src.connect(tl);
      src.start(this.ac.currentTime, rand(0, 11));
      this.build?.nodes.push(src);
    }
    this.wander(tl.frequency, bright * 0.8, bright * 1.15, 3, 8);
    this.wander(tg.gain, 0.8 * m('drizzle'), 1.2 * m('drizzle'), 2, 6);

    // rumble distante
    if (rumble > 0) {
      const r = this.noise('brown');
      const rl = this.filt('lowpass', 140);
      const rg = this.amp(0);
      r.connect(rl).connect(rg).connect(this.place(synth, 0, 0.6));
      this.wander(rg.gain, 0.05 * rumble * m('rumble'), 0.35 * rumble * m('rumble'), 6, 18);
    }

    // drops: gotas pesadas em superfícies
    if (plips) {
      this.task((t) => {
        const far = Math.random(); // 0 = perto (seco e forte), 1 = longe (abafado, com eco)
        const spot = this.place(bus, rand(-0.9, 0.9), 0.1 + 0.6 * far);
        const v = (1 - 0.6 * far) * level;
        const kind = Math.random();
        if (kind < 0.5) { // folha: junta água e despenca em sequência, cada vez mais devagar
          const f = rand(260, 520);
          let tt = t;
          for (let k = 0, n = Math.floor(rand(1, 5)); k < n; k++) {
            const w = rand(0.5, 1) * v * mix('rain', 'leaves');
            this.burst(spot, tt, { kind: 'pink', type: 'lowpass', freq: rand(500, 900), vol: 0.35 * w, len: rand(0.03, 0.06), attack: 0.002 });
            tt += rand(0.35, 1.4) * (1 + k * 0.3);
          }
          return tt + rand(0.5, 3) / density;
        }
        const w = rand(0.5, 1) * v * m('drops');
        if (kind < 0.75) { // poça: "blop" (a bolha que a gota prende sobe de tom)
          const f = rand(500, 900);
          this.burst(spot, t, { kind: 'pink', type: 'lowpass', freq: 700, vol: 0.2 * w, len: 0.03, attack: 0.002 });
        } else { // telhado/calha: "tic" metálico curto
          this.burst(spot, t, { kind: 'white', type: 'bandpass', freq: rand(2500, 4000), q: 6, vol: 0.25 * w, len: 0.015 });
          this.chirp(spot, t, { f0: rand(1800, 3200), f1: rand(1500, 2500), len: 0.06, vol: 0.05 * w });
        }
        return t + rand(0.15, 1.2) / density;
      });
    }
    return front;
  }

  make_rain(bus) { this.rainCore(bus, { rec: ['rain-soft', 'rain-woods'] }); }

  make_heavyrain(bus) {
    this.rainCore(bus, { level: 1.4, bright: 4000, density: 2.2, dark: 0.5, rumble: 1, rec: 'rain-heavy' });
    // já deixa os trovões gravados baixando, para o 1º raio não sair sintetizado
    for (const k of ['thunder-close-1', 'thunder-close-2', 'thunder-close-3', 'thunder-far-1', 'thunder-far-2']) this.sampleBuf(k);
    const body = this.noise('brown'); // o "peso" da chuva forte no chão
    const lp = this.filt('lowpass', 500);
    const g = this.amp(0.3);
    body.connect(lp).connect(g).connect(bus);
    this.wander(g.gain, 0.2, 0.4, 2, 5);
  }

  /** Chuva na lona da barraca: abafada, com batidas graves das gotas no tecido. */
  make_tent(bus) {
    this.rainCore(bus, { level: 1, bright: 1400, density: 0.6, plips: false, dark: 0.8, rumble: 0.2 });
    const pans = [-0.6, -0.2, 0.2, 0.6].map((p) => this.place(bus, p, 0.05));
    this.task((t) => {
      this.burst(pick(pans), t, { kind: 'pink', type: 'lowpass', freq: rand(400, 900), vol: rand(0.2, 0.45), len: rand(0.02, 0.05), attack: 0.002 });
      return t + rand(0.01, 0.06);
    });
  }

  /**
   * Vento = brisa de fundo + RAJADAS. Cada rajada é um evento: sobe em 2 a 5 s,
   * segura, e some em 3 a 8 s, abrindo o filtro (fica mais "claro" quanto
   * mais forte) e atravessando o estéreo, como o vento passando por você.
   * As fortes ganham um assobio. Antes o vento só oscilava de 1 em 1 s, o
   * que soava como respiração, não como vento.
   */
  make_wind(bus, level = 1) {
    const l = (k) => level * mix('wind', k);
    // uivo GRAVADO por baixo das rajadas sintetizadas (que continuam: elas é que passam pelo estéreo)
    const howl = this.amp(0);
    howl.connect(this.place(bus, 0, 0.3));
    this.wander(howl.gain, 0.25 * l('rec'), 0.6 * l('rec'), 6, 15);
    this.sampleBed(howl, 'wind-howl', 1);
    for (const pan of [-0.6, 0.6]) { // brisa
      const s = this.noise(pan < 0 ? 'brown' : 'pink');
      const bp = this.filt('bandpass', 400, 0.9);
      const g = this.amp(0.25 * l('breeze'));
      s.connect(bp).connect(g).connect(this.place(bus, pan, 0.3));
      this.wander(bp.frequency, 250, 650, 4, 10);
      this.wander(g.gain, 0.12 * l('breeze'), 0.3 * l('breeze'), 4, 10);
    }
    this.task((t) => { // rajadas
      const str = rand(0.35, 1);
      const a = rand(2, 5); const h = rand(0.5, 3); const r = rand(3, 8);
      const end = t + a + h + r;
      const src = this.noise(Math.random() < 0.5 ? 'pink' : 'brown', t, a + h + r + 0.3);
      const bp = this.filt('bandpass', 350, 0.8);
      bp.frequency.setValueAtTime(300, t);
      bp.frequency.linearRampToValueAtTime(450 + 900 * str, t + a);
      bp.frequency.setTargetAtTime(300, t + a + h, r / 3);
      const g = this.amp(0);
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(0.7 * str * l('gusts'), t + a);
      g.gain.setTargetAtTime(0, t + a + h, r / 3);
      const from = rand(-1, 1);
      const p = this.place(bus, from, 0.35);
      p.pan.setValueAtTime(from, t);
      p.pan.linearRampToValueAtTime(-from * rand(0.3, 1), end);
      src.connect(bp).connect(g).connect(p);
      if (str > 0.7) { // assobio nas rajadas fortes
        const w = this.noise('pink', t, a + h + r + 0.3);
        const wb = this.filt('bandpass', 700, 14);
        wb.frequency.setValueAtTime(600, t);
        wb.frequency.linearRampToValueAtTime(rand(900, 1300), t + a);
        wb.frequency.setTargetAtTime(650, t + a + h, r / 3);
        const wg = this.amp(0);
        wg.gain.setValueAtTime(0, t);
        wg.gain.linearRampToValueAtTime(0.35 * str * l('howl'), t + a);
        wg.gain.setTargetAtTime(0, t + a + h, r / 4);
        w.connect(wb).connect(wg).connect(p);
      }
      return t + rand(3, 12) / Math.max(0.5, level);
    });
  }

  /**
   * Mar: cada onda é um evento. Sobe devagar (a água vindo), quebra (pico +
   * espuma aguda) e recua chiando. Ondas se sobrepõem, com tamanhos sorteados.
   */
  make_ocean(bus) {
    const bed = this.noise('brown'); // marulho constante bem grave
    bed.connect(this.filt('lowpass', 180)).connect(this.amp(0.25)).connect(bus);
    this.task((t) => {
      const size = rand(0.5, 1);
      const rise = rand(2, 4); const fall = rand(3.5, 6);
      const pan = this.place(bus, rand(-0.5, 0.5), 0.35);
      const end = t + rise + fall;
      // corpo da onda
      const s = this.noise('brown', t, rise + fall + 0.1);
      const lp = this.filt('lowpass', 300);
      lp.frequency.setValueAtTime(300, t);
      lp.frequency.linearRampToValueAtTime(1400 * size + 400, t + rise);
      lp.frequency.exponentialRampToValueAtTime(250, end);
      const g = this.amp(0);
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(0.9 * size, t + rise);
      g.gain.exponentialRampToValueAtTime(0.001, end);
      s.connect(lp).connect(g).connect(pan);
      // espuma: chiado que começa na quebra e recua
      const f = this.noise('white', t + rise * 0.85, fall + 0.5);
      const fh = this.filt('highpass', 2500);
      const fg = this.amp(0);
      fg.gain.setValueAtTime(0, t + rise * 0.85);
      fg.gain.linearRampToValueAtTime(0.18 * size, t + rise + 0.1);
      fg.gain.exponentialRampToValueAtTime(0.001, end + 0.4);
      f.connect(fh).connect(fg).connect(pan);
      return t + rand(4.5, 8);
    });
  }

  /** Fogo: ronco que "respira" + estalos de lenha em grupos + estouros graves. */
  make_fire(bus) {
    const roar = this.noise('brown');
    const lp = this.filt('lowpass', 350);
    const g = this.amp(0.45);
    roar.connect(lp).connect(g).connect(this.place(bus, 0, 0.1));
    this.wander(g.gain, 0.3, 0.6, 0.4, 1.5);
    this.wander(lp.frequency, 250, 550, 0.5, 2);
    const hiss = this.noise('pink');
    const hb = this.filt('bandpass', 2500, 0.8);
    const hg = this.amp(0.03);
    hiss.connect(hb).connect(hg).connect(bus);
    this.wander(hg.gain, 0.01, 0.06, 0.3, 1.2);
    const pans = [-0.4, -0.15, 0.15, 0.4].map((p) => this.place(bus, p, 0.12));
    this.task((t) => {
      const n = Math.random() < 0.35 ? Math.floor(rand(2, 7)) : 1;
      const dest = pick(pans);
      let tt = t;
      for (let i = 0; i < n; i++) {
        this.burst(dest, tt, { type: 'highpass', freq: rand(1200, 3500), vol: rand(0.15, 0.7), len: rand(0.003, 0.012) });
        tt += rand(0.01, 0.05);
      }
      if (Math.random() < 0.08) this.burst(dest, tt, { kind: 'pink', freq: rand(200, 500), q: 2, vol: 0.5, len: 0.05, attack: 0.002 }); // "poc"
      if (n >= 5) this.emitLight(t, { type: 'crackle' }); // estalo forte: os temas de fogo dão um clarão curto
      return t + rand(0.05, 0.6);
    });
  }

  /** Grilos: vários, cada um com seu tom, ritmo e posição + um coro distante. */
  make_crickets(bus) {
    for (let k = 0; k < 3; k++) {
      const f = rand(3900, 5200);
      const pan = this.place(bus, rand(-0.9, 0.9), 0.35);
      const vol = rand(0.12, 0.25);
      const pulses = Math.floor(rand(2, 5));
      const period = rand(0.45, 0.9);
      this.task((t) => {
        for (let i = 0; i < pulses; i++) this.chirp(pan, t + i * 0.032, { f0: f, f1: f * 0.99, len: 0.02, vol });
        return t + period * rand(0.9, 1.1);
      });
    }
    const o = this.ac.createOscillator(); // coro ao fundo: tom com "tremido" de 25 Hz
    o.frequency.value = 4400;
    const am = this.ac.createOscillator(); am.frequency.value = 25;
    const g = this.amp(0);
    const amd = this.amp(0.012);
    am.connect(amd).connect(g.gain);
    o.connect(g).connect(this.place(bus, 0, 0.8));
    o.start(); am.start();
    this.build.nodes.push(o, am);
  }

  /** Pássaros: 3 "espécies" (assobio com vibrato, trinado, canto de 2 notas). */
  bird(dest, t) {
    const sp = Math.floor(rand(0, 3));
    if (sp === 0) {
      const f = rand(2000, 3200);
      this.chirp(dest, t, { f0: f, f1: f * rand(1.2, 1.6), len: rand(0.25, 0.5), vol: 0.3, vib: rand(25, 45), vibDepth: rand(80, 250) });
    } else if (sp === 1) {
      const f = rand(3500, 5500); const n = Math.floor(rand(6, 14));
      for (let i = 0; i < n; i++) this.chirp(dest, t + i * 0.045, { f0: f, f1: f * 0.8, len: 0.035, vol: 0.18 });
    } else {
      const a = rand(1800, 2600); const b = a * rand(0.7, 0.85);
      this.chirp(dest, t, { f0: a, f1: a * 1.05, len: 0.22, vol: 0.27 });
      this.chirp(dest, t + 0.3, { f0: b, f1: b * 0.97, len: 0.3, vol: 0.24 });
    }
  }

  /** Floresta: folhas ao vento (agudas e leves) + pássaros em vários lugares. */
  make_forest(bus) {
    const s = this.noise('pink');
    const bp = this.filt('bandpass', 1800, 0.7);
    const g = this.amp(0.35);
    s.connect(bp).connect(g).connect(this.place(bus, 0, 0.3));
    this.wander(g.gain, 0.15, 0.5, 1.5, 5);
    this.wander(bp.frequency, 1000, 3000, 2, 6);
    const spots = [-0.8, -0.4, 0.1, 0.5, 0.85].map((p) => this.place(bus, p, 0.45));
    this.task((t) => { this.bird(pick(spots), t); return t + rand(1, 5); });
  }

  /**
   * Riacho: água correndo soa como milhares de bolhas estourando. Cada bolha
   * é um tom curto que SOBE rápido de frequência. Mais um leito de ruído.
   */
  make_stream(bus) {
    const bed = this.noise('pink');
    const bp = this.filt('bandpass', 1200, 0.6);
    const g = this.amp(0.35);
    bed.connect(bp).connect(g).connect(this.place(bus, 0, 0.2));
    this.wander(bp.frequency, 800, 2200, 0.5, 2);
    this.wander(g.gain, 0.25, 0.45, 0.5, 2);
    const pans = [-0.6, -0.3, 0, 0.3, 0.6].map((p) => this.place(bus, p, 0.2));
    this.task((t) => {
      const f = rand(500, 1800);
      this.chirp(pick(pans), t, { f0: f, f1: f * rand(1.4, 2.2), len: rand(0.01, 0.035), vol: rand(0.04, 0.12) });
      return t + rand(0.004, 0.02);
    });
  }

  /** Gotas numa caverna: "plic" grave com muita reverberação. */
  make_drips(bus) {
    this.task((t) => {
      const p = this.place(bus, rand(-0.7, 0.7), 1.2);
      const f = rand(700, 1400);
      this.chirp(p, t, { f0: f * 1.3, f1: f * 0.6, len: 0.09, vol: rand(0.35, 0.6) });
      return t + rand(0.7, 3.5);
    });
  }

  make_rumble(bus) {
    const s = this.noise('brown');
    const lp = this.filt('lowpass', 110);
    const g = this.amp(0.6);
    s.connect(lp).connect(g).connect(bus);
    this.wander(g.gain, 0.35, 0.8, 1.5, 5);
  }

  /** Trovões distantes de fundo (além dos sincronizados com o relâmpago). */
  make_thunder(bus) {
    this.task((t) => {
      if (t > this.ac.currentTime + 1) this.thunderAt(bus, t, rand(0.2, 0.45));
      return t + rand(15, 40);
    });
  }

  /* ================= instrumentos e objetos (sem vozes) ================= */

  /**
   * Sino: soma de senoides INARMÔNICAS (frequências que não são múltiplas
   * exatas da nota). É isso que diferencia sino/metal de corda/flauta.
   */
  bell(dest, t, { f = 440, dur = 4, vol = 0.2, partials = [[1, 1], [2.76, 0.5], [5.4, 0.25], [8.93, 0.12]] }) {
    for (const [r, a] of partials) {
      const o = this.ac.createOscillator();
      o.frequency.value = f * r;
      const g = this.amp(0);
      const d = dur / (1 + r * 0.35); // parciais agudas somem antes
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(vol * a, t + 0.004);
      g.gain.exponentialRampToValueAtTime(0.0005, t + d);
      o.connect(g).connect(dest);
      o.start(t); o.stop(t + d + 0.05);
    }
  }

  /**
   * Corda dedilhada (alaúde) pelo algoritmo Karplus-Strong: um pedaço de
   * ruído circula num atraso do tamanho de uma onda da nota e vai sendo
   * suavizado a cada volta. O ruído vira tom de corda sozinho. Calculamos
   * a amostra uma vez por nota e guardamos (cache).
   */
  pluckBuffer(f) {
    this.pluckCache ??= new Map();
    const key = Math.round(f);
    if (this.pluckCache.has(key)) return this.pluckCache.get(key);
    const sr = this.ac.sampleRate; const len = Math.floor(sr * 2.2);
    const N = Math.round(sr / f);
    const buf = this.ac.createBuffer(1, len, sr); const y = buf.getChannelData(0);
    for (let i = 0; i < N; i++) y[i] = Math.random() * 2 - 1;
    for (let i = N; i < len; i++) y[i] = 0.4985 * (y[i - N] + y[i - N - 1 < 0 ? 0 : i - N - 1]);
    this.pluckCache.set(key, buf);
    return buf;
  }

  pluck(dest, t, f, vol = 0.25) {
    const s = this.ac.createBufferSource();
    s.buffer = this.pluckBuffer(f);
    const lp = this.filt('lowpass', 3200);
    const g = this.amp(vol);
    s.connect(lp).connect(g).connect(dest);
    s.start(t);
  }

  /** Tambor: senoide que cai de tom (a pele) + ruído curto (a batida). */
  drum(dest, t, { f = 70, vol = 0.8, len = 0.6 }) {
    const o = this.ac.createOscillator();
    o.frequency.setValueAtTime(f * 2.2, t);
    o.frequency.exponentialRampToValueAtTime(f, t + 0.08);
    const g = this.amp(0);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0005, t + len);
    o.connect(g).connect(dest);
    o.start(t); o.stop(t + len + 0.05);
    this.burst(dest, t, { kind: 'pink', type: 'lowpass', freq: 900, vol: vol * 0.5, len: 0.06, attack: 0.001 });
  }

  /** Metal batendo (espada, corrente, caneca de estanho). */
  clank(dest, t, { f = 1800, vol = 0.3, dur = 0.8 }) {
    this.bell(dest, t, { f, dur, vol, partials: [[1, 1], [1.47, 0.7], [2.09, 0.5], [2.56, 0.4], [3.73, 0.25]] });
    this.burst(dest, t, { type: 'highpass', freq: 3000, vol: vol * 1.2, len: 0.03 });
  }

  /** Madeira rangendo: "trancos" rápidos (atrito) num filtro ressonante. */
  creak(dest, t, { dur = 0.8, f = 900, vol = 0.25 }) {
    const o = this.ac.createOscillator();
    o.type = 'sawtooth';
    o.frequency.setValueAtTime(rand(18, 30), t);
    o.frequency.linearRampToValueAtTime(rand(40, 70), t + dur * 0.6);
    o.frequency.linearRampToValueAtTime(rand(20, 35), t + dur);
    const bp = this.filt('bandpass', f, 6);
    const g = this.amp(0);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.05);
    g.gain.setValueAtTime(vol, t + dur - 0.1);
    g.gain.linearRampToValueAtTime(0, t + dur);
    o.connect(bp).connect(g).connect(dest);
    o.start(t); o.stop(t + dur + 0.05);
  }

  /** Passos: batidas graves espaçadas (pé no chão de madeira/pedra). */
  steps(dest, t, { n = 5, gap = 0.5, f = 220, vol = 0.35 }) {
    for (let i = 0; i < n; i++) {
      const tt = t + i * gap * rand(0.92, 1.08);
      this.burst(dest, tt, { kind: 'pink', type: 'lowpass', freq: f, vol, len: 0.09, attack: 0.003 });
      this.burst(dest, tt + 0.01, { type: 'bandpass', freq: 2500, vol: vol * 0.15, len: 0.02 });
    }
  }

  /** Coaxar de sapo: tom grave "picotado" muito rápido (pulsos). */
  frog(dest, t, { f = 300, vol = 0.25 }) {
    const o = this.ac.createOscillator(); o.type = 'sawtooth'; o.frequency.value = f;
    const bp = this.filt('bandpass', f * 1.8, 3);
    const g = this.amp(0);
    const pulses = Math.floor(rand(6, 14)); const rate = rand(22, 38);
    for (let i = 0; i < pulses; i++) {
      const tt = t + i / rate;
      g.gain.setValueAtTime(vol, tt);
      g.gain.setValueAtTime(0, tt + 0.5 / rate);
    }
    o.connect(bp).connect(g).connect(dest);
    o.start(t); o.stop(t + pulses / rate + 0.05);
  }

  /** Coruja: dois "huu" suaves (senoide com subida e queda leves). */
  owl(dest, t, vol = 0.12) {
    const f = rand(360, 420);
    for (const [dt, d] of [[0, 0.35], [0.55, 0.2], [0.8, 0.45]]) {
      this.chirp(dest, t + dt, { f0: f * 1.03, f1: f * 0.94, len: d, vol });
    }
  }

  /** Bolha grave de lama/lava: "blop" (tom que sobe) + estalo. */
  blop(dest, t, { f = 90, vol = 0.3 }) {
    this.chirp(dest, t, { f0: f, f1: f * 2.4, len: 0.12, vol });
    this.burst(dest, t + 0.11, { kind: 'pink', freq: f * 6, q: 2, vol: vol * 0.6, len: 0.03 });
  }

  /** Drone contínuo: notas sustentadas, levemente desafinadas (batimento lento). */
  drone(dest, freqs, { vol = 0.05, type = 'sine', lp = 2000 } = {}) {
    const f = this.filt('lowpass', lp);
    const g = this.amp(vol);
    f.connect(g).connect(dest);
    for (const fr of freqs) {
      for (const det of [-3, 3]) { // duas cópias desafinadas = "chorus" natural
        const o = this.ac.createOscillator();
        o.type = type; o.frequency.value = fr; o.detune.value = det + rand(-2, 2);
        o.connect(f); o.start();
        this.build.nodes.push(o);
      }
    }
    this.wander(g.gain, vol * 0.6, vol * 1.2, 4, 10);
  }

  /** Uma escala para melodias: ré dórico (som medieval/folk). */
  static SCALE = [146.8, 164.8, 174.6, 196, 220, 246.9, 261.6, 293.7, 329.6, 349.2, 392, 440];

  /* ================= ambientes de RPG (cada um com sua "assinatura") ================= */

  /** Começa a baixar as gravações da cena já ao abrir (o 1º evento não sai sintetizado). */
  preload(keys) { keys.forEach((k) => this.sampleBuf(k)); }

  /** Intervalo entre eventos, ajustado pela intensidade (Baixa 0,5 · Média 1 · Alta 1,8). */
  gap(min, max) { return rand(min, max) / (this.intensity ?? 1); }

  /**
   * TAVERNA, base (sempre): lareira de verdade, madeira rangendo, copos e
   * canecas tilintando (gravados, cada brinde um pedaço diferente, com tom e
   * hora sorteados) e o alaúde. Cada brinde manda uma faísca quente para a luz.
   * Se as gravações não carregarem, os sons sintetizados de antes tocam no lugar.
   */
  make_tavern(bus) {
    this.preload(['fire', 'creak-floor', 'clink-1', 'clink-2', 'clink-3', 'mugs', 'pints']);
    const room = this.filt('lowpass', 6000); room.connect(bus); // som "de dentro de casa"
    const fireSynth = this.amp(2 * mix('tavern', 'synthfire')); fireSynth.connect(room); // 0,25 -> 0,5: o fogo de antes
    this.make_fire(fireSynth);
    if (mix('tavern', 'fire') > 0) {
      this.sampleBed(this.place(room, rand(-0.3, 0.3), 0.15), 'fire', 0.55 * mix('tavern', 'fire'),
        (t) => fireSynth.gain.setTargetAtTime(0.5 * mix('tavern', 'synthfire'), t, 1.5)); // fogo gravado entrou: a síntese vira só um fundo
    }
    const lute = this.place(bus, rand(-0.5, -0.2), 0.45);
    const luteGain = mix('tavern', 'lute');
    const S = SoundEngine.SCALE;
    if (luteGain > 0) this.task((t) => { // frases de alaúde: notas vizinhas na escala, ritmo folk
      let i = Math.floor(rand(3, 8)); let tt = t;
      const n = Math.floor(rand(8, 16));
      for (let k = 0; k < n; k++) {
        i = Math.max(0, Math.min(S.length - 1, i + pick([-2, -1, -1, 1, 1, 2, 0])));
        this.pluck(lute, tt, S[i], 0.22 * luteGain);
        if (k % 4 === 0) this.pluck(lute, tt, S[Math.max(0, i - 4)] / 2, 0.15 * luteGain); // nota grave de apoio
        tt += pick([0.25, 0.25, 0.5, 0.125, 0.375]);
      }
      return tt + rand(2, 6);
    });
    const spots = [-0.8, -0.3, 0.2, 0.7].map((p) => this.place(room, p, 0.3));
    this.task((t) => { // brinde: copos, taças e canecas, cada vez um diferente
      const d = pick(spots);
      const played = mix('tavern', 'clinks') > 0 && this.slice(d, ['clink-1', 'clink-2', 'clink-3', 'mugs', 'pints'], t, {
        max: rand(0.6, 1.4), vol: rand(0.25, 0.5) * mix('tavern', 'clinks'), rate: rand(0.9, 1.12), light: { type: 'clink' }, // faísca quente na fita
      });
      // canecas sintetizadas: se ligadas no painel, ou de reserva se a gravação não carregou
      const bells = mix('tavern', 'bells') || (!played && mix('tavern', 'clinks'));
      if (bells && !(played && !mix('tavern', 'bells'))) for (let k = 0, n = Math.floor(rand(2, 5)); k < n; k++) this.bell(d, t + k * rand(0.03, 0.09), { f: rand(2200, 3800), dur: 0.35, vol: 0.06 * bells, partials: [[1, 1], [2.4, 0.4], [3.9, 0.2]] });
      return t + this.gap(3, 10);
    });
    this.task((t) => { // madeira rangendo (assoalho, banco)
      const played = mix('tavern', 'creaks') > 0 && this.slice(pick(spots), 'creak-floor', t, { max: rand(0.8, 2), vol: rand(0.2, 0.4) * mix('tavern', 'creaks'), rate: rand(0.9, 1.1) });
      const syn = mix('tavern', 'synthcreaks') || (!played && mix('tavern', 'creaks'));
      if (syn) this.creak(pick(spots), t + (played ? rand(1, 3) : 0), { dur: rand(0.4, 1), f: rand(600, 1100), vol: 0.12 * syn });
      return t + this.gap(5, 14);
    });
    if (mix('tavern', 'mugdrop')) this.task((t) => { this.drum(pick(spots), t, { f: rand(140, 220), vol: 0.2 * mix('tavern', 'mugdrop'), len: 0.12 }); return t + this.gap(3, 9); }); // caneca pousando na mesa
    if (mix('tavern', 'steps')) this.task((t) => { this.steps(pick(spots), t, { n: Math.floor(rand(3, 7)), gap: rand(0.4, 0.55), f: 260, vol: 0.3 * mix('tavern', 'steps') }); return t + this.gap(8, 18); });
  }

  /**
   * TAVERNA, camada "Vozes" (opcional, desligada por padrão): burburinho de
   * gente de verdade, risadas ao longe e cadeiras arrastando. O burburinho
   * só mexe na energia (brilho geral), sem piscadas próprias.
   */
  make_tavern_voices(bus) {
    this.preload(['laugh-1', 'laugh-2', 'chair-1', 'chair-2']);
    const room = this.filt('lowpass', 5000); room.connect(bus);
    this.sampleBed(this.place(room, 0, 0.35), ['crowd-1', 'crowd-2', 'crowd-3'], 0.5 * mix('tavern', 'crowd'));
    this.task((t) => {
      if (t > this.ac.currentTime + 0.5) this.slice(this.place(room, rand(-0.8, 0.8), 0.5), ['laugh-1', 'laugh-2'], t, { max: rand(1.5, 4), vol: rand(0.2, 0.4) * mix('tavern', 'laughs'), rate: rand(0.95, 1.05) });
      return t + this.gap(8, 25);
    });
    this.task((t) => {
      if (t > this.ac.currentTime + 0.5) this.slice(this.place(room, rand(-0.9, 0.9), 0.3), ['chair-1', 'chair-2'], t, { max: rand(0.6, 1.5), vol: rand(0.2, 0.35) * mix('tavern', 'chairs'), rate: rand(0.9, 1.1) });
      return t + this.gap(10, 30);
    });
  }
  /** Acampamento: fogueira ao ar livre, grilos, coruja e brisa. */
  make_camp(bus) {
    this.make_fire(bus);
    this.make_crickets(bus);
    this.make_wind(bus, 0.35);
    this.task((t) => { if (t > this.ac.currentTime + 1) this.owl(this.place(bus, rand(-0.9, 0.9), 0.8), t); return t + rand(14, 30); });
  }

  /** Lareira de casa: fogo abafado e aconchegante, sem vento nem bicho. */
  make_hearth(bus) {
    const room = this.filt('lowpass', 1800); room.connect(bus);
    this.make_fire(room);
    this.task((t) => { this.creak(this.place(room, rand(-0.5, 0.5), 0.2), t, { dur: rand(0.3, 0.6), f: 700, vol: 0.06 }); return t + rand(15, 40); });
  }

  /**
   * MASMORRA, base (sempre): gotas de água com eco longo, vento baixo
   * passando por frestas, correntes de metal ao longe e um zumbido grave tenso.
   */
  make_dungeon(bus) {
    this.preload(['drip-one', 'chains-1', 'chains-2']);
    const dripSynth = this.amp(4 * mix('dungeon', 'synthdrips')); dripSynth.connect(bus); // 0,25 -> 1: as gotas de antes
    this.make_drips(dripSynth);
    if (mix('dungeon', 'drips') > 0) {
      this.sampleBed(this.place(bus, 0, 0.9), 'drip', 0.45 * mix('dungeon', 'drips'),
        (t) => dripSynth.gain.setTargetAtTime(mix('dungeon', 'synthdrips'), t, 1.5));
    }
    this.task((t) => { // gota solta bem perto, com eco longo
      if (t > this.ac.currentTime + 0.5 && mix('dungeon', 'drips')) this.slice(this.place(bus, rand(-0.8, 0.8), 1.4), 'drip-one', t, { max: 1.2, vol: rand(0.2, 0.4) * mix('dungeon', 'drips'), rate: rand(0.85, 1.15) });
      return t + this.gap(3, 9);
    });
    const wind = this.filt('lowpass', 900); // vento baixo: abafado, só o "ar" passando
    wind.connect(this.place(bus, 0, 0.6));
    this.sampleBed(wind, 'cave-wind', 0.35 * mix('dungeon', 'wind'));
    const low = this.amp(0.5 * mix('dungeon', 'drone')); low.connect(bus); this.make_rumble(low); // zumbido grave
    this.task((t) => { // correntes ao longe: abafadas e com muito eco
      const far = this.filt('lowpass', rand(1500, 3000));
      far.connect(this.place(bus, rand(-0.9, 0.9), 1.3));
      const played = mix('dungeon', 'chains') > 0 && this.slice(far, ['chains-1', 'chains-2'], t, { max: rand(1, 2.5), vol: rand(0.12, 0.25) * mix('dungeon', 'chains'), rate: rand(0.85, 1) });
      const syn = mix('dungeon', 'synthchains') || (!played && mix('dungeon', 'chains'));
      if (syn) {
        let tt = t + (played ? rand(2, 5) : 0);
        for (let k = 0, n = Math.floor(rand(5, 12)); k < n; k++) { this.clank(far, tt, { f: rand(2000, 4200), vol: 0.06 * syn, dur: 0.15 }); tt += rand(0.04, 0.14); }
      }
      return t + this.gap(10, 25);
    });
    // os de antes: porta rangendo e passos ecoando (sintetizados)
    if (mix('dungeon', 'door')) this.task((t) => { if (t > this.ac.currentTime + 1) this.creak(this.place(bus, rand(-0.7, 0.7), 1.1), t, { dur: rand(1.5, 2.5), f: rand(350, 600), vol: 0.2 * mix('dungeon', 'door') }); return t + this.gap(20, 45); });
    if (mix('dungeon', 'echosteps')) this.task((t) => { if (t > this.ac.currentTime + 1) this.steps(this.place(bus, rand(-0.6, 0.6), 1.2), t, { n: Math.floor(rand(4, 8)), gap: 0.6, f: 180, vol: 0.18 * mix('dungeon', 'echosteps') }); return t + this.gap(15, 35); });
  }

  /**
   * MASMORRA, camada "Criaturas e presença" (opcional, desligada por padrão).
   * Tudo com pausas longas e sorteadas: a ideia é "tem alguma coisa aqui",
   * não um barulho constante.
   *  - rosnados e grunhidos (bicho de verdade), mais graves, com eco -> pulso vermelho escuro
   *  - passos correndo que passam pelo estéreo e somem -> "sombra passando"
   *  - murmúrios distantes, abafados e com muito eco (sem palavras) -> só energia
   */
  make_dungeon_creatures(bus) {
    this.preload(['growl-1', 'growl-2', 'run-1', 'run-2', 'murmur-far']);
    this.task((t) => { // rosnado
      if (t > this.ac.currentTime + 1 && mix('dungeon', 'growls')) {
        const pan = rand(-0.9, 0.9);
        const lp = this.filt('lowpass', rand(1200, 2500)); lp.connect(this.place(bus, pan, 1));
        this.slice(lp, ['growl-1', 'growl-2'], t, { max: rand(1, 4), vol: rand(0.25, 0.5) * mix('dungeon', 'growls'), rate: rand(0.7, 0.95), light: { type: 'growl' } });
      }
      return t + this.gap(20, 55);
    });
    this.task((t) => { // passos correndo: atravessam de um lado ao outro e somem ao longe
      if (t > this.ac.currentTime + 1 && mix('dungeon', 'run')) {
        const from = pick([-1, 1]) * rand(0.6, 1);
        const p = this.place(bus, from, 0.9);
        const lp = this.filt('lowpass', 3500); lp.connect(p);
        const g = this.amp(1); g.connect(lp);
        const len = this.slice(g, ['run-1', 'run-2'], t, { max: rand(2.5, 4.5), vol: rand(0.3, 0.5) * mix('dungeon', 'run'), rate: rand(0.95, 1.1), light: { type: 'steps', pan: from } });
        if (len) {
          p.pan.setValueAtTime(from, t);
          p.pan.linearRampToValueAtTime(-from * rand(0.4, 1), t + len);
          g.gain.setValueAtTime(1, t);
          g.gain.linearRampToValueAtTime(0.15, t + len); // vão se afastando
          lp.frequency.setValueAtTime(3500, t);
          lp.frequency.linearRampToValueAtTime(900, t + len);
        }
      }
      return t + this.gap(25, 70);
    });
    this.task((t) => { // murmúrios ao longe: abafados (sem palavras) e com muito eco
      if (t > this.ac.currentTime + 1) {
        const lp = this.filt('lowpass', rand(500, 900));
        lp.connect(this.place(bus, rand(-1, 1), 2));
        const e = this.sampleBuf('murmur-far');
        if (e.buf) {
          const len = rand(4, 9); const off = rand(0, Math.max(0, e.buf.duration - len));
          const s = this.ac.createBufferSource(); s.buffer = e.buf; s.playbackRate.value = rand(0.8, 0.92);
          const g = this.amp(0);
          const v = rand(0.15, 0.3) * mix('dungeon', 'murmurs');
          g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(v, t + len * 0.4); g.gain.linearRampToValueAtTime(0, t + len);
          s.connect(g).connect(lp);
          s.start(t, off, len + 0.1);
        }
      }
      return t + this.gap(30, 80);
    });
  }
  /** Floresta de RPG: pássaros, folhas e um pica-pau de vez em quando. */
  make_woodland(bus) {
    this.make_forest(bus);
    this.task((t) => {
      if (t > this.ac.currentTime + 1) {
        const d = this.place(bus, rand(-0.9, 0.9), 0.6); let tt = t;
        for (let k = 0, n = Math.floor(rand(10, 18)); k < n; k++) { this.burst(d, tt, { freq: rand(1100, 1400), q: 4, vol: 0.25, len: 0.02 }); tt += 0.055; }
      }
      return t + rand(10, 25);
    });
  }

  /** Pântano: coro de sapos, poucos grilos e bolhas de lama. */
  make_swamp(bus) {
    const frogs = [0, 1, 2, 3].map(() => ({ d: this.place(bus, rand(-0.9, 0.9), 0.4), f: rand(180, 420) }));
    this.task((t) => { const fr = pick(frogs); this.frog(fr.d, t, { f: fr.f, vol: rand(0.12, 0.25) }); return t + rand(0.3, 1.5); });
    const few = this.amp(0.5); few.connect(bus); this.make_crickets(few);
    this.task((t) => { this.blop(this.place(bus, rand(-0.6, 0.6), 0.3), t, { f: rand(70, 120), vol: 0.2 }); return t + rand(1.5, 5); });
    const s = this.noise('brown'); s.connect(this.filt('lowpass', 300)).connect(this.amp(0.12)).connect(bus); // ar úmido parado
  }

  /** Batalha: tambores de guerra em ritmo, espadas se chocando, metal ao longe. */
  make_battle(bus) {
    const drums = this.place(bus, 0, 0.5);
    const beat = 60 / rand(92, 108);
    const pattern = [1, 0, 0.6, 0.6, 1, 0, 0.6, 0]; // "BUM . bum bum BUM . bum ."
    let step = 0;
    this.task((t) => {
      const v = pattern[step++ % pattern.length];
      if (v) this.drum(drums, t, { f: v > 0.8 ? 55 : 75, vol: 0.9 * v, len: 0.7 });
      return t + beat / 2;
    });
    const clashes = [-0.8, -0.4, 0.3, 0.7].map((p) => this.place(bus, p, 0.5));
    this.task((t) => { // golpes de espada, às vezes em sequência
      const d = pick(clashes);
      for (let k = 0, n = Math.random() < 0.4 ? 3 : 1; k < n; k++) this.clank(d, t + k * rand(0.2, 0.35), { f: rand(1300, 2600), vol: rand(0.15, 0.3), dur: rand(0.6, 1.2) });
      return t + rand(0.6, 3);
    });
    this.task((t) => { this.clank(this.place(bus, rand(-1, 1), 1.2), t, { f: rand(400, 800), vol: 0.1, dur: 1.5 }); return t + rand(3, 8); }); // escudos ao longe
    const windBus = this.amp(0.4); windBus.connect(bus);
    this.make_wind(windBus, 0.3);
  }

  /** Magia arcana: drone místico + sininhos cristalinos numa escala "mágica". */
  make_arcane(bus) {
    this.drone(this.place(bus, 0, 0.8), [110, 164.8, 220], { vol: 0.05, type: 'triangle', lp: 1200 });
    const notes = [880, 987.8, 1174.7, 1318.5, 1568, 1760, 2093]; // pentatônica aguda
    this.task((t) => {
      const d = this.place(bus, rand(-1, 1), 1.2);
      let tt = t;
      for (let k = 0, n = Math.floor(rand(1, 6)); k < n; k++) { this.bell(d, tt, { f: pick(notes), dur: 3, vol: 0.05, partials: [[1, 1], [2, 0.3], [3.01, 0.15]] }); tt += rand(0.06, 0.25); }
      return t + rand(1, 4);
    });
    this.task((t) => { // "brilho": varredura aguda subindo
      this.chirp(this.place(bus, rand(-0.8, 0.8), 1), t, { f0: 1500, f1: 6000, len: 0.6, vol: 0.03 });
      return t + rand(4, 10);
    });
  }

  /** Necromancia: drone dissonante (trítono) que pulsa, vento uivando e ossos batendo. */
  make_necro(bus) {
    this.drone(this.place(bus, 0, 0.7), [55, 77.8, 82.4], { vol: 0.07, type: 'sawtooth', lp: 500 });
    this.make_wind(bus, 0.6);
    this.task((t) => { // ossos: estalos secos de madeira
      const d = this.place(bus, rand(-0.8, 0.8), 0.6); let tt = t;
      for (let k = 0, n = Math.floor(rand(2, 6)); k < n; k++) { this.burst(d, tt, { freq: rand(700, 1400), q: 5, vol: 0.3, len: 0.03 }); tt += rand(0.05, 0.2); }
      return t + rand(4, 12);
    });
  }

  /** Covil do dragão: respiração enorme, rugido (ruído distorcido), ronco e gotas. */
  make_dragon(bus) {
    this.make_rumble(bus);
    this.make_drips(bus);
    this.task((t) => {
      const inh = rand(1.5, 2.5); const exh = rand(2, 3);
      const s = this.noise('brown', t, inh + exh + 0.2);
      const bp = this.filt('bandpass', 180, 0.8);
      bp.frequency.setValueAtTime(250, t);
      bp.frequency.linearRampToValueAtTime(400, t + inh);
      bp.frequency.exponentialRampToValueAtTime(120, t + inh + exh);
      const g = this.amp(0);
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(0.25, t + inh);
      g.gain.linearRampToValueAtTime(0.9, t + inh + 0.3);
      g.gain.exponentialRampToValueAtTime(0.001, t + inh + exh);
      s.connect(bp).connect(g).connect(this.place(bus, rand(-0.3, 0.3), 0.6));
      if (Math.random() < 0.2) { // rugido: ruído grave distorcido que cresce e some (sem voz)
        const r0 = t + inh + exh; const rd = rand(2, 3);
        const n = this.noise('brown', r0, rd + 0.1);
        const ws = this.ac.createWaveShaper(); ws.curve = distortionCurve(20);
        const lp = this.filt('lowpass', 300);
        lp.frequency.setValueAtTime(300, r0); lp.frequency.linearRampToValueAtTime(900, r0 + rd * 0.3); lp.frequency.exponentialRampToValueAtTime(150, r0 + rd);
        const rg = this.amp(0);
        rg.gain.setValueAtTime(0, r0); rg.gain.linearRampToValueAtTime(0.7, r0 + rd * 0.3); rg.gain.exponentialRampToValueAtTime(0.001, r0 + rd);
        n.connect(ws).connect(lp).connect(rg).connect(this.place(bus, 0, 0.9));
      }
      return t + inh + exh + rand(1, 4);
    });
  }

  /** Caverna de gelo: vento assobiando, estalos de gelo e cristais tilintando. */
  make_ice(bus) {
    this.make_wind(bus, 0.7);
    this.make_drips(bus);
    this.task((t) => { // gelo rachando: estalo + "ping" agudo ressonante
      const d = this.place(bus, rand(-0.9, 0.9), 1);
      this.burst(d, t, { type: 'highpass', freq: 2500, vol: 0.35, len: 0.05 });
      this.bell(d, t, { f: rand(2500, 4500), dur: 0.9, vol: 0.05, partials: [[1, 1], [1.73, 0.4]] });
      return t + rand(4, 12);
    });
    this.task((t) => { this.bell(this.place(bus, rand(-1, 1), 1.3), t, { f: rand(3000, 5000), dur: 2, vol: 0.025 }); return t + rand(2, 6); });
  }

  /** Templo: órgão suave (acorde sustentado), sino grande e sininhos. */
  make_temple(bus) {
    this.drone(this.place(bus, 0, 1), [130.8, 196, 261.6, 329.6], { vol: 0.04, type: 'triangle', lp: 1500 });
    this.task((t) => { if (t > this.ac.currentTime + 1) this.bell(this.place(bus, 0, 1.2), t, { f: rand(85, 110), dur: 9, vol: 0.35 }); return t + rand(15, 30); });
    this.task((t) => { this.bell(this.place(bus, rand(-0.8, 0.8), 1), t, { f: pick([1046.5, 1318.5, 1568]), dur: 3, vol: 0.04 }); return t + rand(5, 12); });
  }

  /** Inferno: fogo enorme, lava borbulhando, vapor chiando e metal batendo ao longe. */
  make_hell(bus) {
    this.preload(['fire', 'growl-1', 'growl-2', 'chains-1', 'chains-2', 'thunder-far-1', 'thunder-far-2', 'cave-wind']);
    const h = (k) => mix('hell', k);
    // MURALHA DE FOGO: a lareira gravada tocada bem mais devagar vira um
    // incêndio enorme rugindo; duas cópias em velocidades diferentes, uma de cada lado
    if (h('inferno')) {
      for (const [pan, rate] of [[-0.5, 0.55], [0.5, 0.7]]) {
        const lp = this.filt('lowpass', 2500); lp.connect(this.place(bus, pan, 0.35));
        const g = this.amp(0); g.connect(lp);
        this.wander(g.gain, 0.6 * h('inferno'), 1.1 * h('inferno'), 1, 4); // o fogo "respira"
        this.sampleBedRate(g, 'fire', 1, rate);
      }
    }
    if (h('synthfire')) { const f = this.amp(h('synthfire')); f.connect(bus); this.make_fire(f); }
    // VENTO DO ABISMO: o vento da caverna bem grave
    if (h('wind')) {
      const lp = this.filt('lowpass', 700); lp.connect(this.place(bus, 0, 0.8));
      this.sampleBedRate(lp, 'cave-wind', 0.6 * h('wind'), 0.6);
    }
    if (h('rumble')) { const r = this.amp(1.3 * h('rumble')); r.connect(bus); this.make_rumble(r); }
    if (h('drone')) this.drone(this.place(bus, 0, 0.6), [41.2, 58.3], { vol: 0.16 * h('drone'), type: 'sawtooth', lp: 260 }); // grave dissonante
    if (h('flares')) this.task((t) => { // labaredas subindo
      const d = rand(1.2, 3);
      const s = this.noise('brown', t, d + 0.1);
      const lp = this.filt('lowpass', 300);
      lp.frequency.setValueAtTime(300, t); lp.frequency.linearRampToValueAtTime(1600, t + d * 0.3); lp.frequency.exponentialRampToValueAtTime(200, t + d);
      const g = this.amp(0);
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(1.1 * h('flares'), t + d * 0.3); g.gain.exponentialRampToValueAtTime(0.001, t + d);
      s.connect(lp).connect(g).connect(this.place(bus, rand(-0.8, 0.8), 0.4));
      return t + this.gap(0.8, 3);
    });
    if (h('lava')) this.task((t) => { this.blop(this.place(bus, rand(-0.8, 0.8), 0.5), t, { f: rand(40, 80), vol: 0.6 * h('lava') }); return t + this.gap(0.3, 1.5); }); // lava borbulhando
    if (h('steam')) this.task((t) => { // vapor saindo das fendas
      const d = rand(1, 2.5);
      const s = this.noise('white', t, d + 0.1);
      const g = this.amp(0);
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.18 * h('steam'), t + 0.2); g.gain.exponentialRampToValueAtTime(0.001, t + d);
      s.connect(this.filt('highpass', 3500)).connect(g).connect(this.place(bus, rand(-0.9, 0.9), 0.3));
      return t + this.gap(4, 10);
    });
    if (h('eruptions')) this.task((t) => { // ERUPÇÕES: estrondo grave ao longe (trovão gravado, bem lento) + clarão laranja
      if (t > this.ac.currentTime + 1) {
        const lp = this.filt('lowpass', 900); lp.connect(this.place(bus, rand(-0.9, 0.9), 0.7));
        const played = this.slice(lp, ['thunder-far-1', 'thunder-far-2'], t, { max: rand(3, 6), vol: rand(0.6, 1) * h('eruptions'), rate: rand(0.5, 0.65), light: { type: 'boom' } });
        if (!played) this.drum(lp, t, { f: 45, vol: 0.8 * h('eruptions'), len: 1.5 });
      }
      return t + this.gap(8, 20);
    });
    if (h('beasts')) this.task((t) => { // FERAS: rosnados graves (bicho de verdade, bem mais lento) com eco -> pulso vermelho
      if (t > this.ac.currentTime + 1) {
        const lp = this.filt('lowpass', rand(900, 1600)); lp.connect(this.place(bus, rand(-1, 1), 1.2));
        this.slice(lp, ['growl-1', 'growl-2'], t, { max: rand(2, 5), vol: rand(0.5, 0.8) * h('beasts'), rate: rand(0.45, 0.65), light: { type: 'growl' } });
      }
      return t + this.gap(10, 25);
    });
    if (h('chains')) this.task((t) => { // correntes arrastando e grilhões
      if (t > this.ac.currentTime + 1) {
        const lp = this.filt('lowpass', 2500); lp.connect(this.place(bus, rand(-1, 1), 1.2));
        this.slice(lp, ['chains-1', 'chains-2'], t, { max: rand(1.5, 3), vol: rand(0.2, 0.35) * h('chains'), rate: rand(0.6, 0.8) });
        this.clank(this.place(bus, rand(-1, 1), 1.3), t + rand(1, 3), { f: rand(120, 220), vol: 0.25 * h('chains'), dur: 3 });
      }
      return t + this.gap(6, 15);
    });
  }
  /** Noite na estrada: grilos, brisa, coruja e cascos de cavalo passando ao longe. */
  make_nightroad(bus) {
    this.make_crickets(bus);
    this.make_wind(bus, 0.3);
    this.task((t) => { if (t > this.ac.currentTime + 1) this.owl(this.place(bus, rand(-0.9, 0.9), 0.9), t, 0.1); return t + rand(18, 40); });
    this.task((t) => { // cavalo: "toc-toc" em ritmo de trote passando da esquerda para a direita
      if (t > this.ac.currentTime + 1) {
        const p = this.ac.createStereoPanner(); p.connect(bus);
        p.pan.setValueAtTime(-1, t); p.pan.linearRampToValueAtTime(1, t + 6);
        const g = this.amp(0); g.connect(p);
        g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(1, t + 3); g.gain.linearRampToValueAtTime(0, t + 6);
        for (let tt = t; tt < t + 6; tt += 0.42) { this.burst(g, tt, { freq: 900, q: 3, vol: 0.2, len: 0.04 }); this.burst(g, tt + 0.13, { freq: 1100, q: 3, vol: 0.15, len: 0.04 }); }
      }
      return t + rand(40, 80);
    });
  }

  /** Tigelas tibetanas (meditação): notas longas e puras, bem espaçadas. */
  make_bowls(bus) {
    this.task((t) => {
      this.bell(this.place(bus, rand(-0.6, 0.6), 1), t, { f: pick([196, 220, 261.6, 293.7, 329.6]), dur: 12, vol: 0.1, partials: [[1, 1], [2.71, 0.35], [5.1, 0.1]] });
      return t + rand(8, 16);
    });
  }

  /* ================= trovão ================= */

  /**
   * Trovão: só o ronco (o estalo e o "rasgo" do começo foram tirados porque
   * soavam como um "tick"). Ronco: ruído grave cujo filtro vai fechando, com vários estrondos
   *     rolando por 4 a 9 s. Longe = mais grave, mais longo e mais baixo.
   * near: 0 (longe) a 1 (em cima de você).
   */
  /**
   * Trovão GRAVADO (de verdade). Perto: um dos estalos fortes; longe: um dos
   * roncos distantes, abafado e mais lento. Devolve false se as gravações
   * ainda não carregaram (aí usamos o sintetizado).
   */
  thunderRec(t, near, long, gain, light) {
    const close = near > 0.55;
    const key = pick(close ? ['thunder-close-1', 'thunder-close-2', 'thunder-close-3'] : ['thunder-far-1', 'thunder-far-2']);
    if (!mix('thunder', 'rec')) return false; // gravado desligado no painel: usa o sintetizado
    const e = this.sampleBuf(key);
    if (!e.buf) return false;
    const vol = gain * (0.35 + 1.1 * near) * mix('thunder', 'rec');
    const out = this.place(this.thunderRecBus, rand(-0.6, 0.6), 0.15 + 0.5 * (1 - near));
    const lp = this.filt('lowpass', 700 + 14000 * near * near); // longe = abafado
    lp.connect(out);
    const rate = rand(0.94, 1.04) - 0.08 * (1 - near); // longe = um pouco mais grave e lento
    this.sampleOnce(lp, key, t, { vol, rate });
    // a luz segue o volume da gravação (envelope calculado ao carregar)
    if (light) this.thunderEnvs.push({ t0: t, env: e.env, rate, vol: vol * (0.4 + 0.6 * near) });
    if (long) { // ronco que demora a ir embora: um trovão distante emenda no fim
      const tail = pick(['thunder-far-1', 'thunder-far-2']);
      const te = this.sampleBuf(tail);
      if (te.buf) {
        const t2 = t + rand(1.5, 3);
        this.sampleOnce(this.place(this.thunderRecBus, rand(-0.8, 0.8), 0.6), tail, t2, { vol: vol * 0.45, rate: 0.9 });
        if (light) this.thunderEnvs.push({ t0: t2, env: te.env, rate: 0.9, vol: vol * 0.45 * 0.4 });
      }
    }
    if (near > 0.7) { // raio em cima: grave que faz a caixa tremer
      const sub = this.noise('brown', t, 3);
      const sg = this.amp(0);
      sg.gain.setValueAtTime(0, t);
      sg.gain.linearRampToValueAtTime(vol * 0.9, t + 0.08);
      sg.gain.setTargetAtTime(0, t + 0.3, 0.6);
      sub.connect(this.filt('lowpass', 70)).connect(sg).connect(this.thunderRecBus);
    }
    return true;
  }

  thunderAt(dest, t, near = 0.8, long = false, gain = 1) {
    if (this.thunderRec(t, near, long, gain, dest === this.thunderBus)) return; // só o trovão do relâmpago mexe na luz
    // SINTETIZADO (reserva, se as gravações não carregarem).
    // DISTÂNCIA: perto = forte, claro, ataque rápido e pouco eco; longe =
    // fraco, abafado, cresce devagar e é quase todo eco.
    const pan0 = rand(-0.6, 0.6);
    const out = this.place(dest, pan0, 0.4 + 0.6 * (1 - near));
    const loud = gain * (0.5 + 2.4 * near) * mix('thunder', 'level'); // bem acima da chuva; o limitador segura o pico
    // Sem estalo/"tick" no começo: o usuário achou estranho. O impacto do
    // raio perto vem só do ronco subindo rápido e do grave.
    const len = rand(4, 6) + 3 * (1 - near) + (long ? rand(4, 8) : 0); // alguns roncos demoram a ir embora
    const s = this.noise('brown', t, len + 0.2);
    // O filtro começa aberto (estrondo "claro") e vai fechando (ronco ao longe).
    // Não descemos abaixo de ~180 Hz: caixinha de PC/notebook quase não toca
    // grave muito baixo, e o trovão sumiria ("xoxo").
    const lp = this.filt('lowpass', 300 + 1300 * near);
    lp.frequency.setValueAtTime(300 + 1300 * near, t);
    lp.frequency.exponentialRampToValueAtTime(180, t + len);
    const g = this.amp(0);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(loud, t + rand(0.04, 0.12) + 1.2 * (1 - near) ** 1.5);
    // o ronco "rola" pelo céu: atravessa um pouco o estéreo enquanto dura
    out.pan.setValueAtTime(pan0, t);
    out.pan.linearRampToValueAtTime(Math.max(-1, Math.min(1, pan0 + rand(-0.7, 0.7))), t + len);
    let tt = t + 0.4;
    let peak = loud;
    while (tt < t + len - 1) { // estrondos rolando, cada um um pouco mais fraco
      peak *= rand(0.7, 0.95);
      g.gain.setTargetAtTime(peak * rand(0.3, 0.6), tt, 0.12);
      tt += rand(0.15, 0.4);
      g.gain.setTargetAtTime(peak, tt, 0.08);
      tt += rand(0.3, 0.9);
    }
    g.gain.setTargetAtTime(0, tt, (t + len - tt) / 3);
    s.connect(lp).connect(g).connect(out);
    // "rosnado" na região média (150-600 Hz): é o que dá corpo em caixa pequena
    const mid = this.noise('pink', t, len + 0.2);
    const mb = this.filt('bandpass', 300, 0.8);
    const mg = this.amp(0.5);
    mid.connect(mb).connect(mg);
    g.connect(mg.gain); // segue o mesmo envelope do ronco
    mg.gain.value = 0;
    mg.connect(out);
    const sub = this.noise('brown', t, len); // graves que fazem a caixa "tremer"
    const sl = this.filt('lowpass', 70);
    const sg = this.amp(0);
    sg.gain.setValueAtTime(0, t);
    // raio perto: grave mais forte e mais longo, o "estremecer"
    sg.gain.linearRampToValueAtTime(loud * (0.6 + 0.8 * near * near), t + 0.2);
    sg.gain.setTargetAtTime(0, t + 0.6 + 1.5 * near, len / 4);
    sub.connect(sl).connect(sg).connect(out);
  }

  /**
   * Trovão sincronizado com a luz. `delay` vem da cena: ela já sabe quando a
   * luz do relâmpago vai aparecer, e o som é marcado para o mesmo instante
   * (o ronco começa logo depois do clarão, como na vida real).
   */
  thunder(near = 0.8, delay = 0.15, strokes = [0], long = false) {
    this.ensure();
    this.preload(['thunder-close-1', 'thunder-close-2', 'thunder-close-3', 'thunder-far-1', 'thunder-far-2']); // 1º relâmpago ainda sai sintetizado; os próximos, gravados
    // A cena manda o clarão AGORA, e a fita só mostra lightDelay ms depois.
    // O trovão vem `delay` s depois do clarão VISTO (luz é mais rápida que o
    // som: ~0,15 s se perto, ~1 s se longe). Descontamos o atraso da placa.
    const lat = this.ac.outputLatency || this.ac.baseLatency || 0;
    const t = this.ac.currentTime + Math.max(0, delay + this.lightDelay / 1000 - lat);
    this.thunderAt(this.thunderBus, t, near, long);
    // cada descarga extra do clarão vira mais um estrondo por cima: somados dão o "barulhão"
    for (const s of strokes.slice(1)) this.thunderAt(this.thunderBus, t + s, near * rand(0.8, 1), false, 0.6);
    // "ducking": a chuva e o vento baixam ~6 dB enquanto o trovão ronca,
    // como o ouvido faz naturalmente; depois voltam devagar
    for (const layer of this.layers.values()) {
      layer.bus.gain.setTargetAtTime(0.5 * layer.level, t, 0.05);
      layer.bus.gain.setTargetAtTime(layer.level, t + 1.5 + 2 * near, 0.8);
    }
  }
}

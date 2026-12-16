/**
 * musicsync.js: modo "Music Sync". A fita pisca na batida da música, em tempo
 * real, ouvindo uma ENTRADA DE ÁUDIO (microfone, Mixagem estéreo, VB-Cable).
 * Não compartilha tela (não usa getDisplayMedia).
 *
 * São 4 peças independentes, nesta ordem no caminho do som até a luz:
 *
 *   entrada de áudio ──► BeatAnalyzer ──► MusicLight ──► LightSender ──► fita
 *   (getUserMedia)       (FFT, batida,    (pulso de      (limite do
 *                         BPM)             brilho, cor)   Bluetooth)
 *
 * Cada peça só conhece a seguinte pelos números que entrega. Assim dá para
 * mexer no visual (MusicLight / STYLES) sem tocar na detecção, e vice-versa.
 *
 * O QUE VOCÊ VAI QUERER EDITAR COM MAIS FREQUÊNCIA
 *  - STYLES:  como a luz reage em cada estilo (suave, balada, frenético).
 *  - AUTO:    quando o modo automático escolhe cada estilo.
 *  - LINK:    limite de comandos por segundo e quanto atraso é aceitável.
 *  - MOODS:   paletas por clima da música (Spotify), em spotify-moods abaixo.
 */
import * as P from './protocol.js';
import { makeClock } from './clock.js';

/* ================================================================== */
/* 1. CONFIGURAÇÃO (edite aqui)                                        */
/* ================================================================== */

/**
 * Estilos de reação. Todos os números de brilho vão de 0 a 1 (depois viram %).
 *  floor        brilho de fundo entre as batidas
 *  peak         brilho máximo de uma batida forte
 *  minPulse     0-1: quanto do pulso uma batida FRACA já dá (0 = quase nada)
 *  decayMs      tempo para o pulso cair ~63% de volta ao fundo (decaimento suave)
 *  levelFollow  quanto o volume geral levanta o fundo (0 = nada)
 *  colorChangeAt  força mínima (0-1) da batida para TROCAR de cor da paleta
 *  hueKick      graus que uma batida fraca "empurra" a cor (variação dentro da paleta)
 *  glideMs      tempo da transição de cor (0 = troca seca, na hora)
 *  whiteFlashAt força para virar flash branco (null = nunca). Custa 2 comandos
 *               extras por batida (branco e volta), então use com cuidado.
 */
export const STYLES = {
  balada: {
    name: '🌙 Balada', floor: 0.3, peak: 0.75, minPulse: 0.35, decayMs: 700,
    levelFollow: 0.3, colorChangeAt: 0.9, hueKick: 8, glideMs: 2500, whiteFlashAt: null,
  },
  suave: {
    name: '🌊 Suave', floor: 0.15, peak: 0.9, minPulse: 0.25, decayMs: 350,
    levelFollow: 0.2, colorChangeAt: 0.7, hueKick: 18, glideMs: 800, whiteFlashAt: null,
  },
  frenetico: {
    name: '🔥 Frenético', floor: 0.03, peak: 1, minPulse: 0.45, decayMs: 170,
    levelFollow: 0, colorChangeAt: 0.45, hueKick: 30, glideMs: 0, whiteFlashAt: null,
  },
};

/**
 * Modo automático: escolhe o estilo pelo jeito da música. Precisa ficar
 * `holdMs` na mesma condição para trocar (senão pularia entre estilos a
 * cada virada de bateria).
 *  bassShare   parte do som que é grave (0-1), média dos últimos segundos
 *  beatsPerSec batidas por segundo detectadas nos últimos 4 s
 */
export const AUTO = {
  frenetico: { minBpm: 125, minBassShare: 0.3, minBeatsPerSec: 1.6 },
  balada: { maxBpm: 95, maxBeatsPerSec: 0.9 },
  holdMs: 4000,
};

/**
 * Limite do Bluetooth.
 *  maxPerSec      comandos por segundo (o slider da tela muda este valor)
 *  maxBeatLagMs   se uma batida não conseguiu sair em até X ms, ela é
 *                 descartada: o pulso já teria passado, mandar atrasado só
 *                 deixa a luz fora do ritmo.
 *  minBriStep     só manda brilho se mudou pelo menos isso (em %)
 *  minHueStep / minSatStep  idem para a cor
 */
export const LINK = { maxPerSec: 12, maxBeatLagMs: 150, minBriStep: 3, minHueStep: 6, minSatStep: 0.08 };

/** Paleta usada quando o Spotify não está conectado (ou nada tocando). */
export const DEFAULT_PALETTE = [
  { hue: 300, sat: 1 }, { hue: 230, sat: 1 }, { hue: 190, sat: 1 }, { hue: 270, sat: 1 }, { hue: 340, sat: 1 },
];

/**
 * Paletas por "clima" (só com Spotify). A primeira regra que casar vence.
 * `title` olha o nome da música, `artist` o nome do artista. Edite à vontade.
 * Se nada casar, usa as cores da capa do álbum; sem capa, DEFAULT_PALETTE.
 */
export const MOODS = [
  { name: 'Sombrio (azulado)', title: /fear of the dark|dark|night|noite|moon|lua|ocean|mar\b|rain|chuva|cold|frio|ice|gelo|blue|azul|ghost/i,
    palette: [{ hue: 220, sat: 1 }, { hue: 240, sat: 0.9 }, { hue: 200, sat: 0.8 }, { hue: 260, sat: 1 }] },
  { name: 'Agressivo (vermelho)', title: /fire|fogo|blood|sangue|hell|inferno|kill|rage|raiva|war\b|guerra|burn|angel of death|master of puppets/i,
    palette: [{ hue: 0, sat: 1 }, { hue: 12, sat: 1 }, { hue: 345, sat: 1 }, { hue: 25, sat: 1 }] },
  { name: 'Romântico (rosa)', title: /love|amor|heart|coração|kiss|beijo/i,
    palette: [{ hue: 330, sat: 0.85 }, { hue: 300, sat: 0.7 }, { hue: 350, sat: 0.9 }] },
  { name: 'Alegre (quente)', title: /sun|sol\b|summer|verão|happy|feliz|dance|dança|party|festa/i,
    palette: [{ hue: 40, sat: 1 }, { hue: 25, sat: 1 }, { hue: 55, sat: 0.9 }, { hue: 320, sat: 0.9 }] },
  { name: 'Agressivo (vermelho)', artist: /slayer|metallica|pantera|megadeth|sepultura|slipknot|rammstein|lamb of god|kreator|cannibal corpse|machine head|arch enemy|system of a down/i,
    palette: [{ hue: 0, sat: 1 }, { hue: 12, sat: 1 }, { hue: 345, sat: 1 }, { hue: 25, sat: 1 }] },
];

/** Escolhe a paleta: clima pelo título/artista > capa do álbum > padrão. */
export function choosePalette(track, coverPalette) {
  if (track) {
    for (const m of MOODS) {
      if ((m.title && m.title.test(track.name)) || (m.artist && m.artist.test(track.artist))) {
        return { palette: m.palette, why: `${m.name}, pelo ${m.title ? 'título' : 'artista'}` };
      }
    }
    if (coverPalette?.length) return { palette: coverPalette, why: 'cores da capa do álbum' };
  }
  return { palette: DEFAULT_PALETTE, why: 'paleta padrão' };
}

/* ================================================================== */
/* 2. ANÁLISE DO ÁUDIO                                                 */
/* ================================================================== */

const clamp = (v, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));
const dB = (x) => 10 * Math.log10(x + 1e-12);

/** Lista as entradas de áudio. Sem permissão dada antes, os nomes vêm vazios. */
export async function listInputs() {
  const all = await navigator.mediaDevices.enumerateDevices();
  return all.filter((d) => d.kind === 'audioinput' && d.deviceId !== 'communications');
}
/** Nomes que costumam ser "o som do PC" e não um microfone de verdade. */
export const isLoopback = (label) => /mixagem|stereo mix|est[ée]reo|cable|vb-audio|voicemeeter|loopback|what u hear/i.test(label);

export class BeatAnalyzer {
  constructor() {
    // valores iniciais; o app sobrescreve com os sliders
    this.threshold = 1.3; // batida = grave > 1,3 x a média do último segundo
    this.minGapMs = 200; // intervalo mínimo entre batidas
    this.sensitivity = 60; // 0-100
    this.fftSize = 2048;
    this.onFrame = null; // recebe o resultado de cada análise
  }

  async start(deviceId) {
    // POR QUE DESLIGAR OS 3 FILTROS: eles existem para chamadas de voz.
    //  echoCancellation  apaga o som que "parece" vir das caixas: a música!
    //  noiseSuppression  trata batida constante como ruído e abafa o grave
    //  autoGainControl   sobe e desce o volume sozinho: a batida some na média
    const audio = { echoCancellation: false, noiseSuppression: false, autoGainControl: false };
    if (deviceId) audio.deviceId = { exact: deviceId };
    this.stream = await navigator.mediaDevices.getUserMedia({ audio });
    const track = this.stream.getAudioTracks()[0];
    this.label = track?.label ?? '';
    track?.addEventListener('ended', () => this.onEnded?.()); // cabo/dispositivo removido

    this.ac = new AudioContext({ latencyHint: 'interactive' });
    if (this.ac.state === 'suspended') await this.ac.resume();
    this.src = this.ac.createMediaStreamSource(this.stream);
    this.an = this.ac.createAnalyser();
    this.an.fftSize = this.fftSize;
    // 0 = sem "média entre quadros". A suavização do navegador borra o ataque do bumbo.
    this.an.smoothingTimeConstant = 0;
    this.src.connect(this.an); // NÃO liga na saída (destination): ia dar eco/microfonia
    this.freq = new Float32Array(this.an.frequencyBinCount);

    this.hist = []; // [{t, e}] energia do grave no último ~1 s (média móvel)
    this.beats = []; // horários das batidas (para BPM e densidade)
    this.strengths = [];
    this.lastBeat = 0;
    this.peak = { bass: 1e-9, mid: 1e-9, treble: 1e-9 };
    this.bassShare = 0.4;
    this.bpm = 0;
    this.lastT = performance.now();
    this.running = true;

    // LOOP: requestAnimationFrame com a janela visível (~60x/s, sincronizado
    // com a tela, ótimo para o medidor). Com a janela minimizada o navegador
    // PARA o requestAnimationFrame; aí um relógio em Worker (clock.js) assume,
    // a cada 20 ms, e a luz continua na batida.
    const raf = () => {
      if (!this.running) return;
      if (!document.hidden) this.step();
      requestAnimationFrame(raf);
    };
    requestAnimationFrame(raf);
    this.bg = makeClock(20, () => { if (this.running && document.hidden) this.step(); });
  }

  /** Soma a POTÊNCIA das faixas de frequência entre lo e hi (Hz). */
  band(lo, hi) {
    const hz = this.ac.sampleRate / this.an.fftSize; // largura de cada "fatia" da FFT
    const a = Math.max(1, Math.round(lo / hz)); // fatia 0 = 0 Hz (corrente contínua): pula
    const b = Math.min(this.freq.length - 1, Math.round(hi / hz));
    let s = 0;
    // getFloatFrequencyData dá decibéis; 10^(dB/10) volta para potência, que dá para somar
    for (let i = a; i <= b; i++) s += 10 ** (this.freq[i] / 10);
    return s;
  }

  step() {
    const now = performance.now();
    const dt = Math.min(0.1, (now - this.lastT) / 1000);
    this.lastT = now;
    this.an.getFloatFrequencyData(this.freq);
    const bass = this.band(20, 150);
    const mid = this.band(150, 2000);
    const treble = this.band(2000, 10000);

    // Pico de referência de cada faixa: sobe na hora, cai ~6 dB a cada 4 s.
    // É o "ganho automático" do app: o medidor e a força da batida ficam
    // parecidos com volume alto ou baixo.
    const fall = 10 ** (-6 / 10 * dt / 4);
    for (const [k, v] of Object.entries({ bass, mid, treble })) this.peak[k] = Math.max(v, this.peak[k] * fall, 1e-9);
    const meter = (k, v) => clamp((dB(v) - dB(this.peak[k]) + 30) / 30); // últimos 30 dB viram 0-1

    // MÉDIA MÓVEL do grave no último segundo (sem contar o quadro atual)
    while (this.hist.length && now - this.hist[0].t > 1000) this.hist.shift();
    const avg = this.hist.length ? this.hist.reduce((s, h) => s + h.e, 0) / this.hist.length : 0;
    this.hist.push({ t: now, e: bass });

    // PORTÃO DE SENSIBILIDADE: o grave precisa estar perto do pico recente.
    // Sensibilidade 0 -> só o que está até 6 dB abaixo do pico conta;
    // 100 -> até 36 dB abaixo (pega batidas bem fracas, e mais ruído).
    const gate = this.peak.bass * 10 ** (-(6 + 0.3 * this.sensitivity) / 10);
    const ratio = avg > 0 ? bass / avg : 0;
    let beat = null;
    if (this.hist.length > 10 && ratio > this.threshold && bass > gate && bass > 1e-9
        && now - this.lastBeat >= this.minGapMs) {
      // FORÇA 0-1: quanto passou do limiar + quão alto está perto do pico
      const over = clamp((ratio - this.threshold) / this.threshold);
      const loud = clamp((dB(bass) - dB(this.peak.bass) + 20) / 20);
      const strength = clamp((0.55 * over + 0.45 * loud) * (0.7 + 0.6 * this.sensitivity / 100));
      beat = { strength, time: now };
      this.lastBeat = now;
      this.beats.push(now);
      this.strengths.push(strength);
      this.updateBpm(now);
    }
    while (this.beats.length && now - this.beats[0] > 8000) { this.beats.shift(); this.strengths.shift(); }

    // quanto do som é grave (em amplitude, não potência: senão o grave sempre domina)
    const sb = Math.sqrt(bass); const sm = Math.sqrt(mid); const st = Math.sqrt(treble);
    if (sb + sm + st > 0) this.bassShare += (sb / (sb + sm + st) - this.bassShare) * Math.min(1, dt / 2);
    const recent = this.beats.filter((t) => now - t < 4000).length;

    this.onFrame?.({
      now, dt, beat,
      bass: meter('bass', bass), mid: meter('mid', mid), treble: meter('treble', treble),
      level: meter('bass', bass + mid + treble),
      bpm: this.bpm, bassShare: this.bassShare, beatsPerSec: recent / 4,
      ratio, avgStrength: this.strengths.length ? this.strengths.reduce((a, b) => a + b, 0) / this.strengths.length : 0,
    });
  }

  /**
   * BPM pela MEDIANA dos intervalos entre batidas (a mediana ignora uma
   * batida perdida ou uma a mais; a média seria puxada por elas).
   * Depois "dobra" para 70-180: se o detector só pega bumbo a cada 2 tempos,
   * 60 BPM vira 120.
   */
  updateBpm(now) {
    const iv = [];
    for (let i = 1; i < this.beats.length; i++) {
      const d = this.beats[i] - this.beats[i - 1];
      if (d >= 250 && d <= 1500) iv.push(d);
    }
    if (iv.length < 4) return;
    iv.sort((a, b) => a - b);
    let bpm = 60000 / iv[Math.floor(iv.length / 2)];
    while (bpm < 70) bpm *= 2;
    while (bpm > 180) bpm /= 2;
    this.bpm = this.bpm ? this.bpm * 0.7 + bpm * 0.3 : bpm; // suaviza o número da tela
    if (Math.abs(this.bpm - bpm) > 25) this.bpm = bpm; // mudou de música: pula direto
  }

  stop() {
    this.running = false;
    this.bg?.stop();
    this.stream?.getTracks().forEach((t) => t.stop());
    this.ac?.close();
    this.onFrame = null;
  }
}

/* ================================================================== */
/* 3. LUZ: pulso de brilho e cor                                       */
/* ================================================================== */

export class MusicLight {
  constructor() {
    this.styleKey = 'auto'; // 'auto' | chave de STYLES
    this.active = 'suave'; // estilo em uso agora (no automático muda sozinho)
    this.candidateSince = 0;
    this.env = 0; // envelope do brilho, 0-1
    this.palette = DEFAULT_PALETTE;
    this.i = 0;
    this.hue = DEFAULT_PALETTE[0].hue;
    this.targetHue = this.hue;
    this.sat = 1;
    this.flash = 0; // 0-1: quanto de "branco" ainda resta do flash
  }

  setPalette(p) {
    this.palette = p?.length ? p : DEFAULT_PALETTE;
    this.i %= this.palette.length;
    this.targetHue = this.palette[this.i].hue; // a próxima transição já vai para a nova paleta
  }

  /** Automático: decide o estilo com "histerese" (precisa persistir holdMs). */
  pickStyle(a) {
    if (this.styleKey !== 'auto') { this.active = this.styleKey; return; }
    if (!a.bpm) return;
    const f = AUTO.frenetico; const b = AUTO.balada;
    const want = a.bpm >= f.minBpm && a.bassShare >= f.minBassShare && a.beatsPerSec >= f.minBeatsPerSec ? 'frenetico'
      : a.bpm <= b.maxBpm || a.beatsPerSec <= b.maxBeatsPerSec ? 'balada' : 'suave';
    // conta há quanto tempo a música "pede" OUTRO estilo (qualquer outro); se
    // passar de holdMs, troca para o que ela pede agora
    if (want === this.active) { this.candidateSince = 0; return; }
    if (!this.candidateSince) this.candidateSince = a.now;
    if (a.now - this.candidateSince >= AUTO.holdMs) { this.active = want; this.candidateSince = 0; }
  }

  /** Recebe a análise de um quadro e devolve { hue, sat, bri (0-1) }. */
  update(a) {
    this.pickStyle(a);
    const st = STYLES[this.active];
    const floor = clamp(st.floor + st.levelFollow * a.level * 0.5);

    if (a.beat) {
      const s = a.beat.strength;
      // PULSO: sobe na hora (ataque instantâneo) até um pico proporcional à força
      const peak = floor + (st.peak - floor) * (st.minPulse + (1 - st.minPulse) * s);
      this.env = Math.max(this.env, peak);
      // COR: batida forte troca de cor da paleta; fraca só empurra um pouco
      const pal = this.palette;
      if (s >= st.colorChangeAt && pal.length > 1) {
        this.i = (this.i + 1 + Math.floor(Math.random() * (pal.length - 1))) % pal.length;
        this.targetHue = pal[this.i].hue;
      } else {
        this.targetHue = pal[this.i].hue + (Math.random() < 0.5 ? -1 : 1) * st.hueKick * s;
      }
      if (st.whiteFlashAt !== null && s >= st.whiteFlashAt) this.flash = 1;
    }

    // DECAIMENTO exponencial de volta ao fundo: rápido no começo, suave no fim
    this.env = floor + (this.env - floor) * Math.exp(-(a.dt * 1000) / st.decayMs);
    // TRANSIÇÃO de cor pelo caminho mais curto da roda
    const dh = ((this.targetHue - this.hue + 540) % 360) - 180;
    this.hue = st.glideMs ? this.hue + dh * (1 - Math.exp(-(a.dt * 1000) / (st.glideMs / 3))) : this.targetHue;
    this.hue = (this.hue + 360) % 360;
    this.flash *= Math.exp(-(a.dt * 1000) / 120);
    const baseSat = this.palette[this.i].sat ?? 1;
    this.sat = baseSat * (1 - (this.flash > 0.5 ? 0.9 : 0));
    return { hue: this.hue, sat: this.sat, bri: this.env };
  }
}

/* ================================================================== */
/* 4. ENVIO PELO BLUETOOTH                                             */
/* ================================================================== */

/**
 * Regras (o "porquê" está no README):
 *  1. NUNCA FILA: não guardamos comandos. Quando abre uma vaga, olhamos a luz
 *     de AGORA e mandamos ela. Comando velho não existe, então não atrasa.
 *  2. Um de cada vez: só escreve quando a escrita anterior terminou.
 *  3. Taxa máxima: espera 1000/maxPerSec ms entre escritas.
 *  4. Batida tem prioridade: o brilho do pulso sai antes de uma troca de cor.
 *     Se a batida não saiu em maxBeatLagMs, é descartada (contamos quantas).
 *  5. Só manda o que mudou o bastante (minBriStep etc.): cada comando é caro.
 */
export class LightSender {
  constructor(conn, getOrder) {
    this.conn = conn;
    this.getOrder = getOrder;
    this.reset();
  }

  reset() {
    this.last = { bri: null, hue: null, sat: null };
    this.busy = false;
    this.lastStart = 0;
    this.pendingBeat = 0;
    this.sentTimes = [];
    this.dropped = 0;
    this.writeMs = 0;
  }

  /** frame = { hue, sat, bri 1-100 }; chamado a cada quadro da análise. */
  offer(frame, beat, now) {
    if (beat) this.pendingBeat = now;
    if (this.pendingBeat && now - this.pendingBeat > LINK.maxBeatLagMs) { this.dropped++; this.pendingBeat = 0; }
    if (this.busy || !this.conn.char) return;
    // conta do INÍCIO da escrita anterior: assim 12/s dá 12/s de verdade
    // (-8 ms: meia volta do loop de 60 quadros/s, senão 12/s viraria 10/s)
    if (now - this.lastStart < 1000 / LINK.maxPerSec - 8) return;

    const L = this.last;
    const briDiff = L.bri === null ? 100 : Math.abs(frame.bri - L.bri);
    const hueDiff = L.hue === null ? 360 : Math.abs(((frame.hue - L.hue + 540) % 360) - 180);
    const colorDue = hueDiff >= LINK.minHueStep || L.sat === null || Math.abs(frame.sat - L.sat) >= LINK.minSatStep;

    let bytes;
    let apply;
    if (this.pendingBeat && briDiff >= 1) {
      bytes = P.brightness(frame.bri); apply = () => { L.bri = frame.bri; };
      this.pendingBeat = 0;
    } else if (colorDue) {
      bytes = P.color(frame.hue, frame.sat, this.getOrder()); apply = () => { L.hue = frame.hue; L.sat = frame.sat; };
    } else if (briDiff >= LINK.minBriStep) {
      bytes = P.brightness(frame.bri); apply = () => { L.bri = frame.bri; };
    } else return;

    this.busy = true;
    const t0 = performance.now();
    this.lastStart = t0;
    this.conn.writeDirect(bytes, { quiet: true })
      .then((ok) => {
        if (!ok) return;
        apply();
        const t = performance.now();
        this.writeMs = t - t0;
        this.sentTimes.push(t);
      })
      .finally(() => { this.busy = false; });
  }

  /** Comandos enviados no último segundo (para o indicador da tela). */
  rate(now) {
    while (this.sentTimes.length && now - this.sentTimes[0] > 1000) this.sentTimes.shift();
    return this.sentTimes.length;
  }
}

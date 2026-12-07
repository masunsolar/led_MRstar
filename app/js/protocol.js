/**
 * protocol.js: monta os bytes dos comandos da fita MR Star.
 *
 * POR QUE UM MÓDULO SÓ PARA ISSO
 * Aqui só existem funções puras: recebem números, devolvem Uint8Array.
 * Não falam com Bluetooth nem com a tela. Isso deixa o protocolo fácil de
 * testar (dá para rodar no Node) e fácil de trocar se um dia você comprar
 * outra fita com outro protocolo.
 *
 * FORMATO DO QUADRO (confirmado na sua fita em 06/12/2026)
 *   BC <opcode> <tamanho> <dados...> 55
 * "tamanho" conta só os dados. Números de 2 bytes são big-endian.
 *
 * REGRA DE SEGURANÇA: só existem aqui os opcodes 01, 04, 05, 06, 07 e 08,
 * que foram observados/documentados. Nada de 02 (ordem de canais gravada no
 * controlador), 03 (qtd. de LEDs), timers, OTA ou reset.
 */

const OP = Object.freeze({
  POWER: 0x01,
  COLOR: 0x04,
  BRIGHTNESS: 0x05,
  EFFECT: 0x06,
  DIRECTION: 0x07,
  SPEED: 0x08,
});

/** Monta BC op len dados 55. */
function frame(op, data) {
  return Uint8Array.from([0xbc, op, data.length, ...data, 0x55]);
}

/** Divide um inteiro de 16 bits em [byte alto, byte baixo] (big-endian). */
const u16 = (n) => [(n >> 8) & 0xff, n & 0xff];
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/* ------------------------------------------------------------------ */
/* Ordem dos canais                                                    */
/* ------------------------------------------------------------------ */

/**
 * O controlador acha que a fita é RGB: o 1º fio recebe o "vermelho" que ele
 * calcula, o 2º o "verde", o 3º o "azul". Mas a SUA fita é GRB: o 1º fio
 * acende o LED verde. Resultado: pedir vermelho acende verde.
 *
 * Correção: se queremos a cor física (r, g, b) e a fita tem a ordem "GRB",
 * então o fio i deve receber o valor do canal ORDEM[i]. Para GRB:
 * fio1 = g, fio2 = r, fio3 = b. Calculamos essa cor "pré-embaralhada" e
 * mandamos o matiz dela. O controlador embaralha de novo e a fita mostra
 * o que queríamos. Isso funciona para qualquer uma das 6 ordens.
 */
const CHANNEL_ORDERS = ['RGB', 'RBG', 'GRB', 'GBR', 'BRG', 'BGR'];

function permuteForStrip({ r, g, b }, order) {
  const want = { R: r, G: g, B: b };
  const [c1, c2, c3] = order.split('');
  return { r: want[c1], g: want[c2], b: want[c3] };
}

/* ------------------------------------------------------------------ */
/* Conversões de cor                                                   */
/* ------------------------------------------------------------------ */

/** HSV (h 0-360, s 0-1, v 0-1) para RGB 0-1. */
function hsvToRgb(h, s, v = 1) {
  const f = (n) => {
    const k = (n + h / 60) % 6;
    return v - v * s * Math.max(0, Math.min(k, 4 - k, 1));
  };
  return { r: f(5), g: f(3), b: f(1) };
}

/** RGB 0-1 para HSV (h 0-360, s 0-1, v 0-1). */
function rgbToHsv({ r, g, b }) {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  let h = 0;
  if (d !== 0) {
    if (max === r) h = 60 * (((g - b) / d) % 6);
    else if (max === g) h = 60 * ((b - r) / d + 2);
    else h = 60 * ((r - g) / d + 4);
  }
  if (h < 0) h += 360;
  return { h, s: max === 0 ? 0 : d / max, v: max };
}

/* ------------------------------------------------------------------ */
/* Comandos                                                            */
/* ------------------------------------------------------------------ */

/** Ligar/desligar. Confirmado: BC 01 01 01 55 / BC 01 01 00 55. */
function power(on) {
  return frame(OP.POWER, [on ? 0x01 : 0x00]);
}

/**
 * Cor. A fita recebe HSV, não RGB: matiz 0-360 e saturação 0-1000.
 * @param {number} hue matiz que você quer VER (0-360)
 * @param {number} sat saturação que você quer ver (0-1)
 * @param {string} order ordem física da fita ('GRB' na sua)
 */
function color(hue, sat, order = 'GRB') {
  const wanted = hsvToRgb(((hue % 360) + 360) % 360, clamp(sat, 0, 1));
  const sent = rgbToHsv(permuteForStrip(wanted, order));
  const h = Math.round(sent.h) % 360;
  const s = Math.round(clamp(sent.s, 0, 1) * 1000);
  return frame(OP.COLOR, [...u16(h), ...u16(s), 0x00, 0x00]);
}

/**
 * Brilho em %. As fontes discordam do máximo (1000 ou 1024) e do mínimo (3);
 * usamos 10..1000, a faixa que todas aceitam.
 */
function brightness(percent) {
  const raw = Math.round(clamp(percent, 1, 100) * 10);
  return frame(OP.BRIGHTNESS, [...u16(raw), 0x00, 0x00, 0x00, 0x00]);
}

/** Efeito pelo id. O app original codifica id/255 e id%255. */
function effect(id) {
  const n = clamp(Math.round(id), 1, 117);
  return frame(OP.EFFECT, [Math.floor(n / 255), n % 255]);
}

/** Velocidade do efeito, 0-100. */
function speed(percent) {
  return frame(OP.SPEED, [Math.round(clamp(percent, 0, 100))]);
}

/** Direção do efeito: false = normal, true = reverso. */
function direction(reverse) {
  return frame(OP.DIRECTION, [reverse ? 0x01 : 0x00]);
}

/**
 * Efeitos "básicos" que o app MR Star mostra (lista do projeto cheap-leds).
 * Só ids que o app original realmente envia.
 */
const EFFECTS = [
  { id: 1, name: 'Ciclo automático' },
  { id: 2, name: 'Sinfonia' },
  { id: 3, name: 'Energia colorida' },
  { id: 4, name: 'Saltos coloridos' },
  { id: 7, name: 'Estrobo 7 cores' },
  { id: 10, name: 'Degradê 7 cores' },
  { id: 26, name: 'Tremular colorido' },
  { id: 27, name: 'Tremular RGB' },
  { id: 29, name: 'Pincel colorido' },
  { id: 30, name: 'Pincel RGB' },
  { id: 35, name: 'Abrir 7 cores' },
  { id: 55, name: 'Água corrente' },
];

/** Mostra bytes como "BC 04 06 ..." (para o log na tela e depuração). */
const toHex = (bytes) =>
  Array.from(bytes, (b) => b.toString(16).padStart(2, '0').toUpperCase()).join(' ');

export {
  OP, CHANNEL_ORDERS, EFFECTS,
  power, color, brightness, effect, speed, direction,
  hsvToRgb, rgbToHsv, permuteForStrip, toHex,
};

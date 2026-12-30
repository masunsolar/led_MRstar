/**
 * lights.js: as luzes prontas do modo Simples, o apagar aos poucos e as
 * mensagens de erro. Só contas e textos: não toca na tela nem no Bluetooth,
 * por isso dá para testar no Node.
 */
import * as P from './protocol.js';

/** RGB 0-255 -> { hue 0-360, sat 0-1 }: a fita não recebe RGB, só matiz e saturação. */
export function fromRgb(r, g, b) {
  const { h, s } = P.rgbToHsv({ r: r / 255, g: g / 255, b: b / 255 });
  return { hue: Math.round(h), sat: Math.round(s * 100) / 100 };
}

export const SLEEP_MIN = 30;

export const PRESETS = [
  { id: 'aconchego', name: 'Aconchego', hint: 'Luz amarelada', ...fromRgb(255, 147, 41), brightness: 70, white: true },
  { id: 'leitura', name: 'Leitura', hint: 'Luz clara', ...fromRgb(255, 214, 170), brightness: 100, white: true },
  { id: 'relaxar', name: 'Relaxar', hint: 'Laranja suave', ...fromRgb(255, 110, 40), brightness: 35 },
  { id: 'dormir', name: 'Dormir', hint: `Apaga em ${SLEEP_MIN} min`, hue: 28, sat: 1, brightness: 8 },
];

/** Luz pronta com a calibragem deste celular por cima ({ aconchego: { hue, sat }, ... }). */
export function presetLight(id, whites = {}) {
  const p = PRESETS.find((x) => x.id === id);
  return p && { ...p, ...(p.white ? whites[id] : null) };
}

/** Modo sono: p = 0 (começo) a 1 (fim). A luz gira até o âmbar e apaga. */
export function fadeFrame(f, p, defaultBri = 100) {
  if (!p) return f;
  const warm = Math.min(1, p * 1.5);
  const dh = ((28 - f.hue + 540) % 360) - 180; // gira até o âmbar pelo caminho curto
  return { ...f, hue: (f.hue + dh * warm + 360) % 360, sat: f.sat + (1 - f.sat) * warm, bri: Math.max(1, (f.bri ?? defaultBri) * (1 - 0.97 * p)) };
}

const hex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
/**
 * Agenda do serviço do APK: [{ at: instante em ms, frames: ['bc...55'] }].
 * O serviço em Java só escreve os bytes na hora certa; quem conhece o
 * protocolo continua sendo só o protocol.js. `light` null = há uma cena
 * mandando cor, então a agenda leva só o desligar.
 */
export function sleepSteps({ from, until, now, light, order }) {
  const steps = [];
  if (light) {
    for (let at = now; at < until; at += 30_000) {
      const f = fadeFrame({ hue: light.hue, sat: light.sat }, (at - from) / (until - from), light.brightness);
      steps.push({ at, frames: [hex(P.color(f.hue, f.sat, order)), hex(P.brightness(Math.round(f.bri ?? light.brightness)))] });
    }
  }
  steps.push({ at: until, frames: [hex(P.power(false))] });
  return steps;
}

/** Traduz uma falha de conexão no que a pessoa deve fazer. null = ela só desistiu. */
export function explain(e, { known = false } = {}) {
  const text = `${e?.name ?? ''} ${e?.message ?? ''}`;
  if (e?.name === 'BluetoothOff' || /adapter not available|bluetooth.*(disabled|off)|not enabled/i.test(text)) {
    return { title: 'O Bluetooth está desligado', steps: ['Ligue o Bluetooth do celular.', 'Volte aqui e toque em conectar.'] };
  }
  if (e?.name === 'SecurityError' || e?.name === 'NotAllowedError' || /denied|permission/i.test(text)) {
    return {
      title: 'Falta uma permissão',
      steps: ['Abra as configurações do celular e entre em Apps.', 'Escolha este app (ou o Chrome) e toque em Permissões.', 'Permita "Dispositivos próximos". Em Android antigo, permita "Localização".', 'Volte aqui e toque em conectar.'],
    };
  }
  if (known) { // já conectou antes: ou está sem energia/longe, ou outro celular está com ela
    return {
      title: 'Não encontrei a luz',
      busy: true,
      steps: ['Ela pode estar em uso em outro celular. Feche o app nele e espere 10 segundos.', 'Veja se a luz está na tomada.', 'Chegue mais perto da luz e tente de novo.'],
    };
  }
  if (e?.name === 'NotFoundError' || /cancel|no device/i.test(text)) {
    return {
      title: 'Nenhuma luz escolhida',
      busy: true,
      steps: ['Toque em conectar e escolha "GATT--DEMO" na lista.', 'Não apareceu? Ela pode estar em uso em outro celular ou no app MR Star. Feche os dois.', 'Veja se a luz está na tomada e chegue mais perto.'],
    };
  }
  return { title: 'Não consegui conectar', busy: true, steps: ['Veja se a luz está na tomada.', 'Feche o app nos outros celulares: a luz aceita um por vez.', 'Tire a luz da tomada por 10 segundos, ligue e tente de novo.'] };
}

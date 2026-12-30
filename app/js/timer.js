/**
 * timer.js: ligar/desligar em horários e "desligar em X minutos".
 *
 * POR QUE O TIMER É DO APP, E NÃO DA FITA
 * O controlador tem um timer interno (opcode 0D), mas ninguém documentou
 * direito o formato e nós não testamos. Pela regra de segurança, não
 * mandamos comando desconhecido. Então o app verifica o relógio a cada
 * CHECK_MS e manda ligar/desligar na hora certa.
 * Consequência: o app precisa estar aberto (pode ficar minimizado no PC).
 * O Chrome/Edge não congela abas conectadas a um dispositivo Bluetooth.
 *
 * Cada regra dispara no máximo uma vez por dia (guardamos a data do último
 * disparo), para não ligar 6 vezes dentro do mesmo minuto.
 */

const CHECK_MS = 10_000;
const GRACE_MIN = 30; // se o PC dormiu, ainda dispara até 30 min depois do horário

const toMin = (hhmm) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
/** Agora está entre `at` e `at + GRACE_MIN`? (trata a virada da meia-noite) */
const due = (now, at) => ((toMin(now) - toMin(at) + 1440) % 1440) < GRACE_MIN;
export const WAKE_MIN = 30;
/** "07:00" menos 30 min = "06:30" (dá a volta na meia-noite). */
const minus = (hhmm, m) => { const x = (toMin(hhmm) - m + 1440) % 1440; return `${String(Math.floor(x / 60)).padStart(2, '0')}:${String(x % 60).padStart(2, '0')}`; };

export class LightTimer extends EventTarget {
  /**
   * @param {object} cfg objeto persistido: { onAt, onEnabled, offAt, offEnabled, sleepUntil, firedOn, firedOff }
   * @param {(on:boolean, reason:string)=>void} action
   */
  constructor(cfg, action, save) {
    super();
    this.cfg = cfg;
    this.action = action;
    this.save = save;
    this.handle = setInterval(() => this.check(), CHECK_MS);
  }

  static today(d = new Date()) {
    return d.toLocaleDateString('sv'); // AAAA-MM-DD no fuso local
  }

  static hhmm(d = new Date()) {
    return d.toTimeString().slice(0, 5);
  }

  /** "Desligar em N minutos" (0 cancela). */
  setSleep(minutes) {
    this.cfg.sleepFrom = Date.now();
    this.cfg.sleepUntil = minutes ? Date.now() + minutes * 60_000 : null;
    this.save();
    this.emit();
  }

  check(now = new Date()) {
    const c = this.cfg;
    const day = LightTimer.today(now);
    const time = LightTimer.hhmm(now);
    // Janela de tolerância, e não "===": se o PC estava dormindo no minuto exato,
    // ainda dispara ao acordar. Mas abrir o app 3 horas depois não liga nada.
    if (c.onEnabled && c.onAt && due(time, c.onAt) && c.firedOn !== day) {
      c.firedOn = day;
      this.save();
      this.action(true, `Timer: ligar às ${c.onAt}`);
    }
    if (c.offEnabled && c.offAt && due(time, c.offAt) && c.firedOff !== day) {
      c.firedOff = day;
      this.save();
      this.action(false, `Timer: desligar às ${c.offAt}`);
    }
    // amanhecer: começa WAKE_MIN antes da hora escolhida, para estar claro na hora
    if (c.wakeEnabled && c.wakeAt && due(time, minus(c.wakeAt, WAKE_MIN)) && c.firedWake !== day) {
      c.firedWake = day;
      this.save();
      this.onWake?.();
    }
    if (c.sleepUntil && now.getTime() >= c.sleepUntil) {
      // passou MUITO da hora (o celular congelou o app): não desliga agora, porque
      // outra pessoa pode ter acendido a luz de novo nesse meio tempo
      const late = now.getTime() - c.sleepUntil > GRACE_MIN * 60_000;
      c.sleepUntil = null;
      this.save();
      if (late) this.onMissed?.();
      else this.action(false, 'Timer: desligar em X minutos');
    }
    this.emit();
  }

  /** Chamado quando o usuário muda uma regra: libera para disparar de novo. */
  arm(kind) {
    this.cfg[{ on: 'firedOn', off: 'firedOff', wake: 'firedWake' }[kind]] = null;
    this.save();
    this.emit();
  }

  /** Texto para a tela: o que vai acontecer a seguir. */
  summary() {
    const c = this.cfg;
    const parts = [];
    if (c.sleepUntil) {
      const min = Math.max(0, Math.ceil((c.sleepUntil - Date.now()) / 60_000));
      parts.push(`😴 apaga em ${min} min`);
    }
    if (c.wakeEnabled && c.wakeAt) parts.push(`🌅 amanhece às ${c.wakeAt}`);
    if (c.onEnabled && c.onAt) parts.push(`liga às ${c.onAt}`);
    if (c.offEnabled && c.offAt) parts.push(`desliga às ${c.offAt}`);
    return parts.length ? `⏰ ${parts.join(' · ')}` : 'Nenhum timer ativo';
  }

  emit() {
    this.dispatchEvent(new Event('change'));
  }
}

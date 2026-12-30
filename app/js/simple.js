/**
 * simple.js: a tela do modo Simples. Só desenha e repassa toques: quem manda na
 * fita continua sendo o app.js, com as mesmas funções do modo Completo.
 */
import { PRESETS, explain } from './lights.js';
import { SCENES, CATEGORIES } from './scenes.js';

const $ = (id) => document.getElementById(id);
const TABS = ['relax', 'weather', 'fire', 'ambient'];
const HOLD_MS = 3000; // segurar o texto da versão abre o modo Completo
const SWATCH = { aconchego: '#ff9329', leitura: '#ffd6aa', relaxar: '#ff6e28', dormir: '#8a4a14' };
const noEmoji = (name) => name.replace(/^[^\p{L}\d]+/u, ''); // nesta tela, só o texto do nome
const clock = (ms) => new Date(ms).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

export function createSimple(app) {
  const { state, conn } = app;
  let page = 'home';
  let tab = TABS[0];

  const button = (text, onClick, cls = 's-btn') => {
    const b = Object.assign(document.createElement('button'), { className: cls, textContent: text });
    b.addEventListener('click', onClick);
    return b;
  };

  for (const p of PRESETS) {
    const b = button('', () => app.preset(p.id), 's-light');
    b.dataset.light = p.id;
    b.innerHTML = `<i style="background:${SWATCH[p.id]}"></i><span><b>${p.name}</b><small></small></span>`;
    $('s-lights').append(b);
  }

  function renderThemes() {
    $('s-tabs').replaceChildren(...TABS.map((id) => {
      const b = button(noEmoji(CATEGORIES.find((c) => c.id === id).name), () => { tab = id; renderThemes(); });
      b.setAttribute('aria-pressed', id === tab);
      return b;
    }));
    // os temas novos e os que capturam som ou tela ficam só no Completo
    $('s-themes').replaceChildren(...SCENES.filter((s) => s.cat === tab && !s.novo && !s.audio && !s.screen).map((s) => {
      const b = button(noEmoji(s.name), () => app.scene(s));
      b.dataset.theme = s.id;
      return b;
    }));
    render();
  }

  function problem() {
    if (!app.supported) {
      return { title: 'Este navegador não controla a luz', steps: ['Abra este endereço no Chrome do Android, ou instale o app.', 'No computador, use o Chrome ou o Edge.'] };
    }
    if (conn.state === 'conectando') return { title: 'Conectando à luz', steps: ['Fique perto dela. Pode levar alguns segundos.'] };
    if (conn.error) return explain(conn.error.e, conn.error);
    if (conn.device) return { title: 'A luz está desconectada', steps: ['Toque em "Conectar de novo".'] };
    return { title: 'Vamos conectar a luz', steps: ['Veja se a luz está na tomada.', 'Ligue o Bluetooth do celular.', 'Toque em "Conectar a luz" e escolha "GATT--DEMO" na lista.'] };
  }

  function render() {
    const online = conn.state === 'conectado' || conn.state === 'reconectando';
    const shown = online || page === 'settings' ? page : 'offline';
    for (const el of document.querySelectorAll('.s-page')) el.hidden = el.dataset.page !== shown;

    $('s-status').dataset.state = conn.state;
    $('s-status-text').textContent = { conectado: 'Luz conectada', conectando: 'Conectando', reconectando: 'Voltando a conectar' }[conn.state] ?? 'Luz desconectada';
    $('s-light-state').textContent = online ? 'Conectada' : 'Desconectada';

    if (shown === 'offline') {
      const p = problem();
      $('s-problem-title').textContent = p.title;
      $('s-problem-steps').replaceChildren(...p.steps.map((x) => Object.assign(document.createElement('li'), { textContent: x })));
      $('s-connect').textContent = conn.state === 'conectando' ? 'Conectando' : conn.device ? 'Conectar de novo' : 'Conectar a luz';
      $('s-connect').disabled = conn.state === 'conectando' || !app.supported;
      $('s-pick').hidden = !conn.device || conn.state === 'conectando';
    }

    // Depois de conectar, a fita não conta se está acesa: aí oferecemos os dois botões.
    const known = app.sure();
    const lit = known && state.on;
    $('s-power').classList.toggle('on', lit);
    $('s-power').setAttribute('aria-label', lit ? 'Desligar a luz' : 'Ligar a luz');
    $('s-power-title').textContent = lit ? 'Luz ligada' : known ? 'Luz desligada' : 'Ligar a luz';
    $('s-power-hint').textContent = lit ? 'Toque para desligar' : 'Volta na última luz usada';
    $('s-off').hidden = known;

    $('s-brightness').value = state.brightness;
    $('s-brightness-out').textContent = `${state.brightness}%`;
    const vol = state.soundOn ? state.volume : 0;
    $('s-volume').value = vol;
    $('s-volume-out').textContent = vol ? `${vol}%` : 'Sem som';

    const { sleepUntil } = state.timer;
    for (const p of PRESETS) {
      const b = document.querySelector(`[data-light="${p.id}"]`);
      const active = lit && state.preset === p.id;
      b.setAttribute('aria-pressed', active);
      b.querySelector('small').textContent = !active ? p.hint : p.id === 'dormir' && sleepUntil ? `Apaga às ${clock(sleepUntil)}` : 'Em uso agora';
    }
    for (const b of document.querySelectorAll('[data-theme]')) b.setAttribute('aria-pressed', lit && b.dataset.theme === state.scene);

    if (!$('s-night').hidden) {
      if (sleepUntil) $('s-night-text').textContent = `A luz apaga às ${clock(sleepUntil)}`;
      else night(false);
    }
  }

  function show(next) {
    page = next;
    render();
    if (next === 'colors') app.placeKnob(); // só dá para medir a roda depois que ela aparece
    scrollTo(0, 0);
  }

  /* Dormir no navegador: a trava de tela (Wake Lock) impede o celular de bloquear sozinho. */
  let lock = null;
  async function keepAwake() {
    try { lock = await navigator.wakeLock?.request('screen') ?? null; } catch { lock = null; } // bateria fraca pode negar
    if ($('s-night').hidden) { lock?.release(); lock = null; } // fechou enquanto o pedido estava no ar
  }
  function night(on) {
    $('s-night').hidden = !on;
    if (on) { render(); keepAwake(); } else { lock?.release(); lock = null; }
  }
  // o navegador solta a trava quando a página some; ao voltar, pedimos de novo
  document.addEventListener('visibilitychange', () => { if (!document.hidden && !$('s-night').hidden) keepAwake(); });
  $('s-night-close').addEventListener('click', () => night(false));

  for (const b of document.querySelectorAll('[data-go]')) b.addEventListener('click', () => show(b.dataset.go));
  $('s-connect').addEventListener('click', app.connect);
  $('s-pick').addEventListener('click', app.pick);
  $('s-change').addEventListener('click', () => { show('home'); app.pick(); });
  $('s-power').addEventListener('click', () => (app.sure() && state.on ? app.off() : app.on()));
  $('s-off').addEventListener('click', app.off);
  $('s-brightness').addEventListener('input', (e) => app.brightness(Number(e.target.value)));
  $('s-volume').addEventListener('input', (e) => app.volume(Number(e.target.value)));

  $('s-version').textContent = `Fita LED, versão ${app.version}`;
  let hold = 0;
  $('s-version').addEventListener('pointerdown', () => { hold = setTimeout(app.completo, HOLD_MS); });
  for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) $('s-version').addEventListener(ev, () => clearTimeout(hold));
  $('s-version').addEventListener('contextmenu', (e) => e.preventDefault()); // o toque longo abriria um menu

  // Diferido: o app.js ainda está montando as funções que estes desenhos usam.
  queueMicrotask(() => { app.wheel($('s-wheel'), $('s-knob')); renderThemes(); });
  return { render, show, night };
}

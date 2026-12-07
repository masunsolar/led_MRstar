/**
 * app.js: a interface. Liga a tela ao protocolo (bytes) e à conexão (BLE).
 *
 * Fluxo: o usuário mexe em algo -> atualizamos `state` -> salvamos no
 * localStorage -> montamos os bytes com protocol.js -> conn.send(bytes).
 *
 * POR QUE GUARDAR O ESTADO NO APP
 * A fita não responde nada (testamos: a característica de notify ficou
 * muda). Então não dá para perguntar "qual cor você está?". O app guarda o
 * que mandou por último e mostra isso. Ao abrir de novo, a tela volta ao
 * último estado salvo.
 */
import { isNativeApp } from './native-ble.js'; // precisa vir primeiro: no APK cria o navigator.bluetooth
import * as P from './protocol.js';
import { LedConnection } from './ble.js';
import { SCENES, CATEGORIES, TRIGGERS, SceneRunner } from './scenes.js';
import { SpotifyLink } from './spotify.js';
import { SoundEngine } from './sound.js';
import { LightTimer } from './timer.js';

const $ = (id) => document.getElementById(id);

/* ---------------- estado (persistido) ---------------- */
const DEFAULTS = {
  hue: 0, sat: 1, brightness: 100, on: true, effect: null, scene: null, speed: 50, order: 'GRB', sceneCat: 'rpg', soundOn: true, volume: 80, lightDelay: 80,
  timer: { onAt: '18:00', onEnabled: false, offAt: '23:30', offEnabled: false, sleepUntil: null },
};
const saved = JSON.parse(localStorage.getItem('led-state') || '{}');
const state = { ...DEFAULTS, ...saved, timer: { ...DEFAULTS.timer, ...saved.timer } };
const save = () => localStorage.setItem('led-state', JSON.stringify(state));

const conn = new LedConnection();

/* ---------------- status da conexão ---------------- */
const STATUS_TEXT = {
  desconectado: 'Desconectado',
  conectando: 'Conectando…',
  conectado: 'Conectado',
  reconectando: 'Reconectando…',
};

conn.addEventListener('state', ({ detail: { state: s, detail } }) => {
  $('status').dataset.state = s;
  $('status-text').textContent = STATUS_TEXT[s] + (detail ? ` · ${detail}` : '');
  const btn = $('btn-connect');
  btn.disabled = s === 'conectando';
  btn.textContent = s === 'conectado' || s === 'reconectando' ? 'Desconectar' : 'Conectar';
  btn.classList.toggle('secondary', s === 'conectado');
});

const logLines = [];
function log(msg) {
  logLines.unshift(`${new Date().toLocaleTimeString()}  ${msg}`);
  logLines.length = Math.min(logLines.length, 30);
  $('log').textContent = logLines.join('\n');
}
conn.addEventListener('sent', (e) => log(P.toHex(e.detail)));
conn.addEventListener('log', (e) => log(e.detail));

$('btn-connect').addEventListener('click', async () => {
  if (conn.state === 'conectado' || conn.state === 'reconectando') {
    conn.disconnect();
    return;
  }
  try {
    await conn.pick();
  } catch (e) {
    // NotFoundError = usuário fechou o seletor ou nenhuma fita apareceu
    const msg = e.name === 'NotFoundError'
      ? 'Nenhuma fita escolhida. Ela está ligada e com o app MR Star fechado?'
      : e.message;
    conn.setState('desconectado', '');
    $('status-text').textContent = msg;
    log(`Erro: ${e.name}: ${e.message}`);
  }
});

/* ---------------- roda de cores ---------------- */
const canvas = $('wheel');
const ctx = canvas.getContext('2d');

function drawWheel() {
  const { width: w } = canvas;
  const c = w / 2;
  // Gradiente cônico = matiz em volta. Começa em -90° para o vermelho ficar em cima.
  const conic = ctx.createConicGradient(-Math.PI / 2, c, c);
  for (let h = 0; h <= 360; h += 30) conic.addColorStop(h / 360, `hsl(${h} 100% 50%)`);
  ctx.fillStyle = conic;
  ctx.beginPath(); ctx.arc(c, c, c, 0, Math.PI * 2); ctx.fill();
  // Gradiente radial branco no centro = saturação diminuindo para o meio.
  const radial = ctx.createRadialGradient(c, c, 0, c, c, c);
  radial.addColorStop(0, '#fff');
  radial.addColorStop(1, '#fff0');
  ctx.fillStyle = radial;
  ctx.beginPath(); ctx.arc(c, c, c, 0, Math.PI * 2); ctx.fill();
}

function placeKnob() {
  const r = canvas.clientWidth / 2;
  const a = ((state.hue - 90) * Math.PI) / 180;
  const knob = $('knob');
  knob.style.left = `${r + Math.cos(a) * state.sat * r}px`;
  knob.style.top = `${r + Math.sin(a) * state.sat * r}px`;
  const css = `hsl(${state.hue} 100% ${100 - state.sat * 50}%)`;
  document.documentElement.style.setProperty('--led', css);
}

function pickFromPointer(ev) {
  const rect = canvas.getBoundingClientRect();
  const x = ev.clientX - rect.left - rect.width / 2;
  const y = ev.clientY - rect.top - rect.height / 2;
  const r = rect.width / 2;
  state.hue = (Math.atan2(y, x) * 180 / Math.PI + 90 + 360) % 360;
  state.sat = Math.min(1, Math.hypot(x, y) / r);
  state.effect = null;
  stopScene();
  placeKnob();
  markEffect();
  sendColor();
}

function sendColor() {
  save();
  conn.send(P.color(state.hue, state.sat, state.order));
}

// Pointer Events cobrem mouse e toque com o mesmo código.
canvas.addEventListener('pointerdown', (ev) => {
  canvas.setPointerCapture(ev.pointerId);
  pickFromPointer(ev);
});
canvas.addEventListener('pointermove', (ev) => {
  if (canvas.hasPointerCapture(ev.pointerId)) pickFromPointer(ev);
});
window.addEventListener('resize', placeKnob);

/* ---------------- brilho ---------------- */
const bright = $('brightness');
bright.value = state.brightness;
$('brightness-out').textContent = `${state.brightness}%`;
bright.addEventListener('input', () => {
  state.brightness = Number(bright.value);
  $('brightness-out').textContent = `${state.brightness}%`;
  save();
  conn.send(P.brightness(state.brightness)); // a fila descarta valores intermediários
});

/* ---------------- power ---------------- */
function renderPower() { $('btn-power').classList.toggle('on', state.on); }
function setPower(on) {
  state.on = on;
  if (!on) stopScene(); // cena mandando cor com a fita desligada não faz sentido
  renderPower();
  save();
  conn.send(P.power(on));
}
$('btn-power').addEventListener('click', () => setPower(!state.on));

/* ---------------- efeitos ---------------- */
const effectsBox = $('effects');
for (const fx of P.EFFECTS) {
  const b = document.createElement('button');
  b.textContent = fx.name;
  b.dataset.id = fx.id;
  b.addEventListener('click', () => {
    state.effect = fx.id;
    stopScene();
    save();
    markEffect();
    conn.send(P.effect(fx.id));
    conn.send(P.speed(state.speed));
  });
  effectsBox.append(b);
}
function markEffect() {
  for (const b of effectsBox.children) b.classList.toggle('active', Number(b.dataset.id) === state.effect);
  $('btn-static').classList.toggle('active', state.effect === null && !state.scene);
}
$('btn-static').addEventListener('click', () => {
  state.effect = null;
  stopScene();
  markEffect();
  sendColor(); // mandar uma cor tira a fita do modo efeito
  conn.send(P.brightness(state.brightness));
});

const speed = $('speed');
speed.value = state.speed;
$('speed-out').textContent = state.speed;
speed.addEventListener('input', () => {
  state.speed = Number(speed.value);
  $('speed-out').textContent = state.speed;
  save();
  scenes.speed = sceneSpeed();
  if (state.effect !== null) conn.send(P.speed(state.speed)); // só vale para efeito da fita
});

/* ---------------- cenas (animações do app) ---------------- */
// Velocidade 0-100 vira multiplicador exponencial: 0 -> 0,25x, 50 -> 1x, 100 -> 4x.
// Exponencial porque a percepção de "mais rápido" é proporcional, não linear.
const sceneSpeed = () => 2 ** ((state.speed - 50) / 25);

// Último comando de cena enviado por tipo: repetir o mesmo comando só gasta
// a vez na fila Bluetooth. Nas cenas de batida isso faz diferença: se a cor
// não mudou, o próximo envio já é o brilho, e o flash sai ~60 ms antes.
let lastSceneCmd = {};
conn.addEventListener('state', () => { lastSceneCmd = {}; }); // reconectou: manda tudo de novo
const rawSend = conn.send.bind(conn);
// qualquer envio de fora das cenas (slider, roda, fim de gatilho) invalida a memória daquele tipo
conn.send = (bytes) => { delete lastSceneCmd[bytes[1]]; rawSend(bytes); };
const sendIfNew = (bytes) => {
  const k = bytes.join(',');
  if (lastSceneCmd[bytes[1]] === k) return;
  lastSceneCmd[bytes[1]] = k;
  rawSend(bytes);
};
const scenes = new SceneRunner((f) => {
  if (f.off) { setPower(false); return; } // cena "Dormir" terminou
  // brilho ANTES da cor: na batida, o que o olho sente primeiro é o estouro de luz
  if (f.bri !== undefined) sendIfNew(P.brightness(f.bri));
  sendIfNew(P.color(f.hue, f.sat, state.order));
  document.documentElement.style.setProperty('--led', `hsl(${f.hue} 100% ${100 - f.sat * 50}%)`);
});
scenes.speed = sceneSpeed();

/* ---------------- som ambiente ---------------- */
const sound = new SoundEngine();
sound.setVolume(state.volume / 100);
sound.lightDelay = state.lightDelay;
// som -> luz: a cena lê a energia do som e recebe eventos (gota, estalo)
scenes.soundState = () => (state.soundOn && sound.playing.length ? { energy: sound.energy, thunder: sound.thunderLevel } : null);
sound.onLight = (ev) => scenes.soundEvent(ev);
window.fita = { sound, scenes, conn }; // para inspecionar no console (F12)
// trovão pedido por uma cena ou pelo gatilho "Relâmpago"
scenes.onSfx = (sfx) => { if (state.soundOn && sfx.thunder) sound.thunder(sfx.thunder, sfx.delay, sfx.strokes, sfx.long); };
/** Toca as camadas de som da cena atual (ou silencia). */
function syncSound() {
  sound.play(state.soundOn && scenes.current?.sound ? scenes.current.sound : []);
}
// "Atraso da luz": quanto a fita demora para mostrar um comando. O app manda a
// luz esse tanto ANTES do som, para os dois chegarem juntos.
$('light-delay').value = state.lightDelay;
$('light-delay-val').textContent = `${state.lightDelay} ms`;
$('light-delay').addEventListener('input', (e) => {
  state.lightDelay = Number(e.target.value);
  sound.lightDelay = state.lightDelay;
  $('light-delay-val').textContent = `${state.lightDelay} ms`;
  save();
});
$('light-delay-test').addEventListener('click', () => scenes.fire(TRIGGERS.find((x) => x.id === 'lightning')));
$('sound-on').checked = state.soundOn;
$('sound-on').addEventListener('change', (e) => { state.soundOn = e.target.checked; save(); syncSound(); });
$('volume').value = state.volume;
$('volume').addEventListener('input', (e) => {
  state.volume = Number(e.target.value);
  save();
  sound.setVolume(state.volume / 100);
});

// depois de um gatilho, devolve o brilho do slider (cenas sem brilho próprio usam ele)
scenes.defaultBri = () => state.brightness;
scenes.idleBase = () => ({ hue: state.hue, sat: state.sat, bri: state.brightness });
scenes.onTriggerEnd = () => {
  conn.send(P.brightness(state.brightness));
  if (!scenes.current || scenes.idle) sendColor();
};

const scenesBox = $('scenes');
const tabsBox = $('scene-tabs');
for (const cat of CATEGORIES) {
  const b = document.createElement('button');
  b.textContent = cat.name;
  b.dataset.cat = cat.id;
  b.addEventListener('click', () => { state.sceneCat = cat.id; save(); renderCat(); });
  tabsBox.append(b);
}
/** Mostra só as cenas da aba escolhida (os botões existem todos; só escondemos). */
function renderCat() {
  for (const b of tabsBox.children) b.classList.toggle('active', b.dataset.cat === state.sceneCat);
  for (const b of scenesBox.children) b.hidden = b.dataset.cat !== state.sceneCat;
  $('triggers-box').hidden = state.sceneCat !== 'rpg';
  $('spotify-box').hidden = state.sceneCat !== 'music';
}

for (const def of TRIGGERS) {
  const b = document.createElement('button');
  b.textContent = def.name;
  b.addEventListener('click', () => {
    if (!state.on) setPower(true);
    scenes.fire(def);
  });
  $('triggers').append(b);
}

for (const sc of SCENES) {
  const b = document.createElement('button');
  b.dataset.cat = sc.cat;
  if (sc.sound) b.title = 'com som ambiente';
  b.textContent = sc.name;
  if (sc.sound) b.insertAdjacentHTML('beforeend', '<span class="snd">🔊</span>');
  b.dataset.scene = sc.id;
  b.addEventListener('click', async () => {
    if (state.scene === sc.id) { stopScene(); restoreStatic(); return; } // 2º toque desliga
    try {
      if (!state.on) setPower(true);
      state.effect = null;
      conn.send(P.brightness(state.brightness)); // cenas sem brilho próprio usam o do slider
      if (!sc.audio) scenes.stopAudio(); // cena sem som: encerra a captura de áudio
      if (sc.needsSpotify) startSpotify();
      await scenes.start(sc, () => ({ hue: state.hue, sat: state.sat }));
      syncSound(); // o clique conta como "gesto do usuário": o navegador libera o áudio
      renderAudio();
      state.scene = sc.id;
      markScene();
      markEffect();
    } catch (e) {
      log(`Cena: ${e.message}`);
      $('scene-hint').textContent = sc.audio === 'mic' ? 'permita o microfone' : sc.audio === 'system' ? 'compartilhe a tela com áudio' : 'erro';
      renderAudio();
    }
  });
  scenesBox.append(b);
}
function markScene() {
  for (const b of scenesBox.children) b.classList.toggle('active', b.dataset.scene === state.scene);
  $('scene-hint').textContent = state.scene ? 'toque de novo para parar' : 'feitas pelo app';
}
function stopScene() {
  if (!scenes.current) return;
  scenes.stop();
  sound.stopAll();
  renderAudio();
  state.scene = null;
  markScene();
  markEffect();
  placeKnob();
}
/** Volta à cor e ao brilho escolhidos, depois de uma cena. */
function restoreStatic() {
  sendColor();
  conn.send(P.brightness(state.brightness));
}

/* ---------------- captura de áudio ---------------- */
function renderAudio() {
  $('btn-stop-audio').hidden = !scenes.audio;
  $('btn-stop-audio').textContent = scenes.audioSource === 'mic' ? '⏹ Parar microfone' : '⏹ Parar captura do áudio do PC';
}
$('btn-stop-audio').addEventListener('click', () => {
  const musical = scenes.current?.audio;
  scenes.stopAudio();
  if (musical) { stopScene(); restoreStatic(); }
  renderAudio();
});

/* ---------------- Spotify ---------------- */
const spotify = new SpotifyLink();
$('redirect-uri').textContent = spotify.redirectUri;
$('spotify-client').value = spotify.cfg.clientId || '';
$('spotify-client').addEventListener('change', (e) => spotify.setClientId(e.target.value));

function renderSpotify() {
  if (isNativeApp) { // o login do Spotify exige um endereço http://127.0.0.1 ou https público; o APK não tem
    $('spotify-text').textContent = 'Login do Spotify só no PC. A batida funciona pelo microfone.';
    $('btn-spotify').hidden = true;
    return;
  }
  const t = spotify.track;
  $('spotify-text').textContent = !spotify.loggedIn ? 'Spotify não conectado'
    : t ? `${t.playing ? '▶' : '⏸'} ${t.name} · ${t.artist}` : 'Nada tocando no Spotify';
  $('btn-spotify').textContent = spotify.loggedIn ? 'Sair' : 'Conectar Spotify';
  scenes.palette = spotify.palette;
}
spotify.addEventListener('change', renderSpotify);
spotify.addEventListener('error', (e) => log(`Spotify: ${e.detail}`));
function startSpotify() { if (spotify.loggedIn) spotify.start(); }

$('btn-spotify').addEventListener('click', async () => {
  if (spotify.loggedIn) { spotify.logout(); return; }
  try {
    await spotify.login(); // sai da página e volta depois do login
  } catch (e) {
    $('spotify-text').textContent = e.message;
  }
});
spotify.handleRedirect()
  .then(() => { renderSpotify(); if (spotify.loggedIn) { state.sceneCat = 'music'; renderCat(); spotify.start(); } })
  .catch((e) => { $('spotify-text').textContent = e.message; log(`Spotify: ${e.message}`); });

/* ---------------- timer ---------------- */
const timer = new LightTimer(state.timer, (on, reason) => {
  log(reason);
  setPower(on);
  // Se a conexão caiu, tenta voltar (o navegador permite reconectar a um
  // dispositivo já escolhido sem clique). A fila guarda o comando até lá.
  if (conn.state === 'desconectado' && conn.device) conn.connect().catch((e) => log(e.message));
}, save);

const bindTimer = (kind) => {
  const en = $(`${kind}-enabled`);
  const at = $(`${kind}-at`);
  en.checked = state.timer[`${kind}Enabled`];
  at.value = state.timer[`${kind}At`];
  const update = () => {
    state.timer[`${kind}Enabled`] = en.checked;
    state.timer[`${kind}At`] = at.value;
    timer.arm(kind);
  };
  en.addEventListener('change', update);
  at.addEventListener('change', update);
};
bindTimer('on');
bindTimer('off');
$('sleep').addEventListener('change', (e) => timer.setSleep(Number(e.target.value)));
const renderTimer = () => {
  $('timer-summary').textContent = timer.summary();
  if (!state.timer.sleepUntil) $('sleep').value = '0';
};
timer.addEventListener('change', renderTimer);
renderTimer();

/* ---------------- configurações ---------------- */
const orderSel = $('order');
for (const o of P.CHANNEL_ORDERS) orderSel.add(new Option(o + (o === 'GRB' ? ' (sua fita)' : ''), o));
orderSel.value = state.order;
orderSel.addEventListener('change', () => { state.order = orderSel.value; save(); if (!scenes.current) sendColor(); });

$('btn-settings').addEventListener('click', () => $('settings').showModal());
for (const b of document.querySelectorAll('[data-test]')) {
  b.addEventListener('click', () => {
    // Teste: cor pura, saturação total, usando a ordem escolhida.
    conn.send(P.color(Number(b.dataset.test), 1, state.order));
  });
}

/* ---------------- inicialização ---------------- */
drawWheel();
placeKnob();
renderPower();
state.scene = null; // cenas não continuam sozinhas depois de reabrir o app
markEffect();
markScene();
renderCat();
renderAudio();
renderSpotify();

if (!LedConnection.isSupported()) {
  $('unsupported').hidden = false;
  $('btn-connect').disabled = true;
} else {
  conn.tryRemembered().catch(() => {});
}

// Service worker: permite abrir o app sem internet e instalar como PWA.
if ('serviceWorker' in navigator && !isNativeApp) { // no APK os arquivos já estão dentro do app
  navigator.serviceWorker.register('sw.js').catch((e) => log(`SW: ${e.message}`));
}

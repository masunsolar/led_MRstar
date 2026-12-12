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
import { SoundEngine, PANEL, mixGet, mixSet } from './sound.js';
import { LightTimer } from './timer.js';

const $ = (id) => document.getElementById(id);

/* ---------------- estado (persistido) ---------------- */
const DEFAULTS = {
  hue: 0, sat: 1, brightness: 100, on: true, effect: null, scene: null, speed: 50, order: 'GRB', sceneCat: 'rpg', soundOn: true, volume: 80, lightDelay: 80,
  timer: { onAt: '18:00', onEnabled: false, offAt: '23:30', offEnabled: false, sleepUntil: null, wakeAt: '07:00', wakeEnabled: false },
  favs: [],
  soundExtras: {}, // camadas opcionais ligadas: { tavern_voices: true, ... }
  intensity: 1, // eventos de som: 0,5 baixa · 1 média · 1,8 alta
  themeSpeed: 50, themeIntensity: 100, themeEvents: 50, // sliders dos temas de fogo e ambiente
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
/* ---------------- modo sono ---------------- */
// 0 = acordado, 1 = fim do modo sono. A luz esquenta (tira o azul) e apaga, e o som abaixa junto.
function sleepProgress() {
  const { sleepFrom, sleepUntil } = state.timer;
  if (!sleepUntil || !sleepFrom) return 0;
  return Math.min(1, Math.max(0, (Date.now() - sleepFrom) / (sleepUntil - sleepFrom)));
}
function sleepify(f) {
  const p = sleepProgress();
  if (!p) return f;
  const warm = Math.min(1, p * 1.5);
  const dh = ((28 - f.hue + 540) % 360) - 180; // gira até o âmbar pelo caminho curto
  return { ...f, hue: (f.hue + dh * warm + 360) % 360, sat: f.sat + (1 - f.sat) * warm, bri: Math.max(1, (f.bri ?? state.brightness) * (1 - 0.97 * p)) };
}
function applySleep() {
  const p = sleepProgress();
  sound.setVolume((state.volume / 100) * (1 - p));
  if (p && state.on && !scenes.current) { // cor fixa: a cena não está mandando quadros, então mandamos aqui
    const f = sleepify({ hue: state.hue, sat: state.sat });
    conn.send(P.color(f.hue, f.sat, state.order));
    conn.send(P.brightness(Math.round(f.bri)));
  }
}

const scenes = new SceneRunner((f0) => {
  if (f0.off) { setPower(false); return; } // cena "Dormir" terminou
  const f = sleepify(f0);
  // temas sobre efeito de fábrica (velas/tochas andando): só brilho; mandar cor desligaria o efeito
  if (scenes.current?.effect && !scenes.trigger) {
    if (f.bri !== undefined) sendIfNew(P.brightness(f.bri));
    return;
  }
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
sound.intensity = state.intensity;
// som -> luz: a cena lê a energia do som e recebe eventos (gota, estalo)
scenes.soundState = () => (state.soundOn && sound.playing.length ? { energy: sound.energy, thunder: sound.thunderLevel } : null);
sound.onLight = (ev) => scenes.soundEvent(ev);
window.fita = { sound, scenes, conn }; // para inspecionar no console (F12)
// trovão pedido por uma cena ou pelo gatilho "Relâmpago"
scenes.onSfx = (sfx) => { if (state.soundOn && sfx.thunder) sound.thunder(sfx.thunder, sfx.delay, sfx.strokes, sfx.long); };
/** Toca as camadas de som da cena atual (ou silencia). */
function syncSound() {
  const sc = scenes.current;
  const extras = (sc?.extras ?? []).filter((x) => state.soundExtras[x]); // camadas opcionais ligadas
  sound.play(state.soundOn && sc?.sound ? [...sc.sound, ...extras] : []);
  renderExtras();
  renderPanel();
}

/* ---------------- painel de som ---------------- */
// Uma linha por som da cena aberta: liga/desliga + volume (0 a 200% do padrão).
let remixTimer = 0;
const remixSoon = () => { clearTimeout(remixTimer); remixTimer = setTimeout(() => sound.remix(), 350); };
function renderPanel() {
  const items = [];
  const seen = new Set();
  for (const layer of sound.playing) {
    for (const [g, k, label] of PANEL[layer] ?? []) {
      if (!seen.has(`${g}.${k}`)) { seen.add(`${g}.${k}`); items.push([g, k, label]); }
    }
  }
  $('sound-panel').hidden = !items.length;
  $('sound-panel-rows').replaceChildren(...items.map(([g, k, label]) => {
    const m = mixGet(g, k);
    const row = document.createElement('div');
    row.className = 'panel-row';
    const sw = Object.assign(document.createElement('input'), { type: 'checkbox', checked: m.on, title: 'Ligar/desligar' });
    const name = Object.assign(document.createElement('span'), { textContent: label });
    const pct = Math.round((m.vol / (m.def || 1)) * 100);
    const vol = Object.assign(document.createElement('input'), { type: 'range', min: 0, max: 200, step: 5, value: pct, disabled: !m.on });
    vol.setAttribute('aria-label', `Volume: ${label}`);
    const out = Object.assign(document.createElement('output'), { textContent: `${pct}%` });
    const commit = () => {
      mixSet(g, k, { on: sw.checked, vol: (Number(vol.value) / 100) * (m.def || 1) });
      vol.disabled = !sw.checked;
      out.textContent = `${vol.value}%`;
      remixSoon();
    };
    sw.addEventListener('change', commit);
    vol.addEventListener('input', () => { out.textContent = `${vol.value}%`; });
    vol.addEventListener('change', commit);
    row.append(sw, name, vol, out);
    return row;
  }));
}
$('sound-panel-reset').addEventListener('click', () => {
  if (!confirm('Voltar todos os sons do painel ao volume padrão?')) return;
  localStorage.removeItem('sound-mix');
  location.reload(); // o padrão é lido ao abrir
});
// Camadas opcionais (desligadas por padrão): aparecem só quando a cena aberta tem alguma
const EXTRA_NAMES = { tavern_voices: '🗣️ Vozes', dungeon_creatures: '👁️ Criaturas e presença' };
function renderExtras() {
  const list = scenes.current?.extras ?? [];
  $('sound-extras').hidden = !list.length;
  $('extras-list').replaceChildren(...list.map((x) => {
    const l = document.createElement('label');
    l.className = 'switch';
    const c = Object.assign(document.createElement('input'), { type: 'checkbox', checked: !!state.soundExtras[x] });
    c.addEventListener('change', () => { state.soundExtras[x] = c.checked; save(); syncSound(); });
    const s = document.createElement('span'); s.textContent = EXTRA_NAMES[x] ?? x;
    l.append(c, s);
    return l;
  }));
}
$('intensity').value = String(state.intensity);
$('intensity').addEventListener('change', (e) => { state.intensity = Number(e.target.value); sound.intensity = state.intensity; save(); });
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
  sound.setVolume((state.volume / 100) * (1 - sleepProgress()));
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
  $('theme-box').hidden = !['fire', 'ambient'].includes(state.sceneCat);
}

// sliders dos temas: 50 = normal; velocidade e eventos vão de 0,25x a 4x
const x2 = (v) => 2 ** ((v - 50) / 25);
function applyThemeOpts() {
  scenes.themeOpts = { speed: x2(state.themeSpeed), level: state.themeIntensity / 100, events: x2(state.themeEvents) };
  $('theme-speed-out').textContent = `${x2(state.themeSpeed).toFixed(1)}x`;
  $('theme-intensity-out').textContent = `${state.themeIntensity}%`;
  $('theme-events-out').textContent = `${x2(state.themeEvents).toFixed(1)}x`;
  if (scenes.current?.effect) conn.send(P.speed(effectSpeed())); // velas andando: o slider muda o passo do efeito
}
// Velocidade do efeito de fábrica (opcode 08). A documentação diz 1 = mais lento.
// shortcut: se na fita 100 for o mais lento, troque SLOWEST_IS_HIGH para true.
const SLOWEST_IS_HIGH = false;
function effectSpeed() {
  const v = 1 + Math.round((state.themeSpeed / 100) * 49); // usa só a metade lenta: 1..50
  return SLOWEST_IS_HIGH ? 101 - v : v;
}
for (const [id, key] of [['theme-speed', 'themeSpeed'], ['theme-intensity', 'themeIntensity'], ['theme-events', 'themeEvents']]) {
  $(id).value = state[key];
  $(id).addEventListener('input', (e) => { state[key] = Number(e.target.value); applyThemeOpts(); save(); });
}
applyThemeOpts();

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
      if (sc.effect) { // liga o efeito de fábrica; daqui em diante a cena só mexe no brilho
        conn.send(P.effect(sc.effect));
        conn.send(P.speed(effectSpeed()));
        delete lastSceneCmd[4]; // ao sair, a próxima cena manda a cor de novo
      }
      syncSound(); // o clique conta como "gesto do usuário": o navegador libera o áudio
      renderAudio();
      state.scene = sc.id;
      markScene();
      markEffect();
    } catch (e) {
      log(`Cena: ${e.message}`);
      $('scene-hint').textContent = sc.screen ? 'compartilhe a tela (ou a janela do jogo)' : sc.audio === 'mic' ? 'permita o microfone' : sc.audio === 'system' ? 'compartilhe a tela com áudio' : 'erro';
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
  renderExtras();
  renderPanel();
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
bindTimer('wake');
$('sleep').addEventListener('change', (e) => {
  const min = Number(e.target.value);
  timer.setSleep(min);
  if (!min && state.on && !scenes.current) restoreStatic(); // cancelou: volta ao normal
});
// amanhecer: liga a fita e roda a cena "Amanhecer" (30 min)
timer.onWake = () => {
  log('Timer: amanhecer');
  if (conn.state === 'desconectado' && conn.device) conn.connect().catch((e) => log(e.message));
  if (state.scene !== 'sunrise') document.querySelector('[data-scene="sunrise"]')?.click();
};
const renderTimer = () => {
  $('timer-summary').textContent = timer.summary();
  if (!state.timer.sleepUntil) $('sleep').value = '0';
  applySleep(); // roda a cada 10 s: vai apagando a luz e o som aos poucos
};
timer.addEventListener('change', renderTimer);
renderTimer();

/* ---------------- favoritos ---------------- */
function renderFavs() {
  const box = $('favs');
  box.replaceChildren(...state.favs.map((fav, i) => {
    const b = document.createElement('button');
    b.className = 'chip fav';
    b.textContent = fav.name;
    b.style.setProperty('--fav', `hsl(${fav.hue} 100% ${100 - fav.sat * 50}%)`);
    b.addEventListener('click', () => applyFav(fav));
    const x = document.createElement('span');
    x.className = 'x'; x.textContent = '✕'; x.title = 'Apagar';
    x.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!confirm(`Apagar o favorito "${fav.name}"?`)) return;
      state.favs.splice(i, 1); save(); renderFavs();
    });
    b.append(x);
    return b;
  }));
  if (!state.favs.length) box.innerHTML = '<span class="hint">Monte a luz do jeito que gosta e toque em "+ Salvar atual".</span>';
}
$('btn-fav-save').addEventListener('click', () => {
  const sc = SCENES.find((s) => s.id === state.scene);
  const fx = P.EFFECTS.find((e) => e.id === state.effect);
  const name = prompt('Nome do favorito:', sc?.name ?? fx?.name ?? 'Minha cor');
  if (!name) return;
  const { hue, sat, brightness, effect, scene, soundOn, volume } = state;
  state.favs.push({ name: name.slice(0, 30), hue, sat, brightness, effect, scene, soundOn, volume });
  save(); renderFavs();
});
function applyFav(fav) {
  Object.assign(state, { hue: fav.hue, sat: fav.sat, brightness: fav.brightness, soundOn: fav.soundOn, volume: fav.volume });
  bright.value = state.brightness; $('brightness-out').textContent = `${state.brightness}%`;
  $('sound-on').checked = state.soundOn; $('volume').value = state.volume;
  sound.setVolume((state.volume / 100) * (1 - sleepProgress()));
  if (!state.on) setPower(true);
  if (fav.scene) {
    const sc = SCENES.find((s) => s.id === fav.scene);
    if (sc) { state.sceneCat = sc.cat; save(); renderCat(); }
    if (state.scene !== fav.scene) document.querySelector(`[data-scene="${fav.scene}"]`)?.click();
    else syncSound();
  } else if (fav.effect !== null && fav.effect !== undefined) {
    effectsBox.querySelector(`[data-id="${fav.effect}"]`)?.click();
  } else {
    $('btn-static').click();
  }
  placeKnob();
  save();
}

/* ---------------- atalhos de teclado ---------------- */
// 1-9: cenas da aba aberta · Q W E R T Y U I: gatilhos · ← →: troca de aba · Esc: para a cena
const TRIGGER_KEYS = 'qwertyui';
document.addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.altKey || e.metaKey || e.repeat) return;
  if (e.target.closest?.('input, select, textarea') || document.querySelector('dialog[open]')) return;
  const k = e.key.toLowerCase();
  if (k >= '1' && k <= '9') {
    const visible = [...scenesBox.children].filter((b) => !b.hidden);
    visible[Number(k) - 1]?.click();
  } else if (TRIGGER_KEYS.includes(k)) {
    $('triggers').children[TRIGGER_KEYS.indexOf(k)]?.click();
  } else if (k === 'arrowright' || k === 'arrowleft') {
    const i = CATEGORIES.findIndex((c) => c.id === state.sceneCat);
    state.sceneCat = CATEGORIES[(i + (k === 'arrowright' ? 1 : -1) + CATEGORIES.length) % CATEGORIES.length].id;
    save(); renderCat();
  } else if (k === 'escape') {
    if (scenes.current) { stopScene(); restoreStatic(); }
  } else return;
  e.preventDefault();
});
// mostra a tecla de cada gatilho no próprio botão
[...$('triggers').children].forEach((b, i) => { if (TRIGGER_KEYS[i]) b.dataset.key = TRIGGER_KEYS[i].toUpperCase(); });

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
renderFavs();
// no celular não há teclado: esconde a dica
if (isNativeApp || matchMedia('(pointer: coarse)').matches) document.querySelector('.keys').hidden = true;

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

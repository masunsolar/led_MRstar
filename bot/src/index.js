// index.js: liga as peças. Comandos: (nada) | login | recompensas [criar]
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Bot } from './bot.js';
import { createBridgeServer } from './bridge.js';
import { Twitch, EventSub } from './twitch.js';
import { hexToColor } from './logic.js';

const path = (p) => fileURLToPath(new URL(`../${p}`, import.meta.url));
const config = JSON.parse(readFileSync(path('config.json'), 'utf8'));
for (const [name, hex] of Object.entries(config.colors)) {
  if (!hexToColor(hex)) throw new Error(`config.json: cor "${name}" inválida (${hex})`);
}

const twitch = new Twitch({ clientId: process.env.TWITCH_CLIENT_ID, tokenFile: path('.tokens.json') });
const [command, sub] = process.argv.slice(2);

if (command === 'login') {
  await twitch.login((url, code) => console.log(`\nAbra ${url}\nentre com a conta do CANAL e confirme o código ${code}\n`));
  await twitch.validate();
  console.log(`Login feito como ${twitch.login_name}. Token salvo em bot/.tokens.json (não compartilhe).`);
} else if (command === 'recompensas') {
  await twitch.validate();
  const query = { broadcaster_id: twitch.userId };
  if (sub === 'criar') {
    // criadas por este app = o bot consegue concluir e reembolsar
    const wanted = [
      ['LED: Vermelho', 100, { action: 'color', value: 'vermelho' }],
      ['LED: Cor aleatória', 100, { action: 'random' }],
      ['LED: Modo arco-íris', 300, { action: 'rainbow' }],
      ['LED: Escolher cor', 500, { action: 'input-color' }],
    ];
    for (const [title, cost, rule] of wanted) {
      try {
        const input = rule.action === 'input-color';
        const r = await twitch.api('channel_points/custom_rewards', {
          method: 'POST',
          query,
          body: { title, cost, is_user_input_required: input, ...(input && { prompt: 'Nome da cor, #RRGGBB ou R,G,B' }) },
        });
        config.rewards[r.data[0].id] = rule;
        console.log(`Criada: ${title} (${cost} pontos)`);
      } catch (e) {
        console.log(`${title}: ${e.message}`);
      }
    }
    writeFileSync(path('config.json'), `${JSON.stringify(config, null, 2)}\n`);
  }
  const { data } = await twitch.api('channel_points/custom_rewards', { query });
  for (const r of data) console.log(`${r.id}  ${r.title}  ${config.rewards[r.id] ? JSON.stringify(config.rewards[r.id]) : '(não mapeada)'}`);
} else {
  await twitch.validate();
  let bot;
  const bridge = createBridgeServer({
    port: config.port,
    token: process.env.BRIDGE_TOKEN,
    allowedOrigins: config.allowedOrigins,
    onPause: (p) => bot.setPaused(p),
  });
  await bridge.ready;

  // fala no chat em ritmo fixo, com fila curta (a Twitch limita mensagens)
  const outbox = [];
  setInterval(() => {
    const msg = outbox.shift();
    if (msg) twitch.say(msg).catch((e) => console.log(`Chat: ${e.message}`));
  }, 1600);

  bot = new Bot({
    config,
    bridge,
    say: (msg) => { if (outbox.length < 10) outbox.push(msg); },
    isFollower: (id) => twitch.isFollower(id),
    settle: (event, ok) => twitch.settle(event, ok),
    broadcasterId: twitch.userId,
  });
  bot.onPauseChange = () => bridge.setStatus({ paused: bot.paused });

  const types = ['channel.chat.message'];
  if (config.features.rewards && Object.keys(config.rewards).length) types.push('channel.channel_points_custom_reward_redemption.add');
  const events = new EventSub({
    types,
    subscribe: (type, session) => twitch.subscribe(type, session),
    onEvent: (type, event) => (type === 'channel.chat.message' ? bot.onChat(event) : bot.onRedemption(event)),
    onState: (up) => {
      bridge.setStatus({ twitch: up, error: up ? '' : 'sem conexão com a Twitch, tentando de novo' });
      console.log(up ? 'Twitch conectada' : 'Twitch desconectada');
    },
  });
  events.start();

  setInterval(() => twitch.validate().then(() => bridge.setStatus({ error: '' })).catch((e) => {
    console.log(e.message);
    bridge.setStatus({ error: 'login da Twitch inválido: rode npm run login' });
  }), 3600_000);

  console.log(`Bot de ${twitch.login_name} no ar. Ponte em ws://127.0.0.1:${config.port}. Ctrl+C para parar.`);
}

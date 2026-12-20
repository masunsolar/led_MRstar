// bot.js: decide quem pode o quê e em que ritmo. Rede fica em twitch.js e bridge.js.
import { Limiter, Vote, parseCommand, colorAction, findMode, plain, norm } from './logic.js';

const HARD_QUEUE = 50; // teto absoluto, contando resgates e votações
const HELP = '💡 Controle a fita: !led azul (ou #FF8800, 255,0,0, aleatorio, arcoiris, on, off) · !brilho 50 · !modos · !votar roxo';

const describe = ({ action, value, label }) => ({
  color: `🎨 cor ${label} na fita!`,
  brightness: `🔆 brilho em ${value}%!`,
  power: value ? '💡 fita ligada!' : '🌑 fita desligada!',
  scene: `✨ modo ${label} ligado!`,
})[action];

export class Bot {
  /**
   * @param {object} deps
   * @param deps.config    config.json
   * @param deps.bridge    { connected, ble, send(req) -> Promise<{ok,error}> }
   * @param deps.say       (texto) => void, fala no chat
   * @param deps.isFollower (userId) => Promise<boolean>
   * @param deps.settle    (redemption, ok) => Promise, conclui ou reembolsa um resgate
   */
  constructor({ config, bridge, say, isFollower, settle, broadcasterId, log = console.log, now = Date.now, random = Math.random }) {
    Object.assign(this, { config, bridge, say, isFollower, settle, broadcasterId, log, now, random });
    this.limiter = new Limiter(config, now);
    this.follows = new Map(); // userId -> { ok, until }
    this.hints = new Map(); // userId -> quando recebeu o último aviso
    this.seen = new Set(); // ids de mensagens e resgates já tratados
    this.queue = [];
    this.busy = false;
    this.nextAt = 0;
    this.paused = false;
    this.vote = null;
    this.onPauseChange = () => {};
  }

  duplicate(id) {
    if (this.seen.has(id)) return true;
    this.seen.add(id);
    if (this.seen.size > 2000) this.seen.delete(this.seen.values().next().value);
    return false;
  }

  /** Aviso individual: no máximo um por usuário a cada 30 s, para o bot não virar spam. */
  hint(user, text) {
    if (this.now() - (this.hints.get(user.id) ?? -Infinity) < 30000) return;
    this.hints.set(user.id, this.now());
    if (this.hints.size > 1000) this.hints.delete(this.hints.keys().next().value);
    this.say(`@${user.login} ${text}`);
  }

  /** Seguidor? Com cache. Na dúvida (API fora), NÃO. */
  async allowed(userId) {
    if (userId === this.broadcasterId || !this.config.requireFollow) return true;
    const hit = this.follows.get(userId);
    if (hit && hit.until > this.now()) return hit.ok;
    try {
      const ok = await this.isFollower(userId);
      // "não segue" vale por menos tempo: quem acabou de seguir não espera 5 min
      const ttl = ok ? this.config.followCacheSeconds : Math.min(60, this.config.followCacheSeconds);
      this.follows.set(userId, { ok, until: this.now() + ttl * 1000 });
      if (this.follows.size > 2000) this.follows.delete(this.follows.keys().next().value);
      return ok;
    } catch (e) {
      this.log(`Verificação de seguidor falhou: ${e.message}`);
      return false;
    }
  }

  unavailable() {
    if (this.paused) return 'controle pelo chat pausado';
    if (!this.bridge.connected) return 'o app da fita não está conectado ao bot';
    if (!this.bridge.ble) return 'a fita está desconectada';
    return null;
  }

  setPaused(paused) {
    this.paused = paused;
    if (paused) {
      this.cancelVote();
      for (const job of this.queue.splice(0)) job.done?.(false);
    }
    this.log(paused ? 'Comunidade PAUSADA' : 'Comunidade liberada');
    this.onPauseChange();
  }

  /** event = evento channel.chat.message do EventSub. */
  async onChat(event) {
    // mensagem que acompanha um resgate chega também como chat: quem trata é onRedemption
    if (event.channel_points_custom_reward_id || this.duplicate(event.message_id)) return;
    let cmd = parseCommand(event.message?.text, this.config, this.random);
    if (!cmd) return;
    const user = { id: event.chatter_user_id, login: event.chatter_user_login };
    const isAdmin = user.id === this.broadcasterId || (event.badges ?? []).some((b) => b.set_id === 'moderator' || b.set_id === 'broadcaster');

    if (cmd.admin) return isAdmin ? this.admin(cmd) : this.hint(user, 'só o streamer e moderadores podem fazer isso.');
    if (cmd.help) return this.hint(user, HELP);
    if (cmd.listModes !== undefined) return this.hint(user, this.listModes(cmd.listModes));
    if (cmd.voteStatus) return this.hint(user, this.voteStatus());
    if (cmd.error) return this.hint(user, cmd.error);
    if (cmd.vote) return this.castVote(user, cmd.vote);

    const down = this.unavailable();
    if (down) return this.hint(user, `⚠️ não dá agora: ${down}.`);
    if (cmd.mode !== undefined) {
      const mode = findMode(cmd.mode, this.bridge.modes ?? []);
      if (!mode) return this.hint(user, 'não achei esse modo. Veja a lista com !modos');
      cmd = { action: 'scene', value: mode.id, label: mode.name };
    }
    if (!(await this.allowed(user.id))) return this.hint(user, 'o controle da fita é só para seguidores: segue o canal e tenta de novo!');
    // o mesmo pedido já está na fila: não gasta cooldown nem lugar
    if (this.queue.some((j) => sameRequest(j.req, cmd))) return;
    if (this.queue.length >= this.config.maxQueue) return this.hint(user, 'fila cheia, tente em instantes.');
    const limited = this.limiter.take(user.id);
    if (limited) return this.hint(user, `${limited}.`);
    this.enqueue(cmd, {
      done: (ok, error) => {
        if (ok) this.say(`@${user.login} ${describe(cmd)}`);
        else if (error) this.say(`@${user.login} ⚠️ não consegui: ${error}.`);
      },
    });
  }

  listModes(category) {
    const modes = this.bridge.modes ?? [];
    if (!this.config.features.modes) return 'modos desativados.';
    if (!modes.length) return 'a lista de modos ainda não chegou: o app precisa estar conectado.';
    const q = plain(category);
    const inCategory = modes.filter((m) => plain(m.catName) === q || plain(m.cat) === q);
    if (inCategory.length) return `modos de ${q}: ${inCategory.map((m) => plain(m.name)).join(', ')}. Use !modo ${q} <nome>`;
    return `🎭 categorias: ${[...new Set(modes.map((m) => plain(m.catName)))].join(', ')}. Veja com !modos <categoria>`;
  }

  async admin(cmd) {
    if (cmd.admin === 'pausar' || cmd.admin === 'retomar') {
      this.setPaused(cmd.admin === 'pausar');
      return this.say(this.paused ? 'Controle da fita pelo chat PAUSADO.' : 'Controle da fita pelo chat liberado!');
    }
    if (cmd.admin === 'vote-start') return this.startVote(cmd.options);
    if (cmd.admin === 'vote-end') return this.vote ? this.endVote() : this.say('Não há votação aberta.');
    if (cmd.admin === 'vote-cancel') return this.say(this.cancelVote() ? 'Votação cancelada.' : 'Não há votação aberta.');
  }

  startVote(requested = []) {
    if (!this.config.features.votes) return this.say('Votações desativadas.');
    if (this.paused) return this.say('O controle está pausado.');
    if (this.vote) return this.say('Já há uma votação aberta.');
    const options = [...new Set(requested.length ? requested : this.config.vote.options)];
    if (options.length < 2 || !options.every((o) => Object.hasOwn(this.config.colors, o))) {
      return this.say(`Uma votação precisa de 2 ou mais cores da lista: ${Object.keys(this.config.colors).join(', ')}.`);
    }
    this.vote = new Vote(options, this.config.vote, this.random);
    this.voteTimer = setTimeout(() => this.endVote(), this.config.vote.seconds * 1000);
    this.say(`Votação da cor! ${this.config.vote.seconds} s. Vote com !votar <cor>: ${options.join(', ')}`);
  }

  async castVote(user, choice) {
    const vote = this.vote;
    if (!vote) return this.hint(user, 'não há votação aberta.');
    if (!vote.options.includes(choice)) return this.hint(user, `opções: ${vote.options.join(', ')}.`);
    if (!(await this.allowed(user.id))) return this.hint(user, 'só seguidores votam: segue o canal!');
    if (this.vote !== vote) return; // acabou enquanto checávamos o follow
    vote.cast(user.id, choice);
  }

  voteStatus() {
    if (!this.vote) return 'não há votação aberta.';
    return `votação: ${Object.entries(this.vote.counts()).map(([o, n]) => `${o} ${n}`).join(', ')}.`;
  }

  cancelVote() {
    if (!this.vote) return false;
    clearTimeout(this.voteTimer);
    this.vote = null;
    return true;
  }

  endVote() {
    const vote = this.vote;
    if (!vote) return;
    this.cancelVote();
    const winner = vote.winner();
    if (!winner) return this.say('Votação encerrada sem votos.');
    const votes = vote.counts()[winner];
    this.enqueue(colorAction(winner, this.config), {
      priority: true,
      done: (ok, error) => this.say(ok ? `Venceu ${winner} (${votes} voto(s)) e a fita já mudou!`
        : `Venceu ${winner}, mas não consegui mudar a fita${error ? `: ${error}` : ''}.`),
    });
  }

  /** event = channel.channel_points_custom_reward_redemption.add */
  async onRedemption(event) {
    if (!this.config.features.rewards) return;
    const rule = this.config.rewards[event.reward?.id];
    if (!rule) return; // recompensa de outra coisa: não mexer
    if (this.duplicate(event.id)) return;
    const user = { id: event.user_id, login: event.user_login };
    const refuse = async (why) => {
      const refunded = await this.settle(event, false);
      this.say(`@${user.login} resgate não aplicado: ${why}. ${refunded ? 'Pontos devolvidos.' : 'O streamer precisa devolver os pontos na fila de resgates.'}`);
    };

    // só a recompensa marcada como "input-color" lê o texto do usuário
    const req = rule.action === 'color' ? colorAction(rule.value, this.config, this.random)
      : rule.action === 'random' ? colorAction('aleatorio', this.config, this.random)
        : rule.action === 'input-color' ? colorAction(event.user_input, this.config, this.random)
          : rule.action === 'rainbow' && this.config.features.rainbow ? parseCommand('!led arcoiris', this.config)
            : null;
    if (!req || !this.config.features.color && req.action === 'color') return refuse(rule.action === 'input-color' ? 'cor inválida' : 'recompensa mal configurada');
    const down = this.unavailable();
    if (down) return refuse(down);
    if (!(await this.allowed(user.id))) return refuse('só para seguidores');
    this.enqueue(req, {
      priority: true, // quem pagou pontos não disputa as vagas do chat
      done: async (ok, error) => {
        if (!ok) return refuse(error || 'pedido descartado');
        await this.settle(event, true);
      },
    });
  }

  enqueue(req, { priority = false, done } = {}) {
    if (this.queue.length >= (priority ? HARD_QUEUE : this.config.maxQueue)) return done?.(false, 'fila cheia');
    this.queue.push({ req, done });
    this.drain();
  }

  /** Um pedido por vez, respeitando o cooldown global entre mudanças na fita. */
  async drain() {
    if (this.busy) return;
    this.busy = true;
    while (this.queue.length) {
      const wait = this.nextAt - this.now();
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      const job = this.queue.shift();
      if (!job) break; // pausaram durante a espera
      try {
        const down = this.unavailable();
        const res = down ? { ok: false, error: down } : await this.bridge.send(job.req);
        if (res.ok) this.nextAt = this.now() + this.config.globalCooldownSeconds * 1000;
        this.log(`${job.req.label}: ${res.ok ? 'ok' : res.error}`);
        await job.done?.(res.ok, res.error);
      } catch (e) {
        this.log(`Erro ao executar ${job.req.label}: ${e.message}`);
      }
    }
    this.busy = false;
  }
}

const sameRequest = (a, b) => a.action === b.action && norm(JSON.stringify(a.value)) === norm(JSON.stringify(b.value));

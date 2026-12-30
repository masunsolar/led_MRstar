/**
 * ble.js: conexão Web Bluetooth com a fita, fila de envio e reconexão.
 *
 * Não sabe nada de cores: recebe bytes prontos do protocol.js.
 *
 * DECISÕES
 * 1. Fila "a última vence" (coalescing): ao arrastar a roda de cores, o
 *    navegador gera dezenas de eventos por segundo. Uma fita BLE barata não
 *    aguenta isso (os comandos se acumulam e a cor fica atrasada segundos).
 *    Então cada tipo de comando (opcode) tem UMA vaga na fila: um novo
 *    comando de cor substitui o anterior que ainda não saiu. Isso é melhor
 *    que um throttle simples, porque a ÚLTIMA cor sempre chega.
 * 2. Intervalo mínimo entre escritas (MIN_GAP_MS): espaça os envios.
 * 3. writeValueWithoutResponse: foi o modo que funcionou no teste do PC e é
 *    mais rápido (não espera confirmação). Se o navegador não suportar,
 *    cai para writeValueWithResponse.
 * 4. Reconexão automática com espera crescente (backoff exponencial), para
 *    não martelar o Bluetooth se a fita estiver desligada.
 * 5. A fita aceita UM celular por vez. release() solta a conexão quando o app
 *    sai da tela e resume() volta a ela: assim dois celulares se revezam.
 * 6. Conectar não acende nada: a fila de antes da conexão é descartada, menos
 *    um "desligar" pendente. Só a reconexão automática (a queda no meio do uso)
 *    entrega a fila, porque aí a pessoa já tinha pedido aquela luz.
 */

const SERVICE_ADV = 0x2022; // serviço que a fita anuncia (filtro do scan)
const SERVICE_GATT = 0xfff0; // serviço com as características
const CHAR_WRITE = 0xfff3; // onde escrevemos os comandos

const MIN_GAP_MS = 60;
const RECONNECT_DELAYS = [1000, 2000, 4000, 8000, 15000];
const RETRY_DELAYS = [0, 1500, 4000]; // toque em "conectar de novo" ou volta à tela
const CONNECT_TIMEOUT_MS = 12000; // o Chrome pode esperar sem fim por uma fita ocupada
const OP_POWER = 0x01;

/** Promise com prazo: rejeita com TimeoutError. */
const withTimeout = (promise, ms) => {
  let h;
  const limit = new Promise((_, no) => { h = setTimeout(() => no(Object.assign(new Error('A fita não respondeu a tempo'), { name: 'TimeoutError' })), ms); });
  return Promise.race([promise, limit]).finally(() => clearTimeout(h));
};

export class LedConnection extends EventTarget {
  constructor() {
    super();
    this.device = null;
    this.char = null;
    this.state = 'desconectado'; // desconectado | conectando | conectado | reconectando | pausado
    this.queue = new Map(); // opcode -> bytes (a última vence)
    this.pumping = false;
    this.attempt = 0; // muda a cada pedido novo: uma tentativa antiga vê que perdeu a vez
    this.error = null; // última falha ({ e, known }), para a tela explicar
    this.onDisconnected = this.onDisconnected.bind(this);
  }

  static isSupported() {
    return typeof navigator !== 'undefined' && !!navigator.bluetooth;
  }

  setState(state, detail = '') {
    this.state = state;
    this.dispatchEvent(new CustomEvent('state', { detail: { state, detail } }));
  }

  log(msg) {
    this.dispatchEvent(new CustomEvent('log', { detail: msg }));
  }

  /**
   * Abre o seletor de dispositivos do navegador. PRECISA ser chamado a partir
   * de um clique (regra do Web Bluetooth: só com gesto do usuário).
   */
  async pick() {
    const my = ++this.attempt;
    try {
      await this.checkAdapter();
      const device = await navigator.bluetooth.requestDevice({
        filters: [{ services: [SERVICE_ADV] }, { namePrefix: 'GATT' }],
        optionalServices: [SERVICE_GATT],
      });
      if (this.device && this.device !== device) this.drop(); // trocou de luz: solta a anterior
      this.useDevice(device);
    } catch (e) {
      if (my === this.attempt && !this.char) this.fail(e, false);
      throw e;
    }
    await this.retry();
  }

  /** Bluetooth desligado é o erro mais comum: vale checar antes (onde o navegador sabe dizer). */
  async checkAdapter() {
    if (await navigator.bluetooth.getAvailability?.() === false) throw Object.assign(new Error('Bluetooth desligado'), { name: 'BluetoothOff' });
  }

  /**
   * Tenta reconectar sem abrir o seletor, a um dispositivo já autorizado
   * antes. navigator.bluetooth.getDevices() ainda não existe em todo Chrome;
   * se não existir, o usuário só precisa tocar em "Conectar".
   */
  async tryRemembered() {
    if (!navigator.bluetooth.getDevices) return false;
    const devices = await navigator.bluetooth.getDevices();
    const dev = devices.find((d) => (d.name || '').startsWith('GATT'));
    if (!dev || this.device) return false;
    this.useDevice(dev);
    return this.retry().then(() => true, () => false);
  }

  useDevice(device) {
    if (this.device) this.device.removeEventListener('gattserverdisconnected', this.onDisconnected);
    this.device = device;
    device.addEventListener('gattserverdisconnected', this.onDisconnected);
  }

  /** Volta à fita já escolhida, sem abrir a lista. Rejeita se não deu. keep = entrega a fila (ordem do timer). */
  async retry({ keep = false } = {}) {
    if (!this.device) throw new Error('Nenhuma fita escolhida');
    if (this.char) return;
    await this.connectLoop(RETRY_DELAYS, { fresh: !keep });
  }

  /** Uma tentativa completa: conecta, acha o serviço e a característica. */
  async connectOnce(my) {
    const { device } = this;
    try {
      await this.checkAdapter();
      const char = await withTimeout((async () => {
        const server = await device.gatt.connect();
        const service = await server.getPrimaryService(SERVICE_GATT);
        return service.getCharacteristic(CHAR_WRITE);
      })(), CONNECT_TIMEOUT_MS);
      if (my === this.attempt) return char;
    } catch (e) {
      if (my === this.attempt) device.gatt.disconnect(); // cancela a tentativa pendurada
      throw e;
    }
    // outra ordem chegou enquanto conectava (soltar, desconectar, trocar de luz)
    if (this.device !== device || !this.wanted) device.gatt.disconnect();
    return null;
  }

  /** Várias tentativas com espera. `fresh` = conexão nova: não entrega a fila antiga. */
  async connectLoop(delays, { fresh }) {
    const my = ++this.attempt;
    this.wanted = true;
    this.error = null;
    let last;
    for (const [i, delay] of delays.entries()) {
      this.setState(fresh ? 'conectando' : 'reconectando', i ? `tentativa ${i + 1} de ${delays.length}` : '');
      if (delay) await new Promise((r) => setTimeout(r, delay));
      if (my !== this.attempt) return;
      try {
        const char = await this.connectOnce(my);
        if (my !== this.attempt || !char) return;
        if (fresh) this.dropQueue();
        this.char = char;
        this.fresh = fresh;
        this.setState('conectado', this.device.name || 'fita');
        this.pump(); // envia o que ficou na fila enquanto estava desconectado
        return;
      } catch (e) {
        if (my !== this.attempt) return;
        last = e;
        this.log(`Conexão falhou: ${e.name}: ${e.message}`);
        if (e.name === 'BluetoothOff') break; // insistir não adianta
      }
    }
    this.fail(last, true);
    throw last;
  }

  fail(e, known) {
    this.wanted = false;
    this.error = { e, known };
    this.log(`Erro: ${e.name}: ${e.message}`);
    this.setState('desconectado');
  }

  /** Conexão nova não acende nada: da fila antiga, só um "desligar" sobrevive. */
  dropQueue() {
    for (const [key, bytes] of this.queue) if (key !== OP_POWER || bytes[3] !== 0) this.queue.delete(key);
  }

  drop() {
    this.attempt++;
    this.wanted = false;
    this.char = null;
    this.device?.gatt.disconnect();
  }

  disconnect() {
    this.drop();
    this.error = null;
    this.setState('desconectado');
  }

  /**
   * Solta a fita para outro celular usar, sem esquecer qual é. Espera a fila
   * sair antes, para o último toque não se perder.
   * @param {() => boolean} still ainda é para soltar? (a pessoa pode ter voltado)
   */
  async release(still = () => true) {
    if (!['conectado', 'conectando', 'reconectando'].includes(this.state)) return;
    for (let i = 0; i < 20 && this.char && (this.queue.size || this.pumping); i++) await new Promise((r) => setTimeout(r, 50));
    if (!still() || this.state === 'desconectado') return;
    this.drop();
    this.setState('pausado');
  }

  /** O app voltou à tela: pega a fita de novo. */
  async resume() {
    if (this.state === 'pausado') await this.retry().catch(() => {});
  }

  onDisconnected() {
    if (!this.char || this.device.gatt.connected) return; // nós mesmos soltamos, ou é um aviso atrasado
    this.char = null;
    this.connectLoop(RECONNECT_DELAYS, { fresh: false }).catch(() => {});
  }

  /**
   * Coloca um comando na fila. O byte [1] do quadro é o opcode, usado como
   * chave: comandos do mesmo tipo se substituem.
   * delete + set move a chave para o fim, mantendo a ordem cronológica.
   */
  send(bytes) {
    const key = bytes[1];
    this.queue.delete(key);
    this.queue.set(key, bytes);
    this.pump();
  }

  /**
   * Escrita direta, SEM fila, para o Music Sync. Devolve false (e não envia)
   * se a fita está desconectada ou se outra escrita está em andamento: quem
   * chama tenta de novo no próximo quadro, já com a luz atualizada.
   * Isso garante "nunca enviar um novo antes de o anterior terminar".
   * quiet: não registra no log da tela (seriam 12 linhas por segundo).
   */
  async writeDirect(bytes, { quiet = false } = {}) {
    if (!this.char || this.pumping) return false;
    this.pumping = true; // trava também a fila normal enquanto escrevemos
    try {
      if (this.char.writeValueWithoutResponse) await this.char.writeValueWithoutResponse(bytes);
      else await this.char.writeValueWithResponse(bytes);
      if (!quiet) this.dispatchEvent(new CustomEvent('sent', { detail: bytes }));
      return true;
    } catch (e) {
      this.log(`Falha ao enviar: ${e.message}`);
      return false;
    } finally {
      this.pumping = false;
      if (this.queue.size) this.pump(); // um comando manual chegou no meio: sai agora
    }
  }

  async pump() {
    if (this.pumping) return;
    this.pumping = true;
    try {
      while (this.queue.size && this.char) {
        const [key, bytes] = this.queue.entries().next().value;
        this.queue.delete(key);
        try {
          if (this.char.writeValueWithoutResponse) await this.char.writeValueWithoutResponse(bytes);
          else await this.char.writeValueWithResponse(bytes);
          this.dispatchEvent(new CustomEvent('sent', { detail: bytes }));
        } catch (e) {
          this.log(`Falha ao enviar: ${e.message}`);
        }
        // Com a janela minimizada, o navegador estica qualquer setTimeout para
        // ~1 s, e a fila travaria. Escondida, ninguém está arrastando a roda;
        // só as cenas enviam (2 comandos a cada 140 ms), então pular a pausa é seguro.
        if (document.visibilityState === 'visible') await new Promise((r) => setTimeout(r, MIN_GAP_MS));
      }
    } finally {
      this.pumping = false;
    }
  }
}

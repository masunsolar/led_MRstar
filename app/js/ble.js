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
 */

const SERVICE_ADV = 0x2022; // serviço que a fita anuncia (filtro do scan)
const SERVICE_GATT = 0xfff0; // serviço com as características
const CHAR_WRITE = 0xfff3; // onde escrevemos os comandos

const MIN_GAP_MS = 60;
const RECONNECT_DELAYS = [1000, 2000, 4000, 8000, 15000];

export class LedConnection extends EventTarget {
  constructor() {
    super();
    this.device = null;
    this.char = null;
    this.state = 'desconectado'; // desconectado | conectando | conectado | reconectando
    this.queue = new Map(); // opcode -> bytes (a última vence)
    this.pumping = false;
    this.userDisconnect = false;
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
    const device = await navigator.bluetooth.requestDevice({
      filters: [{ services: [SERVICE_ADV] }, { namePrefix: 'GATT' }],
      optionalServices: [SERVICE_GATT],
    });
    this.useDevice(device);
    await this.connect();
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
    if (!dev) return false;
    this.useDevice(dev);
    try {
      await this.connect();
      return true;
    } catch {
      this.setState('desconectado', 'Toque em Conectar');
      return false;
    }
  }

  useDevice(device) {
    if (this.device) this.device.removeEventListener('gattserverdisconnected', this.onDisconnected);
    this.device = device;
    device.addEventListener('gattserverdisconnected', this.onDisconnected);
  }

  async connect() {
    if (!this.device) throw new Error('Nenhuma fita escolhida');
    this.userDisconnect = false;
    this.setState('conectando', this.device.name || '');
    const server = await this.device.gatt.connect();
    const service = await server.getPrimaryService(SERVICE_GATT);
    this.char = await service.getCharacteristic(CHAR_WRITE);
    this.setState('conectado', this.device.name || 'fita');
    this.pump(); // envia o que ficou na fila enquanto estava desconectado
  }

  disconnect() {
    this.userDisconnect = true;
    if (this.device?.gatt.connected) this.device.gatt.disconnect();
    else this.setState('desconectado');
  }

  onDisconnected() {
    this.char = null;
    if (this.userDisconnect) {
      this.setState('desconectado');
      return;
    }
    this.reconnectLoop();
  }

  async reconnectLoop() {
    for (const [i, delay] of RECONNECT_DELAYS.entries()) {
      this.setState('reconectando', `tentativa ${i + 1} de ${RECONNECT_DELAYS.length}`);
      await new Promise((r) => setTimeout(r, delay));
      if (this.userDisconnect) return;
      try {
        await this.connect();
        return;
      } catch (e) {
        this.log(`Reconexão falhou: ${e.message}`);
      }
    }
    this.setState('desconectado', 'Fita fora de alcance? Toque em Conectar');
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

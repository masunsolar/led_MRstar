/**
 * native-ble.js: faz o app funcionar dentro do APK de Android.
 *
 * POR QUE EXISTE
 * Dentro de um APK o app roda num WebView, e o WebView do Android NÃO tem
 * Web Bluetooth (navigator.bluetooth). O APK é montado com o Capacitor, que
 * deixa o JavaScript chamar código nativo; o plugin
 * @capacitor-community/bluetooth-le faz o Bluetooth de verdade em Java.
 *
 * Em vez de reescrever o ble.js, este arquivo cria um navigator.bluetooth
 * "de mentira" que fala com o plugin nativo. O ble.js continua igual e
 * nem sabe se está no navegador ou no APK. No navegador este arquivo não
 * faz nada.
 *
 * Só usamos: procurar a fita, conectar, escrever SEM resposta na FFF3 e
 * saber quando desconectou. Nenhum comando novo é enviado por aqui.
 */
const Cap = window.Capacitor;
const native = !!Cap?.isNativePlatform?.() && !!Cap.Plugins?.BluetoothLe;

// UUID curto (0xFFF0) -> UUID completo, que o plugin exige
const uuid = (u) => (typeof u === 'number'
  ? `0000${u.toString(16).padStart(4, '0')}-0000-1000-8000-00805f9b34fb`
  : u.toLowerCase());
const hex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
const LAST = 'native-ble-device';

if (native) {
  const BLE = Cap.Plugins.BluetoothLe;
  let ready = null;
  // se falhar (permissão negada), esquece: a próxima tentativa pergunta de novo
  const init = () => (ready ??= BLE.initialize().catch((e) => { ready = null; throw e; }));

  /** Imita um BluetoothDevice do Web Bluetooth em cima do plugin. */
  function makeDevice({ deviceId, name }) {
    const listeners = new Set();
    let disconnectSub = null;
    const dev = {
      id: deviceId,
      name: name || 'GATT--DEMO',
      addEventListener: (ev, fn) => { if (ev === 'gattserverdisconnected') listeners.add(fn); },
      removeEventListener: (ev, fn) => listeners.delete(fn),
      gatt: {
        connected: false,
        async connect() {
          await init();
          await disconnectSub?.remove();
          disconnectSub = await BLE.addListener(`disconnected|${deviceId}`, () => {
            dev.gatt.connected = false;
            listeners.forEach((fn) => fn());
          });
          await BLE.connect({ deviceId, timeout: 10000 });
          dev.gatt.connected = true;
          localStorage.setItem(LAST, JSON.stringify({ deviceId, name: dev.name }));
          return {
            getPrimaryService: async (svc) => ({
              getCharacteristic: async (ch) => ({
                writeValueWithoutResponse: (bytes) => BLE.writeWithoutResponse({
                  deviceId, service: uuid(svc), characteristic: uuid(ch), value: hex(bytes),
                }),
              }),
            }),
          };
        },
        disconnect() {
          BLE.disconnect({ deviceId }).catch(() => {});
        },
      },
    };
    return dev;
  }

  const shim = {
    async getAvailability() {
      await init();
      return (await BLE.isEnabled()).value;
    },
    async requestDevice(opts = {}) {
      await init();
      // só pelo começo do nome: na lista nativa, filtro por serviço + nome
      // ao mesmo tempo às vezes esconde a fita
      const prefix = opts.filters?.find((f) => f.namePrefix)?.namePrefix || 'GATT';
      const d = await BLE.requestDevice({ namePrefix: prefix });
      return makeDevice({ deviceId: d.deviceId, name: d.name });
    },
    // lembra a última fita: ao abrir o app ele já reconecta sem perguntar
    async getDevices() {
      const last = JSON.parse(localStorage.getItem(LAST) || 'null');
      return last ? [makeDevice(last)] : [];
    },
  };
  Object.defineProperty(navigator, 'bluetooth', { value: shim, configurable: true });
  document.documentElement.classList.add('native-app');
}

export const isNativeApp = native;

/**
 * Dormir com a tela apagada (só no APK). O Android congela o JavaScript de um
 * app fora da tela; um "foreground service" (android-extra/java/SleepService)
 * continua rodando, com uma notificação visível, e escreve a agenda na fita.
 */
export const nativeSleep = native && Cap.Plugins.FitaSleep ? {
  start(steps) {
    const { deviceId } = JSON.parse(localStorage.getItem(LAST) || '{}');
    return deviceId ? Cap.Plugins.FitaSleep.start({ deviceId, steps }) : Promise.reject(new Error('Nenhuma fita escolhida'));
  },
  stop: () => Cap.Plugins.FitaSleep.stop(),
} : null;

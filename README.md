# Fita LED (MR Star)

App próprio para controlar a fita LED do app MR Star (controlador `GATT--DEMO`) por Bluetooth, com cores corretas, cenas (RPG, relaxar, música, climas), sons ambientes que comandam a luz e timer.

- **Celular (Android):** baixe o `fita-led.apk` na [Release "apk"](https://github.com/masunsolar/led_MRstar/releases/tag/apk) e instale.
- **Site (PWA):** https://masunsolar.github.io/led_MRstar/ (Chrome do Android, ou Edge/Chrome do PC).
- **PC com Spotify:** use o atalho do Windows (pasta `app/windows`), que abre em `http://127.0.0.1:8787/`.

A documentação completa (protocolo, decisões, cenas, sons e créditos de áudio) está em [app/README.md](app/README.md).

## Estrutura

```
app/                  o app (HTML/JS puro, sem build): é o que vai para o site e para dentro do APK
package.json          dependências do APK (Capacitor + plugin de Bluetooth)
capacitor.config.json nome e id do APK
.github/workflows/    pages.yml publica o site; android.yml compila o APK a cada push
```

## Como o APK é feito
O WebView do Android não tem Web Bluetooth. O APK usa o [Capacitor](https://capacitorjs.com/) com o plugin
`@capacitor-community/bluetooth-le`, e `app/js/native-ble.js` cria um `navigator.bluetooth` que chama o
plugin nativo. Assim o mesmo código roda no navegador e no APK. O APK é compilado pelo GitHub Actions
(`.github/workflows/android.yml`), porque o kit do Android já vem instalado lá; nada é instalado no PC.

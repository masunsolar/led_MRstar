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

## Sons gravados (app/sounds/)

Quase todo som do app é sintetizado na hora (Web Audio). Só a multidão e as risadas da Taverna usam gravações reais. Todas são do Freesound, com licença **CC0 1.0 (domínio público)**, e foram baixadas na versão de prévia (MP3).

| Arquivo | Uso | Origem | Autor | Licença |
|---|---|---|---|---|
| taverna-1.mp3 | multidão da Taverna | https://freesound.org/people/dazzamoo/sounds/651364/ | dazzamoo | CC0 1.0 |
| taverna-2.mp3 | multidão da Taverna | https://freesound.org/people/conleec/sounds/212096/ | conleec | CC0 1.0 |
| risadas-1.mp3 | risadas na Taverna | https://freesound.org/people/HowardV/sounds/581528/ | HowardV | CC0 1.0 |
| risada-2.mp3 | risada na Taverna | https://freesound.org/people/zoway.sound/sounds/875593/ | zoway.sound | CC0 1.0 |

O volume de cada parte pode ser ajustado em `MIX.tavern` (crowd, laughs), no início de `app/js/sound.js`.

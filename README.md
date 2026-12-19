# Fita LED (MR Star)

App próprio para controlar a fita LED do app MR Star (controlador `GATT--DEMO`) por Bluetooth, com cores corretas, cenas (RPG, relaxar, música, climas), sons ambientes que comandam a luz e timer.

- **Celular (Android):** baixe o `fita-led.apk` na [Release "apk"](https://github.com/masunsolar/led_MRstar/releases/tag/apk) e instale.
- **Site (PWA):** https://masunsolar.github.io/led_MRstar/ (Chrome do Android, ou Edge/Chrome do PC).
- **PC com Spotify:** use o atalho do Windows (pasta `app/windows`), que abre em `http://127.0.0.1:8787/`.

**Lives na Twitch:** o bot em [`bot/`](bot/README.md) deixa o chat mudar a cor da fita (roda no PC).

A documentação completa (protocolo, decisões, cenas, sons e créditos de áudio) está em [app/README.md](app/README.md).

## Estrutura

```
app/                  o app (HTML/JS puro, sem build): é o que vai para o site e para dentro do APK
bot/                  bot da Twitch (Node), separado do app
package.json          dependências do APK (Capacitor + plugin de Bluetooth)
capacitor.config.json nome e id do APK
.github/workflows/    pages.yml publica o site; android.yml compila o APK a cada push
```

## Como o APK é feito
O WebView do Android não tem Web Bluetooth. O APK usa o [Capacitor](https://capacitorjs.com/) com o plugin
`@capacitor-community/bluetooth-le`, e `app/js/native-ble.js` cria um `navigator.bluetooth` que chama o
plugin nativo. Assim o mesmo código roda no navegador e no APK. O APK é compilado pelo GitHub Actions
(`.github/workflows/android.yml`), porque o kit do Android já vem instalado lá; nada é instalado no PC.

## Sons gravados (créditos)

A maior parte do som do app é sintetizada na hora (Web Audio). As gravações reais ficam em `app/sounds/`. Todas são do [Freesound](https://freesound.org), com licença **CC0 1.0 (domínio público)**: não exigem crédito, mas listamos mesmo assim. Usamos a prévia MP3 de cada uma, e as mais longas foram cortadas em 1 minuto (o app cruza trechos sorteados, então não se nota a repetição). A lista completa, com link, autor, duração e cena, fica em `app/sounds/sounds.json`.

Ao carregar, o app corta o silêncio das pontas e iguala o volume dos arquivos. Cada cena só baixa as gravações dela quando é aberta. Se um arquivo faltar, o som sintetizado de antes toca no lugar.

| Arquivo | Cena | Título original | Autor | Licença |
|---|---|---|---|---|
| rain-heavy.mp3 | Tempestade (chuva forte) | Heavy Rain | [EricsSoundschmiede](https://freesound.org/people/EricsSoundschmiede/sounds/666624/) | CC0 1.0 |
| rain-soft.mp3 | Chuva calma, Climas: Chuva | Rain in Munich Westpark | [myLoop](https://freesound.org/people/myLoop/sounds/849800/) | CC0 1.0 |
| rain-woods.mp3 | Chuva calma, Climas: Chuva | gentle rainfall | [rasunter255](https://freesound.org/people/rasunter255/sounds/416227/) | CC0 1.0 |
| wind-howl.mp3 | Vento (Tempestade, Climas) | Howling wind through window in tower | [tomhannen](https://freesound.org/people/tomhannen/sounds/486599/) | CC0 1.0 |
| thunder-close-1.mp3 | Trovão perto (relâmpago) | Thunder, pretty close crack | [TRP](https://freesound.org/people/TRP/sounds/567945/) | CC0 1.0 |
| thunder-close-2.mp3 | Trovão perto (relâmpago) | Closeup Thunder Strike 01 | [loganzsound](https://freesound.org/people/loganzsound/sounds/840628/) | CC0 1.0 |
| thunder-close-3.mp3 | Trovão perto (relâmpago) | Thunderclap | [Fission9](https://freesound.org/people/Fission9/sounds/534023/) | CC0 1.0 |
| thunder-far-1.mp3 | Trovão distante | Distant Thunder 4 | [Fission9](https://freesound.org/people/Fission9/sounds/581125/) | CC0 1.0 |
| thunder-far-2.mp3 | Trovão distante | thunder.rumble | [xUMR](https://freesound.org/people/xUMR/sounds/486557/) | CC0 1.0 |
| fire.mp3 | Taverna (lareira) | Crackling fireplace | [nielstii](https://freesound.org/people/nielstii/sounds/346321/) | CC0 1.0 |
| creak-floor.mp3 | Taverna (madeira rangendo) | Creaking Wooden Floor | [DBlover](https://freesound.org/people/DBlover/sounds/478667/) | CC0 1.0 |
| clink-1.mp3 | Taverna (brindes) | Glass Toast (Clinking) | [Flip_Book](https://freesound.org/people/Flip_Book/sounds/850373/) | CC0 1.0 |
| clink-2.mp3 | Taverna (brindes) | Glass Toast (Clinking) | [Flip_Book](https://freesound.org/people/Flip_Book/sounds/850374/) | CC0 1.0 |
| clink-3.mp3 | Taverna (brindes) | Glass Clink | [Dentrabert](https://freesound.org/people/Dentrabert/sounds/673315/) | CC0 1.0 |
| mugs.mp3 | Taverna (canecas) | beer mugs | [daddy_z](https://freesound.org/people/daddy_z/sounds/635375/) | CC0 1.0 |
| pints.mp3 | Taverna (copos) | Pint Glasses Full Clinking | [PlumForestPodcast](https://freesound.org/people/PlumForestPodcast/sounds/530228/) | CC0 1.0 |
| crowd-1.mp3 | Taverna: camada Vozes | background_chatter_tavern | [dazzamoo](https://freesound.org/people/dazzamoo/sounds/651364/) | CC0 1.0 |
| crowd-2.mp3 | Taverna: camada Vozes | Small_Town_Bar_004 | [conleec](https://freesound.org/people/conleec/sounds/212096/) | CC0 1.0 |
| crowd-3.mp3 | Taverna: camada Vozes | crowd int walla small restaurant | [kyles](https://freesound.org/people/kyles/sounds/453948/) | CC0 1.0 |
| laugh-1.mp3 | Taverna: camada Vozes | live audience comedy show genuine laughter | [HowardV](https://freesound.org/people/HowardV/sounds/581528/) | CC0 1.0 |
| laugh-2.mp3 | Taverna: camada Vozes | Short Laughter Unisex | [zoway.sound](https://freesound.org/people/zoway.sound/sounds/875593/) | CC0 1.0 |
| chair-1.mp3 | Taverna: camada Vozes | Wooden chair, slide scrape on wood floor | [SpliceSound](https://freesound.org/people/SpliceSound/sounds/188204/) | CC0 1.0 |
| chair-2.mp3 | Taverna: camada Vozes | chair | [moxobna](https://freesound.org/people/moxobna/sounds/35033/) | CC0 1.0 |
| drip.mp3 | Masmorra (gotas) | A cave in Laos 2 | [barryshamir](https://freesound.org/people/barryshamir/sounds/876690/) | CC0 1.0 |
| drip-one.mp3 | Masmorra (gotas) | Water_Spashing_One_Shot | [IPaddeh](https://freesound.org/people/IPaddeh/sounds/422872/) | CC0 1.0 |
| cave-wind.mp3 | Masmorra (vento baixo) | mystic wind howling (cortado em 1:00) | [launemax](https://freesound.org/people/launemax/sounds/250036/) | CC0 1.0 |
| chains-1.mp3 | Masmorra (correntes) | chains rattling | [simosco](https://freesound.org/people/simosco/sounds/235534/) | CC0 1.0 |
| chains-2.mp3 | Masmorra (correntes) | Chain Rattling - 1 | [Roxis_Boy](https://freesound.org/people/Roxis_Boy/sounds/401622/) | CC0 1.0 |
| growl-1.mp3 | Masmorra: camada Criaturas | Low dog growl | [randbsoundbites](https://freesound.org/people/randbsoundbites/sounds/829986/) | CC0 1.0 |
| growl-2.mp3 | Masmorra: camada Criaturas | large_animal_groan_growl | [Vaporpup](https://freesound.org/people/Vaporpup/sounds/571386/) | CC0 1.0 |
| run-1.mp3 | Masmorra: camada Criaturas | Running_Footsteps | [Nitromonkey101](https://freesound.org/people/Nitromonkey101/sounds/689180/) | CC0 1.0 |
| run-2.mp3 | Masmorra: camada Criaturas | SFX_Steps_Gravel_Run | [GiocoSound](https://freesound.org/people/GiocoSound/sounds/401346/) | CC0 1.0 |
| murmur-far.mp3 | Masmorra: camada Criaturas | geroezemoes (conversa ao longe, sem palavras) | [gecop](https://freesound.org/people/gecop/sounds/640254/) | CC0 1.0 |

O volume e o liga/desliga de cada som ficam no **🎚️ Painel de som** (aparece embaixo do volume quando a cena tem som). Os valores padrão estão em `MIX` e `PANEL`, no início de `app/js/sound.js`.

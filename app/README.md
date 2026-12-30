# Fita LED: app PWA com Web Bluetooth

App web para controlar a fita LED que usa o app **MR Star** (controlador `GATT--DEMO`), no Chrome do Windows e do Android, sem instalar nada. Tem roda de cores com vermelho e verde corretos, brilho, liga/desliga, efeitos da fita, **cenas animadas feitas pelo app** (inclusive reagindo à música), **timer**, reconexão automática, atalho no Windows e instalação na tela inicial.

## Estrutura e por quê

```
index.html            tela (HTML sem framework)
style.css             tema escuro, botões grandes embaixo (uso com uma mão)
js/protocol.js        monta os bytes. Funções puras, sem Bluetooth: dá para testar no Node
js/ble.js             conexão, fila de envio e reconexão. Não sabe nada de cores
js/scenes.js          cenas por categoria, gatilhos de RPG e leitura de áudio, calculados pelo app
js/sound.js           sons ambientes gerados na hora (chuva, trovão, vento, floresta, mar, fogo…)
js/clock.js           relógio num Web Worker (não engasga com a janela minimizada)
js/native-ble.js      no APK de Android: faz o navigator.bluetooth chamar o Bluetooth nativo
js/spotify.js         login no Spotify (PKCE) e cores da capa do álbum que está tocando (a batida vem do áudio do PC)
js/timer.js           ligar/desligar em horários e "desligar em X minutos"
js/app.js             liga a tela ao protocolo e à conexão; salva o estado
windows/              atalho para abrir no PC sem digitar comando
manifest.webmanifest  nome, ícone e cores do app instalado (PWA)
sw.js                 service worker: abre sem internet
icons/                ícones
```

**Por que sem framework:** o app tem uma tela só e meia dúzia de controles. React ou Vue trariam build, `node_modules` e complexidade sem ganho. Com HTML e JS puros (módulos ES), você abre o arquivo e entende tudo, e qualquer servidor estático serve.

**Por que três módulos:** cada um muda por um motivo diferente. Se trocar de fita, mexe só no `protocol.js`. Se trocar Web Bluetooth por outra coisa (ex.: um app Android nativo), reaproveita o `protocol.js` e troca o `ble.js`.

## O protocolo (resumo)

Confirmado na sua fita em 06/12/2026. Detalhes em `../etapa1/ETAPA1_guia_e_protocolo.md`.

| Comando | Bytes |
|---|---|
| Ligar / desligar | `BC 01 01 01 55` / `BC 01 01 00 55` |
| Cor (HSV) | `BC 04 06 [matiz 2 bytes] [saturação 0-1000, 2 bytes] 00 00 55` |
| Brilho | `BC 05 06 [10-1000, 2 bytes] 00 00 00 00 55` |
| Efeito | `BC 06 02 00 [id] 55` |
| Velocidade | `BC 08 01 [0-100] 55` |

Serviço `FFF0`, escrita em `FFF3`. O app só envia esses comandos. Ele nunca grava configuração no controlador e nunca usa o serviço `FF12`, que não está documentado.

## Decisões importantes no código

- **Correção vermelho/verde** (`protocol.js`, `permuteForStrip`): a fita é GRB e o controlador acha que é RGB. O app calcula a cor que queremos ver, embaralha os canais do jeito inverso e manda o matiz resultante. Na prática, para GRB, é `matiz_enviado = (120 − matiz) mod 360`. Funciona para as 6 ordens possíveis.
- **Fila "a última vence"** (`ble.js`): arrastar a roda gera dezenas de eventos por segundo. Cada tipo de comando tem uma vaga na fila, e um novo substitui o antigo que ainda não saiu, com 60 ms entre escritas. No teste, 60 movimentos do mouse viraram 14 envios, e a última cor sempre chega. Isso é melhor que um throttle simples, que pode descartar justamente a posição final.
- **Estado guardado no app** (`localStorage`): a fita não responde nada (a notificação ficou muda no teste), então o app lembra o que mandou.
- **Reconexão**: se a conexão cair, o app tenta de novo após 1, 2, 4, 8 e 15 s e depois desiste e pede um toque em Conectar. O tempo crescente evita martelar o Bluetooth com a fita desligada.

## Cenas e timer

**Cenas** são animações que o próprio app calcula: a cada 140 ms ele decide a cor e o brilho do momento e manda para a fita, usando só os comandos de cor e brilho já confirmados. Por isso dá para inventar qualquer animação sem arriscar comandos desconhecidos. O relógio das cenas roda num Web Worker, então elas continuam fluidas com a janela minimizada. A velocidade usa o slider dos efeitos, numa escala exponencial: 0 = 0,25x, 50 = 1x e 100 = 4x. Toque de novo na cena para parar.

| Aba | Cenas |
|---|---|
| 🎲 RPG | Taverna, Acampamento, Masmorra, Floresta, Pântano, Tempestade (com relâmpagos), Batalha, Magia arcana, Necromancia, Covil do dragão, Caverna de gelo, Templo sagrado, Inferno, Noite na estrada |
| 🧘 Relaxar | Meditação, Lareira, Chuva calma, Luar, Lâmpada de lava, Aurora, Oceano, Dormir (apaga em 20 min e desliga) |
| 💋 A dois | Romance, Veludo, Neon rosa, Vela vermelha, Pulsação, Fim de tarde |
| 🌦️ Climas (para dormir, luz bem baixa + som) | Chuva, Tempestade, Floresta, Vento, Mar, Lareira, Noite de grilos, Riacho, Chuva na barraca |
| 🎵 Música | Microfone, Áudio do PC, Batida (graves), 🤘 Pesado, Spotify: batida |
| ✨ Clássicas | Arco-íris, Respirar, Vela, Fogo, Batimento, Polícia, Festa |

**Som ambiente** (🔊 nas cenas que têm som): liga/desliga e volume ficam logo abaixo das abas, e o som sai na caixa de som do PC ou do celular. As cenas de RPG também têm som, cada uma com o seu (tabela abaixo).

- Os sons **são gerados na hora** com a Web Audio API, sem nenhum arquivo de áudio. O realismo vem de cinco truques: **estéreo** (cada gota, pássaro e grilo nasce num ponto diferente), **reverberação** gerada por código (dá espaço e distância), **variação aleatória** em vez de ondas regulares (o vento não sobe e desce como um relógio), **eventos de verdade** (o mar são ondas individuais que sobem, quebram e recuam; o riacho são milhares de bolhas, que soam como tons subindo rápido) e um **limitador** no fim, que deixa o trovão bater forte sem distorcer.
- **Chuva em camadas**, cada uma com volume próprio no mixer:
  - **corpo**: água batendo no chão, grave, sem agudos (era o "chiado de TV" que deixava a chuva falsa);
  - **garoa**: 12 s de chuva montados gota a gota (muitas gotinhas e poucas grandes, algumas com a bolhinha que a gota faz na água), tocados em **3 cópias com velocidades um pouco diferentes**. A soma nunca se repete igual, então não dá para perceber o loop;
  - **gotas pesadas em superfícies**: folha (ploc grave em sequência, cada vez mais devagar, como folha esvaziando), poça (blop com bolha) e telhado/calha (tic metálico). Cada gota sorteia uma distância: perto soa seca e forte, longe soa abafada e com eco;
  - **ronco distante**, bem grave;
  - tudo passa por uma **frente de chuva**, um volume comum que aperta e alivia devagar (40 a 120 s). É isso que faz a chuva mudar de caráter ao longo dos minutos.
- **Vento com rajadas de verdade:** uma brisa de fundo, mais rajadas que sobem em 2 a 5 s, seguram e somem em 3 a 8 s. O filtro abre conforme a rajada fica mais forte, e o som atravessa o estéreo, como o vento passando por você. As rajadas fortes ganham um assobio.
- **Trovão perto e longe:** a cena sorteia a distância. Perto, ele é forte e claro, cresce rápido e tem pouco eco. Longe, é fraco e abafado, cresce devagar e é quase só eco. O ronco "rola" pelo céu (atravessa um pouco o estéreo). Não há estalo no começo (soava como um "tick"). Enquanto ele ronca, a chuva baixa um pouco (ducking).
- **A luz segue o som:**
  - **Medidor de energia:** um `AnalyserNode` mede o volume do ambiente a cada 20 ms, e as cenas usam esse valor no brilho, sem mudar as cores. O envelope tem **ataque rápido (30 ms) e release lento (0,7 s)**, como um medidor VU: a luz sobe junto com o som e desce suave, sem ficar nervosa a cada gotinha. O valor é comparado com o mais alto dos últimos ~2 min, então funciona em qualquer volume (e o volume do app não muda a luz, porque a medição é feita antes dele).
  - **Chuva:** pulso lento que segue a intensidade da chuva.
  - **Tempestade:** o clarão branco é só o instante do raio (1 quadro, ~140 ms). Depois, um azul que **cresce e apaga junto com o volume do trovão**, medido num barramento só dele. Trovão longe dá um brilho fraco.
  - **Eventos do som:** os sons são agendados até 3 s à frente, então o app sabe quando cada um vai tocar. Um evento (por exemplo, uma gota na masmorra, nas próximas etapas) avisa a luz **antes**, descontando o atraso do Bluetooth e o da placa de som, e os dois chegam juntos.
- **Atraso da luz (⚙ Configurações):** o tempo que a fita leva para mostrar um comando (padrão 80 ms). O app manda a luz esse tanto antes do som. Para acertar, use **⚡ Testar com relâmpago**: se o trovão vier antes do clarão, aumente; se o clarão vier muito antes, diminua.
- **Mixer por camada:** os volumes de cada parte ficam na tabela `MIX` do `sound.js` (ex.: `rain.drops`, `wind.gusts`, `thunder.level`). Para ajustar sem mexer no código, rode no console (F12) `localStorage.setItem('sound-mix', JSON.stringify({ rain: { drops: 0.5 } }))` e recarregue.
- **Desempenho:** a textura da chuva é montada uma vez e reaproveitada, os eventos são agendados em lote a cada 250 ms, e o medidor lê só dois analisadores pequenos. No teste, o app gastou em média 0,16 ms por quadro com a tempestade tocando.
- **Sem vozes:** as vozes sintéticas foram removidas de todas as cenas, porque voz feita por código soa robótica. Os ambientes agora contam a história com **objetos e bichos**, que a síntese imita bem.
- **Cada cena de RPG tem uma assinatura própria**, para não soarem iguais:

  | Cena | O que você ouve |
  |---|---|
  | Taverna | lareira abafada (som de dentro de casa), alaúde ao fundo, brindes de caneca, caneca batendo na mesa, madeira rangendo, passos no assoalho |
  | Acampamento | fogueira aberta com estalos, grilos, vento leve nas árvores |
  | Masmorra | gotas com eco, correntes, porta de ferro rangendo, passos ecoando no corredor |
  | Floresta | pássaros, folhas, pica-pau ao longe |
  | Pântano | sapos de vários tamanhos, bolhas na lama, insetos |
  | Batalha | tambores de guerra em padrão, espadas se chocando, escudos, vento |
  | Magia arcana | zumbido místico e sininhos cristalinos |
  | Necromancia | vento frio, sino fúnebre distante, zumbido grave |
  | Covil do dragão | respiração enorme e rugido (ruído distorcido, sem voz), gotas na caverna |
  | Caverna de gelo | vento assobiando e gotas de gelo agudas |
  | Templo | sinos e coro de órgão suave (acordes, não vozes) |
  | Inferno | lava borbulhando, jatos de vapor, metal batendo, zumbido grave e opressor |
  | Noite na estrada | grilos, coruja, um cavalo passando de vez em quando |

  Os instrumentos são sintetizados: **sino** = várias senoides em frequências que não são múltiplas (por isso soa metálico), **alaúde** = algoritmo Karplus-Strong (um ruído curto realimentado num atraso vira corda dedilhada), **tambor** = senoide que cai de tom rápido + ruído, **rangido** = pulsos irregulares filtrados, **sapo** = pulsos rápidos com ressonância.

- **Gatilho ⚡ Relâmpago** pisca branco duas vezes e volta exatamente para o que estava (a cena atual ou a cor fixa), sem passar por outra cor.
- Os eventos são agendados 3 s à frente no relógio do áudio, então o som continua perfeito com a janela minimizada.
- Para dormir: escolha um clima e use **Timer > Desligar em 30 min / 1 h**. A luz e o som apagam juntos.

**Gatilhos de RPG** (na aba RPG): Relâmpago, Dano, Crítico, Cura, Bola de fogo, Teleporte, Veneno e Morte. São flashes curtos que passam por cima da cena atual e depois devolvem a ambientação. Use na hora do acerto crítico ou da magia do mago.

**🎧 Music Sync** (cartão logo abaixo do Brilho): a fita pisca na batida ouvindo uma entrada de áudio que você escolhe (microfone, Mixagem estéreo ou VB-Cable), **sem compartilhar a tela**. Tem medidor de graves/médios/agudos, BPM, estilos Suave/Balada/Frenético (ou automático), sliders de sensibilidade, limiar, intervalo mínimo e comandos por segundo, e paleta pelo clima da música no Spotify. Explicação completa, passo a passo, em [MUSIC_SYNC.md](MUSIC_SYNC.md).

**Música:**
- **Áudio do PC** e **Batida** capturam o som que sai do computador (Spotify, YouTube, jogo) com `getDisplayMedia`. O navegador pede para compartilhar a tela: escolha **Tela inteira** e marque **Compartilhar áudio do sistema**. O vídeo é descartado na hora; só o som é analisado (FFT da Web Audio API). Essa é a sincronia de verdade com a batida, sem ruído da sala. Funciona no Chrome/Edge do Windows.
- **Microfone**: o mesmo, ouvindo pelo mic. Útil no celular.
- **🤘 Pesado**: feita para rock e batida pesada. Em música pesada a fita fica quase apagada entre as batidas, **estoura em luz cheia a cada bumbo** (cor saltando entre vermelho, laranja e magenta) e dá um **flash branco a cada caixa**. Em trecho calmo vira pulsos suaves sobre um fundo aceso, sem estroboscópio.
- **Spotify: batida**: o mesmo estouro a cada bumbo, mas a cor salta entre as **cores da capa** do álbum que está tocando.

Como a luz acerta a batida:
- **Detector de bumbo e caixa:** o som do PC passa por dois filtros: um grave (até ~130 Hz, o bumbo) e um médio-agudo (~1,8 kHz, o estalo da caixa, quase sem chimbal). A cada ~12 ms o app mede a energia de cada faixa; um **ataque** é quando ela sobe de repente bem acima da média dos últimos 0,4 s. Por isso a luz pisca na pancada, não no volume geral.
- **A batida dispara o comando na hora**, sem esperar o quadro da cena (que roda a cada 140 ms e engoliria bumbos rápidos). O brilho vai antes da cor, e comandos repetidos não são reenviados, para o flash não esperar na fila do Bluetooth. No teste com uma batida de rock a 150 bpm, todos os 15 bumbos viraram flash, de 17 a 89 ms depois do som.
- **"Quão pesada" é a música** sai da quantidade de ataques nos últimos 3 s (rock dá 4 ou mais por segundo, balada 1 ou 2). O volume não serve para isso, porque o ganho automático deixa qualquer música "alta".

Por que o Spotify não dá a batida direto: a API dele cortou os dados de ritmo das músicas (audio-analysis) em 2024. Hoje ela só informa o que está tocando, então o ritmo vem do áudio do PC e o Spotify entra com as cores. As cenas de batida pedem para compartilhar a tela uma vez: escolha **Tela inteira** e marque **Compartilhar áudio do sistema**.

### Conectar o Spotify (opcional, uma vez)

Requisitos do Spotify em 2026: apps em "Development Mode" exigem que o dono tenha **Spotify Premium**, e cada app aceita até 5 usuários.

1. Entre em https://developer.spotify.com/dashboard e clique em **Create app**.
2. Em **Redirect URIs**, cadastre exatamente o endereço mostrado em ⚙ no app, `http://127.0.0.1:8787/`. O Spotify não aceita `localhost`, por isso o atalho abre em 127.0.0.1.
3. Marque **Web API** e salve. Copie o **Client ID**.
4. No app, ⚙ > Spotify: cole o Client ID. Na aba 🎵 Música, toque em **Conectar Spotify** e autorize.

**Erro "INVALID_CLIENT" na página do Spotify?** Esse erro aparece no site do Spotify, então o app não consegue explicar na hora. As causas, da mais comum para a menos:
- O app foi aberto por outro endereço (ex.: `localhost:8080` ou um arquivo baixado). Abra **pelo atalho**, que usa `http://127.0.0.1:8787/`.
- O Redirect URI do painel não é **idêntico** ao mostrado em ⚙ (falta a barra final, `https` no lugar de `http`, outra porta) ou você esqueceu de clicar em **Save**.
- Foi colado o **Client secret** em vez do **Client ID**. O app só precisa do ID.
- O app do painel não tem **Web API** marcado.

O app agora confere o formato do Client ID e o endereço antes de mandar você para o Spotify, e avisa o que está errado.

O login usa **OAuth com PKCE**: não existe senha do app guardada no código. O app gera um segredo aleatório a cada login e manda só o hash dele, e os tokens ficam no `localStorage` do seu navegador.

**Timer:** "Ligar às", "Desligar às" (todo dia) e "Desligar em 15 min / 30 min / 1 h / 2 h".
- Ele roda no app, não na fita, porque o timer interno do controlador (opcode `0D`) não está documentado nem foi testado, e a regra é não mandar comando desconhecido. Então **o app precisa estar aberto**. No PC, pode ficar minimizado: o Chrome e o Edge não congelam páginas conectadas a um dispositivo Bluetooth. No celular, a tela apagada pode pausar o app.
- Se o PC estava dormindo no horário, o timer ainda dispara até 30 min depois. Abrir o app horas depois não liga nada de surpresa.
- Se a conexão caiu, ele tenta reconectar sozinho antes de mandar o comando.

## Créditos de áudio

Por enquanto **todos os sons são sintetizados em código**, sem arquivos. Quando entrarem as gravações CC0 (multidão e risadas da taverna), cada arquivo terá aqui o link, o autor e a licença.

## Abrir no PC pelo atalho (sem comando)

Uma vez só:
1. Descompacte o zip numa pasta fixa, por exemplo `C:\Users\SEU-USUARIO\FitaLED`.
2. Em `windows\`, clique com o botão direito em `criar-atalho.ps1` e escolha **Executar com o PowerShell**. Isso cria o atalho **Fita LED** na Área de Trabalho e no Menu Iniciar.

Depois, é só dar duplo clique em **Fita LED**. Por trás:
- `Abrir Fita LED.vbs` inicia, se ainda não estiver rodando, um servidor local escondido (`pythonw -m http.server 8787`, sem janela preta). É preciso servidor porque o Web Bluetooth só funciona em `localhost` ou `https`, não em `file://`.
- Depois abre o Edge em **modo app** (`--app`): janela própria, sem abas, parecendo um programa.
- `Parar servidor.vbs` encerra o servidor, se você quiser. Ele quase não gasta memória.

Precisa do Python instalado (com o `pythonw`). Não instala nada.

## Rodar no PC manualmente (alternativa)

Web Bluetooth só funciona em **https://** ou **localhost**. Abrir o `index.html` com duplo clique (`file://`) não funciona, e os módulos JS também não carregam assim.

Na pasta do app, rode um servidor local. As duas opções abaixo não instalam nada globalmente:

```
python -m http.server 8080
```

ou, se tiver Node: `npx serve .`

Abra **http://localhost:8080** no Chrome ou no Edge, toque em **Conectar** e escolha `GATT--DEMO`.

> Feche o app MR Star no celular antes: a fita aceita só **uma** conexão por vez.

## Abrir no celular (Android)

O celular precisa de **https**, e `localhost` do PC não vale para ele. O jeito mais simples e gratuito é o **GitHub Pages**:

1. Crie um repositório no GitHub (pode ser privado só com GitHub Pro; público funciona em qualquer conta) e suba o conteúdo desta pasta `app/`.
2. No repositório, vá em **Settings → Pages → Source: Deploy from a branch**, escolha `main` e a pasta `/ (root)`.
3. Em 1 ou 2 minutos o app fica em `https://SEU-USUARIO.github.io/NOME-DO-REPO/`.
4. Abra esse endereço no **Chrome** do Android.

Alternativas com HTTPS: Netlify Drop (arrastar a pasta no site) ou Cloudflare Pages.

## Instalar como app (PWA)

- **Android:** no Chrome, menu ⋮ → **Adicionar à tela inicial** (ou **Instalar app**). Ele abre em tela cheia, como um app.
- **Windows:** no Chrome ou Edge, o ícone de instalar aparece na barra de endereço.

O service worker usa a estratégia "rede primeiro": com internet você sempre pega a versão nova, e sem internet abre a última. Se alterar a lista de arquivos, aumente o número em `CACHE` no `sw.js`.

## Modo Simples e modo Completo

- **Simples** é o padrão de um celular novo: ligar, brilho, Aconchego, Leitura, Relaxar, Dormir e **Cores e temas**. Twitch, Spotify e o resto não aparecem.
- **Completo** é tudo que o app sempre teve. Quem já usava o app continua nele.
- Do Simples para o Completo: **Ajustes**, segure 3 segundos no texto da versão. De volta: **⚙ > Usar o modo Simples**. A escolha fica salva em cada celular.
- **Calibrar brancos:** no Completo, cartão **Brancos > Calibrar**. Olhe para a fita, não para a tela.

## Dois celulares na mesma fita

A fita aceita uma conexão por vez. Uns 3 segundos depois de sair da tela, o app solta a fita, e volta a ela quando você abre de novo. Ele **não** solta se houver cena, efeito, música, bot da Twitch ou timer em andamento, porque a luz depende do app. Conectar nunca acende a luz: "Ligar" volta à última luz usada naquele celular.

## Dormir com a tela apagada

- **No APK:** um serviço do Android (com notificação) escurece e desliga a luz mesmo com o celular bloqueado. Nos Xiaomi, deixe **Configurações > Apps > Fita LED > Economia de bateria** em **Sem restrições**.
- **No navegador:** o Android congela páginas em segundo plano, então a tela fica acesa e quase preta. Não bloqueie o celular.
- O timer interno do controlador não é usado: ele é um agendamento por horário e dia da semana, documentado como [não verificado](https://github.com/nukemberg/cheap-leds/blob/main/PROTOCOL.md).

## APK: assinatura e atualização

O Android só atualiza um app por cima do outro se os dois tiverem a **mesma assinatura** e o número da versão crescer.

**Uma vez só (quem cuida do repositório):** em **Settings > Secrets and variables > Actions**, crie `FITA_KEYSTORE_BASE64` e `FITA_KEYSTORE_PASSWORD`. Guarde uma cópia da chave fora do GitHub: sem ela, nunca mais dá para atualizar sem desinstalar. **Não coloque a chave no repositório, que é público.**

**Para atualizar o celular:**
1. Abra [fita-led.apk](https://github.com/masunsolar/led_MRstar/releases/download/apk/fita-led.apk) no celular e baixe.
2. Toque no arquivo e em **Atualizar**. Favoritos e ajustes continuam.
3. Confira a versão em **Ajustes**.

**Só na primeira vez com a chave nova (versão 2.0.0):** desinstale o app antigo antes, porque ele foi assinado com outra chave. Isso apaga os favoritos daquele celular.

Para lançar uma versão, mude `VERSION` em `js/version.js`.

## Corrigir a ordem dos canais

1. Toque em ⚙ (Configurações).
2. Toque em **Vermelho**, **Verde** e **Azul** e veja se a fita mostra a mesma cor do botão.
3. Se não mostrar, troque a **Ordem dos canais** e repita até as três baterem. A sua fita é **GRB**, que já é o padrão do app.

Isso não grava nada na fita. Só muda a conta que o app faz antes de enviar.

## Se o Web Bluetooth não funcionar

- Use **Chrome ou Edge atualizados**. Firefox e o navegador da Xiaomi (Mi Browser) não suportam Web Bluetooth.
- **Android (Xiaomi):** deixe Bluetooth **e** Localização ligados. Em Configurações → Apps → Chrome → Permissões, permita **Dispositivos próximos** e **Localização**.
- **Windows:** o Bluetooth precisa estar ligado. Não é preciso parear a fita nas configurações do Windows; o app conecta direto.
- Se a fita não aparecer no seletor, feche o MR Star (force a parada) e aproxime o aparelho.
- Diagnóstico: abra `chrome://bluetooth-internals` para ver se o Chrome enxerga a fita.

## Próximos passos opcionais

- **Acender ao pôr do sol:** um navegador fechado não roda nada sozinho, e o timer interno da fita (opcode `0D`) não foi testado. O caminho mais confiável é um script Python com `bleak` agendado no Agendador de Tarefas do Windows, calculando o pôr do sol com a biblioteca `astral`. Outra opção é integrar ao Home Assistant ([mr-star-hass](https://github.com/bvinifernandes/mr-star-hass)).
- **Sincronizar com música:** usar a Web Audio API (`getUserMedia` + `AnalyserNode`) para pegar o volume e as frequências do microfone e mapear em matiz e brilho, enviando pela fila que já existe.
- **Controle por voz:** a Web Speech API (`SpeechRecognition`) no Chrome reconhece frases como "luz vermelha" ou "desligar".
- **App assistente Android:** o `protocol.js` é a especificação. Em Kotlin, basta portar as funções que montam bytes e escrever na característica `FFF3` com `BluetoothGatt`.

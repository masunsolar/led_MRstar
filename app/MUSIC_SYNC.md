# 🎧 Music Sync: como funciona e como manter

A fita pisca na batida da música, em tempo real, ouvindo uma **entrada de áudio** (microfone, Mixagem estéreo ou VB-Cable). Não compartilha tela. O código fica quase todo em `js/musicsync.js`; a ligação com a tela está no bloco "Music Sync" do `js/app.js`.

## 1. Como usar

1. Toque em **🎧 Music Sync > Abrir**.
2. Escolha a **entrada de áudio**:
   - **🎤 Microfone**: ouve a sala. Funciona no PC e no celular, mas pega conversa e ruído.
   - **🔁 Mixagem estéreo (som do PC)**: o melhor no PC. Ative em *Configurações de som > Mais configurações de som > Gravação*: clique com o botão direito no vazio, marque "Mostrar dispositivos desabilitados" e ative "Mixagem estéreo". Nem toda placa de som tem.
   - **🔁 VB-Cable**: cabo de áudio virtual (gratuito, vb-audio.com) para quando não há Mixagem estéreo. Mande a saída do Spotify para o "CABLE Input" e use "CABLE Output" aqui. Para continuar ouvindo, em *Gravação > CABLE Output > Propriedades > Escutar*, marque "Escutar este dispositivo" na sua caixa.
   - Os nomes só aparecem depois da 1ª permissão. Toque em ▶ uma vez e depois no ↻.
3. Toque em **▶ Iniciar Music Sync**. Para sair, toque em **⏹ Voltar ao controle manual** (ou Esc). A cor e o brilho manuais voltam.
4. O slider **Brilho** de cima continua valendo: ele é o teto do pulso.

Tocar em qualquer cena, efeito, na roda de cores ou desligar a fita também encerra o Music Sync. As cenas e os sons ambientes não mudaram.

## 2. O caminho do som até a luz

```
entrada de áudio ──► BeatAnalyzer ──► MusicLight ──► LightSender ──► fita
(getUserMedia)       (FFT, batida,    (pulso, cor,   (limite do
                      BPM)             estilo)        Bluetooth)
```

Cada peça só entrega números para a próxima. Dá para mexer no visual sem tocar na detecção, e vice-versa.

### 2.1 Captura (`BeatAnalyzer.start`)

- `getUserMedia({ audio: { deviceId, echoCancellation: false, noiseSuppression: false, autoGainControl: false } })`.
  Esses três filtros foram feitos para chamadas de voz: o cancelamento de eco apaga justamente o som que sai das caixas (a música), a supressão de ruído trata a batida constante como ruído, e o ganho automático sobe e desce o volume, o que esconde a batida.
- `deviceId: { exact }`: usa exatamente a entrada escolhida. Se ela sumiu, aparece um aviso para escolher outra.
- O áudio vai para um `AnalyserNode` e **não** é ligado na saída (`destination`), senão daria eco.

### 2.2 Análise (`BeatAnalyzer.step`, ~60 vezes por segundo)

1. **FFT**: o `AnalyserNode` divide o som em faixas de frequência. Com FFT 2048 a 48 kHz, cada faixa tem ~23 Hz (bom para separar graves); com 1024, ~47 Hz e uma janela de tempo menor (reage ~10 ms antes). `smoothingTimeConstant = 0` porque a média que o navegador faz entre quadros borra o ataque do bumbo.
2. **Energia por faixa**: `getFloatFrequencyData` dá decibéis; `10^(dB/10)` volta para potência, que pode ser somada. Graves = 20 a 150 Hz, médios = 150 a 2000 Hz, agudos = 2 a 10 kHz.
3. **Média móvel de 1 s**: guardamos a energia dos graves de cada quadro do último segundo (`hist`) e tiramos a média.
4. **Batida** = as três condições juntas:
   - grave agora > **limiar** × média (slider, padrão 1,3x);
   - passou o **intervalo mínimo** desde a última batida (slider, padrão 200 ms; evita contar o mesmo bumbo duas vezes);
   - grave acima do **portão de sensibilidade**: perto do pico recente. Sensibilidade 0 aceita só até 6 dB abaixo do pico; 100 aceita até 36 dB abaixo (pega batidas fracas, e também mais ruído).
5. **Força da batida (0 a 1)**: mistura quanto passou do limiar com quão perto está do pico. É ela que decide o tamanho do pulso e se a cor troca.
6. **BPM**: mediana dos intervalos entre as últimas batidas (8 s). A mediana ignora uma batida perdida; a média seria puxada por ela. Depois o valor é "dobrado" para 70 a 180 (se o detector só pega o bumbo a cada 2 tempos, 60 vira 120).
7. **Loop**: `requestAnimationFrame` com a janela visível. Com a janela minimizada, o navegador para o `requestAnimationFrame`; aí um relógio em Worker (`clock.js`, 20 ms) assume, e a luz continua.

### 2.3 Luz (`MusicLight.update`)

- **Pulso**: na batida o brilho sobe na hora até `fundo + (pico - fundo) × (minPulse + (1 - minPulse) × força)`. Depois cai em curva exponencial (`decayMs`) de volta ao fundo: rápido no começo, suave no fim.
- **Cor**: batida com força ≥ `colorChangeAt` troca para outra cor da paleta; batida fraca só empurra o matiz `hueKick × força` graus. A transição dura `glideMs` (0 = troca seca).
- **Estilo automático**: frenético se BPM ≥ 125, graves ≥ 30% do som e ≥ 1,6 batidas/s; balada se BPM ≤ 95 ou ≤ 0,9 batidas/s; senão suave. A música precisa "pedir" outro estilo por 4 s seguidos para trocar, senão ele pularia a cada virada de bateria.

**Para editar os estilos**, mexa só no objeto `STYLES` no topo do `musicsync.js`:

| campo | o que faz |
|---|---|
| `floor` | brilho de fundo entre batidas (0 a 1) |
| `peak` | brilho de uma batida forte |
| `minPulse` | quanto uma batida fraca já acende |
| `decayMs` | velocidade da queda do pulso |
| `levelFollow` | quanto o volume geral levanta o fundo |
| `colorChangeAt` | força mínima para trocar de cor |
| `hueKick` | variação de cor em batidas fracas |
| `glideMs` | duração da transição de cor |
| `whiteFlashAt` | força para flash branco (`null` = nunca; custa 2 comandos extras) |

Os critérios do automático estão em `AUTO`. A tela mostra o BPM e a "% de grave" ao vivo, para você calibrar com as suas músicas.

### 2.4 Paleta (Spotify, opcional)

Se o Spotify estiver conectado (mesmo login PKCE de antes, escopo `user-read-currently-playing`), `choosePalette` escolhe a paleta nesta ordem:

1. **Clima pelo título** (`MOODS`): "Fear of the Dark", "night", "rain"… dá azulado; "fire", "blood", "hell"… dá vermelho; "love" dá rosa; "sun", "dance" dá quente.
2. **Clima pelo artista**: bandas agressivas (Slayer, Metallica, Pantera…) dão vermelho.
3. **Cores da capa do álbum**.
4. **Paleta padrão** (`DEFAULT_PALETTE`), também quando o Spotify não está conectado.

A API do Spotify não informa mais o "clima" nem o ritmo (audio-features e audio-analysis foram cortados em 2024). Por isso o clima sai de palavras no título e no artista, e a batida sempre vem do áudio. Para adicionar regras, acrescente linhas em `MOODS`.

### 2.5 Bluetooth (`LightSender.offer`), a parte mais importante

A fita aceita uns 10 a 16 comandos por segundo. Se o app mandar mais, os comandos se acumulam e a luz fica segundos atrasada. As regras:

1. **Sem fila**: o Music Sync não guarda comandos. Quando abre uma vaga, ele olha a luz **de agora** e manda essa. Comando velho não existe, então não acumula atraso.
2. **Um de cada vez**: `conn.writeDirect` só escreve se a escrita anterior terminou (senão devolve `false` e tentamos no quadro seguinte, já com a luz atualizada).
3. **Taxa máxima**: no máximo *N* por segundo (slider, padrão 12, ou seja, 1 a cada 83 ms).
4. **Batida primeiro**: o brilho do pulso sai antes de uma troca de cor. Se a batida não saiu em 150 ms (`LINK.maxBeatLagMs`), ela é **descartada** e contada em "batidas descartadas": mandar o pulso atrasado só deixaria a luz fora do ritmo.
5. **Só o que mudou**: brilho só se mudou ≥ 3%, cor só se mudou ≥ 6°. Cor e brilho são comandos separados (`04` e `05`), então cada um gasta uma vaga.

A tela mostra os comandos/s reais, o tempo de cada escrita e as batidas descartadas. Se aparecerem muitas descartadas, abaixe a sensibilidade ou suba o intervalo mínimo.

## 3. Atraso realista e o que não vai funcionar

| etapa | tempo |
|---|---|
| captura (driver + navegador; VB-Cable soma um pouco) | 10 a 40 ms |
| janela da FFT + quadro da análise | 20 a 45 ms |
| espera pela vaga no Bluetooth (a 12/s) | 0 a 83 ms |
| Bluetooth + controlador da fita | 15 a 50 ms |
| **total** | **~60 a 200 ms, normalmente ~100 a 130 ms** |

Até ~100 ms o olho quase não percebe; perto de 200 ms começa a parecer "atrasado". Sem compartilhar tela não há como adiantar a luz, porque a batida só é conhecida quando o som já saiu.

O que **não** funciona bem por causa do limite:

- **Estrobo rápido**: cada piscada precisa de 2 comandos (acende e apaga). A 12/s, dá no máximo ~6 piscadas por segundo, e aí não sobra vaga para cor.
- **Chimbal e notas de 1/16**: a 130 BPM, são ~9 por segundo. Por isso só o grave (bumbo) gera batida.
- **Troca de cor E pulso juntos**: são 2 comandos; a cor chega ~80 ms depois do brilho. Em frenético dá para notar.
- **Flash branco** (`whiteFlashAt`): custa 2 comandos extras por batida. Deixei desligado.
- **Decaimento perfeitamente liso**: a queda chega em "degraus" de ~80 ms. Nos estilos lentos não se nota; no frenético o pulso é curto de propósito.
- **Efeitos por trecho da fita** (onda andando, cores diferentes ao mesmo tempo): o controlador só aceita cor e brilho da fita inteira.

## 4. E o modo música do app MR Star?

Nas fontes de engenharia reversa do protocolo, o controlador tem comandos próprios de microfone (`09`, `0F`, `11`, `12`). Pelo que indicam, nesse modo **o próprio controlador** ouve e faz os efeitos, sem receber comando a cada batida. É assim que ele evita o limite do Bluetooth: o celular só liga o modo, e a análise e os efeitos rodam dentro da fita. O preço é que ele usa o microfone dele (ou do celular), com efeitos fixos de fábrica e sem cor por clima.

Não capturamos o tráfego do modo música do app MR Star, então não sei se o modo "microfone do celular" dele manda comandos por batida. O app não usa esses opcodes: eles seguem na lista de "não enviar", porque não foram testados.

## 5. Para testar e ajustar

- Abra o F12: `fita.ms.analyzer` mostra o estado da análise e `fita.ms.sender` os contadores do envio.
- Luz nervosa demais: suba o **limiar** (1,5x) ou o **intervalo mínimo** (250 ms).
- Perdendo batidas: suba a **sensibilidade** ou desça o limiar (1,2x).
- BPM pela metade ou em dobro: normal em algumas músicas (o detector pega só os bumbos fortes). Não afeta o pulso, só a escolha do estilo automático.

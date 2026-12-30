# Bot da Twitch para a Fita LED

O chat muda a cor da fita durante a live. Roda **no PC da live**.

```
Twitch  <-- EventSub / Helix -->  bot (Node)  <-- WebSocket 127.0.0.1 -->  app Fita LED  -- Bluetooth -->  fita
```

Só o app fala com a fita. Sem o bot, o app funciona como sempre.

## 1. Requisitos
- Windows com Edge ou Chrome, Bluetooth e [Node.js](https://nodejs.org) 22 ou mais novo.
- Python (o atalho do app já usa).
- Conta da Twitch com verificação em duas etapas. Recompensas de pontos exigem **Afiliado ou Parceiro**.

## 2. Registrar o aplicativo na Twitch
1. Abra https://dev.twitch.tv/console/apps e clique em **Register Your Application**.
2. Nome: qualquer um, único. OAuth Redirect URL: `http://localhost` (não é usada). Categoria: Chat Bot.
3. **Client Type: Public** (obrigatório; não há Client Secret).
4. Copie o **Client ID**.

## 3. Instalar e configurar (PowerShell, dentro da pasta do projeto)
```powershell
cd bot
```
```powershell
npm install
```
```powershell
Copy-Item .env.example .env
```
```powershell
node -e "console.log(crypto.randomUUID())"
```
Abra o `.env` e preencha `TWITCH_CLIENT_ID` e `BRIDGE_TOKEN` (o texto que o último comando mostrou).

## 4. Login (OAuth)
```powershell
npm run login
```
Abra o endereço mostrado, **entre com a conta do canal** e confirme o código. O bot fala no chat com essa mesma conta.
O token fica em `bot/.tokens.json`. Não mostre esse arquivo nem o `.env` na live.

| Permissão | Para quê |
|---|---|
| `user:read:chat` | ler o chat |
| `user:write:chat` | responder no chat |
| `moderator:read:followers` | saber quem segue |
| `channel:manage:redemptions` | receber, concluir e reembolsar resgates |

## 5. Usar
1. Abra o app pelo atalho do Windows (`http://127.0.0.1:8787/`) e toque em **Conectar** para escolher a fita.
2. Inicie o bot:
   ```powershell
   npm start
   ```
3. No app, abra **⚙ Configurações**, vá até **Contas e integrações**, cole o `BRIDGE_TOKEN` e salve. Fica guardado; nas próximas vezes conecta sozinho.
4. Teste: escreva `!led azul` no seu chat.

Use **uma** janela do app: se outra conectar ao bot, ela assume.

### Parar
- **Só o chat:** botão **⏸ Pausar chat** no app, ou `!led pausar` / `!led retomar` (streamer e moderadores). Pausar descarta a fila e cancela a votação.
- **O bot:** `Ctrl+C` no terminal. O app e os controles manuais continuam funcionando.

## 6. Comandos do chat
| Comando | Quem | O que faz |
|---|---|---|
| `!led vermelho` `azul` `verde` `roxo` `rosa` `branco` `amarelo` `ciano` | seguidores | muda a cor |
| `!led laranja` `dourado` `lima` `turquesa` `celeste` `violeta` `magenta` `lilas` `salmao` | seguidores | mais cores |
| `!led red`, `!led blue`, `!led random`, `!led rainbow`, `!brightness 50`, `!vote purple` | como em português | nomes em inglês (`aliases` em `config.json`) |
| `!led #8A2BE2` ou `!led 8A2BE2` | seguidores | cor por código hexadecimal |
| `!led 138,43,226` (ou `rgb(138, 43, 226)`) | seguidores | cor por código RGB, 0 a 255 |
| `!led aleatorio` | seguidores | cor sorteada |
| `!led arcoiris` | seguidores | cena Arco-íris |
| `!led on` · `!led off` | seguidores | liga e desliga |
| `!brilho 10` a `!brilho 100` | seguidores | brilho |
| `!modos` · `!modos fogo` | qualquer um | lista categorias e modos |
| `!modo acampamento` · `!modo fogo lareira` | seguidores | liga um modo do app (sem os que capturam tela, áudio, microfone ou Spotify) |
| `!comandos` | qualquer um | ajuda |
| `!votacao iniciar` (ou `!votacao iniciar azul rosa`) | streamer/mods | abre votação |
| `!votar roxo` | seguidores | vota (pode trocar o voto) |
| `!votacao encerrar` · `cancelar` | streamer/mods | encerra ou cancela |
| `!votacao status` | qualquer um | parcial |

## 7. Recompensas de pontos do canal
**Recomendado:** deixe o bot criar as quatro (LED: Vermelho, Cor aleatória, Modo arco-íris, Escolher cor). Só assim ele consegue **concluir e devolver pontos** sozinho: a Twitch não deixa um app alterar resgates de recompensas criadas no painel.
```powershell
npm run recompensas:criar
```
Os ids vão para `config.json`. Preço e texto você ajusta no painel (Pontos do canal). Deixe **desmarcado** "Pular fila de pedidos de recompensa", senão não há o que reembolsar.

**Criadas por você no painel:** marque "Exigir que o espectador insira texto" só na de escolher cor, veja os ids e coloque em `config.json`:
```powershell
npm run recompensas
```
```json
"rewards": {
  "id-da-recompensa-1": { "action": "color", "value": "vermelho" },
  "id-da-recompensa-2": { "action": "random" },
  "id-da-recompensa-3": { "action": "rainbow" },
  "id-da-recompensa-4": { "action": "input-color" }
}
```
Nesse caso, devolva os pontos à mão na fila de resgates quando o bot avisar.

Reinicie o bot depois de mudar. Resgates feitos com o bot desligado **não** são processados: ficam na fila da Twitch. Recompensas não mapeadas são ignoradas.

## 8. Ajustes (`config.json`, reinicie o bot)
| Chave | Padrão | Significado |
|---|---|---|
| `userCooldownSeconds` | 30 | espera de cada pessoa |
| `globalCooldownSeconds` | 3 | intervalo mínimo entre mudanças (não baixe muito: luz piscando incomoda e pode causar crises em pessoas fotossensíveis) |
| `maxPerMinute` / `maxQueue` | 15 / 5 | teto de pedidos e tamanho da fila |
| `brightness` | 10 a 100 | limites do `!brilho` |
| `colors` | 8 cores | nome (minúsculo, sem acento) e `#RRGGBB` |
| `requireFollow` / `followCacheSeconds` | true / 300 | regra de seguidor e cache (o streamer sempre pode) |
| `vote` | 60 s | `seconds`, `allowChange`, `tie` (`random` sorteia, `first` = primeira da lista), `options` |
| `features` | tudo ligado | `color`, `brightness`, `power`, `rainbow`, `votes`, `rewards` |
| `port` | 8790 | porta local (mude também no app) |
| `allowedOrigins` | app local e GitHub Pages | de onde o app pode conectar |

Resgates e a cor vencedora passam à frente das vagas do chat e não usam o cooldown individual, mas respeitam o intervalo global.

## 9. Problemas comuns
| Sintoma | O que fazer |
|---|---|
| `Sem login` / `Faltam permissões` | `npm run login` |
| `BRIDGE_TOKEN precisa ter 16...` | preencha o `.env` |
| `EADDRINUSE` | já há um bot aberto, ou mude `port` |
| App mostra "token recusado" | o token do app é diferente do `.env` |
| Bot "desconectado" no app | o bot está rodando? O endereço do app está em `allowedOrigins`? No site `https`, permita o acesso à rede local se o navegador perguntar, ou use o atalho do PC |
| Chat não responde | confira "Twitch: ativa" e se entrou com a conta do canal |
| "só para seguidores" para quem segue | espere 1 minuto (cache) |
| Resgate não concluído/reembolsado | a recompensa foi criada no painel (veja a seção 7) |
| Cor diferente | a fita recebe só matiz e saturação: tons escuros saem como a cor cheia; use `!brilho` |

## 10. Testes
```powershell
npm test
```
Usam simuladores: não precisam de fita nem de live.

## Limitações
- O app precisa estar aberto; o APK do celular não se liga ao bot.
- A fita não responde nada: "feito" significa que o comando foi escrito no Bluetooth.
- A cor muda a fita inteira (não há zonas). O arco-íris é a cena do app.
- Fila, cooldowns, votação e pausa ficam na memória: reiniciar o bot zera.

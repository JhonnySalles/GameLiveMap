# <img src="public/assets/app-icon.png" alt="Logo GameLiveMap" width="38" align="absmiddle" /> GameLiveMap

## Resumo do Projeto e Como Funciona

O **GameLiveMap** é uma aplicação multiplataforma **100% TypeScript** (Desktop Windows `.exe`, Web e Android `.apk`) criada para sincronizar **mapas interativos completos da comunidade** (**MapGenie** e **JeanRopke**) com a gameplay ao vivo em emuladores (**PCSX2** e **RetroArch**).

Durante a execução do jogo, um *worker* dedicado conecta-se ao emulador pela rede local e realiza a **leitura contínua dos ponteiros de memória do personagem** (coordenadas 3D `X`, `Y`, `Z`, matriz de rotação/orientação da câmera ou entidade e estado de condução de veículos/RC). Esses dados brutos da RAM são convertidos instantaneamente por projeção espacial (**Linear** ou **WebMercator**) para posicionar e rotacionar o ícone do jogador exatamente no quarteirão, rua ou estrutura correspondente do mapa web, contando ainda com **auto-scroll suave automático** quando o ícone se aproxima das bordas da tela.

Além do rastreamento espacial, o programa monitora continuamente os **objetos, eventos e colecionáveis próximos ao jogador** (como ferraduras, ostras, pacotes ocultos, armas, veículos, *safe houses* e missões ainda não concluídas). Um círculo visual configurável envolve o ícone no mapa e, sempre que marcadores ativos entram nesse raio, o aplicativo emite **alertas visuais dinâmicos** na cor real da marcação — rotacionando automaticamente entre múltiplos itens próximos em efeito *fade* e ocultando os avisos assim que o jogador se afasta, sem poluir a tela.

> **100% Seguro para RetroAchievements:** toda a comunicação ocorre de maneira estritamente **passiva** via sockets locais (`PINE TCP` no PCSX2 ou `Network Commands UDP` no RetroArch). O GameLiveMap apenas lê endereços de memória e nunca escreve na RAM, não injeta DLLs no processo do emulador e não modifica ISOs ou arquivos do jogo.

---

## Demonstração em Execução e Guia Visual

As capturas abaixo demonstram o **GameLiveMap** rodando lado a lado com o **PCSX2** (*Grand Theft Auto: San Andreas* — `SLUS-20946`), ilustrando na prática suas funcionalidades e modo de uso:

### 1. Alinhamento Preciso entre o Mapa do Jogo, Ponteiro de Memória e Painel de Calibração
![Comparativo entre o mapa interno do jogo e a calibração no GameLiveMap](imagens/Mapa%2001.png)
- **O que está acontecendo:** à esquerda, o mapa interno do próprio jogo pausado em *Redsands West* (Las Venturas); à direita, o **GameLiveMap** conectado automaticamente ao título `SLUS-20946` (`X: 1405.9 | Y: 1897.1`), plotando o jogador sobre o mapa interativo do **MapGenie** (`API MAPBOX` detectada).
- **Funcionalidades e utilização:**
  - **Reposicionamento & Ícone:** permite escolher entre 5 estilos de marcador PNG (`Seta GPS`, `Pino Clássico`, `Mira Dourada`, `Radar Neon` e `Estrela`), ativar a opção **`Manter ícone visível na tela`** (que executa scroll suave do mapa apenas quando o jogador chega perto das bordas), configurar as dimensões oficiais do mundo (`-3000` a `3000`, `6000 × 6000` em WebMercator) e ajustar `ΔX` / `ΔY` simplesmente **arrastando o pino com o mouse** sobre o mapa.
  - **Histórico Completo:** todas as preferências de mapa, personagem/ponteiro, ícone, auto-scroll, calibração e alertas podem ser gravadas no histórico para restauração em um clique, sem sobrescrever o emulador em uso.

### 2. Rastreamento em Tempo Real da Posição, Rotação e Alerta de Proximidade
![Gameplay ao vivo sincronizada com rotação da seta e alerta de proximidade](imagens/Mapa%2002.png)
- **O que está acontecendo:** com o jogo em movimento (`X: 1389.2 | Y: 1920.2`), o personagem caminha pela avenida olhando para o **Norte** (indicado pelo `N` no radar inferior esquerdo do jogo), e a `Seta GPS` no GameLiveMap rotaciona em tempo real apontando para cima na mesma direção.
- **Funcionalidades e utilização:**
  - **Leitura por Ponteiro e Matriz de Direção:** o resolver especializado lê a matriz de transformação na RAM a cada ciclo de *polling* (padrão `80ms`), acompanhando instantaneamente curvas, caminhada ou entrada em veículos.
  - **Alerta de Item Próximo:** com o raio ativo (`60px`), o círculo ao redor do ícone assume o destaque do item detectado e exibe o banner inferior **`Item próximo: Redsands West Safe House (12px)`** (e o indicador `+1 no raio` também na barra superior), avisando exatamente a distância em pixels no mapa até o ponto de interesse.

### 3. Navegação Limpa com Painel Recolhido e Ocultação Automática de Alertas
![Modo de navegação limpa sem itens no raio de proximidade](imagens/Mapa%2003.png)
- **O que está acontecendo:** o painel lateral foi recolhido pelo botão no canto superior direito para maximizar a área útil do mapa enquanto o jogador se desloca para o **Leste** (`X: 1423.8 | Y: 1971.2`), afastando-se das marcações anteriores.
- **Funcionalidades e utilização:**
  - **Zero Poluição Visual:** assim que nenhum objeto ou colecionável ativo permanece dentro do raio configurado, o círculo de verificação retorna ao tom azul-ciano neutro e **tanto o banner inferior quanto a pílula da barra superior desaparecem automaticamente**.
  - **Controles Rápidos na Barra Superior:** mesmo com a gaveta fechada, você acompanha o status da conexão e coordenadas em tempo real, pode clicar em **`Localizar Jogador`** para centralizar a câmera imediatamente, voltar ao **`Início`** ou minimizar o aplicativo para a **Bandeja do Sistema (System Tray)** do Windows.

### 4. Detecção Simultânea de Múltiplos Colecionáveis e Carrossel Inteligente
![Detecção de múltiplos colecionáveis e objetos próximos com carrossel ativo](imagens/Mapa%2004.png)
- **O que está acontecendo:** ao explorar uma região densa próxima ao aeroporto de Las Venturas (`X: 1436.8 | Y: 1878.7`) com visão ampliada do bairro, **5 marcações ativas** entram simultaneamente dentro do raio do jogador (*Safe House*, colecionável *Horseshoe / Ferradura*, armas e itens especiais), exibindo **`Item próximo: Redsands West Safe House (27px) | +4 no raio`**.
- **Funcionalidades e utilização:**
  - **Carrossel Circular em Fade (10s):** quando há múltiplos colecionáveis ou eventos próximos ao mesmo tempo, o GameLiveMap mantém uma fila circular estável e alterna suavemente em efeito *fade* a cada 10 segundos entre cada item dentro do raio, atualizando a cor do destaque e a distância em tempo real.
  - **Filtro de Marcações Ativas:** com a opção *Validar apenas marcações ativas* habilitada, colecionáveis que você já marcou como coletados/encontrados no MapGenie ou JeanRopke são ignorados automaticamente pelos alertas.

---

## Principais Funcionalidades

- **Navegador de Mapas Embutido (`WebContentsView`):** carrega mapas **MapGenie** (`Leaflet` / `Mapbox GL`) e **JeanRopke** (`Leaflet` / `MapLibre GL`) com captura automática da engine, extração de `mapBounds` e **auto-scroll suave nas bordas** (`Manter ícone visível na tela`).
- **Vínculo com Emuladores & Identificação por Hash:**
  - **PCSX2 (PINE TCP, porta `28011`):** identifica automaticamente Título, Game ID, Versão e UUID/CRC32.
  - **RetroArch (UDP, porta `55355`):** leitura de memória e verificação automática de `network_cmd_enable = "true"` no `retroarch.cfg`.
  - **Scanner de Janelas Abertas:** lista emuladores em execução no Windows para vínculo em um clique.
- **Presets JSON Compartilháveis & Histórico Completo:**
  - Presets embutidos validados para **Grand Theft Auto PS1 (`SLUS-00106` • CRC `e415f405`)**, **Grand Theft Auto 2 PS1 (`SLUS-00789` • CRC `f816b39f`)**, **Grand Theft Auto III (`SLUS-20062` • UUID `5e115fb6`)**, **Grand Theft Auto: Vice City (`SLUS-20552` v3.00 • UUID `248e6126`)**, **Grand Theft Auto: Liberty City Stories (`SLES-54135` v1.01 PAL)**, **Grand Theft Auto: Vice City Stories (`SLUS-21590` v1.00 NTSC-U)** e **Grand Theft Auto: San Andreas (`SLUS-20946` v1.03 • UUID `399a49ca`)**.
  - Arraste e solte qualquer arquivo `.json` na janela do aplicativo para auto-vinculação por hash/ID, e salve perfis completos no **Histórico** (mapa, ponteiros/scanner, ícone, auto-scroll, calibração e alertas) independentemente do emulador conectado.
  - **Resolvers Modulares por Jogo:** arquitetura extensível (`generic`, `gta1-ps1`, `gta2-ps1`, `gta3-renderware`, `gtavc-renderware`, `gtalcs-renderware`, `gtavcs-renderware`, `gtasa-renderware`) com suporte a ponteiros multi-nível, redirecionamento automático dentro de veículos/RC, máquina de estados Rockstar Leeds, fallback `CSimpleTransform` e ângulo de direção.
- **Scanner de Memória Progressivo Integrado:** busca em RAM por valores exatos, desconhecidos, alterados, inalterados, maiores ou menores, com pausa e retomada sem travar a interface (executado em `worker_threads`).
- **Calibração Linear e WebMercator:** auto-ajuste pelas dimensões do mundo (`minX..maxX`, `minY..maxY`), calibração por 2 pontos, multiplicadores de escala (`÷2` / `×2`) e ajuste fino interativo por arraste direto do ícone no mapa (`ΔX` / `ΔY`).
- **Alertas de Proximidade com Raio Visual:**
  - Círculo semitransparente embutido diretamente no ícone do jogador (acompanhando zoom, pan e arraste mesmo com a leitura pausada) exibido somente quando o monitoramento está ativo.
  - Barra de alerta contínua (sem piscar), colorida pela cor real da marcação próxima (com fallback amarelo), ocultada quando não há itens no raio e com **rotação circular em efeito fade de 10 segundos** quando há múltiplos itens ativos próximos.
- **Bandeja do Sistema (System Tray) & Companheiro Mobile:** ícone nativo na bandeja do Windows para execução discreta em segundo plano enquanto o servidor WebSocket (`porta 8765`) transmite a posição em tempo real para o celular Android (`.apk`) ou navegador na rede Wi-Fi.
- **Observabilidade, Logs Locais & Sentry:** gravação automática de logs rotativos em disco (`electron-log`), exportação de diagnóstico pelo modal de Ajuda (`?`) e suporte opcional a rastreamento remoto de erros via **Sentry** configurável em `.env.local`.

---

## Jogos Grand Theft Auto Suportados (PS1 / PS2)

O **GameLiveMap** já inclui **presets JSON validados** e **resolvers especializados** para **GTA 1 / GTA 2 (PS1 / RetroArch)** e os 5 títulos da era 3D/Stories do **PlayStation 2 (PCSX2 / RetroArch)**. Ao clicar em **Vincular** no emulador, o aplicativo identifica automaticamente o **Game ID**, **UUID/CRC32** ou executável ELF carregado, aplica o endereço/ponteiro correto, o módulo resolver e as dimensões do mundo.

### Versões Aceitas, Ponteiros e Dimensões

| Jogo | Game ID & Versão Aceita | Identificação / Hashes | Ponteiro Base (`m_pPed` / `RC`) | Offsets & Lógica do Resolver | Mundo (`CRadar`) & Mapas |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **GTA 1** ([análise](plans/gta%201.md) • [JSON](public/assets/game-presets/SLUS-00106.json)) | `SLUS-00106` (`NTSC-U` PS1) | CRC32 RA: `e415f405`<br>ELF: `SLUS_001.06`<br>RA MD5: `c39f4c56d4f9c6a1bdf746f5b2309ebf` | Direto: `0x0002C304` (cluster armadura `0x0002C438`) | **`gta1-ps1`**: `int32` pixels `/64` em `+0x0/+0x4/+0x8` (motor DMA Design); heading por Δposição se `offsetAngle` vazio | `256×256` blocos / cidade<br>[MapGenie Liberty](https://mapgenie.io/grand-theft-auto/maps/liberty-city-gangsta-bang) • [gtamap.io](https://gtamap.io/gta-1-map/) |
| **GTA 2** ([análise](plans/gta%202.md) • [JSON](public/assets/game-presets/SLUS-00789.json)) | `SLUS-00789` (`NTSC-U` PS1) | CRC32 RA: `f816b39f`<br>ELF: `SLUS_007.89`<br>RA MD5: `1c6e91420548c340c596b481073f3cc1` | Direto: `0x00145A30` (cluster vida `0x00145A9A`) | **`gta2-ps1`**: `int32` ponto fixo `/16384` em `+0x0/+0x4/+0x8` (motor DMA Design, não RenderWare) | `256×256` blocos / distrito<br>[MapGenie Downtown](https://mapgenie.io/grand-theft-auto-2/maps/downtown-district) • [gtamap.io](https://gtamap.io/gta-2-map/) |
| **GTA III** ([análise](plans/gta%203.md) • [JSON](public/assets/game-presets/SLUS-20062.json)) | `SLUS-20062` **v1.40** (`NTSC-U`) | UUID: `5e115fb6`<br>ELF: `SLUS_200.62`<br>RA MD5: `8c571e6195962b27d890d9b94a13f6bf` | Base: `0x00510380`<br>RC: `0x00510384` | **`gta3-renderware`**: matriz inline 1 nível (`+0x30/+0x34/+0x38`, fwd `+0x10/+0x14`), veículo byte `*(ped+0x358)!=0` → `*(ped+0x354)` | `8×8` (`-2000..+2000`, `4000×4000`)<br>[MapGenie](https://mapgenie.io/grand-theft-auto-3/maps/liberty-city) • [JeanRopke](https://jeanropke.github.io/GTAIIIMap/) |
| **GTA: Vice City** ([análise](plans/gta%20vice%20city.md) • [JSON](public/assets/game-presets/SLUS-20552.json)) | `SLUS-20552` **v3.00** (`NTSC-U`) | UUID: `248e6126`<br>ELF: `SLUS_205.52`<br>RA MD5: `d1957288756ba9b96d3bc501f66981a4` | Base: `0x005D13C0`<br>RC: `0x005D13C4` | **`gtavc-renderware`**: matriz inline 1 nível (`+0x30/+0x34/+0x38`, fwd `+0x10/+0x14`), veículo byte `*(ped+0x3C0)!=0` → `*(ped+0x3BC)` | `8×8` (`-2000..+2000`, `4000×4000`)<br>[MapGenie](https://mapgenie.io/grand-theft-auto-vice-city/maps/vice-city) • [JeanRopke](https://jeanropke.github.io/GTAVCMap/) |
| **GTA: Liberty City Stories** ([análise](plans/gta%20liberty%20city%20stories.md) • [JSON](public/assets/game-presets/SLES-54135.json)) | `SLES-54135` **v1.01** (`PAL-M5`) | ELF: `SLES_541.35`<br>ELF MD5: `20653ed509e5b8f10e33771732cd9024`<br>RA MD5: `557bd156232ce2589d133216e273e92a` | Base: `0x00409040`<br>RC: `0x00409044` | **`gtalcs-renderware`**: matriz inline 1 nível (`+0x30/+0x34/+0x38`, fwd `+0x10/+0x14`), veículo `uint32` `*(ped+0x538)!=0` → `*(ped+0x534)` | `8×8` (`-2000..+2000`, `4000×4000`)<br>[MapGenie (LC)](https://mapgenie.io/grand-theft-auto-3/maps/liberty-city) • [JeanRopke (LCS)](https://jeanropke.github.io/GTALCSMap/) |
| **GTA: Vice City Stories** ([análise](plans/gta%20vice%20city%20stories.md) • [JSON](public/assets/game-presets/SLUS-21590.json)) | `SLUS-21590` **v1.00** (`NTSC-U`) | ELF: `SLUS_215.90`<br>ELF MD5: `6e1ae8bcc8b0035ef94bf38083f80fc8`<br>RA MD5: `d43171726357563f7bce32a28a14462b` | Base: `0x004E4910`<br>RC: `0x004E4914` | **`gtavcs-renderware`**: matriz inline 1 nível (`+0x30/+0x34/+0x38`, fwd `+0x10/+0x14`), veículo via máquina de estados `*(ped+0x8C4)` + `+0x8A4`/assentos `+0x388` → `*(ped+0x480)` | `8×8` (`-2000..+2000`, `4000×4000`)<br>[MapGenie (VC)](https://mapgenie.io/grand-theft-auto-vice-city/maps/vice-city) • [JeanRopke (VCS)](https://jeanropke.github.io/GTAVCSMap/) |
| **GTA: San Andreas** ([análise](plans/gta%20san%20andreas.md) • [JSON](public/assets/game-presets/SLUS-20946.json)) | `SLUS-20946` **v1.03** (`NTSC-U`) | UUID: `399a49ca`<br>ELF: `SLUS_209.46`<br>RA MD5: `fe8b1b6c64c24e7eaaef6de8af1aeb9e` | Base: `0x007095D0`<br>RC: `0x0070967C` | **`gtasa-renderware`**: matriz 2 níveis `*(entity+0x14) + 0x30..0x38` com fallback `CSimpleTransform` (`+0x04..+0x10`), veículo bitmask `(*(ped+0x4A5)&1)` → `*(ped+0x5CC)` | `12×12` (`-3000..+3000`, `6000×6000`)<br>[MapGenie](https://mapgenie.io/grand-theft-auto-san-andreas/maps/san-andreas) |

### Notas Importantes Sobre Versões, Regiões e Ponteiros

- **Atenção à versão e revisão da ISO:** ponteiros estáticos na `.bss`/`.data` variam entre revisões e regiões de um mesmo título (ex.: revisões diferentes de GTA San Andreas além da **v1.03**, ou revisões anteriores do GTA III além da **v1.40**). Confira o **Game ID** e a **versão** exibidos no PCSX2 ao vincular; para outras revisões ou edições ainda não listadas, você pode usar o **Scanner de Memória** embutido, salvar o `.json` na pasta de presets e compartilhá-lo.
- **Liberty City Stories (`SLES-54135`):** algumas imagens distribuídas com rótulo `[USA]` contêm internamente o `SYSTEM.CNF` da edição europeia `SLES_541.35` (`VER = 1.01`, `PAL-M5`). O preset embutido já casa diretamente com o executável `SLES-54135` validado em disassembly.
- **Padrão de Rotação e Posição (PS2):** os resolvers `*-renderware` leem coordenadas `float32` (`X`, `Y`, `Z`) e calculam a direção do jogador da matriz de transformação (ou ângulo escalar no fallback `CSimpleTransform` do GTA San Andreas), com redirecionamento a pé/veículo/RC.
- **GTA 1 (PS1):** usa `int32` em pixels (`bloco = raw/64`) via resolver `gta1-ps1`; mapas MapGenie por capítulo (Liberty / San Andreas / Vice) — troque a URL ao mudar de cidade. Heading por Δposição enquanto `offsetAngle` estático não estiver fechado.
- **GTA 2 (PS1):** usa `int32` em ponto fixo (`bloco = raw/16384`) via resolver `gta2-ps1`; três mapas MapGenie (Downtown / Residential / Industrial) — troque a URL ao mudar de distrito.
- **Mapas para LCS e VCS no MapGenie:** o MapGenie não possui mapas dedicados separados para *Liberty City Stories* e *Vice City Stories*, por isso os presets utilizam respectivamente os mapas de **Liberty City (GTA III)** e **Vice City** para alinhamento geográfico no `mapgenie.io`, além dos mapas exclusivos do **JeanRopke** (`GTALCSMap` e `GTAVCSMap`) disponíveis em um clique nos atalhos recomendados.

---

## Pré-requisitos

### Para Desenvolvimento & Build
- **Node.js** `20+`
- **Yarn** `1.22.x` (`packageManager: yarn@1.22.22`)
- **Windows 10/11 (x64)** para compilação Desktop (`electron-builder`) e vínculo nativo com processos Windows
- *(Opcional — Android `.apk`)* **Android Studio / SDK** e **JDK 17+** para compilação via Gradle (`android/`)

### Configuração dos Emuladores
- **PCSX2:** acesse `Configurações > Avançado` (*Settings > Advanced*), habilite **Enable PINE** na porta `28011` e inicie o jogo.
- **RetroArch:** ative `Configurações > Rede > Comandos de Rede` (`network_cmd_enable = "true"` e `network_cmd_port = "55355"` no `retroarch.cfg`).

---

## Instalação e Execução

```bash
# 1. Instalar dependências
yarn install

# 2. (Opcional) Configurar telemetria/Sentry copiando o arquivo de exemplo
cp .env.example .env.local

# 3. Executar em modo desenvolvimento Desktop (Angular + Electron)
yarn dev:desktop
```

No Windows, você também pode iniciar o ambiente dev diretamente pelo atalho:

```powershell
.\run.bat
```

### Todos os Scripts Disponíveis (`package.json`)

| Comando | Descrição |
| :--- | :--- |
| `yarn start` | Sobe apenas o servidor web Angular (`http://localhost:4200`) |
| `yarn dev:desktop` | Gera config de ambiente, inicia Angular (`ng serve`), compila `electron/` e abre o Electron em `--dev` |
| `yarn build:web` | Gera o bundle de produção Angular em `dist/gamelivemap/browser` |
| `yarn build:electron` | Compila os fontes TypeScript do processo Electron em `electron-dist/` |
| `yarn build:exe` | Gera o pacote/executável portátil Windows (`.exe`) com ícone embutido em `release/` |
| `yarn icon:gen` | Regera os ícones multi-resolução (`.ico` e `.png`) a partir de `build/icon-source.jpg` |
| `yarn env:gen` | Gera a configuração de runtime a partir de `.env.local` / `.env` |
| `yarn cap:sync` | Compila a interface Web e sincroniza os assets com o projeto Android Capacitor |
| `yarn build:android` | Sincroniza o Capacitor e gera o `.apk` debug em `android/app/build/outputs/apk/debug/` |
| `yarn test` | Executa os testes unitários Angular (Karma / Jasmine) |

---

## Estrutura do Repositório

```text
GameLiveMap/
├── src/                               # Frontend Angular 20 (Standalone Components + Signals + SCSS)
│   └── app/
│       ├── core/
│       │   ├── config/                # Modelos e configuração de ambiente/telemetria em runtime
│       │   ├── handlers/              # GlobalErrorHandler integrado ao LoggerService e Sentry
│       │   ├── models/                # Modelos de perfil, preset JSON, mapa e telemetria
│       │   └── services/              # Histórico, presets, logs, catálogo e bridge Electron/WS
│       └── features/
│           ├── map-hub/               # Tela principal, painel lateral retrátil e carrossel de alertas
│           └── help-modal/            # Modal de ajuda por abas + ações de diagnóstico e logs
├── electron/                          # Processo principal Electron, System Tray, preload, WebContentsView e Worker
│   ├── adapters/                      # Conexões PINE (PCSX2), UDP (RetroArch), Scanner e WS Broadcaster
│   ├── logging/                       # Logger rotativo em disco (electron-log) + integração Sentry Main
│   ├── resolvers/                     # Resolvers modulares por jogo (Generic, GTA 1/2 PS1, GTA III, VC, LCS, VCS, SA)
│   └── workers/                       # Thread dedicada de leitura contínua e scan de memória
├── public/assets/
│   ├── app-icon.png / app-icon.ico    # Ícones oficiais da aplicação em runtime
│   ├── game-presets/                  # Presets JSON padrão (SLUS-00106, SLUS-00789, SLUS-20062, SLUS-20552, SLES-54135, SLUS-21590, SLUS-20946)
│   └── player-icons/                  # Ícones PNG selecionáveis do jogador
├── build/                             # Arte mestre (icon-source.jpg) e ícones multi-resolução do executável
├── imagens/                           # Capturas de tela do jogo e do GameLiveMap em execução
├── android/                           # Projeto nativo Android gerado pelo Capacitor
├── offsets/                           # Exemplos de estrutura de endereços de memória
├── userscript/                        # Userscript opcional para uso direto em navegador externo
├── plans/                             # Análises técnicas de engenharia reversa por jogo
├── .env.example                       # Modelo de variáveis de ambiente (SENTRY_DSN, LOG_LEVEL, etc.)
└── docs/                              # Documentação técnica completa do projeto
    ├── README.md                      # Documentação detalhada da arquitetura, módulos e fluxos
    ├── ia_context/                    # Contexto estruturado para IA (arquitetura e telas)
    └── resolvers/                     # Documentação dos resolvers base e guia de criação por jogo
```

---

## Documentação Detalhada

Consulte a pasta [`docs/`](docs/README.md) para referências completas de arquitetura, fluxos de tela e extensão do projeto:

- [**Documentação Técnica Geral**](docs/README.md) — visão completa de módulos, presets, calibração, alertas e build.
- [**Contexto para IA — Arquitetura**](docs/ia_context/architecture_overview.md) — fluxo entre Angular, Electron Main, Worker Thread e Bridge injetada na página do mapa.
- [**Contexto para IA — Telas**](docs/ia_context/screens/MapHubScreen.md) — detalhamento completo dos componentes de UI (`MapHubComponent` e `HelpModalComponent`).
- [**Resolvers de Telemetria & Novos Jogos**](docs/resolvers/README.md) — contrato base, utilitários compartilhados (`shared-memory.utils.ts`) e passo a passo para adicionar suporte a novos jogos.

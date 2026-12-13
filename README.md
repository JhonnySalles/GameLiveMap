# GameLiveMap

Aplicação multiplataforma **100% TypeScript** para exibir mapas interativos de jogos (**MapGenie** e **JeanRopke**) e acompanhar a posição e orientação do jogador em tempo real diretamente sobre o mapa via leitura passiva de memória de emuladores (**PCSX2** e **RetroArch**).

> **Seguro para RetroAchievements:** toda a leitura de RAM ocorre de forma passiva pela rede local (`PINE TCP` no PCSX2 ou `UDP` no RetroArch), sem modificar ISOs, binários do emulador ou bytes em memória.

---

## Principais Funcionalidades

- **Navegador de Mapas Embutido (`WebContentsView`):** carrega mapas **MapGenie** (`Leaflet` / `Mapbox GL`) e **JeanRopke** (`Leaflet` / `MapLibre GL`) com captura automática da engine e extração dos limites geográficos do mapa (`mapBounds`).
- **Vínculo com Emuladores & Identificação por Hash:**
  - **PCSX2 (PINE TCP, porta `28011`):** identifica automaticamente Título, Game ID, Versão e UUID/CRC32.
  - **RetroArch (UDP, porta `55355`):** leitura de memória e verificação automática de `network_cmd_enable = "true"` no `retroarch.cfg`.
  - **Scanner de Janelas Abertas:** lista emuladores em execução no Windows para vínculo em um clique.
- **Presets JSON Compartilháveis & Importação Drag-and-Drop:**
  - Presets embutidos validados para **Grand Theft Auto III (`SLUS-20062` • UUID `5e115fb6`)**, **Grand Theft Auto: Vice City (`SLUS-20552` v3.00 • UUID `248e6126`)**, **Grand Theft Auto: Liberty City Stories (`SLES-54135` v1.01 PAL)**, **Grand Theft Auto: Vice City Stories (`SLUS-21590` v1.00 NTSC-U)** e **Grand Theft Auto: San Andreas (`SLUS-20946` v1.03 • UUID `399a49ca`)**.
  - Arraste e solte qualquer arquivo `.json` na janela do aplicativo ou adicione na pasta padrão de presets do usuário para auto-vinculação pelo hash/ID do jogo.
- **Resolvers Modulares por Jogo:** arquitetura extensível (`generic`, `gta3-renderware`, `gtavc-renderware`, `gtalcs-renderware`, `gtavcs-renderware`, `gtasa-renderware`) com suporte a ponteiros multi-nível, redirecionamento automático dentro de veículos/RC, máquina de estados Rockstar Leeds, fallback `CSimpleTransform` e ângulo de direção.
- **Scanner de Memória Progressivo Integrado:** busca em RAM por valores exatos, desconhecidos, alterados, inalterados, maiores ou menores, com pausa e retomada sem travar a interface (executado em `worker_threads`).
- **Calibração Linear e WebMercator:** auto-ajuste pelas dimensões do mundo (`minX..maxX`, `minY..maxY`), calibração por 2 pontos, multiplicadores de escala (`÷2` / `×2`) e ajuste fino interativo por arraste direto do ícone no mapa (`ΔX` / `ΔY`).
- **Alertas de Proximidade com Raio Visual:**
  - Círculo semitransparente embutido diretamente no ícone do jogador (acompanhando zoom, pan e arraste mesmo com a leitura pausada) exibido somente quando o monitoramento está ativo.
  - Barra de alerta contínua (sem piscar), colorida pela cor real da marcação próxima (com fallback amarelo), ocultada quando não há itens no raio e com **rotação circular em efeito fade de 10 segundos** quando há múltiplos itens ativos próximos.
- **Companheiro Mobile (WebSocket LAN + Android `.apk`):** servidor WebSocket na porta `8765` para acompanhar a posição em tempo real pelo celular ou navegador.

---

## Jogos Grand Theft Auto Suportados (PS2)

O **GameLiveMap** já inclui **presets JSON validados** e **resolvers especializados** para os 5 títulos da era 3D/Stories do **PlayStation 2 (PCSX2 / RetroArch)**. Ao clicar em **Vincular** no emulador, o aplicativo identifica automaticamente o **Game ID**, **UUID/CRC32** ou executável ELF carregado, aplica o ponteiro estático correto, os offsets de veículo/RC, o módulo resolver e as dimensões oficiais da grade `CRadar`.

### Versões Aceitas, Ponteiros e Dimensões

| Jogo | Game ID & Versão Aceita | Identificação / Hashes | Ponteiro Base (`m_pPed` / `RC`) | Offsets & Lógica do Resolver | Mundo (`CRadar`) & Mapas |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **GTA III** ([análise](plans/gta%203.md) • [JSON](public/assets/game-presets/SLUS-20062.json)) | `SLUS-20062` **v1.40** (`NTSC-U`) | UUID: `5e115fb6`<br>ELF: `SLUS_200.62`<br>RA MD5: `8c571e6195962b27d890d9b94a13f6bf` | Base: `0x00510380`<br>RC: `0x00510384` | **`gta3-renderware`**: matriz inline 1 nível (`+0x30/+0x34/+0x38`, fwd `+0x10/+0x14`), veículo byte `*(ped+0x358)!=0` → `*(ped+0x354)` | `8×8` (`-2000..+2000`, `4000×4000`)<br>[MapGenie](https://mapgenie.io/grand-theft-auto-3/maps/liberty-city) • [JeanRopke](https://jeanropke.github.io/GTAIIIMap/) |
| **GTA: Vice City** ([análise](plans/gta%20vice%20city.md) • [JSON](public/assets/game-presets/SLUS-20552.json)) | `SLUS-20552` **v3.00** (`NTSC-U`) | UUID: `248e6126`<br>ELF: `SLUS_205.52`<br>RA MD5: `d1957288756ba9b96d3bc501f66981a4` | Base: `0x005D13C0`<br>RC: `0x005D13C4` | **`gtavc-renderware`**: matriz inline 1 nível (`+0x30/+0x34/+0x38`, fwd `+0x10/+0x14`), veículo byte `*(ped+0x3C0)!=0` → `*(ped+0x3BC)` | `8×8` (`-2000..+2000`, `4000×4000`)<br>[MapGenie](https://mapgenie.io/grand-theft-auto-vice-city/maps/vice-city) • [JeanRopke](https://jeanropke.github.io/GTAVCMap/) |
| **GTA: Liberty City Stories** ([análise](plans/gta%20liberty%20city%20stories.md) • [JSON](public/assets/game-presets/SLES-54135.json)) | `SLES-54135` **v1.01** (`PAL-M5`) | ELF: `SLES_541.35`<br>ELF MD5: `20653ed509e5b8f10e33771732cd9024`<br>RA MD5: `557bd156232ce2589d133216e273e92a` | Base: `0x00409040`<br>RC: `0x00409044` | **`gtalcs-renderware`**: matriz inline 1 nível (`+0x30/+0x34/+0x38`, fwd `+0x10/+0x14`), veículo `uint32` `*(ped+0x538)!=0` → `*(ped+0x534)` | `8×8` (`-2000..+2000`, `4000×4000`)<br>[MapGenie (LC)](https://mapgenie.io/grand-theft-auto-3/maps/liberty-city) • [JeanRopke (LCS)](https://jeanropke.github.io/GTALCSMap/) |
| **GTA: Vice City Stories** ([análise](plans/gta%20vice%20city%20stories.md) • [JSON](public/assets/game-presets/SLUS-21590.json)) | `SLUS-21590` **v1.00** (`NTSC-U`) | ELF: `SLUS_215.90`<br>ELF MD5: `6e1ae8bcc8b0035ef94bf38083f80fc8`<br>RA MD5: `d43171726357563f7bce32a28a14462b` | Base: `0x004E4910`<br>RC: `0x004E4914` | **`gtavcs-renderware`**: matriz inline 1 nível (`+0x30/+0x34/+0x38`, fwd `+0x10/+0x14`), veículo via máquina de estados `*(ped+0x8C4)` + `+0x8A4`/assentos `+0x388` → `*(ped+0x480)` | `8×8` (`-2000..+2000`, `4000×4000`)<br>[MapGenie (VC)](https://mapgenie.io/grand-theft-auto-vice-city/maps/vice-city) • [JeanRopke (VCS)](https://jeanropke.github.io/GTAVCSMap/) |
| **GTA: San Andreas** ([análise](plans/gta%20san%20andreas.md) • [JSON](public/assets/game-presets/SLUS-20946.json)) | `SLUS-20946` **v1.03** (`NTSC-U`) | UUID: `399a49ca`<br>ELF: `SLUS_209.46`<br>RA MD5: `fe8b1b6c64c24e7eaaef6de8af1aeb9e` | Base: `0x007095D0`<br>RC: `0x0070967C` | **`gtasa-renderware`**: matriz 2 níveis `*(entity+0x14) + 0x30..0x38` com fallback `CSimpleTransform` (`+0x04..+0x10`), veículo bitmask `(*(ped+0x4A5)&1)` → `*(ped+0x5CC)` | `12×12` (`-3000..+3000`, `6000×6000`)<br>[MapGenie](https://mapgenie.io/grand-theft-auto-san-andreas/maps/san-andreas) |

### Notas Importantes Sobre Versões, Regiões e Ponteiros

- **Atenção à versão e revisão da ISO:** ponteiros estáticos na `.bss`/`.data` variam entre revisões e regiões de um mesmo título (ex.: revisões diferentes de GTA San Andreas além da **v1.03**, ou revisões anteriores do GTA III além da **v1.40**). Confira o **Game ID** e a **versão** exibidos no PCSX2 ao vincular; para outras revisões ou edições ainda não listadas, você pode usar o **Scanner de Memória** embutido, salvar o `.json` na pasta de presets e compartilhá-lo.
- **Liberty City Stories (`SLES-54135`):** algumas imagens distribuídas com rótulo `[USA]` contêm internamente o `SYSTEM.CNF` da edição europeia `SLES_541.35` (`VER = 1.01`, `PAL-M5`). O preset embutido já casa diretamente com o executável `SLES-54135` validado em disassembly.
- **Padrão de Rotação e Posição:** todos os 5 resolvers leem coordenadas `float32` (`X`, `Y`, `Z`) e calculam a direção do jogador diretamente da matriz de transformação (ou ângulo escalar no fallback `CSimpleTransform` do GTA San Andreas), permitindo alternar automaticamente entre caminhada, carros, motos, barcos, helicópteros e veículos remotos (RC).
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

# 2. Executar em modo desenvolvimento Desktop (Angular + Electron)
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
| `yarn dev:desktop` | Inicia Angular (`ng serve`), compila `electron/` e abre o Electron em `--dev` |
| `yarn build:web` | Gera o bundle de produção Angular em `dist/gamelivemap/browser` |
| `yarn build:electron` | Compila os fontes TypeScript do processo Electron em `electron-dist/` |
| `yarn build:exe` | Gera o pacote/instalador Windows (`.exe`) em `release/` |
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
│       │   ├── models/                # Modelos de perfil, preset JSON, mapa e telemetria
│       │   └── services/              # Histórico, presets, catálogo e bridge Electron/WS
│       └── features/
│           ├── map-hub/               # Tela principal, painel lateral retrátil e carrossel de alertas
│           └── help-modal/            # Modal de ajuda por abas (Geral, PCSX2, RetroArch, Memória, Mobile)
├── electron/                          # Processo principal Electron, preload, WebContentsView e Worker
│   ├── adapters/                      # Conexões PINE (PCSX2), UDP (RetroArch), Scanner e WS Broadcaster
│   ├── resolvers/                     # Resolvers modulares por jogo (Generic, GTA III, VC, LCS, VCS, SA)
│   └── workers/                       # Thread dedicada de leitura contínua e scan de memória
├── public/assets/
│   ├── game-presets/                  # Presets JSON padrão (SLUS-20062, SLUS-20552, SLES-54135, SLUS-21590, SLUS-20946)
│   └── player-icons/                  # Ícones PNG selecionáveis do jogador
├── android/                           # Projeto nativo Android gerado pelo Capacitor
├── offsets/                           # Exemplos de estrutura de endereços de memória
├── userscript/                        # Userscript opcional para uso direto em navegador externo
├── plans/                             # Análises técnicas de engenharia reversa por jogo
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

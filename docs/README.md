# GameLiveMap — Documentação Técnica do Projeto

## Sumário

1. [Visão Geral](#visão-geral)
2. [Stack Tecnológico](#stack-tecnológico)
3. [Requisitos do Sistema](#requisitos-do-sistema)
4. [Estrutura do Projeto](#estrutura-do-projeto)
5. [Arquitetura da Aplicação](#arquitetura-da-aplicação)
6. [Módulos e Componentes](#módulos-e-componentes)
7. [Sistema de Mapas & Bridge de Engines](#sistema-de-mapas--bridge-de-engines)
8. [Presets JSON, Hashes e Histórico](#presets-json-hashes-e-histórico)
9. [Sistema de Calibração e Projeção Espacial](#sistema-de-calibração-e-projeção-espacial)
10. [Alertas de Proximidade, Raio Embutido e Carrossel](#alertas-de-proximidade-raio-embutido-e-carrossel)
11. [Compilação e Build](#compilação-e-build)
12. [Convenções de Código e Documentação Relacionada](#convenções-de-código-e-documentação-relacionada)

---

## Visão Geral

**GameLiveMap** é uma aplicação multiplataforma **100% TypeScript** projetada para integrar mapas interativos web (**MapGenie** e **JeanRopke**) à telemetria em tempo real extraída de emuladores (**PCSX2** e **RetroArch**), permitindo acompanhar posição, direção, calibração espacial e proximidade de colecionáveis diretamente sobre o mapa.

### Objetivos do Projeto

- Ler coordenadas e orientação do jogador de forma **100% passiva** (`PINE TCP` e `UDP`), mantendo compatibilidade e segurança com **RetroAchievements**.
- Embutir navegadores de mapa (**Leaflet**, **MapLibre GL** e **Mapbox GL**) no Desktop via `WebContentsView` sem depender de contas ou notas persistentes nos sites de terceiros.
- Reconhecer jogos automaticamente por hash/UUID ou Game ID (`5e115fb6` / `SLUS-20062` no GTA III, `248e6126` / `SLUS-20552` no GTA VC, `SLES-54135` no GTA LCS, `SLUS-21590` no GTA VCS e `399a49ca` / `SLUS-20946` no GTA SA) usando presets JSON compartilháveis.
- Desacoplar a lógica de leitura de memória por jogo em **Resolvers Modulares** (`electron/resolvers/`) executados em thread dedicada (`worker_threads`).
- Transmitir telemetria em LAN via WebSocket (`porta 8765`) para acompanhamento no navegador ou aplicativo **Android (`.apk`)** via Capacitor.

---

## Stack Tecnológico

| Componente | Biblioteca / Ferramenta | Versão | Finalidade |
| :--- | :--- | :--- | :--- |
| Interface Web / UI | **Angular** (Standalone + Signals) | `^20.3.0` | Interface reativa sem NgModules, compilada em bundle web único |
| Desktop Shell & Browser | **Electron** (`WebContentsView` + CDP) | `^45.6.1` | Janela principal Windows, sandbox de mapas, interceptação Fetch/DOM e IPC |
| Multi-threading RAM | Node `worker_threads` | Embutido | Execução contínua de leitura de memória, scanner e broadcast WebSocket sem bloquear UI |
| Mobile Nativo | **Capacitor Android** (`@capacitor/core`) | `^9.1.0` | Empacotamento da UI Angular em APK Android com cliente WebSocket LAN |
| WebSocket LAN | **ws** | `^8.23.1` | Servidor WebSocket na porta `8765` no worker Electron para clientes remotos |
| Empacotamento Windows | **electron-builder** | `^26.18.0` | Geração de executável/instalador Windows em `release/` |
| Gerenciador de Pacotes | **Yarn** | `1.22.22` | Gerenciamento de dependências e scripts de build |
| Linguagem | **TypeScript** | `~5.9.2` | Código unificado em frontend, processo principal Electron e worker |

---

## Requisitos do Sistema

### Para Desenvolvimento & Build

| Requisito | Detalhes |
| :--- | :--- |
| **Sistema Operacional** | Windows 10/11 (x64) para Electron Desktop e detecção de janelas abertas via PowerShell |
| **Node.js & Yarn** | Node.js `20+` e Yarn `1.22.22` |
| **Android (Opcional)** | Android SDK + Gradle + JDK 17+ para compilar `android/` |

### Para Execução com Emuladores

| Emulador | Protocolo | Configuração Necessária |
| :--- | :--- | :--- |
| **PCSX2** | PINE TCP (`127.0.0.1:28011`) | Ativar **Enable PINE** em `Configurações > Avançado` |
| **RetroArch** | Network Commands UDP (`127.0.0.1:55355`) | Definir `network_cmd_enable = "true"` no `retroarch.cfg` |

---

## Estrutura do Projeto

```text
GameLiveMap/
├── package.json                              # Scripts Angular, Electron, Capacitor e dependências
├── angular.json                              # Configuração de build/budgets Angular
├── tsconfig.json / tsconfig.electron.json    # Compilação frontend e electron-dist/
├── run.bat                                   # Atalho Windows para iniciar yarn dev:desktop
├── README.md                                 # Visão geral e instruções rápidas para Git
│
├── src/                                      # Aplicação Frontend Angular 20
│   ├── index.html                            # Documento raiz
│   ├── main.ts                               # Bootstrap standalone
│   ├── styles.scss                           # Tema escuro global, variáveis CSS e toast base
│   └── app/
│       ├── app.ts / .html / .scss / .routes.ts
│       ├── core/
│       │   ├── models/
│       │   │   ├── game-profile.model.ts     # GameProfile, AlertConfig, PLAYER_ICONS, QUICK_MAP_PRESETS
│       │   │   ├── game-preset.model.ts      # GamePresetManifest, extractPresetHashList, normalizeProviderKey
│       │   │   ├── map-source.model.ts       # Modelo de catálogo de fontes de mapa
│       │   │   └── telemetry.model.ts        # MemoryConfig, CalibrationConfig, projeção Linear & Mercator
│       │   └── services/
│       │       ├── game-preset.service.ts    # Carregamento, match por hash/ID e import/export de presets JSON
│       │       ├── history.service.ts        # Persistência de perfis (localStorage + profiles-history.json)
│       │       ├── map-catalog.service.ts    # Catálogo base de mapas suportados
│       │       └── platform.service.ts       # PlatformService (desktop/mobile/web) + EmulatorBridgeService
│       └── features/
│           ├── map-hub/                      # Tela principal (Dashboard inicial, Mapa, Drawer e Carrossel)
│           └── help-modal/                   # Modal de ajuda multi-abas
│
├── electron/                                 # Backend Desktop TypeScript (compilado em electron-dist/)
│   ├── main.ts                               # Janela principal, IPC handlers, presets em disco e processos Windows
│   ├── preload.ts                            # Ponte contextBridge -> window.gameLiveMapDesktop
│   ├── map-preload.ts                        # Hook antecipado no WebContentsView + envio de eventos DOM do mapa
│   ├── map-view.ts                           # MapViewManager: EARLY_HOOK_SCRIPT, PAGE_BRIDGE_SCRIPT, TOAST_SHELL_HTML
│   ├── adapters/
│   │   ├── base.ts                           # Interface EmulatorAdapter e AdapterStatus
│   │   ├── pcsx2-pine.adapter.ts             # Cliente PINE TCP (0x08..0x0E, leitura RAM 8/32/bytes)
│   │   ├── retroarch-udp.adapter.ts          # Cliente UDP READ_CORE_MEMORY / GET_STATUS
│   │   ├── memory-scanner.ts                 # Scanner progressivo em RAM (unknown/exact/changed/unchanged/up/down)
│   │   └── ws-broadcaster.ts                 # Servidor WebSocket LAN na porta 8765
│   ├── resolvers/
│   │   ├── base-resolver.ts                  # Contrato GameTelemetryResolver e TelemetryResolverType
│   │   ├── shared-memory.utils.ts            # Leitura CMatrix, bitmask de veículo e atan2(fx, fy)
│   │   ├── generic-pointer.resolver.ts       # Resolver genérico 1 ou 2 níveis
│   │   ├── gta1-ps1.resolver.ts              # GTA 1 PS1 (DMA Design int32 / 64)
│   │   ├── gta2-ps1.resolver.ts              # GTA 2 PS1 (DMA Design int32 / 16384)
│   │   ├── gta3-renderware.resolver.ts       # GTA III (CPlaceable inline)
│   │   ├── gtavc-renderware.resolver.ts      # GTA Vice City (CPlaceable inline)
│   │   ├── gtalcs-renderware.resolver.ts     # GTA Liberty City Stories (Rockstar Leeds inline + bInVehicle uint32)
│   │   ├── gtavcs-renderware.resolver.ts     # GTA Vice City Stories (Rockstar Leeds inline + máquina de estados +0x8C4)
│   │   ├── gtasa-renderware.resolver.ts      # GTA San Andreas (CPlaceable indireto +0x14 + fallback)
│   │   └── registry.ts                       # selectTelemetryResolver(config)
│   └── workers/
│       └── emulator.worker.ts                # Loop de polling, RPCs de scan/conexão e broadcast WS
│
├── public/assets/
│   ├── game-presets/                         # Presets JSON padrão (SLUS-00106, SLUS-00789, SLUS-20062, SLUS-20552, SLES-54135, SLUS-21590, SLUS-20946)
│   └── player-icons/                         # 5 ícones PNG do jogador
│
├── android/                                  # Projeto nativo Capacitor Android
├── offsets/                                  # Exemplo de offsets JSON
├── userscript/                               # Script Tampermonkey opcional
├── plans/                                    # Relatórios técnicos de engenharia reversa (GTA 1/2, III, VC, LCS, VCS e SA)
│
└── docs/                                     # Documentação técnica do projeto
    ├── README.md                             # Este documento
    ├── ia_context/                           # Documentação estruturada de arquitetura e telas
    │   ├── architecture_overview.md
    │   └── screens/
    │       ├── MapHubScreen.md
    │       └── HelpModal.md
    └── resolvers/                            # Documentação dos resolvers base e criação de novos jogos
        └── README.md
```

---

## Arquitetura da Aplicação

A aplicação opera em uma arquitetura multi-camadas assíncrona dividida entre **UI (Angular Renderer)**, **Processo Principal Electron**, **Worker Thread Dedicada** e **Sandbox da Página do Mapa (`WebContentsView`)**:

```text
┌───────────────────────────────────────────────────────────────────────────────┐
│                    Renderer Process — Angular 20 (MapHubComponent)            │
│  Signals: activeProfile, projectedPosition, nearbyMarkers, activeProximity   │
│  Projecao Linear / WebMercator • Carrossel Fade 10s • Calibracao 2 Pontos    │
└───────────────────────────────▲─────────────────────────┬─────────────────────┘
                                │ contextBridge / IPC     │
┌───────────────────────────────┴─────────────────────────▼─────────────────────┐
│                      Electron Main Process (electron/main.ts)                  │
│  • Gerencia BrowserWindow e dialogos nativos (.exe / pastas)                   │
│  • Gerencia presets (<userData>/game-presets/ + assets/game-presets/)          │
│  • Consulta processos abertos do Windows via PowerShell                        │
├────────────────────────────────────────┬──────────────────────────────────────┤
│        WebContentsView Stack           │     Worker Thread (emulator.worker)  │
│  [MapViewManager — electron/map-view] │  • Pcsx2PineAdapter (TCP 28011)      │
│  • mapView: site MapGenie / JeanRopke  │  • RetroArchUdpAdapter (UDP 55355)   │
│  • CDP Fetch Hook (*maplibre*)         │  • selectTelemetryResolver(config)   │
│  • PAGE_BRIDGE_SCRIPT (__glmApi)       │  • MemoryScanner progressivo         │
│  • toastView (Banner contínuo + fade)  │  • WsBroadcaster (WS LAN :8765)      │
└────────────────────────────────────────┴──────────────────────────────────────┘
```

Consulte [docs/ia_context/architecture_overview.md](ia_context/architecture_overview.md) para detalhes completos de mensageria IPC e ciclo de vida.

---

## Módulos e Componentes

### Frontend (`src/app/`)
- **`MapHubComponent` ([map-hub.component.ts](file:///f:/Projetos/GameLiveMap/src/app/features/map-hub/map-hub.component.ts)):** orquestra toda a interface (Dashboard Inicial, Barra Superior, Drawer Lateral retrátil de 410 px, calibração, scanner, presets e carrossel de proximidade). Detalhado em [MapHubScreen.md](ia_context/screens/MapHubScreen.md).
- **`HelpModalComponent` ([help-modal.component.ts](file:///f:/Projetos/GameLiveMap/src/app/features/help-modal/help-modal.component.ts)):** modal de ajuda organizado em 5 abas (`Geral`, `PCSX2`, `RetroArch`, `Memória & Mapa`, `Celular`). Detalhado em [HelpModal.md](ia_context/screens/HelpModal.md).
- **`PlatformService` & `EmulatorBridgeService` ([platform.service.ts](file:///f:/Projetos/GameLiveMap/src/app/core/services/platform.service.ts)):** abstraem comunicação Desktop (`window.gameLiveMapDesktop`) e WebSocket remoto no Android/Web.
- **`GamePresetService` ([game-preset.service.ts](file:///f:/Projetos/GameLiveMap/src/app/core/services/game-preset.service.ts)):** combina presets embutidos e pasta local do usuário, aplica presets automaticamente por hash/Game ID e gerencia importação/exportação `.json`.
- **`HistoryService` ([history.service.ts](file:///f:/Projetos/GameLiveMap/src/app/core/services/history.service.ts)):** persiste perfis completos em `localStorage` e em `<userData>/profiles-history.json`.

### Backend Desktop (`electron/`)
- **`MapViewManager` ([map-view.ts](file:///f:/Projetos/GameLiveMap/electron/map-view.ts)):** gerencia as `WebContentsView`s do mapa e do banner flutuante (`toastView`), injeta `EARLY_HOOK_SCRIPT` + `PAGE_BRIDGE_SCRIPT`, intercepta módulos `*maplibre*` via Chrome DevTools Protocol (`Fetch.enable`) e expõe `window.__glmApi`.
- **`Pcsx2PineAdapter` ([pcsx2-pine.adapter.ts](file:///f:/Projetos/GameLiveMap/electron/adapters/pcsx2-pine.adapter.ts)):** comunica-se diretamente com o socket TCP PINE do PCSX2 (`0x08` Version, `0x0B` Title, `0x0C` ID, `0x0D` UUID, `0x0E` GameVersion, leitura RAM `0x00`/`0x02`).
- **`RetroArchUdpAdapter` ([retroarch-udp.adapter.ts](file:///f:/Projetos/GameLiveMap/electron/adapters/retroarch-udp.adapter.ts)):** executa comandos UDP `GET_STATUS` e `READ_CORE_MEMORY`.
- **Resolvers ([electron/resolvers/](../electron/resolvers/)):** camada extensível por jogo (`generic`, `gta1-ps1`, `gta2-ps1`, `gta3-renderware`, `gtavc-renderware`, `gtalcs-renderware`, `gtavcs-renderware`, `gtasa-renderware`) detalhada em [docs/resolvers/README.md](resolvers/README.md).

---

## Sistema de Mapas & Bridge de Engines

O `PAGE_BRIDGE_SCRIPT` captura a instância do mapa mesmo quando encapsulada por bundlers ES Modules/Webpack/Rolldown sem exposição em `window.L` ou `window.maplibregl`:

1. **Leaflet (MapGenie GTA III / mapas CRS.Simple):** captura via `window.L` ou hook de `L.Map.prototype`, percorrendo `framesInSubtree`, fibras React ou `window.MapBase`.
2. **MapLibre GL / Mapbox GL (JeanRopke & MapGenie GL):** interceptação de construtor e injeção via CDP (`Fetch.enable` em `*maplibre*`) garantindo acesso à instância real (`map.project`, `map.unproject`, `map.queryRenderedFeatures`, `map.getStyle`).
3. **Marcador Unificado com Raio Embutido:** os 4 modos (`L.marker`, `leafletCustomEl`, `mb.Marker`, `mapboxCustomEl`) utilizam `.glm-pin-wrap` (`36×36`, `overflow: visible`) contendo `.glm-proximity-radius` (`pointer-events: none`) e `.glm-player-img`.

---

## Presets JSON, Hashes e Histórico

Os presets seguem o contrato `GamePresetManifest` (`src/app/core/models/game-preset.model.ts`):
- **Prioridade de identificação ao vincular o emulador:**
  1. Hash (`pcsx2Uuid`, `crc32`, `elfMd5`, `elfSha1`, `raMd5`)
  2. Código do jogo (`gameId` ou `hashes.elfName` normalizados)
  3. Título exato (`title`)
- **Origens combinadas em `presets:list`:**
  - `public/assets/game-presets/` (presets padrão embutidos: `SLUS-00106.json`, `SLUS-00789.json`, `SLUS-20062.json`, `SLUS-20552.json`, `SLES-54135.json`, `SLUS-21590.json` e `SLUS-20946.json`)
  - `<userData>/game-presets/` (presets importados via Drag & Drop ou salvos pelo usuário, sobrescrevendo padrões de mesmo `id`)

### Jogos Grand Theft Auto Suportados (Presets & Ponteiros Validados)

| Jogo | Game ID & Versão Aceita | Ponteiro Base (`m_pPed` / `RC`) | Resolver & Lógica de Veículo | Grade `CRadar` | Relatório |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **GTA 1 (PS1)** | `SLUS-00106` (`NTSC-U`) | `0x0002C304` (direto) | `gta1-ps1` (`int32` `/64` em `+0x0/+0x4/+0x8`) | `256×256` blocos / cidade | [gta 1.md](../plans/gta%201.md) |
| **GTA 2 (PS1)** | `SLUS-00789` (`NTSC-U`) | `0x00145A30` (direto) | `gta2-ps1` (`int32` `/16384` em `+0x0/+0x4/+0x8`) | `256×256` blocos / distrito | [gta 2.md](../plans/gta%202.md) |
| **GTA III** | `SLUS-20062` **v1.40** (`NTSC-U`) | `0x00510380` / `0x00510384` | `gta3-renderware` (inline `+0x30..38`, byte `+0x358` → `+0x354`) | `8×8` (`-2000..+2000`) | [gta 3.md](../plans/gta%203.md) |
| **GTA: Vice City** | `SLUS-20552` **v3.00** (`NTSC-U`) | `0x005D13C0` / `0x005D13C4` | `gtavc-renderware` (inline `+0x30..38`, byte `+0x3C0` → `+0x3BC`) | `8×8` (`-2000..+2000`) | [gta vice city.md](../plans/gta%20vice%20city.md) |
| **GTA: Liberty City Stories** | `SLES-54135` **v1.01** (`PAL-M5`) | `0x00409040` / `0x00409044` | `gtalcs-renderware` (inline `+0x30..38`, `uint32 +0x538` → `+0x534`) | `8×8` (`-2000..+2000`) | [gta liberty city stories.md](../plans/gta%20liberty%20city%20stories.md) |
| **GTA: Vice City Stories** | `SLUS-21590` **v1.00** (`NTSC-U`) | `0x004E4910` / `0x004E4914` | `gtavcs-renderware` (inline `+0x30..38`, máquina estados `+0x8C4`/`+0x8A4`/assentos `+0x388` → `+0x480`) | `8×8` (`-2000..+2000`) | [gta vice city stories.md](../plans/gta%20vice%20city%20stories.md) |
| **GTA: San Andreas** | `SLUS-20946` **v1.03** (`NTSC-U`) | `0x007095D0` / `0x0070967C` | `gtasa-renderware` (`*(entity+0x14)+0x30..38`, fallback `CSimpleTransform`, bit `+0x4A5&1` → `+0x5CC`) | `12×12` (`-3000..+3000`) | [gta san andreas.md](../plans/gta%20san%20andreas.md) |

---

## Sistema de Calibração e Projeção Espacial

Implementado em `src/app/core/models/telemetry.model.ts`:
- **Modo Linear (`CRS.Simple` / Leaflet):** interpolação afim direta de `worldDimensions` (`minX..maxX`, `minY..maxY`) sobre `mapBounds` (`west..east`, `south..north`).
- **Modo WebMercator (`EPSG:3857` / MapLibre / Mapbox):** converte latitudes usando `latToMercatorDegY` / `mercatorDegYToLat` garantindo deslocamento uniforme em qualquer latitude do mapa sem efeito de distorção 2×.
- **Ferramentas de Ajuste Fino:**
  - `Auto-Calibrar pelas Dimensões` (`computeCalibrationFromBounds`)
  - `Capturar Base (1º Ponto)` + `Calibrar 2º Ponto` (`computeScaleFromTwoPoints`)
  - Botões rápidos `Escala ÷2` e `Escala ×2` preservando a âncora atual sem deslocar o pino
  - Arraste manual do marcador atualizando `adjustOffsetX` / `adjustOffsetY` em tempo real

---

## Alertas de Proximidade, Raio Embutido e Carrossel

- **Raio Embutido (`.glm-proximity-radius`):** renderizado diretamente dentro do wrapper DOM do ícone do jogador (acompanha pan/zoom/arraste mesmo com o polling pausado), exibido apenas quando *Alertar marcações de eventos próximo ao jogador* está marcado.
- **Detecção Filtrada de Itens Reais:** `findNearbyMarkers` exclui o marcador do jogador por referência direta, ignora clusters/formas SVG grandes e descarta elementos sem título real (eliminando qualquer fallback genérico). Os IDs são estabilizados por ID de entidade ou coordenadas geográficas.
- **Banner Contínuo & Carrossel Fade 10s:** quando há itens dentro de `radiusPx`, `toastView` exibe um shell HTML persistente sem recarregar a página (zero piscar); se houver múltiplos itens, percorre o anel em círculo mostrando **10 segundos cada** com transição suave em *fade* entre itens e mudança gradual da cor da borda.

---

## Compilação e Build

| Comando | Saída | Descrição |
| :--- | :--- | :--- |
| `yarn dev:desktop` | Memória / `--dev` | Sobe Angular CLI + build Electron em paralelo |
| `yarn build:web` | `dist/gamelivemap/browser` | Build de produção do frontend Angular |
| `yarn build:electron` | `electron-dist/` | Compila o código Electron (`tsconfig.electron.json`) |
| `yarn build:exe` | `release/` | Gera o executável/instalador Windows via `electron-builder` |
| `yarn cap:sync` | `android/app/src/main/assets` | Sincroniza o build web com o projeto Android |
| `yarn build:android` | `android/app/build/outputs/apk/debug/` | Compila o APK debug no Gradle |

---

## Convenções de Código e Documentação Relacionada

- **Padrão TypeScript Estrito:** uso de Angular Standalone Components, Signals (`signal`, `computed`, `effect`), imutabilidade em atualizações (`activeProfile.update(...)`) e isolamento do worker de memória em `worker_threads`.
- **Documentos Específicos:**
  - [Visão Geral da Arquitetura (IA Context)](ia_context/architecture_overview.md)
  - [Tela Principal — MapHubComponent](ia_context/screens/MapHubScreen.md)
  - [Modal de Ajuda — HelpModalComponent](ia_context/screens/HelpModal.md)
  - [Resolvers Base & Criação de Novos Jogos](resolvers/README.md)


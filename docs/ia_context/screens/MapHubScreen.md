# Tela Principal — MapHubComponent

## Objetivo / Contexto

Tela única principal da aplicação (`/`), responsável por apresentar o painel inicial (Dashboard), a barra superior de status/telemetria, a área central de visualização do mapa (ocupada pela `WebContentsView` no Electron) e o painel lateral retrátil direito (`.drawer`) com todas as configurações de mapa, emulador, memória, calibração e alertas de proximidade.

---

## Componentes de UI e Arquivos

- **Componente:** `src/app/features/map-hub/map-hub.component.ts` (`MapHubComponent`)
- **Template HTML:** `src/app/features/map-hub/map-hub.component.html`
- **Estilos:** `src/app/features/map-hub/map-hub.component.scss`
- **Modelos Consumidos:** `game-profile.model.ts`, `game-preset.model.ts`, `telemetry.model.ts`
- **Serviços Injetados:** `HistoryService`, `PlatformService`, `GamePresetService`, `EmulatorBridgeService`

---

## Layout da Janela

```text
┌────────────────────────────────────────────────────────────────────────────────────────┐
│ GameLiveMap [Windows (.exe)]  Título  │ [Status/Coords] [Item próximo] [Início] [Loc] [?] [☰] │ TopBar (48px)
├──────────────────────────────────────────────────────────┬─────────────────────────────┤
│                                                          │ Site do Mapa   [Histórico]  │
│  Quando !mapLoaded():                                    │ ─────────────────────────── │
│   ┌────────────────────────────────────────────────────┐ │ Título / URL / JeanRopke /  │
│   │ Painel Inicial + Presets Rápidos + Importar .json  │ │ MapGenie / Salvar           │
│   ├─────────────────────────┬──────────────────────────┤ ─────────────────────────── │
│   │ Funcionalidades         │ Histórico Salvo          │ Emulador (PCSX2/RetroArch)  │
│   │ (Help Descritivo)       │ (Lista com Abrir / X)    │ Programas Abertos / ID/Hash │
│   └─────────────────────────┴──────────────────────────┘ ─────────────────────────── │
│                                                          │ Personagem (Presets/Resolver│
│  Quando mapLoaded() === true (Desktop):                  │ Ponteiro / Scanner RAM)     │
│   ┌────────────────────────────────────────────────────┐ ─────────────────────────── │
│   │     WebContentsView (MapGenie / JeanRopke)         │ Reposicionamento & Ícone    │
│   │     • Marcador PNG + Raio Semitransparente         │ Dimensões, Escala, 2 Pontos │
│   │                                                    │ ─────────────────────────── │
│   │         ┌──────────────────────────────────┐       │ Alertas de Proximidade      │
│   │         │ ● Item próximo: Ostra #12 (22px) │ ←─────┤ Checkboxes + Slider + Lista │
│   │         └──────────────────────────────────┘       │                             │
└───┴────────────────────────────────────────────────────┴─────────────────────────────┘
                                                             Drawer Lateral (410px)
```

---

## Estrutura Detalhada dos Setores da Tela

### 1. Barra Superior (`.top-bar` — `48px` fixos)
| Elemento | Origem / Binding | Finalidade |
| :--- | :--- | :--- |
| Marca + Plataforma | `platformLabel()` | Exibe `Windows (.exe)`, `Android (.apk)` ou `Web` |
| Título Ativo | `activeProfile().title` | Nome do jogo/perfil em uso |
| Pílula de Status | `bridge.status()` + `projectedPosition()` | Exibe alerta (`warning`), `GameID \| X \| Y` conectado, ou `Emulador desconectado` |
| Pílula `Item próximo` | `activeProximityMarker()` + `proximityPillFading()` | Exibe o item atual do carrossel de proximidade com ponto colorido e contador `+N no raio` |
| Botão `Início` | `returnToHome()` | Visível quando `mapLoaded()`; oculta `mapView` e retorna ao Dashboard |
| Botão `Localizar Jogador` | `centerOnPlayer()` | Centraliza a câmera do mapa na última posição plotada |
| Botão `?` | `openHelp()` | Abre `HelpModalComponent` e oculta temporariamente `mapView` |
| Botão Painel | `toggleDrawer()` | Abre/fecha o drawer direito (`410px`) e ajusta `map:set-drawer-width` |

### 2. Painel Inicial (`.home-screen`)
Exibido quando `!isDesktop || !mapLoaded()`:
- **Cabeçalho (`.home-header`):** ações rápidas para **JeanRopke**, **MapGenie**, `Carregar Mapa Atual`, `Abrir Configurações` e `Importar Preset (.json)`.
- **Coluna Esquerda (`.home-help-panel`):** resumo visual das 4 funcionalidades centrais e acesso ao guia completo (`openHelp()`).
- **Coluna Direita (`.home-history-panel`):** lista clicável do histórico salvo com badges (`PCSX2`/`RETROARCH` + `gameId`), botões `Exportar` e `Importar` JSON.

### 3. Cards do Drawer Lateral (`.drawer`)

| Card | Controles e Responsabilidade |
| :--- | :--- |
| **Site do Mapa** (`.card-map-source`) | Embute duas abas no mesmo card com tamanho fixo e scroll interno: **Configuração** (Título, URL, botões JeanRopke/MapGenie, Salvar) e **Histórico Salvo** (alternável por clique em `Histórico (N)` / `Fechar ×` ou arraste horizontal via `onHistoryTabPointer*`). |
| **Emulador** | **Desktop:** seletor `PCSX2`/`RetroArch`, Host, Porta (`28011`/`55355`), `Selecionar .exe`, `Programas Abertos`, `Abrir Programa`, `Vincular` e campos `Game ID` + `Hash / UUID`. **Mobile/Web:** URL WebSocket `ws://IP:8765` + `Conectar`. |
| **Personagem** | Seletor de Presets JSON da pasta (`gamePresets()`), atalhos `recommendedMaps` do preset ativo, `Salvar na Pasta`, `Compartilhar (.json)`, `Importar .json`, `Pasta JSONs`, seletor de `Módulo / Script do Jogo` (`generic`, `gta1-ps1`, `gta2-ps1`, `gta3-renderware`, `gtavc-renderware`, `gtalcs-renderware`, `gtavcs-renderware`, `gtasa-renderware`), tipo de leitura (`isPointer`), ponteiro/offsets (`addressHex`, `matrixPointerOffset`, `offsetX/Y/Z`, `pollIntervalMs`), botão `Ler Posição ao Vivo` e **Scanner de Memória** completo com suporte a pausa cooperativa. |
| **Reposicionamento & Ícone** | Status da API detectada (`LEAFLET`/`MAPBOX`), botões `DevTools Mapa` e `Re-detectar API`, seletor visual de 5 ícones PNG (`PLAYER_ICONS`), editor de `Dimensões do Mundo` + `Auto-Calibrar pelas Dimensões`, `ΔX/ΔY`, `Escala X/Y`, `Capturar Base (1º Ponto)`, `Calibrar 2º Ponto`, `Escala ÷2`, `Escala ×2`, `Plotar no Centro` e `Plotar Coordenada na API do Mapa`. |
| **Alertas de Proximidade** | Checkboxes `Alertar marcações de eventos próximo ao jogador` e `Validar apenas marcações ativas`, input numérico + slider (`10..400px`) sincronizados com o círculo semitransparente no mapa, e lista ao vivo (`nearby-list`) destacando com borda colorida o item ativo no carrossel de 10s. |

---

## Regras de Negócio e Estado Reativo (Signals & Effects)

### Principais Signals
- `activeProfile: signal<GameProfile>` — estado completo do perfil atual (atualizado de forma imutável via `.update()`).
- `projectedPosition: computed(...)` — projeta `(tel.x, tel.y)` via `projectGameToMap(x, y, calibration)` suportando modo `linear` e `mercator`.
- `activeGamePreset: computed(...)` — resolve o manifesto JSON selecionado no `GamePresetService`.
- `nearbyMarkers: signal<NearbyMapMarker[]>` — lista ordenada por distância dos itens reais dentro de `radiusPx`.
- `activeProximityMarker: signal<NearbyMapMarker | null>` — item atualmente focado pelo carrossel circular de `10.000 ms`.
- `isDraggingJson: signal<boolean>` — exibe overlay fullscreen de Drag & Drop `.json` e oculta `mapView` durante o arraste.

### Fluxo de Drag & Drop `.json`
- Eventos `(dragover)`, `(dragleave)` e `(drop)` no container raiz `.app-shell`:
  - Ao detectar arquivo em arraste, oculta `mapView` temporariamente (`setMapVisible(false)`) para evitar que a página externa capture o drop.
  - Ao soltar um `.json`: se for array, importa para `HistoryService`; se for objeto de preset (`GamePresetManifest`), importa para `<userData>/game-presets/` via `GamePresetService.importPresetJson(...)` e chama `applyGamePreset(...)` imediatamente.

### Sincronização de Posição e Carrossel de Proximidade
- **Effect reativo:** observa `projectedPosition()`, atualiza a posição/rotação do marcador via `updateMapMarker(...)` (incluindo visibilidade/tamanho do raio) e dispara `checkNearbyMarkerAlerts(...)`.
- **Callback de Arraste (`onMapMarkerDragged`):** recalcula `adjustOffsetX` e `adjustOffsetY` mantendo intactos `scaleX`, `scaleY` e ponto base, além de reavaliar itens próximos na nova coordenada.
- **Carrossel Circular (`updateProximityCarousel` / `advanceProximityCarousel`):**
  - Mantém `carouselOrderIds` preservando a ordem dos itens ainda presentes no raio e anexando novos itens ao final.
  - Dispara `setMapProximityBanner` no Electron (ou `.proximity-banner-web` na versão Web/Android) sem reiniciar animações quando apenas a distância muda, e alterna em *fade* (`250ms`) a cada `10s` quando há mais de 1 item.

---

## Dicionário de Eventos e Métodos Públicos (Referência para IA)

| Método / Evento | Disparo | Efeito Principal |
| :--- | :--- | :--- |
| `loadMap()` | Botão Abrir / Carregar / Preset | Exibe `mapView`, limpa estado de marcador/carrossel anterior e carrega URL |
| `applyPreset(preset, open)` | Botões JeanRopke / MapGenie | Aplica título, URL e provedor padrão ao perfil |
| `connectAndValidateEmulator()` | Botão Vincular / `selectOpenWindow` | Conecta PCSX2/RetroArch, captura Game ID + Hash e auto-aplica preset JSON correspondente |
| `applyGamePreset(preset, opts)` | Auto-match por Hash ou Dropdown | Atualiza `memoryConfig`, `worldDimensions`, recalibra bounds e troca a URL se mudou de jogo |
| `toggleMemoryPolling()` | `Ler Posição ao Vivo` / `Pausar Leitura` | Inicia ou interrompe polling no `emulator.worker` |
| `handleScanButton(mode, cond, key)` | Botões do Scanner RAM | Inicia escaneamento progressivo ou pausa se já estiver ativo |
| `captureMemoryPointAsBase()` / `calibrateScaleFromSecondPoint()` | Botões 1º / 2º Ponto | Ancora pivô e resolve `scaleX`/`scaleY` lineares ou WebMercator |
| `multiplyCalibrationScale(factor)` | `Escala ÷2` / `Escala ×2` | Multiplica escala mantendo posição visual atual como âncora |
| `updateAlertEnabled()` / `updateAlertOnlyActive()` / `updateAlertRadius()` | Bloco Alertas | Atualiza flags imutavelmente, redimensiona raio embutido no mapa e reexecuta busca de itens |
| `onWindowDrop()` | Arrastar `.json` na janela | Importa preset por Hash ou histórico JSON |


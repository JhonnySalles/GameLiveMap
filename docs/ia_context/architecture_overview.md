# Visão Geral da Arquitetura — GameLiveMap

## Objetivo do Projeto

Aplicativo multiplataforma **100% TypeScript** para exibir mapas interativos web (**MapGenie** e **JeanRopke**) com plotagem em tempo real da posição e direção do personagem lidas passivamente da RAM de emuladores (**PCSX2** e **RetroArch**), incluindo auto-identificação por hash/Game ID, calibração espacial linear/Mercator e alertas de proximidade visuais.

---

## Stack Tecnológico

- **Frontend UI:** Angular 20 (Standalone Components, Signals, `@if` / `@for`, SCSS)
- **Desktop Host:** Electron 45 (`BrowserWindow`, `WebContentsView`, `contextBridge`, Chrome DevTools Protocol `debugger`)
- **Thread Dedicada de Memória:** Node `worker_threads` (`electron-dist/workers/emulator.worker.js`)
- **Comunicação Desktop:** `ipcMain` / `ipcRenderer` com RPC assíncrono para o worker e callbacks push (`worker:event`, `map:*`)
- **Comunicação Remota LAN / Mobile:** WebSocket (`ws` na porta TCP `8765`, host `0.0.0.0`)
- **Mobile:** Capacitor Android 9 (`android/`)

---

## Padrão Arquitetural

O aplicativo segue uma arquitetura de **4 Contextos Isolados**:

1. **Angular Renderer (`src/`):** interface reativa baseada em **Signals**. Mantém `activeProfile`, histórico, catálogo de presets JSON, cálculo de projeção (`projectGameToMap`), carrossel de proximidade e estado dos controles.
2. **Electron Main Process (`electron/main.ts`, `electron/map-view.ts`):** gerencia ciclo de vida da janela, diálogos do SO, acesso a arquivos em `userData`, listagem de processos Windows via PowerShell, ponte RPC com o worker e gerenciamento das `WebContentsView`s (`mapView` e `toastView`).
3. **Emulator Worker Thread (`electron/workers/emulator.worker.ts`):** executa fora da thread principal o polling contínuo (`setInterval` mínimo `40ms`), o `MemoryScanner`, a seleção dinâmica de resolvers (`selectTelemetryResolver`) e o servidor `WsBroadcaster`.
4. **Browser Sandbox do Mapa (`mapView` + `toastView`):**
   - `map-preload.ts` atua como ponte `ipcRenderer` dentro da `mapView` para eventos de retorno da página (`marker-dragged`, `proximity-recheck`).
   - `EARLY_HOOK_SCRIPT` e `PAGE_BRIDGE_SCRIPT` rodam no contexto principal da página web (via `executeJavaScript` + `Page.addScriptToEvaluateOnNewDocument` + interceptação CDP `Fetch.enable` em `*maplibre*`), expondo `window.__glmApi`.

---

## Estrutura de Módulos

### 1. Camada Electron (`electron/`)
- `electron/main.ts` — Handlers IPC:
  - `app:get-info`
  - `map:open-external`, `map:load-view`, `map:set-visible`, `map:get-engine-info`, `map:open-devtools`
  - `map:show-toast`, `map:set-proximity-banner`, `map:set-proximity-radius`, `map:find-nearby-markers`
  - `map:set-drawer-width`, `map:center-player`, `map:update-marker`, `map:set-icon`, `map:plot-test-marker`
  - `emulator:pick-exe`, `emulator:list-open-windows`, `emulator:launch-exe`, `emulator:check-config`
  - `emulator:connect`, `emulator:disconnect`, `emulator:start-polling`, `emulator:stop-polling`, `emulator:run-scan`, `emulator:cancel-scan`, `emulator:reset-scan`
  - `storage:save-profiles`, `storage:load-profiles`
  - `presets:list`, `presets:save`, `presets:delete`, `presets:open-folder`
  - Eventos recebidos do `map-preload`: `glm:marker-dragged` → `map:marker-dragged`, `glm:proximity-recheck` → `map:proximity-recheck`.
- `electron/map-view.ts` (`MapViewManager`):
  - Gerencia CSP (`onHeadersReceived` liberando `data:` em `img-src`).
  - Injeta interceptação CDP em `*maplibre*` para capturar instâncias `maplibregl.Map` em módulos encapsulados (ex.: Rolldown/JeanRopke).
  - Mantém o shell HTML persistente na `toastView` (`TOAST_SHELL_HTML`) e o atualiza por DOM (`window.__glmRenderBanner`) sem recarregar a URL.
- `electron/adapters/`:
  - `pcsx2-pine.adapter.ts`: implementa opcodes PINE (`0x00` Read8, `0x02` Read32, `0x08` Version, `0x0B` Title, `0x0C` ID, `0x0D` UUID, `0x0E` GameVersion).
  - `retroarch-udp.adapter.ts`: envia comandos `GET_STATUS` e `READ_CORE_MEMORY` via `dgram` UDP.
  - `memory-scanner.ts`: escaneamento progressivo assíncrono em blocos de memória PS2/Core com pausa cooperativa.
- `electron/resolvers/` (`generic`, `gta1-ps1`, `gta2-ps1`, `gta3-renderware`, `gtavc-renderware`, `gtalcs-renderware`, `gtavcs-renderware`, `gtasa-renderware`):
  - Consulte [docs/resolvers/README.md](../resolvers/README.md).

### 2. Camada Angular (`src/app/`)
- **Models (`core/models/`):**
  - `game-profile.model.ts`: define `GameProfile`, `AlertConfig`, `PLAYER_ICONS` e `QUICK_MAP_PRESETS`.
  - `game-preset.model.ts`: define `GamePresetManifest`, `GameHashes`, `GameLandmark`, `ProviderMapPreset`.
  - `telemetry.model.ts`: implementa `projectGameToMap`, `computeCalibrationFromBounds`, `computeScaleFromTwoPoints`, `latToMercatorDegY`, `mercatorDegYToLat`.
- **Services (`core/services/`):**
  - `PlatformService`: detecta runtime (`desktop-electron`, `mobile-android`, `web`) e abre mapas na `WebContentsView` ou nova aba.
  - `EmulatorBridgeService`: mantém `status`, `telemetry`, `pollingActive`, `scanState` e cliente `WebSocket` LAN para Android/Web.
  - `GamePresetService`: gerencia presets embutidos/usuário, match automático por hash/Game ID/título e construção de manifesto exportável.
  - `HistoryService`: persiste e normaliza perfis salvos (incluindo migração de `AlertConfig`).
- **Features (`features/`):**
  - `MapHubComponent`: tela principal descrita em [MapHubScreen.md](screens/MapHubScreen.md).
  - `HelpModalComponent`: modal de ajuda descrito em [HelpModal.md](screens/HelpModal.md).

---

## Fluxo de Execução em Tempo Real

### Fluxo A — Vínculo e Auto-Detecção do Jogo
1. Usuário clica em **Vincular** (ou seleciona processo em **Programas Abertos**) → `MapHubComponent.connectAndValidateEmulator()`.
2. IPC `emulator:connect` aciona `emulator.worker` → `Pcsx2PineAdapter.connect` / `RetroArchUdpAdapter.connect`.
3. O adaptador retorna `AdapterStatus` contendo `connected`, `memoryValid`, `gameId`, `gameTitle`, `gameHash` (UUID/CRC32) e `gameVersion`.
4. `GamePresetService.findMatchingPreset(...)` localiza o `.json` correspondente por Hash → Game ID → Título.
5. `MapHubComponent.applyGamePreset(...)` aplica `memoryConfig`, `worldDimensions`, alterna `mapUrl` caso o perfil estivesse em outro jogo e recalcula `calibration` se `mapBounds` já estiver disponível.

### Fluxo B — Polling de Telemetria → Mapa & WebSocket
1. Usuário inicia **Ler Posição ao Vivo** → `emulator:start-polling` com `MemoryConfig`.
2. Worker escolhe o resolver via `selectTelemetryResolver(config)` e dispara o intervalo (`pollIntervalMs`, padrão `80ms`).
3. A cada ciclo: `resolver.resolve(adapter, config)` → retorna `{ x, y, z, angle }` → worker envia `telemetry:update` ao renderer e `wsBroadcaster.broadcast(telemetry)` na porta `8765`.
4. No Angular, `effect()` reage a `projectedPosition()` (`projectGameToMap`), chama `window.gameLiveMapDesktop.updateMapMarker(...)` (que posiciona o wrapper `.glm-pin-wrap` com imagem rotacionada e `.glm-proximity-radius` embutido) e aciona `checkNearbyMarkerAlerts(mapX, mapY)`.

### Fluxo C — Detecção de Proximidade e Carrossel 10s
1. A cada `700ms` (ou em eventos imediatos `zoomend`/`moveend`/arraste/slider de raio), `checkNearbyMarkerAlerts` chama `findNearbyMarkers`.
2. `PAGE_BRIDGE_SCRIPT` varre `map._layers` (Leaflet), marcadores DOM válidos e `map.queryRenderedFeatures` (Mapbox/MapLibre), resolvendo metadados via `window.mapData` em cache e extraindo cores de CSS/SVG/sprites.
3. Elementos do próprio jogador, clusters, overlays grandes e marcadores sem nome identificável são descartados.
4. `updateProximityCarousel` mantém a lista circular estável (`carouselOrderIds`) e atualiza:
   - **1 item:** banner contínuo via `setMapProximityBanner` sem piscar, atualizando distância em `px` no DOM.
   - **Múltiplos itens:** timer de `10000ms` percorrendo o círculo sem quebrar, fazendo transição suave em *fade* (`250ms`) entre os itens no banner inferior (`toastView`), na pílula da barra superior (`.nearby-pill`) e na cor do círculo do raio no mapa.
   - **0 itens / desativado:** oculta o banner e a pílula imediatamente.


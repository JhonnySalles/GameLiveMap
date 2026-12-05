# GameLiveMap

Aplicação multiplataforma **100% TypeScript** para exibir mapas interativos de jogos e rastrear a posição do jogador em tempo real via emuladores (**PCSX2** e **RetroArch**) nas próximas etapas.

## Stack Unificada

- **Interface:** Angular 20 (Standalone + SCSS)
- **Windows Desktop (`.exe`):** Electron + `worker_threads` (execução de leitura de memória e WebSocket em thread separada, sem Python)
- **Mobile (`.apk`):** Capacitor Android

## Estrutura do Projeto

- `src/` — Aplicação Angular (catálogo de mapas, detecção de plataforma e painel de status)
- `electron/` — Processo principal Electron, `preload.ts` e `workers/emulator.worker.ts` (stub da thread dedicada)
- `android/` — Projeto nativo Android gerado pelo Capacitor
- `offsets/` — Modelos de endereços por Game ID (`offsets.example.json`)
- `userscript/` — Esqueleto Tampermonkey para uso opcional direto no navegador

## Comandos Principais

```bash
# Desenvolvimento Web
yarn start

# Desenvolvimento Desktop (Angular + Electron)
yarn dev:desktop

# Build Web (dist/gamelivemap/browser)
yarn build:web

# Gerar executável Windows (.exe em release/)
yarn build:exe

# Sincronizar e gerar APK debug Android (android/app/build/outputs/apk/debug/)
yarn build:android
```

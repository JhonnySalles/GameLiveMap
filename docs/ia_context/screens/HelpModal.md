# Modal de Ajuda — HelpModalComponent

## Objetivo / Contexto

Dialog modal interativo que explica passo a passo como operar o aplicativo de forma segura para **RetroAchievements**, configurar os emuladores suportados (**PCSX2 PINE** e **RetroArch UDP**), localizar endereços/ponteiros de memória, calibrar coordenadas no mapa e parear o aplicativo **Android** na rede local.

---

## Componentes de UI e Arquivos

- **Componente Standalone:** `src/app/features/help-modal/help-modal.component.ts` (`HelpModalComponent`)
- **Template HTML:** `src/app/features/help-modal/help-modal.component.html`
- **Estilos:** `src/app/features/help-modal/help-modal.component.scss`
- **Acionamento:** Botão `?` na Top Bar ou botão `Guia Passo a Passo` no Painel Inicial (`MapHubComponent.openHelp()`)

---

## Estrutura de Abas (`HelpTab`)

O estado ativo é mantido pelo signal `activeTab = signal<HelpTab>('geral')` e alternado via `setTab(tab)`:

| Aba (`HelpTab`) | Rótulo na UI | Conteúdo Principal |
| :--- | :--- | :--- |
| `'geral'` | `Visão Geral` | Segurança 100% read-only para RetroAchievements; fluxo em 3 passos (Abrir mapa → Vincular emulador → Posicionar/Calibrar) |
| `'pcsx2'` | `PCSX2 (PINE)` | Como ativar `Enable PINE (IPC)` na porta padrão `28011` (`127.0.0.1`), seleção via `Programas Abertos` e validação automática de Game ID |
| `'retroarch'` | `RetroArch (UDP)` | Configuração de `network_cmd_enable = "true"` e `network_cmd_port = "55355"` no `retroarch.cfg` e aviso sobre suporte a `READ_CORE_MEMORY` nos cores |
| `'memoria'` | `Memória & Mapa` | Uso de ponteiros estáticos vs Scanner RAM (`1ª Busca`, `Mudou`, `Parado`, `Usar X/Y/Z`), ajuste fino por arraste (`ΔX`/`ΔY`) e gravação no histórico |
| `'mobile'` | `Celular (Wi-Fi)` | Conexão do app Android (`.apk`) ao servidor WebSocket (`ws://IP-DO-SEU-PC:8765`) na mesma rede Wi-Fi e transferência de histórico JSON |

---

## Comportamento com `WebContentsView` (Electron)

Como a `WebContentsView` do mapa (`mapView`) é uma camada nativa Electron renderizada acima do DOM HTML da janela principal:
1. Ao chamar `MapHubComponent.openHelp()`, o componente emite `window.gameLiveMapDesktop.setMapVisible(false)` para ocultar momentaneamente a página do mapa, garantindo que o `.help-backdrop` e `.help-dialog` fiquem visíveis e clicáveis.
2. Ao clicar no backdrop ou no botão `Fechar`, `HelpModalComponent` emite `closed.emit()`, acionando `MapHubComponent.closeHelp()` que restaura `setMapVisible(true)`.


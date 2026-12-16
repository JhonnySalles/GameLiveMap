# Documentação dos Resolvers de Telemetria Base e Criação por Jogo

## Visão Geral

Os **Resolvers** em `electron/resolvers/` isolam a lógica específica de leitura da memória RAM de cada jogo ou engine dentro do worker dedicado (`electron/workers/emulator.worker.ts`). Enquanto os **Adaptadores** (`Pcsx2PineAdapter`, `RetroArchUdpAdapter`) cuidam apenas do transporte de bytes brutos (`readUint32`, `readFloat32`, `readBytes`), cada **Resolver** interpreta a estrutura de ponteiros, flags de veículo e matriz de transformação do respectivo jogo, entregando uma posição padronizada `ResolvedTelemetry` para a UI.

---

## Arquivos Base (`electron/resolvers/`)

| Arquivo | Papel | Principais Símbolos |
| :--- | :--- | :--- |
| [base-resolver.ts](file:///f:/Projetos/GameLiveMap/electron/resolvers/base-resolver.ts) | Contrato e configuração base | `TelemetryResolverType`, `MemoryPollConfig`, `ResolvedTelemetry`, `GameTelemetryResolver` |
| [shared-memory.utils.ts](file:///f:/Projetos/GameLiveMap/electron/resolvers/shared-memory.utils.ts) | Utilitários compartilhados de RAM e RenderWare | `parseHex`, `hasHexOffset`, `isValidPs2Pointer`, `readMaskedFlag`, `resolveRenderWareActiveEntity`, `readRenderWareMatrix` |
| [generic-pointer.resolver.ts](file:///f:/Projetos/GameLiveMap/electron/resolvers/generic-pointer.resolver.ts) | Resolver genérico padrão (1 ou 2 níveis) | `GenericPointerResolver` (`id = 'generic'`) |
| [gta1-ps1.resolver.ts](file:///f:/Projetos/GameLiveMap/electron/resolvers/gta1-ps1.resolver.ts) | Especialização GTA 1 PS1 (`SLUS-00106`) | `Gta1Ps1Resolver` (`id = 'gta1-ps1'`) |
| [gta2-ps1.resolver.ts](file:///f:/Projetos/GameLiveMap/electron/resolvers/gta2-ps1.resolver.ts) | Especialização GTA 2 PS1 (`SLUS-00789`) | `Gta2Ps1Resolver` (`id = 'gta2-ps1'`) |
| [gta3-renderware.resolver.ts](file:///f:/Projetos/GameLiveMap/electron/resolvers/gta3-renderware.resolver.ts) | Especialização GTA III (`SLUS-20062`) | `Gta3RenderWareResolver` (`id = 'gta3-renderware'`) |
| [gtavc-renderware.resolver.ts](file:///f:/Projetos/GameLiveMap/electron/resolvers/gtavc-renderware.resolver.ts) | Especialização GTA Vice City (`SLUS-20552`) | `GtaVcRenderWareResolver` (`id = 'gtavc-renderware'`) |
| [gtalcs-renderware.resolver.ts](file:///f:/Projetos/GameLiveMap/electron/resolvers/gtalcs-renderware.resolver.ts) | Especialização GTA Liberty City Stories (`SLES-54135`) | `GtaLcsRenderWareResolver` (`id = 'gtalcs-renderware'`) |
| [gtavcs-renderware.resolver.ts](file:///f:/Projetos/GameLiveMap/electron/resolvers/gtavcs-renderware.resolver.ts) | Especialização GTA Vice City Stories (`SLUS-21590`) | `GtaVcsRenderWareResolver` (`id = 'gtavcs-renderware'`) |
| [gtasa-renderware.resolver.ts](file:///f:/Projetos/GameLiveMap/electron/resolvers/gtasa-renderware.resolver.ts) | Especialização GTA San Andreas (`SLUS-20946`) | `GtaSaRenderWareResolver` (`id = 'gtasa-renderware'`) |
| [registry.ts](file:///f:/Projetos/GameLiveMap/electron/resolvers/registry.ts) | Seleção e fallback retrocompatível | `REGISTRY`, `selectTelemetryResolver(config)` |

---

## Contrato Base (`base-resolver.ts`)

Todo resolver implementa a interface `GameTelemetryResolver`:

```ts
export type TelemetryResolverType =
  | 'generic'
  | 'gta1-ps1'
  | 'gta2-ps1'
  | 'gta3-renderware'
  | 'gtavc-renderware'
  | 'gtalcs-renderware'
  | 'gtavcs-renderware'
  | 'gtasa-renderware';

export interface ResolvedTelemetry {
  x: number;
  y: number;
  z?: number;
  angle?: number; // radianos no sentido horário a partir do Norte (para CSS rotate)
}

export interface GameTelemetryResolver {
  readonly id: TelemetryResolverType;
  resolve(adapter: EmulatorAdapter, config: MemoryPollConfig): Promise<ResolvedTelemetry | null>;
}
```

### Campos Configuráveis de `MemoryPollConfig`
- **`addressHex` / `isPointer`:** endereço base estático (lido via `readUint32` quando `isPointer = true`, ou endereço direto da struct).
- **`matrixPointerOffset`:** offset opcional para segundo nível de indireção (ex.: `0x14` no `CPlaceable::m_matrix` do GTA San Andreas).
- **`offsetX` / `offsetY` / `offsetZ`:** offsets da posição final (`+0x30`, `+0x34`, `+0x38` nas matrizes RenderWare).
- **`offsetForwardX` / `offsetForwardY` (ou `offsetAngle`):** vetor Forward para calcular `Math.atan2(fx, fy)` ou ângulo escalar em radianos.
- **`remotePointerAddressHex`:** ponteiro opcional com prioridade máxima para veículos/drones remotos (ex.: RC Bandit).
- **`inVehicleFlagOffset` / `inVehicleFlagMask` / `vehiclePointerOffset`:** bitmask e ponteiro para redirecionar automaticamente a leitura do pedestre para o veículo ativo.
- **`fallbackPosOffsetX/Y/Z` / `fallbackAngleOffset`:** offsets alternativos quando o ponteiro secundário estiver nulo (ex.: `CSimpleTransform` no GTA SA).

---

## Utilitários Compartilhados (`shared-memory.utils.ts`)

1. **`isValidPs2Pointer(addr)`:** valida se o ponteiro está na faixa útil de 32 MB da EE RAM do PS2 (`0x00100000 <= addr < 0x02000000`).
2. **`readMaskedFlag(adapter, baseAddr, offsetHex, mask)`:** lê 1 byte e aplica `(byte & mask) !== 0`, permitindo suportar tanto flags booleanas inteiras (`0xFF` no GTA III) quanto bitfields compactados (bit `0x01` em `+0x4A5` no GTA SA).
3. **`resolveRenderWareActiveEntity(adapter, config)`:**
   - Verifica primeiro `remotePointerAddressHex` (se for ponteiro PS2 válido, retorna-o).
   - Caso contrário, resolve `ped` via `addressHex` (`isPointer`).
   - Se `vehiclePointerOffset` estiver definido e `readMaskedFlag` for verdadeiro, redireciona para `*(ped + vehiclePointerOffset)`.
4. **`readRenderWareMatrix(adapter, matrixAddr, config)`:**
   - Lê `[x, y, z]` em paralelo via `Promise.all` (`float32` ou `int32` conforme `config.dataType`).
   - Calcula a rotação horária compatível com CSS `rotate(...)` a partir do vetor Forward RenderWare (`+X = Leste`, `+Y = Norte`) usando **`Math.atan2(fx, fy)`**, ou lê `offsetAngle` escalar.

---

## Resolvers Existentes Comparados

| Resolver | Estratégia de Resolução | Cadeia de Memória Validada |
| :--- | :--- | :--- |
| `GenericPointerResolver` (`generic`) | 1 nível (`addressHex` direto/ponteiro) + 2º nível opcional (`matrixPointerOffset`) sem lógica de veículo | Jogos diversos sem redirecionamento de veículo/RC |
| `Gta1Ps1Resolver` (`gta1-ps1`) | `readInt32` X/Y/Z `/64` + heading `offsetAngle` (uint16) ou Δposição | Direto `0x0002C304` (`+0x0/+0x4/+0x8`); cluster HUD perto de armadura `0x0002C438` |
| `Gta2Ps1Resolver` (`gta2-ps1`) | `readInt32` X/Y/Z `/16384` + heading `*(ped+0x168)+0x2C` uint16°×4 | Direto `0x00145A30` (`+0x0/+0x4/+0x8`); ped=`coords-0x1AC`; `offsetAngle` relativo ao sprite |
| `Gta3RenderWareResolver` (`gta3-renderware`) | `resolveRenderWareActiveEntity` (`mask = 0xFF`) → `readRenderWareMatrix` inline na entidade | `*0x00510384` (RC) ou `*0x00510380` → `bInVehicle (+0x358)` → `m_pMyVehicle (+0x354)` → matriz inline `+0x30/+0x34/+0x38` |
| `GtaVcRenderWareResolver` (`gtavc-renderware`) | `resolveRenderWareActiveEntity` (`mask = 0xFF`) → `readRenderWareMatrix` inline na entidade | `*0x005D13C4` (RC) ou `*0x005D13C0` → `bInVehicle (+0x3C0)` → `m_pMyVehicle (+0x3BC)` → matriz inline `+0x30/+0x34/+0x38` |
| `GtaLcsRenderWareResolver` (`gtalcs-renderware`) | `readUint32` em `bInVehicle (+0x538)` (engine Rockstar Leeds `lw`) → `readRenderWareMatrix` inline na entidade | `*0x00409044` (RC) ou `*0x00409040` → `uint32(ped + 0x538) != 0` → `m_pMyVehicle (+0x534)` → matriz inline `+0x30/+0x34/+0x38` |
| `GtaVcsRenderWareResolver` (`gtavcs-renderware`) | Máquina de estados `IsPedInVehicle` (`int32(ped + 0x8C4)`, `+0x8A4` e assentos `veh + 0x388`) sobre `m_pMyVehicle (+0x480)` → `readRenderWareMatrix` inline | `*0x004E4914` (RC) ou `*0x004E4910` → `veh = *(ped + 0x480)` validado por `state (+0x8C4)` → matriz inline `+0x30/+0x34/+0x38` |
| `GtaSaRenderWareResolver` (`gtasa-renderware`) | `resolveRenderWareActiveEntity` (`mask = 0x01`) → `matrixAddr = *(entity + 0x14)`; se nulo, lê `CSimpleTransform` (`+0x04/+0x08/+0x0C` e `-heading` em `+0x10`) | `*0x0070967C` (RC) ou `*0x007095D0` → `(ped + 0x4A5) & 0x01` → `*(ped + 0x5CC)` → `*(entity + 0x14) + 0x30` |

### Roteamento Automático (`registry.ts`)
`selectTelemetryResolver(config)` usa `REGISTRY[config.resolverType]` quando especificado; caso contrário, mantém retrocompatibilidade com perfis antigos inferindo automaticamente:
1. Endereço GTA 1 PS1 (`0x0002C304` / cluster `2c30`) → `gta1-ps1` (`gta1Resolver`).
2. Endereço GTA 2 PS1 (`0x00145A30` / cluster `145a`) → `gta2-ps1` (`gta2Resolver`).
3. `matrixPointerOffset` + `vehiclePointerOffset` → `gtasa-renderware` (`gtaSaResolver`).
4. Endereços/offsets exclusivos do Vice City Stories (`0x004E4910`, `0x004E4914`, `0x480`) → `gtavcs-renderware` (`gtaVcsResolver`).
5. Endereços/offsets exclusivos do Liberty City Stories (`0x00409040`, `0x00409044`, `0x534`) → `gtalcs-renderware` (`gtaLcsResolver`).
6. Endereços/offsets exclusivos do Vice City (`0x005D13C0`, `0x005D13C4`, `0x3BC`) → `gtavc-renderware` (`gtaVcResolver`).
7. Demais configs com `vehiclePointerOffset` / `remotePointerAddressHex` → `gta3-renderware` (`gta3Resolver`), ou `generic` (`genericResolver`).

---

## Guia Passo a Passo: Como Criar um Novo Resolver por Jogo

Siga este fluxo sempre que adicionar um jogo cuja engine ou estrutura de memória exija lógica própria além do `GenericPointerResolver`:

### Passo 1 — Engenharia Reversa & Validação ao Vivo
1. Extraia o executável principal da ISO (ex.: `SLUS_xxx.xx` no PS2) e conecte o jogo no PCSX2 com **Enable PINE** ativo (`127.0.0.1:28011`) ou RetroArch UDP (`55355`).
2. Identifique:
   - **Identificadores e Hashes:** `gameId`, `title`, `version`, `pcsx2Uuid`/`crc32`, MD5/SHA-1 do ELF e hash estilo RetroAchievements.
   - **Ponteiro Estático Base (`.bss` / `.data`):** estável entre reinícios do jogo.
   - **Layout de Coordenadas e Rotação:** tipos (`float32`/`int32`), indireções de ponteiro, ordem dos eixos e sentido do ângulo (`0 rad` = Norte, `+π/2 rad` = Leste).
   - **Dimensões Oficiais do Mundo:** faixa `[minX, maxX] × [minY, maxY]` usada no radar/mapa interno do jogo (ex.: tiles `CRadar`).
3. Opcionalmente documente os achados em `plans/<nome-do-jogo>.md`.

### Passo 2 — Criar o Resolver em `electron/resolvers/`
Crie o arquivo `electron/resolvers/<jogo>.resolver.ts` implementando `GameTelemetryResolver` e reutilizando os helpers de `shared-memory.utils.ts`:

```ts
import { EmulatorAdapter } from '../adapters/base';
import { GameTelemetryResolver, MemoryPollConfig, ResolvedTelemetry } from './base-resolver';
import { hasHexOffset, parseHex, isValidPs2Pointer } from './shared-memory.utils';

export class ExemploGameResolver implements GameTelemetryResolver {
  readonly id = 'exemplo-engine' as const;

  async resolve(adapter: EmulatorAdapter, config: MemoryPollConfig): Promise<ResolvedTelemetry | null> {
    const basePtr = await adapter.readUint32(parseHex(config.addressHex));
    if (!isValidPs2Pointer(basePtr)) {
      return null;
    }

    const xAddr = (basePtr + parseHex(config.offsetX)) >>> 0;
    const yAddr = (basePtr + parseHex(config.offsetY)) >>> 0;
    const [x, y] = await Promise.all([
      adapter.readFloat32(xAddr),
      adapter.readFloat32(yAddr)
    ]);

    if (x === null || y === null || !Number.isFinite(x) || !Number.isFinite(y)) {
      return null;
    }

    return { x, y };
  }
}
```

### Passo 3 — Registrar o Novo `TelemetryResolverType`
1. Em [electron/resolvers/base-resolver.ts](file:///f:/Projetos/GameLiveMap/electron/resolvers/base-resolver.ts): adicione o identificador literal em `TelemetryResolverType`.
2. Em [src/app/core/models/telemetry.model.ts](file:///f:/Projetos/GameLiveMap/src/app/core/models/telemetry.model.ts): mantenha `TelemetryResolverType` sincronizado no frontend.
3. Em [electron/resolvers/registry.ts](file:///f:/Projetos/GameLiveMap/electron/resolvers/registry.ts): instancie e adicione no mapa `REGISTRY`:
   ```ts
   const exemploResolver = new ExemploGameResolver();
   const REGISTRY: Record<string, GameTelemetryResolver> = {
     generic: genericResolver,
     'gta3-renderware': gta3Resolver,
     'gtavc-renderware': gtaVcResolver,
     'gtalcs-renderware': gtaLcsResolver,
     'gtavcs-renderware': gtaVcsResolver,
     'gtasa-renderware': gtaSaResolver,
     'exemplo-engine': exemploResolver
   };
   ```
4. Em [src/app/features/map-hub/map-hub.component.html](file:///f:/Projetos/GameLiveMap/src/app/features/map-hub/map-hub.component.html): adicione `<option value="exemplo-engine">...</option>` no seletor `Módulo / Script do Jogo` dentro do card **Personagem**.

### Passo 4 — Criar o Preset JSON Padrão (`public/assets/game-presets/`)
1. Crie `public/assets/game-presets/<GAME-ID>.json` seguindo `GamePresetManifest` ([game-preset.model.ts](file:///f:/Projetos/GameLiveMap/src/app/core/models/game-preset.model.ts)), usando como modelo [SLUS-20062.json](file:///f:/Projetos/GameLiveMap/public/assets/game-presets/SLUS-20062.json), [SLUS-20552.json](file:///f:/Projetos/GameLiveMap/public/assets/game-presets/SLUS-20552.json), [SLES-54135.json](file:///f:/Projetos/GameLiveMap/public/assets/game-presets/SLES-54135.json), [SLUS-21590.json](file:///f:/Projetos/GameLiveMap/public/assets/game-presets/SLUS-21590.json) ou [SLUS-20946.json](file:///f:/Projetos/GameLiveMap/public/assets/game-presets/SLUS-20946.json).
2. Caso o preset também precise aparecer no fallback Web/Mobile sem IPC Electron, inclua o nome do arquivo no array de assets de [GamePresetService.refreshPresets()](file:///f:/Projetos/GameLiveMap/src/app/core/services/game-preset.service.ts#L38).
3. No Desktop, o handler IPC `presets:list` de [electron/main.ts](file:///f:/Projetos/GameLiveMap/electron/main.ts) lê automaticamente todos os `.json` de `public/assets/game-presets/` e `<userData>/game-presets/`.

### Passo 5 — Compilar e Testar
1. Execute `yarn build:web` e `yarn build:electron`.
2. Valide `REGISTRY['exemplo-engine'].resolve(...)` contra um adaptador mockado e/ou diretamente ao vivo no PCSX2/RetroArch confirmando coordenadas, rotação horária (`Norte = 0°`, `Leste = +90°`) e vínculo automático pelo hash/Game ID.


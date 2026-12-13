# Grand Theft Auto: Vice City Stories (PS2 — SLUS-21590 v1.00) — Análise de Memória, Hashes, Dimensões e Arquitetura Modular

## 1. Identificação do Jogo & Hashes (`Grand Theft Auto - Vice City Stories [USA] [PS2].iso`)

Dados extraídos do `SYSTEM.CNF`, do `GameIndex.yaml` do PCSX2 e da análise binária do executável ELF **`SLUS_215.90`** (`3.993.368` bytes; `.text` em `0x00100000` tamanho `0x380548`, `.data` em `0x00481880`, `.rodata` em `0x00499000`, `_gp = 0x004d50f0`, `.sbss` em `0x004cd100`, `.bss` em `0x004cd700`..`0x0074df54`):

| Campo | Valor | Origem |
| :--- | :--- | :--- |
| **Título** | `Grand Theft Auto - Vice City Stories` | PCSX2 `GameIndex.yaml` (`NTSC-U`) |
| **Game ID** | `SLUS-21590` (`SLUS_215.90`) | `SYSTEM.CNF` (`BOOT2 = cdrom0:\SLUS_215.90;1`) |
| **Versão** | `1.00` (`NTSC`) | `SYSTEM.CNF` (`VER = 1.00`, `VMODE = NTSC`) |
| **ELF MD5** | `6e1ae8bcc8b0035ef94bf38083f80fc8` | `SLUS_215.90;1` |
| **ELF SHA-1** | `d1832508caf0990c2291c0f255c96a889cce9f88` | `SLUS_215.90;1` |
| **Hash estilo RetroAchievements** | `d43171726357563f7bce32a28a14462b` | `MD5("SLUS_215.90" + ELF)` |

---

## 2. Ponteiro Estático do Personagem e Máquina de Estados de Veículo

A desmontagem MIPS R5900 das funções `FindPlayerPed` (`0x0024a430`), `FindPlayerCoors` (`0x0024a150`), `FindPlayerVehicle` (`0x0024a2d0`), `FindPlayerCentreOfWorld` (`0x0024a458` / `0x0024a4d0`), `FindPlayerHeading` (`0x0024a568`) e `IsPedInVehicle` (`0x00219d50` → `0x00219cc0` + `0x003e9418`) confirmou a cadeia estática completa:

### Cadeia de Ponteiros
- **Ponteiro Estático do Personagem (`CWorld::Players[0].m_pPed`):** `0x004E4910` (`sizeof(CPlayerInfo) = 0x190` / `400` bytes).
- **Ponteiro Estático de Veículo Remoto / RC (`CWorld::Players[0].m_pRemoteVehicle`):** `0x004E4914` (`CPlayerInfo + 0x04`).

### Offsets dentro da Entidade (`*0x004E4910` → `CPlayerPed` / `CVehicle`)

| Campo | Offset | Tipo | Descrição |
| :--- | :--- | :--- | :--- |
| **Right Vector (X, Y, Z)** | `+0x00`, `+0x04`, `+0x08` | `float32` | Vetor lateral da `CMatrix` inline |
| **Forward Vector (X, Y, Z)** | `+0x10`, `+0x14`, `+0x18` | `float32` | Vetor frontal (`FindPlayerHeading` lê `+0x10` e `+0x14` e chama `atan2f(-fx, fy)`) |
| **Up Vector (X, Y, Z)** | `+0x20`, `+0x24`, `+0x28` | `float32` | Vetor vertical da `CMatrix` inline |
| **Posição X (`pos.x`)** | `+0x30` | `float32` | Coordenada X Leste-Oeste (`CMatrix.pos.x`) |
| **Posição Y (`pos.y`)** | `+0x34` | `float32` | Coordenada Y Norte-Sul (`CMatrix.pos.y`) |
| **Posição Z (`pos.z`)** | `+0x38` | `float32` | Altitude (`CMatrix.pos.z`) |
| **Ponteiro do Veículo (`m_pMyVehicle`)** | `+0x480` | `uint32` | Ponteiro da instância `CVehicle` (pode reter o último veículo ao sair) |
| **Subestado de Ação** | `+0x8A4` | `uint32` | Subestado validado quando `state == 65` (`== 0x10`) |
| **Estado de Ação (`pedActionState`)** | `+0x8C4` | `int32` | Máquina de estados consultada por `0x00219cc0` via tabela `0x004ac020` (`states 16..69`) |

### Regra de Resolução (`GtaVcsRenderWareResolver`)
1. Se `*0x004E4914 != 0` (`m_pRemoteVehicle`), lê `+0x30 / +0x34 / +0x38` e `+0x10 / +0x14` do veículo remoto.
2. Caso contrário, lê `ped = *0x004E4910`.
3. Se `veh = *(uint32)(ped + 0x480)` for um ponteiro PS2 válido, avalia `state = *(int32)(ped + 0x8C4)`:
   - Se `state ∈ {50, 51, 55, 57, 58, 60, 63, 69}` → usa `veh`.
   - Se `state == 65` e `*(uint32)(ped + 0x8A4) == 0x10` → usa `veh`.
   - Se `state ∈ {16, 22}` e `ped` estiver nos `uint8(veh + 0x235)` assentos `*(veh + 0x388 + i * 4)` → usa `veh`.
4. Nos demais estados (a pé próximo ao carro/moto, caindo da moto, correndo), usa diretamente a `CMatrix` inline de `ped`.

---

## 3. Dimensões do Mapa (`CRadar`) & Comparativo Entre os 5 Jogos GTA PS2

### Grade `CRadar` Verificada em `SLUS_215.90`
- Em `CRadar::TransformRealWorldToTexCoordSpace` (`0x00114e68..0x00114efc`):
  - Grade de **`8 × 8` seções** de **`500 × 500` unidades**, com fórmulas `tileX * 500 - 2000` e `(8 - tileY) * 500 - 2000`.
  - **Limites do Mundo (`CRadar`):** `minX = -2000`, `maxX = +2000`, `minY = -2000`, `maxY = +2000` (`4000 × 4000`).
  - **Setores de Mundo (`CWorld` em `0x00190940`):** `X ∈ [-2400, +1600]`, `Y ∈ [-2000, +2000]`.

### Comparação Modular Entre os 5 Jogos GTA PS2 Suportados

| Característica | GTA III (`SLUS-20062`) | GTA VC (`SLUS-20552`) | GTA LCS (`SLES-54135`) | **GTA VCS (`SLUS-21590`)** | GTA SA (`SLUS-20946`) |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Resolver ID** | `gta3-renderware` | `gtavc-renderware` | `gtalcs-renderware` | **`gtavcs-renderware`** | `gtasa-renderware` |
| **Base `m_pPed`** | `0x00510380` | `0x005D13C0` | `0x00409040` | **`0x004E4910`** | `0x007095D0` |
| **RC `m_pRemoteVehicle`** | `0x00510384` | `0x005D13C4` | `0x00409044` | **`0x004E4914`** | `0x0070967C` |
| **Acesso `CPlaceable`** | 1 nível (inline) | 1 nível (inline) | 1 nível (inline) | **1 nível (inline)** | 2 níveis (`+0x14`) + fallback |
| **Detecção Veículo** | `uint8` `+0x358` | `uint8` `+0x3C0` | `uint32` `+0x538` | **Estados `+0x8C4` (+`0x8A4`/assentos)** | Bitmask `+0x4A5 & 1` |
| **Ponteiro `m_pMyVehicle`** | `+0x354` | `+0x3BC` | `+0x534` | **`+0x480`** | `+0x5CC` |
| **Grade `CRadar`** | `8 × 8` (`-2000..+2000`) | `8 × 8` (`-2000..+2000`) | `8 × 8` (`-2000..+2000`) | **`8 × 8` (`-2000..+2000`)** | `12 × 12` (`-3000..+3000`) |

### Mapas Recomendados
- **MapGenie (Vice City — mesma geografia e limites `-2000..+2000`):** `https://mapgenie.io/grand-theft-auto-vice-city/maps/vice-city`
- **JeanRopke (Mapa dedicado de GTA VCS):** `https://jeanropke.github.io/GTAVCSMap/`

---

## 4. Estrutura do Preset JSON Compartilhável (`SLUS-21590.json`)

Registrado em [SLUS-21590.json](file:///f:/Projetos/GameLiveMap/public/assets/game-presets/SLUS-21590.json) e compatível com importação Drag & Drop ou pasta `<userData>/game-presets/`.


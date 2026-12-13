# Grand Theft Auto: Vice City (PS2 — SLUS-20552 v3.00) — Análise de Memória, Hashes, Dimensões e Arquitetura Modular

## 1. Identificação do Jogo & Hashes (`Grand Theft Auto - Vice City [USA] [PS2].iso`)

Dados extraídos do arquivo `SYSTEM.CNF` e da análise binária do executável ELF **`SLUS_205.52`** (`3.907.760` bytes; segmento principal em `p_vaddr = 0x00100000`, `p_offset = 128`, `p_filesz = 3.907.200`, `p_memsz = 6.132.608`):

| Campo | Valor | Origem |
| :--- | :--- | :--- |
| **Título** | `Grand Theft Auto - Vice City` | PCSX2 / ISO9660 |
| **Game ID** | `SLUS-20552` (`SLUS_205.52`) | `SYSTEM.CNF` (`BOOT2 = cdrom0:\SLUS_205.52;1`) |
| **Versão** | `3.00` (NTSC) | `SYSTEM.CNF` (`VER = 3.00`, `VMODE = NTSC`) |
| **Hash / UUID PCSX2 (CRC)** | `248e6126` | XOR de palavras 32-bit dos headers do ELF (`pcsx2Uuid` / `crc32`) |
| **ELF MD5** | `b3a3395962705a55496c67741105c6f8` | `SLUS_205.52;1` |
| **ELF SHA-1** | `ec3c59c616d361a7cabafcf5db4d8aa3fa729df5` | `SLUS_205.52;1` |
| **Hash estilo RetroAchievements** | `d1957288756ba9b96d3bc501f66981a4` | `MD5("SLUS_205.52" + ELF)` |

---

## 2. Ponteiro Estático do Personagem e Veículos

A desmontagem MIPS R5900 das funções `FindPlayerCoors` (`0x0028fbe0`), `FindPlayerPed` (`0x0028fa20`), `FindPlayerVehicle` (`0x0028fb40`), `FindPlayerCentreOfWorld` (`0x0028f960`) e `FindPlayerHeading` (`0x0028f800`) no ELF `SLUS_205.52` confirmou toda a cadeia estática persistente:

### Cadeia de Ponteiros
- **Ponteiro Estático do Personagem (`CWorld::Players[0].m_pPed`):** `0x005D13C0` (`sizeof(CPlayerInfo) = 0x16C` / `364` bytes).
- **Ponteiro Estático de Veículo Remoto / RC (`CWorld::Players[0].m_pRemoteVehicle`):** `0x005D13C4` (`CPlayerInfo + 0x04`).

### Offsets dentro da Entidade (`*0x005D13C0` → `CPlayerPed` / `CVehicle`)

| Campo | Offset | Tipo | Descrição |
| :--- | :--- | :--- | :--- |
| **Right Vector (X, Y, Z)** | `+0x00`, `+0x04`, `+0x08` | `float32` | Vetor lateral da `CMatrix` inline |
| **Forward Vector (X, Y, Z)** | `+0x10`, `+0x14`, `+0x18` | `float32` | Vetor frontal (`FindPlayerHeading` lê `+0x10` e `+0x14` e aplica `atan2f(-fx, fy)`) |
| **Up Vector (X, Y, Z)** | `+0x20`, `+0x24`, `+0x28` | `float32` | Vetor vertical da `CMatrix` inline |
| **Posição X (`pos.x`)** | `+0x30` | `float32` | Coordenada X Leste-Oeste (`CMatrix.pos.x`) |
| **Posição Y (`pos.y`)** | `+0x34` | `float32` | Coordenada Y Norte-Sul (`CMatrix.pos.y`) |
| **Posição Z (`pos.z`)** | `+0x38` | `float32` | Altitude (`CMatrix.pos.z`) |
| **Ponteiro do Veículo Atual (`m_pMyVehicle`)** | `+0x3BC` | `uint32` | Endereço da instância `CVehicle` (moto, carro, barco, helicóptero) |
| **Flag Dentro de Veículo (`bInVehicle`)** | `+0x3C0` | `uint8` | `0` a pé; `!= 0` dentro de veículo (`lbu v1, 0x3c0(ped)`) |

### Regra de Resolução (`FindPlayerCentreOfWorld` `0x0028f960` + `FindPlayerCoors` `0x0028fbe0`)
1. Se `*0x005D13C4 != 0` (`m_pRemoteVehicle`), lê `+0x30 / +0x34 / +0x38` e `+0x10 / +0x14` do veículo remoto (RC Bandit / RC Baron / RC Raider).
2. Caso contrário, lê `ped = *0x005D13C0`.
3. Se `uint8(ped + 0x3C0) != 0` e `uint32(ped + 0x3BC) != 0`, redireciona a leitura para `veh = *(ped + 0x3BC)`.
4. Caso contrário, lê diretamente a `CMatrix` inline de `ped`.

---

## 3. Dimensões do Mapa & Comparativo Modular (`GTA III` vs `GTA VC` vs `GTA SA`)

### Grade `CRadar` Verificada em `SLUS_205.52` e `MODELS\GTA3.IMG`
- Em `CRadar::StreamRadarSections` (`0x00296940`) e `CRadar::DrawRadarSection` (`0x00296f80` / `0x00297860`):
  - Grade de **`8 × 8` seções** (`64` tiles `radar00.txd`..`radar63.txd` em `GTA3.IMG`, ponteiros em `0x005DC6D0`), cada uma com **`500 × 500` unidades** (`0x43fa0000`).
  - Fórmulas no binário: `tileX = floor((pos.x + 2000.0) / 500.0)` e `tileY = 7.0 - ceil((pos.y + 2000.0) / 500.0)`.
  - **Limites do Mundo (`CRadar` / Definitive Edition Tileset):** `minX = -2000`, `maxX = +2000`, `minY = -2000`, `maxY = +2000` (`4000 × 4000`), onde as colunas `0..5` (`X ∈ [-2000, +1000]`) contêm toda a massa terrestre de Vice City e as colunas `6..7` (`X ∈ [+1000, +2000]`) são oceano puro.
- **Referências Adicionais de Limites no Binário `SLUS_205.52`:**
  - **Setores de Mundo (`CWorld::Initialise` em `0x002c0b7c`):** `X ∈ [-2400, +1600]`, `Y ∈ [-2000, +2000]` (`4000 × 4000`).
  - **Textura do Mapa de Pausa Clássico (`FRONTEN2.TXD` `mapTop01..mapBot03` em `0x0026c880` + `0x002996f8..0x00299768`, `m_radarRange = 1190`):** `X ∈ [-2219.88, +1375.65]` (`3595.52`), `Y ∈ [-1905.41, +1670.12]` (`3575.53`).
- **Zonas Jogáveis (`DATA\MAP.ZON` & `DATA\INFO.ZON`):**
  - `MAP.ZON`: `X ∈ [-2000.17, 2032.50]`, `Y ∈ [-2018.14, 2002.58]`.
  - `INFO.ZON`: `X ∈ [-1948.05, 984.79]`, `Y ∈ [-1802.63, 1733.74]`:
    - **Ocean Beach (`beach1`):** `X ∈ [158.78, 739.08]`, `Y ∈ [-1802.63, -1034.67]`
    - **Washington Beach (`beach2`):** `X ∈ [351.84, 984.79]`, `Y ∈ [-909.67, -383.37]`
    - **Spawn Inicial (`MAIN.SCM` opcode `0053` em `0x9b34`):** `(X = 83.0, Y = -849.8, Z = 9.3)`

### Comparação Modular Entre os Jogos RenderWare PS2

| Característica | GTA III (`SLUS-20062`) | **GTA Vice City (`SLUS-20552`)** | GTA San Andreas (`SLUS-20946`) |
| :--- | :--- | :--- | :--- |
| **Resolver Especializado** | `gta3-renderware` | **`gtavc-renderware`** | `gtasa-renderware` |
| **Ponteiro Base (`m_pPed`)** | `0x00510380` | **`0x005D13C0`** | `0x007095D0` |
| **Veículo Remoto (RC)** | `0x00510384` | **`0x005D13C4`** | `0x0070967C` |
| **Acesso `CPlaceable` -> `CMatrix`** | 1 nível (inline) | **1 nível (inline)** | 2 níveis (`+0x14`) + fallback `CSimpleTransform` |
| **Flag `bInVehicle` / Máscara** | `+0x358` / `0xFF` | **`+0x3C0` / `0xFF`** | `+0x4A5` / `0x01` (bitmask) |
| **Ponteiro `m_pMyVehicle`** | `+0x354` | **`+0x3BC`** | `+0x5CC` |
| **Grade `CRadar`** | `8 × 8` (`-2000..+2000`) | **`8 × 8` (`-2000..+2000`)** | `12 × 12` (`-3000..+3000`) |

### Mapas Recomendados
- **MapGenie:** `https://mapgenie.io/grand-theft-auto-vice-city/maps/vice-city`
- **JeanRopke:** `https://jeanropke.github.io/GTAVCMap/`

---

## 4. Estrutura do Preset JSON Compartilhável (`SLUS-20552.json`)

Registrado em [SLUS-20552.json](file:///f:/Projetos/GameLiveMap/public/assets/game-presets/SLUS-20552.json) e compatível com importação Drag & Drop ou pasta `<userData>/game-presets/`.


# Grand Theft Auto: Liberty City Stories (PS2 — SLES-54135 v1.01) — Análise de Memória, Hashes, Dimensões e Arquitetura Modular

## 1. Identificação do Jogo & Hashes (`Grand Theft Auto - Liberty City Stories [USA] [PS2].iso`)

Apesar do rótulo `[USA]` no nome do arquivo `.iso`, a leitura direta do arquivo `SYSTEM.CNF` interno e do banco local `GameIndex.yaml` do PCSX2 confirmou tratar-se da versão **PAL-M5 v1.01 (`SLES-54135`)**, contendo o executável ELF **`SLES_541.35`** (`2.995.220` bytes; `.text` em `0x00100000` tamanho `0x286824`, `.data` em `0x00387b00`, `.rodata` em `0x003a6000`, `.sdata` em `0x003cf100`, `_gp = 0x003d70f0`, `.bss` em `0x003da480`..`0x00673368`):

| Campo | Valor | Origem |
| :--- | :--- | :--- |
| **Título** | `Grand Theft Auto - Liberty City Stories` | PCSX2 `GameIndex.yaml` (`PAL-M5`) |
| **Game ID** | `SLES-54135` (`SLES_541.35`) | `SYSTEM.CNF` (`BOOT2 = cdrom0:\SLES_541.35;1`) |
| **Versão** | `1.01` (`PAL`) | `SYSTEM.CNF` (`VER = 1.01`, `VMODE = PAL`) |
| **ELF MD5** | `20653ed509e5b8f10e33771732cd9024` | `SLES_541.35;1` |
| **ELF SHA-1** | `88fa33fd6841ce3dad14c6526ed9376c2b7cb513` | `SLES_541.35;1` |
| **Hash estilo RetroAchievements** | `557bd156232ce2589d133216e273e92a` | `MD5("SLES_541.35" + ELF)` |

---

## 2. Ponteiro Estático do Personagem e Veículos (Engine Rockstar Leeds PS2)

A desmontagem MIPS R5900 das funções `FindPlayerCoors` (`0x00107170`), `FindPlayerVehicle` (`0x00107278`), `FindPlayerPed` (`0x00107368`), `FindPlayerCentreOfWorld` (`0x00107390` / `0x00107408`) e `FindPlayerHeading` (`0x00107498`) no ELF `SLES_541.35` confirmou a cadeia estática persistente:

### Cadeia de Ponteiros
- **Ponteiro Estático do Personagem (`CWorld::Players[0].m_pPed`):** `0x00409040` (`lui 0x41; addiu -28608`, `sizeof(CPlayerInfo) = 0x190` / `400` bytes).
- **Ponteiro Estático de Veículo Remoto / RC (`CWorld::Players[0].m_pRemoteVehicle`):** `0x00409044` (`CPlayerInfo + 0x04`).

### Offsets dentro da Entidade (`*0x00409040` → `CPlayerPed` / `CVehicle`)

| Campo | Offset | Tipo | Descrição |
| :--- | :--- | :--- | :--- |
| **Right Vector (X, Y, Z)** | `+0x00`, `+0x04`, `+0x08` | `float32` | Vetor lateral da `CMatrix` inline |
| **Forward Vector (X, Y, Z)** | `+0x10`, `+0x14`, `+0x18` | `float32` | Vetor frontal (`FindPlayerHeading` em `0x001074d0..0x0010755c` lê `+0x10` e `+0x14` e chama `atan2f(-fx, fy)` em `0x00361b00`) |
| **Up Vector (X, Y, Z)** | `+0x20`, `+0x24`, `+0x28` | `float32` | Vetor vertical da `CMatrix` inline |
| **Posição X (`pos.x`)** | `+0x30` | `float32` | Coordenada X Leste-Oeste (`CMatrix.pos.x`) |
| **Posição Y (`pos.y`)** | `+0x34` | `float32` | Coordenada Y Norte-Sul (`CMatrix.pos.y`) |
| **Posição Z (`pos.z`)** | `+0x38` | `float32` | Altitude (`CMatrix.pos.z`) |
| **Ponteiro do Veículo Atual (`m_pMyVehicle`)** | `+0x534` | `uint32` | Endereço da instância `CVehicle` (`lw v0, 0x534(ped)`) |
| **Flag Dentro de Veículo (`bInVehicle`)** | `+0x538` | `uint32` | `0` a pé; `!= 0` dentro de veículo (`lw v0, 0x538(ped)` — `250` leituras `lw` e `34` escritas `sw` no binário) |

### Regra de Resolução (`GtaLcsRenderWareResolver`)
1. Se `*0x00409044 != 0` (`m_pRemoteVehicle`), lê `+0x30 / +0x34 / +0x38` e `+0x10 / +0x14` do veículo remoto.
2. Caso contrário, lê `ped = *0x00409040`.
3. Se `uint32(ped + 0x538) != 0` e `uint32(ped + 0x534) != 0`, redireciona a leitura para `veh = *(ped + 0x534)`.
4. Caso contrário, lê diretamente a `CMatrix` inline de `ped`.

---

## 3. Dimensões do Mapa (`CRadar`) & Comparativo Entre os 4 Jogos PS2

### Grade `CRadar` Verificada em `SLES_541.35`
- Em `CRadar::TransformRealWorldToTexCoordSpace` (`0x00118f98`) e `CRadar::StreamRadarSections` (`0x0011b150`):
  - Grade de **`8 × 8` seções** (`64` tiles `radar00`..`radar63`, strings em `0x003cf558`..`0x003cf750` e tabela de ponteiros em `0x003892c0`..`0x003893bc`), cada uma com **`500 × 500` unidades** (`0x43fa0000`).
  - Fórmulas no binário: `tileX = floor((pos.x + 2000.0) * 0.002)` e `tileY = 7.0 - ceil((pos.y + 2000.0) * 0.002)`.
  - **Limites do Mundo (`CRadar`):** `minX = -2000`, `maxX = +2000`, `minY = -2000`, `maxY = +2000` (`4000 × 4000`).

### Comparação Modular Entre os Jogos GTA PS2 Suportados

| Característica | GTA III (`SLUS-20062`) | GTA Vice City (`SLUS-20552`) | **GTA LCS (`SLES-54135`)** | GTA San Andreas (`SLUS-20946`) |
| :--- | :--- | :--- | :--- | :--- |
| **Resolver Especializado** | `gta3-renderware` | `gtavc-renderware` | **`gtalcs-renderware`** | `gtasa-renderware` |
| **Ponteiro Base (`m_pPed`)** | `0x00510380` | `0x005D13C0` | **`0x00409040`** | `0x007095D0` |
| **Veículo Remoto (RC)** | `0x00510384` | `0x005D13C4` | **`0x00409044`** | `0x0070967C` |
| **Acesso `CPlaceable` -> `CMatrix`** | 1 nível (inline) | 1 nível (inline) | **1 nível (inline)** | 2 níveis (`+0x14`) + fallback `CSimpleTransform` |
| **Flag `bInVehicle` / Tipo** | `+0x358` (`uint8`) | `+0x3C0` (`uint8`) | **`+0x538` (`uint32` `lw`)** | `+0x4A5` (`uint8` bit `0x01`) |
| **Ponteiro `m_pMyVehicle`** | `+0x354` | `+0x3BC` | **`+0x534`** | `+0x5CC` |
| **Grade `CRadar`** | `8 × 8` (`-2000..+2000`) | `8 × 8` (`-2000..+2000`) | **`8 × 8` (`-2000..+2000`)** | `12 × 12` (`-3000..+3000`) |

### Mapas Recomendados
- **MapGenie (Liberty City — mesma geometria e limites `-2000..+2000`):** `https://mapgenie.io/grand-theft-auto-3/maps/liberty-city`
- **JeanRopke (Mapa dedicado de GTA LCS):** `https://jeanropke.github.io/GTALCSMap/`

---

## 4. Estrutura do Preset JSON Compartilhável (`SLES-54135.json`)

Registrado em [SLES-54135.json](file:///f:/Projetos/GameLiveMap/public/assets/game-presets/SLES-54135.json) e compatível com importação Drag & Drop ou pasta `<userData>/game-presets/`.


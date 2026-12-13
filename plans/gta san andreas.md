# Grand Theft Auto: San Andreas (PS2 — SLUS-20946 v1.03) — Análise de Memória, Hashes, Dimensões e Arquitetura Modular

## 1. Identificação do Jogo & Hashes (`Grand Theft Auto - San Andreas [USA] [PS2] [1.03].iso`)

Dados obtidos diretamente via protocolo **PINE** no **PCSX2 v2.8.2** (`127.0.0.1:28011`) e pela análise binária do executável ELF **`SLUS_209.46`** (5.682.672 bytes) extraído da ISO:

| Campo | Valor | Origem |
| :--- | :--- | :--- |
| **Título** | `Grand Theft Auto - San Andreas` | PINE `MsgTitle` (`0x0B`) |
| **Game ID** | `SLUS-20946` (`SLUS_209.46`) | PINE `MsgID` (`0x0C`) / `SYSTEM.CNF` |
| **Versão** | `1.03` (NTSC) | PINE `MsgGameVersion` (`0x0E`) / `SYSTEM.CNF` |
| **Hash / UUID PCSX2 (CRC)** | `399a49ca` | PINE `MsgUUID` (`0x0D`) e XOR de palavras 32-bit do ELF |
| **ELF MD5** | `8dfdaa1be5429b1b4cfd8b382ccc080f` | `SLUS_209.46;1` |
| **ELF SHA-1** | `f5f1965481d93dc1ff9d25a09ccc3fab0bede3bf` | `SLUS_209.46;1` |
| **Hash estilo RetroAchievements** | `fe8b1b6c64c24e7eaaef6de8af1aeb9e` | `MD5("SLUS_209.46" + ELF)` |

---

## 2. Ponteiro Estático do Personagem, Cadeia de 2 Níveis (`CPlaceable`) e Veículos

A engenharia reversa das funções `FindPlayerCoors` (`0x00263C90`), `FindPlayerVehicle` (`0x00263DD8`) e `FindPlayerPed` (`0x00264040`) no ELF `SLUS_209.46` confirmou a estrutura completa em `.bss` (`0x0066B180`–`0x008A5100`):

### Cadeia Estática Base
- **Ponteiro Estático do Personagem (`CWorld::Players[0].m_pPed`):** `0x007095D0` (stride de `0x1BC` / 444 bytes por `CPlayerInfo`, referenciado em 234 instruções do ELF).
- **Ponteiro Estático de Veículo Remoto / RC (`CWorld::Players[0].m_pRemoteVehicle`):** `0x0070967C` (`+0xAC` a partir de `0x007095D0`).

### Offsets dentro da Entidade (`*0x007095D0` → `CPlayerPed` / `CVehicle`)
| Campo | Offset | Tipo | Descrição / Valor validado no Four Dragons Casino |
| :--- | :--- | :--- | :--- |
| **`vtable`** | `+0x00` | `uint32` | `0x0065BDB0` (`CPlayerPed`) |
| **Fallback `CSimpleTransform` (X, Y, Z, Heading)** | `+0x04`, `+0x08`, `+0x0C`, `+0x10` | `float32` | Usado quando `m_matrix == 0` |
| **Ponteiro da Matriz (`CPlaceable::m_matrix`)** | `+0x14` | `uint32` | Ponteiro para `CMatrix` alocada (ex.: `0x011DD910`) |
| **Bitfield de Flags (`m_nPedFlags`)** | `+0x4A5` | `uint8` | **Bit 0 (`& 0x01`) = `bInVehicle`** *(a pé vale `0x20`, exigindo máscara `& 0x01`)* |
| **Ponteiro do Veículo Atual (`m_pVehicle`)** | `+0x5CC` | `uint32` | Endereço da instância `CVehicle` quando dirigindo |

### Offsets dentro de `CMatrix` (`*(entity + 0x14)`)
| Campo | Offset | Tipo | Valor validado em frente ao Four Dragons Casino |
| :--- | :--- | :--- | :--- |
| **Right Vector (X, Y, Z)** | `+0x00`, `+0x04`, `+0x08` | `float32` | `(0.0961, -0.9954, 0.0000)` |
| **Forward Vector (X, Y, Z)** | `+0x10`, `+0x14`, `+0x18` | `float32` | `(0.9954, 0.0961, 0.0000)` → Ângulo CSS `atan2(fx, fy)` |
| **Up Vector (X, Y, Z)** | `+0x20`, `+0x24`, `+0x28` | `float32` | `(0.0000, 0.0000, 1.0000)` |
| **Posição X (`pos.x`)** | `+0x30` | `float32` | `2027.0435` |
| **Posição Y (`pos.y`)** | `+0x34` | `float32` | `996.0585` |
| **Posição Z (`pos.z`)** | `+0x38` | `float32` | `10.8127` |

---

## 3. Semelhanças e Diferenças em Relação ao GTA III (`SLUS-20062`)

| Característica | GTA III (`SLUS-20062`) | GTA San Andreas (`SLUS-20946`) | Módulo Implementado |
| :--- | :--- | :--- | :--- |
| **Identificação PINE (Título, ID, UUID)** | `0x0B / 0x0C / 0x0D` (`5e115fb6`) | `0x0B / 0x0C / 0x0D` (`399a49ca`) | Compartilhado (`Pcsx2PineAdapter`, `GamePresetService`) |
| **Layout Interno de `CMatrix`** | `+0x30/+0x34/+0x38` e `+0x10/+0x14` | Idêntico (`+0x30/+0x34/+0x38` e `+0x10/+0x14`) | Compartilhado (`readRenderWareMatrix` em `shared-memory.utils.ts`) |
| **Flag de Veículo (`bInVehicle`)** | Byte booleano (`+0x358 != 0`) | Bitfield (`(*(ped + 0x4A5) & 0x01) != 0`) | Compartilhado com bitmask (`readMaskedFlag` + `inVehicleFlagMask`) |
| **Acesso à Matriz (`CPlaceable`)** | **1 nível (inline)** na própria entidade | **2 níveis (`*(entity + 0x14)`)** com fallback `CSimpleTransform` (`+0x04`) | Especializado (`gta3-renderware.resolver.ts` vs `gtasa-renderware.resolver.ts`) |
| **Grade do Mapa (`CRadar`)** | `8 × 8` tiles de `500` (`4000 × 4000`, `-2000..2000`) | `12 × 12` tiles de `500` (`6000 × 6000`, `-3000..3000`) | Declarativo em `worldDimensions` + auto-calibração compartilhada |

---

## 4. Dimensões do Mapa & Integração com MapGenie

- **Grade Oficial `CRadar` (`0x00267A68`–`0x0026E3F0`):** `144` seções (`12 × 12`, string `"radar%02d"` em `0x005FAC50`, tabela de texturas em `0x00701B40`) de **`500 × 500` unidades**:
  - `minX = -3000`, `maxX = +3000` (**largura = `6000`**)
  - `minY = -3000`, `maxY = +3000` (**altura = `6000`**)
- **`DATA\MAP.ZON`:** `X ∈ [-3000.00, 3000.00]`, `Y ∈ [-3000.00, 3000.00]`.
- **Marco de Referência Validado ao Vivo:**
  - **The Four Dragons Casino — Las Venturas (Entrada):** `(X = 2027.043, Y = 996.058, Z = 10.813)`
- **Mapa Recomendado:** `https://mapgenie.io/grand-theft-auto-san-andreas/maps/san-andreas`
- **Preset JSON:** `public/assets/game-presets/SLUS-20946.json`


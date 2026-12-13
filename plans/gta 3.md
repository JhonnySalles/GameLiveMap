# Grand Theft Auto III (PS2 — SLUS-20062) — Análise de Memória, Hashes, Dimensões e Plano

## 1. Identificação do Jogo & Hashes (`Grand Theft Auto III [USA] [PS2].iso`)

Dados obtidos diretamente via protocolo **PINE** no **PCSX2 v2.8.2** (`127.0.0.1:28011`) e pela análise binária do executável ELF **`SLUS_200.62`** (4.738.572 bytes) extraído da ISO:

| Campo | Valor | Origem |
| :--- | :--- | :--- |
| **Título** | `Grand Theft Auto III` | PINE `MsgTitle` (`0x0B`) |
| **Game ID** | `SLUS-20062` (`SLUS_200.62`) | PINE `MsgID` (`0x0C`) / `SYSTEM.CNF` |
| **Versão** | `1.40` (NTSC) | PINE `MsgGameVersion` (`0x0E`) / `SYSTEM.CNF` |
| **Hash / UUID PCSX2 (CRC)** | `5e115fb6` | PINE `MsgUUID` (`0x0D`) e XOR de palavras 32-bit do ELF |
| **ELF MD5** | `62ef4446082c58861eeaa3ee362a3fcc` | `SLUS_200.62;1` |
| **ELF SHA-1** | `701f49a7be791a1f07214ae46f7056b6a2529bbe` | `SLUS_200.62;1` |
| **Hash estilo RetroAchievements** | `8c571e6195962b27d890d9b94a13f6bf` | `MD5("SLUS_200.62" + ELF)` |

### Observação sobre o protocolo PINE do PCSX2
Os opcodes reais validados no PCSX2 são:
- `0x08` — `MsgVersion` (`"PCSX2 v2.8.2"`)
- `0x0B` — `MsgTitle` (`"Grand Theft Auto III"`)
- `0x0C` — `MsgID` (`"SLUS-20062"`)
- `0x0D` — `MsgUUID` (`"5e115fb6"`)
- `0x0E` — `MsgGameVersion` (`"1.40"`)

---

## 2. Ponteiro Estático do Personagem e Veículos

A engenharia reversa das funções `FindPlayerPed` (`0x00291560`) e `FindPlayerCoors` (`0x002913E0`) no ELF `SLUS_200.62` (seção `.bss`) confirmou toda a cadeia estática persistente entre reinícios, missões e carregamentos de save:

### Cadeia de Ponteiros
- **Ponteiro Estático do Personagem (`CWorld::Players[0].m_pPed`):** `0x00510380` (stride de `0x114` bytes por `CPlayerInfo`, referenciado em 312 instruções do executável).
- **Ponteiro Estático de Veículo Remoto / RC (`CWorld::Players[0].m_pRemoteVehicle`):** `0x00510384`.

### Offsets dentro da Entidade (`*0x00510380` → `CPlayerPed` / `CVehicle`)
| Campo | Offset | Tipo | Valor validado na Ponte Inicial (Portland) | Valor validado em Staunton Island |
| :--- | :--- | :--- | :--- | :--- |
| **Right Vector (X, Y, Z)** | `+0x00`, `+0x04`, `+0x08` | `float32` | `(-0.9415, 0.3370, 0.0000)` | `(1.000, 0.000, 0.000)` |
| **Forward Vector (X, Y, Z)** | `+0x10`, `+0x14`, `+0x18` | `float32` | `(-0.3370, -0.9415, 0.0000)` → Ângulo CSS `atan2(fx, fy)` (`-160.31°`) | `(0.000, 1.000, 0.000)` |
| **Up Vector (X, Y, Z)** | `+0x20`, `+0x24`, `+0x28` | `float32` | `(0.0000, 0.0000, 1.0000)` | `(0.000, 0.000, 1.000)` |
| **Posição X (`pos.x`)** | `+0x30` | `float32` | `819.0096` (Callahan Bridge — `ROADBR1`) | `103.000` (Safehouse) |
| **Posição Y (`pos.y`)** | `+0x34` | `float32` | `-938.3717` (Callahan Bridge — `ROADBR1`) | `-478.500` (Safehouse) |
| **Posição Z (`pos.z`)** | `+0x38` | `float32` | `36.0133` (Callahan Bridge — `ROADBR1`) | `15.942` (Safehouse) |
| **Ponteiro do Veículo Atual (`m_pMyVehicle`)** | `+0x354` | `uint32` | Endereço da instância `CVehicle` quando dirigindo | Idem |
| **Flag Dentro de Veículo (`bInVehicle`)** | `+0x358` | `uint8` | `0` a pé; `!= 0` dentro de veículo | Idem |

### Regra de Resolução (`FindPlayerCoors` em `0x002913E0`)
1. Se `*0x00510384 != 0` (`m_pRemoteVehicle`), lê `+0x30 / +0x34 / +0x38` dessa entidade.
2. Caso contrário, lê `ped = *0x00510380`.
3. Se `uint8(ped + 0x358) != 0` e `uint32(ped + 0x354) != 0`, redireciona a leitura de posição e orientação (`+0x30 / +0x34 / +0x38` e `+0x10 / +0x14`) para `veh = *(ped + 0x354)`.
4. Caso contrário, lê diretamente de `ped`.

---

## 3. Dimensões do Mapa do Jogo & Alinhamento (`MapGenie` / `JeanRopke`)

O disassembly de `CRadar::DrawRadarSection` (`0x00296340`) e a tabela de tiles `0x003FBA80` (`radar00` até `radar63`) comprovaram as dimensões exatas do mapa do mundo:

- **Grade Oficial do Radar (`CRadar`):** `8 × 8` seções (64 tiles) de **`500 × 500` unidades** cada:
  - Fórmula no binário: `worldX = (tileX - 4) * 500`, `worldY = (3 - tileY) * 500` (canto inferior) até `(4 - tileY) * 500` (canto superior).
  - **Limites Totais do Mapa:**
    - `minX = -2000`, `maxX = +2000` (**largura = `4000`**)
    - `minY = -2000`, `maxY = +2000` (**altura = `4000`**)
    - Centro do mundo: `(0, 0)`
- **Extensão das Zonas Jogáveis (`DATA\GTA3.ZON` / `DATA\MAP.ZON`):**
  - `GTA3.ZON`: `X ∈ [-1644.64, 1902.66]`, `Y ∈ [-1719.97, 1206.35]`
  - `MAP.ZON`: `X ∈ [-2152.45, 1901.79]`, `Y ∈ [-2136.97, 1000.94]`
  - Zona da Ponte Inicial (`ROADBR1` dentro de `IND_ZON` / Portland): `X ∈ [617.442, 1065.44]`, `Y ∈ [-958.347, -908.347]`, `Z ∈ [6.261, 206.261]`
- **Marcos de Referência Validados ao Vivo no PCSX2:**
  - **Callahan Bridge — Início do Jogo (Portland):** `(X = 819.0096, Y = -938.3717, Z = 36.0133)` (`*0x00510380 = 0x00b65010`)
  - **Esconderijo de Staunton Island (Frente à Casa):** `(X = 103.000, Y = -478.500, Z = 15.942)`

### Padrões Compartilhados e Diferenças Modulares vs. GTA San Andreas (`SLUS-20946`)
| Característica | GTA III (`SLUS-20062` — `gta3-renderware`) | GTA San Andreas (`SLUS-20946` — `gtasa-renderware`) |
| :--- | :--- | :--- |
| **Ponteiro Estático Base (`m_pPed`)** | `0x00510380` (RC: `0x00510384`) | `0x007095D0` (RC: `0x0070967C`) |
| **Estrutura `CPlaceable` / `CMatrix`** | **1 nível (inline)** na própria entidade | **2 níveis (`*(entity + 0x14)`)** + fallback `CSimpleTransform` (`+0x04`) |
| **Redirecionamento de Veículo** | Byte `*(ped + 0x358) != 0` → `*(ped + 0x354)` | Bitmask `(*(ped + 0x4A5) & 0x01) != 0` → `*(ped + 0x5CC)` |
| **Leitura `CMatrix` (Compartilhada)** | `+0x30 / +0x34 / +0x38` e `atan2(fx, fy)` em `+0x10 / +0x14` | Idêntico via `readRenderWareMatrix` (`shared-memory.utils.ts`) |
| **Grade `CRadar` (Dimensões)** | `8 × 8` tiles de `500` (`4000 × 4000`, `-2000..2000`) | `12 × 12` tiles de `500` (`6000 × 6000`, `-3000..3000`) |

### Mapeamento Automático para Mapas Web
- **Projeção Linear (`L.CRS.Simple` no Leaflet):** interpolação direta de `[-2000, 2000] × [-2000, 2000]` sobre `[west, east] × [south, north]` extraídos dos tiles do mapa.
- **Projeção WebMercator (`EPSG:3857` no MapLibre / Leaflet):** interpolação horizontal linear em `lng` e vertical em espaço Mercator (`ln(tan(π/4 + lat·π/360))`), eliminando distorções de latitude fora do centro.
- **Mapas Recomendados para GTA III:**
  - **MapGenie:** `https://mapgenie.io/grand-theft-auto-3/maps/liberty-city`
  - **JeanRopke:** `https://jeanropke.github.io/GTAIIIMap/`

---

## 4. Estrutura do Preset JSON Compartilhável (`SLUS-20062.json`)

Arquivo padrão registrado em `public/assets/game-presets/SLUS-20062.json` (e compatível com `<userData>/game-presets/` e importação via arrastar-e-soltar):

```json
{
  "schemaVersion": 1,
  "id": "gta3-ps2-usa-slus20062",
  "title": "Grand Theft Auto III",
  "gameId": "SLUS-20062",
  "version": "1.40",
  "platform": "PS2",
  "emulator": "pcsx2",
  "hashes": {
    "pcsx2Uuid": "5e115fb6",
    "crc32": "5e115fb6",
    "elfName": "SLUS_200.62",
    "elfMd5": "62ef4446082c58861eeaa3ee362a3fcc",
    "elfSha1": "701f49a7be791a1f07214ae46f7056b6a2529bbe",
    "raMd5": "8c571e6195962b27d890d9b94a13f6bf"
  },
  "memoryConfig": {
    "addressHex": "0x00510380",
    "isPointer": true,
    "offsetX": "0x30",
    "offsetY": "0x34",
    "offsetZ": "0x38",
    "offsetAngle": "",
    "offsetForwardX": "0x10",
    "offsetForwardY": "0x14",
    "inVehicleFlagOffset": "0x358",
    "vehiclePointerOffset": "0x354",
    "remotePointerAddressHex": "0x00510384",
    "dataType": "float32",
    "pollIntervalMs": 80
  },
  "worldDimensions": {
    "minX": -2000,
    "maxX": 2000,
    "minY": -2000,
    "maxY": 2000,
    "width": 4000,
    "height": 4000,
    "tileGrid": { "cols": 8, "rows": 8, "tileSize": 500 },
    "landmarks": [
      {
        "name": "Staunton Island Safehouse (Frente à Casa)",
        "x": 103.0,
        "y": -478.5,
        "z": 15.942
      }
    ]
  },
  "defaultMapUrl": "https://mapgenie.io/grand-theft-auto-3/maps/liberty-city"
}
```


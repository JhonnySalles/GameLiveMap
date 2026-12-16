# Grand Theft Auto 2 (PS1 — SLUS-00789) — Análise de Memória, Hashes, Dimensões e Plano

## 1. Identificação do Jogo & Hashes (`Grand Theft Auto 2 [USA] [PS1].bin`)

Dados obtidos do disco **MODE2/2352**, do protocolo de rede do **RetroArch PCSX-ReARMed** (`127.0.0.1:55355`) e do executável PS-X **`SLUS_007.89`** (172.032 bytes) extraído do ISO:

| Campo | Valor | Origem |
| :--- | :--- | :--- |
| **Título** | `Grand Theft Auto 2` | Conteúdo RetroArch / capa |
| **Game ID** | `SLUS-00789` (`SLUS_007.89`) | `SYSTEM.CNF` → `BOOT = cdrom:\SLUS_007.89;1` |
| **Plataforma / Emulador** | PS1 / `retroarch` (PCSX-ReARMed) | `GET_STATUS PLAYING playstation,...` |
| **CRC32 RetroArch** | `f816b39f` | `GET_STATUS` → `crc32=f816b39f` |
| **ELF MD5** | `b85f733099e7dc8de267eb39d63b329e` | `SLUS_007.89` extraído |
| **ELF SHA-1** | `648f27afa9a83555e54fd97c9f398dbfad6f29fd` | `SLUS_007.89` extraído |
| **Hash estilo RetroAchievements** | `1c6e91420548c340c596b481073f3cc1` | `MD5("SLUS_007.89" + EXE)` |
| **Load PS-X EXE** | PC `0x80015718`, destino `0x80010000`, tamanho `0x29800` | Cabeçalho `PS-X EXE` |

### `SYSTEM.CNF`
```
BOOT = cdrom:\SLUS_007.89;1
TCB = 4
EVENT = 10
STACK = 801ffff0
```

### Âncoras Gameshark (NTSC-U → RAM core = `code & 0x00FFFFFF`)
| Cheat | Endereço core |
| :--- | :--- |
| Vida | `0x00145A9A` (validado: `0x64` = 100) |
| Wanted / cops | `0x00145A8E` |
| Dinheiro | `0x0011FD0C` / `0x0011FD0E` |
| Vidas | `0x00120008` |
| Display X&Y (flag) | `0x00026350` |

---

## 2. Posição do Jogador (motor DMA Design — não RenderWare)

O motor é **DMA Design** (visão top-down). Coordenadas internas são **`int32` em ponto fixo**:

\[
\text{bloco} = \frac{\text{raw\_int32}}{16384}
\]

Intervalo típico por distrito: **blocos `0 .. 256`** (igual ao PC clássico documentado em GTAMP: “0 to 255 multiplied by 16384”).

### Endereço estático validado ao vivo
| Campo | Endereço | Tipo | Observação |
| :--- | :--- | :--- | :--- |
| **X** | `0x00145A30` | `int32` | Leste/Oeste |
| **Y** | `0x00145A34` | `int32` | Norte/Sul |
| **Z** | `0x00145A38` | `int32` | Altura (~`2.0` blocos a pé) |

Relação com a vida Gameshark: `0x00145A9A - 0x00145A30 = 0x6A` — o mesmo delta **vida − coords** (`0x216 − 0x1AC`) documentado no ped PC, reforçando que este bloco é a struct de player/câmera.

- **`isPointer: false`** — endereço estável na sessão observada (mesmo cluster da HUD).
- Em veículo, o mesmo endereço acompanhou o personagem nas leituras UDP (sem redirecionamento RenderWare).

### Marco validado (Downtown, início)
- **Perto do telefone / setas de missão:** ≈ `(X = 160.40, Y = 139.20, Z = 2.00)` blocos  
  (raw ≈ `2627938 / 2280728 / 32768`), lido via `READ_CORE_MEMORY` enquanto o personagem se movia.

### Ângulo / heading
Não há vetor Forward float no cluster de posição. Layout alinhado ao ped PC:

| Campo | Endereço / offset | Tipo | Observação |
| :--- | :--- | :--- | :--- |
| Base do ped | `coords − 0x1AC` = `0x00145884` | — | Mesmo delta coords↔vida (`0x6A`) do PC |
| Ponteiro sprite | `*(ped + 0x168)` | `uint32` | Ex.: `0x80148BD0` → RAM `0x00148BD0` |
| **Heading** | `sprite + 0x2C` | `uint16` | **graus × 4** (0…1436); `0` = norte |

Validado ao vivo: valor `/4` coincide com `atan2(Δx, Δy)` no mundo do jogo. No mapa (Y espelhado), o resolver aplica `angle = π − deg·π/180` para manter L/R e corrigir N/S. O preset usa `offsetAngle: "0x2C"` **relativo ao sprite**.

---

## 3. Dimensões do Mapa & Alinhamento (MapGenie / gtamap.io)

- **Três distritos** com grade própria **256 × 256** blocos: Downtown, Residential, Industrial.
- **Limites de mundo do preset (unidades de bloco após `/16384`):**
  - `minX = 0`, `maxX = 256`, `minY = 0`, `maxY = 256` (`width = height = 256`)
- **Mapas web:**
  - MapGenie Downtown: `https://mapgenie.io/grand-theft-auto-2/maps/downtown-district`
  - MapGenie Residential: `https://mapgenie.io/grand-theft-auto-2/maps/residential-district`
  - MapGenie Industrial: `https://mapgenie.io/grand-theft-auto-2/maps/industrial-district`
  - Referência de grade: `https://gtamap.io/gta-2-map/`
- Trocar de distrito exige trocar a URL do mapa (atalhos em `recommendedMaps`); as coordenadas em bloco reiniciam no sistema do distrito carregado.

### Diferença vs presets PS2 RenderWare
| | GTA 2 PS1 | GTA III/VC/SA PS2 |
| :--- | :--- | :--- |
| Emulador preset | `retroarch` | `pcsx2` |
| Tipo | `int32` → blocos `/16384` | `float32` CMatrix |
| Resolver | `gta2-ps1` | `*-renderware` |
| Mundo | `0..256` por distrito | `±2000` / `±3000` contínuo |

---

## 4. Estrutura do Preset JSON (`SLUS-00789.json`)

Arquivo em `public/assets/game-presets/SLUS-00789.json`:

```json
{
  "schemaVersion": 1,
  "id": "gta2-ps1-usa-slus00789",
  "title": "Grand Theft Auto 2",
  "gameId": "SLUS-00789",
  "platform": "PS1",
  "emulator": "retroarch",
  "hashes": {
    "crc32": "f816b39f",
    "elfName": "SLUS_007.89",
    "elfMd5": "b85f733099e7dc8de267eb39d63b329e",
    "elfSha1": "648f27afa9a83555e54fd97c9f398dbfad6f29fd",
    "raMd5": "1c6e91420548c340c596b481073f3cc1"
  },
  "memoryConfig": {
    "resolverType": "gta2-ps1",
    "addressHex": "0x00145A30",
    "isPointer": false,
    "offsetX": "0x0",
    "offsetY": "0x4",
    "offsetZ": "0x8",
    "dataType": "int32",
    "pollIntervalMs": 80
  },
  "worldDimensions": {
    "minX": 0, "maxX": 256, "minY": 0, "maxY": 256,
    "width": 256, "height": 256
  },
  "defaultMapUrl": "https://mapgenie.io/grand-theft-auto-2/maps/downtown-district"
}
```

### Código
- Adapters: `readInt32` em `base.ts`, `retroarch-udp.adapter.ts`, `pcsx2-pine.adapter.ts`.
- `readRenderWareMatrix` / generic respeitam `dataType === 'int32'`.
- Resolver dedicado: `electron/resolvers/gta2-ps1.resolver.ts` (`id: 'gta2-ps1'`), registrado em `registry.ts` + opção no MapHub.

---

## 5. Validação ao vivo

1. RetroArch PCSX-ReARMed + `network_cmd_enable` porta `55355`.
2. `GET_STATUS` → `crc32=f816b39f` casa o preset.
3. Telemetria: X/Y em blocos mudam ao andar; Z ≈ `2.0` a pé.
4. Plotagem: MapGenie Downtown + `autoFitToMapBounds`; calibrar fino se o CRS do tile exigir flip de Y.
5. Cheats de nome `WUGGLES` exibem coordenadas na HUD (referência cruzada opcional).

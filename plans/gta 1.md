# Grand Theft Auto 1 (PS1 — SLUS-00106) — Análise de Memória, Hashes, Dimensões e Plano

## 1. Identificação do Jogo & Hashes (`Grand Theft Auto [USA] [PS1]`)

Dados obtidos do disco multi-track (Track 01 data + áudio), do protocolo de rede do **RetroArch PCSX-ReARMed** (`127.0.0.1:55355`) e do executável PS-X **`SLUS_001.06`** (1.181.696 bytes) extraído do Track 01:

| Campo | Valor | Origem |
| :--- | :--- | :--- |
| **Título** | `Grand Theft Auto` | Conteúdo RetroArch / capa |
| **Game ID** | `SLUS-00106` (`SLUS_001.06`) | `SYSTEM.CNF` → `BOOT = cdrom:\SLUS_001.06;1` |
| **Plataforma / Emulador** | PS1 / `retroarch` (PCSX-ReARMed) | `GET_STATUS PLAYING playstation,...` |
| **CRC32 RetroArch** | `e415f405` | `GET_STATUS` → `crc32=e415f405` |
| **ELF MD5** | `74f8464fa89552a4f18283e477d20101` | `SLUS_001.06` extraído |
| **ELF SHA-1** | `24430d1a822c09fa3d57d61c39631671ef31c622` | `SLUS_001.06` extraído |
| **Hash estilo RetroAchievements** | `c39f4c56d4f9c6a1bdf746f5b2309ebf` | `MD5("SLUS_001.06" + EXE)` |
| **Personagem / cidade (sessão)** | Brad / Liberty City | Início do jogo |

### `SYSTEM.CNF`
```
BOOT = cdrom:\SLUS_001.06;1
TCB = 4
EVENT = 10
STACK = 801ffff0
```

### Âncoras Gameshark (NTSC-U → RAM core = `code & 0x00FFFFFF`)
| Cheat | Endereço core |
| :--- | :--- |
| Armadura | `0x0002C438` |
| Vidas | `0x0002C446` |
| Joker | `0x0002C440` |
| Unlock cidades | `0x00026D20` … `0x00026D30` |

---

## 2. Posição do Jogador (motor DMA Design — não RenderWare)

O motor é **DMA Design** (visão top-down), igual ao GTA 2 em espírito, mas com **escala diferente**. Coordenadas de missão/documentação são **pixels** `0…16320`, com:

\[
\text{bloco} = \frac{\text{raw\_int32}}{64}
\]

Intervalo típico por cidade: **blocos `0 .. 256`** (grade 256×256). **Não** reutilizar `gta2-ps1` (`/16384`).

### Endereço estático validado ao vivo
| Campo | Endereço | Tipo | Observação |
| :--- | :--- | :--- | :--- |
| **X** | `0x0002C304` | `int32` | Pixels → blocos `/64` |
| **Y** | `0x0002C308` | `int32` | Pixels → blocos `/64` |
| **Z** | `0x0002C30C` | `int32` | Altura (~nível de rua ≈ `4.7` blocos) |
| Cópia | `0x0002C3C4` / `0x0002C3C8` | mesmos X/Y | Espelho (câmera/HUD) |

Relação com a armadura Gameshark: `0x0002C438 − 0x0002C304 = 0x134` — mesmo cluster HUD.

- **`isPointer: false`** — endereço estável na sessão observada (mesmo bloco da armadura/vidas).
- Revalidar após troca Liberty → San Andreas / Vice City (risco de heap em loads).

### Marco validado (Liberty City, Brad no início)
- ≈ `(X = 108.4, Y = 118.4, Z = 4.7)` blocos  
  (raw ≈ `6937 / 7575 / 300`), lido via `READ_CORE_MEMORY` enquanto Brad se movia.

### Ângulo / heading
Scan UDP em `0x2C300…+0x180` (uint16/int16) **não** encontrou campo de heading estável correlacionado ao giro (candidatos em `+0x14C`, `+0x1C`, `+0x20` oscilam sem alinhar com `atan2(Δx, Δy)`). Com o personagem parado o scan fica sem pares de movimento.

**Implementação atual (`gta1-ps1`):**
1. Se `offsetAngle` estiver preenchido no preset: lê `uint16` (graus, graus×4 ou 0…1024) e aplica `π − θ`.
2. Caso contrário (preset default): deriva heading de **Δposição** entre polls (`MOTION_EPS = 1/64` bloco ≈ 1 pixel); em idle mantém o último ângulo. Fórmula CSS: `π − atan2(Δx, Δy)` nos deltas crus da RAM.

---

## 3. Dimensões do Mapa & Alinhamento (MapGenie / gtamap.io)

- **Três cidades** com grade própria **256 × 256** blocos: Liberty City, San Andreas, Vice City.
- **Eixo Y sul-positivo:** na RAM, **Y cresce para o sul** (coordenadas tipo tela). O preset define `worldDimensions.ySouthPositive: true`; `projectGameToMap` espelha `effectiveY = minY + maxY - gameY` antes do `scaleY` positivo do auto-fit MapGenie, para o norte do mapa subir com o norte do jogo.
- **Limites de mundo do preset (unidades de bloco após `/64`):**
  - `minX = 0`, `maxX = 256`, `minY = 0`, `maxY = 256` (`width = height = 256`)
- **Mapas web:**
  - MapGenie Liberty (Gangsta Bang / Heist Almighty)
  - MapGenie San Andreas (Mandarin Mayhem / Tequila Slammer)
  - MapGenie Vice City (Bent Cop Blues / Rasta Blasta)
  - Referência de grade: `https://gtamap.io/gta-1-map/`
- Trocar de cidade exige trocar a URL do mapa (atalhos em `recommendedMaps`).
- **London 1969** é Mission Pack (serial/ISO separados) — fora deste preset `SLUS-00106`.

### Diferença vs GTA 2 PS1
| | GTA 1 PS1 | GTA 2 PS1 |
| :--- | :--- | :--- |
| Escala | `int32` pixels `/64` | `int32` ponto fixo `/16384` |
| Resolver | `gta1-ps1` | `gta2-ps1` |
| Base coords | `0x0002C304` | `0x00145A30` |
| Heading | Δposição (fallback) | sprite `+0x2C` graus×4 |
| Eixo Y | `ySouthPositive` (espelho na projeção) | sem flag (auto-fit direto) |
| Mundo | `0..256` por cidade | `0..256` por distrito |

---

## 4. Estrutura do Preset JSON (`SLUS-00106.json`)

Arquivo em `public/assets/game-presets/SLUS-00106.json`:

```json
{
  "schemaVersion": 1,
  "id": "gta1-ps1-usa-slus00106",
  "title": "Grand Theft Auto",
  "gameId": "SLUS-00106",
  "platform": "PS1",
  "emulator": "retroarch",
  "hashes": {
    "crc32": "e415f405",
    "elfName": "SLUS_001.06",
    "elfMd5": "74f8464fa89552a4f18283e477d20101",
    "elfSha1": "24430d1a822c09fa3d57d61c39631671ef31c622",
    "raMd5": "c39f4c56d4f9c6a1bdf746f5b2309ebf"
  },
  "memoryConfig": {
    "resolverType": "gta1-ps1",
    "addressHex": "0x0002C304",
    "isPointer": false,
    "offsetX": "0x0",
    "offsetY": "0x4",
    "offsetZ": "0x8",
    "offsetAngle": "",
    "dataType": "int32",
    "pollIntervalMs": 80
  },
  "worldDimensions": {
    "minX": 0, "maxX": 256, "minY": 0, "maxY": 256,
    "width": 256, "height": 256,
    "ySouthPositive": true
  },
  "defaultMapUrl": "https://mapgenie.io/grand-theft-auto/maps/liberty-city-gangsta-bang"
}
```

---

## 5. Validação

1. RetroArch PCSX-ReARMed com GTA 1 USA → `GET_STATUS` → `crc32=e415f405`.
2. Vincular no GameLiveMap → preset `SLUS-00106` / resolver `gta1-ps1` (`ySouthPositive`).
3. Telemetria ≈ `(108.4, 118.4, 4.7)` no marco Brad; mover e confirmar atualização X/Y.
4. Andar **norte** no jogo → pino sobe no MapGenie; **leste** → pino à direita.
5. Heading: com movimento E/W/S a flecha rotaciona; parado mantém o último ângulo.
6. Trocar URL do mapa ao mudar de cidade.

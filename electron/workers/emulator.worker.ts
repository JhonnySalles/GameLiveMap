import { parentPort } from 'worker_threads';
import { AdapterStatus, EmulatorAdapter } from '../adapters/base';
import { MemoryScanner, ScanCondition } from '../adapters/memory-scanner';
import { Pcsx2PineAdapter } from '../adapters/pcsx2-pine.adapter';
import { RetroArchUdpAdapter } from '../adapters/retroarch-udp.adapter';
import { WsBroadcaster } from '../adapters/ws-broadcaster';
import { MemoryPollConfig } from '../resolvers/base-resolver';
import { selectTelemetryResolver } from '../resolvers/registry';
import { parseHex } from '../resolvers/shared-memory.utils';

interface WorkerRequest {
  requestId?: string;
  action: string;
  payload?: unknown;
}

let activeAdapter: EmulatorAdapter | null = null;
let currentGameId: string | undefined;
let pollTimer: NodeJS.Timeout | null = null;
let pollInFlight = false;
let scanRunning = false;

const scanner = new MemoryScanner();
const wsBroadcaster = new WsBroadcaster();
wsBroadcaster.start(8765);

function post(type: string, payload?: unknown, requestId?: string): void {
  parentPort?.postMessage({ type, payload, requestId });
}

function stopPolling(): void {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
  pollInFlight = false;
}

function startPolling(config: MemoryPollConfig): void {
  stopPolling();
  const interval = Math.max(40, Number(config.pollIntervalMs) || 80);
  const resolver = selectTelemetryResolver(config);

  pollTimer = setInterval(async () => {
    if (pollInFlight || !activeAdapter) {
      return;
    }
    pollInFlight = true;
    try {
      const resolved = await resolver.resolve(activeAdapter, config);
      if (!resolved) {
        return;
      }

      const telemetry = {
        x: resolved.x,
        y: resolved.y,
        z: resolved.z,
        angle: resolved.angle,
        gameId: currentGameId,
        emulator: activeAdapter.kind,
        timestamp: Date.now()
      };

      post('telemetry:update', telemetry);
      wsBroadcaster.broadcast(telemetry);
    } finally {
      pollInFlight = false;
    }
  }, interval);
}

if (parentPort) {
  post('worker:ready', { status: 'standby', wsPort: 8765 });

  parentPort.on('message', async (req: WorkerRequest) => {
    switch (req.action) {
      case 'connect': {
        stopPolling();
        if (activeAdapter) {
          await activeAdapter.disconnect();
          activeAdapter = null;
        }
        const { emulator, host, port } = req.payload as {
          emulator: 'pcsx2' | 'retroarch' | 'none';
          host: string;
          port: number;
        };

        if (emulator === 'pcsx2') {
          activeAdapter = new Pcsx2PineAdapter();
        } else if (emulator === 'retroarch') {
          activeAdapter = new RetroArchUdpAdapter();
        } else {
          const noneStatus: AdapterStatus = {
            connected: false,
            memoryValid: false,
            emulator: 'none'
          };
          post('emulator:status', noneStatus);
          post('rpc:reply', noneStatus, req.requestId);
          return;
        }

        const status = await activeAdapter.connect(host || '127.0.0.1', Number(port));
        currentGameId = status.gameId;
        post('emulator:status', status);
        post('rpc:reply', status, req.requestId);
        break;
      }

      case 'disconnect': {
        stopPolling();
        if (activeAdapter) {
          await activeAdapter.disconnect();
          activeAdapter = null;
        }
        currentGameId = undefined;
        post('emulator:status', { connected: false, memoryValid: false, emulator: 'none' });
        post('rpc:reply', true, req.requestId);
        break;
      }

      case 'start-polling': {
        startPolling(req.payload as MemoryPollConfig);
        post('rpc:reply', true, req.requestId);
        break;
      }

      case 'stop-polling': {
        stopPolling();
        post('rpc:reply', true, req.requestId);
        break;
      }

      case 'run-scan': {
        if (scanRunning) {
          post('rpc:reply', false, req.requestId);
          return;
        }
        if (!activeAdapter) {
          post('scan:update', {
            scanning: false,
            progress: 0,
            totalFound: 0,
            candidates: [],
            error: 'Vincule um emulador antes de buscar na memória.'
          });
          post('rpc:reply', true, req.requestId);
          return;
        }
        const { mode, condition, value, startHex, endHex } = req.payload as {
          mode: 'first' | 'next';
          condition: ScanCondition;
          value?: number;
          startHex?: string;
          endHex?: string;
        };

        scanRunning = true;
        try {
          if (mode === 'first') {
            const start = parseHex(startHex) || 0x00100000;
            const end = parseHex(endHex) || 0x02000000;
            await scanner.firstScan(
              activeAdapter,
              start,
              end,
              condition === 'exact' ? 'exact' : 'unknown',
              value,
              (state) => post('scan:update', state)
            );
          } else {
            await scanner.nextScan(activeAdapter, condition, value, (state) =>
              post('scan:update', state)
            );
          }
        } finally {
          scanRunning = false;
        }
        post('rpc:reply', true, req.requestId);
        break;
      }

      case 'cancel-scan': {
        scanner.cancel();
        post('rpc:reply', true, req.requestId);
        break;
      }

      case 'reset-scan': {
        scanner.reset();
        post('rpc:reply', true, req.requestId);
        break;
      }

      default:
        post('rpc:reply', null, req.requestId);
    }
  });
}

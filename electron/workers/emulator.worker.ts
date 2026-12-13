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

const WORKER_LOG_THROTTLE_MS = 15_000;
const workerLogHistory = new Map<string, number>();

const scanner = new MemoryScanner();
const wsBroadcaster = new WsBroadcaster();
try {
  wsBroadcaster.start(8765);
} catch (err) {
  postWorkerLog('error', 'Worker:WsBroadcaster', 'Falha ao iniciar servidor WebSocket na porta 8765', {
    port: 8765
  }, err);
}

function post(type: string, payload?: unknown, requestId?: string): void {
  parentPort?.postMessage({ type, payload, requestId });
}

function postWorkerLog(
  level: 'error' | 'warn' | 'info' | 'debug',
  scope: string,
  message: string,
  context?: Record<string, unknown>,
  err?: unknown
): void {
  if (level === 'error' || level === 'warn') {
    const key = `${level}:${scope}:${message}`;
    const now = Date.now();
    const last = workerLogHistory.get(key) ?? 0;
    if (now - last < WORKER_LOG_THROTTLE_MS) {
      return;
    }
    workerLogHistory.set(key, now);
    if (workerLogHistory.size > 200) {
      const first = workerLogHistory.keys().next().value;
      if (first) {
        workerLogHistory.delete(first);
      }
    }
  }
  const errObj = err instanceof Error ? err : undefined;
  post('worker:log', {
    level,
    scope,
    message: errObj ? `${message}: ${errObj.message}` : message,
    context: {
      ...(context ?? {}),
      ...(currentGameId ? { gameId: currentGameId } : {}),
      ...(activeAdapter ? { emulator: activeAdapter.kind } : {})
    },
    stack: errObj?.stack
  });
}

process.on('uncaughtException', (err) => {
  postWorkerLog('error', 'Worker:uncaughtException', 'Excecao nao tratada na worker thread', undefined, err);
});

process.on('unhandledRejection', (reason) => {
  const err = reason instanceof Error ? reason : new Error(String(reason));
  postWorkerLog('error', 'Worker:unhandledRejection', 'Promise rejeitada na worker thread', undefined, err);
});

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
    } catch (err) {
      postWorkerLog(
        'error',
        'Worker:polling',
        'Falha durante ciclo de leitura de telemetria',
        { resolverType: config.resolverType ?? 'generic', addressHex: config.addressHex },
        err
      );
    } finally {
      pollInFlight = false;
    }
  }, interval);
}

if (parentPort) {
  post('worker:ready', { status: 'standby', wsPort: 8765 });

  parentPort.on('message', async (req: WorkerRequest) => {
    try {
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
          postWorkerLog('info', 'Worker:connect', 'Resultado de tentativa de vinculo com emulador', {
            emulator,
            host: host || '127.0.0.1',
            port: Number(port),
            connected: status.connected,
            memoryValid: status.memoryValid,
            warning: status.warning
          });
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
          const pollCfg = req.payload as MemoryPollConfig;
          startPolling(pollCfg);
          postWorkerLog('info', 'Worker:polling', 'Polling continuo iniciado', {
            resolverType: pollCfg?.resolverType ?? 'generic',
            addressHex: pollCfg?.addressHex,
            pollIntervalMs: pollCfg?.pollIntervalMs
          });
          post('rpc:reply', true, req.requestId);
          break;
        }

        case 'stop-polling': {
          stopPolling();
          postWorkerLog('info', 'Worker:polling', 'Polling continuo pausado');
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
          } catch (scanErr) {
            postWorkerLog(
              'error',
              'Worker:scanner',
              'Erro durante escaneamento de memoria',
              { mode, condition, startHex, endHex },
              scanErr
            );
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
    } catch (err) {
      postWorkerLog(
        'error',
        'Worker:rpc',
        `Falha ao processar comando RPC "${req.action}"`,
        { action: req.action },
        err
      );
      post('rpc:reply', null, req.requestId);
    }
  });
}

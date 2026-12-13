import { Injectable, signal } from '@angular/core';
import {
  addBreadcrumb,
  captureException as sentryCaptureException,
  init as initSentryAngular,
  setContext,
  setTag,
  withScope
} from '@sentry/angular';
import { GENERATED_RUNTIME_ENV } from '../config/runtime-env.generated';
import { LogLevel, RuntimeTelemetryEnv } from '../config/runtime-env.model';

export interface DiagnosticLogEntry {
  timestamp: string;
  level: LogLevel;
  scope: string;
  message: string;
  context?: Record<string, unknown>;
  stack?: string;
}

const MAX_BUFFER_ENTRIES = 200;
const THROTTLE_WINDOW_MS = 15_000;

@Injectable({ providedIn: 'root' })
export class LoggerService {
  readonly sentryActive = signal<boolean>(false);
  readonly logsPath = signal<string>('');
  readonly environment = signal<string>(GENERATED_RUNTIME_ENV.sentryEnvironment || 'development');
  readonly recentEntriesCount = signal<number>(0);

  private initialized = false;
  private initPromise: Promise<void> | null = null;
  private readonly buffer: DiagnosticLogEntry[] = [];
  private readonly throttleMap = new Map<string, number>();
  private readonly recentErrorObjects = new WeakSet<object>();

  initialize(overrideEnv?: Partial<RuntimeTelemetryEnv>): Promise<void> {
    if (this.initPromise) {
      return this.initPromise;
    }
    this.initPromise = this.performInit(overrideEnv);
    return this.initPromise;
  }

  private async performInit(overrideEnv?: Partial<RuntimeTelemetryEnv>): Promise<void> {
    if (this.initialized) {
      return;
    }
    this.initialized = true;

    let cfg: RuntimeTelemetryEnv & { sentryEnabled?: boolean } = {
      ...GENERATED_RUNTIME_ENV,
      release: 'gamelivemap@0.1.0',
      ...(overrideEnv ?? {})
    };

    if (!overrideEnv && typeof window !== 'undefined' && window.gameLiveMapDesktop?.getTelemetryConfig) {
      try {
        const desktopCfg = await window.gameLiveMapDesktop.getTelemetryConfig();
        if (desktopCfg) {
          cfg = {
            sentryDsn: desktopCfg.sentryDsn || cfg.sentryDsn,
            sentryEnvironment: desktopCfg.sentryEnvironment || cfg.sentryEnvironment,
            tracesSampleRate:
              typeof desktopCfg.tracesSampleRate === 'number'
                ? desktopCfg.tracesSampleRate
                : cfg.tracesSampleRate,
            logLevel: desktopCfg.logLevel || cfg.logLevel,
            release: desktopCfg.release || cfg.release,
            logsPath: desktopCfg.logsPath || '',
            sentryEnabled: desktopCfg.sentryEnabled
          };
        }
      } catch {
        // Fallback silencioso para GENERATED_RUNTIME_ENV
      }
    }

    this.environment.set(cfg.sentryEnvironment || 'development');
    this.logsPath.set(cfg.logsPath || '');

    const dsn = (cfg.sentryDsn || '').trim();
    if (dsn.length > 0) {
      try {
        initSentryAngular({
          dsn,
          environment: cfg.sentryEnvironment || 'development',
          release: cfg.release || 'gamelivemap@0.1.0',
          tracesSampleRate: cfg.tracesSampleRate ?? 0.2
        });
        this.sentryActive.set(true);
      } catch {
        this.sentryActive.set(false);
      }
    }

    this.registerBrowserGlobalListeners();
    this.info('Renderer:Boot', 'LoggerService inicializado', {
      environment: this.environment(),
      sentryActive: this.sentryActive(),
      desktopBridge: Boolean(typeof window !== 'undefined' && window.gameLiveMapDesktop)
    });
  }

  private registerBrowserGlobalListeners(): void {
    if (typeof window === 'undefined') {
      return;
    }
    window.addEventListener('error', (event: ErrorEvent) => {
      const targetErr = event.error ?? new Error(event.message || 'Window error event');
      if (typeof targetErr === 'object' && targetErr !== null && this.recentErrorObjects.has(targetErr)) {
        return;
      }
      this.captureException(targetErr, 'Window:onerror', {
        filename: event.filename,
        lineno: event.lineno,
        colno: event.colno
      });
    });

    window.addEventListener('unhandledrejection', (event: PromiseRejectionEvent) => {
      const reason = event.reason;
      if (typeof reason === 'object' && reason !== null && this.recentErrorObjects.has(reason)) {
        return;
      }
      this.captureException(reason, 'Window:unhandledrejection');
    });
  }

  private shouldThrottle(level: LogLevel, scope: string, message: string): boolean {
    if (level !== 'error' && level !== 'warn') {
      return false;
    }
    const key = `${level}:${scope}:${message.slice(0, 160)}`;
    const now = Date.now();
    const prev = this.throttleMap.get(key) ?? 0;
    if (now - prev < THROTTLE_WINDOW_MS) {
      return true;
    }
    this.throttleMap.set(key, now);
    if (this.throttleMap.size > 300) {
      const oldest = this.throttleMap.keys().next().value;
      if (oldest) {
        this.throttleMap.delete(oldest);
      }
    }
    return false;
  }

  private sanitizeContext(ctx?: Record<string, unknown>): Record<string, unknown> | undefined {
    if (!ctx || typeof ctx !== 'object') {
      return undefined;
    }
    const clean: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(ctx)) {
      const lower = k.toLowerCase();
      if (lower.includes('dsn') || lower.includes('secret') || lower.includes('token') || lower.includes('password')) {
        clean[k] = '[REDACTED]';
      } else {
        clean[k] = v;
      }
    }
    return clean;
  }

  private appendEntry(entry: DiagnosticLogEntry): void {
    this.buffer.push(entry);
    if (this.buffer.length > MAX_BUFFER_ENTRIES) {
      this.buffer.shift();
    }
    this.recentEntriesCount.set(this.buffer.length);
  }

  private record(
    level: LogLevel,
    scope: string,
    message: string,
    context?: Record<string, unknown>,
    stack?: string,
    forwardToSentryOnMain = false
  ): void {
    if (this.shouldThrottle(level, scope, message)) {
      return;
    }
    const cleanContext = this.sanitizeContext(context);
    const entry: DiagnosticLogEntry = {
      timestamp: new Date().toISOString(),
      level,
      scope,
      message,
      ...(cleanContext ? { context: cleanContext } : {}),
      ...(stack ? { stack } : {})
    };
    this.appendEntry(entry);

    if (typeof window !== 'undefined' && window.gameLiveMapDesktop?.writeLog) {
      void window.gameLiveMapDesktop
        .writeLog({
          level,
          scope: `Renderer:${scope}`,
          message,
          context: cleanContext,
          stack,
          forwardToSentry: forwardToSentryOnMain
        })
        .catch(() => undefined);
    } else {
      const prefix = `[${scope}] ${message}`;
      if (level === 'error') {
        console.error(prefix, cleanContext ?? '', stack ?? '');
      } else if (level === 'warn') {
        console.warn(prefix, cleanContext ?? '');
      } else if (level === 'info') {
        console.info(prefix, cleanContext ?? '');
      }
    }

    if (this.sentryActive() && (level === 'info' || level === 'warn' || level === 'error')) {
      try {
        addBreadcrumb({
          category: scope,
          message,
          level: level === 'warn' ? 'warning' : level,
          data: cleanContext
        });
      } catch {
        // Ignora erro interno do SDK
      }
    }
  }

  debug(scope: string, message: string, context?: Record<string, unknown>): void {
    this.record('debug', scope, message, context);
  }

  info(scope: string, message: string, context?: Record<string, unknown>): void {
    this.record('info', scope, message, context);
  }

  warn(scope: string, message: string, context?: Record<string, unknown>): void {
    this.record('warn', scope, message, context);
  }

  error(scope: string, message: string, context?: Record<string, unknown>): void {
    this.record('error', scope, message, context);
  }

  captureException(err: unknown, scope: string, context?: Record<string, unknown>): void {
    if (typeof err === 'object' && err !== null) {
      this.recentErrorObjects.add(err);
    }
    const unwrapped = this.unwrapAngularError(err);
    if (typeof unwrapped === 'object' && unwrapped !== null) {
      this.recentErrorObjects.add(unwrapped);
    }

    const errorObj =
      unwrapped instanceof Error
        ? unwrapped
        : new Error(typeof unwrapped === 'string' ? unwrapped : JSON.stringify(unwrapped ?? 'Erro desconhecido'));

    const cleanContext = this.sanitizeContext(context);
    const shouldMainForward = !this.sentryActive();
    this.record(
      'error',
      scope,
      `${errorObj.name}: ${errorObj.message}`,
      cleanContext,
      errorObj.stack,
      shouldMainForward
    );

    if (this.sentryActive()) {
      try {
        withScope((s) => {
          s.setTag('glm.scope', scope);
          if (cleanContext) {
            s.setContext('details', cleanContext);
          }
          sentryCaptureException(errorObj);
        });
      } catch {
        // Ignora falha de rede/transporte Sentry
      }
    }
  }

  setSessionContext(tags: {
    platform?: string;
    gameId?: string;
    presetId?: string;
    mapEngine?: string;
    emulator?: string;
  }): void {
    if (!this.sentryActive()) {
      return;
    }
    try {
      if (tags.platform) setTag('glm.platform', tags.platform);
      if (tags.gameId !== undefined) setTag('glm.game_id', tags.gameId || 'none');
      if (tags.presetId !== undefined) setTag('glm.preset_id', tags.presetId || 'none');
      if (tags.mapEngine) setTag('glm.map_engine', tags.mapEngine);
      if (tags.emulator) setTag('glm.emulator', tags.emulator);
      setContext('glm_session', { ...tags });
    } catch {
      // Ignora erro interno do SDK
    }
  }

  getRecentEntries(): DiagnosticLogEntry[] {
    return [...this.buffer];
  }

  async openLogsFolder(): Promise<string | null> {
    if (typeof window !== 'undefined' && window.gameLiveMapDesktop?.openLogsFolder) {
      return window.gameLiveMapDesktop.openLogsFolder();
    }
    return null;
  }

  exportSessionLogs(): void {
    if (typeof document === 'undefined') {
      return;
    }
    const payload = {
      exportedAt: new Date().toISOString(),
      environment: this.environment(),
      sentryActive: this.sentryActive(),
      entries: this.getRecentEntries()
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `gamelivemap-logs-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  private unwrapAngularError(err: unknown): unknown {
    if (err && typeof err === 'object' && 'rejection' in err) {
      const rej = (err as { rejection?: unknown }).rejection;
      if (rej) {
        return rej;
      }
    }
    if (err && typeof err === 'object' && 'ngOriginalError' in err) {
      const orig = (err as { ngOriginalError?: unknown }).ngOriginalError;
      if (orig) {
        return orig;
      }
    }
    return err;
  }
}


import { app } from 'electron';
import * as dotenv from 'dotenv';
import log from 'electron-log/main';
import * as SentryMain from '@sentry/electron/main';
import * as fs from 'fs';
import * as path from 'path';

export type AppLogLevel = 'error' | 'warn' | 'info' | 'verbose' | 'debug';

export interface ExternalLogPayload {
  level: AppLogLevel;
  scope: string;
  message: string;
  context?: Record<string, unknown>;
  stack?: string;
  forwardToSentry?: boolean;
}

export interface PublicTelemetryConfig {
  sentryDsn: string;
  sentryEnabled: boolean;
  sentryEnvironment: string;
  tracesSampleRate: number;
  logLevel: AppLogLevel;
  release: string;
  logsPath: string;
}

const VALID_LOG_LEVELS = new Set<AppLogLevel>(['error', 'warn', 'info', 'verbose', 'debug']);
const THROTTLE_WINDOW_MS = 15_000;
const throttleRegistry = new Map<string, { lastAt: number; suppressedCount: number }>();

let initialized = false;
let sentryEnabled = false;
let resolvedConfig: PublicTelemetryConfig = {
  sentryDsn: '',
  sentryEnabled: false,
  sentryEnvironment: 'development',
  tracesSampleRate: 0.2,
  logLevel: 'info',
  release: 'gamelivemap@0.1.0',
  logsPath: ''
};

function loadEnvFiles(): void {
  const roots = new Set<string>([
    process.cwd(),
    path.resolve(__dirname, '..', '..')
  ]);
  if (typeof process.resourcesPath === 'string' && process.resourcesPath) {
    roots.add(process.resourcesPath);
  }
  try {
    if (app && typeof app.getAppPath === 'function') {
      roots.add(app.getAppPath());
    }
  } catch {
    // app ainda não inicializado
  }

  // .env.local tem prioridade sobre .env (dotenv não sobrescreve chaves já existentes por padrão)
  for (const fileName of ['.env.local', '.env']) {
    for (const root of roots) {
      const candidate = path.join(root, fileName);
      if (fs.existsSync(candidate)) {
        dotenv.config({ path: candidate, quiet: true });
      }
    }
  }
}

function normalizeLogLevel(raw?: string, fallback: AppLogLevel = 'info'): AppLogLevel {
  const lower = (raw || '').trim().toLowerCase() as AppLogLevel;
  return VALID_LOG_LEVELS.has(lower) ? lower : fallback;
}

function shouldThrottle(level: AppLogLevel, scope: string, message: string): {
  skip: boolean;
  suppressedSinceLast: number;
} {
  if (level !== 'error' && level !== 'warn') {
    return { skip: false, suppressedSinceLast: 0 };
  }
  const key = `${level}:${scope}:${message.slice(0, 160)}`;
  const now = Date.now();
  const prev = throttleRegistry.get(key);
  if (prev && now - prev.lastAt < THROTTLE_WINDOW_MS) {
    prev.suppressedCount += 1;
    return { skip: true, suppressedSinceLast: 0 };
  }
  const suppressedSinceLast = prev?.suppressedCount ?? 0;
  throttleRegistry.set(key, { lastAt: now, suppressedCount: 0 });
  if (throttleRegistry.size > 400) {
    const firstKey = throttleRegistry.keys().next().value;
    if (firstKey) {
      throttleRegistry.delete(firstKey);
    }
  }
  return { skip: false, suppressedSinceLast };
}

function sanitizeContext(ctx?: Record<string, unknown>): Record<string, unknown> | undefined {
  if (!ctx || typeof ctx !== 'object') {
    return undefined;
  }
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(ctx)) {
    const keyLower = k.toLowerCase();
    if (keyLower.includes('dsn') || keyLower.includes('token') || keyLower.includes('secret') || keyLower.includes('password')) {
      clean[k] = '[REDACTED]';
      continue;
    }
    clean[k] = v;
  }
  return clean;
}

function formatLine(
  scope: string,
  message: string,
  context?: Record<string, unknown>,
  suppressedCount = 0
): string {
  const safeScope = scope ? `[${scope}]` : '[App]';
  const suppressedSuffix = suppressedCount > 0 ? ` (+${suppressedCount} repeticoes suprimidas)` : '';
  const cleanCtx = sanitizeContext(context);
  if (!cleanCtx || Object.keys(cleanCtx).length === 0) {
    return `${safeScope} ${message}${suppressedSuffix}`;
  }
  try {
    return `${safeScope} ${message}${suppressedSuffix} | ${JSON.stringify(cleanCtx)}`;
  } catch {
    return `${safeScope} ${message}${suppressedSuffix}`;
  }
}

export function initMainObservability(isDev: boolean): PublicTelemetryConfig {
  if (initialized) {
    return resolvedConfig;
  }
  initialized = true;

  loadEnvFiles();

  const sentryDsn = (process.env['SENTRY_DSN'] || '').trim();
  const sentryEnvironment =
    (process.env['SENTRY_ENVIRONMENT'] || '').trim() || (isDev ? 'development' : 'production');
  const rawRate = Number(process.env['SENTRY_TRACES_SAMPLE_RATE'] ?? '0.2');
  const tracesSampleRate = Number.isFinite(rawRate) ? Math.max(0, Math.min(1, rawRate)) : 0.2;
  const logLevel = normalizeLogLevel(process.env['LOG_LEVEL'], isDev ? 'debug' : 'info');

  let version = '0.1.0';
  try {
    version = app.getVersion() || '0.1.0';
  } catch {
    // Fallback
  }
  const release = `gamelivemap@${version}`;

  log.transports.file.maxSize = 5 * 1024 * 1024;
  log.transports.file.format = '[{y}-{m}-{d} {h}:{i}:{s}.{ms}] [{level}] {text}';
  log.transports.file.level = logLevel;
  log.transports.console.level = isDev ? logLevel : 'warn';

  let logsPath = '';
  try {
    const logFile = log.transports.file.getFile();
    logsPath = logFile?.path ? path.dirname(logFile.path) : app.getPath('logs');
  } catch {
    try {
      logsPath = app.getPath('logs');
    } catch {
      logsPath = '';
    }
  }

  if (sentryDsn.length > 0) {
    try {
      SentryMain.init({
        dsn: sentryDsn,
        environment: sentryEnvironment,
        release,
        tracesSampleRate,
        integrations: (defaults) => defaults.filter((i) => i.name !== 'PreloadInjection'),
        beforeSend(event) {
          const firstMsg = event.exception?.values?.[0]?.value || event.message || '';
          if (firstMsg.includes('ERR_ABORTED')) {
            return null;
          }
          return event;
        }
      });
      sentryEnabled = true;
    } catch (err) {
      sentryEnabled = false;
      const errMsg = err instanceof Error ? err.message : String(err);
      log.warn(`[Observability] Falha ao inicializar Sentry Main: ${errMsg}`);
    }
  }

  resolvedConfig = {
    sentryDsn,
    sentryEnabled,
    sentryEnvironment,
    tracesSampleRate,
    logLevel,
    release,
    logsPath
  };

  process.on('uncaughtException', (err) => {
    captureMainException(err, 'Main:uncaughtException');
  });

  process.on('unhandledRejection', (reason) => {
    captureMainException(reason, 'Main:unhandledRejection');
  });

  logInfo('Observability', 'Sistema de logs inicializado', {
    environment: sentryEnvironment,
    release,
    logLevel,
    sentryEnabled,
    logsPath
  });

  return resolvedConfig;
}

export function getPublicTelemetryConfig(): PublicTelemetryConfig {
  if (!resolvedConfig.logsPath) {
    try {
      const logFile = log.transports.file.getFile();
      resolvedConfig = {
        ...resolvedConfig,
        logsPath: logFile?.path ? path.dirname(logFile.path) : app.getPath('logs')
      };
    } catch {
      // Ignora
    }
  }
  return { ...resolvedConfig };
}

export function getLogsDirectoryPath(): string {
  const cfg = getPublicTelemetryConfig();
  if (cfg.logsPath && !fs.existsSync(cfg.logsPath)) {
    fs.mkdirSync(cfg.logsPath, { recursive: true });
  }
  return cfg.logsPath;
}

export function logMessage(
  level: AppLogLevel,
  scope: string,
  message: string,
  context?: Record<string, unknown>
): void {
  const { skip, suppressedSinceLast } = shouldThrottle(level, scope, message);
  if (skip) {
    return;
  }
  const line = formatLine(scope, message, context, suppressedSinceLast);
  switch (level) {
    case 'error':
      log.error(line);
      break;
    case 'warn':
      log.warn(line);
      break;
    case 'verbose':
      log.verbose(line);
      break;
    case 'debug':
      log.debug(line);
      break;
    default:
      log.info(line);
      break;
  }

  if (sentryEnabled && (level === 'info' || level === 'warn' || level === 'error')) {
    try {
      SentryMain.addBreadcrumb({
        category: scope,
        message,
        level: level === 'warn' ? 'warning' : level,
        data: sanitizeContext(context)
      });
    } catch {
      // Ignora erro interno de breadcrumb
    }
  }
}

export function logDebug(scope: string, message: string, context?: Record<string, unknown>): void {
  logMessage('debug', scope, message, context);
}

export function logInfo(scope: string, message: string, context?: Record<string, unknown>): void {
  logMessage('info', scope, message, context);
}

export function logWarn(scope: string, message: string, context?: Record<string, unknown>): void {
  logMessage('warn', scope, message, context);
}

export function logError(scope: string, message: string, context?: Record<string, unknown>): void {
  logMessage('error', scope, message, context);
}

export function captureMainException(
  err: unknown,
  scope: string,
  context?: Record<string, unknown>
): void {
  const errorObj =
    err instanceof Error
      ? err
      : new Error(typeof err === 'string' ? err : JSON.stringify(err ?? 'Unknown error'));
  const { skip, suppressedSinceLast } = shouldThrottle('error', scope, errorObj.message);
  if (skip) {
    return;
  }
  const cleanCtx = sanitizeContext(context);
  const line = formatLine(
    scope,
    `${errorObj.name}: ${errorObj.message}`,
    cleanCtx,
    suppressedSinceLast
  );
  log.error(errorObj.stack ? `${line}\n${errorObj.stack}` : line);

  if (sentryEnabled) {
    try {
      SentryMain.withScope((s) => {
        s.setTag('glm.scope', scope);
        if (cleanCtx) {
          s.setContext('details', cleanCtx);
        }
        SentryMain.captureException(errorObj);
      });
    } catch {
      // Ignora falha de envio Sentry
    }
  }
}

export function handleExternalLog(payload: ExternalLogPayload): void {
  if (!payload || typeof payload !== 'object') {
    return;
  }
  const level = normalizeLogLevel(payload.level, 'info');
  const scope = String(payload.scope || 'External').slice(0, 64);
  const message = String(payload.message || '').slice(0, 2000);
  if (!message) {
    return;
  }

  if (level === 'error' && (payload.stack || payload.forwardToSentry)) {
    const err = new Error(message);
    if (payload.stack) {
      err.stack = payload.stack;
    }
    if (payload.forwardToSentry) {
      captureMainException(err, scope, payload.context);
      return;
    }
    const { skip, suppressedSinceLast } = shouldThrottle('error', scope, message);
    if (!skip) {
      const line = formatLine(scope, message, payload.context, suppressedSinceLast);
      log.error(payload.stack ? `${line}\n${payload.stack}` : line);
    }
    return;
  }

  logMessage(level, scope, message, payload.context);
}

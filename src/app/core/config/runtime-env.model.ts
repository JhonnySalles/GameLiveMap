export type LogLevel = 'error' | 'warn' | 'info' | 'verbose' | 'debug';

export interface RuntimeTelemetryEnv {
  sentryDsn: string;
  sentryEnvironment: string;
  tracesSampleRate: number;
  logLevel: string;
  release?: string;
  logsPath?: string;
}


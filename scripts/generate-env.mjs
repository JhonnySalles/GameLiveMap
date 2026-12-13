import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '..');

function parseEnvFile(filePath) {
  const result = {};
  if (!fs.existsSync(filePath)) {
    return result;
  }
  const content = fs.readFileSync(filePath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) {
      continue;
    }
    const eqIndex = line.indexOf('=');
    if (eqIndex <= 0) {
      continue;
    }
    const key = line.slice(0, eqIndex).trim();
    let val = line.slice(eqIndex + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    result[key] = val;
  }
  return result;
}

const baseEnv = parseEnvFile(path.join(projectRoot, '.env'));
const localEnv = parseEnvFile(path.join(projectRoot, '.env.local'));
const merged = {
  ...baseEnv,
  ...localEnv
};

const getVal = (key, fallback = '') => {
  if (process.env[key] !== undefined && process.env[key] !== '') {
    return String(process.env[key]);
  }
  return merged[key] !== undefined ? String(merged[key]) : fallback;
};

const sentryDsn = getVal('SENTRY_DSN', '');
const sentryEnvironment = getVal('SENTRY_ENVIRONMENT', 'development');
const rawSampleRate = Number(getVal('SENTRY_TRACES_SAMPLE_RATE', '0.2'));
const tracesSampleRate = Number.isFinite(rawSampleRate)
  ? Math.max(0, Math.min(1, rawSampleRate))
  : 0.2;
const logLevel = getVal('LOG_LEVEL', 'info');

const outDir = path.join(projectRoot, 'src', 'app', 'core', 'config');
fs.mkdirSync(outDir, { recursive: true });
const outFile = path.join(outDir, 'runtime-env.generated.ts');

const tsContent = `// Arquivo gerado automaticamente por scripts/generate-env.mjs — nao edite manualmente.
import { RuntimeTelemetryEnv } from './runtime-env.model';

export const GENERATED_RUNTIME_ENV: RuntimeTelemetryEnv = {
  sentryDsn: ${JSON.stringify(sentryDsn)},
  sentryEnvironment: ${JSON.stringify(sentryEnvironment)},
  tracesSampleRate: ${tracesSampleRate},
  logLevel: ${JSON.stringify(logLevel)}
};
`;

fs.writeFileSync(outFile, tsContent, 'utf8');
console.log('[env] Configuracao de runtime gerada com sucesso.');


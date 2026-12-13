import { TestBed } from '@angular/core/testing';
import { GlobalErrorHandler } from '../handlers/global-error.handler';
import { LoggerService } from './logger.service';
import { DesktopBridge } from './platform.service';

describe('LoggerService & GlobalErrorHandler', () => {
  let logger: LoggerService;
  let originalDesktopBridge: DesktopBridge | undefined;

  beforeEach(() => {
    originalDesktopBridge = window.gameLiveMapDesktop;
    delete window.gameLiveMapDesktop;

    TestBed.configureTestingModule({
      providers: [LoggerService, GlobalErrorHandler]
    });
    logger = TestBed.inject(LoggerService);
  });

  afterEach(() => {
    if (originalDesktopBridge) {
      window.gameLiveMapDesktop = originalDesktopBridge;
    } else {
      delete window.gameLiveMapDesktop;
    }
  });

  it('deve inicializar com seguranca mesmo quando SENTRY_DSN estiver vazio e registrar no buffer local', async () => {
    await logger.initialize({ sentryDsn: '' });

    expect(logger.sentryActive()).toBeFalse();
    logger.info('UnitTest', 'Evento informativo de teste', { mapa: 'JeanRopke' });

    const entries = logger.getRecentEntries();
    expect(entries.length).toBeGreaterThanOrEqual(2);
    const last = entries[entries.length - 1];
    expect(last.level).toBe('info');
    expect(last.scope).toBe('UnitTest');
    expect(last.message).toBe('Evento informativo de teste');
    expect(last.context).toEqual({ mapa: 'JeanRopke' });
  });

  it('deve mascarar chaves sensiveis (dsn, token, secret) no contexto dos logs', () => {
    logger.info('SecurityTest', 'Configuracao verificada', {
      sentryDsn: 'https://secret@o1.ingest.sentry.io/123',
      apiToken: 'abc-123',
      safeKey: 'ok'
    });

    const entries = logger.getRecentEntries();
    const last = entries[entries.length - 1];
    expect(last.context).toEqual({
      sentryDsn: '[REDACTED]',
      apiToken: '[REDACTED]',
      safeKey: 'ok'
    });
  });

  it('deve encaminhar logs e erros para o desktop bridge (electron-log) com deduplicacao', () => {
    const writeLogSpy = jasmine.createSpy('writeLog').and.returnValue(Promise.resolve(true));
    window.gameLiveMapDesktop = {
      writeLog: writeLogSpy
    } as unknown as DesktopBridge;

    const err = new Error('Falha de leitura simulada');
    logger.captureException(err, 'PollingTest', { addressHex: '0x00510380' });
    // Segunda chamada identica imediata deve ser suprimida pelo rate-limit
    logger.captureException(new Error('Falha de leitura simulada'), 'PollingTest', {
      addressHex: '0x00510380'
    });

    expect(writeLogSpy).toHaveBeenCalledTimes(1);
    const payload = writeLogSpy.calls.mostRecent().args[0];
    expect(payload.level).toBe('error');
    expect(payload.scope).toBe('Renderer:PollingTest');
    expect(payload.message).toContain('Falha de leitura simulada');
    expect(payload.stack).toBeTruthy();
  });

  it('GlobalErrorHandler deve desembrulhar erros de Promise/Zone e registrar no LoggerService', () => {
    const handler = TestBed.inject(GlobalErrorHandler);
    const innerError = new Error('Rejeicao assincrona de teste');

    handler.handleError({ rejection: innerError });

    const entries = logger.getRecentEntries();
    const last = entries[entries.length - 1];
    expect(last.level).toBe('error');
    expect(last.scope).toBe('Angular:ErrorHandler');
    expect(last.message).toContain('Rejeicao assincrona de teste');
  });
});


import { bootstrapApplication } from '@angular/platform-browser';
import { captureException } from '@sentry/angular';
import { appConfig } from './app/app.config';
import { App } from './app/app';

bootstrapApplication(App, appConfig).catch((err) => {
  console.error('[Bootstrap] Falha critica ao iniciar aplicacao Angular:', err);
  try {
    captureException(err);
  } catch {
    // Ignora caso Sentry não esteja inicializado
  }
});

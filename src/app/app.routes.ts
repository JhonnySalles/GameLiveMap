import { Routes } from '@angular/router';
import { MapHubComponent } from './features/map-hub/map-hub.component';

export const routes: Routes = [
  { path: '', component: MapHubComponent },
  {
    path: 'save-converter',
    loadComponent: () =>
      import('./features/save-converter/save-converter.component').then(
        (m) => m.SaveConverterComponent
      )
  },
  { path: '**', redirectTo: '' }
];

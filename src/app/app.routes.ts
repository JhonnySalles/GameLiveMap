import { Routes } from '@angular/router';
import { MapHubComponent } from './features/map-hub/map-hub.component';

export const routes: Routes = [
  { path: '', component: MapHubComponent },
  { path: '**', redirectTo: '' }
];

import { BrowserWindow, WebContentsView, shell } from 'electron';
import * as path from 'path';

const TOP_BAR_HEIGHT = 48;

export class MapViewManager {
  private mapView: WebContentsView | null = null;
  private drawerWidth = 0;
  private hasLastPosition = false;

  constructor(private readonly mainWindow: BrowserWindow) {
    this.mainWindow.on('resize', () => this.updateBounds());
  }

  private ensureView(): WebContentsView {
    if (this.mapView) {
      return this.mapView;
    }

    this.mapView = new WebContentsView({
      webPreferences: {
        preload: path.join(__dirname, 'map-preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false
      }
    });

    this.mapView.webContents.setWindowOpenHandler(({ url }) => {
      void this.loadUrl(url);
      return { action: 'deny' };
    });

    this.mapView.webContents.on('did-navigate', (_e, url) => {
      if (!this.mainWindow.isDestroyed()) {
        this.mainWindow.webContents.send('map:url-changed', url);
      }
    });

    this.mapView.webContents.on('did-navigate-in-page', (_e, url) => {
      if (!this.mainWindow.isDestroyed()) {
        this.mainWindow.webContents.send('map:url-changed', url);
      }
    });

    this.mainWindow.contentView.addChildView(this.mapView);
    this.updateBounds();
    return this.mapView;
  }

  async loadUrl(url: string): Promise<boolean> {
    const trimmed = url.trim();
    if (!trimmed.startsWith('http://') && !trimmed.startsWith('https://')) {
      return false;
    }
    const view = this.ensureView();
    view.setVisible(true);
    this.updateBounds();
    await view.webContents.loadURL(trimmed);
    return true;
  }

  setVisible(visible: boolean): void {
    if (this.mapView && !this.mainWindow.isDestroyed()) {
      this.mapView.setVisible(visible);
    }
  }

  setDrawerWidth(widthPx: number): void {
    this.drawerWidth = Math.max(0, widthPx);
    this.updateBounds();
  }

  updateBounds(): void {
    if (!this.mapView || this.mainWindow.isDestroyed()) {
      return;
    }
    const [width, height] = this.mainWindow.getContentSize();
    this.mapView.setBounds({
      x: 0,
      y: TOP_BAR_HEIGHT,
      width: Math.max(0, width - this.drawerWidth),
      height: Math.max(0, height - TOP_BAR_HEIGHT)
    });
  }

  updateMarker(payload: {
    mapX: number;
    mapY: number;
    angle?: number;
    iconDataUrl?: string;
    anchorBottom?: boolean;
  }): void {
    if (!this.mapView) {
      return;
    }
    this.hasLastPosition = true;
    this.mapView.webContents.send('glm:update-marker', payload);
  }

  setIcon(payload: { iconDataUrl: string; anchorBottom?: boolean }): void {
    if (!this.mapView) {
      return;
    }
    this.mapView.webContents.send('glm:set-icon', payload);
  }

  plotTestMarker(payload: { iconDataUrl: string; anchorBottom?: boolean }): boolean {
    if (!this.mapView) {
      return false;
    }
    this.hasLastPosition = true;
    this.mapView.webContents.send('glm:plot-test-marker', payload);
    return true;
  }

  centerOnPlayer(): boolean {
    if (!this.mapView || !this.hasLastPosition) {
      return false;
    }
    this.mapView.webContents.send('glm:center-player');
    return true;
  }

  openExternally(url: string): Promise<void> {
    return shell.openExternal(url);
  }

  destroy(): void {
    if (this.mapView && !this.mainWindow.isDestroyed()) {
      this.mainWindow.contentView.removeChildView(this.mapView);
    }
    this.mapView = null;
  }
}


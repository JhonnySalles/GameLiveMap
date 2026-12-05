import { WebSocket, WebSocketServer } from 'ws';

export class WsBroadcaster {
  private server: WebSocketServer | null = null;

  start(port = 8765): void {
    if (this.server) {
      return;
    }
    try {
      this.server = new WebSocketServer({ host: '0.0.0.0', port });
    } catch (err) {
      console.error('[WsBroadcaster] Falha ao iniciar servidor WS:', err);
    }
  }

  broadcast(payload: unknown): void {
    if (!this.server) {
      return;
    }
    const serialized = JSON.stringify(payload);
    for (const client of this.server.clients) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(serialized);
      }
    }
  }

  stop(): void {
    if (this.server) {
      this.server.close();
      this.server = null;
    }
  }
}


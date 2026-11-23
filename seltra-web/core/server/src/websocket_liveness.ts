export const WEBSOCKET_HEARTBEAT_INTERVAL_MS = 15_000;
export const WEBSOCKET_HEARTBEAT_TIMEOUT_MS = 45_000;

export class WebSocketLiveness {
  private lastActivityAt = Date.now();

  markAlive() {
    this.lastActivityAt = Date.now();
  }

  isTimedOut(now = Date.now()) {
    return now - this.lastActivityAt >= WEBSOCKET_HEARTBEAT_TIMEOUT_MS;
  }
}

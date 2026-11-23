import { describe, expect, it } from "vitest";
import {
  WEBSOCKET_HEARTBEAT_TIMEOUT_MS,
  WebSocketLiveness,
} from "../../server/src/websocket_liveness.js";

describe("WebSocketLiveness", () => {
  it("allows a missed pong while activity is still arriving", () => {
    const liveness = new WebSocketLiveness();
    const lastActivityAt = Date.now();

    expect(liveness.isTimedOut(lastActivityAt + WEBSOCKET_HEARTBEAT_TIMEOUT_MS - 1)).toBe(false);
    liveness.markAlive();
    expect(liveness.isTimedOut(Date.now() + WEBSOCKET_HEARTBEAT_TIMEOUT_MS - 1)).toBe(false);
  });

  it("times out only after the inactivity window elapses", () => {
    const liveness = new WebSocketLiveness();
    const lastActivityAt = Date.now();

    expect(liveness.isTimedOut(lastActivityAt + WEBSOCKET_HEARTBEAT_TIMEOUT_MS)).toBe(true);
  });
});

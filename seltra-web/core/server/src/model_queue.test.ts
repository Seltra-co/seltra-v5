import { describe, expect, it } from "vitest";
import { ModelQueue, QueueAbortedError, QueueTimeoutError } from "./model_queue.js";

const tick = () => new Promise((resolve) => setTimeout(resolve, 15));

describe("ModelQueue", () => {
  it("makes calls over the global limit wait, then serves them in order", async () => {
    const queue = new ModelQueue({ maxActive: 1, maxPerKey: 4, pollMs: 5 });
    const first = await queue.acquire({ key: "a", maxWaitMs: 1_000 });
    const order: string[] = [];
    const b = queue.acquire({ key: "b", maxWaitMs: 1_000 }).then((release) => { order.push("b"); release(); });
    const c = queue.acquire({ key: "c", maxWaitMs: 1_000 }).then((release) => { order.push("c"); release(); });
    expect(queue.status("b")).toMatchObject({ queued: true, position: 1 });
    expect(queue.status("c")).toMatchObject({ queued: true, position: 2 });
    first();
    await Promise.all([b, c]);
    expect(order).toEqual(["b", "c"]);
    expect(queue.snapshot()).toEqual({ active: 0, waiting: 0, retrying: 0 });
  });

  it("holds one workspace to its share without blocking the others", async () => {
    const queue = new ModelQueue({ maxActive: 10, maxPerKey: 1, pollMs: 5 });
    const held = await queue.acquire({ key: "a", maxWaitMs: 1_000 });
    let second = false;
    const waiting = queue.acquire({ key: "a", maxWaitMs: 1_000 }).then((release) => { second = true; release(); });
    const other = await queue.acquire({ key: "b", maxWaitMs: 1_000 });
    await tick();
    expect(second).toBe(false);
    held();
    other();
    await waiting;
    expect(second).toBe(true);
  });

  it("waits until a model has room again, with nothing else running", async () => {
    const queue = new ModelQueue({ maxActive: 5, maxPerKey: 5, pollMs: 5 });
    let room = false;
    let granted = false;
    const call = queue.acquire({ key: "a", ready: () => room, maxWaitMs: 1_000 }).then((release) => { granted = true; release(); });
    await tick();
    expect(granted).toBe(false);
    room = true;
    await call;
    expect(granted).toBe(true);
  });

  it("gives up only after the maximum wait, or when the caller leaves", async () => {
    const queue = new ModelQueue({ maxActive: 5, maxPerKey: 5, pollMs: 5 });
    await expect(queue.acquire({ key: "a", ready: () => false, maxWaitMs: 20 })).rejects.toBeInstanceOf(QueueTimeoutError);
    const controller = new AbortController();
    const call = queue.acquire({ key: "a", ready: () => false, maxWaitMs: 1_000, signal: controller.signal });
    controller.abort();
    await expect(call).rejects.toBeInstanceOf(QueueAbortedError);
    expect(queue.status("a").queued).toBe(false);
  });

  it("shows a call retrying against busy providers as waiting", () => {
    const queue = new ModelQueue({ maxActive: 5, maxPerKey: 5 });
    const end = queue.stall("a");
    expect(queue.status("a").queued).toBe(true);
    end();
    expect(queue.status("a").queued).toBe(false);
  });
});

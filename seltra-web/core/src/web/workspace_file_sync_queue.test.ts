import { WorkspaceFileSyncQueue } from "../../server/src/workspace_sync.js";

describe("WorkspaceFileSyncQueue", () => {
  it("serializes different sync scopes for the same workspace", async () => {
    const queue = new WorkspaceFileSyncQueue();
    const events: string[] = [];
    let signalFirstStarted!: () => void;
    let releaseFirst!: () => void;
    const firstStarted = new Promise<void>((resolve) => { signalFirstStarted = resolve; });
    const firstGate = new Promise<void>((resolve) => { releaseFirst = resolve; });

    const first = queue.run("workspace-1", "all", async () => {
      events.push("first:started");
      signalFirstStarted();
      await firstGate;
      events.push("first:finished");
      return { verified: true };
    });
    await firstStarted;

    const second = queue.run("workspace-1", "app:1", async () => {
      events.push("second:started");
      return { verified: true };
    });
    await Promise.resolve();
    expect(events).toEqual(["first:started"]);

    releaseFirst();
    await Promise.all([first, second]);
    expect(events).toEqual(["first:started", "first:finished", "second:started"]);
  });

  it("coalesces duplicate syncs and continues the queue after failures", async () => {
    const queue = new WorkspaceFileSyncQueue();
    const sync = vi.fn(async () => ({ verified: true }));
    const first = queue.run("workspace-1", "all", sync);
    const duplicate = queue.run("workspace-1", "all", sync);
    expect(duplicate).toBe(first);
    await first;

    const failed = queue.run("workspace-1", "all", async () => {
      throw new Error("temporary sync failure");
    });
    const next = queue.run("workspace-1", "app:1", async () => ({ verified: true }));
    await expect(failed).rejects.toThrow("temporary sync failure");
    await expect(next).resolves.toEqual({ verified: true });
  });
});

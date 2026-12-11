import { describe, expect, it, vi } from "vitest";
import { BriefGateway, canonicalJson, sandboxBriefCopy, type BriefCopyStore, type BriefView, type Exec } from "./brief_gateway.js";

const ID = { userId: "user-1", workspaceKey: "abc123def456", coreAppId: 7 };
const brief = (version: number, extra: Record<string, unknown> = {}): BriefView => ({ version, status: "draft", schemaVersion: 1, constraints: [], ...extra });

function memoryCopy(initial?: string) {
  let file = initial;
  const store: BriefCopyStore & { file: () => string | undefined; saves: number; writes: number } = {
    read: async () => file,
    write: async (json) => { file = json; store.writes += 1; },
    scheduleSave: () => { store.saves += 1; },
    file: () => file,
    saves: 0,
    writes: 0,
  };
  return store;
}

function backendWith(responses: Record<string, unknown>) {
  const calls: Array<{ route: string; payload: Record<string, unknown> }> = [];
  const call = vi.fn(async (route: string, payload: Record<string, unknown>) => {
    calls.push({ route, payload });
    const value = responses[route];
    if (value instanceof Error) throw value;
    return value;
  }) as unknown as <T>(route: string, payload: Record<string, unknown>) => Promise<T>;
  return { call, calls };
}

describe("BriefGateway", () => {
  it("forwards a change with the merchant identity and mirrors the result to .seltra/brief.json, then schedules a save", async () => {
    const v2 = brief(2, { constraints: ["Mobile first"] });
    const backend = backendWith({ patch: { brief: v2 } });
    const copy = memoryCopy();
    const gateway = new BriefGateway(backend.call, async () => copy, () => {});
    const result = await gateway.patch(ID, { baseVersion: 1, patch: { constraints: ["Mobile first"] }, by: "merchant" });
    expect(result).toEqual({ brief: v2, mirrored: true });
    expect(backend.calls[0]).toEqual({ route: "patch", payload: { ...ID, baseVersion: 1, patch: { constraints: ["Mobile first"] }, by: "merchant" } });
    expect(copy.file()).toBe(canonicalJson(v2));
    expect(copy.saves).toBe(1);
  });

  it("does not rewrite or re-save an identical copy (no empty GitHub commits)", async () => {
    const v2 = brief(2);
    const copy = memoryCopy(canonicalJson(v2));
    const gateway = new BriefGateway(backendWith({ approve: { brief: v2 } }).call, async () => copy, () => {});
    await gateway.approve(ID, { version: 2 });
    expect(copy.writes).toBe(0);
    expect(copy.saves).toBe(0);
  });

  it("never needs a sandbox: with none running the change still succeeds and is reported as not mirrored", async () => {
    const copyFor = vi.fn(async () => undefined);
    const gateway = new BriefGateway(backendWith({ "choose-direction": { brief: brief(3) } }).call, copyFor, () => {});
    expect(await gateway.chooseDirection(ID, { baseVersion: 2, directionId: "a", by: "merchant" })).toEqual({ brief: brief(3), mirrored: false });
    expect(copyFor).toHaveBeenCalledTimes(1);
  });

  it("a failed copy does not fail the change (the Backend is authoritative) and is logged", async () => {
    const log = vi.fn();
    const broken: BriefCopyStore = { read: async () => undefined, write: async () => { throw new Error("disk full"); }, scheduleSave: () => {} };
    const gateway = new BriefGateway(backendWith({ patch: { brief: brief(4) } }).call, async () => broken, log);
    expect((await gateway.patch(ID, { baseVersion: 3, patch: {}, by: "merchant" })).mirrored).toBe(false);
    expect(log).toHaveBeenCalledWith(expect.objectContaining({ event: "brief_mirror_failed", version: 4 }));
  });

  it("passes Backend conflicts straight through (stale approval is refused, nothing is written)", async () => {
    const stale = Object.assign(new Error("The plan changed. Review the current version."), { code: "BRIEF_STALE", status: 409 });
    const copy = memoryCopy();
    const gateway = new BriefGateway(backendWith({ approve: stale }).call, async () => copy, () => {});
    await expect(gateway.approve(ID, { version: 1 })).rejects.toMatchObject({ code: "BRIEF_STALE" });
    expect(copy.writes).toBe(0);
  });

  it("recovery: an empty Backend is seeded from the repo copy restored into the sandbox", async () => {
    const restored = canonicalJson(brief(5, { constraints: ["From GitHub"] }));
    const imported = brief(1, { constraints: ["From GitHub"] });
    const backend = backendWith({ get: { brief: null }, import: { imported: true, brief: imported } });
    const gateway = new BriefGateway(backend.call, async () => memoryCopy(restored), () => {});
    expect(await gateway.get(ID)).toEqual({ brief: imported });
    expect(backend.calls.map((c) => c.route)).toEqual(["get", "import"]);
    expect(backend.calls[1].payload).toEqual({ ...ID, file: restored });
  });

  it("when the copy and the Backend disagree, the Backend wins and the copy is rewritten", async () => {
    const latest = brief(6, { constraints: ["Newest"] });
    const copy = memoryCopy(canonicalJson(brief(5)));
    const gateway = new BriefGateway(backendWith({ get: { brief: latest } }).call, async () => copy, () => {});
    expect(await gateway.get(ID)).toEqual({ brief: latest });
    expect(copy.file()).toBe(canonicalJson(latest));
    expect(copy.saves).toBe(1);
  });

  it("reading a specific version never touches the sandbox", async () => {
    const copyFor = vi.fn(async () => memoryCopy());
    const gateway = new BriefGateway(backendWith({ get: { brief: brief(2) } }).call, copyFor, () => {});
    await gateway.get(ID, 2);
    expect(copyFor).not.toHaveBeenCalled();
  });

  it("hand-off asks the Backend for the exact version", async () => {
    const backend = backendWith({ handoff: { briefVersion: 3, brief: brief(3, { status: "approved" }), selectedDirection: { id: "a" } } });
    const gateway = new BriefGateway(backend.call, async () => undefined, () => {});
    expect((await gateway.handoff(ID, 3)).briefVersion).toBe(3);
    expect(backend.calls[0].payload).toEqual({ ...ID, version: 3 });
  });
});

describe("sandboxBriefCopy", () => {
  // A tiny stand-in for the sandbox shell: understands the read and the atomic write scripts.
  function fakeSandbox() {
    const files = new Map<string, string>();
    const exec: Exec = async (argv) => {
      const [, , script, , dir, arg] = argv;
      if (script.includes("base64 -d")) {
        files.set(`${dir}/.seltra/brief.json`, Buffer.from(arg, "base64").toString("utf8"));
        return { exitCode: 0, stdout: "" };
      }
      const file = files.get(`${dir}/.seltra/brief.json`);
      return file === undefined ? { exitCode: 1, stdout: "" } : { exitCode: 0, stdout: file.slice(0, Number(arg)) };
    };
    return { exec: vi.fn(exec), files };
  }

  it("round-trips unicode content through the atomic write", async () => {
    const sandbox = fakeSandbox();
    const copy = sandboxBriefCopy(sandbox.exec, "/workspace/apps/kente-shop", () => {});
    expect(await copy.read()).toBeUndefined();
    const json = canonicalJson(brief(1, { constraints: ["Prices in GH₵", "Twi greetings: Akwaaba"] }));
    await copy.write(json);
    expect(await copy.read()).toBe(json);
    const write = sandbox.exec.mock.calls.find(([argv]) => argv[2].includes("base64 -d"))![0];
    expect(write[2]).toContain('mv -f "$tmp" "$1/.seltra/brief.json"');
  });

  it("refuses directories outside the sandbox apps folder and oversized copies", async () => {
    expect(() => sandboxBriefCopy(fakeSandbox().exec, "/etc", () => {})).toThrow();
    expect(() => sandboxBriefCopy(fakeSandbox().exec, "/workspace/apps/../x", () => {})).toThrow();
    const copy = sandboxBriefCopy(fakeSandbox().exec, "/workspace/apps/a", () => {});
    await expect(copy.write("x".repeat(129 * 1024))).rejects.toThrow(/too large/);
  });

  it("produces the same bytes as the Backend's repo copy for the same brief (sorted keys, 2-space, newline)", () => {
    expect(canonicalJson({ b: 1, a: { d: [2, { z: 1, y: 0 }], c: "x" } })).toBe('{\n  "a": {\n    "c": "x",\n    "d": [\n      2,\n      {\n        "y": 0,\n        "z": 1\n      }\n    ]\n  },\n  "b": 1\n}\n');
  });
});

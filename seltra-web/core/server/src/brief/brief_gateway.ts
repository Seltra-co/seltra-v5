// Project Brief RPC at the gateway. The Backend is the authoritative store (versions, approval, conflicts);
// this layer authenticates the merchant, forwards the call, and keeps the durable repository copy
// (`.seltra/brief.json`) in step inside a sandbox that is ALREADY running. It never starts a sandbox: the
// copy reaches GitHub and R2 through the existing debounced save.

export const BRIEF_FILE = ".seltra/brief.json";
const MAX_COPY_BYTES = 128 * 1024;
const APP_DIR = /^\/workspace\/apps\/[A-Za-z0-9][A-Za-z0-9._-]{0,100}$/;

export type BriefView = { version: number; status: string; [key: string]: unknown };
export type BriefIdentity = { userId: string; workspaceKey: string; coreAppId: number };
export type BriefBackendCall = <T>(route: string, payload: Record<string, unknown>) => Promise<T>;

/** File access inside the running sandbox for one app; undefined when no sandbox is running. */
export type BriefCopyStore = {
  read(): Promise<string | undefined>;
  write(json: string): Promise<void>;
  /** Ask the existing durability layer to save (GitHub + R2), debounced. */
  scheduleSave(): void;
};

export type Exec = (argv: string[], options: { cwd: string; timeoutMs: number }) => Promise<{ exitCode: number; stdout: string; stderr?: string }>;

/** Stable JSON (sorted keys), byte-identical to the Backend's repo copy so unchanged briefs make no commit. */
export function canonicalJson(value: unknown): string {
  const sort = (v: unknown): unknown =>
    Array.isArray(v)
      ? v.map(sort)
      : v && typeof v === "object"
        ? Object.fromEntries(Object.keys(v as Record<string, unknown>).sort().map((k) => [k, sort((v as Record<string, unknown>)[k])]))
        : v;
  return JSON.stringify(sort(value), null, 2) + "\n";
}

/** Reads and writes `.seltra/brief.json` in one app directory. The write is atomic (temp file + rename). */
export function sandboxBriefCopy(exec: Exec, appDir: string, scheduleSave: () => void): BriefCopyStore {
  if (!APP_DIR.test(appDir)) throw new Error("App directory is outside the sandbox apps directory.");
  return {
    read: async () => {
      const result = await exec(["sh", "-c", 'test -f "$1/.seltra/brief.json" && head -c "$2" "$1/.seltra/brief.json"', "sh", appDir, String(MAX_COPY_BYTES)], { cwd: "/workspace", timeoutMs: 15_000 });
      return result.exitCode === 0 && result.stdout ? result.stdout : undefined;
    },
    write: async (json) => {
      if (Buffer.byteLength(json, "utf8") > MAX_COPY_BYTES) throw new Error("The plan is too large to save.");
      const encoded = Buffer.from(json, "utf8").toString("base64");
      const script = 'set -e; mkdir -p "$1/.seltra"; tmp="$1/.seltra/.brief.json.$$"; printf %s "$2" | base64 -d > "$tmp"; mv -f "$tmp" "$1/.seltra/brief.json"';
      const result = await exec(["sh", "-c", script, "sh", appDir, encoded], { cwd: "/workspace", timeoutMs: 15_000 });
      if (result.exitCode !== 0) throw new Error("The plan copy could not be written to the workspace.");
    },
    scheduleSave,
  };
}

export class BriefGateway {
  constructor(
    private readonly backend: BriefBackendCall,
    /** Resolves the copy store for a running sandbox, or undefined (no sandbox is started for this). */
    private readonly copyFor: (identity: BriefIdentity) => Promise<BriefCopyStore | undefined>,
    private readonly log: (event: Record<string, unknown>) => void = (event) => console.info(JSON.stringify(event)),
  ) {}

  /**
   * Latest brief (or a version). Recovery: when the Backend has none but the running sandbox holds a repo copy
   * (a project restored from GitHub), the copy seeds the Backend. When both exist and differ, the Backend wins
   * and the copy is rewritten.
   */
  async get(identity: BriefIdentity, version?: number): Promise<{ brief: BriefView | null }> {
    const result = await this.backend<{ brief: BriefView | null }>("get", { ...identity, ...(version ? { version } : {}) });
    if (version) return result;
    const copy = await this.safeCopy(identity);
    if (!copy) return result;
    if (!result.brief) {
      const file = await copy.read().catch(() => undefined);
      if (!file) return result;
      try {
        const imported = await this.backend<{ imported: boolean; brief: BriefView | null }>("import", { ...identity, file });
        this.log({ event: "brief_imported_from_repo", app: identity.coreAppId, imported: imported.imported });
        return { brief: imported.brief };
      } catch (error) {
        this.log({ event: "brief_import_failed", app: identity.coreAppId, code: codeOf(error) });
        return result;
      }
    }
    await this.mirror(identity, result.brief, copy);
    return result;
  }

  async patch(identity: BriefIdentity, input: { baseVersion: number; patch: unknown; by: "merchant" | "seltra"; originMode?: string; originRequest?: string }) {
    return this.change(identity, "patch", input);
  }

  async chooseDirection(identity: BriefIdentity, input: { baseVersion: number; directionId: string; by: "merchant" | "seltra" }) {
    return this.change(identity, "choose-direction", input);
  }

  async approve(identity: BriefIdentity, input: { version: number }) {
    return this.change(identity, "approve", input);
  }

  /** What Build receives for a Plan → Build dispatch: the exact approved version and the selected design. */
  handoff(identity: BriefIdentity, version: number) {
    return this.backend<{ briefVersion: number; brief: BriefView; selectedDirection: Record<string, unknown> | null }>("handoff", { ...identity, version });
  }

  private async change(identity: BriefIdentity, route: string, input: Record<string, unknown>): Promise<{ brief: BriefView; mirrored: boolean }> {
    const { brief } = await this.backend<{ brief: BriefView }>(route, { ...identity, ...input });
    const mirrored = await this.mirror(identity, brief);
    return { brief, mirrored };
  }

  /** Best effort: the Backend already holds the change; a failed copy is logged and retried on the next read. */
  private async mirror(identity: BriefIdentity, brief: BriefView, known?: BriefCopyStore): Promise<boolean> {
    const copy = known ?? (await this.safeCopy(identity));
    if (!copy) return false;
    try {
      const json = canonicalJson(brief);
      const current = await copy.read().catch(() => undefined);
      if (current === json) return true;
      await copy.write(json);
      copy.scheduleSave();
      return true;
    } catch (error) {
      this.log({ event: "brief_mirror_failed", app: identity.coreAppId, version: brief.version, code: codeOf(error) });
      return false;
    }
  }

  private async safeCopy(identity: BriefIdentity): Promise<BriefCopyStore | undefined> {
    try {
      return await this.copyFor(identity);
    } catch {
      return undefined;
    }
  }
}

function codeOf(error: unknown): string {
  if (error && typeof error === "object" && "code" in error && typeof (error as { code: unknown }).code === "string") return (error as { code: string }).code;
  return error instanceof Error ? error.name : "UNKNOWN";
}

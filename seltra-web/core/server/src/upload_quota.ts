/**
 * A daily upload allowance per user, on top of the per-message limits (3 files, 8 MB request). It stops one
 * account from pushing gigabytes through parsing and vision models. Counted in memory per gateway instance,
 * so it starts again if the gateway restarts; nothing the user owns is affected.
 */
export type UploadSize = { files: number; bytes: number };

/** The attachments inside a request body, wherever the request shape puts them. */
export function measureAttachments(body: Buffer): UploadSize {
  const size: UploadSize = { files: 0, bytes: 0 };
  // Most requests carry none; skip parsing them.
  if (!body.includes('"attachments"')) return size;
  let parsed: unknown;
  try {
    parsed = JSON.parse(body.toString("utf8"));
  } catch {
    return size;
  }
  const walk = (value: unknown, depth: number) => {
    if (depth > 6 || !value || typeof value !== "object") return;
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      if (key === "attachments" && Array.isArray(child)) {
        for (const item of child) {
          const data = (item as { data?: unknown } | null)?.data;
          if (typeof data !== "string" || !data.startsWith("data:")) continue;
          size.files += 1;
          size.bytes += Math.floor(((data.length - data.indexOf(",") - 1) * 3) / 4);
        }
      } else walk(child, depth + 1);
    }
  };
  walk(parsed, 0);
  return size;
}

export class UploadQuota {
  private readonly used = new Map<string, { day: string } & UploadSize>();

  constructor(private readonly limits: UploadSize, private readonly now: () => number = Date.now) {}

  /** Counts the upload and returns null, or returns why it was refused (and counts nothing). */
  take(userId: string, upload: UploadSize): string | null {
    if (!upload.files) return null;
    const day = new Date(this.now()).toISOString().slice(0, 10);
    const entry = this.used.get(userId);
    const today = entry && entry.day === day ? entry : { day, files: 0, bytes: 0 };
    if (today.files + upload.files > this.limits.files)
      return `You've reached today's limit of ${this.limits.files} attached files. It resets at midnight UTC; you can still send messages without files.`;
    if (today.bytes + upload.bytes > this.limits.bytes)
      return `You've reached today's upload limit of ${Math.round(this.limits.bytes / 1_048_576)} MB. It resets at midnight UTC; try a smaller file or send without it.`;
    this.used.set(userId, { day, files: today.files + upload.files, bytes: today.bytes + upload.bytes });
    return null;
  }
}

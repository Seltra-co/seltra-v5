import { describe, expect, it } from "vitest";
import { UploadQuota, measureAttachments } from "./upload_quota.js";

const body = (value: unknown) => Buffer.from(JSON.stringify(value));

describe("upload quota", () => {
  it("measures attachments wherever the request nests them", () => {
    const data = `data:image/png;base64,${"A".repeat(400)}`;
    expect(measureAttachments(body({ args: [{ intent: { attachments: [{ name: "a.png", data }, { name: "b.png", data }] } }] }))).toEqual({ files: 2, bytes: 600 });
    expect(measureAttachments(body({ args: [{ attachments: [] }] }))).toEqual({ files: 0, bytes: 0 });
    expect(measureAttachments(Buffer.from('not json "attachments"'))).toEqual({ files: 0, bytes: 0 });
  });

  it("refuses past the daily file or byte limit, per user, and resets at midnight UTC", () => {
    let now = Date.parse("2026-12-07T23:00:00Z");
    const quota = new UploadQuota({ files: 3, bytes: 1_000 }, () => now);
    expect(quota.take("u1", { files: 2, bytes: 500 })).toBeNull();
    expect(quota.take("u1", { files: 2, bytes: 10 })).toContain("3 attached files");
    expect(quota.take("u1", { files: 1, bytes: 600 })).toContain("upload limit");
    expect(quota.take("u1", { files: 1, bytes: 400 })).toBeNull();
    expect(quota.take("u2", { files: 3, bytes: 900 })).toBeNull();
    now = Date.parse("2026-12-08T00:00:01Z");
    expect(quota.take("u1", { files: 3, bytes: 900 })).toBeNull();
  });
});

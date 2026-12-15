import { createHash, createHmac } from "node:crypto";

/**
 * Minimal Cloudflare R2 (S3 API, SigV4) client for the durability snapshots.
 *
 * Large objects never pass through the gateway: it hands the sandbox a short-lived presigned URL and
 * the sandbox uploads/downloads directly. The gateway itself only reads and writes small objects
 * (the manifest) and checks sizes with HEAD. Presigned URLs are secrets: callers must never log them.
 */
export type R2Config = {
  endpoint: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
  /**
   * Optional Cloudflare API route for writes. Uploads through the S3 endpoint can fail from some Cloudflare
   * locations (from Accra they wait about 40 seconds and end in a 500) while the account API takes them in about a
   * second, so writes try the API first and fall back to the S3 endpoint.
   */
  api?: { accountId: string; token: string };
};

export type ObjectHead = { size: number };

export class R2Store {
  private readonly endpoint: URL;

  constructor(
    private readonly config: R2Config,
    private readonly fetcher: typeof fetch = fetch,
    private readonly now: () => Date = () => new Date(),
  ) {
    this.endpoint = new URL(config.endpoint);
    if (this.endpoint.pathname !== "/" || this.endpoint.search || this.endpoint.hash)
      throw new Error("R2 endpoint must be a scheme and host only.");
    if (!/^[a-z0-9][a-z0-9.-]{1,62}$/.test(config.bucket)) throw new Error("R2 bucket name is invalid.");
  }

  static fromEnv(env: NodeJS.ProcessEnv): R2Store | { missing: string[] } {
    const bucket = (env.R2_BUCKET_WORKSPACES || env.R2_BUCKET_NAME || "").trim();
    let endpoint = (env.R2_S3_API_ENDPOINT || "").trim();
    if (!endpoint && env.R2_ACCOUNT_ID?.trim()) endpoint = `https://${env.R2_ACCOUNT_ID.trim()}.r2.cloudflarestorage.com`;
    const accessKeyId = (env.R2_ACCESS_KEY_ID || "").trim();
    const secretAccessKey = (env.R2_SECRET_ACCESS_KEY || "").trim();
    const missing = [
      ["R2_BUCKET_WORKSPACES|R2_BUCKET_NAME", bucket],
      ["R2_S3_API_ENDPOINT|R2_ACCOUNT_ID", endpoint],
      ["R2_ACCESS_KEY_ID", accessKeyId],
      ["R2_SECRET_ACCESS_KEY", secretAccessKey],
    ].filter(([, value]) => !value).map(([name]) => name);
    if (missing.length) return { missing };
    try {
      const url = new URL(endpoint);
      // The S3 endpoint may carry the bucket in its path; only the origin is wanted.
      const accountId = (env.R2_ACCOUNT_ID || env.CLOUDFLARE_ACCOUNT_ID || "").trim();
      const token = (env.R2_API_TOKEN || env.R2_TOKEN || "").trim();
      const api = accountId && token ? { accountId, token } : undefined;
      return new R2Store({ endpoint: url.origin, accessKeyId, secretAccessKey, bucket, ...(api ? { api } : {}) });
    } catch {
      return { missing: ["R2_S3_API_ENDPOINT (invalid)"] };
    }
  }

  async put(key: string, data: Buffer, contentType = "application/octet-stream"): Promise<void> {
    if (this.config.api && (await this.putThroughApi(this.config.api, key, data, contentType))) return;
    const response = await this.signedFetch("PUT", key, data, { "content-type": contentType });
    if (!response.ok) throw r2Error("R2_UPLOAD_FAILED", response.status);
  }

  async get(key: string): Promise<Buffer> {
    const response = await this.signedFetch("GET", key);
    if (!response.ok) throw r2Error(response.status === 404 ? "R2_OBJECT_NOT_FOUND" : "R2_DOWNLOAD_FAILED", response.status);
    return Buffer.from(await response.arrayBuffer());
  }

  /** Size of the stored object, or null when it does not exist. */
  async head(key: string): Promise<ObjectHead | null> {
    // Identity encoding: with fetch's default Accept-Encoding, compressible objects (html, js, css, svg) come back
    // without their stored Content-Length, which would read as size 0.
    const response = await this.signedFetch("HEAD", key, Buffer.alloc(0), { "accept-encoding": "identity" });
    if (response.status === 404) return null;
    if (!response.ok) throw r2Error("R2_HEAD_FAILED", response.status);
    const header = response.headers.get("content-length");
    const size = header === null ? NaN : Number(header);
    if (!Number.isFinite(size)) throw r2Error("R2_HEAD_FAILED", response.status);
    return { size };
  }

  async delete(key: string): Promise<void> {
    const response = await this.signedFetch("DELETE", key);
    if (!response.ok && response.status !== 404) throw r2Error("R2_DELETE_FAILED", response.status);
  }

  /** Every key under `prefix` (ListObjectsV2, paginated). `limit` bounds the walk so a bad prefix cannot run away. */
  async list(prefix: string, limit = 20_000): Promise<string[]> {
    const keys: string[] = [];
    let token: string | undefined;
    do {
      const query: Record<string, string> = { "list-type": "2", prefix, "max-keys": "1000", ...(token ? { "continuation-token": token } : {}) };
      const response = await this.signedFetch("GET", null, Buffer.alloc(0), {}, query);
      if (!response.ok) throw r2Error("R2_LIST_FAILED", response.status);
      const xml = await response.text();
      for (const match of xml.matchAll(/<Key>([\s\S]*?)<\/Key>/g)) keys.push(xmlUnescape(match[1]));
      token = /<IsTruncated>true<\/IsTruncated>/.test(xml)
        ? xmlUnescape(/<NextContinuationToken>([\s\S]*?)<\/NextContinuationToken>/.exec(xml)?.[1] ?? "") || undefined
        : undefined;
    } while (token && keys.length < limit);
    return keys.slice(0, limit);
  }

  /** A time-limited URL the sandbox can PUT to (or GET from) without holding any credential. */
  presign(method: "PUT" | "GET", key: string, expiresSeconds = 600): string {
    const date = amzDate(this.now());
    const scope = `${date.slice(0, 8)}/auto/s3/aws4_request`;
    const uri = this.uri(key);
    const query: Record<string, string> = {
      "X-Amz-Algorithm": "AWS4-HMAC-SHA256",
      "X-Amz-Credential": `${this.config.accessKeyId}/${scope}`,
      "X-Amz-Date": date,
      "X-Amz-Expires": String(Math.min(Math.max(expiresSeconds, 1), 3600)),
      "X-Amz-SignedHeaders": "host",
    };
    const queryString = canonicalQuery(query);
    const canonicalRequest = [method, uri, queryString, `host:${this.endpoint.host}\n`, "host", "UNSIGNED-PAYLOAD"].join("\n");
    const stringToSign = ["AWS4-HMAC-SHA256", date, scope, sha256Hex(canonicalRequest)].join("\n");
    const signature = createHmac("sha256", signingKey(this.config.secretAccessKey, date.slice(0, 8))).update(stringToSign).digest("hex");
    return `${this.endpoint.origin}${uri}?${queryString}&X-Amz-Signature=${signature}`;
  }

  /** True when the account API stored the object; false sends the caller on to the S3 endpoint. */
  private async putThroughApi(api: { accountId: string; token: string }, key: string, data: Buffer, contentType: string): Promise<boolean> {
    const path = key.split("/").map(encodeURIComponent).join("/");
    const url = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(api.accountId)}/r2/buckets/${encodeURIComponent(this.config.bucket)}/objects/${path}`;
    try {
      const response = await this.fetcher(url, {
        method: "PUT",
        headers: { authorization: `Bearer ${api.token}`, "content-type": contentType },
        body: new Blob([Uint8Array.from(data)]),
        signal: AbortSignal.timeout(30_000),
      });
      return response.ok;
    } catch {
      return false;
    }
  }

  private uri(key: string): string {
    return `/${awsEncode(this.config.bucket)}/${key.split("/").map(awsEncode).join("/")}`;
  }

  private async signedFetch(
    method: string,
    key: string | null,
    body: Buffer = Buffer.alloc(0),
    extra: Record<string, string> = {},
    query: Record<string, string> = {},
  ): Promise<Response> {
    const date = amzDate(this.now());
    const payloadHash = createHash("sha256").update(body).digest("hex");
    // A null key addresses the bucket itself (listing).
    const uri = key === null ? `/${awsEncode(this.config.bucket)}` : this.uri(key);
    const queryString = canonicalQuery(query);
    const headers: Record<string, string> = {
      host: this.endpoint.host,
      "x-amz-content-sha256": payloadHash,
      "x-amz-date": date,
      ...extra,
    };
    const names = Object.keys(headers).map((name) => name.toLowerCase()).sort();
    const canonicalHeaders = names.map((name) => `${name}:${headers[name].trim().replace(/\s+/g, " ")}\n`).join("");
    const scope = `${date.slice(0, 8)}/auto/s3/aws4_request`;
    const canonicalRequest = [method, uri, queryString, canonicalHeaders, names.join(";"), payloadHash].join("\n");
    const stringToSign = ["AWS4-HMAC-SHA256", date, scope, sha256Hex(canonicalRequest)].join("\n");
    const signature = createHmac("sha256", signingKey(this.config.secretAccessKey, date.slice(0, 8))).update(stringToSign).digest("hex");
    headers.authorization = `AWS4-HMAC-SHA256 Credential=${this.config.accessKeyId}/${scope}, SignedHeaders=${names.join(";")}, Signature=${signature}`;
    return this.fetcher(`${this.endpoint.origin}${uri}${queryString ? `?${queryString}` : ""}`, {
      method,
      headers,
      ...(method === "PUT" ? { body: new Blob([Uint8Array.from(body)]) } : {}),
      signal: AbortSignal.timeout(30_000),
    });
  }
}

function amzDate(now: Date): string {
  return now.toISOString().replace(/[:-]|\.\d{3}/g, "");
}
function sha256Hex(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}
function signingKey(secret: string, day: string): Buffer {
  const h = (key: string | Buffer, value: string) => createHmac("sha256", key).update(value).digest();
  return h(h(h(h(`AWS4${secret}`, day), "auto"), "s3"), "aws4_request");
}
function awsEncode(value: string): string {
  return encodeURIComponent(value).replace(/[!'()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
}
function canonicalQuery(query: Record<string, string>): string {
  return Object.entries(query)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${awsEncode(k)}=${awsEncode(v)}`)
    .join("&");
}
function xmlUnescape(value: string): string {
  return value.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
}
function r2Error(code: string, status: number): Error & { code: string } {
  return Object.assign(new Error(`R2 request failed with status ${status}.`), { code });
}

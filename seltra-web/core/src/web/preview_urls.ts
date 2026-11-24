const PREVIEW_FIELDS = new Set([
  "proxyUrl",
  "previewUrl",
  "url",
  "appUrl",
  "originalUrl",
]);

/** Rewrite only engine-owned preview URL fields, preserving per-app origins. */
export function rewritePreviewUrls<T>(
  value: T,
  workspaceId = process.env.DYAD_WORKSPACE_ID,
  baseDomain = process.env.PREVIEW_BASE_DOMAIN,
  scheme = process.env.PREVIEW_PUBLIC_SCHEME ?? "https",
  port = process.env.PREVIEW_PUBLIC_PORT,
  tenantScoped = false,
): T {
  if (!workspaceId || !baseDomain || (scheme !== "http" && scheme !== "https")) return value;
  if (
    !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(workspaceId) ||
    !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(baseDomain)
  ) return value;
  const visit = (item: unknown, field?: string, appId?: unknown): unknown => {
    if (typeof item === "string" && field && PREVIEW_FIELDS.has(field)) {
      try {
        const url = new URL(item);
        const match = url.hostname.match(/^app-(\d+)\.localhost$/i);
        const existingTenantPreview = tenantScoped
          ? // A tenant runtime rewrites localhost URLs itself, without knowing the tenant, so it can hand
            // back a bare `app-<id>.<base>`. Treat that like an existing tenant preview and add the
            // workspace prefix; otherwise the preview token is issued for the wrong label and 401s.
            url.hostname.match(/^(?:ws-([a-f0-9]{12})-)?app-(\d+)\./i)
          : null;
        const publicBaseHost = url.hostname
          .toLowerCase()
          .endsWith(`.${baseDomain.toLowerCase()}`);
        const normalizedExistingPreview =
          tenantScoped && publicBaseHost
            ? existingTenantPreview?.[2]
            : undefined;
        if (
          normalizedExistingPreview !== undefined ||
          (url.protocol === "http:" &&
            (url.hostname === "localhost" ||
              url.hostname === "127.0.0.1" ||
              match))
        ) {
          const id =
            normalizedExistingPreview ??
            match?.[1] ??
            (Number.isSafeInteger(appId) ? appId : undefined);
          const label =
            id === undefined
              ? tenantScoped
                ? `ws-${workspaceId}`
                : workspaceId
              : tenantScoped
                ? `ws-${workspaceId}-app-${id}`
                : `app-${id}`;
          url.protocol = `${scheme}:`;
          url.hostname = `${label}.${baseDomain}`;
          url.port = scheme === "https" ? "" : (port ?? "");
          return url.toString();
        }
      } catch {
        // Leave malformed or unrelated URLs unchanged.
      }
      return item;
    }
    if (Array.isArray(item)) return item.map((entry) => visit(entry, undefined, appId));
    if (item && typeof item === "object") {
      const objectAppId = (item as { appId?: unknown }).appId ?? appId;
      return Object.fromEntries(Object.entries(item).map(([key, entry]) => [key, visit(entry, key, objectAppId)]));
    }
    return item;
  };
  return visit(value) as T;
}

export function corsHeadersForOrigin(
  origin: string | undefined,
  allowedOrigins: ReadonlySet<string>,
): Record<string, string> | null {
  if (!origin || !allowedOrigins.has(origin)) return null;
  return {
    "access-control-allow-origin": origin,
    "access-control-allow-methods":
      "GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS",
    "access-control-allow-headers":
      "Authorization, Content-Type, X-Request-Id, X-Runtime-Session, X-Seltra-Run-Id",
    "access-control-max-age": "600",
    vary: "Origin",
  };
}

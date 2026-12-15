import { z } from "zod";
import os from "node:os";
import path from "node:path";

const optionalPort = z.preprocess((value) => {
  if (value === undefined || value === "") return undefined;
  const parsed = Number(value);
  return Number.isInteger(parsed) ? parsed : value;
}, z.number().int().min(1).max(65535).optional());

const schema = z.object({
  GATEWAY_HOST: z.string().default("127.0.0.1"),
  GATEWAY_PORT: z.coerce.number().int().min(1).max(65535).default(8080),
  GATEWAY_JWT_SECRET: z.string().min(32),
  GATEWAY_ADMIN_EMAIL: z.string().email(),
  GATEWAY_ADMIN_PASSWORD: z.string().min(1),
  RUNTIME_RPC_URL: z.string().url(),
  RUNTIME_RPC_SECRET: z.string().min(1),
  CORE_TOKEN_SECRET: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.string().min(32).optional(),
  ),
  CORE_SERVICE_SECRET: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.string().min(32).optional(),
  ),
  NEST_INTERNAL_URL: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.string().url().optional(),
  ),
  WORKSPACE_ROOT: z
    .string()
    .default(path.join(os.tmpdir(), "seltra-core-workspaces")),
  MAX_ACTIVE_WORKSPACES: z.coerce.number().int().positive().default(4),
  WORKSPACE_IDLE_TTL_SECONDS: z.coerce.number().int().positive().default(1800),
  /** A workspace whose page is still open is released after this long without activity (see INFRA: builder slots). */
  WORKSPACE_CONNECTED_IDLE_TTL_SECONDS: z.coerce.number().int().positive().default(900),
  GATEWAY_ALLOWED_ORIGINS: z.string().default("http://localhost:8080"),
  PREVIEW_BASE_DOMAIN: z.string().default("localhost"),
  PREVIEW_PUBLIC_SCHEME: z.enum(["http", "https"]).optional(),
  PREVIEW_PUBLIC_PORT: optionalPort,
  PREVIEW_TOKEN_TTL: z.string().default("5m"),
  PREVIEW_SESSION_TTL_SECONDS: z.coerce
    .number()
    .int()
    .positive()
    .default(28_800),
  GATEWAY_PUBLIC_HOSTS: z.string().default(""), //Used for public hostnames that the gateway should respond to, comma-separated
  WORKSPACE_MODEL_TOKEN: z.string().min(1),
  GATEWAY_WORKSPACE_ID: z
    .string()
    .regex(/^[a-z0-9-]{1,32}$/)
    .optional(),
  AI_PROVIDER: z.string().default("cloudflare"),
  // Defaults track models Cloudflare still serves: kimi-k2.7-code, glm-5.3-flash and
  // deepseek-r1-distill-qwen-32b were retired on 2026-11-20 and now return 410.
  AI_MODEL_DEFAULT: z.string().default("@cf/deepseek-ai/deepseek-v4.1-flash-1017"),
  // A fallback is used only if its typical call costs at most MODEL_FALLBACK_MAX_PRICE_RATIO x the
  // primary's (see model_catalog.ts). Values may be bare Workers AI ids or "groq:<model>".
  AI_MODEL_FALLBACKS: z.string().default("groq:openai/gpt-oss-120b,@cf/zai-org/glm-5.3"),
  AI_MODEL_TOOL_FALLBACKS: z
    .string()
    .default("groq:openai/gpt-oss-120b,@cf/zai-org/glm-5.3"),
  MODEL_FALLBACK_MAX_PRICE_RATIO: z.coerce.number().positive().default(1),
  // Free Chat mode route: a fast, low-cost model with strict output and per-user limits.
  AI_MODEL_CHAT: z.string().default("groq:openai/gpt-oss-20b"),
  AI_MODEL_CHAT_FALLBACKS: z
    .string()
    .default("@cf/zai-org/glm-4.7-flash,@cf/openai/gpt-oss-20b"),
  // Load-balanced pools (model_balancer.ts): comma-separated `ref|rpm|rpd|tpm|tpd`, limits optional.
  // Builder: Workers AI Paid-plan models get 20 RPM each, so builds are spread over several models.
  AI_BUILDER_POOL: z
    .string()
    .default("@cf/deepseek-ai/deepseek-v4.1-flash-1017,@cf/thinkingmachines/inkling-2-small,@cf/zai-org/glm-4.7-flash,@cf/google/gemma-4-26b-a4b-it,@cf/qwen/qwen3.8-27b"),
  // Chat: Groq free-tier models first (each has its own daily allowance), then low-cost Workers AI.
  AI_CHAT_POOL: z
    .string()
    .default("groq:openai/gpt-oss-20b,groq:openai/gpt-oss-120b,groq:qwen/qwen3.8-27b,@cf/zai-org/glm-4.7-flash,@cf/openai/gpt-oss-20b"),
  GROQ_TIER: z.enum(["free", "paid"]).default("free"),
  // Optional extra Chat providers (OpenAI-compatible). Off unless a key is set; see
  // docs/AI/MODEL-ROUTING-AND-COST-CONTROLS.md for their data-use terms before enabling.
  GEMINI_API_KEY: z.string().optional(),
  GEMINI_BASE_URL: z.string().url().default("https://generativelanguage.googleapis.com/v1beta/openai"),
  GEMINI_TIER: z.enum(["free", "paid"]).default("free"),
  OPENROUTER_API_KEY: z.string().optional(),
  OPENROUTER_BASE_URL: z.string().url().default("https://openrouter.ai/api/v1"),
  SELTRA_CHAT_CONTEXT_WINDOW: z.coerce.number().int().positive().default(65_536),
  SELTRA_CHAT_MAX_OUTPUT_TOKENS: z.coerce.number().int().positive().default(1_024),
  CHAT_MAX_REQUESTS_PER_MINUTE: z.coerce.number().int().positive().default(20),
  CHAT_MAX_REQUESTS_PER_DAY: z.coerce.number().int().positive().default(300),
  GROQ_API_KEY: z.string().optional(),
  GROQ_BASE_URL: z.string().url().default("https://api.groq.com/openai/v1"),
  // Hard month-to-date spend ceilings per provider at list price (USD). 0 disables a ceiling.
  WORKERS_AI_MONTHLY_BUDGET_USD: z.coerce.number().min(0).default(250),
  GROQ_MONTHLY_BUDGET_USD: z.coerce.number().min(0).default(100),
  PROVIDER_BUDGET_ALERT_RATIOS: z.string().default("0.5,0.8,0.95"),
  SPEND_ALERT_WEBHOOK_URL: z.string().url().optional(),
  AI_MODEL_REASONING: z.string().optional(),
  AI_MODEL_FAST: z.string().optional(),
  AI_MODEL_VISION: z.string().optional(),
  // A model id never contains whitespace: anything after the first space is a
  // note pasted into the setting, which would make every image request fail.
  AI_MODEL_IMAGE: z
    .string()
    .optional()
    .transform((value) => value?.trim().split(/\s+/)[0] || undefined),
  FIGMA_ACCESS_TOKEN: z.string().optional(),
  SELTRA_BUILDER_CONTEXT_WINDOW: z.coerce
    .number()
    .int()
    .positive()
    .default(262_144),
  SELTRA_PLANNER_CONTEXT_WINDOW: z.coerce
    .number()
    .int()
    .positive()
    .default(24_000),
  SELTRA_FAST_CONTEXT_WINDOW: z.coerce
    .number()
    .int()
    .positive()
    .default(64_000),
  SELTRA_VISION_CONTEXT_WINDOW: z.coerce
    .number()
    .int()
    .positive()
    .default(64_000),
  SELTRA_BUILDER_MAX_OUTPUT_TOKENS: z.coerce
    .number()
    .int()
    .positive()
    .default(16_384),
  SELTRA_BUILDER_FALLBACK_MAX_OUTPUT_TOKENS: z.coerce
    .number()
    .int()
    .positive()
    .default(8_192),
  SELTRA_PLANNER_MAX_OUTPUT_TOKENS: z.coerce
    .number()
    .int()
    .positive()
    .default(16_384),
  SELTRA_FAST_MAX_OUTPUT_TOKENS: z.coerce
    .number()
    .int()
    .positive()
    .default(8_192),
  SELTRA_VISION_MAX_OUTPUT_TOKENS: z.coerce
    .number()
    .int()
    .positive()
    .default(8_192),
  MODEL_API_KEY: z.string().optional(),
  MODEL_ACCOUNT_ID: z.string().optional(),
  MODEL_BASE_URL: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.string().url().optional(),
  ),
  MODEL_MAX_TOKENS_PER_RUN: z.coerce
    .number()
    .int()
    .positive()
    .default(6_000_000),
  MODEL_MAX_TOKENS_PER_WORKSPACE: z.coerce
    .number()
    .int()
    .positive()
    .default(6_000_000),
  MODEL_MAX_REQUESTS_PER_RUN: z.coerce.number().int().positive().default(100),
  MODEL_MAX_REQUESTS_PER_WORKSPACE: z.coerce
    .number()
    .int()
    .positive()
    .default(1000),
  MODEL_MAX_WALL_CLOCK_SECONDS: z.coerce
    .number()
    .int()
    .positive()
    .default(3600),
  MODEL_MAX_CONCURRENT_REQUESTS: z.coerce.number().int().positive().default(4),
  // Model calls running at once across all merchants; more than this wait in line.
  // Sized for about 100 merchants building at once; each model still has its own per-minute limit in the balancer.
  MODEL_GLOBAL_MAX_CONCURRENT: z.coerce.number().int().positive().default(100),
  // How long a call may wait for a busy model before the merchant is asked to resend.
  MODEL_QUEUE_MAX_WAIT_MS: z.coerce.number().int().positive().default(900_000),
  // Per user per UTC day, on top of the per-message limits.
  UPLOAD_MAX_FILES_PER_DAY: z.coerce.number().int().positive().default(60),
  UPLOAD_MAX_MB_PER_DAY: z.coerce.number().int().positive().default(200),
  GATEWAY_WS_BUFFER_LIMIT: z.coerce.number().int().positive().default(4194304),
  NODE_ENV: z.string().optional(),
  WEB_DIST_DIR: z.string().optional(),
  CONTROL_DIR: z.string().optional(),
});

export type GatewayConfig = z.infer<typeof schema> & {
  allowedOrigins: Set<string>;
  previewScheme: "http" | "https";
  previewPort?: number;
  modelBaseUrl: string;
};

export function loadConfig(
  env: NodeJS.ProcessEnv = process.env,
): GatewayConfig {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const missing = [
      ...new Set(
        parsed.error.issues.map((issue) => issue.path[0]).filter(Boolean),
      ),
    ].sort();
    throw new Error(
      "Invalid gateway configuration. Set valid values for: " +
        missing.join(", "),
    );
  }
  const value = parsed.data;
  const seltraIntegrationConfigured = [
    value.CORE_TOKEN_SECRET,
    value.CORE_SERVICE_SECRET,
    value.NEST_INTERNAL_URL,
  ].filter(Boolean).length;
  if (seltraIntegrationConfigured !== 0 && seltraIntegrationConfigured !== 3) {
    throw new Error(
      "Seltra integration requires CORE_TOKEN_SECRET, CORE_SERVICE_SECRET, and NEST_INTERNAL_URL.",
    );
  }
  const modelBaseUrl =
    value.MODEL_BASE_URL ??
    (value.MODEL_ACCOUNT_ID
      ? "https://api.cloudflare.com/client/v4/accounts/" +
        value.MODEL_ACCOUNT_ID +
        "/ai/v1"
      : "");
  return {
    ...value,
    allowedOrigins: new Set(
      value.GATEWAY_ALLOWED_ORIGINS.split(",")
        .map((origin) => origin.trim())
        .filter(Boolean),
    ),
    previewScheme:
      value.PREVIEW_PUBLIC_SCHEME ??
      (value.NODE_ENV === "production" ? "https" : "http"),
    previewPort:
      value.PREVIEW_PUBLIC_PORT ??
      (value.NODE_ENV === "production" ? undefined : value.GATEWAY_PORT),
    modelBaseUrl,
  };
}

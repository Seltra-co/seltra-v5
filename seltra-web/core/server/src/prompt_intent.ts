export type PromptIntent = { name: string; intent: string };
export type PromptIntentResolution =
  | { intent: PromptIntent; source: "model" }
  | { intent: PromptIntent; source: "fallback"; reason: string };

function cleanLine(value: unknown, max: number): string {
  return typeof value === "string"
    ? value.replace(/[\r\n\t]+/g, " ").replace(/\s{2,}/g, " ").trim().slice(0, max)
    : "";
}

export function deterministicPromptIntent(prompt: string): PromptIntent {
  const normalized = cleanLine(prompt, 4000);
  const words = normalized.match(/[\p{L}\p{N}]+/gu) ?? [];
  const subject = words.slice(0, 5).join(" ") || "your idea";
  const name = `${subject.slice(0, 1).toUpperCase()}${subject.slice(1)}`.slice(0, 48);
  return { name, intent: "" };
}

export async function resolvePromptIntentWithStatus(input: {
  prompt: string;
  baseUrl: string;
  model: string;
  apiKey?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}): Promise<PromptIntentResolution> {
  const fallback = deterministicPromptIntent(input.prompt);
  const useFallback = (reason: string): PromptIntentResolution => ({ intent: fallback, source: "fallback", reason });
  if (!input.apiKey?.trim() || !input.model.trim() || !input.baseUrl.trim()) return useFallback("model_not_configured");
  const fetchImpl = input.fetchImpl ?? fetch;
  let response: Response;
  try {
    response = await fetchImpl(`${input.baseUrl.replace(/\/+$/, "")}/chat/completions`, {
      method: "POST",
      headers: { authorization: `Bearer ${input.apiKey}`, "content-type": "application/json" },
      body: JSON.stringify({
        model: input.model,
        temperature: 0,
        max_tokens: 96,
        messages: [
          { role: "system", content: 'Return only JSON with "name" (short project title, <=48 chars) and "intent" (one plain-language sentence describing the requested project, <=180 chars). Do not add markdown.' },
          { role: "user", content: cleanLine(input.prompt, 4000) },
        ],
      }),
      signal: AbortSignal.timeout(input.timeoutMs ?? 1_500),
    });
  } catch (error) {
    const timedOut = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
    return useFallback(timedOut ? "model_timeout" : "model_request_failed");
  }
  if (!response.ok) return useFallback(`model_http_${response.status}`);

  let payload: { choices?: Array<{ message?: { content?: unknown } }> };
  try {
    payload = await response.json() as { choices?: Array<{ message?: { content?: unknown } }> };
  } catch {
    return useFallback("model_invalid_response");
  }
  const content = payload.choices?.[0]?.message?.content;
  if (typeof content !== "string") return useFallback("model_invalid_response");

  let parsed: unknown;
  try {
    parsed = JSON.parse(content.replace(/^```(?:json)?\s*|\s*```$/g, ""));
  } catch {
    return useFallback("model_invalid_response");
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return useFallback("model_invalid_result");
  const parsedIntent = parsed as Record<string, unknown>;
  const name = cleanLine(parsedIntent.name, 48);
  const intent = cleanLine(parsedIntent.intent, 180);
  return name && intent
    ? { intent: { name, intent }, source: "model" }
    : useFallback("model_invalid_result");
}

export async function resolvePromptIntent(input: {
  prompt: string;
  baseUrl: string;
  model: string;
  apiKey?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}): Promise<PromptIntent> {
  return (await resolvePromptIntentWithStatus(input)).intent;
}

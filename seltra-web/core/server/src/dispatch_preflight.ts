/**
 * Preflight for a merchant prompt, decided at the gateway before the prompt reaches the sandbox.
 *
 * The prompt travels as a `distributed-machine:dispatch` RPC whose event is a SUBMIT carrying the chat-stream
 * intent (mode, attachments). Plan and Build are credit-metered; Chat ("ask") is governed by its own free policy.
 * Reading this here lets the gateway refuse a metered prompt at zero credits before any model call, attachment
 * parsing or agent work starts in the sandbox. Only the shape is read: nothing here parses attachment contents.
 */
export type PromptMode = "build" | "plan" | "ask" | "local-agent";

export type DispatchPreflight =
  | { kind: "other" }
  | { kind: "prompt"; mode: PromptMode; metered: boolean; attachments: number };

const MODES = new Set<PromptMode>(["build", "plan", "ask", "local-agent"]);

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

export function classifyDispatch(channel: string, body: Buffer | string): DispatchPreflight {
  if (channel !== "distributed-machine:dispatch") return { kind: "other" };
  let parsed: unknown;
  try {
    parsed = JSON.parse(typeof body === "string" ? body : body.toString("utf8"));
  } catch {
    return { kind: "other" };
  }
  const args = record(parsed)?.args;
  const first = Array.isArray(args) ? record(args[0]) : undefined;
  const event = record(first?.encodedEvent);
  if (event?.type !== "SUBMIT") return { kind: "other" };
  const intent = record(event.intent);
  if (!intent || record(intent.invocationRef)?.kind !== "chat-stream") return { kind: "other" };
  const requested = intent.requestedChatMode;
  // An unknown or missing mode is treated as Build: the metered default is the safe one.
  const mode: PromptMode =
    typeof requested === "string" && MODES.has(requested as PromptMode)
      ? (requested as PromptMode)
      : "build";
  return {
    kind: "prompt",
    mode,
    metered: mode !== "ask",
    attachments: Array.isArray(intent.attachments) ? intent.attachments.length : 0,
  };
}

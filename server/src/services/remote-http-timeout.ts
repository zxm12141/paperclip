import {
  REMOTE_HTTP_MCP_TIMEOUT_MAX_MS,
  TOOL_CALL_DEFAULT_TIMEOUT_MS,
  clampToolTimeoutMs,
  resolveRemoteHttpTimeoutWindow,
} from "@paperclipai/shared";

/**
 * The process-level fallback budget for remote-HTTP MCP tool calls
 * (YHF-859 · 承接 YHF-795 验收口径 2b).
 *
 * A connection's own declaration always wins; this variable only speaks for
 * connections that declare nothing, and it is unset by default, so a platform
 * that does not set it behaves exactly as it does today.
 */
export const REMOTE_HTTP_MCP_TIMEOUT_ENV_VAR = "PAPERCLIP_REMOTE_HTTP_MCP_TIMEOUT_MS";

/**
 * The key a tool connection declares its per-call budget under
 * (`connection.config.toolTimeoutMs`).
 *
 * The name is deliberately specific: `connection.config` is free-form JSON
 * shared with every other transport, so a generic `timeoutMs` key could
 * collide with an unrelated meaning later.
 */
export const REMOTE_HTTP_CONNECTION_TIMEOUT_KEY = "toolTimeoutMs";

type ConnectionShape = {
  transport?: string;
  config?: Record<string, unknown> | null;
};

const readFinitePositiveMs = (value: unknown): number | undefined => {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return undefined;
  return Math.floor(value);
};

/** An environment variable arrives as text; parse it the same way. */
const readEnvPositiveMs = (value: string | undefined): number | undefined => {
  if (typeof value !== "string" || value.trim() === "") return undefined;
  return readFinitePositiveMs(Number(value));
};

/**
 * The budget this connection declares for a single tool call, if any.
 *
 * An unparsable declaration is ignored rather than honoured: a connection
 * whose `toolTimeoutMs` is a string, a negative number or `NaN` falls back to
 * today's behaviour instead of failing the call.
 */
export function declaredRemoteHttpTimeoutMs(
  connection: ConnectionShape | null | undefined,
): number | undefined {
  const raw = connection?.config?.[REMOTE_HTTP_CONNECTION_TIMEOUT_KEY];
  return readFinitePositiveMs(raw);
}

/**
 * The process-level fallback budget, if the environment sets a usable one.
 *
 * A value that is not a positive finite number is ignored: a typo in a
 * deployment variable must not silently change every remote-HTTP call's wait.
 */
export function envRemoteHttpTimeoutMs(
  env: Record<string, string | undefined> = process.env,
): number | undefined {
  return readEnvPositiveMs(env?.[REMOTE_HTTP_MCP_TIMEOUT_ENV_VAR]);
}

/**
 * The budget that applies to one connection: its own declaration first, then
 * the process-level fallback, then nothing (which means "today's behaviour").
 */
export function resolveRemoteHttpBudgetMs(
  connection: ConnectionShape | null | undefined,
  env: Record<string, string | undefined> = process.env,
): number | undefined {
  return declaredRemoteHttpTimeoutMs(connection) ?? envRemoteHttpTimeoutMs(env);
}

export interface RemoteHttpTimeoutInput {
  /** What the caller asked for; `undefined` when the caller asked for nothing. */
  requestedMs?: number;
  /** True when the caller did not ask for a timeout of its own. */
  useDefaultTimeout: boolean;
  /** The connection's declared (or environment fallback) budget, if any. */
  declaredMs?: number;
}

/**
 * The wait one remote-HTTP tool call gets.
 *
 * The rules, in order:
 *
 * 1. The caller asked for nothing ⇒ the connection's budget, or the platform's
 *    30 s default when the connection declares nothing. This is the case the
 *    gateway hit on every agent-side call, and it is why a 118 s upstream call
 *    used to be cut off at 30 s.
 * 2. The caller asked for something ⇒ that request, clamped into the
 *    connection's window. A connection that declares nothing keeps the
 *    platform's 60 s dispatch ceiling; a connection that declares a budget may
 *    wait up to that budget, never more, and never more than
 *    `REMOTE_HTTP_MCP_TIMEOUT_MAX_MS`.
 * 3. A request that is not a finite number keeps today's fallback of 10 s.
 *
 * The ceiling itself is not a number this module owns: it lives in
 * `@paperclipai/shared`'s `tool-gateway-limits`, the same source the plugin
 * connector path uses, so the two paths cannot drift apart.
 */
export function resolveRemoteHttpTimeoutMs(input: RemoteHttpTimeoutInput): number {
  const window = resolveRemoteHttpTimeoutWindow(input.declaredMs);
  if (input.useDefaultTimeout) return window.defaultMs;
  if (!Number.isFinite(input.requestedMs)) return TOOL_CALL_DEFAULT_TIMEOUT_MS;
  return clampToolTimeoutMs(input.requestedMs as number, { window });
}

/** The largest budget a connection may declare, re-exported for callers that report limits. */
export { REMOTE_HTTP_MCP_TIMEOUT_MAX_MS };

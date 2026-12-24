/**
 * The single source of truth for how long one MCP tool call may wait at the
 * gateway (YHF-824, 承接 YHF-795 R3「网关工具调用超时天花板」).
 *
 * This file intentionally has **no imports**. It is loaded by code paths that
 * must stay loadable without a zod instance, so a constant added here may not
 * pull in anything. Its sibling `validators/app-definition.ts` holds the zod
 * views over the same numbers.
 *
 * Two independent places clamp a call's wait, and before this change neither
 * was configurable:
 *
 *   1. The manifest ceiling — `timeoutMs` declared by a plugin connection was
 *      rejected at parse time above 60 s (`PLUGIN_CONNECTOR_TOOL_TIMEOUT_MAX_MS`).
 *   2. The dispatch clamp — `timeoutMs()` in `server/src/services/tool-gateway.ts`
 *      trimmed every dispatched call back to 60 s.
 *
 * Raising only one is a no-op: a wider declaration is trimmed back at
 * dispatch, and a wider dispatch ceiling can never be requested because the
 * declaration does not parse. `resolveToolTimeoutWindow` and
 * `clampToolTimeoutMs` below exist to keep the two in one place, so the
 * declaration and the dispatch cannot drift apart again.
 *
 * The rule this module encodes (方案 A · 声明即预算):
 *
 *   - A call may wait at most `TOOL_CALL_TIMEOUT_CEILING_MS` (60 s) unless the
 *     connection that serves it **declares** a larger budget in its manifest.
 *   - A declared budget is code-controlled (app manifests live in the
 *     repository and are reviewed), so it acts as the allowlist: the widened
 *     path exists only where a manifest asks for it.
 *   - The declared budget may not exceed `TOOL_CALL_TIMEOUT_DECLARED_CEILING_MS`
 *     (300 s); that is the parse-time ceiling as well as the dispatch ceiling.
 *   - Everything else is unchanged: a connection that declares no timeout (or
 *     one at or below 60 s) keeps the 60 s dispatch ceiling and the 30 s
 *     declaration default.
 *
 * Deliberately absent: an environment override. The ceiling is a code-level
 * decision; an env var would make the platform's timeout behaviour depend on
 * deployment state.
 */

/** Fallback when a call carries no timeout and no connection default (10 s). */
export const TOOL_CALL_DEFAULT_TIMEOUT_MS = 10_000;

/**
 * The dispatch ceiling that has always applied: the runtime clamp in the
 * gateway and the manifest maximum in `app-definition.ts` were both 60 s
 * before this change, and both stay in force for any connection that does
 * not declare a larger budget.
 */
export const TOOL_CALL_TIMEOUT_CEILING_MS = 60_000;

/**
 * Largest `timeoutMs` a manifest may declare, and the largest budget a
 * declaration may therefore grant a connection (300 s). Above this value the
 * declaration is rejected at parse time.
 */
export const TOOL_CALL_TIMEOUT_DECLARED_CEILING_MS = 300_000;

export interface ToolTimeoutWindow {
  /** Value used when a call asks for nothing. */
  readonly defaultMs: number;
  /** Largest value any clamp will return. */
  readonly ceilingMs: number;
}

/**
 * The window a call is dispatched under.
 *
 * `budgetMs` is the budget a connection declares for the tool being called
 * (per-tool declaration first, then per-method, then the 30 s declaration
 * default). A declaration may only raise the ceiling above the 60 s default;
 * it can never lower it, so a connection that declares less than the default
 * still gets the platform's 60 s ceiling.
 *
 * A budget above `TOOL_CALL_TIMEOUT_DECLARED_CEILING_MS` is not trusted: the
 * declaration cannot parse at that size, and the clamp keeps the ceiling at
 * the declared ceiling even if one is passed in by mistake.
 */
export function resolveToolTimeoutWindow(
  budgetMs?: number,
): ToolTimeoutWindow {
  const ceilingMs = Number.isFinite(budgetMs) && (budgetMs as number) > 0
    ? Math.min(TOOL_CALL_TIMEOUT_DECLARED_CEILING_MS, Math.max(TOOL_CALL_TIMEOUT_CEILING_MS, Math.floor(budgetMs as number)))
    : TOOL_CALL_TIMEOUT_CEILING_MS;
  return {
    defaultMs: TOOL_CALL_DEFAULT_TIMEOUT_MS,
    ceilingMs,
  };
}

export interface ClampToolTimeoutOptions {
  /** Window to clamp into; defaults to the shared one. */
  window?: ToolTimeoutWindow;
}

/**
 * Clamp one requested tool timeout into a `window`.
 *
 * `requestedMs` may be absent, fractional, negative, or enormous. The result is
 * always an integer number of milliseconds, at least 1, and never above
 * `window.ceilingMs`. Both the gateway's dispatch clamp and the declaration
 * validator state this rule; keeping one definition here is what stops them
 * from drifting apart.
 */
export function clampToolTimeoutMs(
  requestedMs: number | undefined,
  options: ClampToolTimeoutOptions = {},
): number {
  const window = options.window ?? resolveToolTimeoutWindow();
  if (!Number.isFinite(requestedMs)) return window.defaultMs;
  const value = requestedMs as number;
  return Math.max(1, Math.min(window.ceilingMs, Math.floor(value)));
}

/**
 * The wait a remote-HTTP MCP tool call gets when its connection declares no
 * budget of its own (30 s).
 *
 * This is the value the remote-HTTP transport has always used
 * (`DEFAULT_REMOTE_HTTP_RESPONSE_TIMEOUT_MS` in the server's
 * `remote-http-fetch.ts`). It is named here so the transport default and the
 * gateway's budget decision read one number instead of two literals that can
 * drift apart (YHF-859 · 承接 YHF-795 验收口径 2b).
 */
export const REMOTE_HTTP_MCP_TIMEOUT_DEFAULT_MS = 30_000;

/**
 * The largest budget a remote-HTTP connection may declare (300 s).
 *
 * It is the same ceiling a declared tool budget is held to, so the platform
 * keeps exactly one "how long may one call wait" answer; the remote-HTTP path
 * does not get a ceiling of its own (YHF-859).
 */
export const REMOTE_HTTP_MCP_TIMEOUT_MAX_MS = TOOL_CALL_TIMEOUT_DECLARED_CEILING_MS;

/**
 * The window one remote-HTTP call is dispatched under.
 *
 * `declaredMs` is the budget the serving connection declares (per-connection
 * declaration first, then the process-level fallback, then nothing).
 *
 * - No declaration ⇒ the window is today's window: the call waits
 *   `REMOTE_HTTP_MCP_TIMEOUT_DEFAULT_MS` (30 s) when the caller asks for
 *   nothing, and a caller that does ask may wait up to the platform's
 *   `TOOL_CALL_TIMEOUT_CEILING_MS` (60 s). Nothing about the default path
 *   changes.
 * - A declaration ⇒ the connection's budget becomes the wait a call gets when
 *   the caller asks for nothing, and it also raises the ceiling for that
 *   connection up to `REMOTE_HTTP_MCP_TIMEOUT_MAX_MS`. A declaration may raise
 *   the ceiling but never lower the platform's 60 s dispatch ceiling, so a
 *   connection that declares less than 60 s keeps today's caller behaviour.
 * - A declaration above `REMOTE_HTTP_MCP_TIMEOUT_MAX_MS` is not trusted: it is
 *   clamped to that ceiling rather than honoured.
 */
export function resolveRemoteHttpTimeoutWindow(
  declaredMs?: number,
): ToolTimeoutWindow {
  const declared = Number.isFinite(declaredMs) && (declaredMs as number) > 0
    ? Math.floor(declaredMs as number)
    : undefined;
  if (declared === undefined) {
    return {
      defaultMs: REMOTE_HTTP_MCP_TIMEOUT_DEFAULT_MS,
      ceilingMs: TOOL_CALL_TIMEOUT_CEILING_MS,
    };
  }
  return {
    defaultMs: Math.min(REMOTE_HTTP_MCP_TIMEOUT_MAX_MS, Math.max(1, declared)),
    ceilingMs: Math.min(
      REMOTE_HTTP_MCP_TIMEOUT_MAX_MS,
      Math.max(TOOL_CALL_TIMEOUT_CEILING_MS, declared),
    ),
  };
}

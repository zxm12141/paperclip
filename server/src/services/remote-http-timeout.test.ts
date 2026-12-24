import { describe, expect, it } from "vitest";
import {
  REMOTE_HTTP_MCP_TIMEOUT_ENV_VAR,
  declaredRemoteHttpTimeoutMs,
  envRemoteHttpTimeoutMs,
  resolveRemoteHttpBudgetMs,
  resolveRemoteHttpTimeoutMs,
} from "./remote-http-timeout.js";

const connection = (config: Record<string, unknown> | null | undefined) => ({
  transport: "mcp_remote",
  config,
});

describe("remote-HTTP tool timeout budget", () => {
  describe("a connection that declares nothing", () => {
    it("waits the platform's 30 s when the caller asks for nothing", () => {
      expect(resolveRemoteHttpTimeoutMs({ useDefaultTimeout: true })).toBe(30_000);
    });

    it("keeps the platform's 60 s ceiling for a caller that asks for more", () => {
      expect(resolveRemoteHttpTimeoutMs({ requestedMs: 120_000, useDefaultTimeout: false })).toBe(60_000);
      expect(resolveRemoteHttpTimeoutMs({ requestedMs: 45_000, useDefaultTimeout: false })).toBe(45_000);
    });

    it("keeps the 10 s fallback for a request that is not a number", () => {
      expect(resolveRemoteHttpTimeoutMs({ requestedMs: Number.NaN, useDefaultTimeout: false })).toBe(10_000);
    });

    it("ignores a declaration that cannot be read as a timeout", () => {
      expect(declaredRemoteHttpTimeoutMs(connection({ toolTimeoutMs: "120000" }))).toBeUndefined();
      expect(declaredRemoteHttpTimeoutMs(connection({ toolTimeoutMs: -1 }))).toBeUndefined();
      expect(declaredRemoteHttpTimeoutMs(connection({ toolTimeoutMs: 0 }))).toBeUndefined();
      expect(declaredRemoteHttpTimeoutMs(connection({ toolTimeoutMs: Number.NaN }))).toBeUndefined();
      expect(resolveRemoteHttpTimeoutMs({
        useDefaultTimeout: true,
        declaredMs: declaredRemoteHttpTimeoutMs(connection({ toolTimeoutMs: "120000" })),
      })).toBe(30_000);
    });
  });

  describe("a connection that declares a budget", () => {
    it("waits the declared budget when the caller asks for nothing", () => {
      const declaredMs = declaredRemoteHttpTimeoutMs(connection({ toolTimeoutMs: 120_000 }));
      expect(declaredMs).toBe(120_000);
      expect(resolveRemoteHttpTimeoutMs({ useDefaultTimeout: true, declaredMs })).toBe(120_000);
    });

    it("does not clamp a caller timeout above the platform ceiling on that connection", () => {
      const declaredMs = declaredRemoteHttpTimeoutMs(connection({ toolTimeoutMs: 180_000 }));
      expect(resolveRemoteHttpTimeoutMs({ requestedMs: 120_000, useDefaultTimeout: false, declaredMs })).toBe(120_000);
      // The declaration is the ceiling: a caller cannot wait longer than it.
      expect(resolveRemoteHttpTimeoutMs({ requestedMs: 240_000, useDefaultTimeout: false, declaredMs })).toBe(180_000);
    });

    it("clamps a declared budget above the named ceiling", () => {
      const declaredMs = declaredRemoteHttpTimeoutMs(connection({ toolTimeoutMs: 600_000 }));
      expect(resolveRemoteHttpTimeoutMs({ useDefaultTimeout: true, declaredMs })).toBe(300_000);
      expect(resolveRemoteHttpTimeoutMs({ requestedMs: 600_000, useDefaultTimeout: false, declaredMs })).toBe(300_000);
    });

    it("lets the declaration win over the process-level fallback", () => {
      const env = { [REMOTE_HTTP_MCP_TIMEOUT_ENV_VAR]: "150000" };
      expect(resolveRemoteHttpBudgetMs(connection({ toolTimeoutMs: 90_000 }), env)).toBe(90_000);
      expect(resolveRemoteHttpBudgetMs(connection({}), env)).toBe(150_000);
    });
  });

  describe("the process-level fallback", () => {
    it("speaks for a connection that declares nothing", () => {
      const env = { [REMOTE_HTTP_MCP_TIMEOUT_ENV_VAR]: "150000" };
      expect(envRemoteHttpTimeoutMs(env)).toBe(150_000);
      const declaredMs = resolveRemoteHttpBudgetMs(connection({}), env);
      expect(resolveRemoteHttpTimeoutMs({ useDefaultTimeout: true, declaredMs })).toBe(150_000);
    });

    it("is ignored when it is not a positive number", () => {
      expect(envRemoteHttpTimeoutMs({ [REMOTE_HTTP_MCP_TIMEOUT_ENV_VAR]: "not-a-number" })).toBeUndefined();
      expect(envRemoteHttpTimeoutMs({ [REMOTE_HTTP_MCP_TIMEOUT_ENV_VAR]: "0" })).toBeUndefined();
      expect(envRemoteHttpTimeoutMs({})).toBeUndefined();
    });

    it("leaves the default path untouched when it is not set", () => {
      expect(resolveRemoteHttpBudgetMs(connection({}), {})).toBeUndefined();
      expect(resolveRemoteHttpTimeoutMs({ useDefaultTimeout: true })).toBe(30_000);
    });
  });
});

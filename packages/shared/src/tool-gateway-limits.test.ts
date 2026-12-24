import { describe, expect, it } from "vitest";
import {
  TOOL_CALL_DEFAULT_TIMEOUT_MS,
  TOOL_CALL_TIMEOUT_CEILING_MS,
  TOOL_CALL_TIMEOUT_DECLARED_CEILING_MS,
  clampToolTimeoutMs,
  resolveToolTimeoutWindow,
} from "./tool-gateway-limits.js";

describe("tool gateway timeout limits", () => {
  describe("the default window", () => {
    it("keeps the 60 s dispatch ceiling and the 10 s fallback", () => {
      const window = resolveToolTimeoutWindow();
      expect(window.ceilingMs).toBe(TOOL_CALL_TIMEOUT_CEILING_MS);
      expect(window.ceilingMs).toBe(60_000);
      expect(window.defaultMs).toBe(TOOL_CALL_DEFAULT_TIMEOUT_MS);
      expect(window.defaultMs).toBe(10_000);
    });

    it("clamps a caller timeout to the 60 s ceiling", () => {
      expect(clampToolTimeoutMs(120_000)).toBe(60_000);
      expect(clampToolTimeoutMs(60_001)).toBe(60_000);
      expect(clampToolTimeoutMs(60_000)).toBe(60_000);
    });

    it("leaves a timeout inside the ceiling alone", () => {
      expect(clampToolTimeoutMs(45_000)).toBe(45_000);
      expect(clampToolTimeoutMs(30_000)).toBe(30_000);
    });

    it("never returns a non-positive or fractional timeout", () => {
      expect(clampToolTimeoutMs(0)).toBe(1);
      expect(clampToolTimeoutMs(-5_000)).toBe(1);
      expect(clampToolTimeoutMs(1_500.5)).toBe(1_500);
    });

    it("falls back to the default when the call asks for nothing", () => {
      expect(clampToolTimeoutMs(undefined)).toBe(10_000);
      expect(clampToolTimeoutMs(Number.NaN)).toBe(10_000);
    });
  });

  describe("a declared budget", () => {
    it("raises the ceiling above the 60 s default", () => {
      const window = resolveToolTimeoutWindow(180_000);
      expect(window.ceilingMs).toBe(180_000);
    });

    it("does not clamp a timeout above 60 s that the declaration allows", () => {
      const window = resolveToolTimeoutWindow(180_000);
      expect(clampToolTimeoutMs(180_000, { window })).toBe(180_000);
      expect(clampToolTimeoutMs(120_000, { window })).toBe(120_000);
    });

    it("still clamps above the declared ceiling", () => {
      const window = resolveToolTimeoutWindow(180_000);
      expect(clampToolTimeoutMs(200_000, { window })).toBe(180_000);
    });

    it("cannot lower the ceiling below the platform default", () => {
      // A connection that declares less than the default does not shorten the
      // platform's ceiling; it only shortens its own call.
      expect(resolveToolTimeoutWindow(30_000).ceilingMs).toBe(60_000);
      expect(resolveToolTimeoutWindow(1_000).ceilingMs).toBe(60_000);
    });

    it("never trusts a budget above the declared ceiling", () => {
      expect(resolveToolTimeoutWindow(600_000).ceilingMs).toBe(TOOL_CALL_TIMEOUT_DECLARED_CEILING_MS);
      expect(resolveToolTimeoutWindow(600_000).ceilingMs).toBe(300_000);
    });

    it("ignores a missing or nonsensical budget", () => {
      expect(resolveToolTimeoutWindow(undefined).ceilingMs).toBe(60_000);
      expect(resolveToolTimeoutWindow(Number.NaN).ceilingMs).toBe(60_000);
      expect(resolveToolTimeoutWindow(0).ceilingMs).toBe(60_000);
      expect(resolveToolTimeoutWindow(-1).ceilingMs).toBe(60_000);
    });
  });
});

import { beforeEach, describe, expect, test, vi } from "vitest";
import {
  buildErrorFingerprint,
  buildErrorPayload,
  classifyErrorSeverity,
  diagnoseErrorLocally,
  isAuthTokenError,
  isIgnoredBrowserNoise,
  isNetworkError,
  normalizeRoutePath,
  redactSensitive,
  resetErrorGuardStateForTests,
  shouldReportFingerprint,
  trySilentTokenRefresh,
} from "./errorGuard";

describe("errorGuard", () => {
  beforeEach(() => {
    resetErrorGuardStateForTests();
  });

  test("redacts API keys, bearer tokens, emails, and Indian phone numbers", () => {
    const raw = "Failed Bearer eyJhbGciOiJIUzI1NiJ9 key AIzaSyD1234567890abcdefghijkl for user@test.com +91 9876543210";
    const clean = redactSensitive(raw);
    expect(clean).not.toContain("eyJhbGciOiJIUzI1NiJ9");
    expect(clean).not.toContain("AIzaSyD1234567890abcdefghijkl");
    expect(clean).not.toContain("user@test.com");
    expect(clean).not.toContain("9876543210");
    expect(clean).toContain("[api-key]");
    expect(clean).toContain("Bearer [token]");
    expect(clean).toContain("[email]");
    expect(clean).toContain("[phone]");
  });

  test("normalizes dynamic routes and builds stable fingerprints", () => {
    expect(normalizeRoutePath("/bill/abc12345/")).toBe("/bill/:id");
    expect(normalizeRoutePath("/staff/payroll")).toBe("/staff");
    expect(normalizeRoutePath("/attendance/")).toBe("/attendance");
    const a = buildErrorFingerprint({ route: "/staff", source: "window-error", message: "Timeout after 1234 ms" });
    const b = buildErrorFingerprint({ route: "/staff/orders", source: "window-error", message: "Timeout after 5678 ms" });
    expect(a).toBe(b);
  });

  test("dedupes repeated fingerprints within cooldown window", () => {
    expect(shouldReportFingerprint("err_abc", 1_000)).toBe(true);
    expect(shouldReportFingerprint("err_abc", 2_000)).toBe(false);
    expect(shouldReportFingerprint("err_def", 2_000)).toBe(true);
    expect(shouldReportFingerprint("err_abc", 10 * 60 * 1000 + 2_000)).toBe(true);
  });

  test("classifies severity and diagnoses known production errors", () => {
    expect(classifyErrorSeverity({ message: "INTERNAL ASSERTION FAILED", source: "runtime" })).toBe("critical");
    expect(classifyErrorSeverity({ message: "Boom", source: "error-boundary" })).toBe("critical");
    expect(classifyErrorSeverity({ message: "Failed to fetch", source: "runtime" })).toBe("info");
    expect(isAuthTokenError(new Error("auth/id-token-expired"))).toBe(true);
    expect(isNetworkError(new Error("FirebaseError: unavailable"))).toBe(true);

    const chunkDiag = diagnoseErrorLocally("Cannot read properties of undefined (reading 'default')");
    expect(chunkDiag.autoHandled).toBe(true);
    const permDiag = diagnoseErrorLocally("Missing or insufficient permissions");
    expect(permDiag.autoHandled).toBe(false);
    expect(permDiag.quickFix).toContain("firestore:rules");
  });

  test("builds sanitized payload and refreshes expired auth token with cooldown", async () => {
    const payload = buildErrorPayload(new Error("Permission denied for 9876543210"), {
      source: "window-error",
      route: "/attendance",
      context: "Check-in handler",
    });
    expect(payload.route).toBe("/attendance");
    expect(payload.message).toContain("[phone]");
    expect(payload.status).toBe("open");

    const getIdToken = vi.fn().mockResolvedValue("fresh-token");
    expect(await trySilentTokenRefresh(() => ({ getIdToken }))).toBe(true);
    expect(await trySilentTokenRefresh(() => ({ getIdToken }))).toBe(false);
    expect(getIdToken).toHaveBeenCalledTimes(1);
    expect(getIdToken).toHaveBeenCalledWith(true);
  });

  test("ignores harmless in-app WebView and browser noise errors", () => {
    expect(isIgnoredBrowserNoise(new Error("WebViewJavaScriptBridge is not defined"))).toBe(true);
    expect(isIgnoredBrowserNoise("ResizeObserver loop limit exceeded")).toBe(true);
    expect(isIgnoredBrowserNoise("Script error.")).toBe(true);
    expect(isIgnoredBrowserNoise("Failed to register a ServiceWorker for scope ('https://eatndpark.vercel.app/') with script ('https://eatndpark.vercel.app/sw.js'): Timed out while trying to start the Service Worker.")).toBe(true);
    expect(isIgnoredBrowserNoise(new Error("Cannot read properties of undefined (reading 'total')"))).toBe(false);
  });
});

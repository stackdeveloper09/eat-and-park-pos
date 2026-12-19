import { afterEach, describe, expect, it, vi } from "vitest";

const getIdTokenMock = vi.hoisted(() => vi.fn(async () => "mock-id-token"));

vi.mock("../firebase", () => ({
  auth: {
    currentUser: {
      getIdToken: getIdTokenMock,
    },
  },
}));

import { sendPushNotification } from "./sendPush";

describe("sendPushNotification", () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it("posts payload to /api/send-push with bearer token and returns ok", async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({ success: true, sentCount: 1, failureCount: 0, cleanedTokens: 0 }),
    }));
    globalThis.fetch = fetchMock;

    const result = await sendPushNotification({
      targetRole: "vendor",
      targetId: "v123",
      title: "New Stock Request",
      body: "2 items requested",
      url: "/vendor",
    });

    expect(result.ok).toBe(true);
    expect(getIdTokenMock).toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/send-push",
      expect.objectContaining({
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer mock-id-token",
        },
      }),
    );
  });

  it("fails silently with console.warn when API fails or rejects", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    globalThis.fetch = vi.fn(async () => {
      throw new Error("Network down");
    });

    const result = await sendPushNotification({
      targetRole: "admin",
      targetId: "all",
      title: "Payment Request",
      body: "₹500 requested",
      url: "/staff",
    });

    expect(result.ok).toBe(false);
    expect(warnSpy).toHaveBeenCalled();
  });

  it("skips cleanly when required fields are missing", async () => {
    const fetchMock = vi.fn();
    globalThis.fetch = fetchMock;

    const result = await sendPushNotification({ targetRole: "vendor" });
    expect(result).toEqual({ ok: false, skipped: true });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

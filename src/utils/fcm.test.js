import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getMessaging: vi.fn(() => ({ name: "messaging" })),
  getToken: vi.fn(async () => "test-fcm-token-123"),
  isSupported: vi.fn(async () => true),
  onMessage: vi.fn(() => vi.fn()),
  arrayUnion: vi.fn((value) => ({ __op: "arrayUnion", value })),
  doc: vi.fn((_db, collectionName, docId) => ({ path: `${collectionName}/${docId}` })),
  setDoc: vi.fn(async () => {}),
}));

vi.mock("firebase/messaging", () => ({
  getMessaging: mocks.getMessaging,
  getToken: mocks.getToken,
  isSupported: mocks.isSupported,
  onMessage: mocks.onMessage,
}));

vi.mock("firebase/firestore", () => ({
  arrayUnion: mocks.arrayUnion,
  doc: mocks.doc,
  setDoc: mocks.setDoc,
}));

vi.mock("../firebase", () => ({
  app: { name: "app" },
  db: { name: "db" },
}));

describe("fcm helper", () => {
  const originalWindow = globalThis.window;
  const originalNavigator = globalThis.navigator;
  const originalNotification = globalThis.Notification;

  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    vi.stubEnv("VITE_FIREBASE_VAPID_KEY", "test-vapid-key");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    globalThis.window = originalWindow;
    Object.defineProperty(globalThis, "navigator", { value: originalNavigator, configurable: true });
    globalThis.Notification = originalNotification;
  });

  function setupBrowser({ permission = "granted", register = vi.fn(async () => ({ active: {} })) } = {}) {
    globalThis.window = {};
    globalThis.Notification = {
      permission,
      requestPermission: vi.fn(async () => permission),
    };
    Object.defineProperty(globalThis, "navigator", {
      value: { serviceWorker: { register } },
      configurable: true,
    });
    return { register };
  }

  it("fails gracefully when browser does not support Notification or serviceWorker", async () => {
    globalThis.window = {};
    globalThis.Notification = undefined;
    Object.defineProperty(globalThis, "navigator", { value: {}, configurable: true });

    const { isPushSupported, getNotificationPermission, registerForPushNotifications, listenForegroundMessages } =
      await import("./fcm");

    expect(isPushSupported()).toBe(false);
    expect(getNotificationPermission()).toBe("unsupported");

    const result = await registerForPushNotifications("u1", "admin");
    expect(result.ok).toBe(false);
    expect(result.status).toBe("unsupported");

    const unsub = listenForegroundMessages(() => {});
    expect(() => unsub()).not.toThrow();
  });

  it("returns Permission Blocked when user denies notification permission", async () => {
    setupBrowser({ permission: "denied" });
    const { registerForPushNotifications } = await import("./fcm");

    const result = await registerForPushNotifications("vendor1", "vendor");
    expect(result).toEqual({
      ok: false,
      status: "denied",
      message: "Permission Blocked",
    });
    expect(mocks.setDoc).not.toHaveBeenCalled();
  });

  it("registers service worker, fetches token, and merges into pushTokens/{role}_{userId}", async () => {
    const { register } = setupBrowser({ permission: "granted" });
    const { registerForPushNotifications, FCM_SW_PATH, FCM_SW_SCOPE } = await import("./fcm");

    const result = await registerForPushNotifications("uid42", "owner");
    expect(result.ok).toBe(true);
    expect(result.status).toBe("granted");
    expect(result.docId).toBe("admin_uid42");
    expect(result.message).toBe("Notifications Active");

    expect(register).toHaveBeenCalledWith(FCM_SW_PATH, { scope: FCM_SW_SCOPE });
    expect(mocks.getToken).toHaveBeenCalledWith(
      { name: "messaging" },
      expect.objectContaining({ vapidKey: "test-vapid-key" }),
    );
    expect(mocks.doc).toHaveBeenCalledWith({ name: "db" }, "pushTokens", "admin_uid42");
    expect(mocks.arrayUnion).toHaveBeenCalledWith("test-fcm-token-123");
    expect(mocks.setDoc).toHaveBeenCalledWith(
      { path: "pushTokens/admin_uid42" },
      expect.objectContaining({
        tokens: { __op: "arrayUnion", value: "test-fcm-token-123" },
        role: "admin",
        userId: "uid42",
      }),
      { merge: true },
    );
  });

  it("attaches foreground listener and cleans up safely", async () => {
    setupBrowser({ permission: "granted" });
    const detach = vi.fn();
    mocks.onMessage.mockReturnValue(detach);
    const { listenForegroundMessages } = await import("./fcm");

    const cb = vi.fn();
    const unsub = listenForegroundMessages(cb);
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(mocks.onMessage).toHaveBeenCalledTimes(1);
    unsub();
    expect(detach).toHaveBeenCalledTimes(1);
  });
});

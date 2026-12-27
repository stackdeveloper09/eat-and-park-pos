import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("../firebase", () => ({
  db: {},
}));

vi.mock("firebase/firestore", () => ({
  onSnapshotsInSync: vi.fn(() => () => {}),
}));

import SyncStatusBadge from "./SyncStatusBadge";

describe("SyncStatusBadge", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("renders Online • Synced when navigator.onLine is true", () => {
    vi.stubGlobal("navigator", { onLine: true });
    const markup = renderToStaticMarkup(<SyncStatusBadge />);
    expect(markup).toContain("Online • Synced");
    expect(markup).toContain('data-sync-status="online"');
  });

  it("renders Offline Mode • Saving Locally when navigator.onLine is false", () => {
    vi.stubGlobal("navigator", { onLine: false });
    const markup = renderToStaticMarkup(<SyncStatusBadge />);
    expect(markup).toContain("Offline Mode • Saving Locally");
    expect(markup).toContain('data-sync-status="offline"');
  });

  it("supports compact label and light tone variants", () => {
    vi.stubGlobal("navigator", { onLine: true });
    const markup = renderToStaticMarkup(<SyncStatusBadge compact tone="light" />);
    expect(markup).toContain(">Online</span>");
    expect(markup).toContain('title="Online • Synced"');
  });
});

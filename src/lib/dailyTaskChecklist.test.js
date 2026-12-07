import { createRequire } from "node:module";
import { describe, expect, test } from "vitest";

const require = createRequire(import.meta.url);
const {
  buildDailyTaskItems,
  mergeDailyTaskItems,
  dailyTaskDocumentId,
} = require("../../functions/dailyTaskChecklist.js");

describe("daily task checklist generation", () => {
  const templates = [
    { id: "inactive", dutyRole: "waiter", title: "Inactive", active: false, order: 0 },
    { id: "close", dutyRole: "waiter", title: "Close tables", section: "closing", active: true, order: 2 },
    { id: "open", dutyRole: "waiter", title: "Set tables", section: "opening", active: true, order: 1 },
    { id: "cash", dutyRole: "cashier", title: "Count float", active: true, order: 0 },
  ];

  test("creates today's items only from the staff member's active duty-role templates", () => {
    const tasks = buildDailyTaskItems(templates, "waiter");

    expect(dailyTaskDocumentId("staff-1", "2026-04-02")).toBe("staff-1_2026-04-02");
    expect(tasks.map((task) => task.taskId)).toEqual(["open", "close"]);
    expect(buildDailyTaskItems(templates, "")).toEqual([]);
  });

  test("repeat initialization preserves completed tasks and does not add duplicates", () => {
    const completedTask = {
      ...buildDailyTaskItems(templates, "waiter")[0],
      done: true,
      doneAt: 123,
      note: "Completed",
    };
    const initial = [completedTask];
    const initialized = mergeDailyTaskItems(initial, buildDailyTaskItems(templates, "waiter"));
    const repeated = mergeDailyTaskItems(initialized, buildDailyTaskItems(templates, "waiter"));

    expect(repeated).toHaveLength(2);
    expect(repeated[0]).toMatchObject({ taskId: "open", done: true, doneAt: 123, note: "Completed" });
    expect(repeated.map((task) => task.taskId)).toEqual(["open", "close"]);
  });
});

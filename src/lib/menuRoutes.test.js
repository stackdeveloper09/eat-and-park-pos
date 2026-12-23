import { describe, expect, it } from "vitest";
import {
  buildMenuOrderPath,
  buildTableMenuUrl,
  getMenuTableNumber,
} from "./menuRoutes";

describe("menuRoutes", () => {
  it("reads optional table numbers within the generated table range", () => {
    expect(getMenuTableNumber("?table=5")).toBe(5);
    expect(getMenuTableNumber("")).toBeNull();
    expect(getMenuTableNumber("?table=0")).toBeNull();
    expect(getMenuTableNumber("?table=101")).toBeNull();
    expect(getMenuTableNumber("?table=2.5")).toBeNull();
  });

  it("keeps a valid table number when linking to the order experience", () => {
    expect(buildMenuOrderPath(5)).toBe("/?table=5&tableView=order");
    expect(buildMenuOrderPath(null)).toBe("/?tableView=order");
  });

  it("builds QR targets for the standalone menu route", () => {
    expect(buildTableMenuUrl("https://eatndpark.vercel.app", 5))
      .toBe("https://eatndpark.vercel.app/menu?table=5");
  });
});

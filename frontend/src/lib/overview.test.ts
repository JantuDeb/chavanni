import { describe, expect, it } from "vitest";
import { PERIODS } from "./overview";

describe("overview periods", () => {
  it("offers a five-year TWR window", () => {
    expect(PERIODS).toContain("5Y");
    expect(PERIODS.indexOf("5Y")).toBe(PERIODS.indexOf("1Y") + 1);
  });
});

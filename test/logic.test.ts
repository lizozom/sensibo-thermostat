import { describe, expect, it } from "vitest";
import { decide, withinHours } from "../src/logic.js";

describe("decide (deadband)", () => {
  const band = { min: 20, max: 24 };

  it("turns on at/above max when off", () => {
    expect(decide({ temp: 24, isOn: false, ...band })).toBe("on");
    expect(decide({ temp: 25, isOn: false, ...band })).toBe("on");
  });

  it("does nothing at/above max when already on", () => {
    expect(decide({ temp: 25, isOn: true, ...band })).toBe("hold");
  });

  it("turns off below min when on", () => {
    expect(decide({ temp: 19.9, isOn: true, ...band })).toBe("off");
    expect(decide({ temp: 19, isOn: true, ...band })).toBe("off");
  });

  it("holds exactly at min (min is exclusive)", () => {
    expect(decide({ temp: 20, isOn: true, ...band })).toBe("hold");
    expect(decide({ temp: 20, isOn: false, ...band })).toBe("hold");
  });

  it("does nothing below min when already off", () => {
    expect(decide({ temp: 19, isOn: false, ...band })).toBe("hold");
  });

  it("holds inside the deadband regardless of state", () => {
    expect(decide({ temp: 22, isOn: true, ...band })).toBe("hold");
    expect(decide({ temp: 22, isOn: false, ...band })).toBe("hold");
  });
});

describe("withinHours", () => {
  const at = (h: number, m = 0) => new Date(2026, 6, 26, h, m);

  it("is always true when no window is set", () => {
    expect(withinHours(at(3), undefined, undefined)).toBe(true);
  });

  it("handles a same-day window", () => {
    expect(withinHours(at(9), "08:00", "17:00")).toBe(true);
    expect(withinHours(at(7), "08:00", "17:00")).toBe(false);
    expect(withinHours(at(17), "08:00", "17:00")).toBe(false); // end exclusive
  });

  it("handles an overnight window that wraps midnight", () => {
    const start = "22:00";
    const end = "07:00";
    expect(withinHours(at(23), start, end)).toBe(true);
    expect(withinHours(at(2), start, end)).toBe(true);
    expect(withinHours(at(6, 59), start, end)).toBe(true);
    expect(withinHours(at(7), start, end)).toBe(false); // end exclusive
    expect(withinHours(at(12), start, end)).toBe(false);
    expect(withinHours(at(22), start, end)).toBe(true); // start inclusive
  });
});

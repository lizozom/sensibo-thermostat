import { describe, expect, it } from "vitest";
import {
  decide,
  dryPhase,
  isCooling,
  minutesSinceWindowEnd,
  needsHandoff,
  withinHours,
} from "../src/logic.js";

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

describe("isCooling", () => {
  const cool = { coolTemp: 23 };

  it("follows the power flag under the off strategy", () => {
    const strategy = "off" as const;
    expect(isCooling({ on: true, targetTemperature: 27, ...cool, strategy })).toBe(true);
    expect(isCooling({ on: false, targetTemperature: 23, ...cool, strategy })).toBe(false);
  });

  it("distinguishes cooling from coasting by setpoint", () => {
    const strategy = "setpoint" as const;
    expect(isCooling({ on: true, targetTemperature: 23, ...cool, strategy })).toBe(true);
    expect(isCooling({ on: true, targetTemperature: 22, ...cool, strategy })).toBe(true);
    expect(isCooling({ on: true, targetTemperature: 27, ...cool, strategy })).toBe(false);
  });

  it("is never cooling while powered off", () => {
    const strategy = "setpoint" as const;
    expect(isCooling({ on: false, targetTemperature: 23, ...cool, strategy })).toBe(false);
  });

  it("treats an unknown setpoint as not cooling", () => {
    const strategy = "setpoint" as const;
    expect(isCooling({ on: true, targetTemperature: undefined, ...cool, strategy })).toBe(false);
  });
});

describe("needsHandoff", () => {
  const idle = { idleTemp: 27 };

  it("hands back a unit left coasting", () => {
    expect(needsHandoff({ on: true, targetTemperature: 27, ...idle })).toBe(true);
  });

  it("does not re-send once already handed back", () => {
    expect(needsHandoff({ on: true, targetTemperature: 23, ...idle })).toBe(false);
  });

  it("leaves a hand-set temperature alone", () => {
    expect(needsHandoff({ on: true, targetTemperature: 25, ...idle })).toBe(false);
  });

  it("does not power on a unit that was switched off", () => {
    expect(needsHandoff({ on: false, targetTemperature: 27, ...idle })).toBe(false);
  });
});

describe("minutesSinceWindowEnd", () => {
  const at = (h: number, m = 0) => new Date(2026, 6, 27, h, m);

  it("counts up from the window closing", () => {
    expect(minutesSinceWindowEnd(at(8), "08:00")).toBe(0);
    expect(minutesSinceWindowEnd(at(8, 7), "08:00")).toBe(7);
    expect(minutesSinceWindowEnd(at(9, 30), "08:00")).toBe(90);
  });

  it("wraps rather than going negative before the boundary", () => {
    expect(minutesSinceWindowEnd(at(7, 50), "08:00")).toBe(1430);
  });
});

describe("dryPhase", () => {
  const spans = { dryMinutes: 10, graceMinutes: 60 };

  it("dries for the configured span", () => {
    expect(dryPhase({ minutesSinceEnd: 0, ...spans })).toBe("drying");
    expect(dryPhase({ minutesSinceEnd: 9, ...spans })).toBe("drying");
  });

  it("restores once drying is over", () => {
    expect(dryPhase({ minutesSinceEnd: 10, ...spans })).toBe("restore");
    expect(dryPhase({ minutesSinceEnd: 69, ...spans })).toBe("restore");
  });

  it("stops competing for fan mode after the grace period", () => {
    expect(dryPhase({ minutesSinceEnd: 70, ...spans })).toBe("none");
    expect(dryPhase({ minutesSinceEnd: 600, ...spans })).toBe("none");
  });

  it("is inactive well before the window closes again", () => {
    expect(dryPhase({ minutesSinceEnd: 1430, ...spans })).toBe("none");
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

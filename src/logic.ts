/**
 * Pure decision logic — no I/O, fully unit-testable.
 */

export type Decision = "on" | "off" | "hold";

export interface DecisionInput {
  /** Current room temperature. */
  temp: number;
  /** Whether the AC is currently on. */
  isOn: boolean;
  /** Strictly below this, turn off. */
  min: number;
  /** At/above this, turn on. */
  max: number;
}

/**
 * Deadband thermostat decision:
 * - at/above `max` and currently off  → turn `on`
 * - strictly below `min` and currently on → turn `off`
 * - otherwise                         → `hold` (the min..max gap is hysteresis)
 */
export function decide({ temp, isOn, min, max }: DecisionInput): Decision {
  if (temp >= max && !isOn) return "on";
  if (temp < min && isOn) return "off";
  return "hold";
}

function toMinutes(hm: string): number {
  const [h, m] = hm.split(":");
  return Number(h) * 60 + Number(m);
}

/**
 * Is `now` within the operating window [start, end)? Handles windows that wrap
 * past midnight (e.g. 22:00 → 07:00). If either bound is undefined, always true.
 */
export function withinHours(now: Date, start?: string, end?: string): boolean {
  if (!start || !end) return true;
  const cur = now.getHours() * 60 + now.getMinutes();
  const s = toMinutes(start);
  const e = toMinutes(end);
  if (s === e) return true; // full day
  if (s < e) return cur >= s && cur < e; // same-day window
  return cur >= s || cur < e; // overnight wrap
}

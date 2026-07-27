/**
 * Pure decision logic — no I/O, fully unit-testable.
 */

export type Decision = "on" | "off" | "hold";

/**
 * How the thermostat stops cooling.
 *
 * - `"off"` — send a power-off command.
 * - `"setpoint"` — leave the unit running and raise the target temperature out
 *   of reach. Inverter compressors are designed to modulate continuously, so
 *   repeatedly powering them down is both harder on the hardware and noisier
 *   (each power command draws a confirmation beep). Coasting on a high setpoint
 *   keeps the fan steady and the compressor idling instead.
 */
export type IdleStrategy = "off" | "setpoint";

export interface DecisionInput {
  /** Current room temperature. */
  temp: number;
  /** Whether the AC is currently cooling (see {@link isCooling}). */
  isOn: boolean;
  /** Strictly below this, stop cooling. */
  min: number;
  /** At/above this, start cooling. */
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

export interface CoolingInput {
  /** `acState.on` as reported by the pod. */
  on: boolean;
  /** `acState.targetTemperature` as reported by the pod. */
  targetTemperature?: number;
  /** The setpoint this thermostat uses when cooling. */
  coolTemp: number;
  strategy: IdleStrategy;
}

/**
 * Is the unit currently cooling on our behalf?
 *
 * Under `"off"` the power flag answers it. Under `"setpoint"` the unit is
 * always powered, so the setpoint is what distinguishes cooling from coasting:
 * at or below the cooling target counts as cooling, anything higher is a
 * coast. An unknown setpoint is treated as not cooling, so the next cycle
 * re-asserts a known state rather than sitting on an assumption.
 */
export function isCooling({ on, targetTemperature, coolTemp, strategy }: CoolingInput): boolean {
  if (!on) return false;
  if (strategy === "off") return true;
  return targetTemperature !== undefined && targetTemperature <= coolTemp;
}

export interface HandoffInput {
  on: boolean;
  targetTemperature?: number;
  /** The setpoint this thermostat uses when coasting. */
  idleTemp: number;
}

/**
 * When the operating window ends, the unit is handed back at the cooling
 * setpoint rather than powered down — an inverter is happier left running, and
 * the room still wants cooling during the day.
 *
 * Only a unit parked on our idle setpoint needs that handoff. One already at
 * the cooling setpoint is where it should be, and one powered off or sitting on
 * a hand-set temperature was put there deliberately. Narrowing it this way also
 * makes the handoff self-limiting: it fires on the first cycle after the window
 * closes and then stops matching, so it never re-sends on later polls.
 */
export function needsHandoff({ on, targetTemperature, idleTemp }: HandoffInput): boolean {
  return on && targetTemperature === idleTemp;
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

/** Minutes elapsed since the operating window closed, wrapping at 24h. */
export function minutesSinceWindowEnd(now: Date, end: string): number {
  const cur = now.getHours() * 60 + now.getMinutes();
  return (cur - toMinutes(end) + 1440) % 1440;
}

/**
 * What the anti-mold routine should be doing right now.
 *
 * - `"drying"` — run the fan to dry condensate off the evaporator coil.
 * - `"restore"` — drying is done; put the unit back to its cooling settings.
 * - `"none"` — nothing to do.
 */
export type DryPhase = "drying" | "restore" | "none";

export interface DryPhaseInput {
  minutesSinceEnd: number;
  /** How long the fan runs. */
  dryMinutes: number;
  /**
   * How long after drying the restore stays eligible. Bounding it matters: the
   * restore is recognised by the unit being in fan mode, and without a deadline
   * this would also override fan mode selected by hand hours later.
   */
  graceMinutes: number;
}

export function dryPhase({ minutesSinceEnd, dryMinutes, graceMinutes }: DryPhaseInput): DryPhase {
  if (minutesSinceEnd < dryMinutes) return "drying";
  if (minutesSinceEnd < dryMinutes + graceMinutes) return "restore";
  return "none";
}

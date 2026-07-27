import type { SensiboClient } from "sensibo-api";
import type { Config } from "./config.js";
import {
  type Decision,
  decide,
  dryPhase,
  isCooling,
  minutesSinceWindowEnd,
  needsHandoff,
  withinHours,
} from "./logic.js";
import type { AntiMoldPhase } from "./telemetry.js";

/**
 * How long after the drying run the restore stays eligible. The restore is
 * recognised by the unit being in fan mode, so this bound stops it from
 * overriding fan mode someone selected by hand later in the day.
 */
const ANTI_MOLD_GRACE_MINUTES = 60;
import type { Telemetry } from "./telemetry.js";

export interface Device {
  id: string;
  room?: string;
}

/** Resolve which pod to control, from config or by discovery. */
export async function resolveDevice(client: SensiboClient, config: Config): Promise<Device> {
  const pods = await client.pods.list({ fields: ["id", "room"] });

  if (config.deviceId) {
    const match = pods.find((p) => p.id === config.deviceId);
    return { id: config.deviceId, room: match?.room?.name };
  }
  if (config.room) {
    const match = pods.find((p) => p.room?.name === config.room);
    if (!match?.id) {
      const names = pods.map((p) => p.room?.name ?? p.id).join(", ");
      throw new Error(`No pod for room "${config.room}". Available: ${names}`);
    }
    return { id: match.id, room: match.room?.name };
  }
  if (pods.length === 1 && pods[0]?.id) {
    return { id: pods[0].id, room: pods[0].room?.name };
  }
  const names = pods.map((p) => `${p.room?.name ?? "?"} (${p.id})`).join(", ");
  throw new Error(
    `Multiple pods found — set SENSIBO_DEVICE_ID or SENSIBO_ROOM. Available: ${names}`,
  );
}

/**
 * Timestamp in the process timezone (TZ env), not UTC — decisions are made
 * against local time, so logs must read in local time too. "sv-SE" yields
 * ISO-shaped `YYYY-MM-DD HH:MM:SS`.
 */
function ts(now: Date): string {
  return now.toLocaleString("sv-SE");
}

/** Run one control cycle: read, decide, (maybe) act, emit telemetry. */
export async function runCycle(
  client: SensiboClient,
  config: Config,
  device: Device,
  telemetry: Telemetry,
  now: Date = new Date(),
): Promise<void> {
  const within = withinHours(now, config.hoursStart, config.hoursEnd);

  const measurement = await client.measurements.current(device.id);
  const temp = measurement?.temperature;
  const humidity = measurement?.humidity;
  const currentState = await client.acStates.getCurrent(device.id);
  const coolTemp = config.onState.targetTemperature ?? 22;
  const idleTemp = config.idleState?.targetTemperature ?? coolTemp;
  const isOn = isCooling({
    on: currentState?.on ?? false,
    targetTemperature: currentState?.targetTemperature,
    coolTemp,
    strategy: config.idleStrategy,
  });

  let decision: Decision = "hold";
  let action: Decision = "hold";
  let antiMold: AntiMoldPhase | undefined;

  if (!within) {
    // Anti-mold: once the window closes, run the fan for a spell to dry the
    // coil, then put the unit back on its cooling settings. Both steps are
    // derived from the clock plus the unit's observed mode rather than from
    // remembered state, so a restart mid-run still finishes the sequence.
    const phase =
      config.antiMold && config.hoursEnd
        ? dryPhase({
            minutesSinceEnd: minutesSinceWindowEnd(now, config.hoursEnd),
            dryMinutes: config.antiMoldMinutes,
            graceMinutes: ANTI_MOLD_GRACE_MINUTES,
          })
        : "none";
    const powered = currentState?.on ?? false;
    const inFanMode = currentState?.mode === config.fanState?.mode;

    // Only dry a unit that is actually running — a coil that never cooled has
    // no condensate on it, and switching an off unit on to blow air would be a
    // surprise rather than maintenance.
    if (phase === "drying" && powered && !inFanMode) {
      antiMold = "drying";
      if (!config.dryRun && config.fanState) {
        await client.acStates.set(device.id, config.fanState);
      }
      console.log(
        `${ts(now)}  off-hours — anti-mold: fan for ${config.antiMoldMinutes}m` +
          `${config.dryRun ? " (DRY_RUN)" : ""} (temp ${fmt(temp)}°C)`,
      );
    } else if (phase === "restore" && powered && inFanMode) {
      antiMold = "restore";
      action = "on";
      if (!config.dryRun) await client.acStates.set(device.id, config.onState);
      console.log(
        `${ts(now)}  off-hours — anti-mold done, back to ${config.onState.mode} ${coolTemp}°` +
          `${config.dryRun ? " (DRY_RUN)" : ""} (temp ${fmt(temp)}°C)`,
      );
    } else {
      // Hand the unit back at the cooling setpoint once the window closes,
      // rather than leaving it parked on the coasting setpoint all day. Fires
      // on the first off-hours cycle and then stops matching, so it costs one
      // command.
      const handoff =
        config.idleStrategy === "setpoint" &&
        needsHandoff({
          on: powered,
          targetTemperature: currentState?.targetTemperature,
          idleTemp,
        });
      if (handoff && !config.dryRun) {
        await client.acStates.set(device.id, config.onState);
        action = "on";
        console.log(`${ts(now)}  off-hours — handing back at ${coolTemp}° (temp ${fmt(temp)}°C)`);
      } else if (handoff) {
        console.log(
          `${ts(now)}  off-hours — would hand back at ${coolTemp}° (DRY_RUN, temp ${fmt(temp)}°C)`,
        );
      } else {
        console.log(`${ts(now)}  off-hours — leaving AC as-is (temp ${fmt(temp)}°C)`);
      }
    }
  } else if (temp === undefined) {
    console.warn(`${ts(now)}  no temperature reading — holding`);
  } else {
    decision = decide({ temp, isOn, min: config.tempMin, max: config.tempMax });
    if (decision !== "hold" && !config.dryRun) {
      if (decision === "on") await client.acStates.set(device.id, config.onState);
      else if (config.idleState) await client.acStates.set(device.id, config.idleState);
      else await client.acStates.turnOff(device.id);
      action = decision;
    }
    // Under "setpoint" nothing is powered on or off, so name the setpoint being
    // applied rather than saying "on"/"off" — those would read as power states.
    const verb =
      config.idleStrategy === "setpoint"
        ? decision === "on"
          ? `cool ${coolTemp}°`
          : `coast ${idleTemp}°`
        : decision;
    const suffix =
      decision === "hold" ? "hold" : config.dryRun ? `would ${verb} (DRY_RUN)` : `→ ${verb}`;
    const state =
      config.idleStrategy === "setpoint" ? (isOn ? "cooling" : "coasting") : isOn ? "on" : "off";
    console.log(
      `${ts(now)}  temp ${fmt(temp)}°C  AC ${state}  ` +
        `[${config.tempMin}-${config.tempMax}]  ${suffix}`,
    );
  }

  telemetry.record({
    deviceId: device.id,
    room: device.room,
    temperature: temp,
    humidity,
    isOn,
    targetTemperature: currentState?.targetTemperature,
    idleStrategy: config.idleStrategy,
    antiMold,
    decision,
    action,
    withinHours: within,
    dryRun: config.dryRun,
    tempMin: config.tempMin,
    tempMax: config.tempMax,
  });
}

function fmt(n: number | undefined): string {
  return n === undefined ? "?" : n.toFixed(1);
}

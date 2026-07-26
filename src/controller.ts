import type { SensiboClient } from "sensibo-api";
import type { Config } from "./config.js";
import { type Decision, decide, withinHours } from "./logic.js";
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
  const isOn = currentState?.on ?? false;

  let decision: Decision = "hold";
  let action: Decision = "hold";

  if (!within) {
    console.log(`${ts(now)}  off-hours — leaving AC as-is (temp ${fmt(temp)}°C)`);
  } else if (temp === undefined) {
    console.warn(`${ts(now)}  no temperature reading — holding`);
  } else {
    decision = decide({ temp, isOn, min: config.tempMin, max: config.tempMax });
    if (decision !== "hold" && !config.dryRun) {
      if (decision === "on") await client.acStates.set(device.id, config.onState);
      else await client.acStates.turnOff(device.id);
      action = decision;
    }
    const suffix =
      decision === "hold"
        ? "hold"
        : config.dryRun
          ? `would ${decision} (DRY_RUN)`
          : `→ ${decision}`;
    console.log(
      `${ts(now)}  temp ${fmt(temp)}°C  AC ${isOn ? "on" : "off"}  ` +
        `[${config.tempMin}-${config.tempMax}]  ${suffix}`,
    );
  }

  telemetry.record({
    deviceId: device.id,
    room: device.room,
    temperature: temp,
    humidity,
    isOn,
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

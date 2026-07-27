import type { AcState } from "sensibo-api";
import type { IdleStrategy } from "./logic.js";

export interface Config {
  apiKey: string;
  deviceId?: string;
  room?: string;
  tempMin: number;
  tempMax: number;
  /** AC state applied when the thermostat starts cooling. */
  onState: AcState;
  /** How cooling stops: power off, or coast on a high setpoint. */
  idleStrategy: IdleStrategy;
  /**
   * AC state applied to stop cooling under the `"setpoint"` strategy — same as
   * {@link Config.onState} but with the target raised out of reach. Undefined
   * under the `"off"` strategy.
   */
  idleState?: AcState;
  /**
   * Run the fan for a spell when the operating window closes, to dry
   * condensate off the coil before the unit sits idle. Requires operating
   * hours to be configured — there is no window end without them.
   */
  antiMold: boolean;
  /** How long the anti-mold fan runs, in minutes. */
  antiMoldMinutes: number;
  /** AC state applied during the anti-mold fan run. */
  fanState?: AcState;
  pollIntervalMs: number;
  hoursStart?: string;
  hoursEnd?: string;
  dryRun: boolean;
  telemetryEnabled: boolean;
  serviceName: string;
}

class ConfigError extends Error {}

function req(name: string): string {
  const v = process.env[name];
  if (v === undefined || v === "") {
    throw new ConfigError(`Missing required env var: ${name}`);
  }
  return v;
}

function num(name: string, fallback?: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === "") {
    if (fallback !== undefined) return fallback;
    throw new ConfigError(`Missing required numeric env var: ${name}`);
  }
  const n = Number(raw);
  if (!Number.isFinite(n)) {
    throw new ConfigError(`Env var ${name} must be a number, got "${raw}"`);
  }
  return n;
}

function bool(name: string, fallback: boolean): boolean {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  return ["1", "true", "yes", "on"].includes(raw.toLowerCase());
}

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

function hours(name: string): string | undefined {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return undefined;
  if (!HHMM.test(raw)) {
    throw new ConfigError(`Env var ${name} must be HH:MM (24h), got "${raw}"`);
  }
  return raw;
}

/** Read and validate configuration from the environment. Throws on bad input. */
export function loadConfig(env = process.env): Config {
  // `env` param kept for testability; helpers read process.env, so sync it.
  if (env !== process.env) Object.assign(process.env, env);

  const tempMin = num("TEMP_MIN");
  const tempMax = num("TEMP_MAX");
  if (tempMin >= tempMax) {
    throw new ConfigError(`TEMP_MIN (${tempMin}) must be below TEMP_MAX (${tempMax}).`);
  }

  const hoursStart = hours("OPERATING_HOURS_START");
  const hoursEnd = hours("OPERATING_HOURS_END");
  if ((hoursStart === undefined) !== (hoursEnd === undefined)) {
    throw new ConfigError("Set both OPERATING_HOURS_START and OPERATING_HOURS_END, or neither.");
  }

  const coolTemp = num("AC_TARGET_TEMP", 22);
  const onState: AcState = {
    on: true,
    mode: process.env.AC_MODE ?? "cool",
    fanLevel: process.env.AC_FAN_LEVEL ?? "auto",
    targetTemperature: coolTemp,
    temperatureUnit: (process.env.AC_TEMP_UNIT ?? "C") as "C" | "F",
  };

  const rawStrategy = process.env.IDLE_STRATEGY ?? "off";
  if (rawStrategy !== "off" && rawStrategy !== "setpoint") {
    throw new ConfigError(`IDLE_STRATEGY must be "off" or "setpoint", got "${rawStrategy}".`);
  }
  const idleStrategy: IdleStrategy = rawStrategy;

  let idleState: AcState | undefined;
  if (idleStrategy === "setpoint") {
    const idleTemp = num("AC_IDLE_TEMP", 27);
    if (idleTemp <= coolTemp) {
      throw new ConfigError(
        `AC_IDLE_TEMP (${idleTemp}) must be above AC_TARGET_TEMP (${coolTemp}) — otherwise the unit keeps cooling while idle.`,
      );
    }
    idleState = { ...onState, targetTemperature: idleTemp };
  }

  const antiMold = bool("ANTI_MOLD", false);
  const antiMoldMinutes = num("ANTI_MOLD_MINUTES", 10);
  if (antiMold && hoursEnd === undefined) {
    throw new ConfigError(
      "ANTI_MOLD needs OPERATING_HOURS_START/END — it runs when the window ends.",
    );
  }
  if (antiMold && antiMoldMinutes <= 0) {
    throw new ConfigError(`ANTI_MOLD_MINUTES must be positive, got ${antiMoldMinutes}.`);
  }
  const fanState: AcState | undefined = antiMold
    ? { ...onState, mode: process.env.AC_FAN_MODE ?? "fan" }
    : undefined;

  return {
    apiKey: req("SENSIBO_API_KEY"),
    deviceId: process.env.SENSIBO_DEVICE_ID || undefined,
    room: process.env.SENSIBO_ROOM || undefined,
    tempMin,
    tempMax,
    onState,
    idleStrategy,
    idleState,
    antiMold,
    antiMoldMinutes,
    fanState,
    pollIntervalMs: num("POLL_INTERVAL_MINUTES", 5) * 60_000,
    hoursStart,
    hoursEnd,
    dryRun: bool("DRY_RUN", false),
    telemetryEnabled: Boolean(process.env.OTEL_EXPORTER_OTLP_ENDPOINT),
    serviceName: process.env.OTEL_SERVICE_NAME ?? "sensibo-thermostat",
  };
}

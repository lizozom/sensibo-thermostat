import type { AcState } from "sensibo-api";

export interface Config {
  apiKey: string;
  deviceId?: string;
  room?: string;
  tempMin: number;
  tempMax: number;
  /** AC state applied when turning the unit ON. */
  onState: AcState;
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

  const onState: AcState = {
    on: true,
    mode: process.env.AC_MODE ?? "cool",
    fanLevel: process.env.AC_FAN_LEVEL ?? "auto",
    targetTemperature: num("AC_TARGET_TEMP", 22),
    temperatureUnit: (process.env.AC_TEMP_UNIT ?? "C") as "C" | "F",
  };

  return {
    apiKey: req("SENSIBO_API_KEY"),
    deviceId: process.env.SENSIBO_DEVICE_ID || undefined,
    room: process.env.SENSIBO_ROOM || undefined,
    tempMin,
    tempMax,
    onState,
    pollIntervalMs: num("POLL_INTERVAL_MINUTES", 5) * 60_000,
    hoursStart,
    hoursEnd,
    dryRun: bool("DRY_RUN", false),
    telemetryEnabled: Boolean(process.env.OTEL_EXPORTER_OTLP_ENDPOINT),
    serviceName: process.env.OTEL_SERVICE_NAME ?? "sensibo-thermostat",
  };
}

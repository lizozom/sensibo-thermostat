import { SensiboClient } from "sensibo-api";
import { loadConfig } from "./config.js";
import { type Device, resolveDevice, runCycle } from "./controller.js";
import { initTelemetry } from "./telemetry.js";

async function main(): Promise<void> {
  const once = process.argv.includes("--once");
  const config = loadConfig();
  const client = new SensiboClient({ apiKey: config.apiKey });
  const telemetry = initTelemetry(config);

  let device: Device;
  try {
    device = await resolveDevice(client, config);
  } catch (err) {
    console.error(`Failed to resolve device: ${(err as Error).message}`);
    await telemetry.shutdown();
    process.exit(1);
  }

  // Operating hours are evaluated in the process timezone; name it so a
  // misconfigured TZ (silently falling back to UTC) is visible at startup.
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const hours =
    config.hoursStart && config.hoursEnd
      ? `${config.hoursStart}–${config.hoursEnd} ${zone}`
      : "24/7";
  const idle =
    config.idleStrategy === "setpoint"
      ? `coast @ ${config.idleState?.targetTemperature}°`
      : "power off";
  console.log(
    `sensibo-thermostat: ${device.room ?? device.id} — ` +
      `deadband ${config.tempMin}-${config.tempMax}°${config.onState.temperatureUnit}, ` +
      `cool @ ${config.onState.targetTemperature}° / ${idle}, ` +
      `poll ${config.pollIntervalMs / 60_000}m, hours ${hours}` +
      `${config.antiMold ? `, anti-mold ${config.antiMoldMinutes}m` : ""}` +
      `${config.dryRun ? ", DRY_RUN" : ""}` +
      `${config.telemetryEnabled ? ", OTEL on" : ""}`,
  );

  const cycle = async () => {
    try {
      await runCycle(client, config, device, telemetry);
    } catch (err) {
      console.error(`cycle error: ${(err as Error).message}`);
    }
  };

  if (once) {
    await cycle();
    await telemetry.shutdown();
    return;
  }

  let timer: NodeJS.Timeout | undefined;
  let stopping = false;

  const loop = async () => {
    if (stopping) return;
    await cycle();
    if (!stopping) timer = setTimeout(loop, config.pollIntervalMs);
  };

  const shutdown = async (signal: string) => {
    if (stopping) return;
    stopping = true;
    if (timer) clearTimeout(timer);
    console.log(`\n${signal} — shutting down`);
    await telemetry.shutdown();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));

  await loop();
}

void main();

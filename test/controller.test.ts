import type { AcState, SensiboClient } from "sensibo-api";
import { describe, expect, it } from "vitest";
import type { Config } from "../src/config.js";
import { runCycle } from "../src/controller.js";
import type { Telemetry } from "../src/telemetry.js";

const NOOP_TELEMETRY: Telemetry = { record() {}, async shutdown() {} };

const onState: AcState = {
  on: true,
  mode: "cool",
  fanLevel: "low",
  targetTemperature: 24,
  temperatureUnit: "C",
};

const baseConfig: Config = {
  apiKey: "k",
  tempMin: 22,
  tempMax: 23.2,
  onState,
  idleStrategy: "off",
  antiMold: true,
  antiMoldMinutes: 10,
  fanState: { ...onState, mode: "fan" },
  pollIntervalMs: 300_000,
  hoursStart: "20:00",
  hoursEnd: "08:00",
  dryRun: false,
  telemetryEnabled: false,
  serviceName: "test",
};

/** A stub pod that records the commands sent to it. */
function stubClient(state: AcState, temp = 22.5) {
  const sent: AcState[] = [];
  let current = state;
  const client = {
    measurements: { current: async () => ({ temperature: temp, humidity: 50 }) },
    acStates: {
      getCurrent: async () => current,
      set: async (_id: string, next: AcState) => {
        sent.push(next);
        current = next;
      },
      turnOff: async () => {
        sent.push({ on: false });
        current = { ...current, on: false };
      },
    },
  } as unknown as SensiboClient;
  return { client, sent };
}

const device = { id: "pod1", room: "Home" };
const at = (h: number, m: number) => new Date(2026, 6, 27, h, m);

describe("anti-mold routine", () => {
  it("switches a running unit to fan when the window closes", async () => {
    const { client, sent } = stubClient({ ...onState });
    await runCycle(client, baseConfig, device, NOOP_TELEMETRY, at(8, 2));
    expect(sent).toHaveLength(1);
    expect(sent[0]?.mode).toBe("fan");
  });

  it("does not re-send while already drying", async () => {
    const { client, sent } = stubClient({ ...onState, mode: "fan" });
    await runCycle(client, baseConfig, device, NOOP_TELEMETRY, at(8, 7));
    expect(sent).toHaveLength(0);
  });

  it("restores cooling once drying is done", async () => {
    const { client, sent } = stubClient({ ...onState, mode: "fan" });
    await runCycle(client, baseConfig, device, NOOP_TELEMETRY, at(8, 12));
    expect(sent).toHaveLength(1);
    expect(sent[0]?.mode).toBe("cool");
    expect(sent[0]?.targetTemperature).toBe(24);
  });

  it("leaves a unit that was already off alone", async () => {
    const { client, sent } = stubClient({ ...onState, on: false });
    await runCycle(client, baseConfig, device, NOOP_TELEMETRY, at(8, 2));
    expect(sent).toHaveLength(0);
  });

  it("does not touch fan mode selected later in the day", async () => {
    const { client, sent } = stubClient({ ...onState, mode: "fan" });
    await runCycle(client, baseConfig, device, NOOP_TELEMETRY, at(14, 0));
    expect(sent).toHaveLength(0);
  });

  it("stays out of the way when disabled", async () => {
    const { client, sent } = stubClient({ ...onState });
    const config = { ...baseConfig, antiMold: false, fanState: undefined };
    await runCycle(client, config, device, NOOP_TELEMETRY, at(8, 2));
    expect(sent).toHaveLength(0);
  });

  it("sends nothing under DRY_RUN", async () => {
    const { client, sent } = stubClient({ ...onState });
    await runCycle(client, { ...baseConfig, dryRun: true }, device, NOOP_TELEMETRY, at(8, 2));
    expect(sent).toHaveLength(0);
  });

  it("still runs the normal band inside the window", async () => {
    const { client, sent } = stubClient({ ...onState, on: false }, 23.3);
    await runCycle(client, baseConfig, device, NOOP_TELEMETRY, at(23, 0));
    expect(sent).toHaveLength(1);
    expect(sent[0]?.mode).toBe("cool");
  });
});

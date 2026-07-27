import { type Counter, DiagConsoleLogger, DiagLogLevel, diag, metrics } from "@opentelemetry/api";
import { logs } from "@opentelemetry/api-logs";
import { OTLPLogExporter } from "@opentelemetry/exporter-logs-otlp-proto";
import { OTLPMetricExporter } from "@opentelemetry/exporter-metrics-otlp-proto";
import { Resource } from "@opentelemetry/resources";
import { BatchLogRecordProcessor, LoggerProvider } from "@opentelemetry/sdk-logs";
import { MeterProvider, PeriodicExportingMetricReader } from "@opentelemetry/sdk-metrics";
import { ATTR_SERVICE_NAME } from "@opentelemetry/semantic-conventions";
import type { Config } from "./config.js";
import type { Decision, IdleStrategy } from "./logic.js";

/** Which step of the anti-mold routine a cycle performed. */
export type AntiMoldPhase = "drying" | "restore";

/** One measurement + decision from a control cycle. */
export interface TelemetryEvent {
  deviceId: string;
  room?: string;
  temperature?: number;
  humidity?: number;
  /** Whether the unit is cooling — not merely powered. */
  isOn: boolean;
  /** The unit's current setpoint, which distinguishes cooling from coasting. */
  targetTemperature?: number;
  idleStrategy: IdleStrategy;
  /** Set on the cycles where the anti-mold routine acted. */
  antiMold?: AntiMoldPhase;
  decision: Decision;
  /** The action actually taken (equals decision, or "hold" when dry-run/off-hours). */
  action: Decision;
  withinHours: boolean;
  dryRun: boolean;
  tempMin: number;
  tempMax: number;
}

export interface Telemetry {
  record(event: TelemetryEvent): void;
  shutdown(): Promise<void>;
}

const NOOP: Telemetry = {
  record() {},
  async shutdown() {},
};

/**
 * Initialise OpenTelemetry metrics + logs, exporting via OTLP. All endpoint and
 * auth configuration comes from the standard `OTEL_*` env vars. Returns a no-op
 * implementation when telemetry is disabled or setup fails, so the control loop
 * is never affected by telemetry problems.
 */
export function initTelemetry(config: Config): Telemetry {
  if (!config.telemetryEnabled) return NOOP;

  if (process.env.OTEL_DEBUG) {
    diag.setLogger(new DiagConsoleLogger(), DiagLogLevel.DEBUG);
  }

  try {
    const resource = new Resource({
      [ATTR_SERVICE_NAME]: config.serviceName,
    });

    const meterProvider = new MeterProvider({
      resource,
      readers: [
        new PeriodicExportingMetricReader({
          exporter: new OTLPMetricExporter(),
        }),
      ],
    });
    metrics.setGlobalMeterProvider(meterProvider);

    const loggerProvider = new LoggerProvider({ resource });
    loggerProvider.addLogRecordProcessor(new BatchLogRecordProcessor(new OTLPLogExporter()));
    logs.setGlobalLoggerProvider(loggerProvider);

    const meter = metrics.getMeter("sensibo-thermostat");
    const logger = logs.getLogger("sensibo-thermostat");

    // Latest reading, observed by the async gauges.
    let latest: TelemetryEvent | undefined;
    const attrsOf = (e: TelemetryEvent) => ({
      "device.id": e.deviceId,
      room: e.room ?? "unknown",
    });

    meter.createObservableGauge("sensibo.room.temperature", { unit: "Cel" }).addCallback((r) => {
      if (latest?.temperature != null) r.observe(latest.temperature, attrsOf(latest));
    });
    meter.createObservableGauge("sensibo.room.humidity", { unit: "%" }).addCallback((r) => {
      if (latest?.humidity != null) r.observe(latest.humidity, attrsOf(latest));
    });
    meter.createObservableGauge("sensibo.ac.on").addCallback((r) => {
      if (latest) r.observe(latest.isOn ? 1 : 0, attrsOf(latest));
    });
    meter
      .createObservableGauge("sensibo.ac.target_temperature", { unit: "Cel" })
      .addCallback((r) => {
        if (latest?.targetTemperature != null) r.observe(latest.targetTemperature, attrsOf(latest));
      });

    const actions: Counter = meter.createCounter("sensibo.actions", {
      description: "Control actions taken, by decision",
    });

    return {
      record(event) {
        latest = event;
        actions.add(1, {
          ...attrsOf(event),
          action: event.action,
          within_hours: event.withinHours,
        });
        logger.emit({
          severityText: "INFO",
          body: "thermostat cycle",
          attributes: {
            "device.id": event.deviceId,
            room: event.room ?? "unknown",
            temperature: event.temperature ?? Number.NaN,
            humidity: event.humidity ?? Number.NaN,
            ac_on: event.isOn,
            ac_target_temperature: event.targetTemperature ?? Number.NaN,
            idle_strategy: event.idleStrategy,
            anti_mold: event.antiMold ?? "none",
            decision: event.decision,
            action: event.action,
            within_hours: event.withinHours,
            dry_run: event.dryRun,
            temp_min: event.tempMin,
            temp_max: event.tempMax,
          },
        });
      },
      async shutdown() {
        await Promise.allSettled([meterProvider.shutdown(), loggerProvider.shutdown()]);
      },
    };
  } catch (err) {
    console.warn("[telemetry] disabled — setup failed:", (err as Error).message);
    return NOOP;
  }
}

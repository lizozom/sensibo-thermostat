# sensibo-thermostat

[![CI](https://github.com/lizozom/sensibo-thermostat/actions/workflows/ci.yml/badge.svg)](https://github.com/lizozom/sensibo-thermostat/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)

A tiny, self-hosted **threshold thermostat for Sensibo AC units**. It polls the pod's own
temperature sensor and turns the AC **on above a max** / **off below a min**, holding inside
the band (hysteresis). Add operating hours so it only acts while you sleep, and optional
OpenTelemetry metrics/logs for dashboards.

Built on the [`sensibo-api`](https://www.npmjs.com/package/sensibo-api) SDK. Runs locally,
on a Raspberry Pi, or on [fly.io](https://fly.io).

Effectively an **open, self-hosted alternative to Sensibo's Climate React + Scheduling** —
threshold-based on/off plus operating hours, without a subscription, and with your own logs.

> Why: Climate React was too coarse for keeping one bedroom comfortable overnight —
> not too warm, not too cold.

## How it works

Every `POLL_INTERVAL_MINUTES`:

1. If outside the operating-hours window → **leave the AC as-is** and skip.
2. Read the room temperature from the pod.
3. Read whether the AC is currently on.
4. Decide on a **deadband**:
   - `temp ≥ TEMP_MAX` and AC off → **turn on** (with your configured mode/fan/target)
   - `temp < TEMP_MIN` and AC on → **turn off**
   - otherwise → **hold** (the `TEMP_MIN…TEMP_MAX` gap is the hysteresis band)
5. Only sends a command when something needs to change (no flapping).

## Quickstart (local)

```bash
git clone https://github.com/lizozom/sensibo-thermostat
cd sensibo-thermostat
npm install
cp .env.example .env      # then edit: API key, TEMP_MIN/MAX, hours, TZ

# safe first run — logs the decision, sends nothing:
DRY_RUN=true npm run once

# run the loop for real:
npm run dev
```

Get an API key at <https://home.sensibo.com/me/api>.

## Configuration (env)

| Var | Required | Default | Purpose |
| --- | :---: | --- | --- |
| `SENSIBO_API_KEY` | ✅ | — | API key |
| `TEMP_MIN` | ✅ | — | strictly below → turn AC **off** |
| `TEMP_MAX` | ✅ | — | at/above → turn AC **on** |
| `SENSIBO_DEVICE_ID` | | — | pod id; else resolved by room / single pod |
| `SENSIBO_ROOM` | | — | match a pod by room name |
| `AC_MODE` | | `cool` | mode applied when turning on |
| `AC_TARGET_TEMP` | | `22` | target temperature when turning on |
| `AC_FAN_LEVEL` | | `auto` | fan level when turning on |
| `AC_TEMP_UNIT` | | `C` | `C` or `F` |
| `POLL_INTERVAL_MINUTES` | | `5` | poll cadence |
| `OPERATING_HOURS_START` | | — | `HH:MM`; omit both for 24/7 |
| `OPERATING_HOURS_END` | | — | `HH:MM`; wraps past midnight |
| `TZ` | | `UTC` | timezone for the hours window |
| `DRY_RUN` | | `false` | log decisions, never send commands |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | | — | OTLP endpoint; unset = telemetry off |
| `OTEL_EXPORTER_OTLP_HEADERS` | | — | e.g. `Authorization=ApiKey <key>` |
| `OTEL_SERVICE_NAME` | | `sensibo-thermostat` | service name |

`TEMP_MIN` must be below `TEMP_MAX`. Set both operating-hours bounds or neither.

## Telemetry (optional)

When `OTEL_EXPORTER_OTLP_ENDPOINT` is set, each cycle emits OpenTelemetry over OTLP:

- **Metrics** — `sensibo.room.temperature`, `sensibo.room.humidity`, `sensibo.ac.on` (0/1),
  and a `sensibo.actions` counter (attributes: `action`, `within_hours`, `device.id`, `room`).
- **Logs** — one structured record per cycle with the full decision context.

Point it at an Elastic Cloud managed OTLP endpoint (or any OpenTelemetry collector) and build
dashboards from there. Telemetry never blocks or breaks the control loop; if it's unset or
setup fails, the thermostat runs normally.

## Deploy to fly.io

Long-running worker, no exposed ports.

```bash
fly launch --no-deploy         # sets app name in fly.toml
fly secrets set SENSIBO_API_KEY=xxxx \
  OTEL_EXPORTER_OTLP_HEADERS="Authorization=ApiKey xxxx"
# set TEMP_MIN/MAX, hours, TZ, OTEL endpoint as [env] in fly.toml (or as secrets)
fly deploy
fly logs
```

`fly.toml` runs a single always-on machine with no `[http_service]`. Set `TZ` there so the
operating-hours window matches your local time.

## Docker

```bash
docker build -t sensibo-thermostat .
docker run --env-file .env sensibo-thermostat
```

## Development

```bash
npm run check      # Biome lint + format
npm run typecheck  # tsc --noEmit
npm test           # vitest — pure logic (deadband + hours)
npm run build      # tsup → dist/index.cjs (single bundled file)
npm run once       # one cycle then exit (great with DRY_RUN=true)
```

## License

MIT © Liza Katz

# Exporting OpenTelemetry Data

**AI-SDLC bundles no OpenTelemetry SDK.** `@ai-sdlc/reference` and `@ai-sdlc/orchestrator` call only `@opentelemetry/api`, which does nothing until the process starts an SDK. Unless you start one, no span or metric is exported, even when `OTEL_EXPORTER_OTLP_ENDPOINT` is set.

## Start an SDK before other modules load

Install the SDK and the exporters in your own project:

```bash
npm install @opentelemetry/api @opentelemetry/sdk-node @opentelemetry/sdk-metrics \
  @opentelemetry/exporter-trace-otlp-proto @opentelemetry/exporter-metrics-otlp-proto
```

Create `instrumentation.mjs`:

```js
import { NodeSDK } from '@opentelemetry/sdk-node';
import { PeriodicExportingMetricReader } from '@opentelemetry/sdk-metrics';
import { OTLPMetricExporter } from '@opentelemetry/exporter-metrics-otlp-proto';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-proto';

const sdk = new NodeSDK({
  serviceName: 'ai-sdlc',
  traceExporter: new OTLPTraceExporter(),
  metricReaders: [new PeriodicExportingMetricReader({ exporter: new OTLPMetricExporter() })],
});

sdk.start();

// Send what is still buffered when the process runs out of work.
process.once('beforeExit', () => {
  sdk.shutdown().catch((err) => console.error('OpenTelemetry shutdown failed', err));
});
```

Load it with `--import`, so it runs before your application's modules:

```bash
OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4318 \
  node --import ./instrumentation.mjs app.mjs
```

The order matters for metrics: a meter obtained before the SDK starts stays a no-op. `createOTelBridge` obtains its meter when you call it, so call it after `sdk.start()`.

## The `ai-sdlc` CLI

You do not start the `ai-sdlc` CLI with `node` yourself, so pass `--import` through `NODE_OPTIONS`:

```bash
export OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4318
NODE_OPTIONS="--import /absolute/path/to/instrumentation.mjs" ai-sdlc run --issue 42
```

- Use an absolute path. The file resolves the SDK packages from its own directory, so keep it in the project where you installed them.
- Child Node.js processes inherit `NODE_OPTIONS` and start the SDK too.
- `ai-sdlc start` exits through `process.exit` on `SIGINT` and `SIGTERM`, which skips `beforeExit`. Data buffered since the last export interval is lost.

The CLI records its spans and counters through `@opentelemetry/api` directly and does not use the bridge below.

## The metrics bridge

`createOTelBridge` from `@ai-sdlc/orchestrator` wraps a `MetricStore`. It always records into the store, and forwards to OpenTelemetry only when `OTEL_EXPORTER_OTLP_ENDPOINT` is set. The variable is read when the bridge is created. Setting it does not start an SDK: you still need the step above.

```js
import { createOTelBridge } from '@ai-sdlc/orchestrator';
import { createMetricStore } from '@ai-sdlc/reference';

const metrics = createOTelBridge(createMetricStore());
metrics.record({ metric: 'ai_sdlc.autonomy.level', value: 2, labels: { agent: 'code-agent' } });
```

The bridge picks the instrument for each metric in this order:

| Instrument | Applies to |
|---|---|
| Gauge (last value) | Metrics typed as gauges in [`spec/metrics.md`](../../spec/metrics.md) or `METRIC_NAMES`, and registered definitions whose unit is `level`, `percent`, `ratio`, `per-kloc`, `per-month` or `levels-per-month` |
| Counter | Other names containing `total` or `count` |
| Histogram | Other names containing `duration`, `ms` or `score` |
| Counter | Everything else |

`startPipelineSpan` and `startStageSpan` return handles that do not yet export spans.

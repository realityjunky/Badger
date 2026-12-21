import { createHash } from "node:crypto";
import { AsyncLocalStorage } from "node:async_hooks";

const operations = [
  "http",
  "runtime",
  "recovery",
  "admission",
  "authoring",
  "worker",
  "drafting",
  "outbox",
  "gate",
  "delivery",
  "evidence",
  "build",
  "evaluation",
  "publication",
  "host",
  "mcp",
  "report",
] as const;
const outcomes = [
  "attempt",
  "accepted",
  "returned",
  "failed",
  "denied",
  "invalid",
  "conflict",
  "expired",
  "stale",
  "retry",
  "cancelled",
  "pending",
  "replayed",
  "blocked",
] as const;
const fields = [
  "request",
  "operation",
  "job",
  "run",
  "execution",
  "workflow",
  "package",
  "evidence",
  "gate",
  "decision",
  "recovery",
  "delivery",
] as const;
const measures = [
  "durationMs",
  "ageMs",
  "depth",
  "attempt",
  "stale",
  "lag",
  "revision",
] as const;
type Field = (typeof fields)[number];
type Measurements = Partial<Record<(typeof measures)[number], number>>;
export type Signal = Measurements &
  Partial<Record<Field, string | undefined>> & {
    area: (typeof operations)[number];
    outcome: (typeof outcomes)[number];
  };
export type Observation = Readonly<
  Measurements &
    Pick<Signal, "area" | "outcome"> & {
      at: number;
      schema: 1;
      ids: Readonly<Partial<Record<Field, string>>>;
    }
>;
export interface TelemetryAdapter {
  send(event: Observation): void | Promise<void>;
}
export function correlation(value: string) {
  return createHash("sha256").update(value).digest("hex").slice(0, 32);
}
const context = new AsyncLocalStorage<string>();
export function withRequest<Result>(request: string, work: () => Result) {
  return context.run(request, work);
}
export function telemetry(adapter?: TelemetryAdapter) {
  const queue: Observation[] = [];
  let busy = false,
    dropped = 0,
    failures = 0,
    sent = 0;
  async function drain() {
    const item = queue.shift();
    if (!item || !adapter) {
      busy = false;
      return;
    }
    try {
      await adapter.send(item);
      sent++;
    } catch {
      failures++;
    }
    setImmediate(drain).unref();
  }
  function record(input: Signal) {
    if (!adapter) return;
    try {
      if (
        queue.length >= 128 ||
        !operations.includes(input.area) ||
        !outcomes.includes(input.outcome)
      ) {
        dropped++;
        return;
      }
      const ids: Partial<Record<Field, string>> = {};
      for (const key of fields) {
        const value =
          input[key] ?? (key === "request" ? context.getStore() : undefined);
        if (
          typeof value === "string" &&
          value.length > 0 &&
          value.length <= 512
        )
          ids[key] = correlation(value);
      }
      const measurements: Measurements = {};
      for (const key of measures) {
        const value = input[key];
        if (typeof value === "number" && Number.isFinite(value) && value >= 0)
          measurements[key] = Math.min(value, 31_536_000_000);
      }
      queue.push(
        Object.freeze({
          schema: 1,
          at: Date.now(),
          area: input.area,
          outcome: input.outcome,
          ids: Object.freeze(ids),
          ...measurements,
        }),
      );
      if (!busy) {
        busy = true;
        setImmediate(drain).unref();
      }
    } catch {
      dropped++;
    }
  }
  return {
    record,
    stats: () => ({
      enabled: !!adapter,
      queued: queue.length,
      busy,
      dropped,
      failures,
      sent,
    }),
  };
}
export const consoleAdapter: TelemetryAdapter = {
  send(event) {
    if (!process.stderr.writableNeedDrain)
      process.stderr.write(JSON.stringify(event) + "\n");
    else throw new Error("Console busy");
  },
};
type Labels = Record<string, string>;
interface Meter {
  createCounter(name: string): { add(value: number, labels: Labels): void };
  createHistogram(name: string): {
    record(value: number, labels: Labels): void;
  };
}
export function openTelemetry(meter: Meter): TelemetryAdapter {
  const events = meter.createCounter("badger.events");
  const instruments = measures.map((key) => ({
    key,
    instrument: meter.createHistogram("badger." + key),
  }));
  return {
    send(event) {
      const labels = { area: event.area, outcome: event.outcome };
      events.add(1, labels);
      for (const { key, instrument } of instruments) {
        const value = event[key];
        if (value !== undefined) instrument.record(value, labels);
      }
    },
  };
}
let current = telemetry(
  process.env.BADGER_TELEMETRY === "console" ? consoleAdapter : undefined,
);
export function configureTelemetry(adapter?: TelemetryAdapter) {
  current = telemetry(adapter);
}
export function telemetryStats() {
  return current.stats();
}
export function observe(signal: Signal) {
  current.record(signal);
}
export async function measured<Result>(
  signal: Omit<Signal, "outcome">,
  work: () => Promise<Result>,
  classify?: (value: Result) => Signal["outcome"],
): Promise<Result> {
  const start = performance.now();
  observe({ ...signal, outcome: "attempt" });
  try {
    const value = await work();
    let outcome: Signal["outcome"] = "returned";
    try {
      outcome = classify?.(value) ?? outcome;
    } catch {}
    observe({ ...signal, outcome, durationMs: performance.now() - start });
    return value;
  } catch (error) {
    observe({
      ...signal,
      outcome: "failed",
      durationMs: performance.now() - start,
    });
    throw error;
  }
}
export function instrument<Args extends unknown[], Result>(
  area: Signal["area"],
  operation: string,
  command: (...args: Args) => Result,
) {
  return (...args: Args) => {
    const start = performance.now();
    const finish = (outcome: Signal["outcome"]) =>
      observe({
        area,
        operation,
        outcome,
        durationMs: performance.now() - start,
      });
    try {
      const value = command(...args);
      if (value instanceof Promise)
        void value.then(
          () => finish("returned"),
          () => finish("failed"),
        );
      else finish("returned");
      return value;
    } catch (error) {
      finish("failed");
      throw error;
    }
  };
}

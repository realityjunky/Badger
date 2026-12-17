import { Alert, Spin } from "antd";
import { useEffect, useEffectEvent, useState } from "react";
import { read, type WorkflowJob } from "../api/workflows.js";
import { useI18n } from "../i18n/I18nContext.js";

type ReadState = "loading" | "ready" | "retrying" | "unavailable";

export function JobReadStatus({ state }: { state: ReadState }) {
  const { t: translate } = useI18n();
  if (state === "loading") return <Spin />;
  if (state === "ready") return null;
  return state === "retrying" ? (
    <Alert type="warning" showIcon title={translate("workflow.jobRetry")} />
  ) : (
    <Alert type="error" showIcon title={translate("workflow.unavailable")} />
  );
}

interface Snapshot<T> {
  basePath: string;
  path: string;
  view: T | null;
  pending: boolean;
  state: ReadState;
}

export function useWorkflowJobView<T extends { jobs: WorkflowJob[] }>(
  basePath: string,
  path: string | null,
  {
    active = true,
    refreshKey,
    pollMs = 1_000,
    idleMs,
    onSettled,
  }: {
    active?: boolean;
    refreshKey: string | number;
    pollMs?: number;
    idleMs?: number;
    onSettled?(): void;
  },
) {
  const [snapshot, setSnapshot] = useState<Snapshot<T>>();
  const current =
    snapshot?.basePath === basePath && snapshot.path === path
      ? snapshot
      : undefined;

  const settled = useEffectEvent(() => {
    if (current?.pending) onSettled?.();
  });

  useEffect(() => {
    if (!active || !path) return;
    const controller = new AbortController();
    const record = { basePath, path };
    let timer: number | undefined;
    let retryDelay = pollMs;

    const checkWhenVisible = () => {
      if (document.hidden) timer = window.setTimeout(checkWhenVisible, idleMs);
      else void load();
    };

    const load = async () => {
      const result = await read<T>(basePath, path, controller.signal);
      if (controller.signal.aborted) return;
      if (result.kind === "failed") {
        setSnapshot((previous) =>
          previous?.basePath === basePath && previous.path === path
            ? { ...previous, state: "retrying" }
            : { ...record, view: null, pending: false, state: "retrying" },
        );
        timer = window.setTimeout(load, retryDelay);
        retryDelay = Math.min(retryDelay * 2, 10_000);
        return;
      }
      if (result.kind !== "ok") {
        setSnapshot({
          ...record,
          view: null,
          pending: false,
          state: "unavailable",
        });
        return;
      }
      const view = result.value;
      const pending = view.jobs.some(
        (job) => job.status === "queued" || job.status === "running",
      );
      setSnapshot({ ...record, view, pending, state: "ready" });
      retryDelay = pollMs;
      if (pending) {
        timer = window.setTimeout(load, pollMs);
      } else {
        settled();
        if (idleMs) timer = window.setTimeout(checkWhenVisible, idleMs);
      }
    };
    void load();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [active, basePath, path, refreshKey, pollMs, idleMs]);

  return {
    view: current?.view ?? null,
    pending: current?.pending ?? false,
    state: current?.state ?? "loading",
  } as const;
}

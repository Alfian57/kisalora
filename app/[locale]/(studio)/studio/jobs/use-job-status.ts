"use client";

import { useCallback, useEffect, useState } from "react";
import { z } from "zod";

export function useJobStatus<Job extends { updatedAt: string }>({ initial, schema, endpoint, active, stopped, copy }: {
  initial: Job;
  schema: z.ZodType<{ data: Job }>;
  endpoint: string;
  active: (job: Job) => boolean;
  stopped?: boolean;
  copy: { refreshFailed: string; refreshStopped: string };
}) {
  const [job, setCurrentJob] = useState(initial);
  const [error, setError] = useState("");
  const setJob = useCallback((next: Job) => {
    setCurrentJob((current) => next.updatedAt >= current.updatedAt ? next : current);
    setError("");
  }, []);
  const pollable = !stopped && active(job);

  useEffect(() => {
    if (!pollable) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    let delay = 2500;

    async function poll() {
      try {
        const response = await fetch(endpoint, {
          cache: "no-store",
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(12_000)]),
        });
        if (controller.signal.aborted) return;
        if ([401, 403, 404].includes(response.status)) {
          setError(copy.refreshStopped);
          return;
        }
        if (!response.ok) throw new Error();
        const { data } = schema.parse(await response.json());
        if (controller.signal.aborted) return;
        setJob(data);
        if (!active(data)) return;
        delay = 2500;
      } catch {
        if (controller.signal.aborted) return;
        setError(copy.refreshFailed);
        delay = Math.min(10_000, delay * 2);
      }
      timer = setTimeout(poll, delay);
    }

    timer = setTimeout(poll, delay);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [active, copy.refreshFailed, copy.refreshStopped, endpoint, pollable, schema, setJob]);

  return { job, setJob, error };
}

export type CacheOutcome = "hit" | "miss" | "stale" | "bypass" | "error";

type MetricsStore = {
  outcomes: Map<string, number>;
  invalidations: Map<string, number>;
};

const globalStore = globalThis as typeof globalThis & {
  __kisaloraCacheMetrics?: MetricsStore;
};

function store(): MetricsStore {
  if (!globalStore.__kisaloraCacheMetrics) {
    globalStore.__kisaloraCacheMetrics = {
      outcomes: new Map(),
      invalidations: new Map(),
    };
  }
  return globalStore.__kisaloraCacheMetrics;
}

const MAX_METRIC_BUCKETS = 200;

export function recordCacheOutcome(namespace: string, outcome: CacheOutcome): void {
  const map = store().outcomes;
  const key = `${namespace}\0${outcome}`;
  if (!map.has(key) && map.size >= MAX_METRIC_BUCKETS) return;
  map.set(key, (map.get(key) ?? 0) + 1);
}

export function recordCacheInvalidation(tag: string): void {
  const map = store().invalidations;
  // Normalize dynamic entity tags to low-cardinality prefix for Prometheus safety
  const normalized = tag.includes(":") ? `${tag.split(":").slice(0, 2).join(":")}:*` : tag;
  if (!map.has(normalized) && map.size >= MAX_METRIC_BUCKETS) return;
  map.set(normalized, (map.get(normalized) ?? 0) + 1);
}

export function snapshotCacheMetrics(): {
  outcomes: Array<{ namespace: string; outcome: CacheOutcome; count: number }>;
  invalidations: Array<{ tag: string; count: number }>;
} {
  const s = store();
  const outcomes = [...s.outcomes.entries()]
    .map(([key, count]) => {
      const [namespace, outcome] = key.split("\0");
      return {
        namespace: namespace ?? "unknown",
        outcome: (outcome ?? "miss") as CacheOutcome,
        count,
      };
    })
    .sort((a, b) => a.namespace.localeCompare(b.namespace) || a.outcome.localeCompare(b.outcome));

  const invalidations = [...s.invalidations.entries()]
    .map(([tag, count]) => ({ tag, count }))
    .sort((a, b) => a.tag.localeCompare(b.tag));

  return { outcomes, invalidations };
}

export function resetCacheMetricsForTests(): void {
  const s = store();
  s.outcomes.clear();
  s.invalidations.clear();
}

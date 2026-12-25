import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { notifyError } from "@/lib/ui/toast";
import { compositionSchema, type Composition } from "@/modules/timeline/composition";
import { timelineInfo, timelineInput, type Snapshot } from "@/modules/timeline/contracts";
import type { EditorProps } from "./editor-types";
import { RequestError, requestData } from "./requests";

type Status = "saved" | "dirty" | "saving" | "conflict" | "recovery" | "offline" | "saveError";
type History = { before: Composition[]; now: Composition; after: Composition[] };
const same = (a: Composition, b: Composition) => JSON.stringify(a) === JSON.stringify(b);

export function useTimeline({ actorId, storyId, initial, canEdit }: EditorProps) {
  const t = useTranslations("editor");
  const url = `/api/v1/stories/${storyId}/timeline`;
  const key = `timeline:${actorId}:${storyId}`;
  const [history, setHistory] = useState<History>({ before: [], now: initial.composition, after: [] });
  const [status, setStatus] = useState<Status>("saved");
  const [revision, setRevision] = useState(initial.revision);
  const [checkpoints, setCheckpoints] = useState(initial.checkpoints);
  const group = useRef({ name: "", time: 0 });
  const saved = useRef<Snapshot>(initial);
  const draft = useRef(initial.composition);
  const pending = useRef<Promise<Snapshot | null> | null>(null);
  const recovery = useRef<Snapshot | null>(null);

  function updateHistory(next: Composition, name?: string) {
    const time = Date.now();
    const merge = name && name === group.current.name && time - group.current.time < 800;
    group.current = { name: name ?? "", time };
    setHistory(({ before, now }) => ({ before: merge ? before : [...before.slice(-59), now], now: next, after: [] }));
    draft.current = next;
  }

  function change(next: Composition, name?: string) {
    if (!canEdit || status === "recovery" || status === "conflict") return false;
    if (!compositionSchema.safeParse(next).success) {
      notifyError(t("invalid"));
      return false;
    }
    updateHistory(next, name);
    setStatus("dirty");
    return true;
  }

  function travel(back: boolean) {
    if (!canEdit || status === "conflict" || status === "recovery") return;
    const { before, now, after } = history;
    const target = back ? before.at(-1) : after[0];
    if (!target) return;
    group.current.name = "";
    draft.current = target;
    setHistory(back
      ? { before: before.slice(0, -1), now: target, after: [now, ...after] }
      : { before: [...before, now], now: target, after: after.slice(1) });
    setStatus("dirty");
  }

  const stash = useCallback(() => {
    try {
      if (saved.current.composition === draft.current) sessionStorage.removeItem(key);
      else sessionStorage.setItem(key, JSON.stringify({ revision: saved.current.revision, composition: draft.current }));
    } catch {
      // Storage may be unavailable. The in-memory draft and unload guard still work.
    }
  }, [key]);

  useEffect(() => {
    if (!canEdit) return;
    try {
      const item = sessionStorage.getItem(key);
      if (!item) return;
      const result = timelineInput.safeParse(JSON.parse(item));
      if (result.success && !same(result.data.composition, saved.current.composition)) {
        recovery.current = result.data;
        queueMicrotask(() => setStatus("recovery"));
      } else sessionStorage.removeItem(key);
    } catch {
      // Invalid or disabled storage cannot be used as a recovery source.
    }
  }, [key, canEdit]);

  const accept = useCallback((snapshot: Snapshot, submitted: Composition) => {
    saved.current = snapshot;
    setRevision(snapshot.revision);
    if (draft.current === submitted) {
      draft.current = snapshot.composition;
      setStatus("saved");
    } else setStatus("dirty");
    stash();
  }, [stash]);

  const flush = useCallback(async function save(): Promise<Snapshot | null> {
    if (!canEdit || status === "recovery" || status === "conflict") return null;
    if (pending.current) {
      const completed = await pending.current;
      return completed && draft.current !== completed.composition ? save() : completed;
    }
    if (draft.current === saved.current.composition && saved.current.revision) {
      setStatus("saved");
      return saved.current;
    }
    const submitted = draft.current;
    setStatus("saving");
    const body = { revision: saved.current.revision, composition: submitted };
    const job = requestData(url, timelineInput, "PUT", body).then((result) => {
      accept(result, submitted);
      return result;
    }).catch((error: unknown) => {
      stash();
      setStatus(error instanceof RequestError && error.status === 409 ? "conflict" : navigator.onLine ? "saveError" : "offline");
      return null;
    }).finally(() => { pending.current = null; });
    pending.current = job;
    return job;
  }, [accept, url, canEdit, status, stash]);

  useEffect(() => {
    if (!canEdit || status === "saved" || status === "recovery") return;
    stash();
    const guard = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = true; };
    const reconnect = () => { if (status === "offline" || status === "saveError") void flush(); };
    const timer = status === "dirty" ? window.setTimeout(flush, 650) : undefined;
    window.addEventListener("beforeunload", guard);
    window.addEventListener("online", reconnect);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("beforeunload", guard);
      window.removeEventListener("online", reconnect);
    };
  }, [canEdit, history.now, status, flush, stash]);

  function restore(snapshot: Snapshot) {
    updateHistory(snapshot.composition);
    accept(snapshot, snapshot.composition);
  }

  async function resolve(useMine: boolean) {
    if (status === "recovery" && recovery.current) {
      if (useMine) {
        updateHistory(recovery.current.composition);
        setStatus(recovery.current.revision === saved.current.revision ? "dirty" : "conflict");
      } else {
        stash();
        setStatus("saved");
      }
      recovery.current = null;
      return;
    }
    try {
      const server = await requestData(url, timelineInfo);
      setCheckpoints(server.checkpoints);
      if (useMine && !same(server.composition, draft.current)) {
        saved.current = server;
        setRevision(server.revision);
        setStatus("dirty");
      } else restore(server);
    } catch {
      notifyError(t("error"));
    }
  }

  return {
    data: history.now, change, status, flush, resolve, revision, restore, checkpoints, setCheckpoints, url,
    undo: history.before.length ? () => travel(true) : undefined,
    redo: history.after.length ? () => travel(false) : undefined,
  };
}
export type TimelineState = ReturnType<typeof useTimeline>;

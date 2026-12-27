"use client";

import { useState } from "react";

/** An estimate is valid only for the unchanged input that requested it. */
export function useInputQuote<T>(inputKey: string) {
  const [state, setState] = useState<{ key: string; revision: number; quote: T | null }>({
    key: inputKey, revision: 0, quote: null,
  });
  const current = state.key === inputKey
    ? state
    : { key: inputKey, revision: state.revision + 1, quote: null };
  if (current !== state) setState(current);

  function setQuote(quote: T | null) {
    setState((latest) => latest.revision === current.revision && latest.key === current.key
      ? { ...latest, quote }
      : latest);
  }

  return [current.quote, setQuote] as const;
}

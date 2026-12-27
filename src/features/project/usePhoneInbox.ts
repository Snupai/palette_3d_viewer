import { useEffect, useRef, useState } from "react";

/** One visible desktop inbox. A delete invalidates any older list response. */
export function usePhoneInbox<T extends { id: string }>(
  fetchImpl: typeof fetch,
  load: (request: typeof fetch) => Promise<T[] | null>,
  removeEntry: (request: typeof fetch, id: string) => Promise<boolean>,
) {
  const [items, setItems] = useState<T[]>([]);
  const [removeFailed, setRemoveFailed] = useState(false);
  const generation = useRef(0);
  useEffect(() => {
    const media = window.matchMedia?.("(min-width: 768px)");
    if (!media) return;
    let active = true;
    let refreshing = false;
    const refresh = async () => {
      if (!media.matches || document.hidden || refreshing) return;
      const started = generation.current;
      refreshing = true;
      try {
        const next = await load(fetchImpl);
        if (active && next && started === generation.current) setItems(next);
      } finally {
        refreshing = false;
      }
    };
    const update = () => void refresh();
    update();
    const timer = window.setInterval(update, 15_000);
    document.addEventListener("visibilitychange", update);
    media.addEventListener("change", update);
    return () => {
      active = false;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", update);
      media.removeEventListener("change", update);
    };
  }, [fetchImpl, load]);
  const remove = async (id: string) => {
    setRemoveFailed(false);
    if (!(await removeEntry(fetchImpl, id))) {
      setRemoveFailed(true);
      return;
    }
    generation.current++;
    setItems((current) => current.filter((item) => item.id !== id));
  };
  return { items, remove, removeFailed };
}

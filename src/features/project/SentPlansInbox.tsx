"use client";

import { useCallback, useEffect, useState } from "react";

import { useLocale } from "~/i18n";
import {
  loadSentPlans,
  removeSentPlan,
  type SentPlan,
} from "~/features/project/sentPlansModel";

/** Plans sent from the phone show up within this time. */
const POLL_MS = 15_000;

/**
 * "Vom Handy" on the start screen, in "Neuer Plan" and in the plan library
 * (ADR 0014): finished plans the signed-in
 * user sent from the phone. "Download .rob" and "Open" use the library's own
 * actions through `keyFor`, which returns `null` while the plan is not (yet)
 * in the loaded library. Renders nothing while the list is empty, and is
 * hidden on phone widths (below `md`), where plans are sent, not received.
 */
export function SentPlansInbox({
  keyFor,
  onDownloadRob,
  onOpen,
  framed = false,
}: {
  keyFor: (projectId: string) => string | null;
  onDownloadRob: (key: string) => void;
  onOpen: (key: string) => void;
  /** Wraps the box in the page frame (screens without their own padding). */
  framed?: boolean;
}) {
  const { t, tag } = useLocale();
  const [plans, setPlans] = useState<SentPlan[]>([]);

  const refresh = useCallback(async () => {
    const result = await loadSentPlans(fetch);
    if (result.ok) setPlans(result.plans);
  }, []);

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => void refresh(), POLL_MS);
    const onVisible = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [refresh]);

  const remove = (id: string) => {
    setPlans((current) => current.filter((plan) => plan.id !== id));
    void removeSentPlan(fetch, id);
  };

  if (plans.length === 0) return null;

  const box = (
    <section
      aria-label={t("planningCase.sentPlansTitle")}
      className="border-line bg-surface mb-4 hidden gap-2 border p-4 md:grid"
    >
      <h2 className="text-ink text-sm font-semibold">
        {t("planningCase.sentPlansTitle")} ({plans.length})
      </h2>
      <ul className="grid gap-2">
        {plans.map((plan) => {
          const key = keyFor(plan.projectId);
          return (
            <li
              key={plan.id}
              className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm"
            >
              <span className="text-ink font-semibold">
                {plan.title ?? t("planningCase.sentPlansUntitled")}
              </span>
              <span className="text-muted text-xs">
                {new Date(plan.createdAt).toLocaleString(tag, {
                  dateStyle: "short",
                  timeStyle: "short",
                })}
              </span>
              <span className="ml-auto flex gap-2">
                <button
                  type="button"
                  disabled={!key}
                  className="ui-btn-primary cursor-pointer px-3 py-1 text-sm disabled:cursor-wait disabled:opacity-50"
                  onClick={() => key && onDownloadRob(key)}
                >
                  {t("planningCase.downloadRob")}
                </button>
                <button
                  type="button"
                  disabled={!key}
                  className="ui-btn cursor-pointer px-3 py-1 text-sm disabled:cursor-wait disabled:opacity-50"
                  onClick={() => key && onOpen(key)}
                >
                  {t("planningCase.sentPlansOpen")}
                </button>
                <button
                  type="button"
                  className="ui-btn cursor-pointer px-3 py-1 text-sm"
                  onClick={() => remove(plan.id)}
                >
                  {t("planningCase.sentPlansRemove")}
                </button>
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
  return framed ? (
    <div className="fable-page hidden pb-0 md:block">{box}</div>
  ) : (
    box
  );
}

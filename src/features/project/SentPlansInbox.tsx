"use client";

import { useState } from "react";
import { usePhoneInbox } from "./usePhoneInbox";

import { useLocale } from "~/i18n";
import {
  loadSentPlans,
  removeSentPlan,
  type SentPlan,
} from "~/features/project/sentPlansModel";

async function load(fetchImpl: typeof fetch): Promise<SentPlan[] | null> {
  const result = await loadSentPlans(fetchImpl);
  return result.ok ? result.plans : null;
}

export function SentPlansInbox({
  fetchImpl,
  onDownloadRob,
  onOpen,
  framed = false,
}: {
  fetchImpl: typeof fetch;
  onDownloadRob: (projectId: string) => Promise<string | null>;
  onOpen: (projectId: string) => void;
  /** Wraps the box in the page frame (screens without their own padding). */
  framed?: boolean;
}) {
  const { t, tag } = useLocale();
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const {
    items: plans,
    remove,
    removeFailed,
  } = usePhoneInbox(fetchImpl, load, removeSentPlan);

  if (plans.length === 0 && !downloadError) return null;

  const box = (
    <section
      aria-label={t("planningCase.sentPlansTitle")}
      className="border-line bg-surface mb-4 hidden gap-2 border p-4 md:grid"
    >
      <h2 className="text-ink text-sm font-semibold">
        {t("planningCase.sentPlansTitle")} ({plans.length})
      </h2>
      {downloadError && (
        <p role="alert" className="text-danger text-sm">
          {downloadError}{" "}
          <button
            type="button"
            className="cursor-pointer underline"
            onClick={() => setDownloadError(null)}
          >
            {t("project.action.close")}
          </button>
        </p>
      )}
      {removeFailed && (
        <p role="alert" className="text-danger text-sm">
          {t("planningCase.inboxRemoveFailed")}
        </p>
      )}
      <ul className="grid gap-2">
        {plans.map((plan) => {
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
                  className="ui-btn-primary cursor-pointer px-3 py-1 text-sm"
                  onClick={() =>
                    void onDownloadRob(plan.projectId).then(setDownloadError)
                  }
                >
                  {t("planningCase.downloadRob")}
                </button>
                <button
                  type="button"
                  className="ui-btn cursor-pointer px-3 py-1 text-sm"
                  onClick={() => onOpen(plan.projectId)}
                >
                  {t("planningCase.sentPlansOpen")}
                </button>
                <button
                  type="button"
                  className="ui-btn cursor-pointer px-3 py-1 text-sm"
                  onClick={() => void remove(plan.id)}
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

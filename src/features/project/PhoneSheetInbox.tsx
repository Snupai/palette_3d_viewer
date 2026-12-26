"use client";

import { useCallback, useEffect, useState } from "react";

import type { PalletSheet } from "~/domain/sheetExtraction";
import { useLocale } from "~/i18n";
import {
  loadSheetDrafts,
  removeSheetDraft,
  sheetDraftTitle,
  type SheetDraft,
} from "~/features/project/sheetDraftsModel";

/** New sheets sent from the phone show up within this time. */
const POLL_MS = 15_000;

/**
 * "Vom Handy" (ADR 0014): sheets the signed-in user sent from another device.
 * "Übernehmen" fills the form and removes the draft. Renders nothing while
 * there are none, and is hidden on phone widths (below `md`), where the
 * photo import's "Take photo" button shows instead.
 */
export function PhoneSheetInbox({
  disabled = false,
  onApply,
}: {
  disabled?: boolean;
  onApply: (sheet: PalletSheet) => void;
}) {
  const { t, tag } = useLocale();
  const [drafts, setDrafts] = useState<SheetDraft[]>([]);

  const refresh = useCallback(async () => {
    const result = await loadSheetDrafts(fetch);
    if (result.ok) setDrafts(result.drafts);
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
    setDrafts((current) => current.filter((draft) => draft.id !== id));
    void removeSheetDraft(fetch, id);
  };

  if (drafts.length === 0) return null;

  return (
    <section
      aria-label={t("projectForm.phoneInboxTitle")}
      // Phones only send; the list is for the computer (md and up).
      className="border-line bg-surface hidden gap-2 border p-4 md:grid"
    >
      <h2 className="text-ink text-sm font-semibold">
        {t("projectForm.phoneInboxTitle")} ({drafts.length})
      </h2>
      <ul className="grid gap-2">
        {drafts.map((draft) => (
          <li
            key={draft.id}
            className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm"
          >
            <span className="text-ink font-semibold">
              {sheetDraftTitle(draft.sheet) ??
                t("projectForm.phoneInboxUntitled")}
            </span>
            <span className="text-muted text-xs">
              {new Date(draft.createdAt).toLocaleString(tag, {
                dateStyle: "short",
                timeStyle: "short",
              })}
              {draft.issues.length > 0
                ? ` · ${t("projectForm.phoneInboxIssues", { count: draft.issues.length })}`
                : ""}
            </span>
            <span className="ml-auto flex gap-2">
              <button
                type="button"
                disabled={disabled}
                className="ui-btn cursor-pointer px-3 py-1 text-sm disabled:cursor-wait disabled:opacity-50"
                onClick={() => {
                  onApply(draft.sheet);
                  remove(draft.id);
                }}
              >
                {t("projectForm.phoneInboxApply")}
              </button>
              <button
                type="button"
                className="ui-btn cursor-pointer px-3 py-1 text-sm"
                onClick={() => remove(draft.id)}
              >
                {t("projectForm.phoneInboxRemove")}
              </button>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

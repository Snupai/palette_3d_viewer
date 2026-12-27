"use client";

import { usePhoneInbox } from "./usePhoneInbox";

import type { PalletSheet } from "~/domain/sheetExtraction";
import { useLocale } from "~/i18n";
import {
  loadSheetDrafts,
  removeSheetDraft,
  sheetDraftTitle,
  type SheetDraft,
} from "~/features/project/sheetDraftsModel";

async function load(fetchImpl: typeof fetch): Promise<SheetDraft[] | null> {
  const result = await loadSheetDrafts(fetchImpl);
  return result.ok ? result.drafts : null;
}

export function PhoneSheetInbox({
  fetchImpl,
  disabled = false,
  onApply,
}: {
  fetchImpl: typeof fetch;
  disabled?: boolean;
  onApply: (sheet: PalletSheet) => void;
}) {
  const { t, tag } = useLocale();
  const {
    items: drafts,
    remove,
    removeFailed,
  } = usePhoneInbox(fetchImpl, load, removeSheetDraft);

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
      {removeFailed && (
        <p role="alert" className="text-danger text-sm">
          {t("planningCase.inboxRemoveFailed")}
        </p>
      )}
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
                  void remove(draft.id);
                }}
              >
                {t("projectForm.phoneInboxApply")}
              </button>
              <button
                type="button"
                className="ui-btn cursor-pointer px-3 py-1 text-sm"
                onClick={() => void remove(draft.id)}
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

"use client";

import { useEffect, useState } from "react";

import { useLocale } from "~/i18n";

import { FEEDBACK_KIND_KEYS } from "./FeedbackScreen";
import {
  deleteFeedbackEntry,
  loadFeedbackInbox,
  type FeedbackEntry,
} from "./feedbackModel";

/** Admin inbox of anonymous feedback, shown on `/admin` (ADR 0013). */
export function AdminFeedbackSection({
  fetchImpl,
  locale,
}: {
  fetchImpl: typeof fetch;
  locale: string;
}) {
  const { t } = useLocale();
  const [entries, setEntries] = useState<FeedbackEntry[] | null | undefined>(
    undefined,
  );
  const [busyId, setBusyId] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    void loadFeedbackInbox(fetchImpl).then((next) => {
      if (active) setEntries(next);
    });
    return () => {
      active = false;
    };
  }, [fetchImpl]);

  return (
    <section className="admin-section" aria-labelledby="admin-feedback-heading">
      <h2 id="admin-feedback-heading" className="admin-heading">
        {t("feedback.inbox.heading")}
        {entries?.length ? (
          <span className="text-muted"> ({entries.length})</span>
        ) : null}
      </h2>
      {entries === undefined ? (
        <p role="status" className="text-muted">
          {t("admin.loading")}
        </p>
      ) : entries === null ? (
        <p role="alert" className="fable-notice">
          {t("feedback.inbox.error")}
        </p>
      ) : entries.length === 0 ? (
        <p className="text-muted">{t("feedback.inbox.empty")}</p>
      ) : (
        <ul className="feedback-inbox">
          {entries.map((entry) => (
            <li key={entry.id}>
              <p className="changelog-meta">
                <span className="changelog-current">
                  {t(FEEDBACK_KIND_KEYS[entry.kind])}
                </span>
                <time dateTime={entry.createdAt}>
                  {new Date(entry.createdAt).toLocaleString(locale)}
                </time>
                <span>
                  v{entry.appVersion} · {entry.locale}
                </span>
              </p>
              <p className="feedback-text">{entry.message}</p>
              {entry.contact ? (
                <p className="text-muted">
                  {t("feedback.inbox.contact", { contact: entry.contact })}
                </p>
              ) : null}
              <div>
                <button
                  className="ui-btn ui-btn-sm"
                  type="button"
                  disabled={busyId !== null}
                  onClick={async () => {
                    setBusyId(entry.id);
                    setFailed(false);
                    try {
                      if (await deleteFeedbackEntry(fetchImpl, entry.id)) {
                        setEntries((current) =>
                          current?.filter((item) => item.id !== entry.id),
                        );
                      } else {
                        setFailed(true);
                      }
                    } finally {
                      setBusyId(null);
                    }
                  }}
                >
                  {t("feedback.inbox.done")}
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {failed ? (
        <p role="alert" className="session-error">
          {t("feedback.inbox.deleteFailed")}
        </p>
      ) : null}
    </section>
  );
}

"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";

import { Field } from "~/components/ui/Field";
import { CURRENT_VERSION } from "~/features/changelog/changelog";
import { useLocale, type MessageKey } from "~/i18n";
import { LanguageSwitcher } from "~/i18n/LanguageSwitcher";

import {
  EMPTY_FEEDBACK_FORM,
  FEEDBACK_KINDS,
  MAX_FEEDBACK_CONTACT_LENGTH,
  MAX_FEEDBACK_MESSAGE_LENGTH,
  submitFeedbackForm,
  type FeedbackForm,
  type FeedbackKind,
} from "./feedbackModel";

export const FEEDBACK_KIND_KEYS = {
  idea: "feedback.kind.idea",
  problem: "feedback.kind.problem",
  other: "feedback.kind.other",
} as const satisfies Record<FeedbackKind, MessageKey>;

/** `/feedback` — anonymous feedback and feature requests (ADR 0013). */
export function FeedbackScreen({
  fetchImpl = fetch,
}: {
  fetchImpl?: typeof fetch;
}) {
  const { t, locale } = useLocale();
  const [form, setForm] = useState<FeedbackForm>(EMPTY_FEEDBACK_FORM);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const result = await submitFeedbackForm(fetchImpl, form, {
        appVersion: CURRENT_VERSION,
        locale,
      });
      if (result.ok) {
        setSent(true);
        setForm(EMPTY_FEEDBACK_FORM);
      } else {
        setError(t(result.message, result.params));
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="feedback-screen">
      <header className="fable-header">
        <Link className="fable-logo" href="/" aria-label={t("shell.home")}>
          <svg viewBox="0 0 32 32" aria-hidden="true">
            <path d="M16 2 29 9 16 17 3 9Z" fill="var(--carton-top)" />
            <path d="M3 9 16 17 16 31 3 23Z" fill="var(--carton-left)" />
            <path d="M29 9 16 17 16 31 29 23Z" fill="var(--carton-right)" />
            <path d="M9 6 22 14" stroke="var(--carton-tape)" strokeWidth="3" />
          </svg>
          {t("shell.appName")}
        </Link>
        <span className="header-context">{t("feedback.title")}</span>
        <div className="header-actions">
          <Link className="text-action" href="/">
            {t("feedback.backToPlanner")}
          </Link>
          <LanguageSwitcher />
        </div>
      </header>
      <div className="fable-page admin-content">
        <header className="page-intro">
          <h1>{t("feedback.title")}</h1>
          <p>{t("feedback.intro")}</p>
        </header>
        {sent ? (
          <div className="admin-state">
            <p className="fable-notice" role="status">
              {t("feedback.thanks")}
            </p>
            <div className="button-row">
              <button
                className="ui-btn"
                type="button"
                onClick={() => setSent(false)}
              >
                {t("feedback.another")}
              </button>
              <Link className="ui-btn" href="/">
                {t("feedback.backToPlanner")}
              </Link>
            </div>
          </div>
        ) : (
          <form
            className="admin-form feedback-form"
            onSubmit={submit}
            noValidate
          >
            <fieldset className="feedback-kinds">
              <legend>{t("feedback.kindLabel")}</legend>
              {FEEDBACK_KINDS.map((kind) => (
                <label key={kind}>
                  <input
                    type="radio"
                    name="kind"
                    value={kind}
                    checked={form.kind === kind}
                    onChange={() => setForm({ ...form, kind })}
                  />
                  {t(FEEDBACK_KIND_KEYS[kind])}
                </label>
              ))}
            </fieldset>
            <Field
              label={t("feedback.message")}
              hint={`${form.message.trim().length}/${MAX_FEEDBACK_MESSAGE_LENGTH}`}
            >
              <textarea
                className="ui-input feedback-message"
                rows={7}
                required
                maxLength={MAX_FEEDBACK_MESSAGE_LENGTH}
                placeholder={t(
                  form.kind === "problem"
                    ? "feedback.placeholder.problem"
                    : "feedback.placeholder.idea",
                )}
                value={form.message}
                onChange={(event) =>
                  setForm({ ...form, message: event.target.value })
                }
              />
            </Field>
            <Field label={t("feedback.contact")} hint={t("feedback.optional")}>
              <input
                className="ui-input"
                type="text"
                autoComplete="email"
                maxLength={MAX_FEEDBACK_CONTACT_LENGTH}
                value={form.contact}
                onChange={(event) =>
                  setForm({ ...form, contact: event.target.value })
                }
              />
            </Field>
            {/* Honeypot: off-screen and skipped by keyboard and screen readers. */}
            <input
              className="feedback-trap"
              type="text"
              name="website"
              tabIndex={-1}
              autoComplete="off"
              aria-hidden="true"
              value={form.website}
              onChange={(event) =>
                setForm({ ...form, website: event.target.value })
              }
            />
            <p className="text-muted feedback-privacy">
              {t("feedback.privacy")}
            </p>
            {error ? (
              <p className="session-error" role="alert">
                {error}
              </p>
            ) : null}
            <div>
              <button
                className="ui-btn ui-btn-primary"
                type="submit"
                disabled={busy}
              >
                {busy ? t("feedback.sending") : t("feedback.submit")}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}

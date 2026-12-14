"use client";

import Link from "next/link";
import { CHANGELOG, type ChangeKind } from "~/features/changelog/changelog";
import { useLocale, useT } from "~/i18n";
import { LanguageSwitcher } from "~/i18n/LanguageSwitcher";

const KIND_KEYS = {
  new: "changelog.kind.new",
  improved: "changelog.kind.improved",
  fixed: "changelog.kind.fixed",
} as const satisfies Record<ChangeKind, string>;

const KIND_ORDER: readonly ChangeKind[] = ["new", "improved", "fixed"];

/** `/changelog` — what changed in each version, newest first. */
export function ChangelogScreen() {
  const t = useT();
  const { locale } = useLocale();
  const dateFormat = new Intl.DateTimeFormat(
    locale === "de" ? "de-DE" : "en-GB",
    { day: "numeric", month: "long", year: "numeric" },
  );
  return (
    <div className="changelog-screen">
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
        <span className="header-context">{t("changelog.title")}</span>
        <div className="header-actions">
          <Link className="text-action" href="/">
            {t("changelog.backToPlanner")}
          </Link>
          <LanguageSwitcher />
        </div>
      </header>
      <div className="fable-page changelog-content">
        <header className="page-intro">
          <h1>{t("changelog.title")}</h1>
          <p>{t("changelog.intro")}</p>
        </header>
        <ol className="changelog-list">
          {CHANGELOG.map((release, index) => (
            <li key={release.version} className="changelog-release">
              <header>
                <h2>
                  <span className="changelog-version">v{release.version}</span>{" "}
                  {release.title[locale]}
                </h2>
                <p className="changelog-meta">
                  <time dateTime={release.date}>
                    {dateFormat.format(new Date(`${release.date}T12:00:00`))}
                  </time>
                  {index === 0 ? (
                    <span className="changelog-current">
                      {t("changelog.current")}
                    </span>
                  ) : null}
                </p>
              </header>
              {KIND_ORDER.map((kind) => {
                const items = release.changes.filter(
                  (item) => item.kind === kind,
                );
                if (items.length === 0) return null;
                return (
                  <section key={kind} className="changelog-group">
                    <h3 className={`changelog-kind changelog-kind-${kind}`}>
                      {t(KIND_KEYS[kind])}
                    </h3>
                    <ul>
                      {items.map((item) => (
                        <li key={item.en}>{item[locale]}</li>
                      ))}
                    </ul>
                  </section>
                );
              })}
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}

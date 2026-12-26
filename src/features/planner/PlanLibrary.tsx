"use client";
import {
  memo,
  type ComponentProps,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";
import { useLocale } from "~/i18n";
import type { ProjectLibraryProps } from "~/features/project/ProjectLibrary";
import { projectNeedsGeometryReview } from "~/features/planning-case/planningCaseModel";
import { hasRobPlan } from "~/features/project/projectRobDownload";
import { projectMatchesFilters } from "~/lib/projectRepository";
import { PlanRender } from "./PlanRender";
import {
  emptyPlanFilters,
  filterPlanEntries,
  planLibraryEntry,
  type PlanFilters,
} from "./planLibraryModel";

// Keep every row searchable and keyboard accessible. Only build the large
// SVG when its fixed-size thumbnail approaches the viewport.
const PlanThumbnail = memo(function PlanThumbnail(
  props: ComponentProps<typeof PlanRender>,
) {
  const placeholder = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (visible || !placeholder.current) return;
    if (typeof IntersectionObserver === "undefined") {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) setVisible(true);
      },
      { rootMargin: "600px 0px" },
    );
    observer.observe(placeholder.current);
    // The browser captures the page right after this event.
    const showForPrint = () => flushSync(() => setVisible(true));
    window.addEventListener("beforeprint", showForPrint);
    return () => {
      observer.disconnect();
      window.removeEventListener("beforeprint", showForPrint);
    };
  }, [visible]);

  return visible ? (
    <PlanRender {...props} />
  ) : (
    <span className="block h-full" ref={placeholder} />
  );
});

export type PlanLibraryAccess = {
  /** New plans and imports may target a different origin from existing rows. */
  createDisabledReason?: string | null;
  createHint?: string | null;
  editDisabledReason?: (id: string) => string | null;
  originFor?: (id: string) => "server" | "browser-local";
  onCopyToBrowser?: (id: string) => void;
  /** Why the project may not be deleted, or `null` when it may. */
  deleteDisabledReason?: (id: string) => string | null;
};

export function PlanLibrary(
  p: ProjectLibraryProps & {
    onImportRob: (file: File) => void;
  } & PlanLibraryAccess,
) {
  const keyFor = (project: ProjectLibraryProps["projects"][number]) =>
    p.projectKey?.(project) ?? project.id;
  const createLocked = p.createDisabledReason ?? null;
  const editLocked = (id: string) => p.editDisabledReason?.(id) ?? null;
  const deleteLocked = (id: string): string | null =>
    p.deleteDisabledReason?.(id) ?? null;
  const { t, tag } = useLocale();
  const [filtersOpen, setFiltersOpen] = useState(false);
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const media = window.matchMedia("(min-width: 768px)");
    const sync = () => setFiltersOpen(media.matches);
    sync();
    media.addEventListener("change", sync);
    return () => media.removeEventListener("change", sync);
  }, []);
  const [filters, setFilters] = useState<PlanFilters>({ ...emptyPlanFilters });
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);
  const robInput = useRef<HTMLInputElement>(null),
    jsonInput = useRef<HTMLInputElement>(null);
  const entries = useMemo(() => p.projects.map(planLibraryEntry), [p.projects]);
  const shown = useMemo(
    () =>
      filterPlanEntries(entries, filters).filter(({ project }) =>
        projectMatchesFilters(project, {
          search: p.search,
          projectNumber: p.projectNumberFilter,
          productNumber: p.productNumberFilter,
        }),
      ),
    [entries, filters, p.search, p.projectNumberFilter, p.productNumberFilter],
  );
  const set = (key: keyof PlanFilters, value: string) =>
    setFilters((f) => ({ ...f, [key]: value }));
  const filterCount = Object.keys(filters).filter(
    (k) =>
      filters[k as keyof PlanFilters] !==
      emptyPlanFilters[k as keyof PlanFilters],
  ).length;
  const range = (
    label: string,
    min: keyof PlanFilters,
    max: keyof PlanFilters,
    unit = "",
  ) => (
    <fieldset className="library-range">
      <legend>
        {label}
        {unit ? ` (${unit})` : ""}
      </legend>
      <label>
        <span className="sr-only">
          {t("planner.library.minimum", { label })}
        </span>
        <input
          type="number"
          min="0"
          placeholder={t("planner.library.from")}
          value={filters[min]}
          onChange={(e) => set(min, e.target.value)}
        />
      </label>
      <span>–</span>
      <label>
        <span className="sr-only">
          {t("planner.library.maximum", { label })}
        </span>
        <input
          type="number"
          min="0"
          placeholder={t("planner.library.to")}
          value={filters[max]}
          onChange={(e) => set(max, e.target.value)}
        />
      </label>
    </fieldset>
  );
  const hasSearch = Boolean(
    p.search || p.projectNumberFilter || p.productNumberFilter || filterCount,
  );
  const reset = () => {
    setFilters({ ...emptyPlanFilters });
    p.onSearchChange("");
    p.onProjectNumberFilterChange("");
    p.onProductNumberFilterChange("");
  };
  return (
    <section
      className="fable-page plan-library"
      aria-label={t("planner.library.label")}
    >
      <header className="page-intro library-intro">
        <div>
          <h1>{t("planner.library.title")}</h1>
        </div>
        <div className="button-row">
          <button
            className="ui-btn"
            disabled={createLocked !== null}
            title={createLocked ?? undefined}
            onClick={() => robInput.current?.click()}
          >
            {t("planner.library.openRob")}
          </button>
          <button
            className="ui-btn-primary"
            disabled={createLocked !== null}
            title={createLocked ?? undefined}
            onClick={p.onCreate}
          >
            {t("planner.library.newPlan")}
          </button>
        </div>
      </header>
      {createLocked || p.createHint ? (
        <p className="fable-notice">{createLocked ?? p.createHint}</p>
      ) : null}
      <input
        className="hidden"
        ref={robInput}
        type="file"
        accept=".rob,text/plain"
        aria-label={t("planner.library.importRobAria")}
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f) p.onImportRob(f);
        }}
      />
      <div className="library-search">
        <label className="search-field">
          <span aria-hidden="true">⌕</span>
          <input
            type="search"
            aria-label={t("planner.library.searchAria")}
            placeholder={t("planner.library.searchPlaceholder")}
            value={p.search}
            onChange={(e) => p.onSearchChange(e.target.value)}
          />
        </label>
        <label className="sort-field">
          <span className="sr-only">{t("planner.library.sort")}</span>
          <select
            value={`${p.sortBy}:${p.sortDirection}`}
            onChange={(e) => {
              const [f, d] = e.target.value.split(":");
              p.onSortChange(
                f as ProjectLibraryProps["sortBy"],
                d as ProjectLibraryProps["sortDirection"],
              );
            }}
          >
            <option value="updatedAt:desc">
              {t("planner.library.sortUpdated")}
            </option>
            <option value="createdAt:desc">
              {t("planner.library.sortCreated")}
            </option>
            <option value="productNumber:asc">
              {t("planner.library.sortProduct")}
            </option>
            <option value="projectNumber:asc">
              {t("planner.library.sortProject")}
            </option>
            <option value="updatedAt:asc">
              {t("planner.library.sortOldest")}
            </option>
          </select>
        </label>
      </div>
      <div className="library-body">
        <details
          className="library-filters"
          open={filtersOpen}
          onToggle={(e) => setFiltersOpen(e.currentTarget.open)}
        >
          <summary>
            {t("planner.library.filter")}{" "}
            {filterCount ? `(${filterCount})` : ""}
          </summary>
          <div className="filter-content">
            {range(
              t("planner.library.packageLength"),
              "lengthMin",
              "lengthMax",
              "mm",
            )}
            {range(
              t("planner.library.packageWidth"),
              "widthMin",
              "widthMax",
              "mm",
            )}
            {range(
              t("planner.library.packageHeight"),
              "heightMin",
              "heightMax",
              "mm",
            )}
            {range(t("planner.library.layers"), "layersMin", "layersMax")}
            {range(
              t("planner.library.packagesPerLayer"),
              "boxesMin",
              "boxesMax",
            )}
            <label>
              {t("planner.library.pallet")}
              <select
                value={filters.pallet}
                onChange={(e) => set("pallet", e.target.value)}
              >
                <option value="all">{t("planner.library.allPallets")}</option>
                <option value="euro">{t("planner.library.palletEuro")}</option>
                <option value="industrial">
                  {t("planner.library.palletIndustrial")}
                </option>
                <option value="custom">
                  {t("planner.library.palletCustom")}
                </option>
              </select>
            </label>
            <label>
              {t("planner.library.origin")}
              <select
                value={filters.source}
                onChange={(e) => set("source", e.target.value)}
              >
                <option value="all">{t("planner.library.allPlans")}</option>
                <option value="new">{t("planner.library.sourceNew")}</option>
                <option value="rob-import">
                  {t("planner.library.sourceRob")}
                </option>
              </select>
            </label>
            <details className="library-extra">
              <summary>{t("planner.library.extraSummary")}</summary>
              <label>
                {t("planner.library.article")}
                <input
                  value={p.productNumberFilter}
                  onChange={(e) =>
                    p.onProductNumberFilterChange(e.target.value)
                  }
                />
              </label>
              <label>
                {t("planner.library.order")}
                <input
                  value={p.projectNumberFilter}
                  onChange={(e) =>
                    p.onProjectNumberFilterChange(e.target.value)
                  }
                />
              </label>
            </details>
            <button className="text-action" onClick={reset}>
              {t("planner.library.resetFilters")}
            </button>
          </div>
        </details>
        <div className="library-results">
          <p className="results-count" aria-live="polite">
            {p.loading
              ? t("planner.library.loading")
              : t("planner.library.count", { count: shown.length })}
          </p>
          {!p.loading && shown.length === 0 && (
            <div className="library-empty">
              <PlanRender />
              <h2>
                {p.projects.length || hasSearch
                  ? t("planner.library.noMatch")
                  : t("planner.library.emptyTitle")}
              </h2>
              <p>
                {p.projects.length || hasSearch
                  ? t("planner.library.noMatchText")
                  : t("planner.library.emptyText")}
              </p>
              <button
                className="ui-btn"
                disabled={
                  !(p.projects.length || hasSearch) && createLocked !== null
                }
                onClick={p.projects.length || hasSearch ? reset : p.onCreate}
              >
                {p.projects.length || hasSearch
                  ? t("planner.library.showAll")
                  : t("planner.library.createPlan")}
              </button>
            </div>
          )}
          {(p.originFor
            ? [
                {
                  key: "browser-local",
                  title: t("planner.library.browserSection"),
                  entries: shown.filter(
                    ({ project }) =>
                      p.originFor?.(keyFor(project)) === "browser-local",
                  ),
                },
                {
                  key: "server",
                  title: t("planner.library.serverSection"),
                  entries: shown.filter(
                    ({ project }) =>
                      p.originFor?.(keyFor(project)) === "server",
                  ),
                },
              ]
            : [
                {
                  key: "all",
                  title: t("planner.library.savedPlans"),
                  entries: shown,
                },
              ]
          ).map(
            (group) =>
              group.entries.length > 0 && (
                <section
                  key={group.key}
                  className="library-origin-section"
                  aria-label={group.title}
                >
                  {p.originFor && (
                    <h2 className="library-section-title">{group.title}</h2>
                  )}
                  <div role="list" aria-label={group.title}>
                    {group.entries.map(
                      ({
                        project: pr,
                        data,
                        layerCount,
                        total,
                        perLayerLabel,
                      }) => {
                        const key = keyFor(pr);
                        const d = pr.package.dimensionsMm;
                        const title =
                          pr.productNumber ||
                          pr.projectNumber ||
                          t("planner.library.untitled");
                        return (
                          <article
                            key={key}
                            role="listitem"
                            className="plan-row"
                          >
                            <button
                              className="plan-thumb"
                              onClick={() => p.onSelect(key)}
                              aria-label={t("planner.library.openTitle", {
                                title,
                              })}
                            >
                              <PlanThumbnail
                                data={data}
                                emptyPackage={d}
                                palletSize={pr.pallet?.dimensionsMm}
                                title={t("planner.library.thumbTitle", {
                                  title,
                                  count: layerCount,
                                })}
                              />
                            </button>
                            <div className="plan-row-content">
                              <div className="plan-row-title">
                                <button onClick={() => p.onSelect(key)}>
                                  <h2>{title}</h2>
                                </button>
                                <span className="plan-origin">
                                  {projectNeedsGeometryReview(pr)
                                    ? t("planner.library.badgeReview")
                                    : pr.source.kind === "rob-import"
                                      ? t("planner.library.badgeRob")
                                      : layerCount
                                        ? t("planner.library.badgeStack")
                                        : t("planner.library.badgeDraft")}
                                </span>
                              </div>
                              {p.originFor?.(key) === "browser-local" && (
                                <span className="browser-plan-badge">
                                  {t("planner.library.browserBadge")}
                                </span>
                              )}
                              {(pr.projectNumber ||
                                pr.source.kind === "rob-import") && (
                                <p className="plan-subtitle">
                                  {[
                                    pr.projectNumber,
                                    pr.source.kind === "rob-import"
                                      ? pr.source.fileName
                                      : "",
                                  ]
                                    .filter(Boolean)
                                    .join(" · ")}
                                </p>
                              )}
                              <dl className="plan-facts">
                                <div>
                                  <dt>{t("planner.library.factPackage")}</dt>
                                  <dd>
                                    {d.length} × {d.width} × {d.height}{" "}
                                    <small>mm</small>
                                  </dd>
                                </div>
                                <div>
                                  <dt>{t("planner.library.layers")}</dt>
                                  <dd>{layerCount || "–"}</dd>
                                </div>
                                <div>
                                  <dt>
                                    {t("planner.library.factPackagesPerLayer")}
                                  </dt>
                                  <dd>{perLayerLabel}</dd>
                                </div>
                                <div>
                                  <dt>{t("planner.library.factTotal")}</dt>
                                  <dd>{total || "–"}</dd>
                                </div>
                                <div>
                                  <dt>{t("planner.library.pallet")}</dt>
                                  <dd>
                                    {pr.pallet
                                      ? `${pr.pallet.dimensionsMm.length} × ${pr.pallet.dimensionsMm.width}`
                                      : "–"}{" "}
                                    <small>mm</small>
                                  </dd>
                                </div>
                              </dl>
                              <div className="plan-row-bottom">
                                <span>
                                  {new Date(pr.updatedAt).toLocaleDateString(
                                    tag,
                                  )}
                                </span>
                                <details className="plan-actions">
                                  <summary>
                                    {t("planner.library.moreActions")}
                                  </summary>
                                  {/* Any action closes the menu; the native
                                      details element would stay open. */}
                                  <div
                                    onClick={(event) => {
                                      if (
                                        (event.target as Element).closest(
                                          "button",
                                        )
                                      ) {
                                        event.currentTarget
                                          .closest("details")
                                          ?.removeAttribute("open");
                                      }
                                    }}
                                  >
                                    <button
                                      disabled={editLocked(key) !== null}
                                      title={editLocked(key) ?? undefined}
                                      onClick={() => p.onEdit(key)}
                                    >
                                      {t("planner.library.editDetails")}
                                    </button>
                                    <button
                                      disabled={createLocked !== null}
                                      title={createLocked ?? undefined}
                                      onClick={() => p.onDuplicate(key)}
                                    >
                                      {t("planner.library.duplicate")}
                                    </button>
                                    <button
                                      disabled={createLocked !== null}
                                      title={createLocked ?? undefined}
                                      onClick={() => p.onSaveAs(key)}
                                    >
                                      {t("planner.library.saveCopy")}
                                    </button>
                                    {p.onCopyToBrowser &&
                                      p.originFor?.(key) === "server" &&
                                      editLocked(key) !== null && (
                                        <button
                                          disabled={createLocked !== null}
                                          title={createLocked ?? undefined}
                                          onClick={() =>
                                            p.onCopyToBrowser?.(key)
                                          }
                                        >
                                          {t("planner.library.copyToBrowser")}
                                        </button>
                                      )}
                                    <button
                                      onClick={() => p.onExportSelected(key)}
                                    >
                                      {t("planner.library.exportProject")}
                                    </button>
                                    <button
                                      className="text-danger"
                                      disabled={deleteLocked(key) !== null}
                                      title={deleteLocked(key) ?? undefined}
                                      onClick={() => setPendingDelete(key)}
                                    >
                                      {t("planner.library.delete")}
                                    </button>
                                  </div>
                                </details>
                                {hasRobPlan(pr) && (
                                  <button
                                    className="ui-btn"
                                    onClick={() => p.onDownloadRob(key)}
                                  >
                                    {t("planner.library.downloadRob")}
                                  </button>
                                )}
                                <button
                                  className="ui-btn-primary"
                                  onClick={() => p.onSelect(key)}
                                >
                                  {t("planner.open")}
                                </button>
                              </div>
                              {pendingDelete === key && (
                                <div className="inline-confirm" role="alert">
                                  <span>
                                    {t("planner.library.confirmDelete", {
                                      title,
                                    })}
                                  </span>
                                  <button
                                    className="ui-btn ui-btn-danger"
                                    onClick={() => {
                                      setPendingDelete(null);
                                      p.onDelete(key);
                                    }}
                                  >
                                    {t("planner.library.delete")}
                                  </button>
                                  <button
                                    className="ui-btn"
                                    onClick={() => setPendingDelete(null)}
                                  >
                                    {t("planner.library.cancel")}
                                  </button>
                                </div>
                              )}
                            </div>
                          </article>
                        );
                      },
                    )}
                  </div>
                </section>
              ),
          )}
        </div>
      </div>
      <details className="library-transfer">
        <summary>{t("planner.library.transferSummary")}</summary>
        <div className="button-row">
          <button className="ui-btn" onClick={p.onExportAll}>
            {t("planner.library.exportAll")}
          </button>
          <button
            className="ui-btn"
            disabled={createLocked !== null}
            title={createLocked ?? undefined}
            onClick={() => jsonInput.current?.click()}
          >
            {t("planner.library.importPackage")}
          </button>
        </div>
        <div className="filter-content">
          <label>
            {t("planner.library.projectConflict")}
            <select
              value={p.projectConflictPolicy}
              onChange={(e) =>
                p.onProjectConflictPolicyChange(
                  e.target
                    .value as ProjectLibraryProps["projectConflictPolicy"],
                )
              }
            >
              <option value="rename">
                {t("planner.library.policyRename")}
              </option>
              <option value="skip">{t("planner.library.policySkip")}</option>
              <option value="overwrite">
                {t("planner.library.policyOverwrite")}
              </option>
            </select>
          </label>
          <label>
            {t("planner.library.resourceConflict")}
            <select
              value={p.resourceConflictPolicy}
              onChange={(e) =>
                p.onResourceConflictPolicyChange(
                  e.target
                    .value as ProjectLibraryProps["resourceConflictPolicy"],
                )
              }
            >
              <option value="rename">
                {t("planner.library.policyRename")}
              </option>
              <option value="skip">{t("planner.library.policySkip")}</option>
              <option value="overwrite">
                {t("planner.library.policyOverwrite")}
              </option>
            </select>
          </label>
        </div>
        <input
          ref={jsonInput}
          className="hidden"
          type="file"
          accept=".json,application/json"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) p.onImport(f);
          }}
        />
      </details>
    </section>
  );
}

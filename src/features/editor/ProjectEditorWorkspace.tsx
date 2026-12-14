"use client";

import {
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import type { SaveButtonState } from "~/features/auth/plannerAccessModel";
import { updateProject } from "~/domain/project/projectFactory";
import type { Project } from "~/domain/project/projectSchema";
import type { RobotCycleMaterialization } from "~/domain/robotics";
import { ArrangePanel } from "~/features/editor/ArrangePanel";
import {
  createProjectEditorHistory,
  projectEditorCanReset,
  projectEditorHistoryDirty,
  projectEditorHistoryReducer,
} from "~/features/editor/editorHistory";
import { describeDiagnostic } from "~/features/editor/editorLabels";
import {
  activeEditorPattern,
  activeEditorSolution,
  previewGripFromSelection,
  projectEditorModel,
  suggestProjectEditorOrder,
  type ProjectEditorCommand,
} from "~/features/editor/editorModel";
import { InterlayerPanel } from "~/features/editor/InterlayerPanel";
import { OrderPanel } from "~/features/editor/OrderPanel";
import { PatternCanvas } from "~/features/editor/PatternCanvas";
import { useT } from "~/i18n";

/** Editor views; the command `mode` of the model uses the same names. */
type EditorView = "pattern" | "order";

export type ProjectEditorWorkspaceProps = {
  project: Project;
  materialization: RobotCycleMaterialization;
  onDraftChange?: (project: Project | null) => void;
  onDirtyChange?: (dirty: boolean) => void;
  onSaveProject: (project: Project) => Promise<Project>;
  /**
   * Relabels or disables the save button (server mode, #34). While it is
   * disabled (read-only session, or a copy save in flight) edits are ignored
   * too: they could not be saved or would be lost when the copy reopens.
   */
  saveButton?: SaveButtonState;
};

function isTextControl(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  if (["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)) return true;
  const role = target.getAttribute("role");
  return role === "textbox" || role === "spinbutton" || role === "combobox";
}

function sameProject(left: Project, right: Project): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

const requestNudgeFrame = (callback: () => void): number =>
  typeof requestAnimationFrame === "function"
    ? requestAnimationFrame(callback)
    : (setTimeout(callback, 16) as unknown as number);
const cancelNudgeFrame = (handle: number) =>
  typeof cancelAnimationFrame === "function"
    ? cancelAnimationFrame(handle)
    : clearTimeout(handle);

function positiveStep(value: string, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export function ProjectEditorWorkspace({
  project,
  materialization,
  onDraftChange,
  onDirtyChange,
  onSaveProject,
  saveButton,
}: ProjectEditorWorkspaceProps) {
  const t = useT();
  const views: ReadonlyArray<readonly [EditorView, string]> = [
    ["pattern", t("editor.view.pattern")],
    ["order", t("editor.view.order")],
  ];
  const [history, dispatch] = useReducer(
    projectEditorHistoryReducer,
    project,
    createProjectEditorHistory,
  );
  const [view, setView] = useState<EditorView>("pattern");
  const [selectedPatternId, setSelectedPatternId] = useState<string | null>(
    null,
  );
  const [selectedPlacementIds, setSelectedPlacementIds] = useState<
    ReadonlySet<string>
  >(new Set());
  const [fineStepDraft, setFineStepDraft] = useState("1");
  const [coarseStepDraft, setCoarseStepDraft] = useState("10");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const loadedProjectRef = useRef(project);
  const pendingSaveRef = useRef<{ submitted: Project } | null>(null);
  const historyRef = useRef(history);
  const placementNumber = useRef(0);
  const nudgeQueueRef = useRef<ProjectEditorCommand[]>([]);
  const nudgeFrameRef = useRef<number | null>(null);

  useEffect(() => {
    historyRef.current = history;
  }, [history]);

  useEffect(() => {
    if (
      loadedProjectRef.current === project ||
      sameProject(loadedProjectRef.current, project)
    ) {
      loadedProjectRef.current = project;
      return;
    }
    if (pendingSaveRef.current?.submitted.id === project.id) {
      loadedProjectRef.current = project;
      onDraftChange?.(historyRef.current.present);
      onDirtyChange?.(projectEditorHistoryDirty(historyRef.current));
      return;
    }
    loadedProjectRef.current = project;
    nudgeQueueRef.current = [];
    dispatch({ type: "replace", project });
    setSelectedPatternId(null);
    setSelectedPlacementIds(new Set());
    setSaveError(null);
    setStatus(null);
  }, [onDirtyChange, onDraftChange, project]);

  const dirty = projectEditorHistoryDirty(history);
  useEffect(
    () => onDraftChange?.(history.present),
    [history.persisted, history.present, onDraftChange],
  );
  useEffect(
    () => () => {
      onDraftChange?.(null);
      onDirtyChange?.(false);
    },
    [onDirtyChange, onDraftChange],
  );
  useEffect(
    () => onDirtyChange?.(dirty),
    [dirty, history.persisted, onDirtyChange],
  );

  const solution = activeEditorSolution(history.present);
  const pattern = activeEditorPattern(history.present, selectedPatternId);
  useEffect(() => {
    if (!solution) {
      setSelectedPatternId(null);
      return;
    }
    setSelectedPatternId((current) =>
      current && solution.patterns.some(({ id }) => id === current)
        ? current
        : (solution.patterns[0]?.id ?? null),
    );
  }, [solution]);
  useEffect(() => {
    if (!pattern) {
      setSelectedPlacementIds(new Set());
      return;
    }
    const placementIds = new Set(pattern.placements.map(({ id }) => id));
    setSelectedPlacementIds(
      (current) => new Set([...current].filter((id) => placementIds.has(id))),
    );
  }, [pattern]);

  // One pass per edit: the order view and the diagnostics share grips,
  // dependencies and order instead of deriving them twice.
  const editorModel = useMemo(
    () =>
      projectEditorModel(
        history.present,
        solution?.id ?? null,
        pattern?.id ?? null,
      ),
    [history.present, pattern?.id, solution?.id],
  );
  const orderModel = solution && pattern ? editorModel.orderModel : null;
  const diagnostics = editorModel.diagnostics;
  const robotDiagnostics = materialization.diagnostics.filter(({ phase }) =>
    [
      "resources",
      "compatibility",
      "reach",
      "envelope",
      "collision",
      "pose",
    ].includes(phase),
  );

  // In the arrangement a selection always covers whole grips, so grips move
  // together. The grip order view keeps single packages selectable, so a grip
  // can be built from part of another one.
  const effectiveSelection = useMemo(() => {
    if (!pattern) return new Set<string>();
    if (view === "order") return new Set(selectedPlacementIds);
    const next = new Set(selectedPlacementIds);
    const gripIds = new Set(
      pattern.placements.flatMap((placement) =>
        next.has(placement.id) && placement.gripId ? [placement.gripId] : [],
      ),
    );
    for (const placement of pattern.placements) {
      if (placement.gripId && gripIds.has(placement.gripId)) {
        next.add(placement.id);
      }
    }
    return next;
  }, [pattern, selectedPlacementIds, view]);
  const selectedGripIds = useMemo(
    () =>
      new Set(
        (pattern?.placements ?? []).flatMap((placement) =>
          effectiveSelection.has(placement.id) && placement.gripId
            ? [placement.gripId]
            : [],
        ),
      ),
    [effectiveSelection, pattern],
  );
  // Merging takes whole grips, so it needs every touched grip fully selected.
  const canMergeGrips =
    selectedGripIds.size >= 2 &&
    (pattern?.placements ?? []).every(
      (placement) =>
        !placement.gripId ||
        !selectedGripIds.has(placement.gripId) ||
        effectiveSelection.has(placement.id),
    );
  const selectionProblem = useMemo(
    () =>
      view === "order" && solution && pattern
        ? previewGripFromSelection(history.present, solution.id, pattern.id, [
            ...effectiveSelection,
          ])
        : null,
    [effectiveSelection, history.present, pattern, solution, view],
  );

  const editsLocked = Boolean(saveButton?.disabledReason);
  // Nudges that arrive while a frame is pending (held arrow key, or key
  // repeats queued behind a slow render) are committed together at the next
  // frame as one history entry. The first nudge of a frame runs at once, so
  // a single press still is its own command and undo step.
  const flushNudges = () => {
    const commands = nudgeQueueRef.current;
    nudgeQueueRef.current = [];
    if (commands.length > 0) dispatch({ type: "execute-batch", commands });
  };
  useEffect(
    () => () => {
      if (nudgeFrameRef.current !== null) {
        cancelNudgeFrame(nudgeFrameRef.current);
      }
    },
    [],
  );
  const scheduleNudgeFrame = () => {
    nudgeFrameRef.current = requestNudgeFrame(() => {
      nudgeFrameRef.current = null;
      if (nudgeQueueRef.current.length === 0) return;
      flushNudges();
      // Keep coalescing while the key is still repeating.
      scheduleNudgeFrame();
    });
  };
  const execute = (command: ProjectEditorCommand) => {
    if (editsLocked) return;
    flushNudges();
    dispatch({ type: "execute", command });
    setSaveError(null);
    setStatus(null);
  };
  const executeNudge = (command: ProjectEditorCommand) => {
    if (editsLocked) return;
    if (nudgeFrameRef.current === null) {
      dispatch({ type: "execute", command });
      scheduleNudgeFrame();
    } else {
      nudgeQueueRef.current.push(command);
    }
    setSaveError(null);
    setStatus(null);
  };
  const createPlacementId = () => {
    placementNumber.current += 1;
    return `editor-placement-${
      globalThis.crypto?.randomUUID?.() ??
      `${Date.now().toString(36)}-${placementNumber.current}`
    }`;
  };
  const patternBase = () =>
    solution && pattern
      ? {
          mode: "pattern" as const,
          solutionId: solution.id,
          patternId: pattern.id,
        }
      : null;
  const orderBase = () =>
    solution && pattern
      ? {
          mode: "order" as const,
          solutionId: solution.id,
          patternId: pattern.id,
        }
      : null;

  const insert = (orientation: "longitudinal" | "transverse") => {
    const base = patternBase();
    if (!base) return;
    const placementId = createPlacementId();
    execute({ type: "insert-placement", ...base, placementId, orientation });
    setSelectedPlacementIds(new Set([placementId]));
  };
  const moveCommand = (
    deltaMm: { x: number; y: number },
    ids?: readonly string[],
  ): ProjectEditorCommand | null => {
    const base = patternBase();
    const placementIds = ids ?? [...effectiveSelection];
    if (!base || placementIds.length === 0) return null;
    return {
      type: "move-placements",
      ...base,
      placementIds: [...placementIds],
      deltaMm,
    };
  };
  const move = (deltaMm: { x: number; y: number }, ids?: readonly string[]) => {
    const command = moveCommand(deltaMm, ids);
    if (command) execute(command);
  };
  const nudge = (deltaMm: { x: number; y: number }) => {
    const command = moveCommand(deltaMm);
    if (command) executeNudge(command);
  };
  const rotate = () => {
    const base = patternBase();
    if (!base || effectiveSelection.size === 0) return;
    execute({
      type: "rotate-placements",
      ...base,
      placementIds: [...effectiveSelection],
    });
  };
  // Half turn in place: same footprint, label on the opposite side, same
  // place approach (deriving it from the label would reverse the slide).
  const flipLabel = (placementIds: readonly string[]) => {
    const base = patternBase();
    if (!base || placementIds.length === 0) return;
    execute({
      type: "rotate-placements",
      ...base,
      placementIds: [...placementIds],
      quarterTurns: 2,
      keepPlaceApproach: true,
    });
  };
  const center = () => {
    const base = patternBase();
    if (!base || effectiveSelection.size === 0) return;
    execute({
      type: "center-placements",
      ...base,
      placementIds: [...effectiveSelection],
    });
  };
  const remove = () => {
    const base = patternBase();
    if (!base || effectiveSelection.size === 0) return;
    execute({
      type: "delete-placements",
      ...base,
      placementIds: [...effectiveSelection],
    });
    setSelectedPlacementIds(new Set());
  };
  const createGroup = () => {
    const base = orderBase();
    if (!base || effectiveSelection.size === 0) return;
    execute({
      type: "create-group",
      ...base,
      placementIds: [...effectiveSelection],
    });
  };
  const mergeGroups = () => {
    const base = orderBase();
    if (!base || !canMergeGrips) return;
    execute({ type: "merge-groups", ...base, gripIds: [...selectedGripIds] });
  };
  const recalculateGroups = () => {
    const base = orderBase();
    if (!base) return;
    execute({ type: "recalculate-groups", ...base });
  };
  const applySuggestedOrder = () => {
    const base = orderBase();
    if (!base) return;
    const suggestion = suggestProjectEditorOrder(
      history.present,
      base.solutionId,
      base.patternId,
    );
    execute({
      type: "apply-suggested-order",
      ...base,
      gripIds: suggestion.order,
    });
  };

  const save = async () => {
    if (!dirty || saving) return;
    const snapshot = history.present;
    const submitted = updateProject(snapshot, (current) => current);
    pendingSaveRef.current = { submitted };
    setSaving(true);
    setSaveError(null);
    setStatus(null);
    try {
      const saved = await onSaveProject(submitted);
      dispatch({ type: "mark-saved", project: saved, snapshot });
      loadedProjectRef.current = saved;
      setStatus(t("editor.statusSaved"));
    } catch (cause) {
      setSaveError(
        cause instanceof Error ? cause.message : t("editor.saveFailed"),
      );
    } finally {
      pendingSaveRef.current = null;
      setSaving(false);
    }
  };

  const discard = () => {
    if (dirty && !window.confirm(t("editor.confirmDiscard"))) {
      return;
    }
    nudgeQueueRef.current = [];
    dispatch({ type: "discard" });
    setSelectedPlacementIds(new Set());
    setSaveError(null);
    setStatus(t("editor.statusDiscarded"));
  };

  const handleKeyboard = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented || isTextControl(event.target)) return;
    if (editsLocked) return;
    const modifier = event.ctrlKey || event.metaKey;
    const key = event.key.toLocaleLowerCase();
    if (modifier && key === "z") {
      event.preventDefault();
      flushNudges();
      dispatch({ type: event.shiftKey ? "redo" : "undo" });
      return;
    }
    if (modifier && key === "y") {
      event.preventDefault();
      flushNudges();
      dispatch({ type: "redo" });
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      setSelectedPlacementIds(new Set());
      dispatch({ type: "clear-error" });
      return;
    }
    if (view !== "pattern") return;
    if (event.key === "Delete" || event.key === "Backspace") {
      if (effectiveSelection.size === 0) return;
      event.preventDefault();
      remove();
      return;
    }
    if (key === "r" && effectiveSelection.size > 0) {
      event.preventDefault();
      rotate();
    } else if (key === "c" && effectiveSelection.size > 0) {
      event.preventDefault();
      center();
    } else if (key === "l" || key === "t") {
      event.preventDefault();
      insert(key === "l" ? "longitudinal" : "transverse");
    }
  };

  const ready = Boolean(solution && pattern && orderModel);
  const selectedCount = effectiveSelection.size;
  const alerts = [history.error, saveError].filter((value): value is string =>
    Boolean(value),
  );

  return (
    <section
      data-testid="project-editor-workspace"
      className="ed"
      onKeyDown={handleKeyboard}
    >
      <div className="ed-bar">
        <div className="ed-bar-title">
          <h2>{pattern ? pattern.name : t("editor.patternEditTitle")}</h2>
          <p>
            {pattern
              ? `${t("editor.packageCount", { count: pattern.placements.length })} · ${t("editor.gripCount", { count: orderModel?.groups.length ?? 0 })}`
              : t("editor.noPatternLoaded")}
          </p>
        </div>
        {history.present.solutions.length > 1 ? (
          <label className="ed-bar-select">
            {t("editor.solution")}
            <select
              aria-label={t("editor.activeSolution")}
              value={solution?.id ?? ""}
              onChange={(event) => {
                execute({
                  type: "set-active-solution",
                  mode: view,
                  solutionId: event.target.value,
                });
                setSelectedPatternId(null);
                setSelectedPlacementIds(new Set());
              }}
              className="ui-input"
            >
              {history.present.solutions.map((candidate) => (
                <option key={candidate.id} value={candidate.id}>
                  {candidate.name}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        {solution && solution.patterns.length > 1 ? (
          <label className="ed-bar-select">
            {t("editor.pattern")}
            <select
              aria-label={t("editor.activePattern")}
              value={pattern?.id ?? ""}
              onChange={(event) => {
                setSelectedPatternId(event.target.value);
                setSelectedPlacementIds(new Set());
              }}
              className="ui-input"
            >
              {solution.patterns.map((candidate) => (
                <option key={candidate.id} value={candidate.id}>
                  {candidate.name} ·{" "}
                  {t("editor.packageCount", {
                    count: candidate.placements.length,
                  })}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <fieldset className="fw-seg-field">
          <legend className="sr-only">{t("editor.view")}</legend>
          <div className="fw-seg">
            {views.map(([value, label]) => (
              <label key={value}>
                <input
                  type="radio"
                  name="editor-view"
                  value={value}
                  checked={view === value}
                  onChange={() => setView(value)}
                />
                <span>{label}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <div className="ed-bar-actions">
          <span role="status" className="ed-status" data-dirty={dirty}>
            {dirty ? t("editor.unsavedChanges") : t("editor.saved")}
          </span>
          <button
            type="button"
            className="ui-btn"
            disabled={history.past.length === 0 || saving}
            onClick={() => {
              flushNudges();
              dispatch({ type: "undo" });
            }}
          >
            {t("editor.undo")}
          </button>
          <button
            type="button"
            className="ui-btn"
            disabled={history.future.length === 0 || saving}
            onClick={() => {
              flushNudges();
              dispatch({ type: "redo" });
            }}
          >
            {t("editor.redo")}
          </button>
          <button
            type="button"
            className="ui-btn"
            disabled={!projectEditorCanReset(history) || saving}
            onClick={() => {
              flushNudges();
              dispatch({ type: "reset-to-original" });
            }}
          >
            {t("editor.resetOriginal")}
          </button>
          <button
            type="button"
            className="ui-btn"
            disabled={!dirty || saving}
            onClick={discard}
          >
            {t("editor.discard")}
          </button>
          <button
            type="button"
            className="ui-btn-primary"
            disabled={!dirty || saving || Boolean(saveButton?.disabledReason)}
            title={saveButton?.disabledReason ?? undefined}
            onClick={() => void save()}
          >
            {saving
              ? t("editor.saving")
              : (saveButton?.label ?? t("editor.save"))}
          </button>
        </div>
      </div>

      <div className="ed-alerts">
        {alerts.map((message) => (
          <div key={message} role="alert" className="fw-alert">
            {message}
          </div>
        ))}
        {status ? (
          <div role="status" className="fw-info">
            {status}
          </div>
        ) : null}
      </div>

      {!ready || !solution || !pattern || !orderModel ? (
        <div className="ed-empty">{t("editor.emptyState")}</div>
      ) : (
        <div className="ed-layout">
          <div className="ed-stage">
            {view === "pattern" ? (
              <div
                className="ed-toolbar"
                role="toolbar"
                aria-label={t("editor.view.pattern")}
              >
                <button
                  type="button"
                  className="ui-btn"
                  onClick={() => insert("longitudinal")}
                >
                  {t("editor.insertLongitudinal")}
                </button>
                <button
                  type="button"
                  className="ui-btn"
                  onClick={() => insert("transverse")}
                >
                  {t("editor.insertTransverse")}
                </button>
                <span className="ed-toolbar-gap" aria-hidden="true" />
                <button
                  type="button"
                  className="ui-btn"
                  disabled={selectedCount === 0}
                  onClick={rotate}
                >
                  {t("editor.rotate")}
                </button>
                <button
                  type="button"
                  className="ui-btn"
                  disabled={selectedCount === 0}
                  onClick={center}
                >
                  {t("editor.center")}
                </button>
                <button
                  type="button"
                  className="ui-btn ui-btn-danger"
                  disabled={selectedCount === 0}
                  onClick={remove}
                >
                  {t("editor.delete")}
                </button>
                <span className="ed-toolbar-count">
                  {t("editor.selectedCount", { count: selectedCount })}
                </span>
              </div>
            ) : (
              <div
                className="ed-toolbar"
                role="toolbar"
                aria-label={t("editor.view.order")}
              >
                <button
                  type="button"
                  className="ui-btn"
                  disabled={selectedCount === 0 || selectionProblem !== null}
                  onClick={createGroup}
                >
                  {t("editor.createGrip", { count: selectedCount })}
                </button>
                <button
                  type="button"
                  className="ui-btn"
                  disabled={!canMergeGrips}
                  onClick={mergeGroups}
                >
                  {t("editor.mergeGrips", { count: selectedGripIds.size })}
                </button>
                <span className="ed-toolbar-gap" aria-hidden="true" />
                <button
                  type="button"
                  className="ui-btn"
                  disabled={!pattern || pattern.placements.length === 0}
                  onClick={recalculateGroups}
                >
                  {t("editor.recalculateGrips")}
                </button>
                <button
                  type="button"
                  className="ui-btn-primary"
                  disabled={orderModel.groups.length === 0}
                  onClick={applySuggestedOrder}
                >
                  {t("editor.autoOrder")}
                </button>
                <span className="ed-toolbar-count">
                  {t("editor.selectedCount", { count: selectedCount })}
                </span>
              </div>
            )}
            <PatternCanvas
              interactionMode={view === "order" ? "select" : "edit"}
              project={history.present}
              pattern={pattern}
              groups={orderModel.groups}
              selectedPlacementIds={effectiveSelection}
              invalidPlacementIds={selectionProblem?.placementIds}
              fineStepMm={positiveStep(fineStepDraft, 1)}
              coarseStepMm={positiveStep(coarseStepDraft, 10)}
              onSelectionChange={(ids) => setSelectedPlacementIds(new Set(ids))}
              onMoveSelection={(deltaMm, ids) => move(deltaMm, ids)}
              onNudgeSelection={nudge}
              onDeleteSelection={remove}
              onRotateSelection={rotate}
              onFlipPlacements={flipLabel}
            />
          </div>

          <aside className="ed-side">
            {view === "pattern" ? (
              <ArrangePanel
                solution={solution}
                pattern={pattern}
                selectedPlacementIds={effectiveSelection}
                fineStepDraft={fineStepDraft}
                coarseStepDraft={coarseStepDraft}
                onFineStepChange={setFineStepDraft}
                onCoarseStepChange={setCoarseStepDraft}
                execute={execute}
              />
            ) : (
              <OrderPanel
                solution={solution}
                pattern={pattern}
                orderModel={orderModel}
                selectedPlacementIds={effectiveSelection}
                selectionProblem={selectionProblem}
                onSelectionChange={setSelectedPlacementIds}
                execute={execute}
              />
            )}

            <section className="ed-panel" aria-labelledby="ed-check-title">
              <div className="ed-panel-head">
                <h3 id="ed-check-title">{t("editor.check")}</h3>
                <small>
                  {diagnostics.length === 0
                    ? t("editor.noHints")
                    : t("editor.hintCount", { count: diagnostics.length })}
                </small>
              </div>
              {diagnostics.length === 0 ? (
                <p className="ed-ok">{t("editor.allValid")}</p>
              ) : (
                <ul className="ed-diag">
                  {diagnostics.map((diagnostic, index) => (
                    <li
                      key={`${diagnostic.code}-${index}`}
                      data-severity={diagnostic.severity}
                    >
                      {describeDiagnostic(
                        diagnostic,
                        pattern,
                        orderModel.groups,
                        t,
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <InterlayerPanel solution={solution} execute={execute} />

            {robotDiagnostics.length > 0 ? (
              <details className="ed-panel-details">
                <summary>
                  {t("editor.robotCheck")}{" "}
                  <small>{robotDiagnostics.length}</small>
                </summary>
                <div>
                  <ul className="ed-diag">
                    {robotDiagnostics.map((diagnostic, index) => (
                      <li
                        key={`${diagnostic.code}-${index}`}
                        data-severity={diagnostic.severity}
                      >
                        {diagnostic.message}
                      </li>
                    ))}
                  </ul>
                </div>
              </details>
            ) : null}
          </aside>
        </div>
      )}
    </section>
  );
}

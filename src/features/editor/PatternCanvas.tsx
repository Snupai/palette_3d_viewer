"use client";

import {
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import {
  blueLinePath,
  gripDeltaArrow,
  dangerousGoodsMarkerPath,
  labelTagRect,
} from "~/components/layer-editor/gripVisualGeometry";
import {
  dangerousGoodsFaceTurnsOf,
  dangerousGoodsSidesForLabel,
} from "~/domain/dangerousGoods";
import { placementRectangleBounds } from "~/domain/geometry";
import { parseBlueLine } from "~/domain/palletGeometry";
import type { LayerPattern, Project } from "~/domain/project/projectSchema";
import {
  placementIdsInMarquee,
  projectEditorEnvelope,
  type ProjectEditorGroup,
} from "~/features/editor/editorModel";
import {
  createDragCollisionContext,
  resolveDragDelta,
  roundDragDelta,
  type DragCollisionContext,
} from "~/features/editor/dragCollision";
import { useT } from "~/i18n";

type PointerState =
  | {
      kind: "marquee";
      pointerId: number;
      start: { x: number; y: number };
      current: { x: number; y: number };
    }
  | {
      kind: "drag";
      startClient: { x: number; y: number };
      moved: boolean;
      pointerId: number;
      start: { x: number; y: number };
      current: { x: number; y: number };
      placementIds: readonly string[];
      /** Collision-resolved offset of the dragged packages. */
      resolved: { x: number; y: number };
      /** Raw pointer offset that `resolved` was computed for. */
      target: { x: number; y: number };
      /** Validated, rounded offset that would be committed on release. */
      committable: { x: number; y: number };
      collision: DragCollisionContext;
    };

const DOUBLE_PRESS_MS = 400;
const DOUBLE_PRESS_DISTANCE_PX = 8;

type DragPointerState = Extract<PointerState, { kind: "drag" }>;

/**
 * Resolves the drag towards a new raw pointer offset. Collision resolution is
 * path dependent, so an unchanged offset (the same event reaching several
 * handlers, or pointerup at the last move position) must not resolve again.
 */
function advanceDrag(
  drag: DragPointerState,
  target: { x: number; y: number },
): Pick<DragPointerState, "resolved" | "target" | "committable"> {
  if (target.x === drag.target.x && target.y === drag.target.y) return drag;
  const resolved = resolveDragDelta(drag.collision, drag.resolved, target);
  return {
    resolved,
    target,
    committable: roundDragDelta(drag.collision, resolved, drag.committable),
  };
}

export type PatternCanvasProps = {
  interactionMode?: "edit" | "select";
  project: Project;
  pattern: LayerPattern;
  groups: readonly ProjectEditorGroup[];
  selectedPlacementIds: ReadonlySet<string>;
  /** Packages that make the attempted grip edit invalid. */
  invalidPlacementIds?: readonly string[];
  fineStepMm: number;
  coarseStepMm: number;
  onSelectionChange: (placementIds: ReadonlySet<string>) => void;
  onMoveSelection: (
    deltaMm: { x: number; y: number },
    placementIds: readonly string[],
  ) => void;
  onNudgeSelection: (deltaMm: { x: number; y: number }) => void;
  onDeleteSelection: () => void;
  onRotateSelection: () => void;
  /** Double-click: turn the package (its whole grip) 180° to flip the label. */
  onFlipPlacements?: (placementIds: readonly string[]) => void;
};

function toggleSelectionUnit(
  current: ReadonlySet<string>,
  placementIds: readonly string[],
): Set<string> {
  const next = new Set(current);
  const remove = placementIds.every((placementId) => next.has(placementId));
  for (const placementId of placementIds) {
    if (remove) next.delete(placementId);
    else next.add(placementId);
  }
  return next;
}

export function PatternCanvas({
  interactionMode = "edit",
  project,
  pattern,
  groups,
  selectedPlacementIds,
  invalidPlacementIds,
  fineStepMm,
  coarseStepMm,
  onSelectionChange,
  onMoveSelection,
  onNudgeSelection,
  onDeleteSelection,
  onRotateSelection,
  onFlipPlacements,
}: PatternCanvasProps) {
  const t = useT();
  const svgRef = useRef<SVGSVGElement>(null);
  const deltaArrowMarkerId = `pattern-grip-delta-arrow-${useId().replaceAll(":", "")}`;
  const [pointer, setPointer] = useState<PointerState | null>(null);
  const lastPress = useRef<{
    placementId: string;
    time: number;
    x: number;
    y: number;
  } | null>(null);
  const envelope = projectEditorEnvelope(project) ?? {
    minX: 0,
    minY: 0,
    maxX: project.pallet?.dimensionsMm.length ?? 1_200,
    maxY: project.pallet?.dimensionsMm.width ?? 800,
  };
  const width = envelope.maxX - envelope.minX;
  const height = envelope.maxY - envelope.minY;
  const canvasMaxY = envelope.minY + envelope.maxY;
  const groupByPlacementId = useMemo(
    () =>
      new Map(
        groups.flatMap((group) =>
          group.placementIds.map(
            (placementId) =>
              [
                placementId,
                {
                  groupNumber: group.groupNumber,
                  orderIndex: group.orderIndex,
                },
              ] as const,
          ),
        ),
      ),
    [groups],
  );
  const gripById = useMemo(
    () => new Map(pattern.grips.map((grip) => [grip.id, grip])),
    [pattern.grips],
  );
  const groupById = useMemo(
    () => new Map(groups.map((group) => [group.id, group])),
    [groups],
  );
  const placementById = useMemo(
    () =>
      new Map(pattern.placements.map((placement) => [placement.id, placement])),
    [pattern.placements],
  );
  const gripPlacementIds = useMemo(() => {
    const idsByGrip = new Map<string, string[]>();
    for (const placement of pattern.placements) {
      if (placement.gripId === null || !gripById.has(placement.gripId))
        continue;
      const ids = idsByGrip.get(placement.gripId) ?? [];
      ids.push(placement.id);
      idsByGrip.set(placement.gripId, ids);
    }
    return idsByGrip;
  }, [gripById, pattern.placements]);
  const selectionUnit = (placementId: string): readonly string[] => {
    const placement = placementById.get(placementId);
    if (!placement?.gripId) return [placementId];
    return gripPlacementIds.get(placement.gripId) ?? [placementId];
  };
  const invalidIds = new Set(invalidPlacementIds ?? []);
  const dangerousGoodsFaceTurns = dangerousGoodsFaceTurnsOf(project.package);

  // Grip selection: the first click picks the whole grip, a click on a package
  // of the grip that is already selected narrows the selection to it.
  const clickSelection = (placementId: string): Set<string> => {
    const unit = selectionUnit(placementId);
    const unitIsSelection =
      interactionMode === "select" &&
      unit.length > 1 &&
      selectedPlacementIds.size === unit.length &&
      unit.every((id) => selectedPlacementIds.has(id));
    return new Set(unitIsSelection ? [placementId] : unit);
  };
  // Grip selection: modifier clicks add whole grips, but once a grip is
  // (partly) selected they toggle its single packages.
  const toggledSelection = (placementId: string): Set<string> => {
    const unit = selectionUnit(placementId);
    const touched =
      interactionMode === "select" &&
      unit.some((id) => selectedPlacementIds.has(id));
    return toggleSelectionUnit(
      selectedPlacementIds,
      touched ? [placementId] : unit,
    );
  };

  const pointFromClient = (clientX: number, clientY: number) => {
    const bounds = svgRef.current?.getBoundingClientRect();
    if (!bounds || bounds.width <= 0 || bounds.height <= 0) return null;
    return {
      x: envelope.minX + ((clientX - bounds.left) / bounds.width) * width,
      y: envelope.maxY - ((clientY - bounds.top) / bounds.height) * height,
    };
  };

  const capture = (
    event: ReactPointerEvent<SVGSVGElement | SVGRectElement>,
  ) => {
    event.currentTarget.setPointerCapture?.(event.pointerId);
  };

  const startBackground = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (event.target !== event.currentTarget) return;
    const point = pointFromClient(event.clientX, event.clientY);
    if (!point) return;
    if (!event.shiftKey) {
      onSelectionChange(new Set());
      return;
    }
    capture(event);
    setPointer({
      kind: "marquee",
      pointerId: event.pointerId,
      start: point,
      current: point,
    });
  };

  const startPlacement = (
    event: ReactPointerEvent<SVGRectElement>,
    placementId: string,
  ) => {
    event.stopPropagation();
    if (event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (interactionMode === "select") {
      onSelectionChange(clickSelection(placementId));
      return;
    }
    const unit = selectionUnit(placementId);
    // Second press on the same package within the double-click window flips
    // it right away, instead of waiting for the browser's late dblclick.
    const previous = lastPress.current;
    lastPress.current = {
      placementId,
      time: event.timeStamp,
      x: event.clientX,
      y: event.clientY,
    };
    if (
      onFlipPlacements &&
      previous &&
      unit.includes(previous.placementId) &&
      event.timeStamp - previous.time <= DOUBLE_PRESS_MS &&
      Math.hypot(event.clientX - previous.x, event.clientY - previous.y) <=
        DOUBLE_PRESS_DISTANCE_PX
    ) {
      lastPress.current = null;
      setPointer(null);
      onFlipPlacements(unit);
      return;
    }
    const unitSelected = unit.every((id) => selectedPlacementIds.has(id));
    const selection = unitSelected
      ? new Set(selectedPlacementIds)
      : new Set(unit);
    if (!unitSelected) onSelectionChange(selection);
    const point = pointFromClient(event.clientX, event.clientY);
    if (!point) return;
    capture(event);
    setPointer({
      kind: "drag",
      startClient: { x: event.clientX, y: event.clientY },
      moved: false,
      pointerId: event.pointerId,
      start: point,
      current: point,
      placementIds: [...selection],
      resolved: { x: 0, y: 0 },
      target: { x: 0, y: 0 },
      committable: { x: 0, y: 0 },
      collision: createDragCollisionContext(project, pattern, [...selection]),
    });
  };

  const clickPlacement = (
    event: ReactMouseEvent<SVGRectElement>,
    placementId: string,
  ) => {
    if (!event.ctrlKey && !event.metaKey && !event.shiftKey) return;
    event.stopPropagation();
    onSelectionChange(toggledSelection(placementId));
  };

  const updatePointer = (
    event: ReactPointerEvent<SVGSVGElement | SVGRectElement>,
  ) => {
    if (!pointer || pointer.pointerId !== event.pointerId) return;
    const point = pointFromClient(event.clientX, event.clientY);
    if (!point) return;
    setPointer((current) => {
      if (!current) return null;
      if (current.kind === "marquee") return { ...current, current: point };
      const moved =
        current.moved ||
        Math.hypot(
          event.clientX - current.startClient.x,
          event.clientY - current.startClient.y,
        ) >= 4;
      if (!moved) return { ...current, current: point };
      const target = {
        x: point.x - current.start.x,
        y: point.y - current.start.y,
      };
      if (
        current.moved &&
        target.x === current.target.x &&
        target.y === current.target.y
      ) {
        return current;
      }
      return {
        ...current,
        current: point,
        moved,
        ...advanceDrag(current, target),
      };
    });
  };

  const finishPointer = (
    event: ReactPointerEvent<SVGSVGElement | SVGRectElement>,
  ) => {
    if (!pointer || pointer.pointerId !== event.pointerId) return;
    const point =
      pointFromClient(event.clientX, event.clientY) ?? pointer.current;
    if (pointer.kind === "marquee") {
      const selected = placementIdsInMarquee(
        project,
        pattern,
        pointer.start,
        point,
      );
      onSelectionChange(
        new Set([
          ...selectedPlacementIds,
          ...selected.flatMap((placementId) => selectionUnit(placementId)),
        ]),
      );
    } else if (
      interactionMode === "edit" &&
      (pointer.moved ||
        Math.hypot(
          event.clientX - pointer.startClient.x,
          event.clientY - pointer.startClient.y,
        ) >= 4)
    ) {
      const deltaMm = advanceDrag(pointer, {
        x: point.x - pointer.start.x,
        y: point.y - pointer.start.y,
      }).committable;
      if (deltaMm.x !== 0 || deltaMm.y !== 0) {
        onMoveSelection(deltaMm, pointer.placementIds);
      }
    }
    setPointer(null);
  };

  const handleKeyDown = (event: ReactKeyboardEvent<SVGSVGElement>) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === "Escape") {
      event.preventDefault();
      onSelectionChange(new Set());
      setPointer(null);
      return;
    }
    if (interactionMode === "select") return;
    if (event.key === "Delete" || event.key === "Backspace") {
      if (selectedPlacementIds.size === 0) return;
      event.preventDefault();
      onDeleteSelection();
      return;
    }
    if (event.key.toLocaleLowerCase() === "r") {
      if (selectedPlacementIds.size === 0) return;
      event.preventDefault();
      onRotateSelection();
      return;
    }
    const movement =
      event.key === "ArrowLeft"
        ? { x: -1, y: 0 }
        : event.key === "ArrowRight"
          ? { x: 1, y: 0 }
          : event.key === "ArrowUp"
            ? { x: 0, y: 1 }
            : event.key === "ArrowDown"
              ? { x: 0, y: -1 }
              : null;
    if (!movement || selectedPlacementIds.size === 0) return;
    event.preventDefault();
    const step = event.shiftKey ? coarseStepMm : fineStepMm;
    onNudgeSelection({ x: movement.x * step, y: movement.y * step });
  };

  const dragDelta =
    pointer?.kind === "drag" && pointer.moved
      ? // Preview exactly what release will commit.
        pointer.committable
      : { x: 0, y: 0 };
  const draggingIds = new Set(
    pointer?.kind === "drag" ? pointer.placementIds : [],
  );
  const marquee =
    pointer?.kind === "marquee"
      ? {
          x: Math.min(pointer.start.x, pointer.current.x),
          y: canvasMaxY - Math.max(pointer.start.y, pointer.current.y),
          width: Math.abs(pointer.current.x - pointer.start.x),
          height: Math.abs(pointer.current.y - pointer.start.y),
        }
      : null;

  return (
    <div className="ed-canvas">
      <p className="sr-only" id="project-pattern-editor-instructions">
        {t("editor.canvas.instructions1")}
        {interactionMode === "edit"
          ? t("editor.canvas.instructionsEdit")
          : t("editor.canvas.instructionsSelect")}
        {t("editor.canvas.instructionsEscape")}
      </p>
      <div
        className="ed-canvas-wrap"
        style={{
          ["--ed-aspect" as string]: `${Math.max(width, 1) / Math.max(height, 1)}`,
        }}
      >
        <svg
          ref={svgRef}
          viewBox={`${envelope.minX} ${envelope.minY} ${width} ${height}`}
          preserveAspectRatio="xMidYMid meet"
          role="application"
          aria-label={t("editor.canvas.topView", {
            name: pattern.name,
            mode:
              interactionMode === "select"
                ? t("editor.canvas.modeSelect")
                : t("editor.canvas.modeEdit"),
          })}
          aria-describedby="project-pattern-editor-instructions"
          tabIndex={0}
          data-testid="project-pattern-canvas"
          className="focus-visible:outline-focus block h-auto w-full touch-none focus-visible:outline-2 focus-visible:outline-offset-[-2px]"
          style={{
            aspectRatio: `${Math.max(width, 1)} / ${Math.max(height, 1)}`,
          }}
          onKeyDown={handleKeyDown}
          onPointerDown={startBackground}
          onPointerMove={updatePointer}
          onPointerUp={finishPointer}
          onPointerCancel={() => setPointer(null)}
        >
          <defs>
            <marker
              id={deltaArrowMarkerId}
              viewBox="0 0 8 8"
              refX={7}
              refY={4}
              markerWidth={4}
              markerHeight={4}
              orient="auto-start-reverse"
            >
              <path d="M 0 0 L 8 4 L 0 8 z" fill="var(--brand)" />
            </marker>
          </defs>
          <rect
            x={envelope.minX}
            y={envelope.minY}
            width={width}
            height={height}
            fill="var(--canvas)"
            stroke="var(--line)"
            strokeWidth={1}
            vectorEffect="non-scaling-stroke"
            pointerEvents="none"
          />
          {project.pallet ? (
            <rect
              x={0}
              y={canvasMaxY - project.pallet.dimensionsMm.width}
              width={project.pallet.dimensionsMm.length}
              height={project.pallet.dimensionsMm.width}
              fill="none"
              stroke="var(--ink)"
              strokeWidth={2}
              vectorEffect="non-scaling-stroke"
              pointerEvents="none"
            />
          ) : null}
          <g opacity={0.35} pointerEvents="none" aria-hidden="true">
            {Array.from({ length: 9 }, (_, index) => {
              const x = envelope.minX + (width * index) / 8;
              const y = envelope.minY + (height * index) / 8;
              return (
                <g key={index}>
                  <line
                    x1={x}
                    y1={envelope.minY}
                    x2={x}
                    y2={envelope.maxY}
                    stroke="var(--line)"
                    strokeWidth={1}
                    vectorEffect="non-scaling-stroke"
                  />
                  <line
                    x1={envelope.minX}
                    y1={y}
                    x2={envelope.maxX}
                    y2={y}
                    stroke="var(--line)"
                    strokeWidth={1}
                    vectorEffect="non-scaling-stroke"
                  />
                </g>
              );
            })}
          </g>

          {pattern.placements.map((placement) => {
            const isSelected = selectedPlacementIds.has(placement.id);
            const isInvalid = invalidIds.has(placement.id);
            const dragged = draggingIds.has(placement.id);
            const previewPlacement = dragged
              ? {
                  ...placement,
                  positionMm: {
                    x: placement.positionMm.x + dragDelta.x,
                    y: placement.positionMm.y + dragDelta.y,
                  },
                }
              : placement;
            const bounds = placementRectangleBounds(
              previewPlacement,
              project.package.dimensionsMm,
            );
            const x = bounds.minX;
            const y = canvasMaxY - bounds.maxY;
            const rectWidth = bounds.maxX - bounds.minX;
            const rectHeight = bounds.maxY - bounds.minY;
            const group = groupByPlacementId.get(placement.id);
            const grip = placement.gripId
              ? gripById.get(placement.gripId)
              : null;
            const path = blueLinePath(
              grip ? parseBlueLine(grip.dx, grip.dy) : placement.labelSide,
              x + rectWidth / 2,
              y + rectHeight / 2,
              rectWidth,
              rectHeight,
            );
            const footprint = {
              left: x,
              right: x + rectWidth,
              top: y,
              bottom: y + rectHeight,
            };
            const labelTag = labelTagRect(placement.labelSide, footprint);
            const hazardSides = dangerousGoodsFaceTurns
              ? dangerousGoodsSidesForLabel(
                  placement.labelSide,
                  dangerousGoodsFaceTurns,
                )
              : [];
            return (
              <g key={placement.id} data-placement-id={placement.id}>
                <rect
                  x={x}
                  y={y}
                  width={rectWidth}
                  height={rectHeight}
                  rx={3}
                  role="button"
                  tabIndex={0}
                  aria-pressed={isSelected}
                  aria-label={t(
                    group
                      ? "editor.canvas.packageLabel"
                      : "editor.canvas.packageLabelUngrouped",
                    {
                      n: placement.sequence + 1,
                      x: placement.positionMm.x,
                      y: placement.positionMm.y,
                      grip: group ? group.orderIndex + 1 : "",
                    },
                  )}
                  fill={isSelected ? "var(--plan-fill)" : "var(--surface)"}
                  stroke={
                    isInvalid
                      ? "var(--danger)"
                      : isSelected
                        ? "var(--brand)"
                        : "var(--plan-stroke)"
                  }
                  strokeWidth={isSelected || isInvalid ? 3 : 1.5}
                  data-invalid={isInvalid ? "true" : undefined}
                  vectorEffect="non-scaling-stroke"
                  className={`focus-visible:stroke-brand focus:outline-none ${interactionMode === "select" ? "cursor-pointer" : "cursor-grab active:cursor-grabbing"}`}
                  onPointerDown={(event) => startPlacement(event, placement.id)}
                  onClick={(event) => clickPlacement(event, placement.id)}
                  onPointerMove={updatePointer}
                  onPointerUp={finishPointer}
                  onPointerCancel={() => setPointer(null)}
                  onKeyDown={(event) => {
                    if (event.key !== "Enter" && event.key !== " ") return;
                    event.preventDefault();
                    onSelectionChange(clickSelection(placement.id));
                  }}
                >
                  <title>
                    {`Package ${placement.sequence + 1}; ${placement.positionMm.x}, ${placement.positionMm.y} mm; ${placement.rotation}°${group ? `; grip G${group.orderIndex + 1}` : "; ungrouped"}`}
                  </title>
                </rect>
                {labelTag ? (
                  <rect
                    data-testid={`label-tag-${placement.id}`}
                    x={labelTag.x}
                    y={labelTag.y}
                    width={labelTag.width}
                    height={labelTag.height}
                    rx={2}
                    fill="var(--measure)"
                    fillOpacity={0.35}
                    stroke="var(--measure)"
                    strokeWidth={1}
                    vectorEffect="non-scaling-stroke"
                    pointerEvents="none"
                  />
                ) : null}
                {hazardSides.map((side) => (
                  <path
                    key={side}
                    data-testid={`dangerous-goods-${placement.id}-${side}`}
                    d={dangerousGoodsMarkerPath(side, footprint)}
                    fill="#e8590c"
                    pointerEvents="none"
                  />
                ))}
                {path ? (
                  <path
                    d={path}
                    fill="none"
                    stroke="var(--measure)"
                    strokeWidth={3}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    vectorEffect="non-scaling-stroke"
                    pointerEvents="none"
                  />
                ) : null}
                {!grip ? (
                  <text
                    x={x + rectWidth / 2}
                    y={y + rectHeight / 2}
                    textAnchor="middle"
                    dominantBaseline="middle"
                    fill="var(--ink)"
                    fontSize={Math.max(
                      11,
                      Math.min(rectWidth, rectHeight) * 0.2,
                    )}
                    fontFamily="ui-monospace, monospace"
                    pointerEvents="none"
                  >
                    #{placement.sequence + 1}
                  </text>
                ) : null}
              </g>
            );
          })}

          {pattern.grips.map((grip, gripIndex) => {
            const placementIds = gripPlacementIds.get(grip.id) ?? [];
            const placements = placementIds.flatMap((placementId) => {
              const placement = placementById.get(placementId);
              return placement ? [placement] : [];
            });
            if (placements.length === 0) return null;

            const isDragging = placementIds.every((placementId) =>
              draggingIds.has(placementId),
            );
            const footprints = placements.map((placement) => {
              const previewPlacement = isDragging
                ? {
                    ...placement,
                    positionMm: {
                      x: placement.positionMm.x + dragDelta.x,
                      y: placement.positionMm.y + dragDelta.y,
                    },
                  }
                : placement;
              const bounds = placementRectangleBounds(
                previewPlacement,
                project.package.dimensionsMm,
              );
              return {
                left: bounds.minX,
                right: bounds.maxX,
                top: canvasMaxY - bounds.maxY,
                bottom: canvasMaxY - bounds.minY,
              };
            });
            const center = {
              x: grip.x + (isDragging ? dragDelta.x : 0),
              y: canvasMaxY - grip.y + (isDragging ? -dragDelta.y : 0),
            };
            const deltaArrow = gripDeltaArrow(center, grip, footprints);
            const firstFootprint = footprints[0]!;
            const orderIndex = groupById.get(grip.id)?.orderIndex;
            const executionPosition =
              orderIndex !== undefined && orderIndex >= 0
                ? orderIndex + 1
                : gripIndex + 1;
            const isSelected = placementIds.some((placementId) =>
              selectedPlacementIds.has(placementId),
            );

            const outline = {
              left: Math.min(...footprints.map(({ left }) => left)),
              right: Math.max(...footprints.map(({ right }) => right)),
              top: Math.min(...footprints.map(({ top }) => top)),
              bottom: Math.max(...footprints.map(({ bottom }) => bottom)),
            };

            return (
              <g key={`grip-overlay-${grip.id}`} pointerEvents="none">
                {placements.length > 1 || isSelected ? (
                  <rect
                    data-testid={`grip-outline-${grip.id}`}
                    data-selected={isSelected ? "true" : undefined}
                    x={outline.left}
                    y={outline.top}
                    width={outline.right - outline.left}
                    height={outline.bottom - outline.top}
                    rx={6}
                    fill="none"
                    stroke="var(--brand)"
                    strokeWidth={isSelected ? 2.5 : 1.5}
                    strokeDasharray={isSelected ? undefined : "6 4"}
                    opacity={isSelected ? 0.9 : 0.5}
                    vectorEffect="non-scaling-stroke"
                  />
                ) : null}
                {deltaArrow ? (
                  <g data-testid={`grip-delta-${grip.id}`} aria-hidden="true">
                    <line
                      x1={deltaArrow.centerX}
                      y1={deltaArrow.centerY}
                      x2={deltaArrow.endX}
                      y2={deltaArrow.endY}
                      stroke="var(--brand)"
                      strokeWidth={isSelected ? 5 : 2.5}
                      strokeLinecap="round"
                      markerEnd={`url(#${deltaArrowMarkerId})`}
                      vectorEffect="non-scaling-stroke"
                      opacity={isSelected ? 1 : 0.55}
                    />
                    <circle
                      cx={deltaArrow.centerX}
                      cy={deltaArrow.centerY}
                      r={isSelected ? 6 : 4}
                      fill="var(--brand)"
                      opacity={isSelected ? 1 : 0.55}
                      vectorEffect="non-scaling-stroke"
                    />
                    {isSelected ? (
                      <text
                        x={deltaArrow.labelX}
                        y={deltaArrow.labelY}
                        textAnchor="middle"
                        dominantBaseline="middle"
                        fill="var(--ink)"
                        stroke="var(--canvas)"
                        strokeWidth={5}
                        paintOrder="stroke"
                        fontSize={17}
                        fontWeight={700}
                        fontFamily="ui-monospace, monospace"
                      >
                        Δx {grip.dx} / Δy {grip.dy}
                      </text>
                    ) : null}
                  </g>
                ) : null}
                <text
                  data-testid={`grip-label-${grip.id}`}
                  x={(firstFootprint.left + firstFootprint.right) / 2}
                  y={(firstFootprint.top + firstFootprint.bottom) / 2}
                  textAnchor="middle"
                  dominantBaseline="middle"
                  fill="var(--ink)"
                  fontSize={Math.max(
                    11,
                    Math.min(
                      firstFootprint.right - firstFootprint.left,
                      firstFootprint.bottom - firstFootprint.top,
                    ) * 0.2,
                  )}
                  fontFamily="ui-monospace, monospace"
                >
                  G{executionPosition}
                </text>
              </g>
            );
          })}

          {marquee ? (
            <rect
              data-testid="selection-marquee"
              x={marquee.x}
              y={marquee.y}
              width={marquee.width}
              height={marquee.height}
              fill="var(--brand)"
              fillOpacity={0.12}
              stroke="var(--brand)"
              strokeWidth={1.5}
              vectorEffect="non-scaling-stroke"
              pointerEvents="none"
            />
          ) : null}
        </svg>
      </div>
      <p className="sr-only" role="status" aria-live="polite">
        {selectedPlacementIds.size} package
        {selectedPlacementIds.size === 1 ? "" : "s"} selected.
      </p>
    </div>
  );
}

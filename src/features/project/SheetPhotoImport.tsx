"use client";

import { useEffect, useRef, useState } from "react";
import { useT } from "~/i18n";
import type { SheetIssue } from "~/domain/sheetExtraction";
import { requestSheetExtraction } from "~/features/project/sheetImport";
import { DocumentCamera } from "~/features/project/DocumentCamera";
import { liveCameraSupported } from "~/features/project/documentCameraModel";
import type { SheetExtractionResult } from "~/lib/sheetExtraction/ollamaSheetExtractor";
import { sendSheetDraft } from "~/features/project/sheetDraftsModel";

export type SheetPhotoImportProps = {
  disabled?: boolean;
  onBusyChange?: (busy: boolean) => void;
  onExtracted: (result: SheetExtractionResult) => void;
  /** Signed in on the server: offer "An meinen Computer senden" (ADR 0014). */
  phoneFetch?: typeof fetch;
};

type SendState = "idle" | "sending" | "sent" | "failed" | "session-lost";

const severityClass: Record<SheetIssue["severity"], string> = {
  error: "text-danger",
  warning: "text-ink",
  info: "text-muted",
};

const severityLabelKey = {
  error: "projectForm.sheetSeverityError",
  warning: "projectForm.sheetSeverityWarning",
  info: "projectForm.sheetSeverityInfo",
} as const satisfies Record<SheetIssue["severity"], string>;

function dims(
  value: { length: number; width: number; height?: number } | null,
) {
  if (!value) return "—";
  return [value.length, value.width, value.height]
    .filter((part) => part !== undefined && part > 0)
    .join(" × ");
}

/**
 * Reads a photographed pallet sheet with the local model and hands the result
 * to the form. Every value stays editable; issues tell the user what to verify.
 */
export function SheetPhotoImport({
  disabled = false,
  onBusyChange,
  onExtracted,
  phoneFetch,
}: SheetPhotoImportProps) {
  const t = useT();
  // Two inputs: `capture` forces the phone camera and skips the gallery,
  // so the library picker needs an input without it.
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const libraryInputRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<SheetExtractionResult | null>(null);
  const [sendState, setSendState] = useState<SendState>("idle");

  useEffect(
    () => () => {
      abortRef.current?.abort();
    },
    [],
  );
  useEffect(
    () => () => {
      if (photoUrl) URL.revokeObjectURL(photoUrl);
    },
    [photoUrl],
  );

  const setBusyState = (next: boolean) => {
    setBusy(next);
    onBusyChange?.(next);
  };

  const read = async (file: File) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setPhotoUrl(URL.createObjectURL(file));
    setError(null);
    setResult(null);
    setSendState("idle");
    setBusyState(true);
    try {
      const extracted = await requestSheetExtraction(
        file,
        controller.signal,
        t,
      );
      if (controller.signal.aborted) return;
      setResult(extracted);
      onExtracted(extracted);
    } catch (cause) {
      if (controller.signal.aborted) return;
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      if (abortRef.current === controller) setBusyState(false);
    }
  };

  const sheet = result?.sheet;

  const send = async () => {
    if (!result || !phoneFetch) return;
    const source = abortRef.current;
    setSendState("sending");
    const sent = await sendSheetDraft(phoneFetch, result.rawSheet);
    if (source !== abortRef.current || source?.signal.aborted) return;
    setSendState(sent.ok ? "sent" : sent.reason);
  };

  const busyLabel = t("projectForm.sheetReading");

  return (
    <fieldset className="border-line bg-surface grid gap-3 border p-4">
      <legend className="text-ink px-1 text-sm font-semibold">
        {t("projectForm.sheetLegend")}
      </legend>
      <div className="flex flex-wrap items-center gap-3">
        <input
          ref={cameraInputRef}
          type="file"
          accept="image/*"
          capture="environment"
          className="hidden"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) void read(file);
          }}
        />
        <input
          ref={libraryInputRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) void read(file);
          }}
        />
        <button
          type="button"
          disabled={disabled || busy}
          onClick={() => {
            // Live preview with the sheet outline where the browser allows it
            // (secure context); otherwise the phone's own camera app.
            if (liveCameraSupported()) setCameraOpen(true);
            else cameraInputRef.current?.click();
          }}
          className="ui-btn cursor-pointer px-3 py-2 text-sm disabled:cursor-wait disabled:opacity-50 md:hidden"
        >
          {busy
            ? busyLabel
            : photoUrl
              ? t("projectForm.sheetRetake")
              : t("projectForm.sheetTake")}
        </button>
        <button
          type="button"
          disabled={disabled || busy}
          onClick={() => libraryInputRef.current?.click()}
          className="ui-btn cursor-pointer px-3 py-2 text-sm disabled:cursor-wait disabled:opacity-50"
        >
          {busy ? busyLabel : t("projectForm.sheetGallery")}
        </button>
      </div>

      {cameraOpen ? (
        <DocumentCamera
          onCapture={(file) => {
            setCameraOpen(false);
            void read(file);
          }}
          onClose={() => setCameraOpen(false)}
          onFallback={() => {
            setCameraOpen(false);
            cameraInputRef.current?.click();
          }}
        />
      ) : null}

      {photoUrl || error ? (
        <div className="grid gap-3 sm:grid-cols-[160px_1fr]">
          {photoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element -- local object URL preview
            <img
              src={photoUrl}
              alt={t("projectForm.sheetPhotoAlt")}
              className="border-line max-h-56 w-full border object-contain"
            />
          ) : null}
          <div className="grid content-start gap-2 text-sm">
            {error ? (
              <div role="alert" className="text-danger">
                {error}
              </div>
            ) : null}
            {busy ? (
              <div className="text-muted">
                {t("projectForm.sheetReadingHint")}
              </div>
            ) : null}
            {sheet && result ? (
              <>
                <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs">
                  <dt className="text-muted">
                    {t("projectForm.sheetProduct")}
                  </dt>
                  <dd>
                    {[sheet.productName, sheet.productNumber, sheet.cartonId]
                      .filter(Boolean)
                      .join(" · ") || "—"}
                  </dd>
                  <dt className="text-muted">{t("projectForm.sheetCarton")}</dt>
                  <dd>{dims(sheet.cartonMm)} mm</dd>
                  <dt className="text-muted">{t("projectForm.sheetBlock")}</dt>
                  <dd>{dims(sheet.blockMm)} mm</dd>
                  <dt className="text-muted">{t("projectForm.sheetPallet")}</dt>
                  <dd>{dims(sheet.palletMm)} mm</dd>
                  <dt className="text-muted">{t("projectForm.sheetLayers")}</dt>
                  <dd>
                    {t("projectForm.sheetLayerSummary", {
                      perLayer: sheet.cartonsPerLayer ?? "?",
                      layers: sheet.layers ?? "?",
                      total: sheet.cartonsPerPallet ?? "?",
                    })}
                  </dd>
                </dl>
                {result.issues.length > 0 ? (
                  <ul className="grid gap-0.5 text-xs">
                    {result.issues.map((issue, index) => (
                      <li key={index} className={severityClass[issue.severity]}>
                        <span className="font-semibold">
                          {t(severityLabelKey[issue.severity])}:
                        </span>{" "}
                        {issue.message}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <div className="text-ok text-xs">
                    {t("projectForm.sheetAllChecksPassed")}
                  </div>
                )}
                <div className="text-muted text-[11px]">
                  {result.fallback ? `${result.fallback.fastModel} → ` : ""}
                  {result.model} · {(result.durationMs / 1000).toFixed(1)} s
                  {result.attempts > 1
                    ? ` · ${t("projectForm.sheetAttempts", { count: result.attempts })}`
                    : ""}
                </div>
                {phoneFetch ? (
                  <div className="grid gap-1 md:hidden">
                    <button
                      type="button"
                      disabled={sendState === "sending" || sendState === "sent"}
                      onClick={() => void send()}
                      className="ui-btn cursor-pointer justify-self-start px-3 py-2 text-sm disabled:cursor-default disabled:opacity-50"
                    >
                      {sendState === "sending"
                        ? t("projectForm.sheetSending")
                        : t("projectForm.sheetSendToComputer")}
                    </button>
                    {sendState === "sent" ? (
                      <div role="status" className="text-ok text-xs">
                        {t("projectForm.sheetSent")}
                      </div>
                    ) : sendState === "failed" ||
                      sendState === "session-lost" ? (
                      <div role="alert" className="text-danger text-xs">
                        {t(
                          sendState === "failed"
                            ? "projectForm.sheetSendFailed"
                            : "projectForm.sheetSendSignIn",
                        )}
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </>
            ) : null}
          </div>
        </div>
      ) : null}
    </fieldset>
  );
}

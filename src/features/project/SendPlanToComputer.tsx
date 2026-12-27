"use client";

import { useState } from "react";

import { useT } from "~/i18n";
import {
  sendPlanToComputer,
  type SentPlanFailure,
} from "~/features/project/sentPlansModel";

type SendState = "idle" | "sending" | "sent" | SentPlanFailure;

const FAILURE_TEXT = {
  "session-lost": "planningCase.sendSignIn",
  "not-saved": "planningCase.sendNotSaved",
  failed: "planningCase.sendFailed",
} as const;

/**
 * "An meinen Computer senden" for a finished plan saved on the server
 * (ADR 0014). Shown on phone widths only (below `md`); the computer
 * downloads the `.rob` from "Pläne → Vom Handy".
 */
export function SendPlanToComputer({
  projectId,
  fetchImpl,
  disabled,
}: {
  projectId: string;
  fetchImpl: typeof fetch;
  disabled: boolean;
}) {
  const t = useT();
  const [state, setState] = useState<SendState>("idle");

  const send = async () => {
    setState("sending");
    const result = await sendPlanToComputer(fetchImpl, projectId);
    setState(result.ok ? "sent" : result.reason);
  };

  return (
    <div className="grid gap-1 md:hidden">
      <button
        type="button"
        className="ui-btn cursor-pointer disabled:cursor-default disabled:opacity-50"
        title={disabled ? t("project.final.saveFirst") : undefined}
        disabled={disabled || state === "sending"}
        onClick={() => void send()}
      >
        {state === "sending"
          ? t("planningCase.sendingToComputer")
          : t("planningCase.sendToComputer")}
      </button>
      {state === "sent" ? (
        <div role="status" className="text-ok text-xs">
          {t("planningCase.sentToComputer")}
        </div>
      ) : state !== "idle" && state !== "sending" ? (
        <div role="alert" className="text-danger text-xs">
          {t(FAILURE_TEXT[state])}
        </div>
      ) : null}
    </div>
  );
}

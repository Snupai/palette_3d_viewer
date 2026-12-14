"use client";

import { useEffect, useRef, useState } from "react";

/** Typing pause after which a draft is committed without leaving the field. */
export const DRAFT_COMMIT_DELAY_MS = 600;

/**
 * Input that keeps the raw draft string locally and commits it on blur, on
 * Enter, after a typing pause, and when the field unmounts — not on every
 * keystroke, because every committed robotics setting re-derives the cycles.
 * Values changed from outside replace the draft.
 */
export function DraftField({
  label,
  value,
  onChange,
  type = "text",
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  type?: "text" | "number";
}) {
  const [draft, setDraft] = useState(value);
  const committed = useRef(value);
  const pending = useRef<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onChangeRef = useRef(onChange);
  useEffect(() => {
    onChangeRef.current = onChange;
  });

  useEffect(() => {
    if (value === committed.current) return;
    committed.current = value;
    pending.current = null;
    setDraft(value);
  }, [value]);

  const commit = () => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
    const next = pending.current;
    pending.current = null;
    if (next === null || next === committed.current) return;
    committed.current = next;
    onChangeRef.current(next);
  };
  const commitRef = useRef(commit);
  useEffect(() => {
    commitRef.current = commit;
  });
  // Closing the workspace mid-typing must not lose the draft.
  useEffect(() => () => commitRef.current(), []);

  return (
    <label className="ed-field">
      {label}
      <input
        type={type}
        {...(type === "number" ? { step: "any" } : {})}
        value={draft}
        onChange={(event) => {
          const next = event.target.value;
          setDraft(next);
          pending.current = next;
          if (timer.current !== null) clearTimeout(timer.current);
          timer.current = setTimeout(commit, DRAFT_COMMIT_DELAY_MS);
        }}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === "Enter") commit();
        }}
        className="ui-input"
      />
    </label>
  );
}

/** Number input that keeps the raw draft string (settings store strings). */
export function NumericDraftField(props: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return <DraftField {...props} type="number" />;
}

import { randomUUID } from "node:crypto";
import { and, desc, eq, lt } from "drizzle-orm";
import { z } from "zod";

import {
  rawPalletSheetSchema,
  validatePalletSheet,
  type PalletSheet,
  type SheetIssue,
} from "~/domain/sheetExtraction";
import type { PlannerDatabase } from "~/server/db/database";
import { sheetDrafts, users } from "~/server/db/schema";

/** A draft nobody picked up is dropped after this long (ADR 0014). */
export const SHEET_DRAFT_TTL_MS = 7 * 24 * 60 * 60 * 1000;
/** Per user; the oldest beyond this are dropped on insert. */
export const MAX_SHEET_DRAFTS_PER_USER = 20;
/** A read sheet is a few hundred bytes of JSON. */
export const MAX_SHEET_DRAFT_BODY_BYTES = 16 * 1024;

/**
 * `{ sheet }` as the photo import read it. The server parses it as leniently
 * as a model answer and validates it again, so it never stores a client's
 * claim about issues or an unchecked shape.
 */
export const sheetDraftSubmissionSchema = z.object({
  sheet: rawPalletSheetSchema,
});

export type SheetDraft = {
  id: string;
  sheet: PalletSheet;
  issues: SheetIssue[];
  createdAt: Date;
};

function expiredBefore(now: Date): Date {
  return new Date(now.getTime() - SHEET_DRAFT_TTL_MS);
}

function toDraft(row: { id: string; sheet: unknown; createdAt: Date }) {
  // Re-validated on read, so newer validation rules also apply to old drafts.
  const parsed = rawPalletSheetSchema.safeParse(row.sheet);
  if (!parsed.success) return null;
  const { sheet, issues } = validatePalletSheet(parsed.data);
  return { id: row.id, sheet, issues, createdAt: row.createdAt };
}

export async function addSheetDraft(
  db: PlannerDatabase,
  userId: string,
  input: z.output<typeof sheetDraftSubmissionSchema>,
  now: Date,
): Promise<SheetDraft> {
  const id = randomUUID();
  const { sheet, issues } = validatePalletSheet(input.sheet);
  await db.transaction(async (tx) => {
    // Two sends at the limit must see each other's inserted draft.
    await tx
      .select({ id: users.id })
      .from(users)
      .where(eq(users.id, userId))
      .for("update");
    await tx
      .delete(sheetDrafts)
      .where(
        and(
          eq(sheetDrafts.userId, userId),
          lt(sheetDrafts.createdAt, expiredBefore(now)),
        ),
      );
    await tx
      .insert(sheetDrafts)
      .values({ id, userId, sheet: input.sheet, createdAt: now });
    const overflow = await tx
      .select({ id: sheetDrafts.id })
      .from(sheetDrafts)
      .where(eq(sheetDrafts.userId, userId))
      .orderBy(desc(sheetDrafts.createdAt), desc(sheetDrafts.id))
      .offset(MAX_SHEET_DRAFTS_PER_USER);
    for (const row of overflow) {
      await tx.delete(sheetDrafts).where(eq(sheetDrafts.id, row.id));
    }
  });
  return { id, sheet, issues, createdAt: now };
}

/** The user's unexpired drafts, newest first. Drops their expired ones. */
export async function listSheetDrafts(
  db: PlannerDatabase,
  userId: string,
  now: Date,
): Promise<SheetDraft[]> {
  await db
    .delete(sheetDrafts)
    .where(
      and(
        eq(sheetDrafts.userId, userId),
        lt(sheetDrafts.createdAt, expiredBefore(now)),
      ),
    );
  const rows = await db
    .select({
      id: sheetDrafts.id,
      sheet: sheetDrafts.sheet,
      createdAt: sheetDrafts.createdAt,
    })
    .from(sheetDrafts)
    .where(eq(sheetDrafts.userId, userId))
    .orderBy(desc(sheetDrafts.createdAt), desc(sheetDrafts.id));
  return rows.map(toDraft).filter((draft) => draft !== null);
}

/** Only the owner's draft; returns whether one was deleted. */
export async function deleteSheetDraft(
  db: PlannerDatabase,
  userId: string,
  id: string,
): Promise<boolean> {
  const deleted = await db
    .delete(sheetDrafts)
    .where(and(eq(sheetDrafts.id, id), eq(sheetDrafts.userId, userId)))
    .returning({ id: sheetDrafts.id });
  return deleted.length > 0;
}

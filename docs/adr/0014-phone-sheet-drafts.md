# Pallet sheets sent from the phone ("Vom Handy")

Status: accepted. Extends the server mode of [ADR 0009](0009-postgres-container.md)
and the accounts of [ADR 0005](0005-admin-initialization.md).

Planners photograph pallet sheets on the shop floor with a phone but build the
plan at a computer. In `server` storage mode, a signed-in user can send the
sheet read from a photo to their own account and take it over on another
device.

- On the phone, the photo import in "Neuer Plan" shows "An meinen Computer
  senden" once the sheet is read. `POST /api/sheet-drafts` stores `{ sheet }`
  in the `sheet_drafts` table for the session user.
- On the computer (not on phone widths, where the list would only echo the
  phone's own sends), the "Neuer Plan" form lists the user's drafts as
  "Vom Handy" (`GET /api/sheet-drafts`, refreshed every 15 s and when the tab
  becomes visible). "Übernehmen" fills the form like a local photo and deletes
  the draft (`DELETE /api/sheet-drafts/:id`); "Entfernen" only deletes it.

- A finished plan works the same way. On phone widths, the finished plan view
  shows "An meinen Computer senden" beside ".rob herunterladen" when the plan
  is saved on the server. `POST /api/sent-plans` stores `{ projectId }` in the
  `sent_plans` table for the session user. On the computer, "Pläne" lists
  them as "Vom Handy" on the start screen, in "Neuer Plan" and in "Pläne" (`GET /api/sent-plans`, same refresh) with
  ".rob herunterladen", "Öffnen" and "Entfernen" (`DELETE /api/sent-plans/:id`,
  which keeps the plan).

Decisions:

- **User-based, not device pairing.** A draft belongs to exactly one user and
  only that user lists or deletes it (other users get 404). Admins have no
  special access. Each inbox request includes the displayed account ID in
  `X-Planner-User-Id`. A missing ID or a mismatch with the authenticated
  session returns 401, including after an account switch in another tab.
  Deleting the user cascades to their drafts.
- **No photo leaves the extraction.** Only the parsed fields (`RawPalletSheet`) are
  stored, so the rule "photos are not stored" still holds. The server parses
  the sheet leniently and validates it again (`validatePalletSheet`), and
  validates it again on every read; issues are never taken from the client.
- **Bounded.** JSON only (CSRF guard of `readJsonBody`), 16 KiB body cap; at
  most 20 drafts per user (oldest dropped on insert); drafts expire after
  7 days and are purged when the user lists or sends.
- **Hidden elsewhere.** In `local` mode, with AI features disabled, or without
  a session, the routes answer 404 / 401 and the form shows neither the button
  nor the list.

- **Shown where the computer starts.** The "Vom Handy" plan list appears on the
  start screen, in "Neuer Plan" and in "Pläne", so it is seen without
  searching.
- **Sent plans are pointers.** `sent_plans` holds only the plan id; the plan
  stays in `planner_records`. The server refuses ids with no stored, undeleted
  project (404), lists a plan sent twice once, and drops entries whose plan
  was deleted. Same limits as drafts (20 per user, 7 days, 1 KiB body); unlike
  drafts they do not need AI features.

Rejected: a QR code pairing a phone with an open form. It needs a second
token-based access path and an open computer; the account already identifies
the user on both devices.

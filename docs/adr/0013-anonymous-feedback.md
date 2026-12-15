# Anonymous feedback without sign-in

Status: accepted. Extends [ADR 0005](0005-admin-initialization.md) and the
server mode of [ADR 0009](0009-postgres-container.md).

Shop-floor users should be able to send feedback and feature requests from the
planner without an account. In `server` storage mode, `/feedback` offers a
short form (kind: idea / problem / other, message ≤ 4000 characters, optional
free-text contact ≤ 200). `POST /api/feedback` accepts it without a session and
stores it in the `feedback` table; only admins list (`GET /api/admin/feedback`)
and delete (`DELETE /api/admin/feedback/:id`) entries, in a section on `/admin`.

Privacy: nothing identifies the sender beyond what they type. No IP address,
session, user id or user agent is stored — only the message, kind, optional
contact, app version and UI language.

Abuse bounds, because the endpoint is unauthenticated:

- JSON only, 16 KiB body cap (the CSRF guard of `readJsonBody`).
- In-process fixed-window limit: 5 submissions per client address and 60 in
  total per 15 minutes; 429 with `Retry-After`. The address comes from the same
  trusted-proxy rule as login (`PALETTE_LOGIN_TRUST_PROXY`); without it every
  client shares the global bucket only.
- A hidden honeypot field; filled submissions are answered 201 and dropped.
- At most 5000 stored entries; the oldest are dropped on insert. This is a soft
  disk bound: concurrent inserts may briefly exceed it, the next insert trims
  the excess again.

In `local` mode there is no server database, so the route answers 404 and the
planner hides the link. Sending feedback elsewhere (mail, issue tracker) would
publish data to an external service and is deliberately not done.

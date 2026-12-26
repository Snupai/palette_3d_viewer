# Palletizing planning

Domain terms of the application for planning pallets and robot sequences.

## Language

**Werkskatalog**:
Shared collection of reusable pallet, gripper and palletizing station definitions (the "factory catalog").
_Avoid_: personal resource catalog

**Browserplan (browser-local plan)**:
A plan kept only in the current browser while using the server variant, available
for later explicit publication after sign-in.
_Avoid_: offline server plan, local-mode plan

**Synchronization (Synchronisation)**:
Explicitly publishing a Browserplan to the server or reconciling it with a
previously linked server plan, with a user decision on conflicting whole plans.
_Avoid_: automatic upload, field merge

**Import**:
A one-way transfer of an existing plan into another inventory; legacy local-mode
import keeps the local original, unlike Browserplan synchronization.
_Avoid_: synchronization (for legacy local-mode import)

**Vom Handy (from phone)**:
A pallet sheet read from a photo on one device and sent to the same user's
account, waiting to be taken over in "Neuer Plan" on another device. Only the
read values travel, never the photo; it expires after 7 days (ADR 0014).
A finished plan can be sent the same way; the computer lists it under
"Pläne → Vom Handy" to download its `.rob`.
_Avoid_: photo upload, sheet sync

**Gefahrgut (dangerous goods)**:
A package setting: the Gefahrgut label sits on chosen faces of the box (by
default the face opposite the product label). On every side of every layer at
least one outer package should show it; where none does, one grip at that edge
turns 180° in place. Product labels never become the minority on a side (half
and half is allowed). Sides that only show faces without either label (e.g.
box ends) cannot get it by turning and are flagged in the editor.
_Avoid_: hazard label side, reversed layer

**Max. packages per grip (Max. Pakete pro Griff)**:
A package setting that caps how many packages one grip may hold, on top of the
limit from the gripper length. Empty means only the gripper decides.
_Avoid_: grip size, multipick count

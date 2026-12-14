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

**Gefahrgut (dangerous goods)**:
A package setting: on each chosen pallet side (top view; all four by default)
of every layer one outer grip (one or more packages) is turned 180° so the
back of its packages — the face opposite the label — points outward, while
every other package keeps its label outward. Mirrored or rotated layers keep
the back sides on the chosen sides.
_Avoid_: hazard label side, reversed layer

**Max. packages per grip (Max. Pakete pro Griff)**:
A package setting that caps how many packages one grip may hold, on top of the
limit from the gripper length. Empty means only the gripper decides.
_Avoid_: grip size, multipick count

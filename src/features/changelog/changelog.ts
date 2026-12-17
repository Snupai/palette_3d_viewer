/**
 * Version history shown at `/changelog`. Newest release first; the first
 * entry is the current version and must match `version` in package.json.
 *
 * Releases before 0.10.0 were numbered retroactively by milestone from the
 * git history. Add a release here with every deployment that users notice.
 */

export type ChangeKind = "new" | "improved" | "fixed";

export type LocalizedText = { de: string; en: string };

export type ChangelogChange = LocalizedText & { kind: ChangeKind };

export type ChangelogRelease = {
  version: string;
  /** ISO date of the release (last day of the milestone). */
  date: string;
  title: LocalizedText;
  changes: readonly ChangelogChange[];
};

const change = (kind: ChangeKind, de: string, en: string): ChangelogChange => ({
  kind,
  de,
  en,
});

export const CHANGELOG: readonly ChangelogRelease[] = [
  {
    version: "0.11.2",
    date: "2026-12-17",
    title: {
      de: "Simulation dreht das Handgelenk wie die Steuerung",
      en: "Simulation turns the wrist like the controller",
    },
    changes: [
      change(
        "fixed",
        "Simulation und UR10e-Prüfung: Gelenkbewegungen (movej) nehmen wie die UR-Steuerung die nächstgelegene Lösung und drehen das Handgelenk um, wo die bisherige Armkonfiguration nicht mehr reicht; gerade Bewegungen (movel) bleiben in ihrer Konfiguration. Weit entfernte Ablagen werden dadurch erreichbar statt als nicht erreichbar gemeldet.",
        "Simulation and UR10e check: joint moves (movej) take the nearest solution like the UR controller and turn the wrist over where the current arm configuration runs out of reach; straight moves (movel) keep their configuration. Far places are now reachable instead of being reported unreachable.",
      ),
    ],
  },
  {
    version: "0.11.1",
    date: "2026-12-15",
    title: {
      de: "Simulation bleibt in der Armkonfiguration des Programms",
      en: "Simulation keeps the program's arm configuration",
    },
    changes: [
      change(
        "fixed",
        "Simulation: Ablagen, die der Roboter in der geteachten Armkonfiguration nicht erreicht, werden als nicht erreichbar angezeigt, statt den Arm in eine andere Armkonfiguration umzuklappen.",
        "Simulation: places the robot cannot reach in its taught arm configuration are shown as unreachable instead of flipping the arm into another configuration.",
      ),
    ],
  },
  {
    version: "0.11.0",
    date: "2026-12-15",
    title: {
      de: "Echtes UR-Programm in der Simulation und Feedback",
      en: "Real UR program in the simulation and feedback",
    },
    changes: [
      change(
        "new",
        "Simulation und UR10e-Prüfung geführter Pläne folgen dem Steuerungsprogramm der Zelle (Palette_test): geteachte Aufnahme- und Palettenpunkte, Home-Positionen, sichere Höhe, Hubregel und movel/movej je Schritt, gesteuert von den exportierten .rob-Griffen.",
        "The simulation and UR10e check of guided plans follow the cell's controller program (Palette_test): taught pick and pallet frames, home positions, safe height, lift rule and movel/movej per step, driven by the exported .rob grips.",
      ),
      change(
        "new",
        "Feedback und Wünsche ohne Anmeldung unter „Feedback“ senden; Admins lesen und löschen die Einträge in der Verwaltung.",
        "Send feedback and feature requests without signing in under “Feedback”; admins read and delete them in the admin area.",
      ),
      change(
        "fixed",
        "Simulation: Gelenkwinkel laufen wie an der Steuerung über die Bewegungen weiter, movej-Bewegungen enden genau auf den geteachten Home-Gelenken, Greifpause und Unerreichbar-Status bleiben erhalten.",
        "Simulation: joint angles carry over between moves like on the controller, movej moves end exactly on the taught home joints, the grip pause and unreachable status are kept.",
      ),
    ],
  },
  {
    version: "0.10.0",
    date: "2026-12-14",
    title: {
      de: "Gefahrgut, Griff-Limit und deutlich schneller",
      en: "Dangerous goods, grip limit and much faster",
    },
    changes: [
      change(
        "new",
        "Gefahrgut: Flächen mit Gefahrgut-Etikett am Paket wählen (Standard: gegenüber dem Etikett). Auf jeder Palettenseite jeder Lage zeigt ein äußeres Paket das Gefahrgut-Etikett; dafür dreht sich ein Griff an der Kante um 180°, die Produkt-Etiketten bleiben mindestens die Hälfte.",
        "Dangerous goods: pick the box faces carrying the dangerous goods label (default: opposite the label). On every pallet side of every layer an outer package shows it; a grip at that edge turns 180° and product labels stay at least half.",
      ),
      change(
        "new",
        "Gefahrgut: Seiten, die in keiner Lage ein Gefahrgut-Etikett zeigen können, wechseln lagenweise zwischen Etikett und Gefahrgut-Etikett.",
        "Dangerous goods: sides that cannot show it in any layer alternate between label and dangerous goods label from layer to layer.",
      ),
      change(
        "new",
        "Etiketten auf jeder Lage in der 3D-Ansicht und den Lagenvorschauen, Gefahrgut-Etiketten als orange Raute; im Muster-Editor als Markierung im Paket.",
        "Labels on every layer in the 3D view and layer previews, dangerous goods labels as an orange diamond; in the pattern editor as a marker inside the package.",
      ),
      change(
        "new",
        "Max. Pakete pro Griff: als Projektangabe und direkt in der Planübersicht eines fertigen Plans änderbar; die Griffe werden neu gebildet, die Pakete bleiben liegen.",
        "Max. packages per grip: set in the plan details and changeable on a finished plan's overview; grips are rebuilt, packages stay in place.",
      ),
      change(
        "new",
        "Muster-Editor: Doppelklick dreht ein Paket bzw. seinen Griff um 180° (Etikett umkehren), ohne die Anfahrtsrichtung zu ändern.",
        "Pattern editor: double-click turns a package or its grip 180° (flips the label) without changing the place approach.",
      ),
      change(
        "new",
        "Versionsverlauf unter „Versionen“.",
        "Version history under “Versions”.",
      ),
      change(
        "improved",
        "UR10e-Kinematik bis zu 80× schneller und im Hintergrund berechnet: Robotik, Simulation und Bericht frieren nicht mehr ein, der .rob-Download ist sofort da.",
        "UR10e kinematics up to 80× faster and computed in the background: robotics, simulation and report no longer freeze, the .rob download is instant.",
      ),
      change(
        "improved",
        "Musterauswahl nach dem Solver 5–12× schneller und im Hintergrund; Stapel-Vorschauen und Lagenaufbau deutlich schneller; der Editor prüft jede Änderung nur noch einmal.",
        "Pattern selection after the solver 5–12× faster and in the background; stack previews and layer building much faster; the editor checks each edit only once.",
      ),
      change(
        "improved",
        "3D-Ansicht zeichnet nur bei Änderungen neu, die Simulation fasst fertige Lagen zusammen, Modelle werden nur einmal geladen.",
        "The 3D view redraws only on changes, the simulation merges finished layers, models load only once.",
      ),
      change(
        "improved",
        "Größere Vorschauen für die Lagenwechsel (gespiegelt, gedreht …) im Stapelaufbau.",
        "Larger previews for the layer modes (mirrored, rotated …) in the stack builder.",
      ),
      change(
        "fixed",
        "Ein geändertes Griff-Limit wird beim Generieren wieder berücksichtigt.",
        "A changed grip limit is used again when generating patterns.",
      ),
      change(
        "fixed",
        "Das Menü „Weitere Aktionen“ in der Planbibliothek schließt sich nach der Auswahl.",
        "The “More actions” menu in the plan library closes after choosing an action.",
      ),
    ],
  },
  {
    version: "0.9.0",
    date: "2026-11-19",
    title: {
      de: "Sicherheit, robotergerechte Griffe und doppelte Pläne",
      en: "Security, robot-safe grips and duplicate plans",
    },
    changes: [
      change(
        "new",
        "Automatische Griffe und Reihenfolge wie im freigegebenen Kandidaten 13: der Roboter kommt immer frei an jeden Griff.",
        "Automatic grips and order like the approved Candidate 13: the robot always reaches every grip freely.",
      ),
      change(
        "new",
        "Beim Speichern eines Plans mit vorhandener Artikelnummer wählen, welche Version bleibt.",
        "When saving a plan whose article number already exists, choose which version to keep.",
      ),
      change(
        "new",
        "Foto-Import: eigene Prompts pro Modell und ein optionaler schneller Leser mit Rückfall auf das große Modell.",
        "Photo import: per-model prompts and an optional fast reader that falls back to the large model.",
      ),
      change(
        "improved",
        "Geräte laden nur noch die Pläne, die ihnen fehlen.",
        "Clients download only the plans they are missing.",
      ),
      change(
        "fixed",
        "13 Befunde eines Sicherheitsscans behoben, von der Login-Sperre bis zur Übernahme gelöschter Pläne.",
        "Fixed 13 security scan findings, from login lockout to taking over deleted plans.",
      ),
      change(
        "fixed",
        "Die Browser-Übersetzung lässt den Planer nicht mehr abstürzen.",
        "Browser page translation no longer crashes the planner.",
      ),
      change(
        "fixed",
        "Neu laden eines nie gespeicherten Plans startet wieder bei „Neuer Plan“ statt mit einem Fehler.",
        "Reloading a never-saved plan starts over at “New plan” instead of an error.",
      ),
    ],
  },
  {
    version: "0.8.0",
    date: "2026-11-09",
    title: {
      de: "UR10e-Roboter mit echter Kinematik",
      en: "UR10e robot with real kinematics",
    },
    changes: [
      change(
        "new",
        "Beweglicher UR10e auf dem Hubschlitten mit analytischer Kinematik; Reichweite, Gelenkgrenzen, Singularitäten und Traglast werden geprüft.",
        "Articulated UR10e on the lift carriage with analytic kinematics; reach, joint limits, singularities and payload are checked.",
      ),
      change(
        "new",
        "Ablegen über die dx/dy-Vorposition aus der .rob mit diagonalem Einschub.",
        "Placing via the .rob dx/dy pre-position with a diagonal slide.",
      ),
      change(
        "improved",
        "Vermessene Zellgeometrie und eine Hubhöhe pro Lage.",
        "Calibrated cell geometry and one lift height per layer.",
      ),
      change(
        "improved",
        "Betrieb mit Podman: just-Befehle, Host-Netzwerk und zuverlässiger Healthcheck.",
        "Running on Podman: just commands, host networking and a reliable healthcheck.",
      ),
    ],
  },
  {
    version: "0.7.0",
    date: "2026-11-06",
    title: {
      de: "Server im Firmennetz: Konten, gemeinsame Pläne, Backups",
      en: "LAN server: accounts, shared plans, backups",
    },
    changes: [
      change(
        "new",
        "Server-Modus mit PostgreSQL: Pläne liegen zentral, Datenbank, Migrationen und App starten mit einem Befehl.",
        "Server mode with PostgreSQL: plans are stored centrally; database, migrations and app start with one command.",
      ),
      change(
        "new",
        "Anmeldung mit lokalen Konten; Admins legen Benutzer an, setzen Passwörter zurück und löschen Konten. Gäste lesen nur.",
        "Sign-in with local accounts; admins create users, reset passwords and delete accounts. Visitors read only.",
      ),
      change(
        "new",
        "Konfliktansicht statt Überschreiben, wenn jemand anderes den Plan inzwischen gespeichert hat.",
        "A conflict view instead of overwriting when someone else saved the plan meanwhile.",
      ),
      change(
        "new",
        "Ungespeicherte Entwürfe überstehen Ausfälle, abgelaufene Sitzungen und Neuladen.",
        "Unsaved drafts survive outages, expired sessions and reloads.",
      ),
      change(
        "new",
        "Browser-Pläne: ohne Anmeldung im Browser planen und nach dem Anmelden mit Zustimmung veröffentlichen; lokale Pläne lassen sich ohne Duplikate importieren.",
        "Browser plans: plan in the browser without signing in and publish them with consent after sign-in; local plans import without duplicates.",
      ),
      change(
        "new",
        "Stündliche Datenbank-Backups mit 7 Tagen Aufbewahrung und getesteter Wiederherstellung.",
        "Hourly database backups with 7-day retention and a tested restore.",
      ),
      change(
        "improved",
        "Fehlgeschlagene Anmeldungen werden gebremst; abgelaufene Sitzungen werden aufgeräumt.",
        "Failed sign-ins are throttled; expired sessions are cleaned up.",
      ),
    ],
  },
  {
    version: "0.6.0",
    date: "2026-11-02",
    title: {
      de: "Smartphone, Griff-Editor und Blatterkennung",
      en: "Phones, grip editor and sheet detection",
    },
    changes: [
      change(
        "new",
        "Der Planer ist auf Smartphones im Hochformat bedienbar.",
        "The planner works on phones in portrait.",
      ),
      change(
        "new",
        "Griffe von Hand bearbeiten oder automatisch nach Greiferlänge berechnen und neu berechnen; Pakete kollidieren beim Ziehen.",
        "Edit grips by hand or calculate them automatically by gripper length and recalculate them; dragged packages collide.",
      ),
      change(
        "new",
        "Live-Umriss des Palettenblatts in der Kamera, Zuschnitt mit Perspektivkorrektur und Erkennung per DocAligner-Modell.",
        "Live outline of the pallet sheet in the camera, perspective-corrected crop and detection with the DocAligner model.",
      ),
      change(
        "new",
        "Betrieb ohne KI möglich (Foto-Import ausgeblendet).",
        "Can run without AI (photo import hidden).",
      ),
    ],
  },
  {
    version: "0.5.0",
    date: "2026-10-28",
    title: {
      de: "Neue Oberfläche, Foto-Import und MultiPack-Generator",
      en: "New interface, photo import and MultiPack generator",
    },
    changes: [
      change(
        "new",
        "Neue Oberfläche „Hallenboden“ mit geführtem Ablauf: Paket & Palette, Muster wählen, Stapel aufbauen; echtes PDF-Palettierblatt.",
        "New “shop floor” interface with a guided flow: package & pallet, choose pattern, build stack; a real PDF pallet sheet.",
      ),
      change(
        "new",
        "Palettenplan per Foto des Palettierblatts anlegen (lokales KI-Modell).",
        "Create a pallet plan from a photo of the pallet sheet (local AI model).",
      ),
      change(
        "new",
        "MultiPack-Mustergenerator mit allen Familien; seine Pläne erscheinen zuerst.",
        "MultiPack pattern generator with all families; its plans are shown first.",
      ),
      change(
        "new",
        "Deutsch und Englisch umschaltbar; Planer-Ansichten über URLs teilbar.",
        "Switch between German and English; planner screens are shareable via URLs.",
      ),
      change(
        "improved",
        "Muster-Editor, Robotik und Simulation überarbeitet; Überstand als Gesamtwert, Standard-Lagerhöhe 1800 mm.",
        "Pattern editor, robotics and simulation reworked; overhang entered as a total, default storage height 1800 mm.",
      ),
      change(
        "fixed",
        ".rob-Dateien mit zu niedrig angegebener Lagenzahl werden vollständig gelesen; der Export prüft gerundete Geometrie und Pick-Reichweite erneut.",
        ".rob files with an under-reported layer count are read completely; the export re-checks rounded geometry and pick reach.",
      ),
    ],
  },
  {
    version: "0.4.0",
    date: "2026-09-25",
    title: {
      de: "Mehr Musterfamilien im Solver",
      en: "More pattern families in the solver",
    },
    changes: [
      change(
        "new",
        "Neue Musterfamilien: Kreuzstreifen, Stufenblöcke, Raster, Ringe, Scheiben, Treppen und gestufte Streifen.",
        "New pattern families: crossed strips, stepped blocks, grids, rings, slices, staircases and stepped strips.",
      ),
      change(
        "improved",
        "Gültige Ausweichmuster bleiben erhalten; Symmetrien werden zentral behandelt; Überstand als Gesamtwert.",
        "Valid fallback patterns are kept; symmetries are handled centrally; overhang entered as a total.",
      ),
    ],
  },
  {
    version: "0.3.0",
    date: "2026-08-31",
    title: {
      de: "Vom Viewer zum Palettenplaner",
      en: "From viewer to pallet planner",
    },
    changes: [
      change(
        "new",
        "Lagenmuster automatisch erzeugen (Solver mit Ranking und Erklärung), Stapel zusammenstellen und als Projekt speichern.",
        "Generate layer patterns automatically (solver with ranking and explanation), compose stacks and save them as projects.",
      ),
      change(
        "new",
        "Robotik: Greifzyklen, Mehrfachgriffe, Abhol-Referenz und Export; Simulation mit Roboterzelle; Palettierblatt mit Abschnittsnavigation.",
        "Robotics: grip cycles, multipick, pick reference and export; simulation with the robot cell; pallet sheet with section navigation.",
      ),
      change(
        "new",
        "Etikettenseite des Pakets wählbar; Einlauf längs oder quer.",
        "Choose the package's label side; lengthwise or crosswise infeed.",
      ),
      change(
        "new",
        "Planbibliothek und mobiler Ablauf; Artikel- und Liniennummern.",
        "Plan library and mobile flow; article and line numbers.",
      ),
    ],
  },
  {
    version: "0.2.0",
    date: "2026-08-05",
    title: {
      de: "Griffe bearbeiten",
      en: "Editing grips",
    },
    changes: [
      change(
        "new",
        "2D-Lageneditor für Griffe mit Kollisionsprüfung, Rückgängig/Wiederholen und Zwischenlagen.",
        "2D layer editor for grips with collision checks, undo/redo and interlayers.",
      ),
      change(
        "new",
        "Greifermodell als Auswahlmarkierung in der 3D-Ansicht.",
        "Gripper model as the selection marker in the 3D view.",
      ),
      change(
        "fixed",
        "Sicherheitslücken in React Server Components geschlossen.",
        "Closed React Server Components vulnerabilities.",
      ),
    ],
  },
  {
    version: "0.1.0",
    date: "2025-09-25",
    title: {
      de: "3D-Viewer für .rob-Palettenpläne",
      en: "3D viewer for .rob pallet plans",
    },
    changes: [
      change(
        "new",
        ".rob-Pläne hochladen und als Palette in 3D ansehen, mit Euro-Palette.",
        "Upload .rob plans and view them as a pallet in 3D, on a Euro pallet.",
      ),
      change(
        "new",
        "Gespeicherte Paletten im Browser mit Filter.",
        "Saved pallets in the browser with filters.",
      ),
      change(
        "new",
        "Pläne herunterladen und um 180° drehen.",
        "Download plans and rotate them by 180°.",
      ),
    ],
  },
];

export const CURRENT_VERSION = CHANGELOG[0]!.version;

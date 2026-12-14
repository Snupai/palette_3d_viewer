/** Version conflict view: own draft vs. current server state (#36, ADR 0006). */
export const conflictDe = {
  "conflict.title": "Plan wurde inzwischen geändert",
  "conflict.intro":
    "Jemand hat diesen Plan auf dem Server gespeichert, während Sie ihn bearbeitet haben. Ihr Entwurf ist nicht verloren. Wählen Sie einen vollständigen Planstand oder speichern Sie Ihren Entwurf als Kopie.",
  "conflict.refreshed":
    "Der Serverstand hat sich gerade erneut geändert. Der Vergleich zeigt jetzt den neuesten Stand – bitte erneut entscheiden.",
  "conflict.serverDeleted":
    "Der Plan wurde auf dem Server gelöscht. Sie können Ihren Entwurf neu speichern oder als Kopie anlegen.",
  "conflict.mine.heading": "Mein Entwurf",
  "conflict.mine.caption": "Nicht gespeichert",
  "conflict.server.heading": "Aktueller Serverstand",
  "conflict.server.caption": "Version {version} · geändert {date}",
  "conflict.server.deletedCaption": "Gelöscht",
  "conflict.thumbTitle": "{side}: {title}",
  "conflict.differences": "{count} Unterschiede",
  "conflict.differencesOne": "1 Unterschied",
  "conflict.noListedDifferences":
    "Keine Unterschiede in den angezeigten Feldern; die Pläne weichen in weiteren Details ab (z. B. Roboterposen).",
  "conflict.identical": "Beide Planstände sind inhaltlich gleich.",
  "conflict.differsMarker": "abweichend",
  "conflict.column.field": "Feld",
  "conflict.group.details": "Plan",
  "conflict.group.package": "Paket",
  "conflict.group.pallet": "Palette",
  "conflict.group.stack": "Stapel & Roboter",
  "conflict.row.projectNumber": "Linie / Auftrag",
  "conflict.row.productNumber": "Artikelnummer",
  "conflict.row.packageDimensions": "Paketmaß L × B × H",
  "conflict.row.packageWeight": "Paketgewicht",
  "conflict.row.packageClearance": "Abstand",
  "conflict.row.inletOrientation": "Einlaufrichtung",
  "conflict.row.maxPerGrip": "Max. Pakete pro Griff",
  "conflict.row.dangerousGoods": "Gefahrgut",
  "conflict.row.multiPick": "Mehrfachgriff",
  "conflict.row.labelSides": "Etikettenseiten",
  "conflict.row.pallet": "Palette",
  "conflict.row.overhang": "Überstand L / B",
  "conflict.row.maxGross": "Max. Bruttogewicht",
  "conflict.row.layerCount": "Lagen",
  "conflict.row.packagesPerLayer": "Pakete je Lage",
  "conflict.row.totalPackages": "Pakete gesamt",
  "conflict.row.interlayers": "Zwischenlagen",
  "conflict.row.patterns": "Lagenmuster",
  "conflict.row.geometryReview": "Geometrie prüfen",
  "conflict.row.gripper": "Greifer",
  "conflict.row.palletStation": "Palettenplatz",
  "conflict.row.robotCycles": "Roboterzyklen",
  "conflict.value.yes": "Ja",
  "conflict.value.no": "Nein",
  "conflict.value.lengthwise": "längs",
  "conflict.value.crosswise": "quer",
  "conflict.value.patternCount": "{count} Muster",
  "conflict.side.top": "oben",
  "conflict.side.right": "rechts",
  "conflict.side.bottom": "unten",
  "conflict.side.left": "links",
  "conflict.action.keepMine": "Meinen Entwurf speichern",
  "conflict.action.keepMineHint":
    "Ersetzt den Serverstand – nur wenn er sich nicht noch einmal geändert hat.",
  "conflict.action.keepServer": "Serverstand übernehmen",
  "conflict.action.keepServerHint": "Verwirft Ihren Entwurf.",
  "conflict.action.keepServerDeleted": "Entwurf verwerfen",
  "conflict.action.keepServerDeletedHint": "Schließt den gelöschten Plan.",
  "conflict.action.saveCopy": "Entwurf als Kopie speichern",
  "conflict.action.saveCopyHint": "Der Serverstand bleibt unverändert.",
  "conflict.action.later": "Später entscheiden",
  "conflict.action.laterHint":
    "Der Entwurf bleibt geöffnet; beim nächsten Speichern erscheint der Vergleich erneut.",
  "conflict.errorUnknown": "unbekannter Fehler",
  "conflict.busy": "Wird gespeichert …",
  "conflict.error": "Speichern fehlgeschlagen: {message}",
  "conflict.saveRejected":
    "Der Plan wurde inzwischen auf dem Server geändert. Bitte im Vergleich entscheiden; Ihr Entwurf bleibt erhalten.",
  "conflict.status.savedMine": "Ihr Entwurf von {name} wurde gespeichert.",
  "conflict.status.adoptedServer":
    "Der Serverstand von {name} wurde übernommen.",
  "conflict.status.serverDeleted":
    "Der Entwurf wurde verworfen; der Plan ist auf dem Server gelöscht.",
  "conflict.status.savedCopy":
    "Ihr Entwurf wurde als Kopie {name} gespeichert.",
  "conflict.duplicate.title": "Plan mit dieser Nummer existiert bereits",
  "conflict.duplicate.intro":
    "Es gibt bereits einen gespeicherten Plan mit derselben Produkt- bzw. Projektnummer. Wählen Sie, welche Version behalten wird – die andere wird gelöscht.",
  "conflict.duplicate.mineHeading": "Neue Version",
  "conflict.duplicate.mineCaption": "Noch nicht gespeichert",
  "conflict.duplicate.existingHeading": "Vorhandener Plan",
  "conflict.duplicate.existingCaption": "Gespeichert {date}",
  "conflict.duplicate.keepNew": "Neue Version behalten",
  "conflict.duplicate.keepNewHint":
    "Speichert die neue Version und löscht den vorhandenen Plan.",
  "conflict.duplicate.keepNewForbidden":
    "Der vorhandene Plan gehört einem anderen Benutzer und kann nicht ersetzt werden.",
  "conflict.duplicate.keepExisting": "Vorhandenen Plan behalten",
  "conflict.duplicate.keepExistingHint":
    "Verwirft die neue Version und öffnet den vorhandenen Plan.",
  "conflict.duplicate.cancel": "Abbrechen",
  "conflict.duplicate.cancelHint":
    "Nichts wird gespeichert; Sie können die Nummer ändern.",
  "conflict.duplicate.cancelled":
    "Nicht gespeichert: Ein Plan mit dieser Nummer existiert bereits.",
  "conflict.duplicate.keptExisting": "Vorhandener Plan {name} wurde behalten.",
  "conflict.duplicate.replaced":
    "Plan {name} gespeichert; die alte Version wurde gelöscht.",
  "conflict.duplicate.removeFailed":
    "Plan gespeichert, aber die alte Version konnte nicht gelöscht werden: {message}",
} as const;

import type { ZodError } from "zod";
import {
  createProject,
  updateProject,
  type ProjectFactoryDependencies,
} from "~/domain/project/projectFactory";
import { getPalletTemplate } from "~/domain/project/palletTemplates";
import type { Project } from "~/domain/project/projectSchema";
import type { Side } from "~/domain/palletTypes";
import { oppositeSide } from "~/domain/dangerousGoods";

export type ProjectFormValues = {
  projectNumber: string;
  productNumber: string;
  packageLengthMm: string;
  packageWidthMm: string;
  packageHeightMm: string;
  packageWeightKg: string;
  packageClearanceMm: string;
  inletOrientation: "lengthwise" | "crosswise";
  labelSideAtPickup: "" | Side;
  multiPickAllowed: boolean;
  /** Empty = only the gripper limits the grip. */
  maxPackagesPerGrip: string;
  dangerousGoods: boolean;
  /**
   * Box faces with the Gefahrgut label (package frame, like the label side);
   * by default the face opposite the label.
   */
  dangerousGoodsFaces: Side[];
  palletKind: "euro" | "industrial" | "custom";
  palletId: string;
  palletName: string;
  palletLengthMm: string;
  palletWidthMm: string;
  palletHeightMm: string;
  /** Total overhang over both sides; the project stores half of it per side. */
  overhangLengthMm: string;
  overhangWidthMm: string;
  hasStorageEnvelope: boolean;
  automaticStorageLength?: boolean;
  automaticStorageWidth?: boolean;
  storageLengthMm: string;
  storageWidthMm: string;
  storageHeightMm: string;
  tareKg: string;
  maxGrossKg: string;
};

const ALL_SIDES: readonly Side[] = ["top", "right", "bottom", "left"];

export type ProjectFieldErrors = Record<string, string>;

function text(value: number | null): string {
  return value === null ? "" : String(value);
}

export function projectToFormValues(
  project: Project | null,
): ProjectFormValues {
  const pallet = project?.pallet ?? getPalletTemplate("euro");
  return {
    projectNumber: project?.projectNumber ?? "",
    productNumber: project?.productNumber ?? "",
    packageLengthMm: project ? String(project.package.dimensionsMm.length) : "",
    packageWidthMm: project ? String(project.package.dimensionsMm.width) : "",
    packageHeightMm: project ? String(project.package.dimensionsMm.height) : "",
    packageWeightKg: text(project?.package.weightKg ?? null),
    packageClearanceMm: String(project?.package.clearanceMm ?? 0),
    inletOrientation: project?.package.inletOrientation ?? "lengthwise",
    // New projects start with the label on the bottom edge and multipick on.
    labelSideAtPickup: project
      ? project.package.labelSidesAtPickup.length === 1
        ? project.package.labelSidesAtPickup[0]!
        : ""
      : "bottom",
    multiPickAllowed: project?.package.multiPickAllowed ?? true,
    maxPackagesPerGrip: text(project?.package.maxPackagesPerGrip ?? null),
    dangerousGoods: project?.package.dangerousGoods ?? false,
    dangerousGoodsFaces: project
      ? [
          ...(project.package.dangerousGoodsFaces ??
            project.package.labelSidesAtPickup.slice(0, 1).map(oppositeSide)),
        ]
      : ["top"],
    palletKind: pallet.kind,
    palletId: pallet.id,
    palletName: pallet.name,
    palletLengthMm: String(pallet.dimensionsMm.length),
    palletWidthMm: String(pallet.dimensionsMm.width),
    palletHeightMm: String(pallet.dimensionsMm.height),
    overhangLengthMm: String(pallet.allowedOverhangMm.length * 2),
    overhangWidthMm: String(pallet.allowedOverhangMm.width * 2),
    // New plans start with the 1800 mm storage height on so the guided stack
    // can fill the pallet; opened projects keep whatever they saved.
    hasStorageEnvelope: project ? pallet.storageEnvelopeMm !== null : true,
    automaticStorageLength: project
      ? (pallet.automaticStorageFootprint?.length ?? false)
      : true,
    automaticStorageWidth: project
      ? (pallet.automaticStorageFootprint?.width ?? false)
      : true,
    storageLengthMm: String(
      pallet.storageEnvelopeMm?.length ?? pallet.dimensionsMm.length,
    ),
    storageWidthMm: String(
      pallet.storageEnvelopeMm?.width ?? pallet.dimensionsMm.width,
    ),
    storageHeightMm: String(pallet.storageEnvelopeMm?.height ?? 1800),
    tareKg: text(pallet.tareKg),
    maxGrossKg: text(pallet.maxGrossKg),
  };
}

export function palletTemplateFormValues(
  kind: "euro" | "industrial",
  current: ProjectFormValues,
): ProjectFormValues {
  const pallet = getPalletTemplate(kind);
  return {
    ...current,
    palletKind: kind,
    palletId: pallet.id,
    palletName: pallet.name,
    palletLengthMm: String(pallet.dimensionsMm.length),
    palletWidthMm: String(pallet.dimensionsMm.width),
    palletHeightMm: String(pallet.dimensionsMm.height),
    overhangLengthMm: String(pallet.allowedOverhangMm.length * 2),
    overhangWidthMm: String(pallet.allowedOverhangMm.width * 2),
    tareKg: text(pallet.tareKg),
    maxGrossKg: text(pallet.maxGrossKg),
    storageLengthMm: String(pallet.dimensionsMm.length),
    storageWidthMm: String(pallet.dimensionsMm.width),
  };
}

function requiredNumber(value: string): number {
  return value.trim() === "" ? Number.NaN : Number(value);
}

function optionalNumber(value: string): number | null {
  return value.trim() === "" ? null : Number(value);
}

export function buildProjectFromForm(
  values: ProjectFormValues,
  existingProject: Project | null,
  dependencies: ProjectFactoryDependencies = {},
): Project {
  const palletId =
    values.palletKind === "custom"
      ? values.palletId.trim() ||
        `pallet-${globalThis.crypto?.randomUUID?.() ?? Date.now().toString(36)}`
      : getPalletTemplate(values.palletKind).id;
  const existingLabelSides = existingProject?.package.labelSidesAtPickup ?? [];
  const packageSpec = {
    shape: "cuboid" as const,
    dimensionsMm: {
      length: requiredNumber(values.packageLengthMm),
      width: requiredNumber(values.packageWidthMm),
      height: requiredNumber(values.packageHeightMm),
    },
    weightKg: optionalNumber(values.packageWeightKg),
    clearanceMm: requiredNumber(values.packageClearanceMm),
    multiPickAllowed: values.multiPickAllowed,
    inletOrientation: values.inletOrientation,
    palletizingDirection: existingProject?.package.palletizingDirection ?? null,
    labelSidesAtPickup: values.labelSideAtPickup
      ? [values.labelSideAtPickup]
      : // The picker can only express zero or one face, so a legacy multi-face
        // selection is preserved instead of being silently cleared.
        existingLabelSides.length > 1
        ? existingLabelSides
        : [],
    // Only written when set, so plans without them keep their saved shape.
    ...(values.maxPackagesPerGrip.trim() === ""
      ? {}
      : { maxPackagesPerGrip: Number(values.maxPackagesPerGrip) }),
    ...(values.dangerousGoods
      ? {
          dangerousGoods: true,
          // The face opposite the label is the default and stays implicit.
          ...(values.dangerousGoodsFaces.length === 1 &&
          values.labelSideAtPickup &&
          values.dangerousGoodsFaces[0] ===
            oppositeSide(values.labelSideAtPickup)
            ? {}
            : {
                dangerousGoodsFaces: ALL_SIDES.filter((side) =>
                  values.dangerousGoodsFaces.includes(side),
                ),
              }),
        }
      : {}),
  };
  const pallet = {
    id: palletId,
    name: values.palletName,
    kind: values.palletKind,
    dimensionsMm: {
      length: requiredNumber(values.palletLengthMm),
      width: requiredNumber(values.palletWidthMm),
      height: requiredNumber(values.palletHeightMm),
    },
    automaticStorageFootprint: {
      length: values.automaticStorageLength ?? false,
      width: values.automaticStorageWidth ?? false,
    },
    storageEnvelopeMm: values.hasStorageEnvelope
      ? {
          length: requiredNumber(values.storageLengthMm),
          width: requiredNumber(values.storageWidthMm),
          height: requiredNumber(values.storageHeightMm),
        }
      : null,
    allowedOverhangMm: {
      length: requiredNumber(values.overhangLengthMm) / 2,
      width: requiredNumber(values.overhangWidthMm) / 2,
    },
    tareKg: optionalNumber(values.tareKg),
    maxGrossKg: optionalNumber(values.maxGrossKg),
    subPalletPattern: existingProject?.pallet?.subPalletPattern ?? "none",
  };

  return existingProject
    ? updateProject(
        existingProject,
        {
          projectNumber: values.projectNumber,
          productNumber: values.productNumber,
          package: packageSpec,
          pallet,
        },
        dependencies,
      )
    : createProject(
        {
          projectNumber: values.projectNumber,
          productNumber: values.productNumber,
          package: packageSpec,
          pallet,
        },
        dependencies,
      );
}

export function zodFieldErrors(error: ZodError): ProjectFieldErrors {
  const fields: ProjectFieldErrors = {};
  for (const issue of error.issues) {
    const path = issue.path.join(".");
    if (!(path in fields)) fields[path || "form"] = issue.message;
  }
  return fields;
}

/**
 * Changes the label side; Gefahrgut faces that were the default (opposite the
 * old label) follow the new label, chosen faces stay but never on the label.
 */
export function withLabelSide(
  values: ProjectFormValues,
  labelSide: ProjectFormValues["labelSideAtPickup"],
): ProjectFormValues {
  const previous = values.labelSideAtPickup;
  const followsLabel =
    previous !== "" &&
    values.dangerousGoodsFaces.length === 1 &&
    values.dangerousGoodsFaces[0] === oppositeSide(previous);
  const faces = followsLabel
    ? labelSide
      ? [oppositeSide(labelSide)]
      : values.dangerousGoodsFaces
    : values.dangerousGoodsFaces.filter((face) => face !== labelSide);
  return {
    ...values,
    labelSideAtPickup: labelSide,
    dangerousGoodsFaces:
      faces.length > 0 || !labelSide ? faces : [oppositeSide(labelSide)],
  };
}

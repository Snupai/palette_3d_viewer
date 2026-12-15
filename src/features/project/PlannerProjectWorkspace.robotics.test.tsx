import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createProject } from "~/domain/project/projectFactory";
import { PlannerProjectWorkspace } from "~/features/project/PlannerProjectWorkspace";
import {
  MemoryPlannerRecordStorage,
  ProjectRepository,
} from "~/lib/projectRepository";

vi.mock("~/components/RobViewer", () => ({
  RobViewer: () => <div data-testid="rob-viewer" />,
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function plannerProject(id: string, projectNumber: string, now: number) {
  return createProject(
    {
      id,
      projectNumber,
      productNumber: `${projectNumber}-BOX`,
      package: {
        dimensionsMm: { length: 400, width: 300, height: 200 },
        multiPickAllowed: true,
      },
      pallet: "euro",
      solutions: [
        {
          id: `solution-${id}`,
          name: "Calculated solution",
          origin: "calculated",
          patterns: [
            {
              id: `pattern-${id}`,
              name: "Pattern 1",
              grips: [],
              placements: [
                {
                  id: `placement-${id}`,
                  sequence: 0,
                  positionMm: { x: 300, y: 200 },
                  rotation: 0,
                  gripId: null,
                  labelSide: null,
                },
              ],
            },
          ],
          stack: {
            interlayerThicknessMm: 3,
            layers: [
              {
                id: `layer-${id}`,
                patternId: `pattern-${id}`,
                interlayerBefore: 0,
              },
            ],
            trailingInterlayer: 0,
          },
          robotCycles: [],
        },
      ],
      activeSolutionId: `solution-${id}`,
    },
    { now: () => now, createId: (kind) => `${kind}-${id}` },
  );
}

function plannerProjectWithStack() {
  return createProject(
    {
      id: "robot-project-profile",
      projectNumber: "M5-ROBOT-PROFILE",
      package: {
        dimensionsMm: { length: 400, width: 300, height: 200 },
        multiPickAllowed: false,
      },
      pallet: "euro",
      solutions: [
        {
          id: "solution-1",
          name: "Calculated solution",
          origin: "calculated",
          patterns: [
            {
              id: "pattern-1",
              name: "Pattern 1",
              grips: [],
              placements: [
                {
                  id: "placement-1",
                  sequence: 0,
                  positionMm: { x: 300, y: 200 },
                  rotation: 0,
                  gripId: null,
                  labelSide: null,
                },
              ],
            },
          ],
          stack: {
            interlayerThicknessMm: 3,
            layers: [
              {
                id: "layer-1",
                patternId: "pattern-1",
                interlayerBefore: 0,
              },
            ],
            trailingInterlayer: 0,
          },
          robotCycles: [],
        },
      ],
      activeSolutionId: "solution-1",
    },
    {
      now: () => 1,
      createId: (kind) => `${kind}-profile`,
    },
  );
}

async function repositoryWithProjects() {
  let now = 10;
  const repository = new ProjectRepository(new MemoryPlannerRecordStorage(), {
    now: () => now++,
    createId: (kind) => `${kind}-repository`,
  });
  const second = plannerProject("robot-project-b", "M5-ROBOT-B", 2);
  const first = plannerProject("robot-project-a", "M5-ROBOT-A", 1);
  await repository.saveProject(second);
  await repository.saveProject(first);
  return { repository };
}

async function openSavedPlan(name: string) {
  fireEvent.click(
    screen.getByRole("button", { name: /^Vorhandene Pläne ansehen/ }),
  );
  fireEvent.click(
    await screen.findByRole("button", { name: `${name} öffnen` }),
  );
}
function openRobotics() {
  const summary = screen.getByText("Bearbeiten & prüfen");
  if (!summary.closest("details")!.open) fireEvent.click(summary);
  fireEvent.click(screen.getByRole("button", { name: "Robotik & Greifer" }));
}
describe("PlannerProjectWorkspace robotics integration", () => {
  it("keeps session settings for the same project and resets them after switching projects", async () => {
    const { repository } = await repositoryWithProjects();

    render(<PlannerProjectWorkspace repository={repository} />);
    await openSavedPlan("M5-ROBOT-B-BOX");

    expect(
      await screen.findByRole(
        "heading",
        { name: "M5-ROBOT-B-BOX" },
        { timeout: 5_000 },
      ),
    ).toBeTruthy();
    expect(
      screen.getByText("Roboterbereitschaft").closest("summary")?.textContent,
    ).toContain("OBSERVED");
    expect(
      screen.getByText("Roboterbereitschaft").closest("summary")?.textContent,
    ).toContain("mitgelieferte Standard-Ausrüstungsprofil");
    openRobotics();
    expect(await screen.findByTestId("robotics-workspace")).toBeTruthy();

    fireEvent.change(screen.getByLabelText("X (mm)"), {
      target: { value: "321" },
    });
    expect(screen.getByLabelText<HTMLInputElement>("X (mm)").value).toBe("321");

    fireEvent.click(
      within(
        screen.getByRole("dialog", { name: "Robotik & Greifer" }),
      ).getByRole("button", { name: "Schließen" }),
    );
    await waitFor(() => {
      expect(screen.queryByTestId("robotics-workspace")).toBeNull();
    });

    openRobotics();
    expect(await screen.findByTestId("robotics-workspace")).toBeTruthy();
    expect(screen.getByLabelText<HTMLInputElement>("X (mm)").value).toBe("321");

    fireEvent.click(
      within(
        screen.getByRole("dialog", { name: "Robotik & Greifer" }),
      ).getByRole("button", { name: "Schließen" }),
    );
    await waitFor(() => {
      expect(screen.queryByTestId("robotics-workspace")).toBeNull();
    });

    fireEvent.click(screen.getByRole("button", { name: "Pläne" }));
    expect(
      await screen.findByRole("region", { name: "Planbibliothek" }),
    ).toBeTruthy();
    fireEvent.click(
      screen.getByRole("button", { name: "M5-ROBOT-A-BOX öffnen" }),
    );

    expect(
      await screen.findByRole(
        "heading",
        { name: "M5-ROBOT-A-BOX" },
        { timeout: 5_000 },
      ),
    ).toBeTruthy();
    openRobotics();
    expect(await screen.findByTestId("robotics-workspace")).toBeTruthy();
    expect(screen.getByLabelText<HTMLInputElement>("X (mm)").value).toBe("");
  });

  it("keeps built-in default equipment out of a robot-readiness pass", async () => {
    let now = 10;
    const repository = new ProjectRepository(new MemoryPlannerRecordStorage(), {
      now: () => now++,
      createId: (kind) => `${kind}-repository`,
    });
    await repository.saveProject(plannerProjectWithStack());

    render(<PlannerProjectWorkspace repository={repository} />);
    await openSavedPlan("M5-ROBOT-PROFILE");

    expect(
      await screen.findByRole(
        "heading",
        { name: "M5-ROBOT-PROFILE" },
        { timeout: 5_000 },
      ),
    ).toBeTruthy();
    expect(
      screen.getByRole("heading", { name: "Plan im Überblick" }),
    ).toBeTruthy();
    openRobotics();
    expect(await screen.findByTestId("robotics-workspace")).toBeTruthy();

    fireEvent.change(screen.getByLabelText("X (mm)"), {
      target: { value: "0" },
    });
    fireEvent.change(screen.getByLabelText("Y (mm)"), {
      target: { value: "0" },
    });
    fireEvent.change(screen.getByLabelText("Z (mm)"), {
      target: { value: "300" },
    });

    await waitFor(() => {
      const row = screen.getByText("Roboterbereitschaft").closest("summary");
      expect(row?.textContent).toContain("OBSERVED");
      expect(row?.textContent).toContain(
        "mitgelieferte Standard-Ausrüstungsprofil",
      );
      expect(row?.textContent).not.toContain("PASS");
    });
  });

  it("checks the UR10e kinematics in the background and keeps them while only the pickup evidence text changes", async () => {
    let now = 10;
    const repository = new ProjectRepository(new MemoryPlannerRecordStorage(), {
      now: () => now++,
      createId: (kind) => `${kind}-repository`,
    });
    await repository.saveProject(plannerProjectWithStack());

    render(<PlannerProjectWorkspace repository={repository} />);
    await openSavedPlan("M5-ROBOT-PROFILE");
    expect(
      await screen.findByRole(
        "heading",
        { name: "M5-ROBOT-PROFILE" },
        { timeout: 5_000 },
      ),
    ).toBeTruthy();
    openRobotics();
    expect(await screen.findByTestId("robotics-workspace")).toBeTruthy();

    const kinematicsItem = () =>
      screen.getByText("UR10e-Kinematik", { selector: "strong" }).parentElement!
        .parentElement!;
    await waitFor(() => {
      expect(kinematicsItem().textContent).toContain(
        "13 von 13 Bahnstützpunkten",
      );
    });

    // Evidence text does not move the robot: the finished check stays.
    const source = screen.getByLabelText("Quelle des Aufnahmepunkts");
    fireEvent.change(source, { target: { value: "Survey sheet 7" } });
    fireEvent.blur(source);
    expect(kinematicsItem().textContent).not.toContain("Wird geprüft");
    expect(kinematicsItem().textContent).toContain(
      "13 von 13 Bahnstützpunkten",
    );

    // The travel height does not move the program's waypoints (it uses its
    // own sichere_hoehe), so the finished check stays.
    const clearance = screen.getByLabelText("Fahrhöhe über dem Stapel (mm)");
    fireEvent.change(clearance, { target: { value: "250" } });
    fireEvent.blur(clearance);
    expect(kinematicsItem().textContent).toContain(
      "13 von 13 Bahnstützpunkten",
    );

    // A pick point moves the exported pick coordinates the program reads; it
    // is committed on blur and re-checked in the background, pending until then.
    for (const [label, value] of [
      ["X (mm)", "100"],
      ["Y (mm)", "-100"],
    ] as const) {
      const field = screen.getByLabelText(label);
      fireEvent.change(field, { target: { value } });
      fireEvent.blur(field);
    }
    expect(kinematicsItem().textContent).toContain(
      "13 von 13 Bahnstützpunkten",
    );
    const pickZ = screen.getByLabelText("Z (mm)");
    fireEvent.change(pickZ, { target: { value: "250" } });
    fireEvent.blur(pickZ);
    expect(kinematicsItem().textContent).toBe(
      "Wird geprüftUR10e-KinematikUR10e-Kinematik wird im Hintergrund geprüft …",
    );
    await waitFor(() => {
      expect(kinematicsItem().textContent).toContain(
        "13 von 13 Bahnstützpunkten",
      );
    });
  });
});

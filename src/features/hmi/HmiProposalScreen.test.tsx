import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { HmiProposalScreen } from "./HmiProposalScreen";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("forgets a filtered-out selection and submits only the newly visible final", async () => {
  const date = "2026-12-01T10:00:00Z";
  const sent: unknown[] = [];
  let names = ["Alpha", "Beta"];
  const fetchImpl: typeof fetch = async (url, init) => {
    if (url === "/api/finals")
      return Response.json({
        finals: names.map((name) => ({
          id: name + "-id",
          name,
          fileName: name + ".rob",
          markedAt: date,
        })),
      });
    if (init?.method === "POST") {
      sent.push(JSON.parse(init.body as string));
      return Response.json({ error: "final_not_found" }, { status: 404 });
    }
    return Response.json({
      hmi: {
        id: "line",
        name: "Linie",
        createdAt: date,
        revokedAt: null,
        lastSeenAt: null,
        appVersion: null,
        activeFinal: null,
      },
      proposal: null,
    });
  };
  render(<HmiProposalScreen hmiId="line" fetchImpl={fetchImpl} />);
  fireEvent.click(await screen.findByRole("radio", { name: /Alpha/ }));
  const visibility = vi.spyOn(document, "visibilityState", "get");
  const resume = () => {
    visibility.mockReturnValue("hidden");
    fireEvent(document, new Event("visibilitychange"));
    visibility.mockReturnValue("visible");
    fireEvent(document, new Event("visibilitychange"));
  };
  names = ["Alpha", "Beta", "Gamma"];
  resume();
  await screen.findByRole("radio", { name: /Gamma/ });
  expect(screen.getByRole("radio", { name: /Alpha/ })).toHaveProperty(
    "checked",
    true,
  );
  names = ["Beta", "Delta"];
  resume();
  await screen.findByRole("radio", { name: /Delta/ });
  expect(
    screen.getByRole("button", { name: "An HMI vorschlagen" }),
  ).toHaveProperty("disabled", true);
  names = ["Alpha", "Beta"];
  resume();
  fireEvent.click(await screen.findByRole("radio", { name: /Alpha/ }));
  const search = screen.getByRole("searchbox");
  const submit = screen.getByRole("button", { name: "An HMI vorschlagen" });
  fireEvent.change(search, { target: { value: "Beta" } });
  expect(submit).toHaveProperty("disabled", true);
  fireEvent.click(submit);
  fireEvent.change(search, { target: { value: "" } });
  expect(screen.getByRole("radio", { name: /Alpha/ })).toHaveProperty(
    "checked",
    false,
  );
  fireEvent.click(screen.getByRole("radio", { name: /Beta/ }));
  fireEvent.click(submit);
  expect(sent).toEqual([{ finalId: "Beta-id" }]);
});

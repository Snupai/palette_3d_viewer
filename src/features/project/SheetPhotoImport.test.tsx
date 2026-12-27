import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { SheetPhotoImport } from "./SheetPhotoImport";
import {
  rawPalletSheetSchema,
  validatePalletSheet,
} from "~/domain/sheetExtraction";
import * as sheetImport from "./sheetImport";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("does not mark a new photo sent when the previous send finishes", async () => {
  vi.stubGlobal(
    "URL",
    class extends URL {
      static createObjectURL() {
        return "blob:test";
      }
      static revokeObjectURL = vi.fn();
    },
  );
  vi.spyOn(sheetImport, "requestSheetExtraction").mockImplementation(
    async (file) => ({
      rawSheet: rawPalletSheetSchema.parse({
        productName: file.name,
        productNumber: "incomplete",
      }),
      ...validatePalletSheet(
        rawPalletSheetSchema.parse({ productName: file.name }),
      ),
      model: "test",
      attempts: 1,
      durationMs: 3,
    }),
  );
  let complete!: (r: Response) => void;
  const phoneFetch: typeof fetch = (_url, init) =>
    new Promise((resolve) => {
      expect(init?.body).toContain('"productNumber":"incomplete"');
      complete = resolve;
    });
  const { container } = render(
    <SheetPhotoImport phoneFetch={phoneFetch} onExtracted={vi.fn()} />,
  );
  const read = (name: string) =>
    fireEvent.change(container.querySelector("input[type=file]")!, {
      target: { files: [new File([], name, { type: "image/jpeg" })] },
    });
  read("Alpha");
  fireEvent.click(
    await screen.findByRole("button", { name: "An meinen Computer senden" }),
  );
  read("Beta");
  await screen.findByText("Beta");
  await act(async () => complete(new Response(null, { status: 201 })));
  expect(
    screen.getByRole("button", { name: "An meinen Computer senden" }),
  ).toHaveProperty("disabled", false);
});

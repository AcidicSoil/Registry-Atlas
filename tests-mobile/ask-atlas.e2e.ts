import { test } from "@e2e-dev/web";
import { expect } from "e2e";

test("Ask Atlas opens a full-height dialog and restores focus on mobile", async ({
  app,
  browser,
  screen,
}) => {
  test.skip(
    process.env.ASK_ATLAS_FIXTURE !== "1",
    "requires the Ask Atlas fixture server and client endpoint",
  );
  await app.open("/Registry-Atlas/components");
  const launcher = screen.getByRole("button", "Ask Atlas");

  await launcher.press("Enter");
  await expect(screen.getByRole("dialog", "Ask Atlas")).toBeVisible();
  await expect
    .poll(() =>
      browser.evaluate(() => {
        const dialog = document.querySelector("dialog:modal");
        const bounds = dialog?.getBoundingClientRect();

        return {
          fillsViewport:
            bounds?.width === window.innerWidth && bounds?.height === window.innerHeight,
          focused: document.activeElement?.id,
        };
      }),
    )
    .toEqual({ fillsViewport: true, focused: "askAtlasPrompt" });

  await screen.getByRole("textbox", "Your question").fill("Find a .NET logo");
  await screen.getByRole("button", "Send").tap();
  const result = screen.getByRole("link", ".NET logo");

  await expect(result).toBeVisible();
  await result.press("Enter");
  await expect(browser).toHaveURL("/Registry-Atlas/@logoforge/components/dotnet");
  await expect(screen.getByRole("dialog", "Ask Atlas")).toHaveCount(0);
  await expect(screen.getByRole("heading", ".NET logo")).toBeVisible();

  await launcher.press("Enter");
  await screen.getByRole("textbox", "Your question").press("Escape");
  await expect
    .poll(() => browser.evaluate(() => document.activeElement?.id ?? null))
    .toBe("askAtlasLauncher");
});

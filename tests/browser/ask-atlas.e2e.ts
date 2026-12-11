import { test } from "@e2e-dev/web";
import { expect } from "e2e";

test("Ask Atlas streams an exact result, lets the reader stop, and keeps it through retry", async ({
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

  const panel = browser.locator("#askAtlasPanel");
  const prompt = screen.getByRole("textbox", "Your question");
  const send = screen.getByRole("button", "Send");

  await expect(screen.getByRole("searchbox", "Search catalog")).toBeVisible();
  await expect
    .poll(() => browser.evaluate(() => document.activeElement?.id ?? null))
    .toBe("askAtlasPrompt");
  await prompt.fill("Find a .NET logo and hold while checking keyboard navigation");
  await send.tap();

  const result = screen.getByRole("link", ".NET logo");

  await expect(result).toHaveAttribute("href", "/Registry-Atlas/@logoforge/components/dotnet");
  await expect(panel.getByText("Keyboard navigation", { exact: true })).toHaveCount(0);
  await panel.getByText("Publisher progress (1)").press("Enter");
  await expect(panel.getByText(/Checking publisher evidence/)).toBeVisible();
  await screen.getByRole("button", "Stop").tap();
  await expect(panel.getByText(/Stopped\. Results already found/)).toBeVisible();
  await expect(panel.getByText(/LogoForge · cancelled/)).toBeVisible();
  await expect(result).toBeVisible();

  await screen.getByRole("button", "Retry").tap();
  await expect(result).toBeVisible();
  await expect(panel.getByText("Publisher notes contain <em>literal markup</em>.")).toBeVisible();
  await expect(browser.locator("#askAtlasPanel em")).toHaveCount(0);
  await expect(panel.getByRole("link", "logoforge.dev")).toHaveAttribute(
    "href",
    "https://logoforge.dev/",
  );

  await panel.getByText(/Screenshot.*Publisher demo/).tap();
  await expect(panel.getByRole("img", /Publisher demo/)).toBeVisible();
  await panel.getByText(/Screenshot.*Expanded details/).tap();
  await expect(panel.getByText("Screenshot unavailable.")).toBeVisible();

  await result.press("Enter");
  await expect(browser).toHaveURL("/Registry-Atlas/@logoforge/components/dotnet");
  await expect(browser.locator("#contentHeader").getByRole("heading", ".NET logo")).toBeVisible();
  await screen.getByRole("textbox", "Your question").press("Escape");
  await expect
    .poll(() => browser.evaluate(() => document.activeElement?.id ?? null))
    .toBe("askAtlasLauncher");
});

test("Ask Atlas gives a narrow catalog room when the sidebar is wide", async ({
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
  await expect(browser.locator("#askAtlasPanel:not(:modal)")).toBeVisible();

  await browser.evaluate(() => {
    const shell = document.getElementById("app-main");

    if (!shell) return false;

    shell.style.width = "900px";
    shell.style.setProperty("--sidebar-panel-width", "440px");

    return true;
  });
  await expect(browser.locator("#askAtlasPanel:modal")).toBeVisible();
  await screen.getByRole("textbox", "Your question").press("Escape");
  await expect(launcher).toBeFocused();
});

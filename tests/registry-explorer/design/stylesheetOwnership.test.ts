import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const root = new URL("../../../", import.meta.url);

describe("stylesheet ownership", () => {
  it("permits exactly the two design-system stylesheets in application source", () => {
    const styles = ["src", "public"].flatMap((directory) =>
      readdirSync(new URL(directory + "/", root), { recursive: true, encoding: "utf8" })
        .filter((name) => name.endsWith(".css"))
        .map((name) => directory + "/" + name),
    );

    expect(styles.sort()).toEqual(["src/styles/globals.css", "src/styles/tokens.css"]);
  });

  it("initializes Tailwind once and imports centralized tokens", () => {
    const html = readFileSync(new URL("index.html", root), "utf8");
    const globals = readFileSync(new URL("src/styles/globals.css", root), "utf8");

    expect(html.match(/<link[^>]*rel="stylesheet"[^>]*>/g)).toEqual([
      '<link rel="stylesheet" href="/src/styles/globals.css" />',
    ]);
    expect(globals).toContain('@import "tailwindcss";');
    expect(globals).toContain('@import "./tokens.css";');
  });

  it("does not let component selectors accumulate in global foundations", () => {
    const globals = readFileSync(new URL("src/styles/globals.css", root), "utf8");

    expect(globals).not.toMatch(/\.[a-z][\w-]*\s*[{,:]/);
  });

  it("limits motion across the app when the user requests reduced motion", () => {
    const globals = readFileSync(new URL("src/styles/globals.css", root), "utf8");

    const motion = globals.match(
      /@media \(prefers-reduced-motion: reduce\) \{\s*\*,\s*\*::before,\s*\*::after \{([^}]+)\}/,
    )?.[1];

    expect(motion).toMatch(/transition-duration:\s*0\.01ms\s*!important/);
    expect(motion).toMatch(/animation-duration:\s*0\.01ms\s*!important/);
    expect(motion).toMatch(/animation-iteration-count:\s*1\s*!important/);
    expect(motion).toMatch(/scroll-behavior:\s*auto\s*!important/);
  });
});

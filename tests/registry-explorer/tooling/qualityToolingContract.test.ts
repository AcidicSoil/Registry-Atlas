import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { parse } from "yaml";
import { taskSteps } from "../fixtures/miseTaskContract";

const read = (file: string) => readFileSync(new URL("../../../" + file, import.meta.url), "utf8");

describe("quality-tooling integration contract", () => {
  it("runs all mandatory quality gates through a single pipeline", () => {
    const pkg = JSON.parse(read("package.json"));
    expect(pkg.devDependencies["dependency-cruiser"]).toBe("18.6.0");
    expect(pkg.devDependencies["react-doctor"]).toBe("0.9.18");
    expect(pkg.devDependencies.oxlint).toBe("1.87.0");
    expect(pkg.devDependencies["@oxlint/plugins"]).toBe("1.87.0");

    const lintSteps = taskSteps("lint");

    for (const gate of [
      "anti-slop",
      "deps",
      "react-doctor",
      "complexity",
      "styles",
      "design",
      "unused",
      "format",
    ]) {
      expect(lintSteps).toContain(`lint:${gate}`);
    }

    expect(new Set(lintSteps).size).toBe(lintSteps.length);
    expect(taskSteps("verify")).toContain("lint");
    expect(taskSteps("verify:local")).toContain("lint");

    expect(taskSteps("lint:boundaries")[0]).toContain("depcruise");
    expect(taskSteps("lint:anti-slop")).toEqual(["pnpm exec oxlint ."]);
    expect(taskSteps("lint:react-doctor")[0]).toContain("--blocking");
    expect(taskSteps("lint:complexity")).toEqual(["cccc --table src/registry-explorer"]);
    expect(taskSteps("test:anti-slop-gate")[0]).toContain(
      "scripts/quality/verify-anti-slop-gate.mjs",
    );
    expect(taskSteps("test:complexity-gate")[0]).toContain(
      "scripts/quality/verify-complexity-gate.mjs",
    );
  });

  it("reports development advisories without weakening the production gate", () => {
    const { scripts } = JSON.parse(read("package.json"));
    expect(scripts["audit:dev"]).toBe("pnpm audit --dev --audit-level=low");
    expect(scripts["audit:prod"]).toBe("pnpm audit --prod --audit-level=high");
    expect(taskSteps("lint")).not.toContain("lint:audit");

    for (const [file, job] of [
      ["ci.yml", "verify"],
      ["deploy-pages.yml", "build"],
    ]) {
      const steps: { run?: string; "continue-on-error"?: boolean }[] = parse(
        read(`.github/workflows/${file}`),
      ).jobs[job].steps;

      const development = steps.findIndex(({ run }) => run === "pnpm run audit:dev");
      expect(development).toBeGreaterThan(-1);
      expect(steps[development]["continue-on-error"]).toBe(true);
      expect(steps[development + 1].run).toBe("pnpm run audit:prod");
      expect(steps[development + 1]["continue-on-error"]).toBeUndefined();
    }
  });

  it("keeps Repowise-generated agent guidance outside source formatting", () => {
    const config = JSON.parse(read(".oxfmtrc.json"));

    expect(config.ignorePatterns).toContain(".design/backups/standards-catalog-*.json");
    expect(config.ignorePatterns).toContain("AGENTS.md");
    expect(config.ignorePatterns).toContain(".github/copilot-instructions.md");
  });

  it("pins cccc to a prebuilt version and retains strict limits", () => {
    const mise = read("mise.toml");
    expect(mise).toContain('"github:moznion/cccc" = "1.10.3"');
    const config = read("cccc.toml");
    expect(config).toContain("max-cognitive = 10");
    expect(config).toContain("max-cyclomatic = 8");
  });

  it("enforces recorded architecture boundaries", () => {
    const config = read(".dependency-cruiser.cjs");
    expect(config).toContain("no-circular");
    expect(config).toContain("no-core-to-adapters");
    expect(config).toContain("no-data-to-ui");
    expect(config).toContain("no-production-to-tests");
    expect(config).toContain("entrypoint-boundary-from-app");
    expect(config).toContain("entrypoint-boundary-across-packages");
    expect(config).toContain("tests-through-entrypoints");
    expect(config).toContain("tests-folder-is-private");
  });
});

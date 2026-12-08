import { describe, expect, it } from "vitest";
import type { RegistryDirectoryResult } from "../../src/registry-explorer/core/registryDirectory";
import type { Registry } from "../../src/registry-explorer/core/registry.schema";
import {
  renderRegistryDirectory,
  renderRegistryDirectoryControls,
} from "../../src/registry-explorer/ui/registryDirectoryView";

describe("renderRegistryDirectory", () => {
  it("renders library-style registry cards with source-backed icons and direct homepage links", () => {
    const body = root();
    renderRegistryDirectory(root(), body, result(), {
      layout: "grid",
    });

    expect(body.innerHTML).toContain("@registrydirectory");
    expect(body.innerHTML).toContain("13,544 items");
    expect(body.innerHTML).toContain("Current");
    expect(body.innerHTML).toContain("data-registry-icon-image");
    expect(body.innerHTML).toContain('href="/Registry-Atlas/@registrydirectory"');
    expect(body.innerHTML).toContain("data-directory-open");
    expect(body.innerHTML).not.toContain("registry-directory-open");
    expect(body.innerHTML).toContain('href="https://registry.directory/"');
    expect(body.innerHTML).toContain(">Homepage <svg");
    expect(body.innerHTML).toContain("data-directory-grid");
    expect(body.innerHTML).toContain('data-directory-layout="grid"');
    expect(body.innerHTML).toContain("data-directory-card");
    expect(body.innerHTML).toContain("data-directory-copy");
    expect(body.innerHTML).not.toContain("registry-directory-copy");
    expect(body.innerHTML).not.toContain("View registry");
    expect(body.innerHTML).not.toContain("registry-directory-controls");
  });

  it("renders sort navigation before asset types without duplicate source rows", () => {
    const html = renderRegistryDirectoryControls({
      layout: "list",
      sort: "item-count-desc",
      registryCount: 430,
      assetCounts: {
        component: 420,
        block: 280,
        page: 90,
        template: 45,
        theme: 12,
        icon: 16,
        other: 4,
      },
      selectedAssetKinds: ["block"],
    });

    expect(html).not.toContain("shadcn directory");
    expect(html).toContain("ui-popover");
    expect(html).not.toContain("<nav");
    expect(html).toContain('data-registry-sort-value="item-count-desc"');
    expect(html).toMatch(/data-registry-sort-value="item-count-desc"[^>]*aria-pressed="true"/);
    expect(html).toContain('data-registry-asset-value="block"');
    expect(html).toMatch(/data-registry-asset-value="block"[^>]*aria-pressed="true"/);
    expect(html).toContain(">Blocks<");
    expect(html).toContain("280");
    expect(html).not.toContain('type="checkbox"');
    expect(html).not.toContain('type="radio"');
    expect(html).not.toContain("Canonical category");
    expect(html).not.toContain("data-registry-layout");
  });

  it.each(["javascript:alert(1)", "https://user:pass@registry.directory", "//untrusted.example"])(
    "does not expose an unsafe registry homepage: %s",
    (url) => {
      const view = result();
      view.entries[0]!.registry.url = url;
      const body = root();
      renderRegistryDirectory(root(), body, view);
      expect(body.innerHTML).not.toContain(">Homepage <svg");
      expect(body.innerHTML).not.toContain('href="javascript:');
      expect(body.innerHTML).not.toContain("user:pass@");
    },
  );

  it("renders bounded registry chunks with incremental loading", () => {
    const body = root();
    renderRegistryDirectory(root(), body, {
      ...result(),
      total: 392,
      page: 2,
      pageSize: 32,
      pageCount: 13,
      hasPreviousPage: true,
      hasNextPage: true,
    });

    expect(body.innerHTML).toContain("33–64 of 392 registries");
    expect(body.innerHTML).toContain("data-scroll-load-more");
    expect(body.innerHTML).toContain("data-scroll-sentinel");
    expect(body.innerHTML).not.toContain("catalog-pagination");
  });
});

function root(): HTMLElement {
  // SAFETY: This test creates an in-memory DOM stub with the methods exercised by the renderer, not a browser-owned element.
  return { innerHTML: "" } as HTMLElement;
}

function result(): RegistryDirectoryResult {
  return {
    entries: [{ registry: registry(), itemCount: 13544, coverage: "current" }],
    total: 1,
    page: 1,
    pageSize: 32,
    pageCount: 1,
    hasPreviousPage: false,
    hasNextPage: false,
    coverageCounts: {
      current: 1,
      stale: 0,
      empty: 0,
      failed: 0,
    },
  };
}

function registry(): Registry {
  return {
    name: "@registrydirectory",
    url: "https://registry.directory",
    description: "The explorer for the shadcn registry ecosystem.",
    atlas: {
      aliases: [],
      coverageStatus: "verified",
      confidence: "high",
      notes: "",
      catalogStatus: "available",
    },
    itemSummaries: [],
  };
}

it("renders a documented release date and a separate safe evidence link", () => {
  const view = result();
  view.entries[0]!.registry.recency = {
    releasedAt: "2026-12-06T00:00:00Z",
    releaseSource: "https://github.com/example/repo/releases/tag/v1",
    releaseSubject: "example/repo@v1",
  };
  const body = root();
  renderRegistryDirectory(root(), body, view);
  expect(body.innerHTML).toContain("Released");
  expect(body.innerHTML).toContain('datetime="2026-12-06T00:00:00Z"');
  expect(body.innerHTML).toContain('href="https://github.com/example/repo/releases/tag/v1"');
  expect(
    body.innerHTML.indexOf('href="https://github.com/example/repo/releases/tag/v1"'),
  ).toBeGreaterThan(body.innerHTML.indexOf("</a>"));
  view.entries[0]!.registry.recency.releaseSource = "javascript:alert(1)";
  renderRegistryDirectory(root(), body, view);
  expect(body.innerHTML).not.toContain("javascript:alert");
});

it("labels upstream health, ranking and local availability independently", () => {
  const view = result();
  view.entries[0]!.registry.monitoring = {
    health: { status: "degraded", checkedAt: new Date().toISOString(), score: 45 },
    ranking: { score: 83, itemCount: 14 },
  };
  const body = root();
  renderRegistryDirectory(root(), body, view);
  expect(body.innerHTML).toContain("Upstream: Degraded");
  expect(body.innerHTML).toContain("Ranking 83");
  expect(body.innerHTML).toContain("Atlas: Current");
});

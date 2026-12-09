import { TEST_CATALOG_POLICY } from "../fixtures/testCatalogPolicy";
import { describe, expect, it } from "vitest";
import { parseCatalogPolicy } from "#app/registry-explorer/core/catalog/catalogPolicy";
import type { CatalogQueryResult } from "#app/registry-explorer/core/routes/catalogQuery";
import type { Registry } from "#app/registry-explorer/core/registry.schema";
import { renderRegistryCollection } from "#app/registry-explorer/ui/registry/registryCollectionView";

describe("renderRegistryCollection", () => {
  it("routes the same component according to its explicit registry policy", () => {
    const iconPolicy = parseCatalogPolicy(taxonomy(), {
      registryDefaults: { "@registrydirectory": "icon" },
    });

    const pagePolicy = parseCatalogPolicy(taxonomy(), {
      registryDefaults: { "@registrydirectory": "page" },
    });

    const iconBody = root();
    const pageBody = root();

    renderRegistryCollection(root(), iconBody, registry(), result(), { policy: iconPolicy });
    renderRegistryCollection(root(), pageBody, registry(), result(), { policy: pagePolicy });

    expect(iconBody.innerHTML).toContain('data-view-item-kind="icon"');
    expect(pageBody.innerHTML).toContain('data-view-item-kind="page"');
  });

  it("puts the real component inventory before secondary registry diagnostics", () => {
    const header = root();
    const body = root();

    renderRegistryCollection(header, body, registry(), result(), {
      policy: TEST_CATALOG_POLICY,
      coverage: "current",
    });

    expect(header.innerHTML).toContain("@registrydirectory");
    expect(header.innerHTML).toContain("13,544 items");
    expect(header.innerHTML).toContain(">Current<");
    expect(header.innerHTML).not.toContain("Current catalog");
    expect(body.innerHTML).toContain("registry-profile-layout");
    expect(body.innerHTML).toContain("registry-profile-summary-rail");
    expect(body.innerHTML).toContain("registry-profile-inventory");
    expect(body.innerHTML).toContain("<h2>Items</h2>");
    expect(body.innerHTML).toContain('data-view-item-slug="tree/menu-navigation-tree"');
    expect(body.innerHTML).not.toContain("Official shadcn facts");
    expect(body.innerHTML).not.toContain("Catalog not verified");
    expect(body.innerHTML).not.toContain("Copy install");
    // The shell owns the single route-level homepage action, avoiding duplicate links.
    expect(header.innerHTML).not.toContain(">Visit registry homepage</a>");
  });

  it("shows grounded library type links and no fabricated zero-count category", () => {
    const header = root();
    const body = root();
    renderRegistryCollection(header, body, registry(), result(), {
      policy: TEST_CATALOG_POLICY,
      assetCounts: { component: 12, block: 3, template: 0 },
      selectedKind: "block",
    });
    expect(body.innerHTML).toContain('href="/Registry-Atlas/@registrydirectory"');
    expect(body.innerHTML).toContain('href="/Registry-Atlas/@registrydirectory/blocks"');
    expect(body.innerHTML).toContain('href="/Registry-Atlas/@registrydirectory/components"');
    expect(body.innerHTML).not.toContain('href="/Registry-Atlas/@registrydirectory/templates"');
    expect(body.innerHTML).toContain('aria-current="page">Blocks');
  });

  it("routes a promoted block to its first-class block detail route", () => {
    const header = root();
    const body = root();
    const promoted = result();
    promoted.items = [
      {
        ...promoted.items[0]!,
        id: "@registrydirectory:app-shell",
        slug: "app-shell",
        displayName: "App Shell",
        categories: [],
        item: {
          name: "app-shell",
          title: "App Shell",
          type: "registry:block",
          kind: "block",
          canonical: {
            taxonomyVersion: "v1",
            primary: "application/app-shell",
            path: ["application", "application/app-shell"],
          },
        },
        routePath: "/Registry-Atlas/@registrydirectory/components/app-shell",
      },
    ];
    promoted.total = 1;
    promoted.pageCount = 1;
    promoted.hasNextPage = false;

    renderRegistryCollection(header, body, registry(), promoted, {
      policy: TEST_CATALOG_POLICY,
      coverage: "current",
      controls: '<button data-catalog-canonical-value="application/app-shell">App Shell</button>',
    });

    expect(body.innerHTML).toContain('data-catalog-canonical-value="application/app-shell"');
    expect(body.innerHTML).toContain('href="/Registry-Atlas/@registrydirectory/blocks/app-shell"');
    expect(body.innerHTML).not.toContain("data-catalog-category-value");
  });
});

function root(): HTMLElement {
  // SAFETY: This test creates an in-memory DOM stub with the methods exercised by the renderer, not a browser-owned element.
  return { innerHTML: "" } as HTMLElement;
}

function registry(): Registry {
  return {
    name: "@registrydirectory",
    url: "https://registry.directory",
    description: "Registry directory.",
    atlas: {
      aliases: [],
      coverageStatus: "inferred",
      confidence: "medium",
      notes: "",
      catalogStatus: "available",
    },
    itemSummaries: [],
  };
}

function result(): CatalogQueryResult {
  const registryValue = registry();

  return {
    items: [
      {
        id: "@registrydirectory:tree/menu-navigation-tree",
        namespace: "@registrydirectory",
        registry: registryValue,
        slug: "tree/menu-navigation-tree",
        displayName: "Navigation tree",
        type: "registry:component",
        categories: ["navigation"],
        reviewed: false,
        item: {
          name: "tree/menu-navigation-tree",
          type: "registry:component",
          categories: ["navigation"],
        },
        routePath: "/Registry-Atlas/@registrydirectory/components/tree/menu-navigation-tree",
      },
    ],
    total: 13544,
    page: 1,
    pageSize: 32,
    pageCount: 424,
    hasPreviousPage: false,
    hasNextPage: true,
  };
}

function taxonomy() {
  return {
    version: "v1",
    roots: [
      {
        id: "application",
        label: "Application",
        aliases: [],
        what: "Application",
        notFor: [],
        examples: [],
        children: [],
      },
    ],
  };
}

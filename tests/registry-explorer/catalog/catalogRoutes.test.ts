import { TEST_CATALOG_POLICY } from "../fixtures/testCatalogPolicy";
import { describe, expect, it } from "vitest";
import {
  catalogRoutePath,
  parseCatalogBrowseQuery,
  parseCatalogRoute,
  serializeCatalogBrowseQuery,
  type CatalogRoute,
} from "#app/registry-explorer/core/routes/catalogRoutes";

const BASE = "/Registry-Atlas/";

describe("catalogRoutes", () => {
  it("persists component type facets independently of reviewed taxonomy versions", () => {
    const parsed = parseCatalogBrowseQuery(
      new URLSearchParams("componentType=avatar&componentType=badge&componentType=not-a-real-type"),
      TEST_CATALOG_POLICY,
    );

    expect(parsed.componentTypes).toEqual(["avatar", "badge"]);
    expect(
      serializeCatalogBrowseQuery(parsed, TEST_CATALOG_POLICY).getAll("componentType"),
    ).toEqual(["avatar", "badge"]);
  });
  it("round-trips the local setup and review routes", () => {
    for (const kind of ["setup", "setup-review"] as const) {
      const path = catalogRoutePath({ kind }, BASE);

      expect(parseCatalogRoute(path, BASE)).toEqual({ kind });
    }
  });

  it("keeps the project root distinct from /components", () => {
    expect(parseCatalogRoute("/Registry-Atlas/", BASE)).toEqual({ kind: "home" });
    expect(parseCatalogRoute("/Registry-Atlas/components", BASE)).toEqual({ kind: "components" });
  });

  it("parses registry, compare, and shareable component-search routes", () => {
    expect(parseCatalogRoute("/Registry-Atlas/registries", BASE)).toEqual({ kind: "registries" });
    expect(parseCatalogRoute("/Registry-Atlas/compare", BASE)).toEqual({ kind: "compare" });
    expect(parseCatalogRoute("/Registry-Atlas/components/s/button", BASE)).toEqual({
      kind: "components",
      pathSearchTerm: "button",
    });
  });

  it("round-trips per-library asset routes", () => {
    const route: CatalogRoute = {
      kind: "registry-assets",
      namespace: "@spaceui",
      assetKind: "block",
    };

    const path = catalogRoutePath(route, BASE);
    expect(path).toBe("/Registry-Atlas/@spaceui/blocks");
    expect(parseCatalogRoute(path, BASE)).toEqual(route);
    expect(parseCatalogRoute("/Registry-Atlas/@spaceui/unsupported", BASE)).toBeNull();
  });

  it("round-trips a registry profile route without encoding the @ namespace marker", () => {
    const route: CatalogRoute = { kind: "registry", namespace: "@registrydirectory" };
    const path = catalogRoutePath(route, BASE);

    expect(path).toBe("/Registry-Atlas/@registrydirectory");
    expect(parseCatalogRoute(path, BASE)).toEqual(route);
  });

  it("round-trips nested component slugs segment-by-segment", () => {
    const route: CatalogRoute = {
      kind: "component",
      namespace: "@agentcn",
      slug: "eve/browser-agent",
    };

    const path = catalogRoutePath(route, BASE);

    expect(path).toBe("/Registry-Atlas/@agentcn/components/eve/browser-agent");
    expect(parseCatalogRoute(path, BASE)).toEqual(route);
  });

  it("preserves encoded characters inside component path segments", () => {
    const route: CatalogRoute = {
      kind: "component",
      namespace: "@demo",
      slug: "menus/context menu",
    };

    const path = catalogRoutePath(route, BASE);

    expect(path).toBe("/Registry-Atlas/@demo/components/menus/context%20menu");
    expect(parseCatalogRoute(path, BASE)).toEqual(route);
  });

  it("keeps only the user-facing registry filter and supported sort in shareable browse state", () => {
    const parsed = parseCatalogBrowseQuery(
      new URLSearchParams(
        "page=3&sort=type&type=registry%3Aui&category=forms&reviewed=reviewed&registry=%40alpha",
      ),
      TEST_CATALOG_POLICY,
    );

    expect(parsed).toEqual({
      page: 3,
      sort: "name",
      itemTypes: [],
      categories: ["forms"],
      componentTypes: [],
      assetKinds: [],
      canonicalIds: [],
      access: [],
      reviewed: "all",
      registryNames: ["@alpha"],
    });

    expect(serializeCatalogBrowseQuery(parsed, TEST_CATALOG_POLICY).toString()).toBe(
      "page=3&registry=%40alpha&category=forms",
    );
    expect(
      parseCatalogBrowseQuery(new URLSearchParams("sort=registry"), TEST_CATALOG_POLICY),
    ).toMatchObject({
      sort: "registry",
      reviewed: "all",
    });
  });

  it("round-trips descending and file-count sort modes", () => {
    for (const sort of ["name-desc", "registry-desc", "files-asc", "files-desc"]) {
      const state = parseCatalogBrowseQuery(
        new URLSearchParams("sort=" + sort),
        TEST_CATALOG_POLICY,
      );

      expect(state.sort).toBe(sort);
      expect(serializeCatalogBrowseQuery(state, TEST_CATALOG_POLICY).get("sort")).toBe(sort);
    }
  });

  it("rejects routes outside the configured base and unsafe traversal segments", () => {
    expect(parseCatalogRoute("/other/components", BASE)).toBeNull();
    expect(parseCatalogRoute("/Registry-Atlas/@demo/components/%2E%2E/secret", BASE)).toBeNull();
    expect(parseCatalogRoute("/Registry-Atlas/not-a-route", BASE)).toBeNull();
  });
});

describe("corrective route parity", () => {
  it("round-trips an author attribution directory without inventing author profiles", () => {
    expect(parseCatalogRoute("/Registry-Atlas/authors", BASE)).toEqual({ kind: "authors" });
    expect(catalogRoutePath({ kind: "authors" }, BASE)).toBe("/Registry-Atlas/authors");
  });
  it("parses the remaining catalog collection routes", () => {
    expect(parseCatalogRoute("/Registry-Atlas/components/explore/ai", BASE)).toEqual({
      kind: "explore",
      collection: "ai",
    });
    expect(parseCatalogRoute("/Registry-Atlas/blocks", BASE)).toEqual({ kind: "blocks" });
    expect(parseCatalogRoute("/Registry-Atlas/pages", BASE)).toEqual({ kind: "pages" });
    expect(parseCatalogRoute("/Registry-Atlas/templates", BASE)).toEqual({ kind: "templates" });
    expect(parseCatalogRoute("/Registry-Atlas/themes", BASE)).toEqual({ kind: "themes" });
    expect(parseCatalogRoute("/Registry-Atlas/themes/editor", BASE)).toEqual({
      kind: "theme-editor",
    });
    expect(parseCatalogRoute("/Registry-Atlas/icons", BASE)).toEqual({ kind: "icons" });
    expect(parseCatalogRoute("/Registry-Atlas/icons/lucide", BASE)).toEqual({
      kind: "icon-family",
      family: "lucide",
    });
    expect(parseCatalogRoute("/Registry-Atlas/icons/c/layout", BASE)).toEqual({
      kind: "icon-category",
      category: "layout",
    });
  });

  it("preserves legacy multi-value browse URLs while using only approved sorts", () => {
    const state = parseCatalogBrowseQuery(
      new URLSearchParams(
        "registry=%40alpha&registry=%40beta&category=forms&category=ai&sort=registry",
      ),
      TEST_CATALOG_POLICY,
    );

    expect(state).toMatchObject({
      registryNames: ["@alpha", "@beta"],
      categories: ["forms", "ai"],
      sort: "registry",
    });
    expect(serializeCatalogBrowseQuery(state, TEST_CATALOG_POLICY).toString()).toBe(
      "sort=registry&registry=%40alpha&registry=%40beta&category=forms&category=ai",
    );
  });

  it("round-trips typed asset detail routes", () => {
    const blockRoute: CatalogRoute = { kind: "block", namespace: "@demo", slug: "dashboard" };
    const pageRoute: CatalogRoute = { kind: "page", namespace: "@demo", slug: "login" };
    expect(catalogRoutePath(blockRoute, BASE)).toBe("/Registry-Atlas/@demo/blocks/dashboard");
    expect(catalogRoutePath(pageRoute, BASE)).toBe("/Registry-Atlas/@demo/pages/login");
    expect(parseCatalogRoute("/Registry-Atlas/@demo/blocks/dashboard", BASE)).toEqual(blockRoute);
    expect(parseCatalogRoute("/Registry-Atlas/@demo/pages/login", BASE)).toEqual(pageRoute);

    const templateRoute: CatalogRoute = {
      kind: "template",
      namespace: "@demo",
      slug: "landing/agency",
    };

    const themeRoute: CatalogRoute = { kind: "theme", namespace: "@demo", slug: "vercel" };
    expect(parseCatalogRoute(catalogRoutePath(templateRoute, BASE), BASE)).toEqual(templateRoute);
    expect(parseCatalogRoute(catalogRoutePath(themeRoute, BASE), BASE)).toEqual(themeRoute);
  });
});

describe("canonical catalog browse URL state", () => {
  it("round-trips canonical ids, accurate asset kinds, and explicit access values", () => {
    const state = parseCatalogBrowseQuery(
      new URLSearchParams(
        "registry=%40alpha&asset=block&asset=component&canonical=application%2Fapp-shell&canonical=ai%2Fchat&access=free&access=paid",
      ),
      TEST_CATALOG_POLICY,
    );

    expect(state).toMatchObject({
      registryNames: ["@alpha"],
      assetKinds: ["block", "component"],
      canonicalIds: ["application/app-shell", "ai/chat"],
      access: ["free", "paid"],
    });
    expect(serializeCatalogBrowseQuery(state, TEST_CATALOG_POLICY).toString()).toBe(
      "registry=%40alpha&asset=block&asset=component&canonical=application%2Fapp-shell&canonical=ai%2Fchat&access=free&access=paid",
    );
  });

  it("ignores unknown canonical ids, invalid kinds, invalid access values, and unsafe facet input", () => {
    const state = parseCatalogBrowseQuery(
      new URLSearchParams(
        "asset=widget&asset=block&canonical=application%2Fnot-real&canonical=application&access=unknown&access=free&canonical=%00bad",
      ),
      TEST_CATALOG_POLICY,
    );

    expect(state.assetKinds).toEqual(["block"]);
    expect(state.canonicalIds).toEqual(["application"]);
    expect(state.access).toEqual(["free"]);
  });
});

it("round-trips a recency sort with its time window", () => {
  const state = parseCatalogBrowseQuery(
    new URLSearchParams("sort=recently-added&days=7"),
    TEST_CATALOG_POLICY,
  );

  expect(state.recencyDays).toBe(7);
  expect(serializeCatalogBrowseQuery(state, TEST_CATALOG_POLICY).get("days")).toBe("7");
  expect(
    parseCatalogBrowseQuery(new URLSearchParams("days=999"), TEST_CATALOG_POLICY).recencyDays,
  ).toBeUndefined();
});

it("round-trips release sorting and time filters", () => {
  const state = parseCatalogBrowseQuery(
    new URLSearchParams("sort=recently-released&days=30"),
    TEST_CATALOG_POLICY,
  );

  expect(state.sort).toBe("recently-released");
  expect(serializeCatalogBrowseQuery(state, TEST_CATALOG_POLICY).toString()).toContain(
    "sort=recently-released",
  );
  expect(state.recencyDays).toBe(30);
});

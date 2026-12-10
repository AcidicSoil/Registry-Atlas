const KINDS = new Set(["component", "block", "page", "template", "theme", "icon", "other"]);

export function normalizeCatalogItemKind(item, namespace, overrides = {}) {
  const categories = Array.isArray(item?.categories)
    ? item.categories.map((value) => String(value).trim().toLowerCase())
    : [];

  if (categories.some((value) => value === "template" || value === "templates")) {
    return "template";
  }

  if (KINDS.has(item?.kind)) return item.kind;
  const reviewed = overrides?.registryDefaults?.[namespace];

  if (KINDS.has(reviewed)) return reviewed;

  if (
    item?.type === "registry:icon" ||
    categories.some((value) => ["icon", "icons", "icon-stack", "morph-icon"].includes(value))
  ) {
    return "icon";
  }

  if (item?.type === "registry:block") return "block";

  if (item?.type === "registry:page") return "page";

  if (item?.type === "registry:style" || item?.type === "registry:theme") return "theme";

  if (
    item?.type === "registry:component" ||
    item?.type === "registry:ui" ||
    item?.type === "registry:item"
  ) {
    return "component";
  }

  return "other";
}

export function withoutStandaloneIconLabels(item) {
  if (item.kind !== "icon" || !item.canonical || item.canonical.primary === null) return item;

  return { ...item, canonical: { ...item.canonical, primary: null, path: [], labels: [] } };
}

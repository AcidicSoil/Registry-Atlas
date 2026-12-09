export function selectCurrentRegistryState(directory, catalog) {
  const registries = directory.filter((registry) => {
    const name = registry.name.startsWith("@") ? registry.name : "@" + registry.name;

    return (
      catalog.evidence[name]?.status === "available" && catalog.itemsByNamespace[name]?.length > 0
    );
  });

  const names = new Set(registries.map(({ name }) => (name.startsWith("@") ? name : "@" + name)));

  const retain = (records) =>
    Object.fromEntries(Object.entries(records).filter(([name]) => names.has(name)));

  return {
    registries,
    evidence: retain(catalog.evidence),
    itemsByNamespace: retain(catalog.itemsByNamespace),
    freshDetailsByNamespace: retain(catalog.freshDetailsByNamespace),
    publication: catalog.publication.filter(([name]) => names.has(name)),
    temporal: catalog.temporal.filter(([name]) => names.has(name)),
  };
}

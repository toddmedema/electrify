// Webpack only. Most site IDs repeat the name followed by a country suffix.
// Only shorten exact matches. Fictional sites and other exceptions stay literal.
function namePrefix(name) {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, "-") + "-";
}

function restore(catalogue) {
  const { columns, extras } = catalogue.sites;
  const fields = Object.entries(columns);
  catalogue.sites = columns.id.map((_, index) => {
    const site = {};
    for (const [field, values] of fields) site[field] = values[index];
    Object.assign(site, extras[index]);
    if (Array.isArray(site.id)) site.id = namePrefix(site.name) + site.id[0];
    return site;
  });
  for (const inventory of Object.values(catalogue.inventories)) {
    inventory.siteIds = inventory.siteIds.map(
      (index) => catalogue.sites[index].id,
    );
  }
  return catalogue;
}

module.exports = function hydroCatalogue(source) {
  const catalogue = JSON.parse(source);
  // The JSON module previously tree-shook this unused research metadata.
  delete catalogue.metadata;
  const indices = new Map();
  for (const [index, site] of catalogue.sites.entries()) {
    indices.set(site.id, index);
    const prefix = namePrefix(site.name);
    if (site.id.startsWith(prefix)) site.id = [site.id.slice(prefix.length)];

    // Omit research annotations, preserving new gameplay fields by default.
    delete site.source;
    delete site.sourceUrl;
    delete site.accessed;
    delete site.datasetVersion;
    delete site.originalValue;
    delete site.originalUnit;
    delete site.notes;
  }
  for (const inventory of Object.values(catalogue.inventories)) {
    delete inventory.researchDisposition;
    inventory.siteIds = inventory.siteIds.map((id) => {
      if (!indices.has(id)) throw new Error(`Unknown Hydro site: ${id}`);
      return indices.get(id);
    });
  }

  // Group repeated values by field for gzip. Keep optional fields sparse so a
  // missing property never comes back as an explicit null.
  const columns = { id: [] };
  for (const field of Object.keys(catalogue.sites[0] ?? {})) {
    if (catalogue.sites.every((site) => Object.hasOwn(site, field))) {
      columns[field] = catalogue.sites.map((site) => site[field]);
      for (const site of catalogue.sites) delete site[field];
    }
  }
  const extras = {};
  for (const [index, site] of catalogue.sites.entries()) {
    if (Object.keys(site).length) extras[index] = site;
  }
  catalogue.sites = { columns, extras };
  const json = JSON.stringify(catalogue);
  return `${namePrefix}
    ${restore}
    module.exports = restore(JSON.parse(${JSON.stringify(json)}));`;
};

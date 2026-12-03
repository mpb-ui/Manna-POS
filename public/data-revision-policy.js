export const CATALOG_REVISIONS = ['products', 'pricing', 'finishings', 'promotions', 'production'];
export const REVISION_GROUPS = [...CATALOG_REVISIONS, 'orders', 'inventory', 'customers', 'permissions', 'cancellations'];
export const viewRevisionGroups = {
  pos: [...CATALOG_REVISIONS, 'inventory', 'customers'],
  master: [...CATALOG_REVISIONS, 'inventory', 'customers', 'permissions'],
  'order-history': ['orders'],
  stock: ['inventory', 'production'],
  reports: [],
  employees: [],
  projects: [],
  none: []
};

export function changedRevisions(applied, observed, groups = Object.keys(observed?.counters || {})) {
  if (!observed) return [];
  return groups.filter(group => Object.hasOwn(observed.counters, group) && (
    !applied || applied.generation !== observed.generation ||
    applied.counters[group] !== observed.counters[group] ||
    group === 'promotions' && applied.promoPhase !== observed.promoPhase
  ));
}

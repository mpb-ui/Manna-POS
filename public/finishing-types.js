// The type groups selection. Pricing, material use and stock timing are independent.
export const FINISHING_TYPES = [
  { id:'CUTTING', label:'Cutting' },
  { id:'LAMINATING', label:'Laminating' },
  { id:'FINISHING', label:'Finishing' }
];
export function finishingType(finishing = {}) {
  if (FINISHING_TYPES.some(type => type.id === finishing.type)) return finishing.type;
  // Existing entries get an initial group. A manually saved type always wins,
  // including after the finishing is renamed.
  const name = `${finishing.name || ''} ${finishing.id || ''}`.toLowerCase();
  if (/lamina|(?:^|[-\s])lam(?:[-\s]|$)/.test(name)) return 'LAMINATING';
  if (/cut|potong|pisau|rounded|sudut\s+bulat/.test(name)) return 'CUTTING';
  return 'FINISHING';
}
export function validateFinishingType(value, fallback = 'FINISHING') {
  if (value === undefined) return fallback;
  if (!FINISHING_TYPES.some(type => type.id === value)) throw new Error('Pilih tipe Cutting, Laminating, atau Finishing');
  return value;
}
export const finishingTypeLabel = finishing => FINISHING_TYPES.find(type => type.id === finishingType(finishing)).label;
export const exclusiveFinishingType = type => type === 'CUTTING' || type === 'LAMINATING';

export function finishingRecords(finishings, { id, code }) {
  return finishings.filter(item => !item.deletedAt && item.id === id && (code === undefined || (item.code ?? '') === code));
}

export function finishingRecordVersionKey({ id, code }) {
  return `finishings/${encodeURIComponent(id)}/${encodeURIComponent(code ?? '')}`;
}

// Existing product IDs resolve to the first Master Data record with that ID.
export function finishingReferences(finishings) {
  const byId = new Map();
  for (const item of finishings) if (!byId.has(item.id)) byId.set(item.id, item);
  return byId;
}

export function groupFinishingTypes(finishings) {
  return FINISHING_TYPES.map(type => ({...type,items:finishings.filter(item=>finishingType(item)===type.id)})).filter(group=>group.items.length);
}

export function finishingDisplayOrder(finishings, saved = {}) {
  return Object.fromEntries(FINISHING_TYPES.map(({ id }) => {
    const remaining = new Set(finishings.filter(item => !item.deletedAt && finishingType(item) === id).map(item => item.id));
    const preferred = Array.isArray(saved?.[id]) ? saved[id] : [];
    return [id, [...preferred.filter(finishingId => remaining.delete(finishingId)), ...remaining]];
  }));
}

export function groupFinishingDisplay(finishings, masterFinishings, saved) {
  const order = finishingDisplayOrder(masterFinishings, saved);
  return groupFinishingTypes(finishings).map(group => {
    const positions = new Map(order[group.id].map((id, index) => [id, index]));
    const position = item => positions.get(item.id) ?? positions.size;
    return { ...group, items: group.items.sort((a, b) => position(a) - position(b)) };
  });
}

export function initializeFinishingTypes(state) {
  for (const finishing of state.finishings || []) finishing.type = finishingType(finishing);
  for (const product of state.products || []) for (const finishing of product.finishing || []) finishing.type = finishingType(finishing);
  // Historical order snapshots are deliberately outside this catalog operation.
}

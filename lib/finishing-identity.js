import { randomUUID } from 'node:crypto';

export function newFinishingId(finishings) {
  const ids = new Set(finishings.map(item => item.id));
  let id;
  do { id = 'fin-' + randomUUID(); } while (ids.has(id));
  return id;
}

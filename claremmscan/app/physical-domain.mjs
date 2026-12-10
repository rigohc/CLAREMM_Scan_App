import { sizeKey } from './inventory-domain.mjs';
import { dynamicSizeKey, productCategory, referenceKey } from './size-runs.mjs';

export const locationFields = [['room', 'Cuarto'], ['zone', 'Zona'], ['shelf', 'Estante']];
export const physicalFilters = Object.fromEntries(locationFields.map(([key, label]) => [key, label]));
export const inactiveLocation = filters => !filters.unlocated && !locationFields.some(([key]) => filters[key]);
export const locationLabel = row => [...locationFields.map(([key]) => row[key]), row.position].filter(Boolean).join(' · ');
export const locationKey = referenceKey;

const events = { assign: 'ProductLocationAssigned', edit: 'ProductLocationUpdated', retire: 'ProductLocationRetired',
  size: 'ProductSizeAdded', entry: 'StockIncreased', run: 'StyleSizeRunAssigned' };
export const physicalSize = (product, size) => productCategory(product) === 'calzado' ? sizeKey(size) : dynamicSizeKey(size);

export function sizeFits(product, run, value) {
  const size = physicalSize(product, value);
  if (!size || !run) return false;
  if (productCategory(product) !== 'calzado') return Boolean(run.size_values?.includes(size));
  const start = Number(run.talla_inicial);
  const stop = Number(run.talla_final);
  const increment = Number(run.incremento) * 2;
  return [1, 2].includes(increment) && Number(size) >= start && Number(size) <= stop &&
    Math.round((Number(size) - start) * 2) % increment === 0;
}

export function physicalIntent(facts, branch, op, input = {}) {
  const product = facts.product;
  return {
    ...input, kind: 'physical', op, branch, productId: product.id, revision: facts.revision,
    eventId: crypto.randomUUID(), event: events[op], style: product.estilo,
    records: [{ id: product.id, color: product.color, corrida: product.corrida }],
  };
}

export function matchesLocations(row, filters, branch) {
  if (inactiveLocation(filters)) return true;
  const locations = (row.physicalLocations || []).filter(place => branch === 'all' || place.branch_id === branch);
  if (filters.unlocated) return !locations.length;
  return locations.some(place => locationFields.every(([key]) => !filters[key] || locationKey(place[key]) === locationKey(filters[key])));
}

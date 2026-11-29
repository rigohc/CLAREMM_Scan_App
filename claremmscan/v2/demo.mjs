import { aggregateStock, captureSeries, daySeries, ALL_BRANCHES } from './data.mjs';

const branches = [
  { id: 'demo-jrz', code: 'JUAREZ', name: 'Juárez' },
  { id: 'demo-nl', code: 'NUEVO_LEON', name: 'Nuevo León' },
];
export const demoContext = {
  demo: true, user: { id: 'demo', email: 'Demo' }, organization: { id: 'demo', name: 'Tienda de muestra' },
  branches, role: 'demo', canOperate: false,
};

const brands = ['FLEXI', 'PIRMA', 'COQUETA', 'COSHI-COSHI', 'MIRLO', 'RIK-LAND'];
const exampleMovements = [
  ['COS901', 'NEGRO', '17.5', 4, 11, 'add', 0, 0],
  ['MIS015', 'LATE NEGRO', '25.0', 6, 15, 'add', 0, 1],
  ['435501', 'NEGRO', '20.5', 12, 8, 'set', 1, 1],
  ['MIR808', 'ROJO', '14.0', 2, 6, 'add', 0, 2],
  ['PIC420', 'BLANCO', '25.5', 8, 23, 'add', 1, 3],
  ['056912', 'CAFÉ', '26.0', 3, 14, 'add', 0, 4],
];

export function loadDemo(branchId, days) {
  const selected = branchId === ALL_BRANCHES ? branches : branches.filter(branch => branch.id === branchId);
  const levels = Array.from({ length: 642 }, (_, index) => {
    const branch = branches[index % 5 === 0 || index % 5 === 3 ? 1 : 0];
    const brand = brands[index % 17 < 6 ? 0 : index % 17 < 10 ? 1 : index % 17 < 13 ? 2 : 3 + index % 3];
    return {
      branch_id: branch.id, quantity: 4 + (index * 7 % 28),
      product_variants: { id: `demo-variant-${index}`, size: (15 + index % 18 / 2).toFixed(1), products: {
        estilo: `R${1000 + Math.floor(index / 3)}`, color: index % 7 === 0 ? 'CAFÉ' : 'NEGRO', marca: brand,
      } },
    };
  });
  const now = new Date();
  const cutoff = daySeries(days, now);
  const counts = [41, 62, 50, 81, 70, 93, 57];
  const captures = cutoff.flatMap(({ key }, index) => Array.from({ length: counts[(index + 7 - days % 7) % 7] }, (_, n) => ({
    created_at: key + 'T17:00:00Z', branchId: branches[n % 3 === 0 ? 1 : 0].id,
  }))).filter(row => branchId === ALL_BRANCHES || row.branchId === branchId);
  const recent = exampleMovements.map(([estilo, color, size, quantity, previous, operation, branch, hours], index) => ({
    id: `demo-${index + 1}`, branch_id: branches[branch].id, branch: branches[branch].name,
    created_at: new Date(now - (hours * 60 + 14) * 60_000).toISOString(), operation, quantity,
    previous_quantity: previous, new_quantity: operation === 'add' ? previous + quantity : quantity,
    reason: operation === 'set' ? 'Conteo de muestra' : 'Captura de muestra',
    product_variants: { size, products: { estilo, color } },
  })).filter(row => branchId === ALL_BRANCHES || row.branch_id === branchId);
  return {
    stock: aggregateStock(levels, selected), activity: captureSeries(captures, days, now), recent,
    reviews: branchId === ALL_BRANCHES ? 18 : branchId === 'demo-jrz' ? 12 : 6,
    saz: branchId === 'demo-nl' ? null : 34, errors: [], readAt: now.toISOString(),
  };
}

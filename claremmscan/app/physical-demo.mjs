import { locationKey, physicalSize, sizeFits } from './physical-domain.mjs';
import { productCategory } from './size-runs.mjs';

export function demoPhysical({ context, getCatalog, getRuns, addRun, increment }) {
  const receipts = new Map();
  const captured = new Map();
  const lookup = id => getCatalog().find(p => p.id === id);
  const branchAllowed = id => context.branches.some(b => b.id === id);
  const locations = row => row.physicalLocations ||= [];
  const revision = product => JSON.stringify([product.corrida, product.size_run_id, product.color]);
  const canChangeRun = ['admin', 'editor'].includes(context.role) && !context.scoped;
  const fail = (code, message) => Object.assign(Error(message), { code });
  function currentRun(product) {
    if (product.size_run) return product.size_run;
    const [start, end] = product.corrida.split('-').map(Number);
    return getRuns().find(run => run.product_type === 'calzado' && run.talla_inicial === start && run.talla_final === end &&
      run.linea === product.linea) || { product_type: 'calzado', talla_inicial: start, talla_final: end, incremento: .5 };
  }
  const forBranch = (rows, branch) => rows.filter(row => branchAllowed(row.branch_id) && (branch === 'all' || row.branch_id === branch));
  for (const [id, branch, room, zone, shelf] of [
    ['cos901-negro','demo-jrz','01','Calzado','A1'], ['cos901-negro','demo-jrz','02','Exhibición','A2'],
    ['cos901-negro','demo-nl','03','Resguardo','B1'], ['demo-ropa-marino','demo-nl','01','Textil','C1'],
  ]) locations(lookup(id)).push({ id: crypto.randomUUID(), product_id: id, branch_id: branch, room, zone, shelf,
    position: '', source: 'manual', revision: 1 });
  function CaptureLocation(intent) {
    const { room, zone, shelf } = intent.location || {};
    if (!room || !shelf) return;
    const item = lookup(intent.product);
    const variant = item.variants.find(v => physicalSize(item, v.size) === intent.size);
    const row = { id: crypto.randomUUID(), product_id: item.id, branch_id: intent.branch, room, zone, shelf,
      size: variant?.size, variant_id: variant?.id, position: '', source: 'capture', revision: 1 };
    const places = locations(item);
    if (!places.some(x => x.branch_id === row.branch_id && x.room === room && x.zone === zone && x.shelf === shelf && x.variant_id === row.variant_id)) places.push(row);
    captured.set(intent.capture, { ...row, location: { room, zone, shelf }, received_at: intent.capturedAt });
  }
  async function facts(id, branch) {
    const product = lookup(id);
    if (!product || branch !== 'all' && !branchAllowed(branch)) throw fail('permission', 'Ficha fuera de alcance.');
    return structuredClone({ product, revision: revision(product), run: currentRun(product), canWrite: context.canOperate, canChangeRun,
      related: getCatalog().filter(p => p.id !== id && p.estilo === product.estilo && productCategory(p) === productCategory(product)),
      runs: getRuns().filter(run => run.product_type === productCategory(product) &&
        (run.product_type !== 'calzado' || run.linea === product.linea)), variants: product.variants,
      locations: forBranch(locations(product), branch), history: forBranch([...captured.values()].filter(row => row.product_id === id), branch) });
  }
  return {
    source: {
      async physicalReady() { return true; },
      physicalFacts: facts,
      async physicalChoices(branch) { return forBranch(getCatalog().flatMap(locations), branch); },
      async physicalCards(ids, branch, filters) {
        const matches = row => Object.entries(filters).every(([key, value]) => locationKey(row[key]) === value);
        return getCatalog().filter(row => ids.includes(row.id)).flatMap(row => forBranch(locations(row), branch)
          .sort((a,b) => Number(matches(b)) - Number(matches(a))).slice(0,2));
      },
    },
    writer: {
      physicalAllowed: true,
      async receipt(intent) { return receipts.get(intent.eventId); },
      async commit(intent) {
        const prior = receipts.get(intent.eventId);
        if (prior) return prior;
        const { branch, op, productId } = intent;
        const item = lookup(productId);
        const { run, canWrite } = await facts(productId, branch);
        if (!canWrite) throw fail('permission', 'Tu cuenta es de consulta.');
        if (intent.revision !== revision(item)) throw fail('conflict', 'La ficha cambió.');
        const place = locations(item);
        if (['edit','retire'].includes(op)) {
          const index = place.findIndex(row => row.id === intent.assignment && row.branch_id === branch && row.revision === intent.assignmentRevision);
          if (index < 0) throw fail('conflict', 'La ubicación cambió.');
          if (op === 'retire') place.splice(index, 1);
          else place[index] = { ...place[index], ...intent.place, position: intent.position, variant_id: intent.variant,
            size: item.variants.find(v => v.id === intent.variant)?.size, revision: place[index].revision + 1 };
        } else if (op === 'assign') {
          if (place.some(row => row.branch_id === branch && (row.variant_id || '') === intent.variant &&
            row.room === intent.place.room && row.zone === intent.place.zone && row.shelf === intent.place.shelf && row.position === intent.position)) {
            throw fail('duplicate', 'Esa ubicación ya está asignada.');
          }
          place.push({ ...intent.place, id: crypto.randomUUID(), product_id: productId, branch_id: branch, source: 'manual', revision: 1,
            variant_id: intent.variant, size: item.variants.find(v => v.id === intent.variant)?.size, position: intent.position });
        } else if (op === 'run') {
          if (!canChangeRun || !intent.confirmRun) throw fail('permission', 'Confirma la corrida con permisos de catálogo.');
          const { definition } = intent;
          const type = productCategory(item);
          let selected = getRuns().find(run => run.id === intent.run);
          if (!selected) {
            selected = { id: crypto.randomUUID(), linea: item.linea, product_type: type, nombre: definition.name || definition.start + '-' + definition.end,
              talla_inicial: Number(definition.start), talla_final: Number(definition.end), incremento: Number(definition.step), size_values: definition.sizes,
              size_system: definition.system };
          }
          if (!sizeFits(item, selected, intent.size) || item.variants.some(v => !sizeFits(item, selected, v.size))) {
            throw fail('validation', 'La corrida debe cubrir la talla nueva y las existentes.');
          }
          addRun(selected, item);
          if (type !== 'calzado') {
            item.size_run = selected;
            item.size_run_id = selected.id;
          }
          item.corrida = type === 'calzado' ? selected.talla_inicial + '-' + selected.talla_final : selected.nombre;
        } else {
          if (!sizeFits(item, run, intent.size)) throw fail('validation', 'La talla está fuera de la corrida.');
          const exists = item.variants.some(v => physicalSize(item, v.size) === intent.size);
          if (op === 'size') {
            if (exists) throw fail('duplicate', 'La talla ya existe en esta ficha.');
            item.variants.push({ id: crypto.randomUUID(), size: intent.size, levels: [] });
          } else {
            if (!exists) throw fail('validation', 'Agrega primero la talla.');
            increment(productId, branch, intent.size, intent.quantity, 'entry', { reason: intent.reason });
          }
        }
        const receipt = { updated: 1, eventId: intent.eventId, event: intent.event };
        receipts.set(intent.eventId, receipt);
        return receipt;
      },
    },
    captureLocation: CaptureLocation,
    report(branch, after, limit) {
      return forBranch(getCatalog().flatMap(p => locations(p).map(row => ({ ...row, style: p.estilo, color: p.color, run: p.corrida }))), branch)
        .filter(row => !after || row.id > after).sort((a,b) => a.id.localeCompare(b.id)).slice(0, limit);
    },
  };
}

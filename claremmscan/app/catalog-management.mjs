import { Button, Drawer, Input, Select, Toast, h, replaceContents } from './components.mjs';
import { userError, workflowError } from './errors.mjs';
import { scanReferenceHints, loadScanReferences } from './scan-references.mjs';
import { dynamicSizeKey, labelPrice, matchesSizeRunBrand, productCategory, productTypes, referenceKey } from './size-runs.mjs';

const fieldLabels = {
  estilo: 'Estilo', color: 'Color', marca: 'Marca', acabado: 'Acabado', material: 'Material',
  linea: 'Línea', sublinea: 'Sublínea', departamento: 'Departamento', clasificacion: 'Clasificación',
  proveedor: 'Proveedor', temporada: 'Temporada', precio: 'Precio (MXN)', costo: 'Costo (MXN)',
  codigo_barras: 'Código de barras', descripcion: 'Descripción',
};
const hints = { marca: 'marca', color: 'color', acabado: 'acabado', material: 'acabado' };
const primary = ['estilo', 'color', 'marca', 'precio'];

export function catalogValues(values, { cost = false } = {}) {
  const fields = Object.keys(fieldLabels).filter(field => field !== 'costo' || cost);
  const text = Object.fromEntries(fields.map(field => [field, String(values[field] ?? '').trim()]));
  if (['estilo','color','marca'].some(field => !text[field])) throw Error('Completa estilo, color y marca.');
  for (const field of ['precio','costo']) {
    if (text[field] && !labelPrice(text[field])) throw Error(fieldLabels[field] + ' debe ser un importe válido.');
    if (text[field]) text[field] = labelPrice(text[field]);
  }
  if (cost && !text.costo) delete text.costo;
  if (!Object.hasOwn(productTypes, values.product_type)) throw Error('Selecciona el tipo de producto.');
  const sizes = String(values.sizes ?? '').trim().split(/[;\n]+/).filter(part => part.trim()).map(dynamicSizeKey);
  if (sizes.some(size => !size) || sizes.length > 100 || new Set(sizes).size !== sizes.length) {
    throw Error('Escribe hasta 100 tallas distintas. Separa las tallas con punto y coma.');
  }
  let runDefinition;
  if (!values.run && values.product_type !== 'calzado' && values.runName) {
    const runSizes = String(values.runSizes || '').split(/[;\n]+/).filter(part => part.trim()).map(dynamicSizeKey);
    if (!runSizes.length || runSizes.some(size => !size) || runSizes.length>100 || new Set(runSizes).size!==runSizes.length) {
      throw Error('Indica tallas válidas y distintas para la nueva corrida.');
    }
    runDefinition = { name: values.runName, system: referenceKey(values.runSystem || 'MX'), sizes: runSizes };
  }
  if (!values.run && !runDefinition) throw Error('Selecciona una corrida compatible o define las tallas de una nueva corrida.');
  const place=Object.fromEntries(['room','zone','shelf','position'].map(key => [key,String(values[key] || '').trim()]));
  if (Object.values(place).some(Boolean) && (!place.room || !place.shelf)) throw Error('Completa cuarto y estante para asignar ubicación.');
  if (runDefinition && sizes.some(size => !runDefinition.sizes.includes(size))) throw Error('Las tallas iniciales deben pertenecer a la corrida nueva.');
  if (values.product_type === 'calzado' && sizes.some(size => !/^[0-9]+\.[05]$/.test(size))) {
    throw Error('Usa tallas enteras o medias para calzado.');
  }
  return { values: { ...text, product_type: values.product_type, run: values.run || '' }, sizes,
    ...(place.room && { place }), ...(runDefinition && { runDefinition }) };
}

export function managementIntent(action, { productId = crypto.randomUUID(), source, values, sizes, reason, revision, reusePhoto, locations, place, runDefinition } = {}) {
  const event = { create: 'CatalogProductUpserted', duplicate: 'CatalogProductDuplicated',
    deactivate: 'CatalogProductDeactivated', reactivate: 'CatalogProductReactivated' }[action];
  return { kind: 'management', action, event, eventId: crypto.randomUUID(), productId, records: [{ id: productId }], confirmed: true,
    ...(source && { sourceId: source.id, sourceRevision: source.updated_at }),
    ...(values && { values, sizes }), ...(reason && { reason, revision }),
    ...(place && { place }), ...(runDefinition && { runDefinition }), ...(reusePhoto && { reusePhoto: true }), ...(locations?.length && { locations }) };
}

function optionsFor(runs, values) {
  return runs.filter(run => run.product_type === values.product_type && matchesSizeRunBrand(run, values.marca) &&
    (values.product_type !== 'calzado' || !values.linea || referenceKey(values.linea) === referenceKey(run.linea)));
}

export function openCatalogEditor({ repository, context, branch, sourceId, initial = {}, onSaved }) {
  const sourceKey = sourceId || initial.draftId || 'new';
  const cost = context.role === 'admin';
  const abort = new AbortController();
  const values = { product_type: 'calzado', ...initial };
  let chosenBranch = branch === 'all' ? context.branches[0]?.id : branch;
  let source;
  let runs = [];
  let locations = [];
  let saving = false;
  let draftReady = false;
  let choice = null;
  const savedLocations = new Set();
  const fields = h('div', { class: 'inventory-filter-form' });
  const note = h('p', { role: 'status' }, 'Abriendo catálogo…');
  const issue = h('p', { role: 'alert', class: 'scan-error', hidden: true });
  const photo = Button({ label:'Guardar y abrir galería',icon:'camera',disabled:true,onClick:() => submit(true) });
  const save = Button({ label: sourceId ? 'Duplicar con saldo cero' : 'Crear con saldo cero', kind: 'primary', disabled: true,
    onClick: () => submit() });
  const draft = Button({ label: 'Guardar borrador', disabled: true, onClick: () => saveDraft() });
  const content = h('div', { class: 'product-tab-content' }, fields, note, issue);
  const dialog = Drawer({ title: sourceId ? 'Duplicar presentación' : 'Nuevo producto', content, actions: [draft, photo, save] });
  dialog.addEventListener('close', () => abort.abort(), { once: true });
  dialog.addEventListener('cancel', event => { if (saving) event.preventDefault(); });
  const show = error => { issue.hidden = !error; issue.textContent = error || ''; };
  function lock(active) {
    saving = active;
    fields.inert = active;
    save.disabled = photo.disabled = active || !draftReady || !repository.managementEditable;
    draft.disabled = active || !draftReady || !repository.catalogDraftAllowed;
    dialog.querySelector('.overlay-heading button').disabled = active;
  }

  function input(field) {
    const id = 'catalog-management-' + field;
    const hint = hints[field] && h('datalist', { id: id + '-options' });
    const fillHints = () => {
      if (hint) replaceContents(hint, scanReferenceHints(hints[field], values[field]).map(value => h('option', { value })));
    };
    const node = Input({ id, label: fieldLabels[field], value: values[field] ?? '', maxlength: field === 'descripcion' ? 2000 : 120,
      required: ['estilo','color','marca'].includes(field),
      onInput: value => {
        values[field] = value; choice = null; fillHints();
        if (['marca','linea'].includes(field)) updateRuns();
      } });
    if (hint) { node.querySelector('input').setAttribute('list', hint.id); fillHints(); }
    if (field !== 'estilo' && field !== 'precio' && field !== 'costo' && field !== 'descripcion' && field !== 'codigo_barras') {
      const combo = hint || h('datalist', { id: id + '-options' });
      const control = node.querySelector('input');
      let timer;
      const lookup = () => {
        const query = values[field] || '';
        void repository.catalogReferences(field,query,'',false,abort.signal).then(rows => {
          if (abort.signal.aborted || (values[field] || '') !== query) return;
          const list = [...new Set([...rows.map(row => row.label), ...scanReferenceHints(hints[field],query)])].slice(0,20);
          replaceContents(combo,list.map(value => h('option',{ value })));
        }).catch(() => {});
      };
      control.setAttribute('list',combo.id);
      control.addEventListener('focus',lookup);
      control.addEventListener('input',() => { clearTimeout(timer); timer = setTimeout(lookup,200); });
      return h('div',{},node,combo);
    }
    return h('div', {}, node, hint);
  }

  const runField = h('div');
  const define = h('div');
  const extra = (key,label,placeholder) => Input({ id:'catalog-management-' + key,label,placeholder,value:values[key] || '',
    onInput:value => { values[key]=value; choice=null; } });
  function updateRuns() {
    const available = optionsFor(runs, values);
    replaceContents(runField, Select({ id: 'catalog-management-run', label: 'Corrida',
      values: [{ id: '', name: 'Seleccionar corrida' }, ...available.map(run => ({
        id: run.id, name: run.linea + ' · ' + (run.nombre || run.talla_inicial + '–' + run.talla_final),
      }))], current: available.some(run => run.id === values.run) ? values.run : '',
      onChange: value => { values.run = value; choice = null; updateDefinition(); } }));
    updateDefinition();
  }
  function updateDefinition() {
    replaceContents(define, values.product_type !== 'calzado' && !values.run && h('details',{}, h('summary',{},'Definir corrida'),
      extra('runName','Nombre de la corrida','Ej. Talla única'),extra('runSystem','Sistema','MX'),
      extra('runSizes','Tallas de la corrida','Ej. ÚNICA o CH; M; G')));
  }

  function paint() {
    const details = h('details', { open: !sourceId && Boolean(initial.estilo) }, h('summary', {}, 'Datos comerciales'),
      h('div', { class: 'inventory-filter-form' },
        Object.keys(fieldLabels).filter(key => !primary.includes(key) && (key !== 'costo' || cost)).map(input)));
    replaceContents(fields,
      Select({ id: 'catalog-management-branch', label: 'Sucursal de operación', current: chosenBranch, values: context.branches,
        onChange: value => { chosenBranch = value; savedLocations.clear(); choice = null; void loadLocations().then(paintLocations); } }),
      Select({ id: 'catalog-management-type', label: 'Tipo de producto', current: values.product_type,
        values: Object.entries(productTypes).map(([id, name]) => ({ id, name })),
        onChange: value => { values.product_type = value; values.run = ''; choice = null; updateRuns(); } }),
      primary.map(input), runField, define,
      Input({ id: 'catalog-management-sizes', label: 'Tallas iniciales', value: values.sizes || '', placeholder: '23.5; 24; 24.5 o CH; M; G',
        onInput: value => { values.sizes = value; choice = null; } }),
      details,
      h('details',{},h('summary',{},'Asignar ubicación'),
        h('div',{ class:'inventory-filter-form' },extra('room','Cuarto'),extra('zone','Zona'),extra('shelf','Estante'),extra('position','Posición'))),
      source && h('fieldset', {}, h('legend', {}, 'Conservar de la ficha de origen'),
        h('label', {}, h('input', { type: 'checkbox', checked: true, onchange: event => {
          values.sizes = event.target.checked ? source.variants.map(row => row.size).join('; ') : '';
          const sizes = document.getElementById('catalog-management-sizes');
          sizes.value = values.sizes; choice = null;
        } }), 'Tallas'),
        source.imagen && h('label', {}, h('input', { type: 'checkbox', checked: values.reusePhoto,
          onchange: event => { values.reusePhoto = event.target.checked; choice = null; } }), 'Referencia PNG para el mismo color')),
      locationFields);
    updateRuns();
  }

  const locationFields = h('div');
  function paintLocations() {
    replaceContents(locationFields, locations.length > 0 && h('fieldset', {}, h('legend', {}, 'Ubicaciones de la sucursal'),
      locations.map(row => h('label', {}, h('input', { type: 'checkbox', checked: savedLocations.has(row.id), onchange: event => {
        if (event.target.checked) savedLocations.add(row.id);
        else savedLocations.delete(row.id);
        choice = null;
      } }), [row.room, row.zone, row.shelf, row.position].filter(Boolean).join(' · ')))));
  }

  async function loadLocations() {
    const selected = chosenBranch;
    const facts = sourceId && selected && await repository.physicalFacts(sourceId, selected, abort.signal).catch(() => null);
    if (selected === chosenBranch && !abort.signal.aborted) locations = (facts?.locations || []).filter(row => !row.variant_id && !row.variantId);
  }

  async function saveDraft() {
    lock(true);
    show('');
    try {
      await repository.saveCatalogDraft(sourceKey, chosenBranch, { ...values, ...(source && { source }), locations: [...savedLocations] });
      note.textContent = 'Borrador guardado en este dispositivo.';
    } catch (error) { show(userError(error, 'guardar el borrador')); }
    finally { lock(false); }
  }

  async function submit(openPhotos=false) {
    if (saving) return;
    lock(true);
    show('');
    try {
      const data = catalogValues(values, { cost });
      if (data.values.run && runs.length && !optionsFor(runs, values).some(run => run.id === data.values.run)) {
        throw Error('La corrida seleccionada dejó de ser compatible.');
      }
      const selected = runs.find(run => run.id === data.values.run);
      if (selected && data.sizes.some(size => Array.isArray(selected.size_values) ? !selected.size_values.includes(size)
        : Number(size) < selected.talla_inicial || Number(size) > selected.talla_final ||
          Math.round((Number(size) - selected.talla_inicial) * 10) % Math.round(selected.incremento * 10) !== 0)) {
        throw Error('Hay tallas fuera de la corrida.');
      }
      choice ||= managementIntent(sourceId ? 'duplicate' : 'create', { source, ...data,
        reusePhoto: values.reusePhoto, locations: [...savedLocations] });
      const receipt = await repository.commit(choice, true, chosenBranch);
      await repository.clearCatalogDraft(sourceKey, chosenBranch).catch(() => {});
      dialog.close();
      Toast({ message: 'Producto guardado con existencia cero.' });
      await onSaved?.(receipt.product,{ photos:openPhotos, reading:{ ...data.values,run:receipt.run || data.values.run } });
    } catch (error) {
      if (error.code === 'catalog_pending') {
        await repository.clearCatalogDraft(sourceKey, chosenBranch).catch(() => {});
        dialog.close();
        Toast({ tone: 'warning', message: error.message });
      } else show(error.code==='duplicate' ? error.message : workflowError(error, 'guardar el producto'));
    } finally { if (dialog.open) lock(false); }
  }

  void (async () => {
    try {
      const saved = await repository.catalogDraft(sourceKey, chosenBranch).catch(() => null);
      if (sourceId) {
        try { source = await repository.catalogSeed(sourceId, abort.signal); }
        catch (error) { if (!saved?.source) throw error; source = saved.source; }
        if (!source) throw Error('La ficha dejó de estar disponible.');
        for (const key of Object.keys(fieldLabels)) if (key !== 'costo' && key !== 'codigo_barras') values[key] = source[key] ?? '';
        values.product_type = productCategory(source);
        values.run = source.run || '';
        values.sizes = source.variants.map(row => row.size).join('; ');
      }
      if (saved) Object.assign(values, saved);
      saved?.locations?.forEach(id => savedLocations.add(id));
      draftReady = true;
      paint();
      lock(false);
      note.textContent = repository.managementEditable ? 'Puedes tomar o subir fotos en la galería de la ficha guardada.'
        : 'Guarda el borrador en este dispositivo. El alta se puede enviar tras recuperar la sesión en línea.';
      await Promise.all([
        repository.catalogRuns(abort.signal).then(rows => { runs = rows; if (!abort.signal.aborted) updateRuns(); }).catch(() => {
          if (!abort.signal.aborted) note.textContent = 'Las corridas estarán disponibles al recuperar conexión.';
        }),
        loadLocations().then(paintLocations), loadScanReferences().then(() => {
          if (abort.signal.aborted) return;
          for (const key of Object.keys(hints)) {
            const node = document.getElementById('catalog-management-' + key + '-options');
            if (node) replaceContents(node, scanReferenceHints(hints[key], values[key]).map(value => h('option', { value })));
          }
        }).catch(() => {}),
      ]);
    } catch (error) { if (!abort.signal.aborted) show(userError(error, 'abrir el formulario')); }
  })();
  return dialog;
}

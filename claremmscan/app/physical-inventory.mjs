import { BranchSelector, Button, ConfirmDialog, Drawer, ErrorState, Input, Select, Toast, h, replaceContents } from './components.mjs';
import { userError } from './errors.mjs';
import { locationFields, locationLabel, physicalIntent, physicalSize, sizeFits } from './physical-domain.mjs';
import { orderedSizes, productCategory } from './size-runs.mjs';

const titles = { assign: 'Asignar ubicación', edit: 'Editar ubicación', retire: 'Retirar ubicación',
  size: 'Agregar talla', entry: 'Registrar entrada', run: 'Cambiar corrida' };
const branchName = (context, id) => context.branches.find(b => b.id === id)?.name || 'Sucursal';
const productLabel = p => [p.estilo, p.color, p.marca, p.corrida].filter(Boolean).join(' · ');
const asOption = (id, name) => ({ id, name });

export function locationInputs(prefix, draft, choices = []) {
  return locationFields.map(([key, label]) => {
    const id = prefix + '-' + key;
    const options = [...new Set(choices.map(row => row[key]).filter(Boolean))];
    return [Input({ id, label, list: id + '-choices', value: draft[key] || '', maxlength: 70,
      onInput: value => { draft[key] = value; } }),
    h('datalist', { id: id + '-choices' }, options.map(value => h('option', { value })))];
  });
}

function feedback(failure) {
  if (failure?.code === 'duplicate') return failure.message;
  return userError(failure, 'guardar el cambio');
}

export function openPhysicalEditor({ productId, branch, context, repository, op, assignment, onSaved }) {
  const controller = new AbortController();
  const request = controller.signal;
  let origin = assignment?.branch_id || (branch === 'all' ? context.branches[0]?.id : branch);
  let id = productId;
  let operation = op;
  let facts;
  let related = [];
  let choices = [];
  let requestVersion = 0;
  let busy = false;
  let submitted;
  const fields = h('div', { class: 'product-form' });
  const notice = h('p', { role: 'alert', class: 'scan-error', hidden: true });
  const draft = { room: assignment?.room || '', zone: assignment?.zone || '', shelf: assignment?.shelf || '',
    position: assignment?.position || '', variant: assignment?.variant_id || '', size: '', quantity: '1', reason: '',
    run: '', start: '', end: '', step: '0.5', name: '', system: '', list: '' };
  const submit = Button({ label: 'Guardar', kind: 'primary', disabled: true, onClick: () => void prepare() });
  const dialog = Drawer({ title: titles[op], content: [fields, notice], actions: [submit] });
  dialog.classList.add('physical-editor');
  dialog.addEventListener('close', () => controller.abort(), { once: true });
  dialog.addEventListener('cancel', event => { if (busy) event.preventDefault(); });
  const locationMode = () => ['assign', 'edit', 'retire'].includes(operation);
  const issue = message => { notice.textContent = message; notice.hidden = !message; };
  const setBusy = active => {
    busy = active;
    fields.inert = active;
    dialog.querySelector('.overlay-heading button').disabled = active;
    submit.disabled = active || !facts?.canWrite || operation === 'run' && !facts?.canChangeRun;
  };

  function changeOperation(value) {
    operation = value;
    submitted = undefined;
    issue('');
    paint();
  }

  async function load() {
    if (!origin) { issue('Selecciona una sucursal autorizada.'); return; }
    const version = ++requestVersion;
    submitted = undefined;
    setBusy(true);
    issue('');
    replaceContents(fields, h('p', { role: 'status' }, 'Consultando la ficha…'));
    try {
      const [data, available] = await Promise.all([
        repository.physicalFacts(id, origin, request),
        locationMode() ? repository.physicalChoices(origin, request).catch(() => []) : [],
      ]);
      if (request.aborted || version !== requestVersion) return;
      facts = data;
      if (id === productId) related = data.related || [];
      choices = available;
      paint();
    } catch (error) {
      if (!request.aborted) replaceContents(fields, ErrorState({ description: userError(error, 'consultar ficha'), retry: load }));
    } finally { if (!request.aborted && version === requestVersion) setBusy(false); }
  }

  function paint() {
    if (!facts) return;
    const product = facts.product;
    const dynamic = productCategory(product) !== 'calzado';
    const input = (key, label, options = {}) => Input({ id: 'physical-' + key, label, value: draft[key], ...options,
      onInput: value => { draft[key] = value; submitted = undefined; if (key === 'size') sizeNotice.textContent = sizeHint(); } });
    const sizeHint = () => {
      if (!draft.size) return '';
      if (!physicalSize(product, draft.size)) return 'Escribe una talla válida para esta ficha.';
      return sizeFits(product, facts.run, draft.size) ? '' : 'La talla queda fuera de la corrida vigente. Elige otra presentación o cambia su corrida.';
    };
    const sizeNotice = h('p', { class: 'product-help', role: 'status' }, sizeHint());
    const all = [facts.product, ...[...related, ...(facts.related || [])].filter((p, i, list) =>
      p.id !== facts.product.id && list.findIndex(other => other.id === p.id) === i)];
    submit.textContent = titles[operation];
    replaceContents(fields, h('p', { class: 'product-help' }, productLabel(product)),
      BranchSelector({ id: 'physical-branch', branches: assignment ? context.branches.filter(b => b.id === origin) : context.branches,
        current: origin, allowAll: false, compact: false, onChange: value => { origin = value; draft.variant = ''; void load(); } }),
      !locationMode() && all.length > 1 && Select({ id: 'physical-presentation', label: 'Color y presentación', current: id,
        values: all.map(p => asOption(p.id, productLabel(p))), onChange: value => {
          id = value; draft.variant = ''; draft.run = ''; void load();
        } }),
      locationMode() && operation !== 'retire' && [locationInputs('physical', draft, choices),
        input('position', 'Posición o nivel (opcional)', { maxlength: 70 }),
        Select({ id: 'physical-variant', label: 'Talla', current: draft.variant, values: [asOption('', 'Toda la ficha'),
          ...facts.variants.map(v => asOption(v.id, v.size))], onChange: value => { draft.variant = value; submitted = undefined; } })],
      operation === 'retire' && h('p', {}, locationLabel(assignment)),
      !locationMode() && [
        operation === 'entry'
          ? Select({ id: 'physical-size', label: 'Talla existente', current: draft.size,
            values: [asOption('', 'Elige una talla'), ...facts.variants.map(v => asOption(v.size, v.size))],
            onChange: value => { draft.size = value; submitted = undefined; sizeNotice.textContent = sizeHint(); } })
          : input('size', operation === 'run' ? 'Talla que debe incluir la corrida' : 'Talla', { list: 'physical-size-options', maxlength: 24,
            placeholder: dynamic ? 'Ej. 32, CH o 2XG' : 'Ej. 23.5' }),
        h('datalist', { id: 'physical-size-options' }, (facts.run?.size_values || []).map(value => h('option', { value }))), sizeNotice,
        operation === 'size' && h('p', { class: 'product-help' }, 'Agrega la variante con cero existencias.'),
        operation === 'entry' && [input('quantity', 'Cantidad a sumar', { type: 'number' }), input('reason', 'Motivo de la entrada', { maxlength: 180 })],
        operation === 'run' && [
          Select({ id: 'physical-run', label: 'Corrida', current: draft.run, values: [asOption('', 'Definir una corrida'),
            ...facts.runs.map(run => asOption(run.id, run.nombre))], onChange: value => { draft.run = value; submitted = undefined; paint(); } }),
          !draft.run && (dynamic
            ? [input('name', 'Nombre de la corrida'), input('system', 'Sistema de tallas', { placeholder: 'MX' }),
              input('list', 'Tallas separadas por punto y coma', { placeholder: 'CH; M; G; 2XG' })]
            : [input('start', 'Primera talla'), input('end', 'Última talla'), Select({ id: 'physical-step', label: 'Incremento', current: draft.step,
              values: [asOption('0.5', 'Medio número'), asOption('1.0', 'Número entero')], onChange: value => { draft.step = value; submitted = undefined; } })]),
          h('p', { class: 'product-help' }, 'La corrida de esta ficha aplica en todas las sucursales. Las cantidades se conservan.'),
        ],
        operation === 'size' && facts.canChangeRun && Button({ label: titles.run, kind: 'quiet', onClick: () => changeOperation('run') }),
        operation === 'run' && Button({ label: titles.size, kind: 'quiet', onClick: () => changeOperation('size') }),
      ]);
    setBusy(busy);
  }

  async function prepare() {
    if (!facts?.canWrite || busy) return;
    issue('');
    try {
      let input;
      if (locationMode()) {
        const place = Object.fromEntries(locationFields.map(([key]) => [key, draft[key].trim()]));
        if (operation !== 'retire' && (!place.room || !place.shelf)) throw Error('Completa cuarto y estante.');
        input = { place, position: draft.position.trim(), variant: draft.variant, assignment: assignment?.id,
          assignmentRevision: assignment?.revision };
      } else {
        const size = physicalSize(facts.product, draft.size);
        if (!size) throw Error('Escribe una talla válida para esta ficha.');
        if (operation !== 'run' && !sizeFits(facts.product, facts.run, size)) {
          throw Error('La talla está fuera de la corrida. Selecciona otra presentación o cambia la corrida.');
        }
        input = { size };
        if (operation === 'entry') {
          input.quantity = Number(draft.quantity);
          input.reason = draft.reason.trim();
          if (!Number.isInteger(input.quantity) || input.quantity < 1 || input.quantity > 100 || input.reason.length < 3) {
            throw Error('Confirma una cantidad de 1 a 100 y escribe el motivo de la entrada.');
          }
        }
        if (operation === 'run') {
          if (draft.run) input.run = draft.run;
          else input.definition = productCategory(facts.product) === 'calzado'
            ? { start: draft.start, end: draft.end, step: draft.step }
            : { name: draft.name, system: draft.system, sizes: orderedSizes({ mode: 'list', list: draft.list }) };
          input.confirmRun = true;
        }
      }
      const candidate = physicalIntent(facts, origin, operation, input);
      // Preserve the same event while the operator retries the same confirmed form.
      const signature = JSON.stringify(input);
      if (!submitted || submitted.signature !== signature) submitted = { intent: candidate, signature };
      if (['entry','retire','run'].includes(operation)) {
        ConfirmDialog({ title: titles[operation], description: operation === 'entry'
          ? `Sumar ${input.quantity} a la talla ${input.size} en ${branchName(context, origin)}.`
          : operation === 'run' ? 'Se cambiará la corrida de esta ficha para todas las sucursales.' : 'Se retirará esta asignación de la ficha.',
        confirmLabel: 'Confirmar', onConfirm: () => void save(submitted.intent) });
      } else await save(submitted.intent);
    } catch (error) { issue(error.message); }
  }

  async function save(intent) {
    setBusy(true);
    issue('');
    try {
      await repository.commit(intent, true, origin);
      dialog.close();
      Toast({ message: operation === 'size' ? 'Talla agregada con existencia cero.' : 'Cambio confirmado.' });
      onSaved?.();
    } catch (error) {
      if (error.code === 'catalog_pending') {
        dialog.close();
        Toast({ tone: 'warning', message: 'Guardado en este dispositivo. Consulta Cambios pendientes.' });
        onSaved?.();
        return;
      }
      issue(feedback(error));
    } finally { if (dialog.open) setBusy(false); }
  }

  void load();
  return dialog;
}

function scopedPending(repository) {
  const content = h('div', { class: 'product-form' });
  const drawer = Drawer({ title: 'Cambios pendientes', content });
  async function render() {
    try {
      const rows = (await repository.pendingChanges()).filter(row => row.intent.kind === 'physical');
      if (!drawer.open) return;
      replaceContents(content, rows.length ? rows.map(row => {
        const status = h('p', { role: 'status' });
        return h('div', {}, h('strong', {}, titles[row.intent.op] + ' · ' + row.intent.style),
          row.state === 'review' ? h('p', {}, 'Requiere revisión en la ficha.') : Button({ label: 'Enviar', onClick: async () => {
            try { await repository.retryChange(row.intent.eventId); await render(); }
            catch (error) { status.textContent = feedback(error); }
          } }), status);
      }) : h('p', {}, 'No hay cambios pendientes en este dispositivo.'));
    } catch (error) { if (drawer.open) replaceContents(content, h('p', {}, feedback(error))); }
  }
  void render();
}

export function ProductLocations({ id, repository, context, branch, signal, onSaved, standalone = false }) {
  let selected = branch === 'all' && standalone ? context.branches[0]?.id : branch;
  let current;
  const panel = h('section', { class: 'product-tab-content physical-panel' });
  const edit = (op, assignment) => openPhysicalEditor({ productId: id, branch: selected, repository, context, op, assignment, onSaved: () => {
    onSaved?.();
    if (!signal.aborted) void load();
  } });
  const branchField = () => BranchSelector({ id: standalone ? 'physical-scope-branch' : 'physical-location-branch',
    branches: context.branches, current: selected, allowAll: !standalone, compact: false, onChange: branch => { selected = branch; void load(); } });

  async function load() {
    current?.abort();
    current = new AbortController();
    const token = AbortSignal.any([signal, current.signal]);
    replaceContents(panel, h('h2', {}, 'Ubicaciones'), h('p', { role: 'status' }, 'Consultando ubicaciones…'));
    try {
      const data = await repository.physicalFacts(id, selected, token);
      if (token.aborted) return;
      const rows = data.locations.slice(0, 200);
      const writable = data.canWrite && repository.physicalEditable;
      replaceContents(panel,
        h('div', { class: 'inventory-section-heading' }, h('div', {}, h('h2', {}, 'Ubicaciones'),
          standalone && h('p', { class: 'product-help' }, productLabel(data.product))),
        writable && Button({ label: 'Asignar ubicación', kind: 'primary', onClick: () => edit('assign') })),
        branchField(),
        standalone && writable && h('div', { class: 'scan-actions' },
          Button({ label: 'Agregar talla', onClick: () => edit('size') }),
          Button({ label: 'Registrar entrada', onClick: () => edit('entry') }),
          Button({ label: 'Cambios pendientes', kind: 'quiet', onClick: () => scopedPending(repository) })),
        h('h3', {}, 'Ubicación física actual'),
        !rows.length && h('p', { class: 'product-help' }, 'Esta ficha no tiene una ubicación asignada en la sucursal seleccionada.'),
        rows.length > 0 && h('ul', { class: 'physical-locations' }, rows.map(row => h('li', {},
          h('div', {}, h('strong', {}, locationLabel(row)), h('p', { class: 'product-help' },
            [branchName(context, row.branch_id), row.size ? 'Talla ' + row.size : 'Toda la ficha',
              row.source === 'capture' ? 'Asignada al confirmar captura' : 'Asignación manual'].join(' · '))),
          writable && h('div', { class: 'scan-actions' },
            Button({ label: 'Editar ubicación', onClick: () => edit('edit', row) }),
            Button({ label: 'Retirar', kind: 'quiet', onClick: () => edit('retire', row) }))))),
        data.locations.length > 200 && h('p', { class: 'product-help' }, 'Se muestran las primeras 200 asignaciones. El reporte incluye todas.'),
        h('details', {}, h('summary', {}, 'Ubicaciones históricas de captura'), data.history.length ? h('ul', {},
          data.history.map(row => h('li', {}, [branchName(context, row.branch_id), locationLabel(row.location || {}),
            row.size, new Date(row.received_at).toLocaleDateString('es-MX')].filter(Boolean).join(' · '))))
          : h('p', { class: 'product-help' }, 'No hay capturas con ubicación en este alcance.')));
    } catch (error) {
      if (!token.aborted) replaceContents(panel, branchField(), ErrorState({ description: userError(error, 'consultar ubicaciones'), retry: load }));
    }
  }
  if (!selected) replaceContents(panel, h('p', {}, 'Selecciona una sucursal autorizada.'));
  else void load();
  return panel;
}

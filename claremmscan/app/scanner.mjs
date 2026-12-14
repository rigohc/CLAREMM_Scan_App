import { openCatalogEditor } from './catalog-management.mjs';
import { exportReviewCorrections, openReviewCorrections, pendingReview as pendingWorkbookRow } from './review-corrections.mjs';
import { navigate } from './navigation.mjs';
import { Button, ConfirmDialog, EmptyState, Icon, Input, PageHeader, Select, StatusBadge, Toast, h, replaceContents } from './components.mjs';
import { colorKey, sizeKey, styleKey } from './inventory-domain.mjs';
import { productHref } from './inventory-repository.mjs';
import { CaptureProductPhoto } from './product-photo.mjs';
import { userError, workflowError } from './errors.mjs';
import { dayKey } from './data.mjs';
import { captureStates, catalogProductType, coversSize, incidents, matchingValidationBatch, shoeCandidateFits, text, timestamp,
  validationBatchKey, validationBatchTotals } from './scan-domain.mjs';
import { canvasBlob, prepareEvidence } from './recognition.mjs';
import { loadScanReferences, scanReferenceHints, scanRunReferences } from './scan-references.mjs';
import { barcodeStatus, dynamicSizeKey, inventoryUnit, isDynamicType, matchesSizeRunBrand, orderedSizes, productTypes, referenceKey } from './size-runs.mjs';

const locations = [['room', 'Cuarto'], ['zone', 'Zona'], ['shelf', 'Estante']];
const readingFields = [['style', 'Estilo'], ['color', 'Color'], ['size', 'Talla'], ['brand', 'Marca'],
  ['material', 'Acabado'], ['price', 'Precio (MXN)'], ['barcode', 'Código de barras']];
const provenanceLabels = { ocr: 'OCR', decoded: 'Código decodificado', inferred: 'Inferido',
  catalog: 'Catálogo', manual: 'Manual' };
const suggestionFields = { style: 'estilo', color: 'color', brand: 'marca', material: 'acabado' };
const referenceFields = new Set(['marca', 'color', 'acabado']);
const emptyRunDraft = () => ({ base: '', mode: 'list', name: '', system: '', list: '', start: '', end: '', step: '' });
const auditNames = { capture: 'Captura', correct: 'Corrección', review: 'Revisión', reject: 'Rechazo',
  confirm: 'Confirmación', import_confirmed: 'Recibo anterior recuperado' };
const sessionStates = { active: 'Activa', paused: 'En pausa', closed: 'Cerrada' };
const dateTime = new Intl.DateTimeFormat('es-MX', { dateStyle: 'medium', timeStyle: 'short' });
const formatDate = value => {
  const date = value && new Date(value);
  return date && Number.isFinite(date.getTime()) ? dateTime.format(date) : '';
};
const locationName = location => locations.map(([key, name]) => location[key] && `${name} ${location[key]}`).filter(Boolean).join(' · ');
const entries = object => Object.entries(object).map(([id, name]) => ({ id, name }));
const badge = state => StatusBadge({ label: captureStates[state], tone: state === 'confirmed' ? 'success' :
  state === 'error' ? 'error' : ['review', 'pending', 'queued'].includes(state) ? 'warning' : 'neutral' });
const all = name => ({ id: '', name });
const countLabel = (count, singular, plural = singular + 's') => count + ' ' + (count === 1 ? singular : plural);
function batchTotalsLabel(rows) {
  const { sizes, quantity } = validationBatchTotals(rows);
  const unit = inventoryUnit(rows[0].reading.productType);
  return `${countLabel(sizes.size, 'talla')} · ${countLabel(quantity, unit, unit === 'par' ? 'pares' : 'piezas')}`;
}
const stockConfirmLabel = (rows, unit) => rows.length > 1
  ? `Confirmar lote (${countLabel(rows.length, unit === 'par' ? 'caja' : 'pieza')})`
  : unit === 'par' ? 'Confirmar pares' : 'Confirmar piezas';
const reviewQueues = { review: 'Por revisar', ready: 'Por confirmar', history: 'Historial' };
const queueFor = row => row.cloudConflict ? 'review' : row.state === 'ready' ? 'ready' :
  ['pending', 'confirmed', 'rejected'].includes(row.state) ? 'history' : 'review';

export function createScannerView({ workflow, context, isOnline, demoEvidence, sessionScope, repository }) {
  const element = h('div', { class: 'module-page scan-workspace' });
  const video = h('video', { autoplay: true, playsinline: true, muted: true, 'aria-label': 'Vista en vivo de las etiquetas' });
  video.muted = true;
  let model = { sessions: [], photos: [], captures: [], hiddenPhotos: new Set(), bytes: 0 };
  let view;
  let stream;
  let cameraRequest = 0;
  let light = false;
  let busy = false;
  let processing = false;
  let closed = false;
  let loadVersion = 0;
  let refreshTimer;
  let draftLocation;
  let draftSessionBranch;
  let branchEdited = false;
  let selectedPhoto;
  let selectedSession;
  let selectedCapture;
  let reviewSessionScope;
  let focusPhoto;
  let productPhoto;
  let edited;
  let message = '';
  let error = '';
  let previewUrl;
  let evidenceKey;
  let manualPhoto = '';
  let showManual = false;
  let photoLimit = 24;
  let reviewLimit = 30;
  const expandedReadingGroups = new Set();
  let reviewQueue = 'review';
  const reviewQueueKey = 'rastro-review-queue:' + (sessionScope || context.organization.id + ':' + context.user.id);
  try {
    const savedQueue = sessionStorage.getItem(reviewQueueKey);
    if (Object.hasOwn(reviewQueues, savedQueue)) reviewQueue = savedQueue;
  } catch { /* Keep the default if tab storage is unavailable. */ }
  let filtersExpanded = false;
  let traceKey = '';
  let traceMessage = '';
  let auditRows = null;
  let auditVersion;
  let auditError = '';
  let manualReading = {};
  let runDraft;
  let runIssue;
  let validationIssue = '';
  let styleHintRequest;
  let runRequest;
  let runTimer;
  let runCatalog;
  let managementReady = false;
  let runError = '';
  let validationNotice = '';
  const filter = { branch: '', session: '', date: '', location: '', incident: '', actor: '', state: '', catalog: '' };
  const branchName = id => context.branches.find(branch => branch.id === id)?.name || 'Sucursal anterior';
  const current = () => model.sessions.find(session => session.status === 'active' && session.actor === context.user.id);
  const viewed = () => model.sessions.find(session => session.id === selectedSession) || current() || model.sessions[0];
  const photographicRows = session => model.photos.filter(photo => photo.sessionId === session?.id && !model.hiddenPhotos.has(photo.id))
    .sort((a, b) => a.sequence - b.sequence);
  const cancelCamera = () => {
    cameraRequest++;
    stream?.getTracks().forEach(track => track.stop());
    stream = null;
    video.srcObject = null;
    light = false;
  };
  const clearPreview = () => {
    evidenceKey = null;
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = null;
  };

  async function refresh() {
    const version = ++loadVersion;
    try {
      const next = await workflow.overview();
      if (closed || version !== loadVersion) return;
      model = next;
      const focused = focusPhoto && next.captures.find(row => row.sessionId === reviewSessionScope &&
        row.photoId === focusPhoto && queueFor(row) === reviewQueue);
      if (focused) { focusPhoto = ''; choose(focused, false); }
      const selected = selectedCapture && model.captures.find(row => row.id === selectedCapture);
      const advance = !busy && view?.route.key === 'revision' && !traceKey && selectedCapture &&
        (!selected || queueFor(selected) !== reviewQueue);
      if (advance) choose(reviewRows()[0], false);
      else if (selected && view?.route.key === 'revision' && runRequest?.signal.aborted) refreshRunCatalog(selected);
      render();
      if (advance) focusReviewDetail();
    } catch (failure) {
      if (!closed) { error = workflowError(failure, 'consultar las lecturas'); render(); }
    }
  }

  async function action(task, success = '', onFailure = failure => { error = workflowError(failure, 'procesar la lectura'); }) {
    if (busy || closed) return;
    busy = true;
    message = '';
    error = '';
    render();
    try {
      await task();
      if (success) message = success;
    } catch (failure) { onFailure(failure); }
    finally { busy = false; if (!closed) await refresh(); }
  }

  function focusRender() {
    const active = document.activeElement;
    const id = element.contains(active) && active.id;
    const selection = id && active.type === 'text' ? [active.selectionStart, active.selectionEnd] : null;
    return () => {
      const target = id && document.getElementById(id);
      if (!target) return;
      target.focus({ preventScroll: true });
      if (selection && target.type === 'text') target.setSelectionRange(...selection);
    };
  }

  function imagePreview(id, empty = 'La evidencia aparecerá aquí.') {
    const content = h('div', { class: 'scan-evidence' });
    if (!id) return h('div', { class: 'scan-evidence scan-evidence--empty' }, Icon('scan', 28), h('span', {}, empty));
    if (id !== evidenceKey) {
      clearPreview();
      evidenceKey = id;
      workflow.evidence(id).then(blob => {
        if (closed || evidenceKey !== id) return;
        previewUrl = blob ? URL.createObjectURL(blob) : '';
        render();
      }).catch(() => {
        if (!closed && evidenceKey === id) { previewUrl = ''; render(); }
      });
    }
    if (previewUrl) content.append(h('img', { src: previewUrl, alt: 'Fotografía de evidencia de las etiquetas' }));
    else content.append(h('p', {}, previewUrl === '' ? 'La evidencia ya no está en este dispositivo.' : 'Abriendo evidencia…'));
    return content;
  }

  function locationFields(prefix, location) {
    return locations.map(([key, name]) => Input({
      id: prefix + '-' + key, label: name, value: location[key] || '',
      onInput: value => { location[key] = text(value); },
    }));
  }
  const emptyFields = () => Object.fromEntries(locations.map(([key]) => [key, '']));

  function sessionPanel(session) {
    const active = current();
    if (session) {
      const own = session.actor === context.user.id;
      const editing = own && session.status === 'active' && !session.cloudConflict && active?.id === session.id;
      if (editing && draftLocation?.id !== session.id) draftLocation = { ...session.location, id: session.id };
      return h('section', { class: 'panel scan-panel' },
        h('div', { class: 'scan-panel-title' }, h('h2', {}, 'Sesión de inventario'), StatusBadge({ label: sessionStates[session.status], dot: false })),
        h('p', { class: 'scan-context' }, context.organization.name, ' · ', branchName(session.branch)),
        h('p', { class: 'scan-meta' }, formatDate(session.startedAt), ' · ', locationName(session.location) || 'Ubicación sin registrar'),
        session.cloudError && h('p', { class: 'scan-error' }, session.cloudConflict
          ? 'Esta sesión tiene cambios de otro dispositivo. Revisa la versión del servidor.'
          : 'No se completó el respaldo de la sesión. Vuelve a sincronizar.'),
        session.cloudConflict && Button({ label: 'Usar sesión del servidor', onClick: () => action(() => workflow.cloud.adopt('sessions', session.id)) }),
        editing && h('form', { class: 'scan-location-form', onsubmit: event => {
          event.preventDefault();
          void action(() => workflow.sessionAction(session.id, 'active', Object.fromEntries(locations.map(([key]) => [key, draftLocation[key]]))), 'Ubicación actualizada.');
        } }, h('div', { class: 'scan-fields' }, locationFields('scan-location', draftLocation)), h('button', { class: 'button button--secondary', type: 'submit', disabled: busy }, 'Guardar ubicación')),
        h('div', { class: 'scan-actions' },
          own && !session.cloudConflict && session.status === 'active' && Button({ label: 'Pausar', disabled: busy, onClick: () => action(async () => {
            await workflow.sessionAction(session.id, 'paused'); cancelCamera();
          }, 'Sesión en pausa.') }),
          own && !session.cloudConflict && session.status === 'paused' && Button({ label: 'Continuar', kind: 'primary', disabled: busy || Boolean(active), onClick: () =>
            action(() => workflow.sessionAction(session.id, 'active'), 'Sesión activa.') }),
          own && !session.cloudConflict && session.status !== 'closed' && Button({ label: 'Cerrar sesión', disabled: busy, onClick: () =>
            ConfirmDialog({ title: 'Cerrar sesión de inventario', description: 'Las lecturas pendientes seguirán disponibles en el Centro de revisión.',
              confirmLabel: 'Cerrar sesión', onConfirm: () => action(async () => { await workflow.sessionAction(session.id, 'closed'); cancelCamera(); }) }) }),
          !active && Button({ label: 'Nueva sesión', onClick: () => {
            selectedSession = 'new'; draftLocation = emptyFields(); selectedPhoto = null; render();
          } })));
    }

    draftLocation ||= emptyFields();
    const preferred = context.branches.some(branch => branch.id === view.branch) ? view.branch : context.branches[0]?.id;
    draftSessionBranch ||= preferred;
    return h('section', { class: 'panel scan-panel' }, h('h2', {}, 'Nueva sesión'),
      h('form', { class: 'scan-location-form', onsubmit: event => {
        event.preventDefault();
        void action(async () => {
          const session = await workflow.createSession(draftSessionBranch, Object.fromEntries(locations.map(([key]) => [key, draftLocation[key]])));
          selectedSession = session.id; manualPhoto = ''; branchEdited = false;
          void navigator.storage?.persist?.().catch(() => {});
        }, 'Sesión iniciada.');
      } },
      h('p', { class: 'scan-context' }, context.organization.name),
      Select({ id: 'scan-branch', label: 'Sucursal', values: context.branches, current: draftSessionBranch, onChange: value => { draftSessionBranch = value; branchEdited = true; } }),
      h('div', { class: 'scan-fields' }, locationFields('scan-new', draftLocation)),
      h('button', { class: 'button button--primary', type: 'submit', disabled: busy || !draftSessionBranch || !workflow.canCapture }, 'Iniciar sesión')));
  }

  async function startCamera() {
    const request = ++cameraRequest;
    const next = await navigator.mediaDevices?.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 } } });
    if (!next) throw Error('Usa HTTPS o localhost para abrir la cámara.');
    if (request !== cameraRequest || view.route.key !== 'escaner' || closed) { next.getTracks().forEach(track => track.stop()); return; }
    stream = next;
    video.srcObject = stream;
    const track = next.getVideoTracks()[0];
    track.addEventListener('ended', () => { if (stream === next) { cancelCamera(); render(); } }, { once: true });
  }

  function importPhotos(session, files, source = 'file', clarification, capturedAt = timestamp()) {
    if (!files.length) return;
    return action(async () => {
      let added = 0;
      let repeated = 0;
      let failed = 0;
      let lastFailure;
      for (const file of files) {
        if (closed) break;
        try {
          const evidence = await prepareEvidence(file);
          const result = await workflow.addEvidence(session.id, evidence, {
            source, name: file.name, capturedAt, clarification, branch: session.branch, location: session.location,
          });
          if (result.duplicate) repeated++;
          else { added++; selectedPhoto = result.photo.id; }
        } catch (failure) { failed++; lastFailure = failure; }
      }
      message = [
        added && (clarification ? countLabel(added, 'foto vinculada', 'fotos vinculadas') + '.' : countLabel(added, 'foto guardada', 'fotos guardadas') + '.'),
        repeated && countLabel(repeated, 'foto repetida', 'fotos repetidas') + '.',
        failed && countLabel(failed, 'foto', 'fotos') + ' sin guardar.',
      ].filter(Boolean).join(' ');
      if (failed) error = workflowError(lastFailure, 'guardar la fotografía');
    });
  }

  function fileButton(label, handler, { multiple = false, disabled = false } = {}) {
    const id = 'scan-file-' + (multiple ? 'multi' : 'clarify');
    const input = h('input', { id, type: 'file', accept: 'image/*', multiple, hidden: true, disabled,
      onchange: event => { const files = [...event.target.files]; event.target.value = ''; handler(files); } });
    return h('span', { class: 'scan-file' }, input, Button({ label, disabled, onClick: () => input.click() }));
  }

  function cameraPanel(session, photos) {
    const open = Boolean(stream);
    const available = session?.status === 'active' && session.actor === context.user.id && !session.cloudConflict && workflow.canCapture;
    const lastPhoto = photos.find(photo => photo.id === selectedPhoto) || photos.at(-1);
    const torch = stream?.getVideoTracks()[0]?.getCapabilities?.().torch;
    const controls = h('div', { class: 'scan-actions scan-camera-actions' },
        context.demo ? Button({id:'scan-demo-photo',label:'Usar foto de muestra',kind:'primary',disabled:busy||!available,
          onClick:async()=>importPhotos(session,[await demoEvidence()])}) : open ? Button({ id: 'scan-shutter', label: 'Tomar foto', kind: 'primary', disabled: busy || !available, onClick: async () => {
          if (!video.videoWidth) { error = 'Espera a que cargue la cámara.'; render(); return; }
          const capturedAt = timestamp();
          const canvas = h('canvas', { width: video.videoWidth, height: video.videoHeight });
          canvas.getContext('2d').drawImage(video, 0, 0);
          try { await importPhotos(session, [await canvasBlob(canvas, .9)], 'camera', undefined, capturedAt); }
          catch (failure) { error = userError(failure, 'guardar la fotografía'); render(); }
        } }) : Button({ id: 'scan-open-camera', label: 'Abrir cámara', kind: 'primary', disabled: busy || !available,
          onClick: () => action(startCamera, '', failure => {
            error = ({
              NotAllowedError: 'Permite el acceso a la cámara en el navegador o agrega una foto.',
              NotFoundError: 'No encontramos una cámara. Agrega una foto o usa captura manual.',
              NotReadableError: 'La cámara está ocupada. Cierra la otra aplicación o agrega una foto.',
            })[failure.name] || userError(failure, 'abrir la cámara');
          }) }),
        context.demo && Button({ id: 'scan-demo-apparel', label: 'Probar etiqueta de ropa', disabled: busy || !available,
          onClick: async () => importPhotos(session,[await demoEvidence('ropa')]) }),
        torch && Button({ label: 'Flash', pressed: light, disabled: busy, onClick: () => action(async () => {
          await stream.getVideoTracks()[0].applyConstraints({ advanced: [{ torch: !light }] });
          light = !light;
        }) }),
        open && Button({ label: 'Cerrar cámara', onClick: () => { cancelCamera(); render(); } }),
        !context.demo && fileButton('Agregar fotos', files => importPhotos(session, files), { multiple: true, disabled: busy || !available }),
        Button({ label: 'Captura manual', disabled: !available, pressed: showManual, onClick: () => { showManual = !showManual; render(); } }));
    return h('section', { class: 'panel scan-panel scan-camera' + (open ? ' scan-camera--active' : '') },
      h('div', { class: 'scan-panel-title' }, h('h2', {}, context.demo ? 'Captura de etiquetas' : 'Cámara y fotografías'),
        !context.demo && StatusBadge({ label: open ? 'Cámara activa' : 'Cámara cerrada', tone: open ? 'success' : 'neutral' })),
      available && h('p', { class: 'scan-meta scan-camera-location' }, branchName(session.branch),
        locationName(session.location) && ' · ' + locationName(session.location)),
      open && h('div', { class: 'scan-viewfinder' }, video, h('span', { class: 'scan-frame', 'aria-hidden': 'true' }),
        h('span', { class: 'scan-guide' }, 'Encuadra las etiquetas')),
      controls,
      showManual && available && manualForm(session, ''),
      captureFlow(session, photos),
      !open && imagePreview(lastPhoto?.id, available ? (context.demo ? 'Usa una etiqueta sintética.' :
        'Abre la cámara o agrega fotos de etiquetas.') : 'Inicia o continúa una sesión para capturar.'));
  }

  function captureFlow(session, photos) {
    if (!session) return null;
    const ownsSession = session.actor === context.user.id && !session.cloudConflict;
    const queued = photos.filter(photo => !photo.discardedFromSession && ['queued', 'processing'].includes(photo.state)).length;
    const failures = photos.some(photo => !photo.discardedFromSession && photo.state === 'error');
    const canProcess = workflow.canCapture && ownsSession && !processing && !busy;
    const focus = model.captures.some(row => row.sessionId === session.id && row.photoId === selectedPhoto &&
      queueFor(row) === 'review') ? selectedPhoto : '';
    return h('div', { class: 'scan-actions scan-next-actions', 'aria-label': 'Procesamiento y revisión', role: 'group' },
      (queued > 0 || processing) && Button({ id: 'scan-process-photos', label: processing ? 'Procesando…' : 'Procesar fotos',
        kind: 'primary', busy: processing, disabled: !canProcess, onClick: () => process(session.id) }),
      failures && Button({ label: 'Reintentar lectura', disabled: !canProcess, onClick: () => process(session.id, true) }),
      Button({ id: 'scan-review-session', label: focus ? 'Revisar captura actual' : 'Revisar esta sesión', trailing: 'arrow', onClick: () => {
        setReviewQueue('review');
        choose(null, false);
        navigate('#/revision/sesion/' + session.id + (focus ? '/foto/' + focus : ''));
      } }));
  }

  function manualForm(session, photoId) {
    return h('form', { class: 'scan-location-form', onsubmit: event => {
      event.preventDefault();
      void action(async () => {
        if (readingFields.every(([key]) => !manualReading[key])) throw Error('Escribe un dato de la etiqueta.');
        const capture = await workflow.manual(session.id, manualReading, photoId);
        setReviewQueue('review');
        filter.state = '';
        choose(capture, false);
        filter.session = session.id;
        manualReading = {};
        manualPhoto = '';
        showManual = false;
        navigate('#/revision/sesion/' + session.id);
      }, 'Lectura guardada para revisión.');
    } }, h('div', { class: 'scan-fields' },
      Select({ id: 'scan-manual-type', label: 'Tipo de producto', current: manualReading.productType || '',
        values: [all('Por identificar'), ...entries(productTypes)], onChange: value => { manualReading.productType = value; } }),
      readingFields.map(([key, label]) => referenceInput({
        id: 'scan-manual-' + key, key, label, value: manualReading[key],
        onInput: value => { manualReading[key] = value; },
      }))),
    h('button', { class: 'button button--primary', type: 'submit', disabled: busy }, 'Guardar lectura'));
  }

  function photoHistory(session, photos) {
    const captures = model.captures.filter(row => row.sessionId === session?.id);
    const ownsSession = session?.actor === context.user.id && !session.cloudConflict;
    return h('section', { class: 'panel scan-panel scan-history' },
      h('div', { class: 'scan-panel-title' }, h('h2', {}, 'Fotos de la sesión'), StatusBadge({ label: `${countLabel(photos.length, 'foto')} · ${countLabel(captures.filter(row => row.photoId && row.state !== 'rejected').length, 'caja')}`, dot: false })),
      !photos.length && h('p', { class: 'scan-meta' }, 'Todavía no hay fotos en esta sesión.'),
      h('ol', { class: 'scan-list' }, photos.slice(0, photoLimit).map(photo => {
        const readings = captures.filter(row => row.photoId === photo.id);
        const removal = ownsSession && workflow.photoRemoval(photo, readings);
        const manual = ['queued', 'error'].includes(photo.state) && !photo.discardedFromSession && workflow.canCapture && ownsSession;
        return h('li', { class: 'scan-list-row' },
          h('div', { class: 'scan-photo-card' + (removal ? ' scan-photo-card--removable' : '') },
            h('button', { type: 'button', class: 'scan-row-button', 'aria-pressed': String(photo.id === selectedPhoto),
              onclick: () => { selectedPhoto = photo.id; render(); } }, h('strong', {}, `Foto ${photo.sequence}`),
            h('small', {}, photo.clarificationOf ? 'Aclaración' : photo.name), badge(photo.state)),
            removal && h('div', { class: 'scan-photo-remove' },
              Button({ label: `Eliminar foto ${photo.sequence}`, title: 'Eliminar foto', icon: 'close', iconOnly: true, kind: 'quiet',
                disabled: busy || processing, onClick: () => confirmPhotoRemoval(session, photo, readings, removal) }))),
          workflow.cloud && h('small', { class: 'scan-meta' }, photo.cloudBackedAt ? 'Evidencia respaldada' : 'Evidencia local'),
          photo.similarTo?.length > 0 && h('small', { class: 'scan-meta' }, 'Foto parecida · requiere revisión'),
          photo.cloudError && h('p', { class: 'scan-error' }, photo.cloudDuplicateOf
            ? 'Esta foto ya existe en el respaldo. Revisa las cajas antes de continuar.'
            : photo.cloudConflict ? 'Hay otra versión de esta foto. Revisa la versión del servidor.'
              : 'No se completó el respaldo de la foto. Vuelve a sincronizar.'),
          photo.cloudConflict && Button({ label: 'Usar foto del servidor', onClick: () => action(() => workflow.cloud.adopt('photos', photo.id)) }),
          photo.error && h('p', { class: 'scan-error' }, 'No se pudo leer esta etiqueta. Reintenta la lectura o captura los datos a mano.'),
          manual && selectedPhoto === photo.id && Button({ label: 'Leer a mano', disabled: busy || processing,
            onClick: () => { showManual = false; manualPhoto = manualPhoto === photo.id ? '' : photo.id; render(); } }),
          manual && manualPhoto === photo.id && manualForm(session, photo.id));
      })),
      photos.length > photoLimit && Button({ label: 'Ver más fotos', onClick: () => { photoLimit += 24; render(); } }));
  }

  function confirmPhotoRemoval(session, photo, readings, removal) {
    const description = removal === 'archive'
      ? 'La foto se quitará de la sesión en este dispositivo. Las lecturas pendientes se rechazarán y se conservará la evidencia de auditoría.'
      : readings.length ? 'La foto y sus lecturas se eliminarán de este dispositivo.' : 'La foto se eliminará de este dispositivo.';
    return ConfirmDialog({ title: `Eliminar foto ${photo.sequence}`, description, confirmLabel: 'Eliminar foto', destructive: true,
      onConfirm: () => action(async () => {
        const result = await workflow.removePhoto(session.id, photo.id);
        if (selectedPhoto === photo.id) selectedPhoto = null;
        if (manualPhoto === photo.id) { manualPhoto = ''; manualReading = {}; }
        if (readings.some(row => row.id === selectedCapture)) choose(null, false);
        message = result === 'archive' ? 'Foto retirada de la sesión.' : 'Foto eliminada.';
      }) });
  }

  async function process(sessionId, retry = false) {
    if (processing || busy || closed) return;
    processing = true;
    error = '';
    render();
    try {
      await workflow.process(sessionId, retry);
      message = 'Terminó el procesamiento. Revisa las lecturas y los posibles errores.';
    } catch (failure) { error = userError(failure, 'leer las etiquetas'); }
    finally { processing = false; if (!closed) await refresh(); }
  }

  function scanner() {
    const viewing = selectedSession === 'new' ? null : viewed();
    const session = current();
    const photos = photographicRows(viewing);
    return [
      PageHeader({ title: 'Escáner', description: 'Captura etiquetas en el orden físico de tu inventario.',
        actions: [workflow.cloud && Button({ label: 'Sincronizar', disabled: busy || !isOnline(), onClick: syncCloud }),
          Button({ label: 'Centro de revisión', href: '#/revision' })] }),
      notice(),
      !workflow.canCapture && h('p', { class: 'scan-notice' }, 'Tu cuenta tiene permisos de consulta.'),
      h('div', { class: 'scan-grid' + (viewing?.status === 'active' ? ' scan-grid--active' : '') },
        h('div', { class: 'scan-main' }, cameraPanel(viewing, photos), photoHistory(viewing, photos)),
        h('aside', { class: 'scan-side' }, sessionPanel(viewing),
          h('section', { class: 'panel scan-panel' }, h('h2', {}, 'Historial de sesiones'),
            ...(model.sessions.length ? [Select({
              id: 'scan-session-history', label: 'Sesión', current: selectedSession === 'new' ? '' : viewing?.id, values: [
                all('Seleccionar sesión'), ...model.sessions.map(item => ({ id: item.id, name: `${branchName(item.branch)} · ${formatDate(item.startedAt)}` })),
              ], onChange: value => {
                selectedSession = value || 'new'; selectedPhoto = null; manualPhoto = ''; photoLimit = 24;
                if (!value) draftLocation = emptyFields();
                if (value !== session?.id) cancelCamera();
                render();
              },
            })] : [h('p', { class: 'scan-meta' }, 'Todavía no hay sesiones.')]),
            h('p', { class: 'scan-meta' }, model.bytes < 1048576 ? `${Math.round(model.bytes / 1024)} KB de evidencia en este dispositivo` : `${(model.bytes / 1048576).toFixed(1)} MB de evidencia en este dispositivo`),
            workflow.canCapture && Button({ label: 'Liberar evidencia antigua', disabled: busy, onClick: () =>
              action(async () => { message = `${await workflow.discardEvidence()} foto(s) liberada(s).`; }) })))),
    ];
  }

  function notice() {
    return h('div', { class: 'scan-feedback', role: 'status', 'aria-live': 'polite' },
      error && h('p', { class: 'scan-error' }, error), message && h('p', { class: 'scan-notice' }, message),
      workflow.draftOnly && h('p', { class: 'scan-notice' },
        'Modo borrador. Las fotos, lecturas y propuestas se guardan en este dispositivo. La confirmación de existencias está deshabilitada.'),
      !isOnline() && h('p', { class: 'scan-notice' }, 'Sin conexión. Puedes agregar fotos y lecturas manuales.',
        !workflow.draftOnly && workflow.canConfirm && ' Los movimientos pendientes se sincronizan al volver la conexión.'));
  }

  function syncCloud() {
    return action(async () => {
      const failure = await workflow.synchronize();
      if (failure) throw failure;
      message = 'Respaldo y revisiones actualizados.';
    });
  }

  function watchAudit(row) {
    if (!workflow.cloud || !row.cloudVersion || auditVersion === row.id + ':' + row.cloudVersion) return;
    auditVersion = row.id + ':' + row.cloudVersion;
    const version = auditVersion;
    auditRows = null;
    auditError = '';
    workflow.cloud.audit(row.id).then(rows => {
      if (closed || version !== auditVersion) return;
      auditRows = rows;
      render();
    }).catch(failure => {
      if (closed || version !== auditVersion) return;
      auditError = workflowError(failure, 'consultar el historial');
      render();
    });
  }

  function choose(row, repaint = true) {
    styleHintRequest?.abort();
    runDraft = null;
    runIssue = null;
    validationNotice = '';
    validationIssue = '';
    selectedCapture = row?.id || null;
    edited = row ? { ...row.reading, candidate: row.candidate, quantity: row.quantity, physicalDistinct: row.physicalDistinct, photo: row.photoId || row.clarification?.[0], reviewReason: row.reviewReason,
      expected: { revision: row.revision, cloudVersion: row.cloudVersion } } : null;
    refreshRunCatalog(row);
    if (row) watchAudit(row);
    if (repaint) render();
  }

  function editType(row, value) {
    edited.productType = value;
    edited.run = '';
    edited.candidate = '';
    runDraft = null;
    runIssue = null;
    validationIssue = '';
    refreshRunCatalog(row);
    render();
  }

  function patchRunFields(row, available) {
    const fields = element.querySelector('#scan-review-runs');
    if (fields) replaceContents(fields, reviewRunFields(row, available));
  }

  function refreshRunCatalog(row, delay = 0) {
    clearTimeout(runTimer);
    runRequest?.abort();
    runRequest = null;
    runCatalog = null;
    runError = '';
    if (!row || !workflow.canCapture || row.intent || ['confirmed', 'rejected', 'pending'].includes(row.state) ||
      row.cloudConflict || !isOnline() || !edited.style || !edited.color || !edited.size) return;

    const request = new AbortController();
    runRequest = request;
    runTimer = setTimeout(async () => {
      try {
        const result = await workflow.reviewOptions(edited, row.branch, request.signal);
        if (request.signal.aborted || selectedCapture !== row.id || closed) return;
        runCatalog = result;
      } catch {
        if (request.signal.aborted || selectedCapture !== row.id || closed) return;
        runError = 'El catálogo no respondió. Valida la lectura para reintentar la consulta de corridas.';
      }
      if (!busy && !runDraft) patchRunFields(row, true);
    }, delay);
  }

  function focusReviewDetail() {
    if (!matchMedia('(max-width: 700px)').matches) return;
    const target = element.querySelector(selectedCapture ? '#scan-reading-detail' : '#scan-queue-' + reviewQueue);
    target?.scrollIntoView({ block: 'start' });
    target?.focus({ preventScroll: true });
  }

  function setReviewQueue(key) {
    reviewQueue = key;
    try { sessionStorage.setItem(reviewQueueKey, key); } catch { /* The current view still retains the queue. */ }
  }

  function reviewFilters() {
    const pick = (key, label, options) => Select({ id: 'scan-filter-' + key, label,
      values: [all('Todos'), ...options], current: filter[key], onChange: value => {
        filter[key] = value;
        if (key === 'state' && value) setReviewQueue(queueFor({ state: value }));
        reviewLimit = 30;
        render();
      } });
    const activeFilters = Object.values(filter).filter(Boolean).length;
    return h('section', { class: 'panel scan-filters' + (filtersExpanded ? ' scan-filters--expanded' : ''), 'aria-label': 'Filtros de revisión' },
      h('div', { class: 'scan-filter-toggle' }, h('button', { class: 'button button--secondary', type: 'button', id: 'scan-filter-toggle',
        'aria-expanded': String(filtersExpanded), 'aria-controls': 'scan-filter-fields', onclick: () => {
          filtersExpanded = !filtersExpanded;
          render();
        } }, 'Filtros' + (activeFilters ? ` (${activeFilters})` : ''))),
      h('div', { class: 'scan-filter-fields', id: 'scan-filter-fields' },
      pick('branch', 'Sucursal', context.branches),
      !reviewSessionScope && pick('session', 'Sesión', model.sessions.map(item => ({ id: item.id, name: formatDate(item.startedAt) + ' · ' + branchName(item.branch) }))),
      Input({ id: 'scan-filter-date', label: 'Fecha', type: 'date', value: filter.date, onInput: value => { filter.date = value; render(); } }),
      Input({ id: 'scan-filter-location', label: 'Ubicación', value: filter.location, placeholder: 'Cuarto, zona o estante',
        onInput: value => { filter.location = value; render(); } }),
      pick('incident', 'Incidencia', entries(incidents)), pick('state', 'Estado', entries(captureStates)),
      pick('actor', 'Usuario', [...new Set([context.user.id, ...model.captures.map(row => row.actor)])]
        .map(id => ({ id, name: id === context.user.id ? context.user.email || id : id }))),
      pick('catalog', 'Revisión de catálogo', [{ id: 'escalated', name: 'Escaladas' }, { id: 'unknown', name: 'Sin coincidencia' }])));
  }

  function unmatchedCatalog(row) {
    if (!pendingWorkbookRow(row)) return false;
    if (['style','color','presentation'].includes(row.incident)) return true;
    return row.incident==='incomplete' && Boolean(row.reading.style && row.reading.color) && !row.candidates.length &&
      !(row.references || []).some(item => styleKey(item.estilo)===styleKey(row.reading.style) &&
        colorKey(item.color)===colorKey(row.reading.color));
  }

  function matches(row, state = filter.state) {
    if (model.hiddenPhotos.has(row.photoId) && state !== 'rejected') return false;
    const { branch, session, date, location, incident, actor, catalog } = filter;
    return (!branch || row.branch === branch) && (!session || row.sessionId === session)
      && (!date || dayKey(row.capturedAt) === date) && (!location || locationName(row.location).toLowerCase().includes(location.toLowerCase()))
      && (!incident || row.incident === incident) && (!state || row.state === state) && (!actor || row.actor === actor)
      && (!catalog || (catalog === 'unknown'
        ? unmatchedCatalog(row) : row.escalated));
  }

  function reviewRows() {
    return model.captures.filter(row => queueFor(row) === reviewQueue && matches(row))
      .sort((a, b) => b.capturedAt.localeCompare(a.capturedAt) || a.ordinal - b.ordinal);
  }

  function reviewGroups(rows) {
    const groups = new Map();
    for (const row of rows) {
      const key = (reviewQueue !== 'history' && validationBatchKey(row)) || row.id;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(row);
    }
    return [...groups.entries()];
  }

  function reviewRowButton(row) {
    return h('button', { class: 'scan-row-button', type: 'button', 'aria-pressed': String(row.id === selectedCapture),
      onclick: () => { choose(row); focusReviewDetail(); } }, h('strong', {}, row.reading.style || 'Estilo pendiente'), badge(row.state),
      h('small', {}, [row.reading.color, row.reading.size, branchName(row.branch)].filter(Boolean).join(' · ')));
  }

  function savedReview(row) {
    return [...readingFields, ['productType'], ['run']]
      .every(([key]) => (row.reading[key] || '') === (edited[key] || '')) && edited.candidate === row.candidate &&
      Number(edited.quantity) === row.quantity && edited.physicalDistinct === row.physicalDistinct &&
      (edited.reviewReason || '') === (row.reviewReason || '') && edited.expected?.revision === row.revision &&
      edited.expected?.cloudVersion === row.cloudVersion;
  }

  function validateVisibleBatch(row, batch) {
    if (row.id === selectedCapture && (!savedReview(row) || runDraft)) {
      validationIssue = 'Guarda los cambios de esta lectura antes de validar el lote.';
      render();
      focusReviewDetail();
      return;
    }
    const candidate = row.candidates.find(item => item.id === row.candidate);
    const group = batch.length > 1;
    ConfirmDialog({ title: group ? 'Validar lote de la misma corrida' : 'Validar caja física distinta',
      description: `${row.reading.style} · ${row.reading.color} · ${candidate?.run || row.reading.run}. ${batchTotalsLabel(batch)} por validar. Confirma que cada lectura corresponde a una unidad física distinta.`,
      confirmLabel: group ? 'Validar lote' : 'Validar caja', onConfirm: () => action(async () => {
        const result = await workflow.validateBatch(row.id, batch);
        choose((await workflow.overview()).captures.find(item => item.id === row.id), false);
        setReviewQueue('ready');
        filter.state = '';
        message = `${countLabel(result.sizes.length, 'talla')} en Por confirmar.`;
      }) });
  }

  function confirmVisibleBatch(row, selection) {
    const batch = selection.length ? selection : [row];
    const current = batch.find(item => item.id === selectedCapture);
    if (current && (!savedReview(current) || runDraft)) {
      validationIssue = 'Guarda los cambios de esta lectura antes de confirmar el lote.';
      render();
      focusReviewDetail();
      return;
    }
    const grouped = batch.length > 1;
    const unit = inventoryUnit(row.reading.productType);
    const candidate = row.candidates.find(item => item.id === row.candidate);
    const unitName = unit === 'par' ? 'caja' : 'pieza';
    const details = grouped
      ? `${row.reading.style} · ${row.reading.color} · ${candidate?.run || row.reading.run}. Se darán de alta ${batchTotalsLabel(batch)} en ${branchName(row.branch)}.`
      : `${countLabel(row.quantity, unit, unit === 'par' ? 'pares' : 'piezas')} de ${row.reading.style} · ${row.reading.color} · ${row.reading.size} en ${branchName(row.branch)}.`;
    ConfirmDialog({ title: grouped ? 'Confirmar lote de cajas' : context.demo ? 'Confirmar captura de muestra' : 'Confirmar existencia física',
      description: details + ' Confirma que cada lectura corresponde a una ' + unitName + ' física distinta, aunque se repita la talla.',
      confirmLabel: stockConfirmLabel(batch, unit), onConfirm: () => action(async () => {
        const acknowledgement = { acknowledgeDistinct: true };
        if (grouped) await workflow.confirmBatch(row.id, batch, acknowledgement);
        else await workflow.confirm(row.id, acknowledgement);
        const ids = new Set(batch.map(item => item.id));
        const settled = (await workflow.overview()).captures.filter(item => ids.has(item.id));
        const confirmed = settled.filter(item => item.state === 'confirmed').length;
        const pending = settled.filter(item => item.intent && (item.state === 'pending' || item.state === 'error' && item.retryable)).length;
        message = confirmed === ids.size ? (grouped ? `${confirmed} cajas confirmadas.` : 'Existencia confirmada.')
          : pending === ids.size ? 'Confirmación guardada en este dispositivo. Pendiente de sincronizar.'
            : `${confirmed} de ${ids.size} lecturas confirmadas. Consulta el estado de las demás en Revisión.`;
      }) });
  }

  function reviewGroup(key, rows) {
    if (rows.length === 1) return h('li', { class: 'scan-list-row' }, reviewRowButton(rows[0]));
    const current = rows.find(item => item.id === selectedCapture);
    const anchor = current || rows[0];
    const run = anchor.candidates.find(item => item.id === anchor.candidate)?.run;
    const ready = anchor.state === 'ready';
    return h('li', { class: 'scan-list-row scan-reading-group' },
      h('button', { class: 'scan-row-button scan-group-button', type: 'button', 'aria-pressed': String(Boolean(current)),
        onclick: () => { choose(anchor); focusReviewDetail(); } },
      h('strong', {}, anchor.reading.style), StatusBadge({ label: batchTotalsLabel(rows), tone: 'info', dot: false }),
      h('small', {}, [anchor.reading.color, run, branchName(anchor.branch)].filter(Boolean).join(' · '))),
      (ready ? workflow.canConfirm : workflow.canCapture && !workflow.draftOnly) && Button({
        label: ready ? 'Confirmar lote' : 'Validar lote', kind: 'quiet', disabled: busy,
        onClick: () => ready ? confirmVisibleBatch(anchor, rows) : validateVisibleBatch(anchor, rows) }),
      h('details', { class: 'scan-group-readings', open: expandedReadingGroups.has(key), ontoggle: event => {
        if (event.target.open) expandedReadingGroups.add(key);
        else expandedReadingGroups.delete(key);
      } }, h('summary', {}, 'Ver ' + countLabel(rows.length, 'lectura')),
      h('ul', { class: 'scan-list' }, rows.map(row => h('li', { class: 'scan-list-row' }, reviewRowButton(row))))));
  }

  function referenceInput({ id, key, label, value, disabled, onInput, hints = [], remoteHints = false }) {
    const field = suggestionFields[key];
    const useCatalog = referenceFields.has(field);
    const list = !disabled && (hints.length || useCatalog || remoteHints) ? id + '-options' : null;
    const options = input => (useCatalog ? scanReferenceHints(field, input, hints) : hints).map(value => h('option', { value }));
    return [
      Input({ id, label, value, disabled, list, onInput: next => {
        if (useCatalog && list) element.querySelector('#' + list)?.replaceChildren(...options(next));
        onInput(next, list);
      } }),
      list && h('datalist', { id: list }, options(value)),
    ];
  }

  function readingInput(row, key, label, available) {
    const field = suggestionFields[key];
    const source = edited.provenance?.[key];
    const changed = (edited[key] || '') !== (row.reading[key] || '');
    const hints = field ? [...new Set([...(row.references || []).map(item => item[field]),
      ...model.captures.filter(item => item.sessionId === row.sessionId).map(item => item.reading[key])].filter(Boolean))].slice(0, 20) : [];
    const styleHints = key === 'style' && available && workflow.styleHints;
    function change(value, list) {
      edited[key] = value;
      edited.provenance = { ...edited.provenance, [key]: { source: 'manual' } };
      if (['style', 'color', 'brand'].includes(key) || key === 'size' && (!runCatalog || !isDynamicType(edited.productType))) {
        refreshRunCatalog(row, 170);
      }
      if (['style', 'color', 'brand', 'size'].includes(key)) {
        patchRunFields(row, available);
      }
      if (!styleHints) return;
      styleHintRequest?.abort();
      if (!isOnline() || value.trim().length < 3) return;
      const request = new AbortController();
      styleHintRequest = request;
      setTimeout(async () => {
        if (request.signal.aborted || closed || selectedCapture !== row.id) return;
        try {
          const suggestions = await styleHints(value, row.branch, request.signal);
          if (request.signal.aborted || closed || selectedCapture !== row.id) return;
          element.querySelector('#' + list)?.replaceChildren(
            ...[...new Set([...suggestions, ...hints])].slice(0, 20).map(option => h('option', { value: option })));
        } catch { /* Local and exact-style suggestions remain available offline. */ }
      }, 250);
    }
    return h('div', { class: key === 'barcode' ? 'scan-barcode-field' : null }, referenceInput({
      id: 'scan-review-' + key, key, label, value: edited[key], disabled: !available, onInput: change, hints, remoteHints: Boolean(styleHints),
    }),
    (changed || source) && h('small', { class: 'scan-meta' }, provenanceLabels[changed && source?.source !== 'catalog' ? 'manual' : source?.source],
      !changed && source?.confidence != null ? ' · ' + Math.round(source.confidence * 100) + '%' : '',
      !changed && source?.confidence != null && source.confidence < .75 ? ' · Verificar' : ''));
  }

  function pendingReview() {
    return { reading: edited, candidate: edited.candidate, quantity: edited.quantity,
      physicalDistinct: edited.physicalDistinct, reviewReason: edited.reviewReason, expected: edited.expected, escalated: false };
  }

  function takeProductPhoto(row) {
    const { style, color } = edited;
    const productId = edited.candidate || row.intent?.product;
    const choice = (runCatalog?.candidates || row.candidates || []).find(item => item.id === productId);
    const target = choice || (productId === row.candidate || productId === row.intent?.product ? row.reading : null);
    if (!productId || !target || styleKey(target.style) !== styleKey(style) || colorKey(target.color) !== colorKey(color)) {
      validationIssue = 'Selecciona primero la ficha que corresponde al estilo y color.';
      render();
      return;
    }
    validationIssue = '';
    productPhoto = CaptureProductPhoto({ productId, style, color, repository, branch: row.branch });
  }

  function saveReading(row) {
    return workflow.review(row.id, pendingReview());
  }

  function createScannedProduct(row, name, shoe) {
    const barcode = edited.barcode === row.reading.barcode ? row.reading.barcodeWarning : barcodeStatus(edited.barcode);
    if (['invalid', 'mismatch'].includes(barcode)) {
      if (runDraft?.shoe) showRunIssue('', 'Revisa el código de barras antes de crear la ficha.');
      else { validationIssue = 'Revisa el código de barras antes de crear la ficha.'; render(); }
      return;
    }
    if (!isOnline()) {
      validationIssue = 'Conéctate para crear la ficha de catálogo.';
      render();
      return;
    }
    ConfirmDialog({ title: 'Crear ficha y validar',
      description: [edited.style, edited.color, edited.brand, edited.material, name].join(' · '),
      confirmLabel: 'Crear ficha y validar', onConfirm: () => action(async () => {
        validationIssue = '';
        const updated = await workflow.createPresentation(row.id, edited, edited.expected, shoe);
        choose(updated);
        message = updated.state === 'ready' ? 'Ficha creada. Lectura disponible en Por confirmar.' :
          'Ficha guardada. La lectura sigue por revisar · ' + incidents[updated.incident] + '.';
      }, '', failure => {
        if (runDraft?.shoe) runIssue = { message: workflowError(failure, 'validar la corrida') };
        else validationIssue = workflowError(failure, 'validar la lectura');
      }) });
  }

  function newShoeDraft() {
    const hinted = globalThis.ClaremmCorridas.parseCorridaText(edited.runHint, edited.line);
    return { shoe: true, line: edited.line || hinted.linea || '', range: hinted.valid ? `${hinted.inicial}-${hinted.final}` : '', step: '0.5' };
  }

  function customShoeRun(row) {
    const field = (key, label) => Input({ id: 'scan-run-' + key, label, value: runDraft[key], disabled: busy,
      onInput: value => { runDraft[key] = value; } });
    const ranges = scanRunReferences((row.references || []).map(item => item.corrida).filter(Boolean), edited.size);
    return h('div', { class: 'scan-fields' }, field('line', 'Línea de calzado'),
      Input({ id: 'scan-run-range', label: 'Corrida (inicial-final)', value: runDraft.range, list: 'scan-shoe-run-options',
        placeholder: 'Ej. 18-21.5', disabled: busy, onInput: value => { runDraft.range = value; } }),
      h('datalist', { id: 'scan-shoe-run-options' }, ranges.map(item => h('option', { value: `${item.start}-${item.end}` }))),
      Select({ id: 'scan-run-step', label: 'Incremento',
        values: [{ id: '0.5', name: '0.5' }, { id: '1.0', name: '1.0 (según catálogo)' }], current: runDraft.step,
        disabled: busy, onChange: step => { runDraft.step = step; } }),
      Button({ label: 'Guardar corrida y validar', kind: 'primary', disabled: busy, onClick: () => {
        const { line, range, step } = runDraft;
        const parsed = String(range || '').replace(/[–—]/g, '-').replace(/\s+/g, '').replace(/,/g, '.').match(/^(\d+(?:\.\d+)?)-(\d+(?:\.\d+)?)$/);
        const run = globalThis.ClaremmCorridas.validateCorrida({ linea: line, inicial: parsed?.[1], final: parsed?.[2], incremento: step });
        if (!run.valid || !coversSize(run, sizeKey(edited.size))) {
          showRunIssue('', run.errors[0] || 'La corrida debe incluir la talla ' + edited.size + '.');
          return;
        }
        createScannedProduct(row, run.nombre, { line, start: parsed[1], end: parsed[2], step });
      } }),
      runIssue && h('p', { class: 'scan-error', role: 'alert' }, runIssue.message));
  }

  function reviewRunFields(row, available) {
    if (runCatalog && row.id === selectedCapture) row = { ...row, candidates: runCatalog.candidates, incident: runCatalog.incident,
      references: runCatalog.references || row.references, shoeRuns: runCatalog.shoeRuns, runChoices: runCatalog.runs || row.runChoices };
    const dynamic = isDynamicType(edited.productType);
    const size = dynamic ? dynamicSizeKey(edited.size) : sizeKey(edited.size);
    const matchedRun = row.runChoices?.find(run => run.id === edited.run && run.product_type === edited.productType);
    const candidates = (row.candidates || []).filter(choice => {
      if (dynamic) return !choice.legacy && choice.type === edited.productType && choice.runId === edited.run &&
        styleKey(choice.style) === styleKey(edited.style) && colorKey(choice.color) === colorKey(edited.color) &&
        matchedRun?.size_values.includes(size);
      return shoeCandidateFits(choice, edited, row.reading);
    });
    const related = dynamic ? [] : (row.candidates || []).filter(choice => !choice.legacy && !isDynamicType(choice.type) &&
      styleKey(choice.style) === styleKey(edited.style) && colorKey(choice.color) === colorKey(edited.color));
    const references = [...new Set(related.map(choice => choice.run).filter(Boolean))];
    const types = new Set((row.references || []).filter(item => styleKey(item.estilo) === styleKey(edited.style) &&
      colorKey(item.color) === colorKey(edited.color)).map(catalogProductType).filter(Boolean));
    const suggested = !dynamic && types.size === 1 && [...types][0];
    const switchType = suggested && { id: 'type:' + suggested, name: 'Usar ' + productTypes[suggested] + ' y elegir corrida' };
    const masterRuns = dynamic || suggested ? [] : (row.shoeRuns || []).filter(run => coversSize(run, size));
    const proposed = masterRuns.find(run => run.id === edited.run);
    const custom = !dynamic && !suggested && available && size && workflow.canDefineShoeRun;
    const savedMismatch = row.incident === 'size' && size === sizeKey(row.reading.size) &&
      styleKey(edited.style) === styleKey(row.reading.style) && colorKey(edited.color) === colorKey(row.reading.color);
    const knownRanges = related.filter(choice => choice.shoeRun);
    const outside = !candidates.length && size && references.length > 0 && (knownRanges.length
      ? knownRanges.every(choice => !coversSize(choice.shoeRun, size)) : savedMismatch);
    return [
      dynamic && dynamicRuns(row, available),
      (!dynamic || candidates.length > 0) && Select({
        id: 'scan-candidate', label: dynamic ? 'Ficha candidata' : 'Corrida',
        values: [all(candidates.length || masterRuns.length || switchType || custom ? 'Seleccionar una opción' : size ? 'Sin corrida compatible' : 'Escribe una talla'),
          ...(switchType ? [switchType] : []),
          ...candidates.map(item => ({ id: item.id, name: [item.run, item.color, item.brand, item.material].filter(Boolean).join(' · ') })),
          ...(masterRuns.length ? [{ name: 'Corridas sugeridas del catálogo', options: masterRuns.map(run => ({
            id: run.id, name: run.linea + ' · ' + run.nombre,
          })) }] : []), ...(custom ? [{ id:'shoe-custom', name:'Capturar otra corrida…' }] : [])],
        current: runDraft?.shoe ? 'shoe-custom' : proposed?.id || (candidates.some(item => item.id === edited.candidate) ? edited.candidate : ''),
        disabled: !available || busy || (!candidates.length && !masterRuns.length && !switchType && !custom),
        onChange: id => {
          runIssue = null;
          if (id === 'shoe-custom' && custom) {
            runDraft = newShoeDraft();
            render();
            return;
          }
          runDraft = null;
          if (switchType && id === switchType.id) { editType(row, suggested); return; }
          if (masterRuns.some(run => run.id === id)) {
            edited.run = id;
            edited.candidate = '';
            edited.provenance = { ...edited.provenance, run: { source: 'catalog' } };
            render();
            return;
          }
          const choice = candidates.find(item => item.id === id);
          if (id && !choice) return;
          if (!dynamic) edited.run = '';
          edited.candidate = id;
          if (choice) {
            const values = { style: choice.style, color: choice.color };
            if (choice.type) Object.assign(values, { productType: choice.type, run: choice.runId, brand: choice.brand, material: choice.material,
              ...(!edited.barcode && choice.barcode && { barcode: choice.barcode }), ...(!edited.price && choice.price > 0 && { price: String(choice.price) }) });
            for (const [key, value] of Object.entries(values)) {
              if (edited[key] === value) continue;
              edited[key] = value;
              edited.provenance = { ...edited.provenance, [key]: { source: 'catalog' } };
            }
          }
          render();
        },
      }),
      outside && h('p', { class: 'scan-error', role: 'status' }, 'Talla fuera de corrida.',
        ' Corrida de referencia · ', references.join(' / ')),
      runDraft?.shoe && custom && customShoeRun(row),
      runError && available && h('p', { class: 'scan-error', role: 'status' }, runError),
    ];
  }

  function showRunIssue(field, message) {
    runIssue = { field, message };
    render();
    if (field) element.querySelector('#scan-run-' + field)?.focus();
  }

  function saveNewRun(row) {
    if (!runDraft.name.trim()) return showRunIssue('name', 'Escribe el nombre de la corrida.');
    if (!runDraft.system.trim()) return showRunIssue('system', 'Indica el sistema de tallas. Si la etiqueta no lo indica, elige Sin especificar.');
    let sizes;
    try { sizes = orderedSizes(runDraft); }
    catch (failure) { return showRunIssue('', failure.message); }
    if (!sizes.includes(dynamicSizeKey(edited.size))) return showRunIssue('', 'La corrida debe incluir la talla ' + edited.size + '.');
    runIssue = null;
    validationIssue = '';
    void action(async () => {
      const run = await workflow.defineRun(row.id, edited, { ...runDraft, sizes });
      edited.run = run.id;
      edited.provenance = { ...edited.provenance, run: { source: 'catalog' } };
      edited.candidate = '';
      const updated = await saveReading(row);
      choose(updated);
      validationNotice = run.id.startsWith('draft:') ? 'Propuesta guardada en este dispositivo.' :
        'Corrida guardada y seleccionada.';
    }, '', failure => { runIssue = { message: workflowError(failure, 'guardar la corrida') }; });
  }

  function dynamicRuns(row, available) {
    const size = dynamicSizeKey(edited.size);
    const brand = edited.brand || edited.brandCandidate || '';
    const registered = (row.runChoices || []).filter(run => run.product_type === edited.productType);
    const selected = registered.find(run => run.id === edited.run);
    const relatedRuns = new Set((row.candidates || []).filter(item => !item.legacy && item.type === edited.productType &&
      styleKey(item.style) === styleKey(edited.style) && colorKey(item.color) === colorKey(edited.color)).map(item => item.runId));
    const brandRuns = registered.filter(run => matchesSizeRunBrand(run, brand) || (!edited.brand && relatedRuns.has(run.id)));
    const wrongBrand = selected && !brandRuns.includes(selected);
    const choices = brandRuns.filter(run => run.size_values.includes(size));
    const outside = selected && !wrongBrand && size && !selected.size_values.includes(size);
    const sizeReferences = size && brand && !choices.length ? brandRuns.filter(run => run.size_brand && !run.id.startsWith('draft:')) : [];
    const relatedRanges = (row.references || []).filter(item => colorKey(item.color) === colorKey(edited.color)).map(item => item.corrida);
    const mayPropose = available && workflow.canProposeRun && Boolean(size);
    const writesMaster = !workflow.draftOnly && workflow.canDefineRun && isOnline();
    const bases = mayPropose ? scanRunReferences(relatedRanges, size).filter(base => base.covers) : [];
    const baseOptions = bases.map(base => ({ id: 'base:' + base.name, name: base.name }));
    const field = (key, label, options) => Input({ id: 'scan-run-' + key, label, value: runDraft[key], disabled: busy,
      error: runIssue?.field === key ? runIssue.message : null, ...options,
      onInput: value => {
        runDraft[key] = value;
        if (runIssue?.field === key) { runIssue = null; render(); }
      } });
    return h('div', { class: 'scan-location-form' },
      Select({ id: 'scan-review-run', label: 'Corrida', values: [all(choices.length || mayPropose ? 'Elegir corrida' : size ? 'Sin corrida compatible' : 'Escribe una talla'),
        ...(choices.length ? [{ name: 'Corridas registradas', options: choices.map(run => ({
          id: run.id, name: [run.nombre, run.size_system, run.size_brand].filter(Boolean).join(' · '),
        })) }] : []),
        ...(bases.length ? [{ name: 'Corridas base CLAREMM', options: baseOptions }] : []),
        ...(mayPropose ? [{ id: 'new-run', name: writesMaster ? 'Crear otra corrida…' : 'Proponer otra corrida…' }] : []),
      ], current: runDraft ? runDraft.base || 'new-run' : wrongBrand ? '' : edited.run || '', disabled: !available || busy || !choices.length && !mayPropose, onChange: value => {
        runIssue = null;
        if (value === 'new-run' && mayPropose) { runDraft = emptyRunDraft(); render(); return; }
        if (value.startsWith('base:')) {
          const base = bases.find(item => 'base:' + item.name === value);
          if (!base || !mayPropose) return;
          runDraft = { ...emptyRunDraft(), base: value, mode: 'range', name: base.name,
            start: base.start, end: base.end, system: runDraft?.system || '' };
          render();
          return;
        }
        if (value && !choices.some(run => run.id === value)) return;
        runDraft = null;
        edited.run = value;
        edited.candidate = '';
        edited.provenance = { ...edited.provenance, run: { source: 'catalog' } };
        render();
      } }),
      edited.run && !selected && h('p', { class: 'scan-meta' }, 'Hay una corrida guardada. Vuelve a validar para consultar sus tallas.'),
      !runDraft && wrongBrand && h('p', { class: 'scan-error', role: 'status' }, 'La corrida guardada es de ', selected.size_brand,
        brand ? '. Elige una para ' + brand + '.' : '. Indica la marca de la etiqueta.'),
      !runDraft && selected && !wrongBrand && h('p', { class: 'scan-meta' }, 'Tallas · ', selected.size_values.join(' · ')),
      !runDraft && sizeReferences.length > 0 && h('div', { class: 'scan-meta' },
        h('p', {}, 'La talla ', edited.size, ' no está en las corridas de ', brand, '.'),
        sizeReferences.map(run => h('p', {}, [run.nombre, run.size_system, run.size_values.join(' · ')].filter(Boolean).join(' · ')))),
      !runDraft && selected?.id.startsWith('draft:') && h('p', { class: 'scan-meta' }, 'Propuesta local'),
      !runDraft && selected?.id.startsWith('draft:') && available && !workflow.draftOnly && workflow.canDefineRun &&
        Button({ label: 'Publicar propuesta en el catálogo', disabled: busy || !isOnline() || outside,
          onClick: () => ConfirmDialog({ title: 'Publicar corrida maestra',
            description: [selected.nombre, selected.size_system, selected.size_values.join(' · ')].join(' · '),
            confirmLabel: 'Publicar corrida', onConfirm: () => action(async () => {
              choose(await workflow.promoteRun(row.id, pendingReview()));
            }, 'Corrida maestra publicada y seleccionada.') }),
        }),
      !runDraft && outside && h('p', { class: 'scan-error', role: 'status' },
        'Talla fuera de corrida. Corrida de referencia · ', selected.nombre),
      available && runDraft && Button({ label: 'Cancelar nueva corrida', disabled: busy,
        onClick: () => { runDraft = null; runIssue = null; render(); } }),
      runDraft?.base && available && h('p', { class: 'scan-meta' }, 'Completa el sistema y el incremento para usar el rango base.'),
      runDraft && available && h('div', { class: 'scan-fields' },
        field('name', 'Nombre'),
        field('system', 'Sistema de tallas', { list: 'scan-run-systems', placeholder: 'MX, EU, Letras…' }),
        h('datalist', { id: 'scan-run-systems' }, ['MX','EU','US','UK','Letras','Sin especificar'].map(value => h('option', { value }))),
        Select({ id: 'scan-run-mode', label: 'Tipo de corrida', values: [{ id: 'list', name: 'Lista ordenada' }, { id: 'range', name: 'Rango numérico' }],
          current: runDraft.mode, onChange: value => { runDraft.mode = value; runDraft.base = ''; render(); } }),
        runDraft.mode === 'range' ? [field('start', 'Inicial'), field('end', 'Final'), field('step', 'Incremento')]
          : field('list', 'Tallas separadas por punto y coma'),
        h('p', { class: 'scan-meta' }, edited.brand ? 'Marca · ' + edited.brand : 'Disponible para todas las marcas de esta categoría.'),
        Button({ id: 'scan-save-run', label: writesMaster ? 'Guardar corrida y seleccionar' : 'Guardar propuesta y seleccionar',
          disabled: busy, onClick: () => saveNewRun(row) }),
        runIssue && !runIssue.field && h('p', { class: 'scan-error', role: 'alert' }, runIssue.message)));
  }

  function reviewDetail(row, visibleRows) {
    if (!row || !edited) return h('section', { class: 'panel scan-panel' }, EmptyState({
      title: traceMessage || 'Selecciona una lectura', description: 'Aquí puedes comparar la etiqueta con la ficha y resolver la lectura.', icon: 'scan',
    }));
    const session = model.sessions.find(item => item.id === row.sessionId);
    const available = workflow.canCapture && !row.cloudConflict && !['confirmed', 'rejected', 'pending'].includes(row.state) && !row.intent;
    const photo = model.photos.find(item => item.id === row.photoId);
    const evidence = [row.photoId, ...row.clarification].filter(Boolean);
    const candidate = (row.candidates || []).find(item => item.id === row.candidate);
    const unit = inventoryUnit(edited.productType);
    const symbolWarning = edited.barcode === row.reading.barcode ? row.reading.barcodeWarning : barcodeStatus(edited.barcode);
    const batch = visibleRows.includes(row) ? matchingValidationBatch(visibleRows, row) : [];
    const readyBatch = batch.filter(item => item.state === 'ready');
    const needsBatchValidation = available && !workflow.draftOnly && row.state === 'review' &&
      (batch.length > 1 || batch.length === 1 && row.incident === 'duplicate');
    const runToCreate = () => {
      if (!available || runDraft || workflow.draftOnly ||
        row.candidate || !edited.style || !edited.color || !edited.brand || !edited.material || !edited.run || edited.run.startsWith('draft:')) return null;
      const barcode = edited.barcode === row.reading.barcode ? row.reading.barcodeWarning : barcodeStatus(edited.barcode);
      if (['invalid', 'mismatch'].includes(barcode)) return null;
      if (!isDynamicType(edited.productType)) {
        if (!workflow.canDefineShoeRun) return null;
        const run = (runCatalog?.shoeRuns || row.shoeRuns || []).find(run => run.id === edited.run && coversSize(run, sizeKey(edited.size)));
        return run && { nombre: run.nombre, shoe: { id: run.id.slice('shoe:'.length) } };
      }
      if (!workflow.canDefineRun) return null;
      const candidates = runCatalog?.candidates || row.candidates;
      if (candidates.some(item => styleKey(item.style) === styleKey(edited.style) && colorKey(item.color) === colorKey(edited.color) &&
        referenceKey(item.brand) === referenceKey(edited.brand) && referenceKey(item.material) === referenceKey(edited.material) &&
        (item.legacy || item.type === edited.productType && item.runId === edited.run))) return null;
      return (runCatalog?.runs || row.runChoices || []).find(run => run.id === edited.run && run.product_type === edited.productType &&
        run.size_values.includes(dynamicSizeKey(edited.size)) && matchesSizeRunBrand(run, edited.brand));
    };
    const confirmLabel = stockConfirmLabel(readyBatch, unit);
    const canConfirmReading = () => row.state === 'ready' && workflow.canConfirm && savedReview(row);
    const primaryLabel = () => canConfirmReading() ? confirmLabel : runToCreate() ? 'Crear ficha y validar' : 'Validar lectura';
    const updatePrimaryLabel = event => {
      const primary = event.currentTarget.querySelector('#scan-review-primary');
      if (primary && primary.textContent !== primaryLabel()) primary.textContent = primaryLabel();
      const validate = event.currentTarget.querySelector('#scan-review-batch');
      if (validate) validate.disabled = busy || Boolean(runDraft) || !savedReview(row);
    };
    return h('section', { class: 'panel scan-panel scan-detail', id: 'scan-reading-detail', tabindex: '-1', 'data-capture': row.id },
      h('div', { class: 'scan-panel-title' }, h('h2', {}, `Foto ${row.photoId ? row.sequence : 'manual'} · Etiqueta ${row.ordinal}`), badge(row.state)),
      h('p', { class: 'scan-meta' }, branchName(row.branch), ' · ', locationName(row.location), ' · ', formatDate(row.capturedAt)),
      workflow.cloud ? h('p', { class: 'scan-meta' }, workflow.cloud.captureStatus(row))
        : !row.cloudVersion && !row.receipt && h('p', { class: 'scan-meta' }, 'Borrador local en este dispositivo'),
      workflow.cloud && h('dl', { class: 'scan-meta trace-metadata' },
        [['Sesión', row.sessionId], ['Origen', row.source], ['Capturó', row.actor], ['Recibida por Supabase', formatDate(row.cloudReceivedAt)],
          ['Confirmó', row.confirmedBy], ['Movimiento', row.movementId]].filter(([, value]) => value)
          .map(([key, value]) => h('div', {}, h('dt', {}, key), h('dd', {}, value)))),
      row.cloudError && !row.cloudConflict && h('p', { class: 'scan-error' }, 'No se completó la sincronización de esta lectura. Vuelve a sincronizar.'),
      row.cloudConflict && h('div', { class: 'scan-actions' },
        h('p', { class: 'scan-meta' }, 'Versión del servidor · ', [row.cloudConflict.body.reading.style, row.cloudConflict.body.reading.color,
          row.cloudConflict.body.reading.size].filter(Boolean).join(' · ')),
        Button({ label: 'Usar versión del servidor', onClick: () => action(async () => {
          await workflow.cloud.adopt('captures', row.id);
          const next = (await workflow.overview()).captures.find(item => item.id === row.id);
          if (next) choose(next);
        }) }),
        !row.cloudConflict.receipt && row.cloudConflict.body.state !== 'rejected' &&
          Button({ label: 'Revisar con mis cambios', onClick: () => action(async () => {
            const proposed = { ...edited };
            await workflow.cloud.adopt('captures', row.id);
            const next = (await workflow.overview()).captures.find(item => item.id === row.id);
            if (next) { choose(next); edited = { ...proposed, expected: edited.expected }; }
          }) })),
      available && edited.expected?.cloudVersion !== row.cloudVersion && Button({
        label: 'Cargar lectura actual', onClick: () => choose(row),
      }),
      imagePreview(edited.photo, 'Sin fotografía registrada para esta lectura.'),
      evidence.length > 1 && Select({ id: 'scan-select-evidence', label: 'Evidencia', current: edited.photo,
        values: evidence.map((id, index) => ({ id, name: index ? `Aclaración ${index}` : 'Fotografía de captura' })),
        onChange: id => { edited.photo = id; render(); } }),
      (photo?.raw || workflow.cloud) && h('details', { class: 'scan-transcription' }, h('summary', {}, 'Lectura original · ' + (photo?.provider || 'OCR')),
        h('p', {}, [row.original.style, row.original.color, row.original.size].filter(Boolean).join(' · ')),
        photo?.raw?.text && h('pre', {}, photo.raw.text)),
      workflow.cloud && row.cloudVersion && h('details', { class: 'scan-transcription' }, h('summary', {}, 'Historial de correcciones'),
        auditError && h('p', { class: 'scan-error' }, auditError),
        h('ol', {}, (auditRows || []).map(item => h('li', {}, formatDate(item.recorded_at), ' · ', auditNames[item.action] || item.action,
          ' · ', item.actor, h('p', {}, [item.after_data?.reading?.style, item.after_data?.reading?.color,
            item.after_data?.reading?.size, item.after_data?.reviewReason].filter(Boolean).join(' · ')),
          item.after_data?.offlineEdits?.length && h('ul', {}, item.after_data.offlineEdits.map(edit => h('li', {},
            [formatDate(edit.deviceAt), edit.reading?.style, edit.reading?.color, edit.reading?.size, edit.reason].filter(Boolean).join(' · ')))))))),
      h('div', { class: 'scan-panel-title' }, h('h3', {}, 'Lectura y ficha'), StatusBadge({ label: incidents[row.incident], tone: row.incident === 'exact' ? 'success' : 'warning' })),
      row.escalated && h('p', { class: 'scan-notice' }, 'En revisión de catálogo. Abre la ficha para cualquier cambio maestro.'),
      row.candidates.some(item => item.legacy) && h('p', { class: 'scan-notice' },
        'El catálogo contiene una ficha histórica del estilo. Verifica que corresponda a la etiqueta.'),
      row.references?.filter(item => item.legacy && colorKey(item.color) === colorKey(edited.color))
        .slice(0, 5).map(item => h('div', { class: 'scan-actions' },
          h('p', { class: 'scan-meta' }, 'Catálogo · ', [item.marca, item.acabado, item.corrida].filter(Boolean).join(' · ')),
          available && item.marca && edited.brand !== item.marca && Button({
            label: 'Usar marca ' + item.marca, onClick: () => {
              edited.brand = item.marca;
              edited.provenance = { ...edited.provenance, brand: { source: 'catalog' } };
              render();
            },
          }))),
      row.error && h('p', { class: 'scan-error' }, row.resolution === 'duplicate'
        ? 'Esta caja ya tiene una lectura registrada. Consulta el historial.'
        : row.retryable ? 'El inventario aún no confirmó la entrada. Vuelve a sincronizar.'
          : 'La entrada requiere revisión. Verifica la ficha, la talla y la sucursal.'),
      managementReady && available && unmatchedCatalog(row) &&
        Button({ label:'Crear producto desde la lectura',icon:'plus',onClick:() => createUnknown(row) }),
      h('form', { class: 'scan-location-form', oninput: updatePrimaryLabel, onchange: updatePrimaryLabel, onsubmit: event => {
        event.preventDefault();
        if (busy || !available || runDraft) return;
        if (canConfirmReading()) {
          confirmVisibleBatch(row, readyBatch);
          return;
        }
        const run = runToCreate();
        if (run) {
          createScannedProduct(row, run.nombre, run.shoe);
          return;
        }
        void action(async () => {
          validationIssue = '';
          const updated = await saveReading(row);
          choose(updated, false);
          if (updated.state === 'ready') message = 'Lectura validada. Disponible en Por confirmar.';
          else validationNotice = 'Lectura guardada. Sigue por revisar · ' + incidents[updated.incident] + '.';
        }, '', failure => { validationIssue = workflowError(failure, 'guardar la lectura'); });
      } },
      h('div', { class: 'scan-fields' },
        Select({ id: 'scan-review-type', label: 'Tipo de producto', values: [all('Por identificar'), ...entries(productTypes)],
          current: edited.productType || '', disabled: !available || busy, onChange: value => editType(row, value) }),
        readingFields.map(([key, label]) => readingInput(row, key, label, available && !busy))),
      edited.unresolved && h('p', { class: 'scan-notice' }, 'Texto OCR · ', edited.unresolved,
        !edited.brand && edited.brandCandidate && ' · Posible marca ' + edited.brandCandidate),
      ['invalid', 'mismatch'].includes(symbolWarning) && h('p', { class: 'scan-error' },
        symbolWarning === 'mismatch' ? 'El código decodificado difiere del impreso. Revisa la fotografía.' : 'El dígito de control no coincide. Revisa el código impreso.'),
      edited.runHint && h('p', { class: 'scan-meta' }, 'Corrida impresa · ', edited.runHint, ' · OCR'),
      h('div', { id: 'scan-review-runs', class: 'scan-location-form' }, reviewRunFields(row, available)),
      Input({ id: 'scan-review-quantity', label: unit === 'par' ? 'Pares físicos' : 'Piezas físicas', type: 'number', value: edited.quantity,
        disabled: !available || Boolean(row.photoId), onInput: value => { edited.quantity = value; } }),
      (row.duplicate || edited.physicalDistinct) && h('label', { class: 'scan-check' }, h('input', {
        type: 'checkbox', checked: edited.physicalDistinct, disabled: !available,
        onchange: event => { edited.physicalDistinct = event.target.checked; },
      }), unit === 'par' ? 'Es otra caja física' : 'Es otra pieza física'),
      photo?.similarTo?.length > 0 && h('div', { class: 'scan-notice' }, 'Esta foto se parece a una anterior. Registra la decisión después de comparar ambas cajas.',
        h('div', { class: 'scan-actions' }, [row.photoId, ...photo.similarTo].map((id, index) => Button({
          label: index ? 'Foto parecida ' + index : 'Foto de captura', onClick: () => { edited.photo = id; render(); },
        })))),
      (photo?.similarTo?.length > 0 || edited.reviewReason) && Input({ id: 'scan-review-reason', label: 'Motivo de la decisión',
        value: edited.reviewReason || '', disabled: !available, onInput: value => { edited.reviewReason = value; } }),
      validationNotice && h('p', { class: 'scan-meta scan-validation-status', role: 'status' }, validationNotice),
      validationIssue && h('p', { class: 'scan-error', role: 'alert' }, validationIssue),
      batch.length > 1 && h('p', { class: 'scan-batch-total' }, batchTotalsLabel(batch), row.state === 'ready' ? ' por confirmar' : ' por validar'),
      h('div', { class: 'scan-actions scan-review-controls' },
        needsBatchValidation && Button({ id: 'scan-review-batch', label: batch.length > 1 ? 'Validar lote' : 'Validar como caja distinta',
          disabled: busy || Boolean(runDraft) || !savedReview(row), onClick: () => validateVisibleBatch(row, batch) }),
        available && h('button', { id: 'scan-review-primary', class: 'button button--primary', type: 'submit',
          disabled: busy || Boolean(runDraft) }, primaryLabel()),
        repository?.photoEditable && (edited.candidate || row.intent?.product) && Button({ id: 'scan-take-product-photo',
          label: 'Tomar foto', icon: 'camera', disabled: busy || !isOnline(), onClick: () => takeProductPhoto(row) }),
        (available || candidate) && h('details', { class: 'scan-review-more' },
          h('summary', { id: 'scan-review-more-toggle' }, 'Más acciones', Icon('chevron', 14)),
          h('div', { class: 'scan-review-options' },
            available && Button({ label: 'Completar otras lecturas de la sesión', disabled: busy || Boolean(runDraft), onClick: () => ConfirmDialog({
              title: 'Aplicar valores a esta sesión',
              description: 'Completa marca, tipo, acabado y corrida en campos vacíos de lecturas por revisar.',
              confirmLabel: 'Aplicar a campos vacíos', onConfirm: () => action(async () => {
                const count = await workflow.applyDefaults(row.id, edited);
                message = count + ' lecturas completadas para revisión.';
              }),
            }) }),
            candidate && Button({ label: 'Abrir ficha', href: productHref(candidate.id) }),
            available && session && !context.demo && fileButton('Adjuntar aclaración', files => importPhotos(session, files, 'file', row.id), { disabled: busy }),
            available && Button({ label: 'Revisión de catálogo', disabled: busy || row.escalated, onClick: () => action(() => workflow.resolve(row.id, 'catalog')) }),
            available && Button({ label: 'Marcar duplicada', disabled: busy, onClick: () => action(() => workflow.resolve(row.id, 'duplicate', edited.reviewReason), 'Lectura marcada como duplicada.') }),
            available && Button({ label: 'Rechazar', disabled: busy, onClick: () => action(() => workflow.resolve(row.id, 'rejected', edited.reviewReason), 'Lectura rechazada.') }))))),
      row.state === 'ready' && !workflow.canConfirm && h('p', { class: 'scan-meta' }, 'Esta sesión no tiene habilitada la confirmación de existencias.'),
      row.receipt && h('p', { class: 'scan-meta' }, context.demo ? 'Recibo de muestra ' : 'Recibo ', row.receipt.movement_id, ' · ', formatDate(row.receipt.received_at)));
  }

  function createUnknown(row) {
    const initial = { draftId:row.id, estilo:edited.style,color:edited.color,marca:edited.brand,
      material:edited.material,acabado:edited.material,precio:edited.price,codigo_barras:edited.barcode,
      product_type:edited.productType || 'calzado',sizes:edited.size,run:edited.run };
    const expected = edited.expected;
    openCatalogEditor({ repository,context,branch:row.branch,initial,onSaved: (id,{ reading }) => action(async () => {
      const patch={ style:reading.estilo,color:reading.color,brand:reading.marca,
        material:reading.acabado || reading.material,productType:reading.product_type,
        price:reading.precio,barcode:reading.codigo_barras,run:reading.product_type==='calzado'?'':reading.run };
      await workflow.review(row.id,{ reading:patch,candidate:id,expected,escalated:false });
    },'Ficha creada. Revisa la lectura antes de confirmar las unidades.') });
  }

  function review() {
    const results = reviewRows();
    const groups = reviewGroups(results);
    const row = traceKey ? model.captures.find(item => item.id === selectedCapture) : results.find(item => item.id === selectedCapture);
    const counts = { review: 0, ready: 0, history: 0 };
    for (const item of model.captures) if (matches(item, '')) counts[queueFor(item)]++;
    if (row) watchAudit(row);
    const session = reviewSessionScope && model.sessions.find(item => item.id === reviewSessionScope);
    return [
      PageHeader({ title: view.route.reviewPhotoId ? 'Revisión de captura' : reviewSessionScope ? 'Revisión de esta sesión' : 'Centro de revisión',
        description: reviewSessionScope ? (session ? [branchName(session.branch), locationName(session.location), formatDate(session.startedAt)].filter(Boolean).join(' · ')
          : 'Mostrando las lecturas de la sesión seleccionada.') : workflow.cloud ? 'Coteja las lecturas de la empresa con el catálogo y la evidencia.'
          : 'Coteja las lecturas de este dispositivo con el catálogo y la evidencia.',
        actions: [workflow.cloud && Button({ label: 'Sincronizar', disabled: busy || !isOnline(), onClick: syncCloud }),
          workflow.canCapture && Button({ label: 'Exportar pendientes', icon: 'download', disabled: busy,
            onClick: () => action(() => exportReviewCorrections(model.captures.filter(item => matches(item, '')))) }),
          workflow.canCapture && Button({ label: 'Reimportar correcciones', icon: 'upload', disabled: busy,
            onClick: () => openReviewCorrections({ captures: () => model.captures, workflow, onApplied: refresh }) }),
          reviewSessionScope && Button({ label: 'Centro de revisión', href: '#/revision' }),
          Button({ label: 'Continuar capturando', href: session ? '#/escaner/sesion/' + session.id : '#/escaner', icon: 'scan' })] }),
      notice(), reviewFilters(),
      h('div', { class: 'scan-review-queues', role: 'group', 'aria-label': 'Colas de revisión' },
        Object.entries(reviewQueues).map(([key, label]) => Button({ id: 'scan-queue-' + key,
          label: key === 'history' ? label : `${label} (${counts[key]})`, pressed: reviewQueue === key, disabled: busy,
          onClick: () => {
            if (reviewQueue === key && !filter.state && !traceKey) return;
            setReviewQueue(key);
            filter.state = '';
            reviewLimit = 30;
            choose(reviewRows()[0]);
            if (traceKey) navigate('#/revision');
            if (selectedCapture) focusReviewDetail();
          },
        }))),
      h('div', { class: 'scan-grid scan-review-grid' },
        h('section', { class: 'panel scan-panel scan-review-list' },
          h('div', { class: 'scan-panel-title' }, h('h2', {}, 'Lecturas'), StatusBadge({ label: String(results.length), dot: false })),
          model.captures.some(item => item.state === 'pending' || (item.state === 'error' && item.retryable)) &&
            Button({ label: 'Sincronizar pendientes', disabled: busy || !workflow.canConfirm || !isOnline(), onClick: () => action(() => workflow.sync(true)) }),
          !results.length && h('p', { class: 'scan-meta' }, 'Sin lecturas en esta cola.'),
          h('ul', { class: 'scan-list' }, groups.slice(0, reviewLimit).map(([key, rows]) => reviewGroup(key, rows))),
          groups.length > reviewLimit && Button({ label: 'Ver más lecturas', onClick: () => { reviewLimit += 30; render(); } })),
        reviewDetail(row, results)),
    ];
  }

  function render() {
    if (!view || closed || !['escaner', 'revision'].includes(view.route.key)) return;
    const restore = focusRender();
    const detail = element.querySelector('#scan-reading-detail');
    const keepMenuOpen = !busy && detail?.dataset.capture === selectedCapture && detail?.querySelector('.scan-review-more')?.open;
    replaceContents(element, view.route.key === 'escaner' ? scanner() : review());
    const menu = keepMenuOpen && element.querySelector('.scan-review-more');
    if (menu) menu.open = true;
    if (stream && video.isConnected) void video.play().catch(() => {});
    restore();
  }
  async function followTrace(next) {
    const key = next.route.captureId || next.route.movementId || '';
    if (key === traceKey) return;
    traceKey = key;
    traceMessage = '';
    if (!key) return;
    selectedCapture = null;
    if (next.route.movementId && !workflow.cloud && !context.demo) {
      traceMessage = 'Sin evidencia registrada para este movimiento.';
      return;
    }
    try {
      const id = next.route.movementId ? (context.demo?(await workflow.overview()).captures.find(row=>row.receipt?.movement_id===key)?.id:await workflow.cloud.findMovement(key)) : key;
      if (id && workflow.cloud && isOnline() && !next.route.movementId) await workflow.cloud.sync();
      await refresh();
      if (closed || traceKey !== key) return;
      const row = model.captures.find(item => item.id === id);
      if (row) {
        setReviewQueue(queueFor(row));
        filter.state = '';
        choose(row);
      }
      else { traceMessage = 'Sin evidencia registrada para esta consulta.'; render(); }
    } catch (failure) {
      if (!closed && traceKey === key) { traceMessage = workflowError(failure, 'consultar la trazabilidad'); render(); }
    }
  }
  const changed = () => {
    if (refreshTimer) return;
    refreshTimer = setTimeout(() => { refreshTimer = null; void refresh(); }, 90);
  };
  workflow.changes.addEventListener('change', changed);
  if (repository?.managementEditable) void repository.managementReady().then(ready => {
    managementReady = ready;
    if (ready && view && !closed) render();
  }).catch(() => {});
  void loadScanReferences().then(() => { if (view && !closed) render(); }).catch(() => {});
  return {
    releaseBlocked() {
      if (busy || processing || stream || runDraft || Object.values(manualReading).some(Boolean)) return true;
      const row = model.captures.find(item => item.id === selectedCapture);
      if (row && edited && !savedReview(row)) return true;
      const session = model.sessions.find(item => item.id === draftLocation?.id);
      return Boolean(draftLocation && locations.some(([key]) =>
        (draftLocation[key] || '') !== (session?.location?.[key] || '')) || (branchEdited && selectedSession === 'new'));
    },
    mount(next) {
      const enteringReview = next.route.key === 'revision' && view?.route.key !== 'revision';
      if (next.route.key === 'revision' && next.route.reviewSessionId !== reviewSessionScope) {
        reviewSessionScope = next.route.reviewSessionId;
        for (const key of Object.keys(filter)) filter[key] = '';
        filter.session = reviewSessionScope || '';
        reviewLimit = 30;
        if (!reviewSessionScope || model.captures.some(item => item.id === selectedCapture && !matches(item))) choose(null, false);
      }
      if (next.route.key === 'revision' && (enteringReview || next.route.reviewPhotoId !== view?.route.reviewPhotoId)) {
        focusPhoto = next.route.reviewPhotoId;
        const row = focusPhoto && model.captures.find(item => item.sessionId === reviewSessionScope &&
          item.photoId === focusPhoto && queueFor(item) === reviewQueue);
        if (row) { focusPhoto = ''; choose(row, false); }
      }
      if (next.route.sessionId && next.route.sessionId !== view?.route.sessionId) {
        selectedSession = next.route.sessionId;
        selectedPhoto = null;
        photoLimit = 24;
      }
      view = next;
      if (enteringReview && runRequest?.signal.aborted) {
        const row = model.captures.find(item => item.id === selectedCapture);
        if (row) refreshRunCatalog(row);
      }
      void followTrace(next); render(); return element;
    },
    refresh,
    async reconnect() {
      try { await workflow.synchronize(); }
      catch (failure) { if (!closed) Toast({ message: userError(failure, 'sincronizar las lecturas'), tone: 'error' }); }
    },
    leave() {
      productPhoto?.close();
      productPhoto = null;
      styleHintRequest?.abort(); runRequest?.abort(); clearTimeout(runTimer); cancelCamera(); clearPreview();
    },
    close() { closed = true; this.leave(); clearTimeout(refreshTimer); workflow.changes.removeEventListener('change', changed); workflow.close(); },
  };
}

import { Button, ConfirmDialog, EmptyState, Icon, Input, PageHeader, Select, StatusBadge, Toast, h, replaceContents } from './components.mjs';
import { productHref } from './inventory-repository.mjs';
import { dayKey } from './data.mjs';
import { captureStates, incidents, text, timestamp } from './scan-domain.mjs';
import { canvasBlob, prepareEvidence } from './recognition.mjs';

const locations = [['room', 'Cuarto'], ['zone', 'Zona'], ['shelf', 'Estante']];
const readingFields = [['style', 'Estilo'], ['color', 'Color'], ['size', 'Talla']];
const sessionStates = { active: 'Activa', paused: 'En pausa', closed: 'Cerrada' };
const dateTime = new Intl.DateTimeFormat('es-MX', { dateStyle: 'medium', timeStyle: 'short' });
const formatDate = value => value ? dateTime.format(new Date(value)) : '';
const locationName = location => locations.map(([key, name]) => location[key] && `${name} ${location[key]}`).filter(Boolean).join(' · ');
const entries = object => Object.entries(object).map(([id, name]) => ({ id, name }));
const badge = state => StatusBadge({ label: captureStates[state], tone: state === 'confirmed' ? 'success' :
  state === 'error' ? 'error' : ['review', 'pending', 'queued'].includes(state) ? 'warning' : 'neutral' });
const all = name => ({ id: '', name });
const countLabel = (count, singular, plural = singular + 's') => count + ' ' + (count === 1 ? singular : plural);

export function createScannerView({ workflow, context, isOnline, onOrganization }) {
  const element = h('div', { class: 'module-page scan-workspace' });
  const video = h('video', { autoplay: true, playsinline: true, muted: true, 'aria-label': 'Vista en vivo de las etiquetas' });
  video.muted = true;
  let model = { sessions: [], photos: [], captures: [], bytes: 0 };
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
  let selectedPhoto;
  let selectedSession;
  let selectedCapture;
  let edited;
  let message = '';
  let error = '';
  let previewUrl;
  let evidenceKey;
  let manualPhoto = '';
  let showManual = false;
  let photoLimit = 24;
  let reviewLimit = 30;
  let filtersExpanded = false;
  const manualReading = { style: '', color: '', size: '' };
  const filter = { branch: '', session: '', date: '', location: '', incident: '', actor: '', state: '', catalog: '' };
  const branchName = id => context.branches.find(branch => branch.id === id)?.name || 'Sucursal anterior';
  const current = () => model.sessions.find(session => session.status === 'active');
  const viewed = () => model.sessions.find(session => session.id === selectedSession) || current() || model.sessions[0];
  const photographicRows = session => model.photos.filter(photo => photo.sessionId === session?.id).sort((a, b) => a.sequence - b.sequence);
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
      render();
    } catch (failure) {
      if (!closed) { error = failure.message; render(); }
    }
  }

  async function action(task, success = '') {
    if (busy || closed) return;
    busy = true;
    message = '';
    error = '';
    render();
    try {
      await task();
      if (success) message = success;
    } catch (failure) { error = failure.message; }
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
      const editing = session.status === 'active' && active?.id === session.id;
      if (editing && draftLocation?.id !== session.id) draftLocation = { ...session.location, id: session.id };
      return h('section', { class: 'panel scan-panel' },
        h('div', { class: 'scan-panel-title' }, h('h2', {}, 'Sesión de inventario'), StatusBadge({ label: sessionStates[session.status], dot: false })),
        h('p', { class: 'scan-context' }, context.organization.name, ' · ', branchName(session.branch)),
        h('p', { class: 'scan-meta' }, formatDate(session.startedAt), ' · ', locationName(session.location) || 'Ubicación sin registrar'),
        editing && h('form', { class: 'scan-location-form', onsubmit: event => {
          event.preventDefault();
          void action(() => workflow.sessionAction(session.id, 'active', Object.fromEntries(locations.map(([key]) => [key, draftLocation[key]]))), 'Ubicación actualizada.');
        } }, h('div', { class: 'scan-fields' }, locationFields('scan-location', draftLocation)), h('button', { class: 'button button--secondary', type: 'submit', disabled: busy }, 'Guardar ubicación')),
        h('div', { class: 'scan-actions' },
          session.status === 'active' && Button({ label: 'Pausar', disabled: busy, onClick: () => action(async () => {
            await workflow.sessionAction(session.id, 'paused'); cancelCamera();
          }, 'Sesión en pausa.') }),
          session.status === 'paused' && Button({ label: 'Continuar', kind: 'primary', disabled: busy || Boolean(active), onClick: () =>
            action(() => workflow.sessionAction(session.id, 'active'), 'Sesión activa.') }),
          session.status !== 'closed' && Button({ label: 'Cerrar sesión', disabled: busy, onClick: () =>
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
          selectedSession = session.id; manualPhoto = '';
          void navigator.storage?.persist?.().catch(() => {});
        }, 'Sesión iniciada.');
      } },
      h('p', { class: 'scan-context' }, context.organization.name),
      Select({ id: 'scan-branch', label: 'Sucursal', values: context.branches, current: draftSessionBranch, onChange: value => { draftSessionBranch = value; } }),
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
      if (failed) error = lastFailure.message;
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
    const available = session?.status === 'active' && workflow.canCapture;
    const lastPhoto = photos.find(photo => photo.id === selectedPhoto) || photos.at(-1);
    const torch = stream?.getVideoTracks()[0]?.getCapabilities?.().torch;
    return h('section', { class: 'panel scan-panel scan-camera' },
      h('div', { class: 'scan-panel-title' }, h('h2', {}, 'Cámara y fotografías'), StatusBadge({ label: open ? 'Cámara activa' : 'Cámara cerrada',
        tone: open ? 'success' : 'neutral' })),
      available && h('p', { class: 'scan-meta scan-camera-location' }, branchName(session.branch),
        locationName(session.location) && ' · ' + locationName(session.location)),
      open ? h('div', { class: 'scan-viewfinder' }, video, h('span', { class: 'scan-frame', 'aria-hidden': 'true' }),
        h('span', { class: 'scan-guide' }, 'Encuadra las etiquetas'))
        : imagePreview(lastPhoto?.id, available ? 'Abre la cámara o agrega fotos de etiquetas.' : 'Inicia o continúa una sesión para capturar.'),
      h('div', { class: 'scan-actions scan-camera-actions' },
        open ? Button({ id: 'scan-shutter', label: 'Tomar foto', kind: 'primary', disabled: busy || !available, onClick: async () => {
          if (!video.videoWidth) { error = 'Espera a que cargue la cámara.'; render(); return; }
          const capturedAt = timestamp();
          const canvas = h('canvas', { width: video.videoWidth, height: video.videoHeight });
          canvas.getContext('2d').drawImage(video, 0, 0);
          try { await importPhotos(session, [await canvasBlob(canvas, .9)], 'camera', undefined, capturedAt); }
          catch (failure) { error = failure.message; render(); }
        } }) : Button({ id: 'scan-open-camera', label: 'Abrir cámara', kind: 'primary', disabled: busy || !available,
          onClick: () => action(startCamera) }),
        torch && Button({ label: 'Flash', pressed: light, disabled: busy, onClick: () => action(async () => {
          await stream.getVideoTracks()[0].applyConstraints({ advanced: [{ torch: !light }] });
          light = !light;
        }) }),
        open && Button({ label: 'Cerrar cámara', onClick: () => { cancelCamera(); render(); } }),
        fileButton('Agregar fotos', files => importPhotos(session, files), { multiple: true, disabled: busy || !available }),
        Button({ label: 'Captura manual', disabled: !available, pressed: showManual, onClick: () => { showManual = !showManual; render(); } })),
      showManual && available && manualForm(session, ''));
  }

  function manualForm(session, photoId) {
    return h('form', { class: 'scan-location-form', onsubmit: event => {
      event.preventDefault();
      void action(async () => {
        if (readingFields.every(([key]) => !manualReading[key])) throw Error('Escribe un dato de la etiqueta.');
        const capture = await workflow.manual(session.id, manualReading, photoId);
        selectedCapture = capture.id;
        edited = { ...capture.reading, candidate: '', quantity: 1, physicalDistinct: false, photo: capture.photoId };
        filter.session = session.id;
        Object.assign(manualReading, { style: '', color: '', size: '' });
        manualPhoto = '';
        showManual = false;
        location.hash = '#/revision';
      }, 'Lectura guardada para revisión.');
    } }, h('div', { class: 'scan-fields' }, readingFields.map(([key, label]) =>
      Input({ id: 'scan-manual-' + key, label, value: manualReading[key], onInput: value => { manualReading[key] = value; } }))),
    h('button', { class: 'button button--primary', type: 'submit', disabled: busy }, 'Guardar lectura'));
  }

  function photoHistory(session, photos) {
    const captures = model.captures.filter(row => row.sessionId === session?.id);
    const available = photos.filter(photo => photo.state === 'queued' || photo.state === 'processing');
    const failures = photos.filter(photo => photo.state === 'error');
    return h('section', { class: 'panel scan-panel scan-history' },
      h('div', { class: 'scan-panel-title' }, h('h2', {}, 'Fotos de la sesión'), StatusBadge({ label: `${countLabel(photos.length, 'foto')} · ${countLabel(captures.filter(row => row.photoId && row.state !== 'rejected').length, 'caja')}`, dot: false })),
      h('div', { class: 'scan-actions' },
        Button({ label: processing ? 'Procesando…' : 'Procesar fotos', kind: 'primary', disabled: processing || !available.length || !workflow.canCapture, onClick: () => process(session.id) }),
        failures.length > 0 && Button({ label: 'Reintentar OCR', disabled: processing || !workflow.canCapture, onClick: () => process(session.id, true) }),
        Button({ label: 'Revisar lecturas', onClick: () => { filter.session = session?.id || ''; location.hash = '#/revision'; } })),
      !photos.length && h('p', { class: 'scan-meta' }, 'Las fotografías se muestran en el orden de captura.'),
      h('ol', { class: 'scan-list' }, photos.slice(0, photoLimit).map(photo => h('li', { class: 'scan-list-row' },
        h('button', { type: 'button', class: 'scan-row-button', 'aria-pressed': String(photo.id === selectedPhoto),
          onclick: () => { selectedPhoto = photo.id; render(); } }, h('strong', {}, `Foto ${photo.sequence}`),
        h('small', {}, photo.clarificationOf ? 'Aclaración' : photo.name), badge(photo.state)),
        photo.error && h('p', { class: 'scan-error' }, photo.error),
        ['queued', 'error'].includes(photo.state) && workflow.canCapture && Button({ label: 'Leer a mano', disabled: busy || processing,
          onClick: () => { showManual = false; manualPhoto = manualPhoto === photo.id ? '' : photo.id; render(); } }),
        manualPhoto === photo.id && manualForm(session, photo.id)))),
      photos.length > photoLimit && Button({ label: 'Ver más fotos', onClick: () => { photoLimit += 24; render(); } }));
  }

  async function process(sessionId, retry = false) {
    processing = true;
    error = '';
    render();
    try {
      await workflow.process(sessionId, retry);
      message = 'Terminó el procesamiento. Revisa las lecturas y los posibles errores.';
    } catch (failure) { error = failure.message; }
    finally { processing = false; if (!closed) await refresh(); }
  }

  function scanner() {
    const viewing = selectedSession === 'new' ? null : viewed();
    const session = current();
    const photos = photographicRows(viewing);
    return [
      PageHeader({ title: 'Escáner', description: 'Captura etiquetas en el orden físico de tu inventario.',
        actions: [Button({ label: 'Centro de revisión', href: '#/revision' })] }),
      notice(),
      context.organizations?.length > 1 && Select({ id: 'scan-organization', label: 'Empresa', values: context.organizations,
        current: context.organization.id, disabled: !isOnline() || busy, onChange: onOrganization }),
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
      !isOnline() && h('p', { class: 'scan-notice' }, 'Sin conexión. Las capturas se guardan en este dispositivo.'));
  }

  function choose(row) {
    selectedCapture = row.id;
    edited = { ...row.reading, candidate: row.candidate, quantity: row.quantity, physicalDistinct: row.physicalDistinct, photo: row.photoId };
    render();
  }

  function reviewFilters() {
    const pick = (key, label, options) => Select({ id: 'scan-filter-' + key, label,
      values: [all('Todos'), ...options], current: filter[key], onChange: value => { filter[key] = value; reviewLimit = 30; render(); } });
    const activeFilters = Object.values(filter).filter(Boolean).length;
    return h('section', { class: 'panel scan-filters' + (filtersExpanded ? ' scan-filters--expanded' : ''), 'aria-label': 'Filtros de revisión' },
      h('div', { class: 'scan-filter-toggle' }, h('button', { class: 'button button--secondary', type: 'button', id: 'scan-filter-toggle',
        'aria-expanded': String(filtersExpanded), 'aria-controls': 'scan-filter-fields', onclick: () => {
          filtersExpanded = !filtersExpanded;
          render();
        } }, 'Filtros' + (activeFilters ? ` (${activeFilters})` : ''))),
      h('div', { class: 'scan-filter-fields', id: 'scan-filter-fields' },
      pick('branch', 'Sucursal', context.branches),
      pick('session', 'Sesión', model.sessions.map(item => ({ id: item.id, name: formatDate(item.startedAt) + ' · ' + branchName(item.branch) }))),
      Input({ id: 'scan-filter-date', label: 'Fecha', type: 'date', value: filter.date, onInput: value => { filter.date = value; render(); } }),
      Input({ id: 'scan-filter-location', label: 'Ubicación', value: filter.location, placeholder: 'Cuarto, zona o estante',
        onInput: value => { filter.location = value; render(); } }),
      pick('incident', 'Incidencia', entries(incidents)), pick('state', 'Estado', entries(captureStates)),
      pick('actor', 'Usuario', [{ id: context.user.id, name: context.user.email || context.user.id }]),
      pick('catalog', 'Revisión de catálogo', [{ id: 'escalated', name: 'Escaladas' }])));
  }

  function matches(row) {
    const { branch, session, date, location, incident, state, actor, catalog } = filter;
    return (!branch || row.branch === branch) && (!session || row.sessionId === session)
      && (!date || dayKey(row.capturedAt) === date) && (!location || locationName(row.location).toLowerCase().includes(location.toLowerCase()))
      && (!incident || row.incident === incident) && (!state || row.state === state) && (!actor || row.actor === actor)
      && (!catalog || row.escalated);
  }

  function reviewDetail(row) {
    if (!row || !edited) return h('section', { class: 'panel scan-panel' }, EmptyState({
      title: 'Selecciona una lectura', description: 'Aquí puedes comparar la etiqueta con la ficha y resolver la lectura.', icon: 'scan',
    }));
    const session = model.sessions.find(item => item.id === row.sessionId);
    const available = workflow.canCapture && !['confirmed', 'rejected', 'pending'].includes(row.state) && !row.intent;
    const photo = model.photos.find(item => item.id === row.photoId);
    const evidence = [row.photoId, ...row.clarification].filter(Boolean);
    const candidate = row.candidates.find(item => item.id === row.candidate);
    return h('section', { class: 'panel scan-panel scan-detail', id: 'scan-reading-detail', tabindex: '-1' },
      h('div', { class: 'scan-panel-title' }, h('h2', {}, `Foto ${row.photoId ? row.sequence : 'manual'} · Caja ${row.ordinal}`), badge(row.state)),
      h('p', { class: 'scan-meta' }, branchName(row.branch), ' · ', locationName(row.location), ' · ', formatDate(row.capturedAt)),
      imagePreview(edited.photo, 'Lectura sin fotografía.'),
      evidence.length > 1 && Select({ id: 'scan-select-evidence', label: 'Evidencia', current: edited.photo,
        values: evidence.map((id, index) => ({ id, name: index ? `Aclaración ${index}` : 'Fotografía de captura' })),
        onChange: id => { edited.photo = id; render(); } }),
      photo?.raw && h('details', { class: 'scan-transcription' }, h('summary', {}, 'Lectura original · ' + (photo.provider || 'OCR')),
        h('p', {}, [row.original.style, row.original.color, row.original.size].filter(Boolean).join(' · ')),
        h('pre', {}, photo.raw.text)),
      h('div', { class: 'scan-panel-title' }, h('h3', {}, 'Lectura y ficha'), StatusBadge({ label: incidents[row.incident], tone: row.incident === 'exact' ? 'success' : 'warning' })),
      row.escalated && h('p', { class: 'scan-notice' }, 'En revisión de catálogo. Abre la ficha para cualquier cambio maestro.'),
      row.error && h('p', { class: 'scan-error' }, row.error),
      h('form', { class: 'scan-location-form', onsubmit: event => {
        event.preventDefault();
        void action(async () => {
          const updated = await workflow.review(row.id, { reading: edited, candidate: edited.candidate, quantity: edited.quantity,
            physicalDistinct: edited.physicalDistinct, escalated: false });
          choose(updated);
        }, 'Lectura cotejada con el catálogo.');
      } },
      h('div', { class: 'scan-fields' }, readingFields.map(([key, label]) => Input({ id: 'scan-review-' + key, label,
        value: edited[key], disabled: !available, onInput: value => { edited[key] = value; } }))),
      !row.photoId && Input({ id: 'scan-review-quantity', label: 'Pares físicos', type: 'number', value: edited.quantity,
        disabled: !available, onInput: value => { edited.quantity = value; } }),
      row.candidates.length > 0 && Select({ id: 'scan-candidate', label: 'Ficha candidata', values: [all('Seleccionar'),
        ...row.candidates.map(item => ({ id: item.id, name: [item.style, item.color, item.run, item.brand].filter(Boolean).join(' · ') }))],
      current: edited.candidate, disabled: !available, onChange: id => {
        edited.candidate = id;
        const choice = row.candidates.find(item => item.id === id);
        if (choice) { edited.style = choice.style; edited.color = choice.color; }
        render();
      } }),
      (row.duplicate || edited.physicalDistinct) && h('label', { class: 'scan-check' }, h('input', {
        type: 'checkbox', checked: edited.physicalDistinct, disabled: !available,
        onchange: event => { edited.physicalDistinct = event.target.checked; },
      }), 'Es otra caja física'),
      available && h('button', { class: 'button button--secondary', type: 'submit', disabled: busy }, 'Validar lectura')),
      h('div', { class: 'scan-actions' },
        candidate && Button({ label: 'Abrir ficha', href: productHref(candidate.id) }),
        available && session && fileButton('Adjuntar aclaración', files => importPhotos(session, files, 'file', row.id), { disabled: busy }),
        available && Button({ label: 'Revisión de catálogo', disabled: busy || row.escalated, onClick: () => action(() => workflow.resolve(row.id, 'catalog')) }),
        available && Button({ label: 'Marcar duplicada', disabled: busy, onClick: () => action(() => workflow.resolve(row.id, 'duplicate')) }),
        available && Button({ label: 'Rechazar', disabled: busy, onClick: () => action(() => workflow.resolve(row.id, 'rejected')) }),
        row.state === 'ready' && Button({ label: 'Confirmar pares', kind: 'primary', disabled: busy || !workflow.canConfirm, onClick: () => {
          const readingChanged = readingFields.some(([key]) => row.reading[key] !== edited[key]) || Number(edited.quantity) !== row.quantity
            || edited.candidate !== row.candidate || edited.physicalDistinct !== row.physicalDistinct;
          if (readingChanged) { error = 'Valida primero los cambios de la lectura.'; render(); return; }
          ConfirmDialog({ title: 'Confirmar existencia física',
            description: `${row.quantity} par(es) de ${row.reading.style} · ${row.reading.color} · ${row.reading.size} en ${branchName(row.branch)}.`,
            confirmLabel: 'Confirmar pares', onConfirm: () => action(() => workflow.confirm(row.id)) });
        } }),
        row.state === 'ready' && !workflow.canConfirm && h('p', { class: 'scan-meta' }, 'La confirmación oficial está disponible en el entorno de pruebas.'),
        row.receipt && h('p', { class: 'scan-meta' }, 'Recibo ', row.receipt.movement_id, ' · ', formatDate(row.receipt.received_at))));
  }

  function review() {
    const results = model.captures.filter(matches).sort((a, b) => b.capturedAt.localeCompare(a.capturedAt) || a.ordinal - b.ordinal);
    const row = results.find(item => item.id === selectedCapture);
    return [
      PageHeader({ title: 'Centro de revisión', description: 'Coteja las lecturas de este dispositivo con el catálogo y la evidencia.',
        actions: [Button({ label: 'Volver al escáner', href: '#/escaner' })] }),
      notice(), reviewFilters(),
      h('div', { class: 'scan-grid scan-review-grid' },
        h('section', { class: 'panel scan-panel scan-review-list' },
          h('div', { class: 'scan-panel-title' }, h('h2', {}, 'Lecturas'), StatusBadge({ label: String(results.length), dot: false })),
          model.captures.some(item => item.state === 'pending' || (item.state === 'error' && item.retryable)) &&
            Button({ label: 'Sincronizar pendientes', disabled: busy || !workflow.canConfirm || !isOnline(), onClick: () => action(() => workflow.sync(true)) }),
          !results.length && h('p', { class: 'scan-meta' }, 'Sin lecturas para estos filtros.'),
          h('ul', { class: 'scan-list' }, results.slice(0, reviewLimit).map(item => h('li', { class: 'scan-list-row' },
            h('button', { class: 'scan-row-button', type: 'button', 'aria-pressed': String(item.id === selectedCapture),
              onclick: () => {
                choose(item);
                if (matchMedia('(max-width: 700px)').matches) {
                  const target = document.getElementById('scan-reading-detail');
                  target?.scrollIntoView({ block: 'start' });
                  target?.focus({ preventScroll: true });
                }
              } }, h('strong', {}, item.reading.style || 'Estilo pendiente'), badge(item.state),
            h('small', {}, [item.reading.color, item.reading.size, branchName(item.branch)].filter(Boolean).join(' · ')))))),
          results.length > reviewLimit && Button({ label: 'Ver más lecturas', onClick: () => { reviewLimit += 30; render(); } })),
        reviewDetail(row)),
    ];
  }

  function render() {
    if (!view || closed || !['escaner', 'revision'].includes(view.route.key)) return;
    const restore = focusRender();
    replaceContents(element, view.route.key === 'escaner' ? scanner() : review());
    if (stream && video.isConnected) void video.play().catch(() => {});
    restore();
  }
  const changed = () => {
    if (refreshTimer) return;
    refreshTimer = setTimeout(() => { refreshTimer = null; void refresh(); }, 90);
  };
  workflow.changes.addEventListener('change', changed);
  return {
    mount(next) { view = next; render(); return element; },
    refresh,
    async reconnect() {
      try { await workflow.sync(true); }
      catch (failure) { if (!closed) Toast({ message: failure.message, tone: 'error' }); }
    },
    leave() { cancelCamera(); clearPreview(); },
    close() { closed = true; this.leave(); clearTimeout(refreshTimer); workflow.changes.removeEventListener('change', changed); workflow.close(); },
  };
}

import { ProductLocations } from './physical-inventory.mjs';
import { h, AppShell, BranchSelector, EmptyState, PageHeader, Button, Drawer, Dialog, ConfirmDialog,
  Select, SyncIndicator, MenuLinks, Toast } from './components.mjs';
import { connect, createStore, loadContext, loadDashboard, pendingCaptures, rememberedBranch, rememberBranch, ALL_BRANCHES } from './data.mjs';
import { createDemo, demoRoles } from './demo.mjs';
import { createDemoSession } from './demo-session.mjs';
import { Dashboard, Movements, summaryAbout, formatReadAt } from './dashboard.mjs';
import { createInventoryRepository, rpcCatalogWriter, scanPresentationCatalog, supabaseInventorySource } from './inventory-repository.mjs';
import { createInventoryView } from './inventory.mjs';
import { openScanStore } from './scan-store.mjs';
import { catalogOutbox } from './catalog-outbox.mjs';
import { createReleaseUpdates } from './release-updates.mjs';
import { createSessionDiagnostics } from './session-diagnostics.mjs';
import { protectReleaseWork, releaseWorkPending } from './release-work.mjs';
import { userError } from './errors.mjs';
import { recognitionService } from './recognition.mjs';
import { rpcScanWriter, scanWorkflow } from './scan-workflow.mjs';
import { createScanCloud, scanCloudSource } from './scan-cloud.mjs';
import { createLabelsView } from './labels.mjs';
import { labelSource } from './labels-repository.mjs';
import { createScannerView } from './scanner.mjs';
import { createOperationsView } from './operations.mjs';
import { operationsService } from './operations-service.mjs';
import { createTenantView, tenantChooser } from './tenant.mjs';

import { goTo, isDemo, loginHref, loginReturn, normalizeRoute, routeFragment, routeHref } from './navigation.mjs';
import { Login } from './login.mjs';
import { legacyRecovery } from './legacy-recovery.mjs';

const routes = [
  { key: 'inicio', label: 'Inicio', icon: 'home', group: 'Operación' },
  { key: 'escaner', label: 'Escanear', icon: 'scan', group: 'Operación', description: 'Lee etiquetas con cámara o abre una captura manual.' },
  { key: 'inventario', label: 'Inventario', icon: 'box', group: 'Operación', description: 'Consulta fichas, tallas y existencias por corrida y sucursal.' },
  { key: 'revision', label: 'Centro de revisión', mobile: 'Revisión', icon: 'review', group: 'Operación', description: 'Corrige lecturas y valida fichas pendientes de precio o material.' },
  { key: 'movimientos', label: 'Movimientos', icon: 'moves', group: 'Gestión', description: 'Consulta cambios confirmados de inventario y abre la carga por sucursal.' },
  { key: 'etiquetas', label: 'Etiquetas', icon: 'tag', group: 'Gestión', description: 'Preparación de etiquetas y control de lotes de impresión.' },
  { key: 'integraciones', label: 'Integraciones', icon: 'plug', group: 'Gestión', description: 'Accede a la conciliación de existencias y exportaciones para SAZ.' },
  { key: 'reportes', label: 'Reportes', icon: 'report', group: 'Gestión', description: 'Exporta existencias, fichas por preparar e imágenes.' },
  { key: 'configuracion', label: 'Configuración', icon: 'settings', group: 'Sistema', description: 'Consulta la cuenta, la sincronización y las fuentes de los indicadores.' },
];
const emptyContext = { user: null, organization: null, role: null, branches: [], canOperate: false };
function currentRoute() {
  const fragment = routeFragment(new URL(location.href));
  if (fragment === '#/login') return {key:'login',label:'Iniciar sesión'};
  if (fragment==='#/empresa') return {key:'empresa',label:'Administración de empresa',icon:'settings'};
  if (fragment==='#/plataforma') return {key:'plataforma',label:'Plataforma',icon:'settings'};
  if (fragment==='#/trabajos') return {key:'trabajos',label:'Trabajos',icon:'report'};
  const operation = fragment.match(/^#\/(movimientos|integraciones)\/(carga|lotes|nuevo|cortes|recibo|corte)(?:\/([a-f0-9-]{36}))?$/i);
  if (operation) {
    const [, key, action, batchId] = operation;
    const pages = key === 'movimientos' ? { carga: 'create', lotes: 'imports', recibo: 'batch' }
      : { nuevo: 'create', cortes: 'cuts', corte: 'batch' };
    if (pages[action] && (pages[action] === 'batch') === Boolean(batchId)) {
      return { ...routes.find(route => route.key === key), operationPage: pages[action], batchId };
    }
  }
  if (fragment === '#/reportes/saz') return { ...routes.find(route => route.key === 'reportes'), report: 'saz' };
  const session = fragment.match(/^#\/escaner\/sesion\/([a-f0-9-]{36})$/i);
  if (session) return { ...routes.find(route => route.key === 'escaner'), sessionId: session[1] };
  const reviewSession = fragment.match(/^#\/revision\/sesion\/([a-f0-9-]{36})(?:\/foto\/([a-f0-9-]{36}))?$/i);
  if (reviewSession) return { ...routes.find(route => route.key === 'revision'), label: 'Revisión de sesión',
    reviewSessionId: reviewSession[1], reviewPhotoId: reviewSession[2] };
  const revision = fragment.match(/^#\/revision\/(?:(movimiento)\/)?([a-z0-9-]{1,80})$/i);
  if (revision) return { ...routes.find(route => route.key === 'revision'),
    ...(revision[1] ? { movementId: revision[2] } : { captureId: revision[2] }) };
  const match = fragment.match(/^#\/inventario\/([A-Za-z0-9-]{1,80})(\/(?:fotos|ubicaciones))?$/);
  if (match) return { ...routes.find(route => route.key === 'inventario'), productId: match[1], productTab: ({ '/fotos': 'photos', '/ubicaciones': 'locations' })[match[2]] || 'stock' };
  return routes.find(route => '#/' + route.key === fragment) || routes[0];
}
normalizeRoute();
const settings = new URL(location.href);
const demo = isDemo(settings);
const commercialDemo = demo && settings.searchParams.get('origen') === 'comercial';
const commercialReturn = '/#recorridos';
const demoRole = demoRoles.find(role=>role.id===settings.searchParams.get('rol'))?.id || 'admin';
const demoSession = demo ? createDemoSession(demoRole) : null;
const sample = demoSession ? createDemo(demoRole, demoSession, await demoSession.load()) : null;
let sampleReady = !sample;
let sampleError;
const chosenDemoBranch = demoSession?.branch();
const initialBranch = sample?.context.branches.find(branch => branch.id === chosenDemoBranch)?.id
  || (sample?.context.scoped ? sample.context.branches[0].id : ALL_BRANCHES);
const readSidebar = () => { try { return localStorage.getItem('rastro-v2-sidebar') === 'compact'; } catch { return false; } };
const root = document.getElementById('app');
const state = createStore({
  route: currentRoute(), context: sample?.context || emptyContext, demo, branch: initialBranch, days: 7,
  distribution: 'brands', online: demo || navigator.onLine, collapsed: readSidebar(),
  pending: null, loading: !demo, dashboard: sample?.dashboard(ALL_BRANCHES, 7) || null, error: '',
});
const platformRoute = { key: 'plataforma', label: 'Plataforma', icon: 'settings', group: 'Sistema' };
const navigation = view => view.demo && demoRole === 'platform' ? [platformRoute] : [...routes,
  view.demo && view.context.organization && {key:'empresa',label:'Empresa',icon:'settings',group:'Sistema'},
  view.context.managed && view.context.organization && {key:'trabajos',label:'Trabajos',icon:'report',group:'Sistema'},
  view.context.platform && platformRoute,
].filter(Boolean);
const cache = new Map();
const maxCacheAge = 30_000;
let client;
let catalogWrites = false;
let normalizedKeys = false;
let scanWrites = false;
let scanCloud = false;
let scanDrafts = false;
let labelPilot = false;
let labelsView;
let operationsPilot = false;
let reportsPilot = false;
let operationsView;
let tenantView;
let tenantPilot = false;
let permittedTenants;
let onlyOrganization;
let workerReady;
let legacyOrganization;
let authStorageKey;
const operationsRoutes = ['movimientos', 'integraciones', 'reportes'];
let requestedOrganization;
let activeSession;
let sessionRequest;
let dashboardRequest;
let inventoryView;
let inventoryContext;
let inventoryRepository;
let scanView;
let scanLoading;
let scanError;
let lastScopeCheck = 0;
let authEventVersion = 0;
let initializing = false;
let diagnostics = createSessionDiagnostics();
const catalogChannel = !demo && typeof BroadcastChannel === 'function' ? new BroadcastChannel('rastro-catalog-v1') : null;
const updates = createReleaseUpdates({ safeToReload: () => {
  if (!sampleReady || state.get().loading || releaseWorkPending() || document.querySelector('dialog[open]')) return false;
  if ([scanView, labelsView, operationsView, tenantView, inventoryRepository].some(view => view?.releaseBlocked?.())) return false;
  return ![...document.querySelectorAll('[data-release-form] input, [data-release-form] textarea, [data-release-form] select')].some(field => {
    if (field.tagName === 'SELECT') return [...field.options].some(option => option.selected !== option.defaultSelected);
    if (['checkbox', 'radio'].includes(field.type)) return field.checked !== field.defaultChecked;
    return field.value !== field.defaultValue;
  });
} });
document.body.append(updates.notice);

function invalidateDashboard() {
  dashboardRequest?.abort();
  cache.clear();
  if (state.get().dashboard) state.set({ dashboard: null });
  void refreshDashboard({ force: true });
}

catalogChannel?.addEventListener('message', event => {
  const { context } = state.get();
  if (!context.organization || event.data?.organization !== context.organization.id ||
    event.data.actor && event.data.actor !== context.user?.id) return;
  const precise = inventoryRepository?.invalidateCatalogChange(event.data);
  inventoryView?.refresh({ invalidate: !precise });
  if (event.data.kind !== 'gallery') invalidateDashboard();
});

function inventoryScreen(view) {
  if (!view.context.organization) {
    return h('div', { class: 'module-page' }, PageHeader({ title: 'Inventario' }),
      h('section', { class: 'panel' }, EmptyState({ title: view.loading ? 'Validando sesión…' : 'Inicia sesión para consultar el inventario',
        description: view.error || 'Inicia sesión en Rastro para consultar tu catálogo.',
        actions: view.loading ? [] : [Button({ label: 'Abrir sesión', href: loginHref(), kind: 'primary' }),
          Button({ label: 'Ver demostración', onClick: () => switchDemo(true) })] })));
  }
  const repository = repositoryFor(view);
  inventoryView ||= createInventoryView({ repository, context: view.context, isOnline: () => state.get().online, onBranch: setBranch,
    recognition: recognitionFor(view) });
  return inventoryView.mount(view);
}

function repositoryFor(view) {
  if (inventoryContext !== view.context) {
    inventoryContext = view.context;
    const online = () => state.get().online && !view.context.offline;
    const source = view.demo ? sample.source : supabaseInventorySource(client, view.context, { normalizedKeys });
    const traceSource = scanCloud && client && view.context.canOperate && !view.context.offline && !view.demo
      ? scanCloudSource(client, view.context) : null;
    const catalogPermission = !view.context.scoped && (catalogWrites || scanWrites && !view.context.managed)
      && ['admin','editor'].includes(view.context.role);
    inventoryRepository = createInventoryRepository({ source, traceSource, context: view.context, isOnline: online,
      diagnostics: view.demo ? undefined : diagnostics,
      outbox: view.demo ? (demoSession.durable ? demoSession.outbox : null) : view.context.user ? catalogOutbox(view.context) : null,
      writer: view.demo ? sample.mediaWriter : !view.context.offline && view.context.canOperate
        ? rpcCatalogWriter(client, { photoOnly: !catalogWrites, priceAllowed: true, physicalOnly: !catalogPermission }) : null,
      onChange: (_receipt, change) => {
        catalogChannel?.postMessage({ organization: view.context.organization.id, actor: view.context.user.id, ...change });
        if (['gallery','physical','management'].includes(change.kind)) inventoryView?.refresh({ invalidate: false });
        if (change.kind !== 'gallery') invalidateDashboard();
      } });
    void inventoryRepository.resumePendingCatalogChanges()?.catch(() => {});
  }
  return inventoryRepository;
}

function recognitionFor(view) {
  const { context } = view;
  return view.demo ? sample.recognition : recognitionService({
    diagnostics,
    remote: context.canOperate && !context.offline && (!onlyOrganization || scanCloud || scanDrafts),
    isOnline: () => state.get().online && !context.offline,
    authorize: async () => (await client?.auth.getSession())?.data?.session?.access_token,
  });
}

function startScanner(view) {
  const context = view.context;
  if (scanView || !context.organization) return;
  if (!scanLoading && !scanError) {
    const repository = repositoryFor(view);
    scanLoading = (view.demo ? sample.seedScanner().then(()=>sample.store) : openScanStore(context.organization.id, context.user.id)).then(store => {
      if (context !== state.get().context) { store.close(); return; }
      const isOnline = () => state.get().online && !context.offline;
      const invalidateStock = () => {
        repository.invalidate();
        inventoryView?.refresh();
        catalogChannel?.postMessage({ organization: context.organization.id });
        invalidateDashboard();
      };
      const enabled = scanWrites && (!context.managed || scanCloud) && !context.offline && !view.demo && context.canOperate;
      const cloud = enabled && scanCloud ? createScanCloud({
        store, source: scanCloudSource(client, context), context, isOnline, diagnostics, onReceipt: invalidateStock,
      }) : null;
      const draftOnly = (scanDrafts || context.offlineScanDrafts) && !scanWrites && !context.offlineScanCloud;
      const workflow = scanWorkflow({ store, context, isOnline, cloud, draftOnly, lookup: repository.captureLookup, shoeLookup: repository.shoeRuns,
        dynamicCatalog: view.demo ? sample.dynamicCatalog : enabled || (draftOnly && !context.offline)
          ? scanPresentationCatalog(client, context.organization.id, invalidateStock) : null,
        recognition: recognitionFor(view),
        allowConfirmation: context.canOperate && (view.demo || (context.managed ? scanCloud || context.offlineScanCloud
          : scanWrites || context.offlineScanWrites === true)),
        writer: view.demo ? sample.writeScan : cloud?.commit || (enabled ? rpcScanWriter(client) : null),
        onReceipt: invalidateStock,
      });
      cloud?.start();
      scanView = createScannerView({ workflow, context, isOnline, demoEvidence: sample?.demoEvidence,
        sessionScope: demoSession?.scope, repository });
      void scanView.refresh();
      void scanView.reconnect();
    }).catch(error => { if (context === state.get().context) scanError = userError(error, 'abrir el escáner'); }).finally(() => {
      if (context !== state.get().context) return;
      scanLoading = null;
      render(state.get());
    });
  }
}

function scannerScreen(view) {
  const context = view.context;
  if (!context.organization) return h('div', { class: 'module-page' }, PageHeader({ title: view.route.label }),
    h('section', { class: 'panel' }, EmptyState({ title: view.loading ? 'Validando sesión…' : 'Inicia sesión en Rastro',
      description: view.error || 'Usa tu cuenta para abrir las sesiones de inventario.',
      actions: view.loading ? [] : [Button({ label: 'Abrir sesión', href: loginHref(), kind: 'primary' }),
        Button({ label: 'Ver demostración', onClick: () => switchDemo(true) })] })));
  if (scanView) return scanView.mount(view);
  startScanner(view);
  return h('div', { class: 'module-page' }, PageHeader({ title: view.route.label }),
    h('section', { class: 'panel' }, EmptyState({ title: scanError ? 'No se abrió la cola de captura' : 'Abriendo sesiones…',
      description: scanError, actions: scanError ? [Button({ label: 'Reintentar', onClick: () => { scanError = ''; render(state.get()); } })] : [] })));
}

function labelsScreen(view) {
  if (view.demo || view.context.labelPilot) {
    labelsView ||= createLabelsView({ context: view.context, source: view.demo
      ? sample.labels : labelSource(client, view.context, repositoryFor(view)) });
    return labelsView.mount(view);
  }
  return h('div', { class: 'module-page' }, PageHeader({ title: 'Etiquetas' }),
    h('section', { class: 'panel' }, EmptyState({
      title: view.loading ? 'Validando permisos…' : 'Centro de etiquetas',
      description: view.context.organization ? 'El piloto requiere una empresa y sucursal con permiso de operación.'
        : 'Inicia sesión para abrir el espacio de etiquetas.',
      actions: view.loading ? [] : [Button({ label: 'Ver demostración', onClick: () => switchDemo(true) })], icon: 'tag',
    })));
}

const needsDashboard = (route, context) => route.key === 'inicio' || route.key === 'movimientos' && !context.operationsPilot;

async function refreshDashboard({ force = false, notify = false } = {}) {
  const view = state.get();
  if (!needsDashboard(view.route, view.context) || !view.context.organization) return;
  if (view.demo) {
    state.set({ dashboard: sample.dashboard(view.branch, view.days), loading: false, error: '' });
    if (notify) Toast({ message: 'Ejemplo actualizado.' });
    return;
  }
  const key = JSON.stringify([view.context.user.id, view.context.organization.id, view.branch, view.days]);
  const existing = cache.get(key);
  if (!view.online || !client) {
    state.set({ dashboard: existing?.data || view.dashboard, loading: false });
    return;
  }
  if (!force && existing && Date.now() - existing.at < maxCacheAge) {
    state.set({ dashboard: existing.data, loading: false, error: '' });
    return;
  }
  dashboardRequest?.abort();
  const request = new AbortController();
  dashboardRequest = request;
  state.set({ loading: true, error: '' });
  try {
    const dashboard = await loadDashboard(client, view.context, view.branch, view.days, request.signal, stock => {
      if (!request.signal.aborted) {
        state.set({ dashboard: { ...state.get().dashboard, stock, readAt: new Date().toISOString() } });
      }
    });
    if (request.signal.aborted) return;
    if (!dashboard.errors.length) {
      cache.set(key, { at: Date.now(), data: dashboard });
      if (cache.size > 12) cache.delete(cache.keys().next().value);
    }
    state.set({ dashboard, loading: false, pending: view.context.managed ? null : pendingCaptures(view.context.user.id) });
    if (notify && !dashboard.errors.length) Toast({ message: 'Lectura actualizada.' });
  } catch {
    if (request.signal.aborted) return;
    state.set({ loading: false, error: 'Comprueba la conexión y vuelve a consultar.' });
  } finally {
    if (dashboardRequest === request) dashboardRequest = null;
  }
}

function setBranch(branch) {
  const { context, branch: current } = state.get();
  if (current === branch || (branch === ALL_BRANCHES ? context.scoped : !context.branches.some(item => item.id === branch))) return;
  dashboardRequest?.abort();
  rememberBranch(context, branch);
  demoSession?.branch(branch);
  state.set({ branch, dashboard: null, loading: false, error: '' });
  void refreshDashboard();
}

function setDays(days) {
  if (state.get().days === days || ![7, 14].includes(days)) return;
  dashboardRequest?.abort();
  state.set({ days, dashboard: null, loading: false });
  void refreshDashboard();
}

function switchDemo(enabled) {
  if (!enabled && commercialDemo) {
    location.assign(commercialReturn);
    return;
  }
  location.assign(routeHref('#/inicio', new URL(location.href), enabled));
}

function toggleSidebar() {
  const collapsed = !state.get().collapsed;
  try { localStorage.setItem('rastro-v2-sidebar', collapsed ? 'compact' : 'expanded'); } catch {}
  state.set({ collapsed });
}

function filters() {
  const view = state.get();
  if (view.route.key === 'inventario' && !view.route.productId && inventoryView) {
    inventoryView.openFilters();
    return;
  }
  const drawer = Drawer({ title: 'Filtros del inventario',
    content: h('div', { class: 'filter-fields' },
      BranchSelector({ branches: view.context.branches, current: view.branch, compact: false, allowAll: !view.context.scoped,
        id: 'drawer-branch', onChange: branch => { drawer.close(); setBranch(branch); } }),
      Select({ id: 'drawer-range', label: 'Período de captura', current: String(view.days),
        values: [{ id: '7', name: 'Últimos 7 días' }, { id: '14', name: 'Últimos 14 días' }],
        onChange: value => { drawer.close(); setDays(Number(value)); } })),
  });
}

function more() {
  const drawer = Drawer({ title: 'Módulos',
    content: MenuLinks({ routes:navigation(state.get()), current: state.get().route.key, onNavigate: () => drawer.close() }) });
}

function account() {
  const view = state.get();
  Dialog({ title: 'Cuenta y sincronización',
    content: h('div', { class: 'account-details' },
      view.context.user && h('p', {}, view.context.user.email || 'Usuario autenticado'),
      view.context.organization && h('p', {}, view.context.organization.name),
      !view.demo && view.context.tenantPilot && view.online && tenantChooser(view.context,chooseOrganization,'account-tenant-picker'),
      SyncIndicator({ online: view.online, pending: view.pending, busy: view.loading, demo: view.demo })),
    actions: view.demo ? []
      : view.context.user ? [Button({ label: 'Cerrar sesión', onClick: signOut })]
      : [Button({ label: 'Iniciar sesión', href: loginHref(), trailing: 'arrow' })],
  });
}

function chooseOrganization(id) {
  if (!activeSession || !state.get().online || id===state.get().context.selection) return;
  requestedOrganization=id;
  if (tenantPilot) {
    try { sessionStorage.setItem('rastro-selected-company:'+activeSession.user.id,id); } catch { /* Storage is optional. */ }
    cacheVerifiedScope(null);
  }
  void useSession(activeSession,{verify:true,suspend:true});
}

function tenantScreen(view,mode) {
  tenantView ||= createTenantView({client,demoSource:sample?.demoTenant,context:view.context,onSelect:chooseOrganization,
    refresh:()=>{if(activeSession) void useSession(activeSession,{verify:true});}});
  return tenantView.mount(view,mode);
}

const handlers = {
  branch: setBranch, days: setDays, toggleSidebar, more, account, filters,
  refresh: () => { void refreshDashboard({ force: true, notify: true }); },
  distribution: value => state.set({ distribution: value }),
  enterDemo: () => switchDemo(true),
  exitDemo: () => ConfirmDialog({ title: 'Salir de la demostración', description: 'Volverás a la vista de tu cuenta.',
    confirmLabel: 'Salir de demo', onConfirm: () => switchDemo(false) }),
};

const pendingOperations = {
  movimientos: 'La carga por sucursal se habilita al verificar las dependencias del piloto.',
  integraciones: 'La conciliación SAZ se habilita tras validar los contratos de inventario del piloto.',
  reportes: 'Los reportes se habilitan tras validar las consultas y los permisos del piloto.',
};

async function signOut() {
  if (!client) {
    Toast({ message:'Conéctate para cerrar tu sesión.' });
    return;
  }
  try {
    const { error } = await protectReleaseWork(() => client.auth.signOut({ scope:'local' }));
    if (error) throw error;
    await useSession(null);
    location.assign('/login');
  } catch {
    Toast({ message:'No se pudo cerrar la sesión. Revisa la conexión.' });
  }
}

function recoveryPanel(view) {
  if (!view.context.user || view.demo) return null;
  const owner = view.context.user.id;
  const groups = legacyRecovery(owner);
  if (!groups.length) return null;
  return h('section',{class:'panel bridge-panel'},h('h2',{},'Capturas del dispositivo para conciliar'),
    h('p',{},'Descarga las capturas anteriores de esta cuenta. El equipo debe comparar los identificadores con los movimientos confirmados antes de dar de alta pares.'),
    Button({label:'Descargar capturas pendientes',icon:'download',onClick:()=>{
      const rows = legacyRecovery(owner);
      if (!rows.length || state.get().context.user?.id !== owner) return;
      const blob = new Blob([JSON.stringify({schema:'rastro-capturas-anteriores-v1',exportedAt:new Date(),owner,groups:rows})],{type:'application/json'});
      const href = URL.createObjectURL(blob);
      h('a',{href,download:'rastro-capturas-por-conciliar.json'}).click();
      setTimeout(()=>URL.revokeObjectURL(href),1000);
    }}));
}

async function openDiagnostics(view) {
  const { context } = state.get();
  if (context !== view.context || context.role !== 'admin' || context.offline || context.suspended || view.demo) return;
  const repository = inventoryRepository?.organization === context.organization?.id ? inventoryRepository : null;
  const pending = await repository?.pendingChanges().then(rows => rows.length).catch(() => null);
  if (state.get().context !== context) return;
  const samples = diagnostics.snapshot();
  Dialog({ title: 'Diagnóstico de esta sesión', content: h('div', {},
    h('p', {}, 'Mediciones de este dispositivo desde que se abrió la empresa.'),
    Number.isInteger(pending) && h('p', {}, 'Cambios de catálogo en este dispositivo · ' + pending),
    samples.length ? h('ul', {}, samples.map(row => h('li', {},
      `${row.label} · ${row.total} observaciones · ${row.errors} fallos · última ${row.ms} ms`)))
      : h('p', {}, 'Aún no hay mediciones en esta sesión.')) });
}

function configuration(view) {
  return h('div', { class: 'settings-grid' },
    h('section', { class: 'panel bridge-panel' }, h('h2', {}, 'Cuenta'),
      view.context.user ? h('p', {}, view.context.user.email) : h('p', {}, 'Sesión pendiente.'),
      view.context.role && !view.demo && h('p', {}, `Permiso de la empresa · ${({ admin: 'Administración', editor: 'Edición', operator: 'Operación', viewer: 'Consulta' })[view.context.role] || 'Consulta'}`),
      view.demo ? Button({ label: 'Administración de empresa', href: '#/empresa', trailing: 'arrow' }) :
        (view.context.user ? Button({ label: 'Cerrar sesión', onClick: signOut }) :
          Button({ label: 'Iniciar sesión', href: loginHref(), trailing: 'arrow' }))),
    h('section', { class: 'panel bridge-panel' }, h('h2', {}, 'Datos y conexión'),
      SyncIndicator({ online: view.online, pending: view.pending, busy: view.loading, demo: view.demo }),
      view.dashboard?.readAt && h('p', {}, 'Última consulta · ' + formatReadAt(view.dashboard.readAt)),
      Button({ label: 'Fuentes de indicadores', icon: 'help', onClick: () => Dialog({ title: 'Fuentes de indicadores', content: summaryAbout(view.demo) }) }),
      !view.demo && view.context.role === 'admin' && !view.context.offline && !view.context.suspended &&
        Button({ label: 'Diagnóstico de sesión', icon: 'help', onClick: () => void openDiagnostics(view) }),
      !view.demo && Button({ label: 'Ver demostración', onClick: handlers.enterDemo })),
    updates.panel);
}

function openDemoGuide(view = state.get()) {
  const productTrip = view.context.role === 'admin'
    ? 'Abre COS901 para cambiar el precio de su corrida, agregar una talla o asignar una ubicación.'
    : 'Abre COS901 para consultar sus corridas, tallas y existencias por sucursal.';
  const trips = [
    ['Escanear una etiqueta', 'scan', '#/escaner', 'Usa una etiqueta de calzado o ropa. Procesa la foto, revisa la lectura y confirma la entrada.'],
    ['Consultar una ficha', 'box', '#/inventario/cos901-negro', productTrip],
    ['Ver fotografías', 'camera', '#/inventario/cos901-negro/fotos', 'Amplía las fotos de COS901 e identifica la imagen para SAZ.'],
    ['Probar la impresión', 'tag', '#/etiquetas', 'Abre el lote de ejemplo y simula la impresión, la verificación y la colocación.'],
    ['Consultar y exportar existencias', 'report', '#/reportes', 'Selecciona una sucursal y descarga un CSV de las existencias por talla.'],
  ];
  const platform = demoRole === 'platform';
  const scoped = view.context.scoped;
  const visible = platform ? [] : scoped ? [trips[0], trips[3], trips[4]]
    : view.context.canOperate ? trips : [trips[1], trips[2], trips[4]];
  const step = ([label, icon, href, detail]) => {
    const link = Button({ label, icon, href, trailing: 'arrow', kind: 'quiet' });
    link.addEventListener('click', () => {
      guide.close();
      if (href === '#/reportes' && state.get().branch === ALL_BRANCHES) setBranch(view.context.branches[0].id);
    });
    return h('li', {}, link, h('p', {}, detail));
  };
  const guide = Drawer({ title: 'Guía de la demostración', content: h('div', { class: 'demo-guide' },
    h('p', {}, demoSession.durable
      ? 'Calzado Sendero es una empresa ficticia. Los cambios de este rol se guardan en la pestaña aunque recargues la página.'
      : 'El navegador no permitió el guardado local. La demo funciona en esta página y vuelve a los datos de ejemplo al recargar.'),
    visible.length > 0 && h('ul', { class: 'demo-guide-list' }, visible.map(step)),
    Select({ id: 'demo-role', label: 'Rol de demostración', current: demoRole, values: demoRoles, onChange: role => {
      const url = new URL(location.href);
      url.searchParams.set('rol', role);
      location.assign(routeHref(role === 'platform' ? '#/plataforma' : '#/inicio', url, true));
    }}),
    h('small', {}, 'Cada rol tiene su propia sesión de demostración.')),
  actions: [Button({ id: 'demo-reset', label: 'Restablecer demo', onClick: () => ConfirmDialog({
    title: 'Restablecer demostración', description: 'Se borrarán los cambios de muestra de este rol en la pestaña.',
    confirmLabel: 'Restablecer', onConfirm: async () => {
      try {
        await demoSession.reset();
        const target = routeHref('#/inicio');
        if (location.pathname + location.search + location.hash === target) location.reload();
        else location.assign(target);
      } catch (error) {
        Toast({ message: userError(error, 'restablecer la demostración'), tone: 'error' });
      }
    },
  }) }), !commercialDemo && Button({ id: 'demo-exit', label: 'Salir de demo', kind: 'quiet', onClick: () => {
    guide.close();
    handlers.exitDemo();
  } })] });
}

function screen(view) {
  if (!sampleReady) return h('div',{class:'module-page'},PageHeader({title:view.route.label}),
    EmptyState({title:sampleError?'No se abrió la demostración':'Preparando datos de ejemplo…',description:sampleError}));
  if (view.demo && view.route.key==='configuracion') return h('div',{class:'module-page'},PageHeader({title:'Configuración'}),configuration(view));
  if (view.demo && ['empresa','trabajos','plataforma'].includes(view.route.key)) return tenantScreen(view,view.route.key==='empresa'?'configuracion':view.route.key);
  if (view.demo && demoRole==='platform' && view.route.key!=='plataforma') return tenantScreen(view,'plataforma');
  if (view.context.tenantPilot && view.context.user && client &&
    ['configuracion','empresa','plataforma','trabajos'].includes(view.route.key)) {
    const company = ['empresa','configuracion'].includes(view.route.key);
    return company ? [tenantScreen(view,'configuracion'), recoveryPanel(view)] : tenantScreen(view,view.route.key);
  }
  if (['plataforma','trabajos'].includes(view.route.key)) return h('div',{class:'module-page'},
    PageHeader({title:view.route.label}),EmptyState({title:view.context.user?'Capacidad pendiente de habilitar':'Inicia sesión en Rastro',
      actions:view.context.user?[]:[Button({ label:'Iniciar sesión',href:loginHref() })]}));
  if (view.context.tenantPilot && view.context.user && !view.context.organization && client) return tenantScreen(view,'configuracion');
  if (view.context.scoped && view.route.key==='inventario' && view.route.productId && view.route.productTab==='locations') {
    return h('div', { class: 'module-page' }, PageHeader({ title: 'Ficha de sucursal', actions: [Button({ label: 'Volver al inventario', href: '#/inventario' })] }),
      ProductLocations({ id: view.route.productId, branch: view.branch, context: view.context, repository: repositoryFor(view),
        standalone: true, signal: new AbortController().signal }));
  }
  if (view.context.scoped && view.route.key==='inventario' && (client || view.demo && !view.route.productId)) return tenantScreen(view,'scoped');
  if (view.context.scoped && !view.context.canOperate && ['escaner','revision','etiquetas'].includes(view.route.key)) return h('div',{class:'module-page'},PageHeader({title:view.route.label}),
    EmptyState({title:'Consulta por sucursal',description:'Esta membresía usa el inventario acotado y los reportes de su sucursal.',
      actions:[Button({label:'Abrir inventario',href:'#/inventario'}),Button({label:'Ver trabajos',href:'#/trabajos'})]}));
  if (view.route.key === 'inicio') return Dashboard({ state: view, context: view.context, handlers });
  if (view.route.key === 'inventario') return inventoryScreen(view);
  if (['escaner', 'revision'].includes(view.route.key)) return scannerScreen(view);
  if (view.route.key === 'etiquetas') return labelsScreen(view);
  if (view.context.managed && view.route.key==='integraciones' && !view.context.features?.saz) return h('div',{class:'module-page'},
    PageHeader({title:'Integraciones'}),EmptyState({title:'SAZ está desactivado para esta empresa',actions:[Button({label:'Ver configuración',href:'#/configuracion'})]}));
  const reportsOnly = !view.context.operationsPilot && view.context.reportsPilot && !view.context.scoped;
  if (view.context.operationsPilot && operationsRoutes.includes(view.route.key) || reportsOnly && view.route.key === 'reportes') {
    operationsView ||= createOperationsView({ context: view.context, reportsOnly, onBranch: setBranch, onChange:view.demo?()=>{
      inventoryRepository?.invalidate();inventoryView?.refresh();invalidateDashboard();
    }:undefined,service: view.demo ? sample.operations : operationsService(client, view.context, {
      readOnly: reportsOnly,
      isOnline: () => state.get().online && state.get().context === view.context,
      onChange: () => {
        inventoryRepository?.invalidate();
        inventoryView?.refresh();
        invalidateDashboard();
        catalogChannel?.postMessage({ organization: view.context.organization.id });
      },
    }) });
    return operationsView.mount(view);
  }
  if (view.context.managed && operationsRoutes.includes(view.route.key)) return h('div',{class:'module-page'},PageHeader({title:view.route.label}),
    EmptyState({title:'Capacidad pendiente de habilitar',description:pendingOperations[view.route.key]}));
  const body = view.route.key === 'configuracion' ? [configuration(view), recoveryPanel(view)] : [
    view.route.key === 'movimientos' && view.context.organization && Movements({ state: view, handlers }),
    EmptyState({title:'Capacidad pendiente de habilitar',description:pendingOperations[view.route.key]}),
  ];
  return h('div', { class: 'module-page' }, PageHeader({ title: view.route.label, description: view.route.description }), body);
}

function render(view) {
  if (view.route.key === 'login') {
    root.replaceChildren(Login(view, { client, signOut, destination:loginReturn() }));
    document.title = 'Rastro · Iniciar sesión';
    return;
  }
  const active = document.activeElement;
  const id = active?.id;
  const activeHref = active?.closest('.nav-link,.mobile-link')?.getAttribute('href');
  const banner = view.demo && h('aside', { class: 'demo-note', 'aria-label': 'Demostración' },
    h('div', { class: 'demo-identity' }, h('strong', {}, 'Modo demostración'), h('span', {}, 'Datos de ejemplo')),
    h('div', { class: 'demo-actions' },
      Button({ id: 'demo-guide', label: 'Guía de la demo', kind: 'quiet', onClick: () => openDemoGuide(view) }),
      commercialDemo && h('a', { class: 'text-link', href: commercialReturn }, 'Volver al sitio')));
  const volatile = view.demo && !demoSession.durable && h('p', { class: 'offline-note demo-storage-note', role: 'status' },
    'La demo funciona en memoria. Si recargas, se volverán a cargar los datos de ejemplo.');
  root.replaceChildren(AppShell({ routes:navigation(view), route: view.route, context: view.context, state: view, handlers,
    content:[banner,volatile,screen(view)] }));
  if (id) document.getElementById(id)?.focus({ preventScroll: true });
  else if (activeHref) [...root.querySelectorAll('a[href]')].find(item => item.getAttribute('href') === activeHref && item.offsetParent)?.focus({ preventScroll: true });
  document.title = `Rastro · ${view.route.label}`;
}
state.subscribe(render);
render(state.get());
if (sample) void sample.seed().then(()=>{sampleReady=true;render(state.get());return refreshDashboard();})
  .catch(error=>{sampleError=userError(error, 'preparar los datos de ejemplo');render(state.get());});

function changeRoute() {
  normalizeRoute();
  const route = currentRoute();
  const previous = state.get().route;
  if (route.key === previous.key && route.productId === previous.productId && route.productTab === previous.productTab &&
    route.captureId === previous.captureId && route.movementId === previous.movementId && route.sessionId === previous.sessionId &&
    route.reviewSessionId === previous.reviewSessionId && route.reviewPhotoId === previous.reviewPhotoId &&
    route.operationPage === previous.operationPage && route.batchId === previous.batchId && route.report === previous.report) return;
  if (route.key !== 'inventario') inventoryView?.leave();
  if (route.key !== 'etiquetas') labelsView?.leave();
  if (!operationsRoutes.includes(route.key)) operationsView?.leave();
  if (route.key !== previous.key) scanView?.leave();
  const stopDashboard = dashboardRequest && !needsDashboard(route, state.get().context);
  if (stopDashboard) dashboardRequest.abort();
  state.set({ route, ...(stopDashboard && { loading: false }) });
  window.scrollTo({ top: 0 });
  document.getElementById('rastro-main')?.focus({ preventScroll: true });
  void refreshDashboard();
}
window.addEventListener('hashchange', changeRoute);
window.addEventListener('popstate', changeRoute);
document.addEventListener('click', event => {
  if (event.defaultPrevented || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const link = event.target.closest('a[href]');
  if (!link || link.target || link.hasAttribute('download')) return;
  const url = new URL(link.href, location.origin);
  if (url.origin !== location.origin || !/^\/(?:app|demo)(?:\/|$)|^\/platform$/.test(url.pathname) || isDemo(url) !== demo || state.get().route.key === 'login') return;
  event.preventDefault();
  goTo(url.pathname + url.search + url.hash);
});
document.querySelector('.skip-link').addEventListener('click', event => {
  event.preventDefault();
  document.getElementById('rastro-main')?.focus();
});
window.addEventListener('online', () => {
  if (activeSession && client) void useSession(activeSession, { verify: true, suspend: true });
  state.set({ online: true });
  void inventoryRepository?.resumePendingCatalogChanges()?.catch(() => {});
  if (!client && !state.get().demo) void initialize();
});
window.addEventListener('offline', () => {
  if (demo) return;
  dashboardRequest?.abort();
  sessionRequest?.abort();
  state.set({ online: false, loading: false });
});
window.addEventListener('storage', () => {
  const { context, demo: inDemo } = state.get();
  if (!inDemo && context.user && !context.managed) state.set({ pending: pendingCaptures(context.user.id) });
});

function clearSessionViews(userId, error = '') {
  diagnostics = createSessionDiagnostics();
  dashboardRequest?.abort();
  cache.clear();
  scanView?.close();
  labelsView?.close();
  labelsView = null;
  operationsView?.close();
  operationsView = null;
  tenantView?.close();
  tenantView = null;
  scanView = null;
  scanError = '';
  scanLoading = null;
  inventoryView?.close();
  inventoryRepository?.close();
  inventoryRepository = null;
  inventoryView = null;
  inventoryContext = null;
  document.getElementById('overlay-root').replaceChildren();
  document.getElementById('toast-root').replaceChildren();
  state.set({ context: emptyContext, dashboard: null, branch: ALL_BRANCHES, pending: null, loading: Boolean(userId) && !error, error });
}

const verifiedScopeKey = 'rastro-verified-scan-scope-v1';
function cacheVerifiedScope(context) {
  try {
    if (!context?.organization) localStorage.removeItem(verifiedScopeKey);
    else {
      const { user, organization, branches, role, canOperate } = context;
      localStorage.setItem(verifiedScopeKey, JSON.stringify({ checkedAt: Date.now(), authStorageKey,
        context: { user: { id: user.id, email: user.email }, organization, branches, role, canOperate, offline: true,
          managed:context.managed, scoped:context.scoped, tenantPilot:context.tenantPilot,
          offlineScanCloud: scanCloud, offlineScanDrafts: scanDrafts, offlineScanWrites: scanWrites && ['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname) } }));
    }
  } catch { /* The app can continue without a reload fallback. */ }
}
function offlineScope() {
  try {
    const saved = JSON.parse(localStorage.getItem(verifiedScopeKey));
    if (!saved?.authStorageKey || !saved.context?.user?.id) return null;
    const session=JSON.parse(localStorage.getItem(saved.authStorageKey)||'null');
    const age = Date.now() - saved.checkedAt;
    if (session?.user?.id === saved.context.user.id && Number(session.expires_at)*1000 > Date.now() && age >= 0 && age < 3_600_000) {
      return saved.context;
    }
  } catch { /* A previously verified scope is required. */ }
  return null;
}

const scopeKey = context => JSON.stringify([
  context.user?.id, context.user?.email, context.organization?.id, context.organization?.name,
  context.role, !!context.offline,context.selection,context.managed,context.scoped,context.platform,context.mayCreate,
  context.features,
  context.organization?.currency,context.organization?.timezone,context.suspended,
  context.organizations?.map(({ id, name, active, role, scoped }) => [id,name,active,role,scoped]), context.branches.map(({id,code,name})=>[id,code,name]),
]);

async function useSession(session, { verify = false, suspend = false } = {}) {
  const userId = session?.user?.id || null;
  const previousUserId = activeSession?.user?.id || null;
  activeSession = session;
  const sameUser = previousUserId === userId;
  if (sameUser && !verify) {
    if (!userId) {
      cacheVerifiedScope(null);
      if (state.get().context.user) clearSessionViews(null);
      else if (state.get().loading) state.set({ loading: false });
    }
    return;
  }
  sessionRequest?.abort();
  if (previousUserId && !sameUser) { requestedOrganization = null; cacheVerifiedScope(null); }
  if (!sameUser || suspend) clearSessionViews(userId);
  if (!userId) { cacheVerifiedScope(null); requestedOrganization = null; return; }
  lastScopeCheck = Date.now();
  const request = new AbortController();
  sessionRequest = request;
  try {
    if (tenantPilot && !requestedOrganization) {
      try { requestedOrganization=sessionStorage.getItem('rastro-selected-company:'+userId); } catch { /* Storage is optional. */ }
    }
    const identity = await client.auth.getUser(session.access_token);
    if (identity.error || identity.data?.user?.id !== userId) throw Error('La sesión ya no está disponible.');
    request.signal.throwIfAborted();
    const verified = await loadContext(client, session, request.signal, requestedOrganization,
      { tenantPilot, legacyOrganization, permittedTenants, onlyOrganization });
    const context = { ...verified, scanCloud: scanCloud && verified.canOperate, labelPilot: labelPilot && verified.canOperate,
      operationsPilot, reportsPilot, workerReady };
    if (request.signal.aborted) return;
    requestedOrganization = context.selection || context.organization?.id || null;
    cacheVerifiedScope(context);
    const current = state.get().context;
    if (scopeKey(current) === scopeKey(context)) return;
    if (current.user) clearSessionViews(userId);
    state.set({ context, branch: context.organization ? rememberedBranch(context) : ALL_BRANCHES,
      pending: context.managed ? null : pendingCaptures(userId), loading: false });
    if ((scanWrites || scanDrafts) && context.canOperate) startScanner(state.get());
    await refreshDashboard();
  } catch {
    if (!request.signal.aborted && navigator.onLine) {
      cacheVerifiedScope(null);
      clearSessionViews(userId, 'No se pudo validar una empresa para esta cuenta.');
    }
  }
}

function verifyVisibleScope() {
  if (activeSession && document.visibilityState === 'visible' && state.get().online && Date.now() - lastScopeCheck >= 30_000) {
    void useSession(activeSession, { verify: true });
  }
}
document.addEventListener('visibilitychange', verifyVisibleScope);
if (!demo) setInterval(verifyVisibleScope, 30_000);

async function initialize() {
  if (demo || initializing) return;
  if (!navigator.onLine) {
    const context = offlineScope();
    if (context) {
      requestedOrganization = context.organization.id;
      state.set({ context, branch: rememberedBranch(context), loading: false });
    } else state.set({ loading: false, error: 'Conéctate para validar tu cuenta en este dispositivo.' });
    return;
  }
  initializing = true;
  try {
    ({ client, catalogWrites, normalizedKeys, scanWrites, scanCloud, scanDrafts, labelPilot, operationsPilot, reportsPilot,
      tenantPilot,legacyOrganization,authStorageKey,permittedTenants,onlyOrganization,workerReady } = await connect());
    client.auth.onAuthStateChange((event, session) => {
      const version = ++authEventVersion;
      if (!session) { void useSession(session); return; }
      if (activeSession && (activeSession.user?.id !== session.user?.id || event === 'USER_UPDATED')) {
        sessionRequest?.abort();
        clearSessionViews(session.user?.id);
      }
      setTimeout(() => {
        if (version === authEventVersion) void useSession(session, { verify: event !== 'INITIAL_SESSION' });
      }, 0);
    });
    const { data, error } = await client.auth.getSession();
    if (error) throw error;
    await useSession(data.session);
  } catch (error) {
    state.set({ loading: false, error: userError(error, 'verificar la sesión') });
  } finally {
    initializing = false;
  }
}

void initialize();
void updates.start();

import { routeHref } from './navigation.mjs';
const icons = {
  home: 'M3 10l9-7 9 7v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1z',
  scan: 'M4 8V5a1 1 0 0 1 1-1h3m8 0h3a1 1 0 0 1 1 1v3m0 8v3a1 1 0 0 1-1 1h-3m-8 0H5a1 1 0 0 1-1-1v-3m0-4h16',
  camera: 'M4 7h4l2-3h4l2 3h4a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1zm12 6a4 4 0 1 0-8 0 4 4 0 0 0 8 0z',
  box: 'M3 7l9-4 9 4v10l-9 4-9-4zM3 7l9 4 9-4m-9 4v10m-4.5-16l9 4',
  review: 'M8 4H5v17h14V4h-3M8 3h8v4H8zm0 10l2 2 5-5',
  moves: 'M3 7h17l-4-4m5 4l-4 4M21 17H4l4-4m-5 4l4 4',
  tag: 'M21 13l-8 8L3 11V3h8zM7.5 7.5h.01',
  plug: 'M8 3v5m8-5v5M6 8h12v3a6 6 0 0 1-12 0zm6 9v4',
  report: 'M4 3v17h17M8 16v-3m4 3V8m4 8V5m4 11v-5',
  settings: 'M4 7h16M4 17h16M8 4v6m8 4v6',
  menu: 'M4 6h16M4 12h16M4 18h16',
  collapse: 'M3 4h18v16H3zm6 0v16m7-12l-3 4 3 4',
  store: 'M3 9l2-5h14l2 5v2a3 3 0 0 1-5 2 3 3 0 0 1-4 0 3 3 0 0 1-4 0 3 3 0 0 1-5-2zm2 5v6h14v-6m-9 6v-4h4v4',
  chevron: 'M6 9l6 6 6-6',
  right: 'M9 6l6 6-6 6',
  arrow: 'M5 12h14m-6-6l6 6-6 6',
  close: 'M6 6l12 12M18 6L6 18',
  refresh: 'M20 10a8 8 0 0 0-14-4L3 9m0-5v5h5m-4 5a8 8 0 0 0 14 4l3-3m0 5v-5h-5',
  clock: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0zM12 6v6l4 2',
  calendar: 'M5 4h14a2 2 0 0 1 2 2v13H3V6a2 2 0 0 1 2-2zm-2 5h18M8 2v4m8-4v4',
  search: 'M10.5 18a7.5 7.5 0 1 1 0-15 7.5 7.5 0 0 1 0 15zm5.5-2l4 4',
  help: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0zM9 9a3 3 0 0 1 6 0c0 2-3 2-3 4m0 3h.01',
  check: 'M5 12l4 4 10-10',
  layers: 'M12 3l9 5-9 5-9-5zm-9 9l9 5 9-5m-18 4l9 5 9-5',
  upload: 'M12 16V4m-5 5l5-5 5 5M4 15v5h16v-5',
  grid: 'M4 4h6v6H4zm10 0h6v6h-6zM4 14h6v6H4zm10 0h6v6h-6z',
  filters: 'M4 7h16M7 12h10m-7 5h4',
  wifi: 'M3 9a14 14 0 0 1 18 0M6 13a9 9 0 0 1 12 0m-9 4a4 4 0 0 1 6 0m-3 3h.01',
  offline: 'M3 9a14 14 0 0 1 18 0M6 13a9 9 0 0 1 12 0m-9 4a4 4 0 0 1 6 0m-3 3h.01M3 3l18 18',
};

const contentNodes = children => children.flat(Infinity).filter(child => child != null && typeof child !== 'boolean');

export function replaceContents(element, ...children) {
  element.replaceChildren(...contentNodes(children));
}

export function h(tag, attributes = {}, ...children) {
  const el = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) {
    if (value === false || value == null) continue;
    if (name === 'class') el.className = value;
    else if (name === 'href' && typeof value === 'string' && value.startsWith('#/')) el.setAttribute(name, routeHref(value));
    else if (name.startsWith('on') && typeof value === 'function') el.addEventListener(name.slice(2), value);
    else el.setAttribute(name, value === true ? '' : value);
  }
  el.append(...contentNodes(children));
  return el;
}

export function Icon(name, size = 20) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  for (const [key, value] of Object.entries({ width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.7, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' })) {
    svg.setAttribute(key, value);
  }
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', icons[name] || icons.box);
  svg.append(path);
  return svg;
}

export function Button({ label, icon, trailing, kind = 'secondary', href, onClick, disabled, busy, title, id, iconOnly, pressed } = {}) {
  const content = [icon && Icon(icon, 17), !iconOnly && label, trailing && Icon(trailing, 16)];
  const attributes = {
    class: `button button--${kind}${iconOnly ? ' button--icon' : ''}`, title, id,
    'aria-label': iconOnly ? label : null, 'aria-busy': busy ? 'true' : null,
    'aria-pressed': pressed == null ? null : String(pressed),
  };
  return href && !disabled ? h('a', { ...attributes, href }, content)
    : h('button', { ...attributes, type: 'button', onclick: onClick, disabled: disabled || busy }, content);
}

export function Input({ id, label, type = 'text', value = '', placeholder, icon, onInput, error, disabled, hideLabel, list, maxlength, className = '' }) {
  const control = h('input', {
    id, class: 'field-control', type, value, placeholder, disabled, list, maxlength,
    'aria-invalid': error ? 'true' : null, 'aria-describedby': error ? `${id}-error` : null,
    oninput: onInput ? event => onInput(event.target.value) : null,
  });
  return h('div', { class: `field ${className}` }, h('label', { for: id, class: hideLabel ? 'sr-only' : null }, label),
    h('div', { class: icon ? 'input-icon' : null }, icon && Icon(icon, 17), control),
    error && h('small', { id: `${id}-error`, class: 'error-text' }, error));
}

export const SearchInput = options => Input({ ...options, type: 'search', icon: 'search' });

export function Select({ id, label, values, current, icon, onChange, compact, disabled }) {
  const option = ({ id: value, name, disabled: unavailable }) =>
    h('option', { value, selected: value === current, disabled: unavailable }, name);
  const control = h('select', { id, class: 'field-control', disabled, onchange: event => onChange(event.target.value) },
    values.map(item => item.options ? h('optgroup', { label: item.name, disabled: item.disabled }, item.options.map(option)) : option(item)));
  return h('div', { class: `field select${compact ? ' select--compact' : ''}` },
    h('label', { for: id, class: compact ? 'sr-only' : null }, label),
    h('div', { class: 'select-input' }, icon && Icon(icon, 17), control, Icon('chevron', 14)));
}

export function BranchSelector({ branches, current, onChange, compact = true, allowAll = true, id = 'active-branch' }) {
  return Select({ id, label: 'Sucursal activa', icon: 'store', values: allowAll ? [{ id: 'all', name: 'Todas las sucursales' }, ...branches] : branches,
    current, onChange, compact, disabled: !branches.length });
}

export function PageHeader({ title, description, actions = [] }) {
  return h('header', { class: 'page-header' },
    h('div', { class: 'page-heading' }, h('h1', {}, title), description && h('p', {}, description)),
    actions.length > 0 && h('div', { class: 'page-actions' }, actions));
}

export function StatusBadge({ label, tone = 'neutral', dot = true }) {
  return h('span', { class: `badge badge--${tone}` }, dot && h('span', { class: 'badge-dot', 'aria-hidden': 'true' }), label);
}

export function MetricCard({ label, value, detail, icon, primary, busy }) {
  return h('div', { class: `metric${primary ? ' metric--primary' : ''}`, 'aria-busy': busy ? 'true' : null },
    h('div', { class: 'metric-label' }, icon && Icon(icon, 17), label),
    busy ? Skeleton('metric-value') : h('strong', { class: 'metric-value', 'aria-label': value == null ? 'Dato no disponible' : null }, value ?? '—'),
    h('small', {}, detail));
}

export function DataTable({ label, columns, rows, onSelect }) {
  return h('div', { class: 'table-wrap', tabindex: '0', role: 'region', 'aria-label': label },
    h('table', { class: 'data-table' }, h('caption', { class: 'sr-only' }, label),
      h('thead', {}, h('tr', {}, columns.map(column => h('th', { scope: 'col', class: column.numeric ? 'number' : null }, column.label)))),
      h('tbody', {}, rows.map(row => h('tr', {}, columns.map((column, index) => {
        const value = column.format ? column.format(row) : row[column.key];
        return h('td', { class: column.numeric ? 'number' : null, 'data-label': column.dataLabel ?? column.label },
          index === 0 && onSelect ? h('button', { class: 'table-action', type: 'button', onclick: () => onSelect(row) }, value, Icon('right', 15)) : value);
      }))))));
}

export function Tabs({ id, label, values, current, onChange }) {
  const tablist = h('div', { class: 'tabs', role: 'tablist', 'aria-label': label }, values.map(({ id: key, name }) =>
    h('button', { type: 'button', id: `${id}-${key}`, role: 'tab', 'aria-selected': String(key === current),
      'aria-controls': id, tabindex: key === current ? '0' : '-1', onclick: () => onChange(key) }, name)));
  tablist.addEventListener('keydown', event => {
    const active = values.findIndex(item => item.id === current);
    const offset = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    if (!offset && event.key !== 'Home' && event.key !== 'End') return;
    event.preventDefault();
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? values.length - 1 : (active + offset + values.length) % values.length;
    onChange(values[next].id);
    document.getElementById(`${id}-${values[next].id}`)?.focus();
  });
  return tablist;
}

export function EmptyState({ title, description, actions = [], icon = 'box' }) {
  return h('div', { class: 'empty-state' }, h('div', { class: 'empty-icon' }, Icon(icon, 22)),
    h('h2', {}, title), h('p', {}, description), actions.length > 0 && h('div', { class: 'empty-actions' }, actions));
}

export function ErrorState({ title = 'No se pudo consultar el inventario', description, retry }) {
  return h('div', { class: 'error-state', role: 'alert' }, h('strong', {}, title), h('p', {}, description),
    retry && Button({ label: 'Reintentar', onClick: retry }));
}

export function Skeleton(className = '') {
  return h('span', { class: `skeleton ${className}`, 'aria-hidden': 'true' });
}

export function SyncIndicator({ online, pending, busy, demo, compact = false }) {
  const label = demo ? 'Modo demo' : !online ? 'Sin conexión' : busy ? 'Actualizando' : 'En línea';
  const queued = pending > 0 ? (pending === 1 ? '1 captura pendiente de sincronizar' : `${pending} capturas pendientes de sincronizar`) : '';
  return h('div', { class: `sync-indicator${compact ? ' sync-indicator--compact' : ''}`, 'aria-live': 'polite' },
    StatusBadge({ label, tone: demo || busy && online ? 'info' : online ? 'success' : 'warning' }),
    queued && h('small', { class: compact ? 'sr-only' : null }, queued));
}

export function Tooltip({ label, description }) {
  const id = `hint-${++tooltipCount}`;
  const trigger = Button({ label, icon: 'help', iconOnly: true, kind: 'quiet' });
  trigger.setAttribute('aria-describedby', id);
  const tooltip = h('span', { class: 'tooltip-body', role: 'tooltip', id }, description);
  const wrapper = h('span', { class: 'tooltip' }, trigger, tooltip);
  trigger.addEventListener('click', () => wrapper.classList.toggle('tooltip--open'));
  trigger.addEventListener('blur', () => wrapper.classList.remove('tooltip--open'));
  trigger.addEventListener('keydown', event => {
    if (event.key === 'Escape' && wrapper.classList.contains('tooltip--open')) {
      event.stopPropagation();
      wrapper.classList.remove('tooltip--open');
    }
  });
  return wrapper;
}
let tooltipCount = 0;

export function Dialog({ title, content, actions = [], drawer = false }) {
  const focused = document.activeElement;
  const id = `overlay-${++dialogCount}`;
  const dialog = h('dialog', { class: `overlay${drawer ? ' overlay--drawer' : ''}`, 'aria-labelledby': id },
    h('header', { class: 'overlay-heading' }, h('h2', { id }, title),
      Button({ label: 'Cerrar', icon: 'close', kind: 'quiet', iconOnly: true, onClick: () => dialog.close() })),
    h('div', { class: 'overlay-body' }, content),
    actions.length > 0 && h('footer', { class: 'overlay-actions' }, actions));
  dialog.addEventListener('click', event => {
    if (event.target === dialog) {
      const bounds = dialog.getBoundingClientRect();
      if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) dialog.close();
    }
  });
  dialog.addEventListener('close', () => {
    dialog.remove();
    if (focused?.isConnected) focused.focus({ preventScroll: true });
  });
  document.getElementById('overlay-root').append(dialog);
  dialog.showModal();
  return dialog;
}
let dialogCount = 0;
export const Drawer = options => Dialog({ ...options, drawer: true });

export function ConfirmDialog({ title, description, content, confirmLabel, onConfirm, destructive }) {
  const dialog = Dialog({ title, content: [h('p', {}, description), content], actions: [
    Button({ label: 'Cancelar', onClick: () => dialog.close('cancel') }),
    Button({ label: confirmLabel, kind: destructive ? 'danger' : 'primary', onClick: () => {
      dialog.close('confirm');
      onConfirm();
    } }),
  ] });
  dialog.querySelector('.overlay-actions button')?.focus();
  return dialog;
}

export function Toast({ message, tone = 'success' }) {
  const item = h('div', { class: `toast toast--${tone}` }, Icon(tone === 'success' ? 'check' : 'help', 17), h('span', {}, message),
    Button({ label: 'Cerrar aviso', icon: 'close', iconOnly: true, kind: 'quiet', onClick: () => item.remove() }));
  document.getElementById('toast-root').replaceChildren(item);
  setTimeout(() => item.remove(), 5000);
  return item;
}

function navLink(route, current, { mobile = false } = {}) {
  const active = route.key === current;
  return h('a', { href: `#/${route.key}`, class: mobile ? 'mobile-link' : 'nav-link',
    'aria-current': active ? 'page' : null, 'aria-label': route.label, title: route.label }, Icon(route.icon, 20),
    h('span', {}, mobile ? route.mobile || route.label : route.label));
}

export function Sidebar({ routes, current, context, collapsed, onToggle }) {
  const groups = ['Operación', 'Gestión', 'Sistema'];
  return h('aside', { class: 'sidebar', 'aria-label': 'Barra lateral' },
    h('div', { class: 'sidebar-brand' },
      h('a', { href: '#/inicio', class: 'brand' }, h('img', { src: new URL('./icon.svg', import.meta.url).pathname, width: 38, height: 38, alt: '' }), h('span', {}, 'Rastro')),
      Button({ id: 'sidebar-toggle', label: collapsed ? 'Expandir menú' : 'Contraer menú', icon: 'collapse', iconOnly: true,
        kind: 'quiet', pressed: collapsed, onClick: onToggle })),
    h('div', { class: 'workspace' }, h('span', { class: 'workspace-mark' }, Icon('store', 16)),
      h('div', {}, h('strong', {}, context.organization?.name || 'Espacio de trabajo'), h('small', {}, context.demo ? 'Demostración' : 'Inventario'))),
    h('nav', { class: 'sidebar-nav', 'aria-label': 'Navegación principal' },
      groups.filter(group => routes.some(route => route.group === group)).map(group => h('div', { class: 'nav-group' }, h('p', {}, group),
        routes.filter(route => route.group === group).map(route => navLink(route, current))))));
}

export function Topbar({ title, context, state, onBranch, onFilters, onAccount }) {
  return h('header', { class: 'topbar' },
    h('a', { class: 'brand topbar-brand', href: '#/inicio' }, h('img', { src: new URL('./icon.svg', import.meta.url).pathname, width: 34, height: 34, alt: '' }), h('span', {}, 'Rastro')),
    h('p', { class: 'topbar-title' }, title),
    h('div', { class: 'topbar-actions' },
      context.branches.length > 0 && h('div', { class: 'topbar-branch' }, BranchSelector({
        branches: context.branches, current: state.branch, onChange: onBranch, allowAll: !context.scoped })),
      context.branches.length > 0 && Button({ id: 'mobile-filters', label: 'Filtros y sucursal', icon: 'filters', iconOnly: true, onClick: onFilters }),
      SyncIndicator({ online: state.online, pending: state.pending, busy: state.loading, demo: context.demo, compact: true }),
      h('button', { class: 'account', type: 'button', id: 'account-button', onclick: onAccount, 'aria-label': 'Cuenta y estado' },
        (context.user?.email || (context.demo ? 'D' : 'R')).slice(0, 2).toUpperCase())));
}

export function MobileNavigation({ routes, current, onMore }) {
  if (routes.length === 1) return h('nav', { class: 'mobile-navigation mobile-navigation--single', 'aria-label': 'Navegación móvil' },
    navLink(routes[0], current, { mobile: true }));
  return h('nav', { class: 'mobile-navigation', 'aria-label': 'Navegación móvil' },
    ['inicio', 'inventario', 'escaner', 'revision'].map(key => navLink(routes.find(route => route.key === key), current, { mobile: true })),
    h('button', { type: 'button', class: 'mobile-link', id: 'more-menu', onclick: onMore }, Icon('menu', 20), h('span', {}, 'Más')));
}

export function AppShell({ routes, route, context, state, handlers, content }) {
  return h('div', { class: `app-shell${state.collapsed ? ' app-shell--compact' : ''}` },
    Sidebar({ routes, current: route.key, context, collapsed: state.collapsed, onToggle: handlers.toggleSidebar }),
    h('div', { class: 'main-shell' }, Topbar({ title: route.label, context, state,
      onBranch: handlers.branch, onFilters: handlers.filters, onAccount: handlers.account }),
      h('main', { class: 'main-content', id: 'rastro-main', tabindex: '-1' }, content)),
    MobileNavigation({ routes, current: route.key, onMore: handlers.more }));
}

export const MenuLinks = ({ routes, current, onNavigate }) => h('nav', { class: 'drawer-nav', 'aria-label': 'Todos los módulos' },
  routes.map(route => {
    const link = navLink(route, current);
    link.addEventListener('click', onNavigate);
    return link;
  }));

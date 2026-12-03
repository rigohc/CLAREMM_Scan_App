import { loginHref } from './navigation.mjs';
import { h, Icon, Button, PageHeader, MetricCard, Tabs, Tooltip, DataTable, EmptyState,
  ErrorState, Skeleton, SyncIndicator, StatusBadge, Drawer, SearchInput } from './components.mjs';
import { productHref } from './inventory-repository.mjs';

const number = new Intl.NumberFormat('es-MX');
const time = new Intl.DateTimeFormat('es-MX', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Mexico_City' });
const shortDate = new Intl.DateTimeFormat('es-MX', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const cutDate = new Intl.DateTimeFormat('es-MX', { dateStyle: 'medium', timeZone: 'UTC' });
const operationNames = {
  add: 'Entrada', set: 'Conteo', adjustment: 'Ajuste', sale: 'Salida', transfer_in: 'Entrada por traslado',
  transfer_out: 'Salida por traslado', initial_import: 'Carga inicial',
};

export const metrics = [
  { key: 'pairs', label: 'Unidades disponibles', detail: 'Existencia confirmada', icon: 'box', primary: true,
    method: 'Suma de los niveles positivos de variantes activas en las sucursales seleccionadas.' },
  { key: 'styles', label: 'Estilos con stock', detail: 'Identidades de estilo', icon: 'tag',
    method: 'Estilos compactos distintos con al menos un par confirmado.' },
  { key: 'variants', label: 'Variantes con stock', detail: 'Estilo, color y talla', icon: 'layers',
    method: 'Combinaciones únicas de estilo compacto, color y talla normalizada con saldo positivo en la selección.' },
  { key: 'branches', label: 'Sucursales activas', detail: 'En la empresa', icon: 'store',
    method: 'Sucursales activas accesibles para la empresa, independiente del filtro de inventario.' },
  { key: 'reviews', label: 'Fichas por revisar', detail: 'Cola de catálogo', icon: 'review',
    method: 'Fichas activas con revisión registrada como pendiente. Los borradores OCR aún sin confirmar quedan en el Centro de revisión.' },
  { key: 'saz', label: 'Pendientes SAZ', detail: 'Estados del catálogo · Juárez', icon: 'plug',
    method: 'Fichas activas del maestro marcadas Pendiente en SAZ o Precargado sin stock. Disponible para Juárez y Todas las sucursales.' },
];

function dashboardMetrics(demo) {
  if (!demo) return metrics;
  return metrics.map(metric => {
    if (metric.key === 'reviews') return { ...metric, label: 'Lecturas por revisar', detail: 'Centro de revisión',
      method: 'Lecturas de muestra pendientes de revisión o confirmación en las sucursales seleccionadas.' };
    if (metric.key === 'saz') return { ...metric, detail: 'Catálogo de muestra',
      method: 'Fichas sintéticas con saldo positivo en la selección y sin registro SAZ de muestra.' };
    return metric;
  });
}

function sectionTitle(title, subtitle, extra) {
  return h('div', { class: 'panel-heading' }, h('div', {}, h('h2', {}, title), subtitle && h('p', {}, subtitle)), extra);
}

function barChart(activity) {
  const highest = Math.max(0, ...activity.map(item => item.count));
  if (!highest) return EmptyState({ title: 'Sin capturas confirmadas', description: 'El período seleccionado no tiene entradas de escáner confirmadas.', icon: 'scan' });
  const step = Math.ceil(highest / 4 / 5) * 5;
  const maximum = step * 4;
  const total = activity.reduce((sum, item) => sum + item.count, 0);
  const range = `${shortDate.format(new Date(activity[0].key + 'T12:00:00Z'))} – ${shortDate.format(new Date(activity.at(-1).key + 'T12:00:00Z'))}`;
  const plot = h('div', { class: 'chart-plot', role: 'img', 'aria-label': activity.map(item => `${item.key}, ${item.count} capturas`).join('. ') },
    h('div', { class: 'chart-lines', 'aria-hidden': 'true' }, [4, 3, 2, 1, 0].map(n => h('div', {}, h('span', {}, String(n * step))))),
    h('div', { class: `chart-bars${activity.length > 7 ? ' chart-bars--dense' : ''}`, 'aria-hidden': 'true' },
      activity.map((day, index) => h('div', { class: 'chart-column' },
        h('div', { class: 'chart-bar-track' }, h('div', { class: `chart-bar${index === activity.length - 1 ? ' chart-bar--current' : ''}`,
          style: `--bar-size:${day.count / maximum * 100}%`, title: `${day.key} · ${day.count} capturas` })),
        h('span', { class: 'chart-day' }, day.label)))));
  return h('div', { class: 'activity-chart' },
    h('div', { class: 'chart-summary' }, h('strong', {}, number.format(total)), h('span', {}, `capturas · ${range}`)), plot);
}

function distributionList(items, kind) {
  if (!items.length || items.every(item => !item.value)) return EmptyState({
    title: 'Sin existencia para distribuir', description: 'El inventario confirmado en esta selección está vacío.',
  });
  const sum = items.reduce((acc, item) => acc + item.value, 0);
  const max = Math.max(...items.map(item => item.value));
  const bars = kind === 'branches'
    ? h('div', { class: 'segments', 'aria-hidden': 'true' }, items.filter(item => item.value > 0).map((item, i) =>
      h('span', { class: `segment segment--${i % 3}`, style: `--segment-size:${item.value / sum}` })))
    : null;
  return h('div', { class: `distribution-list distribution-list--${kind}` }, bars,
    h('ul', {}, items.map((item, i) => h('li', {},
      h('div', { class: 'distribution-row' },
        h('span', {}, kind === 'branches' && h('i', { class: `distribution-dot segment--${i % 3}`, 'aria-hidden': 'true' }), item.label),
        h('strong', {}, number.format(item.value)),
        kind === 'branches' && h('small', {}, `${Math.round(item.value / sum * 100)} %`)),
      kind === 'brands' && h('div', { class: 'distribution-track', 'aria-hidden': 'true' },
        h('span', { style: `--bar-size:${item.value / max * 100}%` }))))));
}

function quickLink(title, detail, icon, href) {
  return h('a', { class: 'quick-link', href }, h('span', { class: 'quick-icon' }, Icon(icon, 18)),
    h('span', {}, h('strong', {}, title), h('small', {}, detail)), Icon('arrow', 17));
}

const productOf = movement => movement.product_variants?.products;
const delta = movement => {
  if (movement.new_quantity == null || movement.previous_quantity == null) return '—';
  const value = Number(movement.new_quantity) - Number(movement.previous_quantity);
  if (!Number.isFinite(value)) return '—';
  return (value > 0 ? '+' : '') + number.format(value);
};

export function movementDetails(movement, trace = false) {
  const product = productOf(movement);
  const drawer = Drawer({ title: product?.estilo || 'Detalle de movimiento',
    content: h('div', { class: 'movement-detail' },
      StatusBadge({ label: operationNames[movement.operation] || 'Movimiento', tone: 'info' }),
      h('dl', {}, [
        ['Color', product?.color], ['Talla', movement.product_variants?.size], ['Sucursal', movement.branch],
        ['Confirmado', movement.created_at ? time.format(new Date(movement.created_at)) : null],
        ['Cantidad anterior', movement.previous_quantity], ['Cantidad nueva', movement.new_quantity], ['Motivo', movement.reason],
      ].map(([key, value]) => h('div', {}, h('dt', {}, key), h('dd', {}, value ?? '—'))))),
    actions: [
      product?.id && Button({ label: 'Abrir ficha', href: productHref(product.id), trailing: 'arrow' }),
      trace && movement.id && Button({ label: 'Consultar evidencia', href: '#/revision/movimiento/' + encodeURIComponent(movement.id) }),
    ],
  });
  drawer.querySelectorAll('a').forEach(link => link.addEventListener('click', () => drawer.close()));
}

function movementsTable(recent, { search = false, trace = false } = {}) {
  const columns = [
    { label: 'Ficha', format: movement => h('span', { class: 'table-product' },
      h('strong', {}, productOf(movement)?.estilo || 'Ficha restringida'),
      h('small', {}, [productOf(movement)?.color, movement.product_variants?.size].filter(Boolean).join(' · '))) },
    { key: 'branch', label: 'Sucursal' },
    { label: 'Tipo', format: movement => StatusBadge({ label: operationNames[movement.operation] || 'Movimiento',
      tone: movement.operation === 'add' ? 'success' : 'neutral', dot: false }) },
    { label: 'Unidades', numeric: true, format: delta },
  ];
  const results = h('div');
  const show = list => results.replaceChildren(list.length
    ? DataTable({ label: 'Movimientos de inventario', columns, rows: list, onSelect: movement => movementDetails(movement, trace) })
    : EmptyState({ title: 'Sin movimientos que mostrar', description: 'Prueba otro filtro o sucursal.', icon: 'moves' }));
  show(recent);
  if (!search) return results;
  return h('div', { class: 'movement-list' }, SearchInput({
    id: 'movement-filter', label: 'Filtrar movimientos recientes', placeholder: 'Estilo, color o sucursal',
    onInput: value => {
      const normalize = window.ClaremmInventorySearch.normalize;
      const terms = normalize(value).split(' ').filter(Boolean);
      show(recent.filter(item => {
        const haystack = normalize([productOf(item)?.estilo, productOf(item)?.color, item.branch].join(' '));
        return terms.every(term => haystack.includes(term));
      }));
    },
  }), results);
}

function panelContent(value, busy, placeholder, build) {
  if (busy && value == null) {
    return h('div', { class: 'panel-loader', role: 'status' }, h('span', { class: 'sr-only' }, 'Cargando datos'),
      Skeleton(), Skeleton(), Skeleton());
  }
  return value == null ? h('p', { class: 'panel-unavailable' }, placeholder) : build(value);
}

export function Dashboard({ state, context, handlers }) {
  const data = state.dashboard;
  const report = [
    ['pairs', data?.stock?.pairs], ['styles', data?.stock?.styles], ['variants', data?.stock?.variants],
    ['branches', context.branches.length || (context.organization ? 0 : null)], ['reviews', data?.reviews], ['saz', data?.saz],
  ];
  const metricValues = Object.fromEntries(report);
  const cut = data?.sazCut;
  return h('div', { class: 'dashboard' },
    PageHeader({
      title: 'Resumen de inventario', description: 'Existencias, capturas y pendientes por sucursal.',
      actions: context.organization ? [h('span', { class: 'date-context' }, Icon('calendar', 17), `Últimos ${state.days} días`),
        Button({ id: 'dashboard-refresh', label: 'Actualizar', icon: 'refresh', onClick: handlers.refresh, disabled: !state.online && !state.demo, busy: state.loading })] : [],
    }),
    !state.demo && context.organization && !state.online && h('div', { class: 'offline-note' }, Icon('offline', 16),
      data ? 'Sin conexión. Se muestra la última lectura de esta sesión.' : 'Sin conexión. Esta selección aún no tiene una lectura disponible.'),
    context.organization && data?.errors?.length > 0 && ErrorState({
      title: 'Algunas lecturas no se completaron', description: 'Las cifras sin información se muestran con un guion.', retry: state.online ? handlers.refresh : null,
    }),
    state.error && context.organization && ErrorState({ description: state.error, retry: state.online ? handlers.refresh : null }),
    !context.organization && !state.loading ? (state.error
      ? h('section', { class: 'panel connect-panel' },
        EmptyState({ title: 'Conecta tu inventario', description: state.error, icon: 'wifi', actions: [
          Button({ label: 'Abrir sesión', href: loginHref(), kind: 'primary', trailing: 'arrow' }),
          Button({ label: 'Ver demostración', onClick: handlers.enterDemo }),
        ] }))
      : h('section', { class: 'panel connect-panel' },
        EmptyState({ title: 'Inicia sesión para ver tus datos', description: 'Inicia sesión en Rastro para consultar tu empresa y sucursales.',
          icon: 'store', actions: [Button({ label: 'Abrir sesión', href: loginHref(), kind: 'primary', trailing: 'arrow' }),
            Button({ label: 'Ver demostración', onClick: handlers.enterDemo })] })))
      : h('div', { class: 'dashboard-data' },
        h('div', { class: 'metrics-topline' }, h('h2', {}, 'Inventario al corte'),
          h('span', {}, data?.readAt ? `Consulta ${time.format(new Date(data.readAt))}` : state.loading ? 'Consulta en curso' : 'Sin lectura disponible'),
          Tooltip({ label: 'Fuentes de los indicadores', description: 'Las unidades corresponden a niveles confirmados. En Configuración puedes consultar el significado de cada indicador.' })),
        h('div', { class: 'metrics' }, dashboardMetrics(state.demo).map(metric => MetricCard({
          ...metric, detail: metric.key === 'reviews' && data?.reviewsUnavailable ? 'Consulta no disponible' : metric.detail,
          value: metricValues[metric.key] == null ? null : number.format(metricValues[metric.key]),
          busy: state.loading && metricValues[metric.key] == null,
        }))),
        !state.demo && cut && h('section', { class: 'panel dashboard-saz-cut', 'aria-labelledby': 'dashboard-saz-cut-title' },
          h('div', {},
            h('h2', { id: 'dashboard-saz-cut-title' }, 'Último corte SAZ · Juárez'),
            h('p', {}, cut.registered_on && h('time', { datetime: cut.registered_on }, cutDate.format(new Date(cut.registered_on + 'T00:00:00Z'))),
              cut.registered_on && ' · ', cut.source_file)),
          h('div', {},
            h('strong', {}, number.format(cut.pair_count), ' unidades registradas'),
            h('p', {}, number.format(cut.product_count), ' presentaciones · ', number.format(cut.variant_count), ' registros por talla'))),
        h('div', { class: 'dashboard-grid' },
          h('section', { class: 'panel chart-panel' },
            sectionTitle('Actividad de captura', 'Lecturas confirmadas por día',
              Tabs({ id: 'capture-panel', label: 'Período', values: [{ id: '7', name: '7 días' }, { id: '14', name: '14 días' }],
                current: String(state.days), onChange: value => handlers.days(Number(value)) })),
            h('div', { id: 'capture-panel', role: 'tabpanel', 'aria-labelledby': `capture-panel-${state.days}`, tabindex: '0' },
              panelContent(data?.activity, state.loading, 'La actividad de captura no está disponible.', barChart))),
          h('section', { class: 'panel distribution-panel' },
            sectionTitle('Distribución de inventario', 'Unidades confirmadas'),
            Tabs({ id: 'distribution-panel', label: 'Agrupar inventario', values: [{ id: 'brands', name: 'Por marca' }, { id: 'branches', name: 'Por sucursal' }],
              current: state.distribution, onChange: handlers.distribution }),
            h('div', { id: 'distribution-panel', role: 'tabpanel', 'aria-labelledby': `distribution-panel-${state.distribution}`, tabindex: '0' },
              panelContent(data?.stock?.[state.distribution], state.loading, 'La distribución no está disponible.', values => distributionList(values, state.distribution)))),
          h('section', { class: 'panel recent-panel' },
            sectionTitle('Movimientos recientes', 'Cambios confirmados en la selección',
              Button({ label: 'Ver actividad', href: '#/movimientos', kind: 'quiet', trailing: 'arrow' })),
            panelContent(data?.recent?.slice(0, 5), state.loading, 'Los movimientos no están disponibles.', values => movementsTable(values, { trace: state.context.scanCloud }))),
          h('section', { class: 'panel quick-panel' }, sectionTitle('Accesos rápidos'),
            h('div', { class: 'quick-list' },
              quickLink('Escanear etiquetas', state.demo ? 'Foto sintética' : 'Cámara o galería', 'scan', '#/escaner'),
              quickLink('Consultar inventario', 'Fichas y corridas', 'box', '#/inventario'),
              quickLink('Conciliar con SAZ', 'Comparar existencias', 'plug', '#/integraciones')),
            h('div', { class: 'quick-sync' }, SyncIndicator({ online: state.online, busy: state.loading, pending: state.pending, demo: state.demo })) )),
      ),
  );
}

export function Movements({ state, handlers }) {
  return h('section', { class: 'panel bridge-panel' }, sectionTitle('Actividad confirmada', 'Últimos 12 cambios en la sucursal o selección actual',
    Button({ label: 'Actualizar', icon: 'refresh', onClick: handlers.refresh, disabled: !state.online && !state.demo, busy: state.loading })),
    panelContent(state.dashboard?.recent, state.loading, 'Inicia sesión o elige una sucursal con lecturas disponibles.',
      values => movementsTable(values, { search: true, trace: state.context.scanCloud })));
}

export function summaryAbout(demo) {
  const definitions = dashboardMetrics(demo).map(metric => [metric.label, metric.method]);
  definitions.push(
    ['Actividad de captura', 'Movimientos confirmados con motivo Captura scanner, agrupados por fecha de Ciudad de México.'],
    ['Distribución de inventario', 'Unidades de los niveles de existencia confirmados, agrupados por marca del catálogo o sucursal.'],
    ['Movimientos recientes', 'Últimos movimientos confirmados de las sucursales seleccionadas.'],
    ['Sincronización', 'Estado de conexión y número de capturas que esperan envío en la cola local de este dispositivo.'],
  );
  if (!demo) definitions.push(['Último corte SAZ', 'Unidades y tallas verificadas del último archivo registrado para Juárez.']);
  return h('dl', { class: 'definition-list' }, definitions.map(([label, method]) => h('div', {}, h('dt', {}, label), h('dd', {}, method))));
}

export const formatReadAt = date => time.format(new Date(date));

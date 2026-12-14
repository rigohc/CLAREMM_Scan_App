export function errorKind(error) {
  if (error?.name === 'AbortError') return 'cancelled';
  if (error?.name === 'TimeoutError' || ['57014', '55P03', 'timeout'].includes(error?.code) || Number(error?.status) === 504) return 'timeout';
  if (['catalog_pending', 'local_storage', 'demo_session'].includes(error?.code)) return error.code;
  if (['offline', 'network'].includes(error?.code) || (error?.name === 'TypeError' && /fetch|network|load failed/i.test(error.message)) ||
    globalThis.navigator?.onLine === false) return 'offline';
  if (['session', 'PGRST301', 'PGRST303'].includes(error?.code) || Number(error?.status) === 401) return 'session';
  if (['permission', 'branch', '42501'].includes(error?.code) || Number(error?.status) === 403) return 'permission';
  if (['conflict', 'duplicate', '23505', '40001'].includes(error?.code) || Number(error?.status) === 409) return 'conflict';
  if (['not_found', 'PGRST116'].includes(error?.code) || Number(error?.status) === 404) return 'missing';
  if (['validation', 'confirmation', 'scope', 'ambiguous', 'saz_identity', '22023'].includes(error?.code)) return 'validation';
  if (['upload', 'storage'].includes(error?.code)) return 'storage';
  if (Number(error?.status) === 429) return 'limit';
  return 'internal';
}

export function userError(error, context = 'completar la operación') {
  const kind = errorKind(error);
  if (['catalog_pending', 'local_storage', 'demo_session'].includes(kind)) return error.message;
  const messages = {
    cancelled: '', timeout: 'La consulta está tardando. Vuelve a intentarlo en un momento.',
    offline: 'No tienes conexión a internet.', session: 'La sesión venció. Vuelve a iniciar sesión.',
    permission: 'Tu cuenta no tiene permiso para esta acción.', conflict: 'La ficha cambió. Vuelve a abrirla y revisa el cambio.',
    missing: 'La ficha ya no está disponible.', storage: 'No se pudo guardar la fotografía. Revisa tu conexión y vuelve a intentarlo.',
    limit: 'El servicio está ocupado. Vuelve a intentarlo en un momento.',
  };
  if (kind === 'validation' && !error.remote && ['validation', 'confirmation', 'ambiguous', 'saz_identity', 'scope'].includes(error?.code)) return error.message;
  if (kind === 'validation') return 'Revisa los datos antes de guardar.';
  if (kind === 'internal') console.warn('Rastro: ' + context, error);
  return messages[kind] ?? `No se pudo ${context}. Vuelve a intentarlo.`;
}

// Form and workflow validation can provide a field-specific message.
// Infrastructure failures carry status and code from the adapter.
export function workflowError(error, context) {
  return errorKind(error) === 'internal' && !error?.remote && error?.name === 'Error' && !error.code
    ? error.message : userError(error, context);
}

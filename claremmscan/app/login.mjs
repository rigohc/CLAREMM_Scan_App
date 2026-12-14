import { h, Button } from './components.mjs';
import { protectReleaseWork } from './release-work.mjs';

export function Login(view, { client, signOut, destination }) {
  const status = h('p', { id: 'login-status', role: 'status' }, !view.online ? 'Sin conexión. Conéctate para iniciar sesión.'
    : view.loading ? 'Validando sesión…' : view.error || (!client ? 'El acceso a cuentas no está disponible en este momento.' : ''));
  const email = h('input', { id: 'login-email', type: 'email', required: true, autocomplete: 'username', class: 'field-control' });
  const password = h('input', { id: 'login-password', type: 'password', required: true, autocomplete: 'current-password', class: 'field-control' });
  const submit = h('button', { type: 'submit', class: 'button button--primary', disabled: !client || view.loading || !view.online }, 'Iniciar sesión');
  const resend = Button({ label: 'Reenviar confirmación', kind: 'quiet', disabled: !client || view.loading || !view.online,
    onClick: async () => {
      if (!email.reportValidity()) return;
      const address = email.value.trim();
      submit.disabled = resend.disabled = true;
      try {
        const { error } = await protectReleaseWork(() => client.auth.resend({ type: 'signup', email: address,
          options: { emailRedirectTo: new URL('/login', location.origin).href } }));
        status.textContent = error ? 'No se pudo reenviar la confirmación. Intenta más tarde.'
          : 'Si el correo está pendiente de confirmación, recibirás un enlace.';
      } catch {
        status.textContent = 'No se pudo conectar para reenviar la confirmación.';
      } finally { submit.disabled = resend.disabled = false; }
    },
  });
  const form = h('form', { class: 'login-form', 'data-release-form': true, onsubmit: async event => {
    event.preventDefault();
    if (submit.disabled) return;
    const credentials = { email: email.value.trim(), password: password.value };
    password.value = '';
    submit.disabled = resend.disabled = true;
    status.textContent = 'Validando credenciales…';
    try {
      const { data, error } = await protectReleaseWork(() => client.auth.signInWithPassword(credentials));
      if (data?.session && !error) { location.replace(destination); return; }
      status.textContent = 'No se pudo iniciar sesión. Revisa tus credenciales o la confirmación de tu correo.';
    } catch {
      status.textContent = 'No se pudo conectar para iniciar sesión.';
    } finally { submit.disabled = resend.disabled = false; }
  } },
  h('div', { class: 'field' }, h('label', { for: email.id }, 'Correo electrónico'), email),
  h('div', { class: 'field' }, h('label', { for: password.id }, 'Contraseña'), password),
  h('div', { class: 'login-actions' }, submit, resend));

  return h('main', { id: 'rastro-main', tabindex: '-1', class: 'login-main' },
    h('section', { class: 'panel login-panel' },
      h('a', { href: '/', class: 'brand' }, h('img', { src: new URL('./icon.svg', import.meta.url).pathname, width: 40, height: 40, alt: '' }), 'Rastro'),
      h('h1', {}, 'Iniciar sesión'),
      h('p', {}, 'Usa la cuenta autorizada de tu empresa.'),
      view.context.user ? h('div', { class: 'login-actions' },
        Button({ label: 'Abrir mi cuenta', kind: 'primary', href: destination }),
        Button({ label: 'Cerrar sesión', onClick: signOut })) : form,
      status, Button({ label: 'Explorar demostración', href: '/demo', kind: 'quiet' })));
}

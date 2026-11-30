import { routeFragment, routeHref } from './navigation.mjs';

const current = new URL(location.href);
if (current.pathname === '/' || current.pathname === '/index.html') {
  const callback = current.hash === '#cloudCard' || /^#(?:access_token|error|error_code|error_description)=/.test(current.hash);
  if (callback || current.searchParams.has('code')) location.replace('/login' + current.search + (callback && current.hash !== '#cloudCard' ? current.hash : ''));
} else {
  location.replace(routeHref(routeFragment(current), current));
}

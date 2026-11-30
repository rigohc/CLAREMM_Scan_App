import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { routeFragment, routeHref, loginHref, loginReturn } from '../app/navigation.mjs';
import { legacyRecovery } from '../app/legacy-recovery.mjs';

const url = path => new URL(path, 'https://example.test');
const conversions = [
  ['/v2/?demo=1&rol=operator#/escaner', '/demo/escaner?rol=operator'],
  ['/v2/?from=operator#/inventario/COS901-negro', '/app/inventario/COS901-negro?from=operator'],
  ['/v2/#/plataforma', '/platform'],
  ['/demo/revision', '/demo/revision'],
  ['/app/integraciones/corte/53cb9332-a4aa-4a10-ebfd-207ae8c46365', '/app/integraciones/corte/53cb9332-a4aa-4a10-ebfd-207ae8c46365'],
];
for (const [before, after] of conversions) assert.equal(routeHref(routeFragment(url(before)), url(before)), after);
assert.equal(loginHref(url('/app/inventario/fixture')), '/login?next=%2Fapp%2Finventario%2Ffixture');
assert.equal(loginReturn(url('/login?next=%2Fapp%2Finventario%2Ffixture')), '/app/inventario/fixture');
for (const untrusted of ['//example.com/app','/app/../../','/app/../login','/demo','/app\\test','https://example.com/app']) {
  assert.equal(loginReturn(url('/login?next=' + encodeURIComponent(untrusted))), '/app');
}
const previousKey = 'claremmscan-relational-captures-v1:operator:a';
const other = 'claremmscan-relational-captures-v1:another:b';
const row = [{ id:'local-original-id', row:{estilo:'000034',color:'NEGRO',talla:'21.5',cantidad:2,sucursal:'JUAREZ'} }];
const history = Object.assign(Object.create({ getItem: key => history[key] }), {
  [previousKey]: JSON.stringify(row),
  [other]: '[]',
  'claremmscan-relational-captures-v1:operator:corrupt': 'dato incompleto',
});
const original = { ...history };
assert.deepEqual(legacyRecovery('operator',history),[
  { key:previousKey, rows:row },
  { key:'claremmscan-relational-captures-v1:operator:corrupt',unparsed:'dato incompleto' },
]);
assert.deepEqual(legacyRecovery('denied',history),[]);
assert.deepEqual({ ...history },original);
const manifest = JSON.parse(await readFile(new URL('../manifest.webmanifest',import.meta.url),'utf8'));
assert.equal(manifest.id,'/');
assert.equal(manifest.start_url,'/app');
assert.equal(manifest.scope,'/');
console.log('Rutas, destino de sesión, respaldo local sin reenvío y manifest único verificados.');

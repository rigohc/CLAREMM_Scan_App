import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { colorKey, fieldsForQuery, identitySpellings, matchKey, runKey, runStyleKey, sazRegistryKey, sizeKey, styleKey } from '../app/inventory-domain.mjs';

const require = createRequire(import.meta.url);
globalThis.ClaremmInventorySearch = require('../inventory-search.js');
globalThis.ClaremmCorridas = require('../lib/corridas-core.js');
globalThis.ClaremmSazPrepExcel = require('../saz-prep-excel.js');

const values = [
  ['style', styleKey, [['Cos901', 'COS901'], [' RI380 ', 'RI380'], ['RIK478', 'RIK478'], ['ri7060', 'RI7060'], ['RI7230', 'RI7230'],
    ['000034', '34'], ['034', '34'], ['00', '0'], ['00A', '0A'], [' RI - 380 ', 'RI-380'], ['RI–380', 'RI–380'],
    ['CAFE\u0301_34', 'CAFE_34'], ['\u00a0ø-ä\t34\uFEFF', 'Ø-A34'], ['Straße#7', 'STRASSE#7'], [null, '']]],
  ['color', colorKey, [['NB', 'NEGRO BLANCO'], [' N/B ', 'NEGRO BLANCO'], ['B/N', 'BLANCO NEGRO'], ['BN', 'BLANCO NEGRO'],
    ['Negro\u00a0\t Blanco', 'NEGRO BLANCO'], ['BLANCO NEGRO', 'BLANCO NEGRO'], ['FUCSIA', 'FIUSHA'],
    ['fuchSia', 'FIUSHA'], ['cafe\u0301', 'CAFE'], ['N-B', 'N-B'], ['NEGRO/BLANCO', 'NEGRO/BLANCO'], [null, '']]],
  ['size', sizeKey, [['21', '21.0'], ['21.00', '21.0'], ['২১', ''], ['021,50', '21.5'], [' 27.5 ', '27.5'], ['0.5', '0.5'],
    ['21.500000', '21.5'], ['21.500001', ''], ['0', ''], ['17.7', ''], ['21e0', ''], ['0x15', ''], ['+21', ''], [null, '']]],
  ['run', runKey, [['21.50 — 27.00', '21.5-27'], ['021,50–27,0', '21.5-27'], ['12-17.5', '12-17.5'],
    ['21.5–27.0 INC 1', '21.5-27INC1'], ['21.5–27.0 INC 0.5', '21.5-27INC0.5'], ['17.7 - 21.0', '17.7-21'], [null, '']]],
];

export async function verifyIdentities(db) {
  for (const [name, js, cases] of values) {
    const { rows } = await db.query(`select input, wanted, public.rastro_${name}_key(input) as normalized
      from jsonb_to_recordset($1::jsonb) as cases(input text, wanted text)`, [
      JSON.stringify(cases.map(([input, wanted]) => ({ input, wanted }))),
    ]);
    for (const { input, wanted, normalized } of rows) {
      assert.equal(js(input), wanted, name + ' JS: ' + input);
      assert.equal(normalized, wanted, name + ' SQL: ' + input);
    }
  }
  const samples = [[' 000034 ', 'NB', ' MIRLÓ ', '000034|NB|MIRLO', '000034|NB'],
    ['RI-380', 'blanco negro', 'Marca|X', 'RI-380|BLANCO NEGRO|MARCA|X', 'RI-380|BLANCO NEGRO']];
  for (const [estilo, color, marca, match, saz] of samples) {
    const [keys] = (await db.query('select public.rastro_match_key($1,$2,$3) match, public.rastro_saz_registry_key($1,$2) saz',
      [estilo, color, marca])).rows;
    assert.equal(keys.match, match);
    assert.equal(matchKey(estilo, color, marca), match);
    assert.equal(keys.saz, saz);
    assert.equal(sazRegistryKey(estilo, color), saz);
  }
  assert.deepEqual(fieldsForQuery('00').keys, []);
  assert.ok(fieldsForQuery('000034').keys.includes('034'));
  assert.ok(!fieldsForQuery('000034').keys.includes('PI34'));
  assert.equal(fieldsForQuery('021,50').globalSize, '21.5');
  assert.deepEqual(identitySpellings('RI-380'), ['RI-380']);
  assert.equal(runStyleKey('RI-380'), runStyleKey('RI380'));
  assert.notEqual(styleKey('RI-380'), styleKey('RI380'));
  assert.notEqual(styleKey('RI7060'), styleKey('RI7230'));
}

import assert from 'node:assert/strict';
import { scoreRecognition } from '../scripts/rastro-recognition-quality.mjs';

const first = { id: 'a', style: '000034', color: 'CAFÉ', size: '021.500' };
const second = { id: 'b', style: 'RI-380', color: 'NEGRO BLANCO', size: '18' };
const sample = { photoId: 'f1', provider: 'proveedor-sintetico', expected: [first, second], observed: [
  { ...first, boxId: 'a', style: '34', size: '21,5' }, { boxId: 'extra', style: 'RI380', color: 'BLANCO NEGRO', size: '18' },
], latencyMs: 50, costUsd: 0.02 };
const result = scoreRecognition({ dataset: 'sintetico', samples: [sample] }).providers[sample.provider];
assert.equal(result.expectedBoxes, 2);
assert.equal(result.omissions, 1);
assert.equal(result.extras, 1);
assert.equal(result.exactBoxCountRate, 1);
assert.deepEqual(result.exactness, { style: 0.5, color: 0.5, size: 0.5 });
assert.equal(result.costUsd.perCorrectBox, 0.02);
assert.equal(result.latency.p95Ms, 50);
const literal = { ...sample, expected: [second], observed: [{ boxId: 'b', style: 'RI380', color: 'NEGRO BLANCO', size: '18', ambiguous: true }], costUsd: null };
const separate = scoreRecognition({ dataset: 'sintetico', samples: [literal] }).providers[sample.provider];
assert.equal(separate.exactness.style, 0);
assert.equal(separate.correctlyRecognizedBoxes, 0);
assert.equal(separate.ambiguousRate, 1);
assert.equal(separate.costUsd.perPhoto, null);
assert.throws(() => scoreRecognition({ dataset: 'sintetico', samples: [{ ...sample, expected: [first, first] }] }), /identidad única/);
console.log('Reconocimiento · exactitud por campo, omisiones, sobrantes, ambigüedad, latencia y costo verificados con datos sintéticos.');

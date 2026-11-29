import { labelsPdf } from './labels-render.mjs';
import { labelsCsv, labelsXlsx } from './labels-export.mjs';

self.addEventListener('message', ({ data }) => {
  try {
    const { kind, items, template } = data;
    const blob = kind === 'pdf' ? labelsPdf(template, items) : kind === 'xlsx' ? labelsXlsx(items) : labelsCsv(items);
    self.postMessage({ blob });
  } catch (error) { self.postMessage({ error: error.message }); }
});

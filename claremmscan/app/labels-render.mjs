import { LABEL_FIELDS, displayPrice, internalCode, validateTemplate } from './labels-domain.mjs';
import { code128, qrCode } from './labels-symbols.mjs';

const points = 72 / 25.4;
const mm = points => points / (72 / 25.4);
const number = value => Number(value.toFixed(4));
const fonts = { Helvetica: 'Helvetica', Courier: 'Courier', Times: 'Times-Roman' };
const svgNS = 'http://www.w3.org/2000/svg';

const win1252 = { '€': 128, '…': 133, '‘': 145, '’': 146, '“': 147, '”': 148, '–': 150, '—': 151, '™': 153 };
// eslint-disable-next-line no-control-regex -- PDF text cannot contain literal control bytes.
const clean = value => String(value ?? '').replace(/[\x00-\x1f\x7f]/g, ' ').trim();
const escapePdf = value => Array.from(value, char => {
  const code = char.codePointAt(0);
  const byte = win1252[char] ?? (code < 256 ? code : 63);
  return byte >= 32 && byte < 127 && !'\\()'.includes(char) ? char : '\\' + byte.toString(8).padStart(3, '0');
}).join('');

function widthFactor(character, font) {
  if (font === 'Courier') return .6;
  const base = character.normalize('NFD')[0];
  if (/[ilI1|'.:, ]/.test(base)) return .38;
  if (/[MW@%]/.test(base)) return 1.02;
  if (/[A-Z0-9]/.test(base)) return .76;
  return .68;
}
function fit(text, max, font, size) {
  const chars = Array.from(text);
  const width = content => content.reduce((total, char) => total + widthFactor(char, font) * mm(size), 0);
  if (width(chars) <= max) return text;
  while (chars.length && width([...chars, '…']) > max) chars.pop();
  return chars.join('').trimEnd() + '…';
}

export function labelScene(templateDraft, item) {
  return layoutLabel(validateTemplate(templateDraft), item);
}

function layoutLabel(template, item) {
  const { width, height, margin, font, fontSize, fields, barcode, qr, logo } = template;
  const usable = width - 2 * margin;
  const data = item.snapshot;
  const code = internalCode(item.code);
  if ((qr || barcode === 'internal') && !code) throw Error('Genera un lote para asignar la referencia interna de cada unidad.');
  const value = barcode === 'internal' ? code : barcode === 'commercial' ? clean(data.barcode) : '';
  if (barcode === 'commercial' && !value) throw Error('Falta el código comercial de una etiqueta. Selecciona el código interno.');
  const bars = value ? code128(value) : null;
  const qrWidth = qr ? 11.6 : 0; // 21 data modules plus 4 quiet modules on each side, at 0.4 mm.
  const barArea = usable - (qr ? qrWidth + 1.2 : 0);
  const symbolHeight = (qr || bars) ? Math.max(qrWidth, bars ? 10 : 0) : 0;
  const lineHeight = mm(fontSize) * 1.12;
  const canvas = { width, height, font, texts: [], rects: [], image: null, truncated: [] };
  let top = margin;
  if (logo) {
    const logoHeight = 4.5;
    const logoWidth = Math.min(usable, logoHeight * logo.width / logo.height);
    const logoFitHeight = Math.min(logoHeight, logoWidth * logo.height / logo.width);
    canvas.image = { data: logo.data, sourceWidth: logo.width, sourceHeight: logo.height, x: margin, y: top,
      width: logoWidth, height: logoFitHeight };
    top += logoFitHeight + 1;
  }
  for (const field of fields) {
    const text = clean(field === 'price' ? displayPrice(data.price,data.currency) || 'Sin precio'
      : field === 'branch' ? data.branchName
        : data[field]);
    const line = field === 'style' ? text : LABEL_FIELDS[field] + ' ' + (text || '—');
    const fitted = fit(line, usable, font, fontSize);
    if (fitted !== line) {
      if (['style', 'color', 'size'].includes(field)) throw Error('La etiqueta requiere más ancho para mostrar ' + LABEL_FIELDS[field].toLowerCase() + '.');
      canvas.truncated.push(field);
    }
    canvas.texts.push({ value: fitted, x: margin, y: top + mm(fontSize) * .82, size: fontSize });
    top += lineHeight;
  }
  if (top + symbolHeight + (symbolHeight ? .7 : 0) > height - margin + .001) {
    throw Error('La plantilla no tiene altura suficiente para el texto y los códigos seleccionados.');
  }
  if (bars) {
    const module = Math.min(.38, barArea / bars.modules);
    if (module < .249999) throw Error('El código requiere más ancho para conservar un módulo de 0.25 mm y sus zonas libres.');
    const begin = margin + (barArea - bars.modules * module) / 2;
    const y = height - margin - 10;
    for (const [x, w] of bars.bars) canvas.rects.push({ x: begin + x * module, y, width: w * module, height: 7 });
    const codeSize = 7;
    canvas.texts.push({ value, x: begin + bars.modules * module / 2, y: height - margin - .35, size: codeSize, centered: true });
  }
  if (qr) {
    const grid = qrCode(code);
    const left = width - margin - qrWidth + 1.6;
    const y = height - margin - qrWidth + 1.6;
    grid.forEach((row, rowIndex) => {
      for (let column = 0; column < row.length;) {
        if (!row[column]) { column++; continue; }
        const start = column;
        while (row[column]) column++;
        canvas.rects.push({ x: left + start * .4, y: y + rowIndex * .4, width: (column - start) * .4, height: .4 });
      }
    });
  }
  return canvas;
}

export function validateLabelBatch(templateDraft, items) {
  const template = validateTemplate(templateDraft);
  if (!items.length) throw Error('Elige al menos una etiqueta.');
  for (const item of items) layoutLabel(template, item);
  return template;
}

export function labelSvg(scene, doc = document) {
  const svg = doc.createElementNS(svgNS, 'svg');
  svg.setAttribute('viewBox', '0 0 ' + scene.width + ' ' + scene.height);
  svg.setAttribute('width', scene.width + 'mm');
  svg.setAttribute('height', scene.height + 'mm');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', 'Vista previa de la etiqueta');
  const append = (tag, attributes, text) => {
    const node = doc.createElementNS(svgNS, tag);
    for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
    if (text) node.textContent = text;
    svg.append(node);
  };
  append('rect', { x: 0, y: 0, width: scene.width, height: scene.height, fill: 'white' });
  if (scene.image) {
    const { x, y, width, height, data } = scene.image;
    append('image', { x, y, width, height, href: 'data:image/jpeg;base64,' + data });
  }
  for (const { x, y, width, height } of scene.rects) append('rect', { x, y, width, height, fill: 'black' });
  for (const text of scene.texts) append('text', { x: text.x, y: text.y, fill: 'black',
    'font-family': fonts[scene.font], 'font-size': mm(text.size), 'text-anchor': text.centered ? 'middle' : 'start' }, text.value);
  return svg;
}

const pt = value => number(value * points);
export function labelsPdf(templateDraft, items) {
  const template = validateTemplate(templateDraft);
  if (!items.length) throw Error('El lote no contiene etiquetas.');
  const objects = ['', '', '<< /Type /Font /Subtype /Type1 /BaseFont /' + fonts[template.font] + ' /Encoding /WinAnsiEncoding >>'];
  let imageId;
  if (template.logo) {
    const hex = Array.from(atob(template.logo.data), byte => byte.charCodeAt(0).toString(16).padStart(2, '0')).join('') + '>';
    imageId = objects.push('<< /Type /XObject /Subtype /Image /Width ' + template.logo.width + ' /Height ' + template.logo.height +
      ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter [/ASCIIHexDecode /DCTDecode] /Length ' + hex.length +
      ' >>\nstream\n' + hex + '\nendstream');
  }
  const pages = [];
  const dims = '[0 0 ' + pt(template.width) + ' ' + pt(template.height) + ']';
  for (const item of items) {
    const scene = layoutLabel(template, item);
    const commands = ['0 g'];
    for (const { x, y, width, height } of scene.rects) {
      commands.push(pt(x) + ' ' + pt(scene.height - y - height) + ' ' + pt(width) + ' ' + pt(height) + ' re f');
    }
    if (scene.image) {
      const { x, y, width, height } = scene.image;
      commands.push('q ' + pt(width) + ' 0 0 ' + pt(height) + ' ' + pt(x) + ' ' + pt(scene.height - y - height) + ' cm /Im0 Do Q');
    }
    for (const text of scene.texts) {
      const estimate = [...text.value].reduce((total, c) => total + widthFactor(c, scene.font) * mm(text.size), 0);
      const left = text.centered ? text.x - estimate / 2 : text.x;
      commands.push('BT /F1 ' + text.size + ' Tf 1 0 0 1 ' + pt(left) + ' ' + pt(scene.height - text.y) + ' Tm (' +
        escapePdf(text.value) + ') Tj ET');
    }
    const stream = commands.join('\n');
    const content = objects.push('<< /Length ' + stream.length + ' >>\nstream\n' + stream + '\nendstream');
    pages.push(objects.push('<< /Type /Page /Parent 2 0 R /MediaBox ' + dims + ' /Resources << /Font << /F1 3 0 R >>' +
      (imageId ? ' /XObject << /Im0 ' + imageId + ' 0 R >>' : '') + ' >> /Contents ' + content + ' 0 R >>'));
  }
  objects[0] = '<< /Type /Catalog /Pages 2 0 R >>';
  objects[1] = '<< /Type /Pages /Count ' + pages.length + ' /Kids [' + pages.map(id => id + ' 0 R').join(' ') + '] >>';
  let length = 0;
  const chunks = [];
  const push = value => { chunks.push(value); length += value.length; };
  const offsets = ['0000000000 65535 f \n'];
  push('%PDF-1.4\n');
  objects.forEach((value, index) => {
    offsets.push(String(length).padStart(10, '0') + ' 00000 n \n');
    push((index + 1) + ' 0 obj\n' + value + '\nendobj\n');
  });
  const xref = length;
  push('xref\n0 ' + offsets.length + '\n' + offsets.join('') +
    'trailer\n<< /Size ' + offsets.length + ' /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n');
  return new Blob(chunks, { type: 'application/pdf' });
}

export function downloadLabelFile(blob, filename) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export async function openLabelPrint(template, items, target, buildPdf = labelsPdf) {
  if (!target || target.closed) throw Error('El navegador bloqueó la ventana de impresión.');
  if (items.length > 200) {
    const url = URL.createObjectURL(await buildPdf(template, items));
    target.location.replace(url);
    setTimeout(() => URL.revokeObjectURL(url), 10 * 60_000);
    return;
  }
  const normalized = validateTemplate(template);
  if (normalized.logo) {
    const logo = new target.Image();
    logo.src = 'data:image/jpeg;base64,' + normalized.logo.data;
    await logo.decode();
  }
  const scenes = items.map(item => layoutLabel(normalized, item));
  const doc = target.document;
  doc.title = 'Imprimir etiquetas de Rastro';
  const style = doc.createElement('style');
  style.textContent = '@page{size:' + template.width + 'mm ' + template.height + 'mm;margin:0}' +
    'html,body{margin:0;padding:0;background:white}section{width:' + template.width + 'mm;height:' + template.height +
    'mm;break-after:page;overflow:hidden}section:last-child{break-after:auto}svg{display:block}';
  doc.head.append(style);
  for (const scene of scenes) {
    const page = doc.createElement('section');
    page.append(labelSvg(scene, doc));
    doc.body.append(page);
  }
  await new Promise(resolve => target.requestAnimationFrame(() => target.requestAnimationFrame(resolve)));
  if (target.closed) throw Error('La ventana de impresión se cerró.');
  target.focus();
  target.print();
}

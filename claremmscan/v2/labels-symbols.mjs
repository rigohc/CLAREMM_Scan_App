// Widths of bars and spaces for the Code 128 symbol values 0–106.
const widths = (
  '212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 ' +
  '112232 122132 122231 113222 123122 123221 223211 221132 221231 213212 223112 312131 ' +
  '311222 321122 321221 312212 322112 322211 212123 212321 232121 111323 131123 131321 ' +
  '112313 132113 132311 211313 231113 231311 112133 112331 132131 113123 113321 133121 ' +
  '313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 ' +
  '314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 112412 122114 ' +
  '122411 142112 142211 241211 221114 413111 241112 134111 111242 121142 121241 114212 ' +
  '124112 124211 411212 421112 421211 212141 214121 412121 111143 111341 131141 114113 ' +
  '114311 411113 411311 113141 114131 311141 411131 211412 211214 211232 2331112'
).split(' ');

export function code128(value) {
  if (!/^[\x20-\x7e]{1,40}$/.test(value)) throw Error('El código de barras debe contener de 1 a 40 caracteres ASCII.');
  const values = [];
  let offset = 0;
  let numeric = /^\d{4}/.test(value) && value.match(/^\d+/)[0].length % 2 === 0;
  values.push(numeric ? 105 : 104);
  while (offset < value.length) {
    const count = value.slice(offset).match(/^\d+/)?.[0].length || 0;
    if (numeric && count < 2) { values.push(100); numeric = false; continue; }
    if (!numeric && count >= 4 && count % 2 === 0) { values.push(99); numeric = true; continue; }
    values.push(numeric ? Number(value.slice(offset, offset + 2)) : value.charCodeAt(offset) - 32);
    offset += numeric ? 2 : 1;
  }
  const checksum = values.reduce((sum, code, index) => sum + code * Math.max(index, 1), 0) % 103;
  values.push(checksum, 106);
  const bars = [];
  let modules = 10;
  for (const code of values) {
    [...widths[code]].forEach((width, index) => {
      if (index % 2 === 0) bars.push([modules, Number(width)]);
      modules += Number(width);
    });
  }
  return { bars, modules: modules + 10 };
}

// QR Version 1-L in byte mode. The fixed mask is valid and keeps short internal references deterministic.
const qrSize = 21;
const qrFormat = 0x77c4;

function multiplyGF(a, b) {
  let product = 0;
  for (let i = 0; i < 8; i++) {
    if (b & 1) product ^= a;
    b >>>= 1;
    a = (a << 1) ^ (a & 0x80 ? 0x11d : 0);
  }
  return product;
}

function qrWords(value) {
  if (!/^[\x20-\x7e]{1,17}$/.test(value)) throw Error('El QR admite hasta 17 caracteres internos.');
  const bits = [];
  const put = (n, size) => { for (let i = size - 1; i >= 0; i--) bits.push((n >>> i) & 1); };
  put(4, 4); put(value.length, 8);
  for (const char of value) put(char.charCodeAt(0), 8);
  put(0, Math.min(4, 152 - bits.length));
  while (bits.length % 8) bits.push(0);
  const bytes = [];
  for (let i = 0; i < bits.length; i += 8) bytes.push(bits.slice(i, i + 8).reduce((n, bit) => (n << 1) | bit, 0));
  for (let i = 0; bytes.length < 19; i++) bytes.push(i % 2 ? 0x11 : 0xec);
  let polynomial = [1];
  for (let term = 0, root = 1; term < 7; term++, root = multiplyGF(root, 2)) {
    const next = Array(polynomial.length + 1).fill(0);
    polynomial.forEach((coefficient, index) => {
      next[index] ^= coefficient;
      next[index + 1] ^= multiplyGF(coefficient, root);
    });
    polynomial = next;
  }
  polynomial.shift();
  const check = Array(7).fill(0);
  for (const byte of bytes) {
    const factor = byte ^ check.shift();
    check.push(0);
    for (let i = 0; i < check.length; i++) check[i] ^= multiplyGF(polynomial[i], factor);
  }
  return [...bytes, ...check];
}

export function qrCode(value) {
  const words = qrWords(value);
  const grid = Array.from({ length: qrSize }, () => Array(qrSize).fill(null));
  const set = (x, y, dark) => { if (x >= 0 && x < qrSize && y >= 0 && y < qrSize) grid[y][x] = Number(dark); };
  for (const [cx, cy] of [[3, 3], [17, 3], [3, 17]]) {
    for (let dx = -4; dx <= 4; dx++) for (let dy = -4; dy <= 4; dy++) {
      const distance = Math.max(Math.abs(dx), Math.abs(dy));
      set(cx + dx, cy + dy, distance !== 2 && distance !== 4);
    }
  }
  for (let i = 8; i <= 12; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
  const format = bit => (qrFormat >>> bit) & 1;
  for (let i = 0; i <= 5; i++) set(8, i, format(i));
  set(8, 7, format(6)); set(8, 8, format(7)); set(7, 8, format(8));
  for (let i = 9; i < 15; i++) set(14 - i, 8, format(i));
  for (let i = 0; i < 8; i++) set(20 - i, 8, format(i));
  for (let i = 8; i < 15; i++) set(8, 6 + i, format(i));
  set(8, 13, true);
  let index = 0;
  for (let right = 20; right > 0; right -= 2) {
    if (right === 6) right--;
    for (let offset = 0; offset < qrSize; offset++) {
      const y = ((right + 1) & 2) === 0 ? 20 - offset : offset;
      for (let column = 0; column < 2; column++) {
        const x = right - column;
        if (grid[y][x] !== null) continue;
        const bit = (words[index >>> 3] >>> (7 - (index & 7))) & 1;
        set(x, y, (bit ^ Number((x + y) % 2 === 0)) !== 0);
        index++;
      }
    }
  }
  return grid;
}

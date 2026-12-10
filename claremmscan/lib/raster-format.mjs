// El MIME del selector de archivos es orientativo. Solo aceptamos contenedores de imágenes raster.
export function rasterMime(bytes) {
  const starts = (...signature) => signature.every((byte, index) => bytes[index] === byte);
  const ascii = (start, end) => String.fromCharCode(...bytes.slice(start, end));
  if (starts(255, 216, 255)) return 'image/jpeg';
  if (starts(137, 80, 78, 71, 13, 10, 26, 10)) return 'image/png';
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'image/webp';
  if (['GIF87a', 'GIF89a'].includes(ascii(0, 6))) return 'image/gif';
  if (ascii(0, 2) === 'BM') return 'image/bmp';
  if (starts(73, 73, 42, 0) || starts(77, 77, 0, 42)) return 'image/tiff';
  if (starts(0, 0, 1, 0)) return 'image/x-icon';
  if (ascii(4, 8) === 'ftyp') {
    const brands = ascii(8, 12) + ascii(16, 64);
    if (/avif|avis/.test(brands)) return 'image/avif';
    if (/heic|heix|hevc|hevx/.test(brands)) return 'image/heic';
    if (/mif1|msf1/.test(brands)) return 'image/heif';
  }
  return '';
}



// Para los derivados comprueba el tamaño directamente en el contenedor codificado.
export function rasterSize(bytes, mime) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const ascii = (offset, length) => String.fromCharCode(...bytes.slice(offset, offset + length));
  const pair = (width, height) => width && height ? { width, height } : null;
  if (mime === 'image/png' && bytes.length >= 45 && ascii(12, 4) === 'IHDR' && ascii(bytes.length - 8, 4) === 'IEND') {
    return pair(view.getUint32(16), view.getUint32(20));
  }
  if (mime === 'image/webp' && bytes.length >= 30 && view.getUint32(4, true) === bytes.length - 8) {
    if (ascii(12, 4) === 'VP8X') return pair(1 + (view.getUint32(24, true) & 0xffffff), 1 + (view.getUint16(27, true) | bytes[29] << 16));
    if (ascii(12, 4) === 'VP8L' && bytes[20] === 47) {
      const size = view.getUint32(21, true);
      return pair(1 + (size & 0x3fff), 1 + (size >>> 14 & 0x3fff));
    }
    if (ascii(12, 4) === 'VP8 ' && bytes[23] === 157 && bytes[24] === 1 && bytes[25] === 42) {
      return pair(view.getUint16(26, true) & 0x3fff, view.getUint16(28, true) & 0x3fff);
    }
  }
  if (mime === 'image/jpeg' && bytes.at(-2) === 255 && bytes.at(-1) === 217) {
    let offset = 2;
    while (offset + 8 < bytes.length && bytes[offset++] === 255) {
      const marker = bytes[offset++];
      if (marker === 255) { offset--; continue; }
      if (marker === 218) break;
      const length = view.getUint16(offset);
      if (length < 2 || offset + length > bytes.length) break;
      if ([192, 193, 194, 195, 197, 198, 199, 201, 202, 203, 205, 206, 207].includes(marker) && length >= 8) {
        return pair(view.getUint16(offset + 5), view.getUint16(offset + 3));
      }
      offset += length;
    }
  }
  return null;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function adler32(bytes: Uint8Array): number {
  let a = 1;
  let b = 0;
  const MOD = 65521;
  for (let i = 0; i < bytes.length; i++) {
    a = (a + bytes[i]) % MOD;
    b = (b + a) % MOD;
  }
  return ((b << 16) | a) >>> 0;
}

function uint32BE(value: number): Uint8Array {
  const buf = new Uint8Array(4);
  buf[0] = (value >>> 24) & 0xff;
  buf[1] = (value >>> 16) & 0xff;
  buf[2] = (value >>> 8) & 0xff;
  buf[3] = value & 0xff;
  return buf;
}

function makeChunk(type: string, data: Uint8Array): Uint8Array {
  const typeBytes = new Uint8Array(4);
  for (let i = 0; i < 4; i++) {
    typeBytes[i] = type.charCodeAt(i);
  }
  const chunk = new Uint8Array(12 + data.length);
  chunk.set(uint32BE(data.length), 0);
  chunk.set(typeBytes, 4);
  chunk.set(data, 8);
  const crcInput = new Uint8Array(4 + data.length);
  crcInput.set(typeBytes, 0);
  crcInput.set(data, 4);
  chunk.set(uint32BE(crc32(crcInput)), 8 + data.length);
  return chunk;
}

function deflateStored(raw: Uint8Array): Uint8Array {
  const maxBlock = 65535;
  const numBlocks = Math.max(1, Math.ceil(raw.length / maxBlock));
  const out = new Uint8Array(2 + raw.length + numBlocks * 5 + 4);
  let pos = 0;
  // Zlib header: CMF=0x78, FLG=0x01
  out[pos++] = 0x78;
  out[pos++] = 0x01;

  for (let i = 0; i < numBlocks; i++) {
    const start = i * maxBlock;
    const end = Math.min(raw.length, start + maxBlock);
    const len = end - start;
    const isFinal = i === numBlocks - 1 ? 1 : 0;
    out[pos++] = isFinal;
    out[pos++] = len & 0xff;
    out[pos++] = (len >>> 8) & 0xff;
    const nlen = ~len & 0xffff;
    out[pos++] = nlen & 0xff;
    out[pos++] = (nlen >>> 8) & 0xff;
    out.set(raw.subarray(start, end), pos);
    pos += len;
  }

  const adler = adler32(raw);
  out.set(uint32BE(adler), pos);
  return out;
}

export function encodeRgbaToPngBytes(width: number, height: number, rgba: Uint8Array): Uint8Array {
  if (width <= 0 || height <= 0) {
    throw new Error('Dimensões PNG inválidas.');
  }
  if (rgba.length !== width * height * 4) {
    throw new Error('Buffer RGBA incompatível com largura e altura informadas.');
  }

  const stride = width * 4 + 1;
  const scanlines = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * stride;
    scanlines[rowStart] = 0; // Filter type 0 (None)
    const srcStart = y * width * 4;
    scanlines.set(rgba.subarray(srcStart, srcStart + width * 4), rowStart + 1);
  }

  const ihdr = new Uint8Array(13);
  ihdr.set(uint32BE(width), 0);
  ihdr.set(uint32BE(height), 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type RGBA
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  const idatData = deflateStored(scanlines);
  const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdrChunk = makeChunk('IHDR', ihdr);
  const idatChunk = makeChunk('IDAT', idatData);
  const iendChunk = makeChunk('IEND', new Uint8Array(0));

  const total = new Uint8Array(sig.length + ihdrChunk.length + idatChunk.length + iendChunk.length);
  let offset = 0;
  total.set(sig, offset);
  offset += sig.length;
  total.set(ihdrChunk, offset);
  offset += ihdrChunk.length;
  total.set(idatChunk, offset);
  offset += idatChunk.length;
  total.set(iendChunk, offset);
  return total;
}

export function uint8ArrayToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export function base64ToUint8Array(base64: string): Uint8Array {
  if (typeof Buffer !== 'undefined') {
    return new Uint8Array(Buffer.from(base64, 'base64'));
  }
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function encodeRgbaToPngBase64(width: number, height: number, rgba: Uint8Array): string {
  return uint8ArrayToBase64(encodeRgbaToPngBytes(width, height, rgba));
}

export function isPngHeaderValid(bytes: Uint8Array): boolean {
  if (bytes.length < 24) return false;
  return (
    bytes[0] === 137 &&
    bytes[1] === 80 &&
    bytes[2] === 78 &&
    bytes[3] === 71 &&
    bytes[4] === 13 &&
    bytes[5] === 10 &&
    bytes[6] === 26 &&
    bytes[7] === 10
  );
}

export function parseHexColor(hex: string): [number, number, number, number] {
  const clean = hex.trim().replace('#', '');
  if (clean.length === 6) {
    return [
      parseInt(clean.slice(0, 2), 16) || 0,
      parseInt(clean.slice(2, 4), 16) || 0,
      parseInt(clean.slice(4, 6), 16) || 0,
      255,
    ];
  }
  if (clean.length === 8) {
    const alpha = parseInt(clean.slice(6, 8), 16);
    return [
      parseInt(clean.slice(0, 2), 16) || 0,
      parseInt(clean.slice(2, 4), 16) || 0,
      parseInt(clean.slice(4, 6), 16) || 0,
      Number.isFinite(alpha) ? alpha : 255,
    ];
  }
  return [0, 0, 0, 0];
}

export function createPixelGridPngBase64(
  size: number,
  palette: Record<string, string>,
  rows: string[],
): string {
  const rgba = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    const row = rows[y] ?? '';
    for (let x = 0; x < size; x++) {
      const symbol = row[x] ?? '.';
      const hex = palette[symbol];
      const idx = (y * size + x) * 4;
      if (!hex || hex === 'transparent') {
        rgba[idx] = 0;
        rgba[idx + 1] = 0;
        rgba[idx + 2] = 0;
        rgba[idx + 3] = 0;
      } else {
        const [r, g, b, a] = parseHexColor(hex);
        rgba[idx] = r;
        rgba[idx + 1] = g;
        rgba[idx + 2] = b;
        rgba[idx + 3] = a;
      }
    }
  }
  return encodeRgbaToPngBase64(size, size, rgba);
}

export function createProceduralIconPngBase64(
  accentHex = '#10B981',
  baseHex = '#16202A',
  size = 64,
): string {
  const rgba = new Uint8Array(size * size * 4);
  const [br, bg, bb] = parseHexColor(baseHex);
  const [ar, ag, ab] = parseHexColor(accentHex);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      const border = x < 3 || y < 3 || x >= size - 3 || y >= size - 3;
      const innerDiamond = Math.abs(x - size / 2) + Math.abs(y - size / 2) < size * 0.28;
      if (border || innerDiamond) {
        rgba[idx] = ar;
        rgba[idx + 1] = ag;
        rgba[idx + 2] = ab;
        rgba[idx + 3] = 255;
      } else {
        const checker = ((Math.floor(x / 4) + Math.floor(y / 4)) & 1) === 0 ? 8 : 0;
        rgba[idx] = Math.min(255, br + checker);
        rgba[idx + 1] = Math.min(255, bg + checker);
        rgba[idx + 2] = Math.min(255, bb + checker);
        rgba[idx + 3] = 255;
      }
    }
  }
  return encodeRgbaToPngBase64(size, size, rgba);
}

export function createSpawnEggPngBase64(
  baseHex = '#06B6D4',
  spotHex = '#0F172A',
): string {
  const palette: Record<string, string> = {
    '.': 'transparent',
    '#': baseHex,
    '@': spotHex,
  };
  const rows = [
    '....########....',
    '..############..',
    '.###@@####@@###.',
    '.##@@@@##@@@@##.',
    '###############.',
    '###############.',
    '..##@@####@@##..',
    '.####@@##@@####.',
    '################',
    '################',
    '################',
    '.###@@####@@###.',
    '..############..',
    '....########....',
    '......####......',
    '................',
  ];
  return createPixelGridPngBase64(16, palette, rows);
}

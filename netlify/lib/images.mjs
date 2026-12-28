// Reads a photo's type and size in pixels from its first bytes, without decoding it.
// Also tells whether a JPEG carries Exif, XMP or IPTC data (camera, place, names), which a shop preview must not.

const u16 = (b, i) => (b[i] << 8) | b[i + 1];
const u16le = (b, i) => b[i] | (b[i + 1] << 8);
const u24le = (b, i) => b[i] | (b[i + 1] << 8) | (b[i + 2] << 16);
const u32 = (b, i) => ((b[i] << 24) >>> 0) + (b[i + 1] << 16) + (b[i + 2] << 8) + b[i + 3];
const ascii = (b, i, n) => String.fromCharCode(...b.subarray(i, i + n));

// Walks every marker segment, also between and after the image data, because Exif, XMP or
// IPTC may legally come after the frame header. With `whole` false (only the first bytes of a
// large original were read), it stops at the image data: only the size is needed then.
function jpeg(b, whole) {
  let metadata = false;
  let frame = null;
  let i = 2;
  while (i + 2 <= b.length) {
    if (b[i] !== 0xff) return null;
    const marker = b[i + 1];
    if (marker === 0xff) { i++; continue; } // fill byte
    if (marker === 0xd9) { // end of image: anything after it could hide data, so it counts as metadata
      if (i + 2 < b.length) metadata = true;
      return frame && { ...frame, metadata };
    }
    if ((marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) { i += 2; continue; }
    if (marker === 0xd8 || i + 4 > b.length) return null;
    const length = u16(b, i + 2);
    if (length < 2 || i + 2 + length > b.length) return null;
    // APP1 holds Exif and XMP; APP13 holds IPTC (Photoshop).
    if (marker === 0xe1 || marker === 0xed) metadata = true;
    // Start of frame: every SOFn except DHT (C4), JPG (C8) and DAC (CC).
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      if (length < 7) return null;
      frame ??= { type: 'image/jpeg', height: u16(b, i + 5), width: u16(b, i + 7) };
    }
    i += 2 + length;
    if (marker === 0xda) { // start of scan: skip the image data up to the next real marker
      if (!frame) return null; // image data before any frame header
      if (!whole) return { ...frame, metadata };
      while (i + 1 < b.length && !(b[i] === 0xff && b[i + 1] !== 0x00 && !(b[i + 1] >= 0xd0 && b[i + 1] <= 0xd7))) i++;
    }
  }
  // Ran out of bytes before the end-of-image marker: a cut-off file (or only its start was read).
  return whole ? null : frame && { ...frame, metadata };
}

function png(b) {
  if (b.length < 24 || ascii(b, 12, 4) !== 'IHDR') return null;
  return { type: 'image/png', width: u32(b, 16), height: u32(b, 20), metadata: false };
}

function webp(b) {
  if (b.length < 30) return null;
  const chunk = ascii(b, 12, 4);
  if (chunk === 'VP8X') return { type: 'image/webp', width: 1 + u24le(b, 24), height: 1 + u24le(b, 27), metadata: false };
  if (chunk === 'VP8 ' && b[23] === 0x9d && b[24] === 0x01 && b[25] === 0x2a) {
    return { type: 'image/webp', width: u16le(b, 26) & 0x3fff, height: u16le(b, 28) & 0x3fff, metadata: false };
  }
  if (chunk === 'VP8L' && b[20] === 0x2f) {
    const bits = b[21] | (b[22] << 8) | (b[23] << 16) | (b[24] << 24);
    return { type: 'image/webp', width: 1 + (bits & 0x3fff), height: 1 + ((bits >>> 14) & 0x3fff), metadata: false };
  }
  return null;
}

// { type, width, height, metadata } or null if the bytes are not a JPEG, PNG or WebP we can read.
// whole: the bytes are the whole file, so a JPEG is checked for metadata from start to end.
export function imageInfo(bytes, { whole = false } = {}) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let info = null;
  if (b[0] === 0xff && b[1] === 0xd8) info = jpeg(b, whole);
  else if (b.length > 8 && u32(b, 0) === 0x89504e47 && u32(b, 4) === 0x0d0a1a0a) info = png(b);
  else if (b.length > 12 && ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'WEBP') info = webp(b);
  return info && info.width > 0 && info.height > 0 ? info : null;
}

import { SVG_MAX_BYTES, looksLikeSvg, svgIntrinsicSize } from '@hmicraft/vector';

/**
 * Reads an image's pixel size from its header, without decoding it. Used at import to fill
 * image meta `stats`, which the texture lint rules need (07 § 7.9). Supports PNG, JPEG and WebP
 * (02 § 2.12), and SVG (P1): its intrinsic size (root `width`/`height`, else the `viewBox`, else
 * 300 × 150), rounded up to whole px. Returns null for anything else or a malformed header.
 */
export function imageSize(bytes: Uint8Array): { width: number; height: number } | null {
  const svg = svgSize(bytes);
  if (svg !== undefined) return svg;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u8 = (i: number) => bytes[i] ?? -1;
  // PNG: signature, then the IHDR chunk with width and height (big-endian).
  if (bytes.length >= 24 && u8(0) === 0x89 && u8(1) === 0x50 && u8(2) === 0x4e && u8(3) === 0x47) {
    return { width: dv.getUint32(16), height: dv.getUint32(20) };
  }
  // JPEG: walk the segments to the first SOFn marker.
  if (bytes.length >= 4 && u8(0) === 0xff && u8(1) === 0xd8) {
    let i = 2;
    while (i + 9 < bytes.length) {
      if (u8(i) !== 0xff) return null;
      const marker = u8(i + 1);
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        i += 2;
        continue;
      }
      const len = dv.getUint16(i + 2);
      const isSof =
        marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
      if (isSof) return { height: dv.getUint16(i + 5), width: dv.getUint16(i + 7) };
      i += 2 + len;
    }
    return null;
  }
  // WebP: RIFF....WEBP followed by a VP8, VP8L or VP8X chunk.
  if (
    bytes.length >= 30 &&
    String.fromCharCode(u8(0), u8(1), u8(2), u8(3)) === 'RIFF' &&
    String.fromCharCode(u8(8), u8(9), u8(10), u8(11)) === 'WEBP'
  ) {
    const chunk = String.fromCharCode(u8(12), u8(13), u8(14), u8(15));
    if (chunk === 'VP8 ')
      return { width: dv.getUint16(26, true) & 0x3fff, height: dv.getUint16(28, true) & 0x3fff };
    if (chunk === 'VP8L') {
      const b = dv.getUint32(21, true);
      return { width: (b & 0x3fff) + 1, height: ((b >> 14) & 0x3fff) + 1 };
    }
    if (chunk === 'VP8X') {
      const w = u8(24) | (u8(25) << 8) | (u8(26) << 16);
      const h = u8(27) | (u8(28) << 8) | (u8(29) << 16);
      return { width: w + 1, height: h + 1 };
    }
  }
  return null;
}

/** SVG size (undefined: not SVG markup; null: SVG without a usable root or too large). */
function svgSize(bytes: Uint8Array): { width: number; height: number } | null | undefined {
  const head = new TextDecoder().decode(bytes.subarray(0, 1024));
  if (!looksLikeSvg(head)) return undefined;
  if (bytes.length > SVG_MAX_BYTES) return null;
  const size = svgIntrinsicSize(new TextDecoder().decode(bytes));
  if (size === null) return null;
  return { width: Math.max(1, Math.ceil(size.width)), height: Math.max(1, Math.ceil(size.height)) };
}

/** How high the capital letters of a font are, as a part of its size: measured with the font itself. */
let made = 0;

export async function capHeightOf(bytes: ArrayBuffer): Promise<number | null> {
  const name = `hmicraft-letters-${++made}`;
  let face: FontFace | null = null;
  try {
    face = await new FontFace(name, bytes).load();
    document.fonts.add(face);
    const paint = new OffscreenCanvas(1, 1).getContext('2d');
    if (paint === null) return null;
    paint.font = `100px "${name}"`;
    const part = paint.measureText('H').actualBoundingBoxAscent / 100;
    return part > 0.3 && part < 1.2 ? part : null;
  } catch {
    // Not a font the browser reads.
    return null;
  } finally {
    if (face !== null) document.fonts.delete(face);
  }
}

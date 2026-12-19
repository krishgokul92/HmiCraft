/**
 * The files of a kit as one body, as `native_deploy_kit` reads it: for each, the path's length
 * (u32, little endian), the path (UTF-8), the size (u64) and the bytes.
 */
export function kitBody(files: readonly { path: string; bytes: Uint8Array }[]): Uint8Array {
  const paths = files.map((f) => new TextEncoder().encode(f.path));
  const size = files.reduce((n, f, i) => n + 12 + paths[i]!.length + f.bytes.length, 0);
  const body = new Uint8Array(size);
  const view = new DataView(body.buffer);
  let at = 0;
  files.forEach((f, i) => {
    const path = paths[i]!;
    view.setUint32(at, path.length, true);
    body.set(path, at + 4);
    at += 4 + path.length;
    view.setBigUint64(at, BigInt(f.bytes.length), true);
    body.set(f.bytes, at + 8);
    at += 8 + f.bytes.length;
  });
  return body;
}

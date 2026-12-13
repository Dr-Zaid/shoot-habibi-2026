/**
 * The file the people travel in (src/render/human/pack.ts reads it): four bytes with the length of a JSON head, the head, then
 * lists of numbers packed by meshoptimizer. The head names each list, its kind, how many numbers a row has and how to turn the
 * whole numbers back into metres or shares: value * scale + from.
 */
import { writeFileSync } from 'node:fs';
import { MeshoptEncoder } from 'meshoptimizer';

const KINDS = { i8: Int8Array, u8: Uint8Array, i16: Int16Array, u16: Uint16Array, u32: Uint32Array };

/** A list of real numbers as whole numbers of a kind, `scale` a step. */
export function whole(kind, values, size, scale = 1, from = 0) {
  const A = KINDS[kind];
  const out = new A(values.length);
  const [lo, hi] = { i8: [-127, 127], u8: [0, 255], i16: [-32767, 32767], u16: [0, 65535], u32: [0, 2 ** 32 - 1] }[kind];
  for (let i = 0; i < values.length; i++) {
    const v = Math.round((values[i] - from) / scale);
    if (!(v >= lo && v <= hi)) throw new Error(`${values[i]} does not fit ${kind} at ${scale}`);
    out[i] = v;
  }
  return { kind, size, scale, from, data: out };
}
/** A triangle list. */
export const index = (idx) => ({ kind: 'u32', size: 1, scale: 1, from: 0, data: Uint32Array.from(idx), triangles: true });

export async function writePack(path, meta, lists) {
  await MeshoptEncoder.ready;
  const head = { ...meta, lists: {} };
  const blobs = [];
  let at = 0;
  for (const [name, l] of Object.entries(lists)) {
    const count = l.data.length / l.size;
    let bytes;
    let stride = 4;
    if (l.triangles) bytes = MeshoptEncoder.encodeGltfBuffer(new Uint8Array(l.data.buffer), count, 4, 'TRIANGLES');
    else {
      const b = l.data.BYTES_PER_ELEMENT;
      stride = Math.ceil((l.size * b) / 4) * 4;
      const rows = new Uint8Array(stride * count);
      const src = new Uint8Array(l.data.buffer, l.data.byteOffset, l.data.byteLength);
      for (let i = 0; i < count; i++) rows.set(src.subarray(i * l.size * b, (i + 1) * l.size * b), i * stride);
      bytes = MeshoptEncoder.encodeGltfBuffer(rows, count, stride, 'ATTRIBUTES');
    }
    head.lists[name] = { kind: l.kind, size: l.size, count, stride, at, bytes: bytes.length, ...(l.scale === 1 ? {} : { scale: l.scale }), ...(l.from ? { from: l.from } : {}), ...(l.triangles ? { triangles: 1 } : {}) };
    blobs.push(bytes);
    at += bytes.length;
  }
  let text = JSON.stringify(head);
  while ((Buffer.byteLength(text) + 4) % 4) text += ' ';
  const t = Buffer.from(text);
  const n = Buffer.alloc(4);
  n.writeUInt32LE(t.length);
  const out = Buffer.concat([n, t, ...blobs]);
  writeFileSync(path, out);
  return out.length;
}

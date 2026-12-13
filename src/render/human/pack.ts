/** Reads the files the people travel in (written by tools/humans/lib/pack.mjs). No three.js and no browser calls: the tests use it too. */

export interface ListHead {
  kind: 'i8' | 'u8' | 'i16' | 'u16' | 'u32';
  size: number;
  count: number;
  stride: number;
  at: number;
  bytes: number;
  scale?: number;
  from?: number;
  triangles?: 1;
}
type Whole = Int8Array | Uint8Array | Int16Array | Uint16Array | Uint32Array;
const KINDS = { i8: Int8Array, u8: Uint8Array, i16: Int16Array, u16: Uint16Array, u32: Uint32Array } as const;

/** The one call used of meshoptimizer's decoder (three.js carries a copy). */
export interface Unpacker {
  ready: Promise<void>;
  decodeGltfBuffer(target: Uint8Array, count: number, size: number, source: Uint8Array, mode: string, filter?: string): void;
}

export class Pack<Meta> {
  readonly meta: Meta;
  private readonly lists: Record<string, ListHead>;
  private readonly body: Uint8Array;
  private readonly done = new Map<string, Whole>();

  constructor(bytes: Uint8Array, private readonly unpacker: Unpacker) {
    const n = new DataView(bytes.buffer, bytes.byteOffset, 4).getUint32(0, true);
    const head = JSON.parse(new TextDecoder().decode(bytes.subarray(4, 4 + n))) as Meta & { lists: Record<string, ListHead> };
    this.meta = head;
    this.lists = head.lists;
    this.body = bytes.subarray(4 + n);
  }

  has(name: string): boolean {
    return name in this.lists;
  }

  /** A list as it was stored: whole numbers, its rows closed up. */
  whole(name: string): Whole {
    const was = this.done.get(name);
    if (was) return was;
    const h = this.lists[name];
    if (!h) throw new Error(`no list "${name}"`);
    const raw = new Uint8Array(h.count * h.stride);
    this.unpacker.decodeGltfBuffer(raw, h.count, h.stride, this.body.subarray(h.at, h.at + h.bytes), h.triangles ? 'TRIANGLES' : 'ATTRIBUTES');
    const A = KINDS[h.kind];
    const wide = new A(raw.buffer);
    const step = h.stride / A.BYTES_PER_ELEMENT;
    let out: Whole = wide;
    if (step !== h.size) {
      out = new A(h.count * h.size);
      for (let i = 0; i < h.count; i++) for (let k = 0; k < h.size; k++) out[i * h.size + k] = wide[i * step + k]!;
    }
    this.done.set(name, out);
    return out;
  }

  /** A list in its own units (metres, shares). */
  real(name: string): Float32Array {
    const w = this.whole(name);
    const { scale = 1, from = 0 } = this.lists[name]!;
    const out = new Float32Array(w.length);
    for (let i = 0; i < w.length; i++) out[i] = w[i]! * scale + from;
    return out;
  }
}

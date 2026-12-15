/**
 * A QR code for a short text: a wallet address, so an exchange's app on a
 * phone can scan where to send ETH instead of the person retyping 42
 * characters.
 *
 * Written here rather than taken from a package, as the rest of the bundle
 * is: about two hundred lines, no dependency, nothing that reads the network.
 * It does exactly one thing: byte mode, error correction level M (a 15% loss
 * still scans), versions 1 to 6 (up to 106 bytes; an address needs version 3).
 * The construction follows ISO/IEC 18004 and Project Nayuki's reference
 * implementation; `qr.test.ts` decodes every version and every mask with an
 * independent reader (jsQR) and checks it reads back the text it was given,
 * which is the only property that matters.
 */

/** Data codewords per block, error-correction codewords per block and blocks, by version, at level M. */
const LEVEL_M: readonly { data: number; ec: number; blocks: number }[] = [
  { data: 16, ec: 10, blocks: 1 }, // 1
  { data: 28, ec: 16, blocks: 1 }, // 2
  { data: 44, ec: 26, blocks: 1 }, // 3
  { data: 32, ec: 18, blocks: 2 }, // 4
  { data: 43, ec: 24, blocks: 2 }, // 5
  { data: 27, ec: 16, blocks: 4 }, // 6
];

/** The most bytes a code here can hold: version 6 at level M, less the mode and length header. */
export const QR_MAX_BYTES = Math.floor((LEVEL_M[5]!.data * LEVEL_M[5]!.blocks * 8 - 12) / 8);

export interface QrCode {
  readonly version: number;
  readonly size: number;
  readonly mask: number;
  /** `dark[y][x]`, row by row; no quiet zone (draw four modules of light around it). */
  readonly dark: readonly (readonly boolean[])[];
}

/**
 * Encode `text` (as UTF-8). Throws a RangeError past `QR_MAX_BYTES`. `mask`
 * forces one of the eight masks, for tests; otherwise the one the standard's
 * penalty rules score lowest is chosen.
 */
export function encodeQr(text: string, options: { mask?: number } = {}): QrCode {
  const bytes = new TextEncoder().encode(text);
  const version = LEVEL_M.findIndex((v) => 12 + bytes.length * 8 <= v.data * v.blocks * 8) + 1;
  if (version === 0) throw new RangeError(`a QR code here holds at most ${QR_MAX_BYTES} bytes, not ${bytes.length}`);
  const spec = LEVEL_M[version - 1]!;
  const codewords = interleave(dataCodewords(bytes, spec.data * spec.blocks), spec);

  const size = 17 + 4 * version;
  const grid = new Grid(size);
  grid.drawFunctionPatterns(version);
  grid.drawCodewords(codewords);

  let mask = options.mask;
  if (mask === undefined) {
    let best = Infinity;
    for (let candidate = 0; candidate < 8; candidate++) {
      grid.applyMask(candidate);
      grid.drawFormatBits(candidate);
      const score = penalty(grid.modules);
      if (score < best) {
        best = score;
        mask = candidate;
      }
      grid.applyMask(candidate); // XOR again: undone.
    }
  }
  if (mask === undefined || !Number.isInteger(mask) || mask < 0 || mask > 7) throw new RangeError(`no mask ${mask}`);
  grid.applyMask(mask);
  grid.drawFormatBits(mask);
  return { version, size, mask, dark: grid.modules.map((row) => [...row]) };
}

/** The byte-mode bit stream, terminated and padded to `capacity` codewords. */
function dataCodewords(bytes: Uint8Array, capacity: number): number[] {
  const bits: number[] = [];
  const push = (value: number, length: number) => {
    for (let i = length - 1; i >= 0; i--) bits.push((value >>> i) & 1);
  };
  push(0b0100, 4); // byte mode
  push(bytes.length, 8); // versions 1 to 9 count bytes in 8 bits
  for (const byte of bytes) push(byte, 8);
  push(0, Math.min(4, capacity * 8 - bits.length)); // terminator
  push(0, (8 - (bits.length % 8)) % 8);
  const out: number[] = [];
  for (let i = 0; i < bits.length; i += 8) out.push(bits.slice(i, i + 8).reduce((byte, bit) => (byte << 1) | bit, 0));
  for (let pad = 0xec; out.length < capacity; pad ^= 0xec ^ 0x11) out.push(pad);
  return out;
}

/** Split into blocks, add each block's error correction, and interleave (every block is the same length at level M up to version 6). */
function interleave(data: number[], spec: { data: number; ec: number; blocks: number }): number[] {
  const divisor = rsDivisor(spec.ec);
  const blocks: number[][] = [];
  const ecc: number[][] = [];
  for (let b = 0; b < spec.blocks; b++) {
    const block = data.slice(b * spec.data, (b + 1) * spec.data);
    blocks.push(block);
    ecc.push(rsRemainder(block, divisor));
  }
  const out: number[] = [];
  for (let i = 0; i < spec.data; i++) for (const block of blocks) out.push(block[i]!);
  for (let i = 0; i < spec.ec; i++) for (const block of ecc) out.push(block[i]!);
  return out;
}

/** Multiplication in GF(2^8) modulo x^8 + x^4 + x^3 + x^2 + 1. */
function gfMultiply(x: number, y: number): number {
  let z = 0;
  for (let i = 7; i >= 0; i--) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d);
    z ^= ((y >>> i) & 1) * x;
  }
  return z;
}

function rsDivisor(degree: number): number[] {
  const result = new Array<number>(degree).fill(0);
  result[degree - 1] = 1;
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < degree; j++) {
      result[j] = gfMultiply(result[j]!, root);
      if (j + 1 < degree) result[j]! ^= result[j + 1]!;
    }
    root = gfMultiply(root, 0x02);
  }
  return result;
}

function rsRemainder(data: readonly number[], divisor: readonly number[]): number[] {
  const result = divisor.map(() => 0);
  for (const byte of data) {
    const factor = byte ^ result.shift()!;
    result.push(0);
    divisor.forEach((coefficient, i) => {
      result[i]! ^= gfMultiply(coefficient, factor);
    });
  }
  return result;
}

class Grid {
  readonly modules: boolean[][];
  readonly #reserved: boolean[][];

  constructor(readonly size: number) {
    this.modules = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
    this.#reserved = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
  }

  #set(x: number, y: number, dark: boolean): void {
    this.modules[y]![x] = dark;
    this.#reserved[y]![x] = true;
  }

  drawFunctionPatterns(version: number): void {
    const size = this.size;
    for (let i = 0; i < size; i++) {
      this.#set(6, i, i % 2 === 0);
      this.#set(i, 6, i % 2 === 0);
    }
    for (const [x, y] of [
      [3, 3],
      [size - 4, 3],
      [3, size - 4],
    ] as const) {
      for (let dy = -4; dy <= 4; dy++) {
        for (let dx = -4; dx <= 4; dx++) {
          const xx = x + dx;
          const yy = y + dy;
          if (xx < 0 || xx >= size || yy < 0 || yy >= size) continue;
          const distance = Math.max(Math.abs(dx), Math.abs(dy));
          this.#set(xx, yy, distance !== 2 && distance !== 4);
        }
      }
    }
    // Versions 2 to 6 have one alignment pattern, at the corner the finders leave free.
    if (version >= 2) {
      const at = size - 7;
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) this.#set(at + dx, at + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
      }
    }
    this.drawFormatBits(0); // reserves the format areas; drawn for real once the mask is known
  }

  drawFormatBits(mask: number): void {
    const size = this.size;
    const data = (0b00 << 3) | mask; // level M's two bits are 00
    let rem = data;
    for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
    const bits = ((data << 10) | rem) ^ 0x5412;
    const bit = (i: number) => ((bits >>> i) & 1) !== 0;
    for (let i = 0; i <= 5; i++) this.#set(8, i, bit(i));
    this.#set(8, 7, bit(6));
    this.#set(8, 8, bit(7));
    this.#set(7, 8, bit(8));
    for (let i = 9; i < 15; i++) this.#set(14 - i, 8, bit(i));
    for (let i = 0; i < 8; i++) this.#set(size - 1 - i, 8, bit(i));
    for (let i = 8; i < 15; i++) this.#set(8, size - 15 + i, bit(i));
    this.#set(8, size - 8, true); // the dark module
  }

  drawCodewords(codewords: readonly number[]): void {
    const size = this.size;
    let i = 0;
    for (let right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (let vert = 0; vert < size; vert++) {
        for (let j = 0; j < 2; j++) {
          const x = right - j;
          const upward = ((right + 1) & 2) === 0;
          const y = upward ? size - 1 - vert : vert;
          if (!this.#reserved[y]![x] && i < codewords.length * 8) {
            this.modules[y]![x] = ((codewords[i >>> 3]! >>> (7 - (i & 7))) & 1) !== 0;
            i++;
          }
        }
      }
    }
  }

  /** XORs the mask over the data area: applying it twice undoes it. */
  applyMask(mask: number): void {
    for (let y = 0; y < this.size; y++) {
      for (let x = 0; x < this.size; x++) {
        if (this.#reserved[y]![x]) continue;
        if (masked(mask, x, y)) this.modules[y]![x] = !this.modules[y]![x];
      }
    }
  }
}

function masked(mask: number, x: number, y: number): boolean {
  switch (mask) {
    case 0:
      return (x + y) % 2 === 0;
    case 1:
      return y % 2 === 0;
    case 2:
      return x % 3 === 0;
    case 3:
      return (x + y) % 3 === 0;
    case 4:
      return (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0;
    case 5:
      return ((x * y) % 2) + ((x * y) % 3) === 0;
    case 6:
      return (((x * y) % 2) + ((x * y) % 3)) % 2 === 0;
    default:
      return (((x + y) % 2) + ((x * y) % 3)) % 2 === 0;
  }
}

/**
 * The standard's four penalty rules: runs of five or more alike, 2×2 blocks
 * alike, finder-like 1:1:3:1:1 runs with four light modules beside them, and
 * an uneven share of dark. Only which mask scores lowest matters; any of
 * them scans.
 */
function penalty(modules: readonly (readonly boolean[])[]): number {
  const size = modules.length;
  let score = 0;
  const line = (get: (i: number) => boolean) => {
    let run = 1;
    for (let i = 1; i <= size; i++) {
      if (i < size && get(i) === get(i - 1)) run++;
      else {
        if (run >= 5) score += 3 + (run - 5);
        run = 1;
      }
    }
    const finder = [true, false, true, true, true, false, true];
    for (let i = 0; i + 7 <= size; i++) {
      if (!finder.every((dark, k) => get(i + k) === dark)) continue;
      const lightBefore = i >= 4 && [1, 2, 3, 4].every((k) => !get(i - k));
      const lightAfter = i + 11 <= size && [7, 8, 9, 10].every((k) => !get(i + k));
      if (lightBefore || lightAfter) score += 40;
    }
  };
  for (let y = 0; y < size; y++) line((x) => modules[y]![x]!);
  for (let x = 0; x < size; x++) line((y) => modules[y]![x]!);
  for (let y = 0; y + 1 < size; y++) {
    for (let x = 0; x + 1 < size; x++) {
      const c = modules[y]![x];
      if (c === modules[y]![x + 1] && c === modules[y + 1]![x] && c === modules[y + 1]![x + 1]) score += 3;
    }
  }
  const dark = modules.reduce((n, row) => n + row.filter(Boolean).length, 0);
  const total = size * size;
  score += Math.floor(Math.abs(dark * 20 - total * 10) / total) * 10;
  return score;
}

/** The code as one SVG path (`M x y h1 v1 h-1 z` per dark module), offset by a quiet zone of `margin` modules. */
export function qrPath(code: QrCode, margin = 4): string {
  const parts: string[] = [];
  code.dark.forEach((row, y) =>
    row.forEach((dark, x) => {
      if (dark) parts.push(`M${x + margin} ${y + margin}h1v1h-1z`);
    }),
  );
  return parts.join("");
}

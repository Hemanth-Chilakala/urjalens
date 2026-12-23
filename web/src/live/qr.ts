/**
 * Small QR encoder for the join link: byte mode, error correction M,
 * versions 1-10 (up to 213 bytes). Written for this project from ISO/IEC 18004;
 * checked in qr.test.ts against published vectors and an independent encoder.
 */
const ECC_PER_BLOCK = [10, 16, 26, 18, 24, 16, 18, 22, 22, 26];
const BLOCKS = [1, 1, 1, 2, 2, 4, 4, 4, 5, 5];
const ALIGN = [[], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];

/** Codewords a version holds, data and error correction together. */
function rawCodewords(v: number) {
  let bits = (16 * v + 128) * v + 64;
  if (v >= 2) {
    const n = ALIGN[v - 1].length;
    bits -= (25 * n - 10) * n - 55;
    if (v >= 7) bits -= 36;
  }
  return bits >> 3;
}
const dataCodewords = (v: number) => rawCodewords(v) - ECC_PER_BLOCK[v - 1] * BLOCKS[v - 1];

const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i++) {
  EXP[i] = EXP[i + 255] = x;
  LOG[x] = i;
  x = (x << 1) ^ (x & 128 ? 0x11d : 0);
}
const mul = (a: number, b: number) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);

/** Reed-Solomon remainder of `data` for `degree` check codewords. */
export function reedSolomon(data: ArrayLike<number>, degree: number): number[] {
  let gen = [1];
  for (let i = 0; i < degree; i++) {
    const next = new Array<number>(gen.length + 1).fill(0);
    gen.forEach((c, j) => {
      next[j] ^= c;
      next[j + 1] ^= mul(c, EXP[i]);
    });
    gen = next;
  }
  const rem = new Array<number>(degree).fill(0);
  for (let i = 0; i < data.length; i++) {
    const f = data[i] ^ rem.shift()!;
    rem.push(0);
    for (let j = 0; j < degree; j++) rem[j] ^= mul(gen[j + 1], f);
  }
  return rem;
}

/** 15 format bits for level M and a mask, already XOR-masked. */
export function formatBits(mask: number) {
  let rem = mask; // level M is 00
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >> 9) * 0x537);
  return ((mask << 10) | rem) ^ 0x5412;
}

export function versionBits(v: number) {
  let rem = v;
  for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >> 11) * 0x1f25);
  return (v << 12) | rem;
}

function codewords(bytes: Uint8Array, v: number) {
  const capacity = dataCodewords(v);
  const bits: number[] = [];
  const put = (value: number, n: number) => {
    for (let i = n - 1; i >= 0; i--) bits.push((value >> i) & 1);
  };
  put(4, 4);
  put(bytes.length, v < 10 ? 8 : 16);
  bytes.forEach((b) => put(b, 8));
  put(0, Math.min(4, capacity * 8 - bits.length));
  while (bits.length % 8) bits.push(0);
  const data: number[] = [];
  for (let i = 0; i < bits.length; i += 8) data.push(parseInt(bits.slice(i, i + 8).join(""), 2));
  for (let pad = 0xec; data.length < capacity; pad ^= 0xec ^ 0x11) data.push(pad);

  const n = BLOCKS[v - 1];
  const short = Math.floor(capacity / n);
  const longFrom = n - (capacity % n);
  const blocks: number[][] = [];
  for (let i = 0, at = 0; i < n; i++) {
    const len = short + (i >= longFrom ? 1 : 0);
    blocks.push(data.slice(at, (at += len)));
  }
  const ecc = blocks.map((b) => reedSolomon(b, ECC_PER_BLOCK[v - 1]));
  const out: number[] = [];
  for (let i = 0; i <= short; i++) for (const b of blocks) if (i < b.length) out.push(b[i]);
  for (let i = 0; i < ECC_PER_BLOCK[v - 1]; i++) for (const e of ecc) out.push(e[i]);
  return out;
}

const MASKS: ((x: number, y: number) => boolean)[] = [
  (x, y) => (x + y) % 2 === 0,
  (_, y) => y % 2 === 0,
  (x) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => ((x / 3 | 0) + (y >> 1)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

/** Rule scores from the standard; a lower total reads more reliably. */
function penalty(m: boolean[][]) {
  const n = m.length;
  let score = 0;
  let dark = 0;
  const finder = [true, false, true, true, true, false, true];
  for (const turned of [false, true]) {
    const at = (a: number, b: number) => (turned ? m[b][a] : m[a][b]);
    for (let a = 0; a < n; a++) {
      let run = 0;
      for (let b = 0; b < n; b++) {
        run = b && at(a, b) === at(a, b - 1) ? run + 1 : 1;
        if (run === 5) score += 3;
        else if (run > 5) score++;
        if (b + 7 <= n && finder.every((f, i) => at(a, b + i) === f)) {
          const light = (from: number) => [0, 1, 2, 3].every((i) => from + i < 0 || from + i >= n || !at(a, from + i));
          if (light(b - 4) || light(b + 7)) score += 40;
        }
      }
    }
  }
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      if (m[y][x]) dark++;
      if (x && y && m[y][x] === m[y - 1][x] && m[y][x] === m[y][x - 1] && m[y][x] === m[y - 1][x - 1]) score += 3;
    }
  return score + Math.floor(Math.abs((dark * 20) / (n * n) - 10)) * 10;
}

/** Rows of modules, true = dark, without the quiet zone. */
export function qrMatrix(text: string, forceMask?: number): boolean[][] {
  const bytes = new TextEncoder().encode(text);
  let v = 1;
  while (v <= 10 && bytes.length + (v < 10 ? 2 : 3) > dataCodewords(v)) v++;
  if (v > 10) throw new Error("Text too long for a QR code");
  const n = 17 + 4 * v;
  const grid = Array.from({ length: n }, () => new Array<boolean>(n).fill(false));
  const fixed = Array.from({ length: n }, () => new Array<boolean>(n).fill(false));
  const set = (x: number, y: number, on: boolean) => {
    if (x < 0 || y < 0 || x >= n || y >= n) return;
    grid[y][x] = on;
    fixed[y][x] = true;
  };
  for (let i = 0; i < n; i++) {
    set(6, i, i % 2 === 0);
    set(i, 6, i % 2 === 0);
  }
  for (const [cx, cy] of [[3, 3], [n - 4, 3], [3, n - 4]])
    for (let dy = -4; dy <= 4; dy++)
      for (let dx = -4; dx <= 4; dx++) {
        const d = Math.max(Math.abs(dx), Math.abs(dy));
        set(cx + dx, cy + dy, d !== 2 && d !== 4);
      }
  const centres = ALIGN[v - 1];
  const last = centres.length - 1;
  centres.forEach((cx, i) =>
    centres.forEach((cy, j) => {
      if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) return;
      for (let dy = -2; dy <= 2; dy++)
        for (let dx = -2; dx <= 2; dx++) set(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
    }),
  );
  if (v >= 7) {
    const bits = versionBits(v);
    for (let i = 0; i < 18; i++) {
      const on = ((bits >> i) & 1) === 1;
      const a = n - 11 + (i % 3);
      const b = Math.floor(i / 3);
      set(a, b, on);
      set(b, a, on);
    }
  }
  const drawFormat = (mask: number) => {
    const bits = formatBits(mask);
    const on = (i: number) => ((bits >> i) & 1) === 1;
    for (let i = 0; i <= 5; i++) set(8, i, on(i));
    set(8, 7, on(6));
    set(8, 8, on(7));
    set(7, 8, on(8));
    for (let i = 9; i < 15; i++) set(14 - i, 8, on(i));
    for (let i = 0; i < 8; i++) set(n - 1 - i, 8, on(i));
    for (let i = 8; i < 15; i++) set(8, n - 15 + i, on(i));
    set(8, n - 8, true);
  };
  drawFormat(0);

  const words = codewords(bytes, v);
  let bit = 0;
  for (let right = n - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let i = 0; i < n; i++)
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        const upward = ((right + 1) & 2) === 0;
        const y = upward ? n - 1 - i : i;
        if (!fixed[y][x] && bit < words.length * 8) {
          grid[y][x] = ((words[bit >> 3] >> (7 - (bit & 7))) & 1) === 1;
          bit++;
        }
      }
  }
  const apply = (mask: number) => {
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (!fixed[y][x] && MASKS[mask](x, y)) grid[y][x] = !grid[y][x];
  };
  let best = forceMask ?? 0;
  if (forceMask === undefined) {
    let low = Infinity;
    for (let mask = 0; mask < 8; mask++) {
      apply(mask);
      drawFormat(mask);
      const p = penalty(grid);
      if (p < low) [low, best] = [p, mask];
      apply(mask);
    }
  }
  apply(best);
  drawFormat(best);
  return grid;
}

/** SVG path of the dark modules, one unit per module, offset by a 4-module quiet zone. */
export function qrPath(text: string) {
  const m = qrMatrix(text);
  let d = "";
  m.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      if (!row[x]) continue;
      let w = 1;
      while (row[x + w]) w++;
      d += `M${x + 4} ${y + 4}h${w}v1h-${w}z`;
      x += w;
    }
  });
  return { d, size: m.length + 8 };
}

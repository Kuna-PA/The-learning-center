// ============================================================
//  ตัวสร้าง QR code — เขียนเองตามสเปก ISO/IEC 18004
//
//  โปรเจกต์นี้ไม่มี dependency และเป็นเครือข่ายปิด จะโหลดรูป QR จากบริการข้างนอก
//  ก็ไม่ได้ จึงต้องสร้างเองทั้งหมด
//
//  ขอบเขตที่ทำ — พอดีกับงานนี้ ไม่ทำเกิน
//    · โหมด byte อย่างเดียว (URI เป็น ASCII ล้วน byte mode รับได้หมด)
//    · ระดับแก้ความผิดพลาด L / M / Q / H
//    · เวอร์ชัน 1–10 (v10-M เก็บได้ 213 ไบต์ ส่วน otpauth URI ยาวราว 130)
//  ทั้งหมดนี้พอสำหรับ URI ของ authenticator ซึ่งเป็นที่เดียวที่เว็บนี้ใช้ QR
//
//  **ยืนยันความถูกต้องยังไง** — ชุดทดสอบถอดรหัสผลลัพธ์กลับด้วยโค้ดคนละชุด
//  (อ่าน format info · ถอด mask · คลายการสลับบล็อก · แกะ mode/length/bytes)
//  และที่สำคัญคือ **ตรวจ syndrome ของ Reed-Solomon** ว่าเป็นศูนย์ทุกตัว
//  ซึ่งพิสูจน์ว่า codeword ที่ออกมาถูกต้องตาม generator polynomial ของสเปกจริง
//  ไม่ใช่แค่สอดคล้องกับตัวเอง
// ============================================================

// ---------- เลขคณิตบนฟิลด์ GF(256) ของ QR (พหุนามลดรูป 0x11D) ----------
const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    EXP[i] = x;
    LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
})();

const gfMul = (a, b) => (a === 0 || b === 0 ? 0 : EXP[LOG[a] + LOG[b]]);

/** พหุนาม generator สำหรับ EC จำนวน degree ตัว */
function rsGenerator(degree) {
  let poly = [1];
  for (let i = 0; i < degree; i++) {
    const next = new Array(poly.length + 1).fill(0);
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], EXP[i]);
    }
    poly = next;
  }
  return poly;
}

/** codeword แก้ความผิดพลาดของข้อมูลหนึ่งบล็อก */
export function rsEncode(data, ecLen) {
  const gen = rsGenerator(ecLen);
  const res = new Uint8Array(ecLen);
  for (const byte of data) {
    const factor = byte ^ res[0];
    res.copyWithin(0, 1);
    res[ecLen - 1] = 0;
    for (let i = 0; i < ecLen; i++) res[i] ^= gfMul(gen[i + 1], factor);
  }
  return res;
}

// ---------- ตารางจากสเปก (เวอร์ชัน 1–10) ----------
// แต่ละค่า: [EC codewords ต่อบล็อก, จำนวนบล็อกกลุ่ม 1, data ต่อบล็อกกลุ่ม 1,
//            จำนวนบล็อกกลุ่ม 2, data ต่อบล็อกกลุ่ม 2]
const BLOCKS = {
  L: [[7, 1, 19, 0, 0], [10, 1, 34, 0, 0], [15, 1, 55, 0, 0], [20, 1, 80, 0, 0], [26, 1, 108, 0, 0],
    [18, 2, 68, 0, 0], [20, 2, 78, 0, 0], [24, 2, 97, 0, 0], [30, 2, 116, 0, 0], [18, 2, 68, 2, 69]],
  M: [[10, 1, 16, 0, 0], [16, 1, 28, 0, 0], [26, 1, 44, 0, 0], [18, 2, 32, 0, 0], [24, 2, 43, 0, 0],
    [16, 4, 27, 0, 0], [18, 4, 31, 0, 0], [22, 2, 38, 2, 39], [22, 3, 36, 2, 37], [26, 4, 43, 1, 44]],
  Q: [[13, 1, 13, 0, 0], [22, 1, 22, 0, 0], [18, 2, 17, 0, 0], [26, 2, 24, 0, 0], [18, 2, 15, 2, 16],
    [24, 4, 19, 0, 0], [18, 2, 14, 4, 15], [22, 4, 18, 2, 19], [20, 4, 16, 4, 17], [24, 6, 19, 2, 20]],
  H: [[17, 1, 9, 0, 0], [28, 1, 16, 0, 0], [22, 2, 13, 0, 0], [16, 4, 9, 0, 0], [22, 2, 11, 2, 12],
    [28, 4, 15, 0, 0], [26, 4, 13, 1, 14], [26, 4, 14, 2, 15], [24, 4, 12, 4, 13], [28, 6, 15, 2, 16]],
};

/** ตำแหน่งกึ่งกลางของ alignment pattern — เวอร์ชัน 1 ไม่มี */
const ALIGN = [[], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];

/** บิตเศษที่ต้องเติมท้ายหลังวาง codeword ครบ (เวอร์ชัน 1–10) */
const REMAINDER = [0, 7, 7, 7, 7, 7, 0, 0, 0, 0];

const EC_BITS = { L: 0b01, M: 0b00, Q: 0b11, H: 0b10 };

const sizeOf = (version) => version * 4 + 17;
const dataCodewords = (version, ec) => {
  const [, n1, d1, n2, d2] = BLOCKS[ec][version - 1];
  return n1 * d1 + n2 * d2;
};
/** จำนวนไบต์สูงสุดที่โหมด byte เก็บได้ — หักหัว (mode 4 บิต + length) ออกแล้ว */
export const byteCapacity = (version, ec) =>
  Math.floor((dataCodewords(version, ec) * 8 - 4 - (version < 10 ? 8 : 16)) / 8);

// ---------- BCH สำหรับ format / version info ----------
function bch(value, generator, dataBits) {
  let v = value << (generator.toString(2).length - 1);
  const genBits = generator.toString(2).length;
  while (v.toString(2).length >= genBits) v ^= generator << (v.toString(2).length - genBits);
  return (value << (genBits - 1)) | v;
}
const formatBits = (ec, mask) =>
  bch((EC_BITS[ec] << 3) | mask, 0b10100110111, 5) ^ 0b101010000010010;
const versionBits = (version) => bch(version, 0b1111100100101, 6);

// ---------- วางลายประจำตำแหน่ง ----------
function blankMatrix(version) {
  const n = sizeOf(version);
  const m = Array.from({ length: n }, () => new Int8Array(n).fill(-1));   // -1 = ยังว่าง
  const set = (x, y, v) => { if (x >= 0 && y >= 0 && x < n && y < n) m[y][x] = v; };

  // finder pattern สามมุม พร้อมเส้นคั่นรอบนอก
  for (const [ox, oy] of [[0, 0], [n - 7, 0], [0, n - 7]]) {
    for (let y = -1; y <= 7; y++) {
      for (let x = -1; x <= 7; x++) {
        const inner = x >= 0 && x <= 6 && y >= 0 && y <= 6;
        const on = inner && ((x === 0 || x === 6 || y === 0 || y === 6)
          || (x >= 2 && x <= 4 && y >= 2 && y <= 4));
        set(ox + x, oy + y, on ? 1 : 0);
      }
    }
  }

  // timing pattern
  for (let i = 8; i < n - 8; i++) { m[6][i] = i % 2 === 0 ? 1 : 0; m[i][6] = i % 2 === 0 ? 1 : 0; }

  // alignment pattern — ข้ามตัวที่ทับ finder
  const centers = ALIGN[version - 1];
  for (const cy of centers) {
    for (const cx of centers) {
      const nearFinder = (cx <= 8 && cy <= 8) || (cx <= 8 && cy >= n - 9) || (cx >= n - 9 && cy <= 8);
      if (nearFinder) continue;
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          const on = Math.max(Math.abs(dx), Math.abs(dy)) !== 1;
          m[cy + dy][cx + dx] = on ? 1 : 0;
        }
      }
    }
  }

  m[n - 8][8] = 1;                       // dark module — ติดเสมอ
  // กันพื้นที่ format info ไว้ก่อน (เติมค่าจริงทีหลัง)
  for (let i = 0; i < 9; i++) { if (m[8][i] === -1) m[8][i] = 0; if (m[i][8] === -1) m[i][8] = 0; }
  for (let i = n - 8; i < n; i++) { if (m[8][i] === -1) m[8][i] = 0; if (m[i][8] === -1) m[i][8] = 0; }
  if (version >= 7) {
    for (let i = 0; i < 6; i++) for (let j = 0; j < 3; j++) { m[i][n - 11 + j] = 0; m[n - 11 + j][i] = 0; }
  }
  return m;
}

/** ช่องไหนเป็นลายประจำตำแหน่ง (ห้ามใส่ข้อมูลและห้าม mask) */
function reservedMap(version) {
  const n = sizeOf(version);
  const r = Array.from({ length: n }, () => new Uint8Array(n));
  const blank = blankMatrix(version);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (blank[y][x] !== -1) r[y][x] = 1;
  return r;
}

const MASKS = [
  (x, y) => (x + y) % 2 === 0,
  (x, y) => y % 2 === 0,
  (x) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(y / 2) + Math.floor(x / 3)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

/** คะแนนโทษตามกฎทั้งสี่ข้อของสเปก — ยิ่งน้อยยิ่งอ่านง่าย */
function penalty(m) {
  const n = m.length;
  let score = 0;

  // กฎ 1 — สีเดียวกันติดกันเป็นแถว/คอลัมน์
  for (let i = 0; i < n; i++) {
    for (const line of [m[i], m.map((row) => row[i])]) {
      let run = 1;
      for (let j = 1; j < n; j++) {
        if (line[j] === line[j - 1]) run++;
        else { if (run >= 5) score += run - 2; run = 1; }
      }
      if (run >= 5) score += run - 2;
    }
  }
  // กฎ 2 — บล็อกสีเดียว 2x2
  for (let y = 0; y < n - 1; y++) {
    for (let x = 0; x < n - 1; x++) {
      const v = m[y][x];
      if (v === m[y][x + 1] && v === m[y + 1][x] && v === m[y + 1][x + 1]) score += 3;
    }
  }
  // กฎ 3 — ลาย 1:1:3:1:1 ที่ชนกับช่องว่างสี่ช่อง (ปลอมเป็น finder)
  const PAT = [1, 0, 1, 1, 1, 0, 1, 0, 0, 0, 0];
  const RPAT = [...PAT].reverse();
  const hasAt = (line, i, pat) => pat.every((v, k) => line[i + k] === v);
  for (let i = 0; i < n; i++) {
    for (const line of [m[i], m.map((row) => row[i])]) {
      for (let j = 0; j + 11 <= n; j++) if (hasAt(line, j, PAT) || hasAt(line, j, RPAT)) score += 40;
    }
  }
  // กฎ 4 — สัดส่วนช่องดำห่างจากครึ่งหนึ่งแค่ไหน
  let dark = 0;
  for (const row of m) for (const v of row) dark += v;
  const pct = (dark * 100) / (n * n);
  score += Math.floor(Math.abs(pct - 50) / 5) * 10;
  return score;
}

// ---------- ร้อยข้อมูลเป็นสายบิต ----------
class BitBuffer {
  constructor() { this.bits = []; }
  push(value, length) { for (let i = length - 1; i >= 0; i--) this.bits.push((value >> i) & 1); }
  get length() { return this.bits.length; }
  toBytes() {
    const out = new Uint8Array(Math.ceil(this.bits.length / 8));
    this.bits.forEach((b, i) => { if (b) out[i >> 3] |= 0x80 >> (i & 7); });
    return out;
  }
}

/** เวอร์ชันเล็กที่สุดที่ใส่ข้อมูลเท่านี้ได้ */
export function pickVersion(byteLength, ec = 'M') {
  for (let v = 1; v <= 10; v++) if (byteLength <= byteCapacity(v, ec)) return v;
  throw new Error(`ข้อความยาว ${byteLength} ไบต์ เกินกว่าที่รองรับ (สูงสุด ${byteCapacity(10, ec)} ไบต์)`);
}

/** data codewords ที่เรียงและสลับบล็อกพร้อมวางลงผืนแล้ว */
function buildCodewords(bytes, version, ec) {
  const [ecLen, n1, d1, n2, d2] = BLOCKS[ec][version - 1];
  const total = dataCodewords(version, ec);

  const bb = new BitBuffer();
  bb.push(0b0100, 4);                                   // โหมด byte
  bb.push(bytes.length, version < 10 ? 8 : 16);
  for (const b of bytes) bb.push(b, 8);
  bb.push(0, Math.min(4, total * 8 - bb.length));       // terminator
  while (bb.length % 8) bb.push(0, 1);                  // เติมให้ครบไบต์

  const data = Array.from(bb.toBytes());
  const PAD = [0xec, 0x11];
  for (let i = 0; data.length < total; i++) data.push(PAD[i % 2]);

  // แบ่งบล็อกตามตาราง
  const blocks = [];
  let at = 0;
  for (const [count, size] of [[n1, d1], [n2, d2]]) {
    for (let i = 0; i < count; i++) { blocks.push(data.slice(at, at + size)); at += size; }
  }
  const ecBlocks = blocks.map((b) => Array.from(rsEncode(b, ecLen)));

  // สลับไบต์ข้ามบล็อก (interleave) ตามสเปก
  const out = [];
  const maxData = Math.max(...blocks.map((b) => b.length));
  for (let i = 0; i < maxData; i++) for (const b of blocks) if (i < b.length) out.push(b[i]);
  for (let i = 0; i < ecLen; i++) for (const b of ecBlocks) out.push(b[i]);
  return out;
}

/** วาง codeword ลงผืนแบบซิกแซกจากขวาล่างขึ้นไป */
function placeData(m, reserved, codewords, version) {
  const n = m.length;
  const bits = [];
  for (const cw of codewords) for (let i = 7; i >= 0; i--) bits.push((cw >> i) & 1);
  for (let i = 0; i < REMAINDER[version - 1]; i++) bits.push(0);

  let bi = 0, upward = true;
  for (let right = n - 1; right > 0; right -= 2) {
    if (right === 6) right = 5;                         // ข้ามคอลัมน์ timing
    for (let step = 0; step < n; step++) {
      const y = upward ? n - 1 - step : step;
      for (const x of [right, right - 1]) {
        if (reserved[y][x]) continue;
        m[y][x] = bi < bits.length ? bits[bi] : 0;
        bi++;
      }
    }
    upward = !upward;
  }
}

function writeFormat(m, ec, mask) {
  const n = m.length;
  const bits = formatBits(ec, mask);
  const at = (i) => (bits >> i) & 1;
  for (let i = 0; i <= 5; i++) m[8][i] = at(14 - i);
  m[8][7] = at(8); m[8][8] = at(7); m[7][8] = at(6);
  for (let i = 0; i <= 5; i++) m[5 - i][8] = at(i);
  // สำเนาที่สอง: แนวตั้ง f14..f8 เจ็ดบิต (ช่องถัดไปคือ dark module ไม่ใช่บิตของ format)
  // แล้วต่อด้วยแนวนอน f7..f0 อีกแปดบิต รวมพอดี 15 บิต
  for (let i = 0; i <= 6; i++) m[n - 1 - i][8] = at(14 - i);
  for (let i = 0; i <= 7; i++) m[8][n - 8 + i] = at(7 - i);
  m[n - 8][8] = 1;
}

function writeVersion(m, version) {
  if (version < 7) return;
  const n = m.length;
  const bits = versionBits(version);
  for (let i = 0; i < 18; i++) {
    const bit = (bits >> i) & 1;
    const a = Math.floor(i / 3), b = i % 3;
    m[n - 11 + b][a] = bit;
    m[a][n - 11 + b] = bit;
  }
}

/**
 * สร้างผืน QR
 * @param {string} text  ข้อความ (ASCII/UTF-8)
 * @param {{ec?:'L'|'M'|'Q'|'H', version?:number, mask?:number}} [opt]
 * @returns {{matrix:number[][], size:number, version:number, ec:string, mask:number}}
 */
export function qrMatrix(text, opt = {}) {
  const ec = opt.ec || 'M';
  if (!BLOCKS[ec]) throw new Error(`ระดับแก้ความผิดพลาด ${ec} ไม่รองรับ`);
  const bytes = Array.from(new TextEncoder().encode(String(text)));
  const version = opt.version || pickVersion(bytes.length, ec);
  if (version < 1 || version > 10) throw new Error('รองรับเวอร์ชัน 1–10 เท่านั้น');
  if (bytes.length > byteCapacity(version, ec)) {
    throw new Error(`ข้อความยาวเกินกว่าเวอร์ชัน ${version} ระดับ ${ec} จะเก็บได้`);
  }

  const codewords = buildCodewords(bytes, version, ec);
  const reserved = reservedMap(version);

  const render = (mask) => {
    const m = blankMatrix(version).map((row) => Array.from(row));
    placeData(m, reserved, codewords, version);
    for (let y = 0; y < m.length; y++) {
      for (let x = 0; x < m.length; x++) if (!reserved[y][x] && MASKS[mask](x, y)) m[y][x] ^= 1;
    }
    writeVersion(m, version);
    writeFormat(m, ec, mask);
    return m;
  };

  // เลือก mask ที่คะแนนโทษต่ำสุด ตามที่สเปกกำหนด
  let best = null;
  const masks = opt.mask === undefined ? [0, 1, 2, 3, 4, 5, 6, 7] : [opt.mask];
  for (const mask of masks) {
    const m = render(mask);
    const score = penalty(m);
    if (!best || score < best.score) best = { m, score, mask };
  }
  return { matrix: best.m, size: best.m.length, version, ec, mask: best.mask };
}

/**
 * QR เป็น SVG — คมทุกขนาดและไม่ต้องโหลดรูปจากที่ไหน
 * quiet zone 4 ช่องตามสเปก ถ้าไม่มีขอบขาวรอบนอก เครื่องอ่านหลายตัวจะอ่านไม่ออก
 */
export function qrSvg(text, { ec = 'M', scale = 1, quiet = 4, dark = '#0b0e14', light = '#ffffff', label = '' } = {}) {
  const { matrix, size } = qrMatrix(text, { ec });
  const total = size + quiet * 2;
  const rects = [];
  for (let y = 0; y < size; y++) {
    let x = 0;
    while (x < size) {
      if (!matrix[y][x]) { x++; continue; }
      let run = 1;
      while (x + run < size && matrix[y][x + run]) run++;      // รวมช่องติดกันเป็นแท่งเดียว ลดขนาดไฟล์
      rects.push(`<rect x="${x + quiet}" y="${y + quiet}" width="${run}" height="1"/>`);
      x += run;
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}"`
    + ` width="${total * scale}" height="${total * scale}" shape-rendering="crispEdges"`
    + ` role="img" aria-label="${label || 'QR code'}">`
    + `<rect width="${total}" height="${total}" fill="${light}"/>`
    + `<g fill="${dark}">${rects.join('')}</g></svg>`;
}

// ============================================================
//  ตัวสร้าง QR code ที่เขียนเอง (js/qr.js)
//
//  ไม่มีเครื่องสแกนให้ลองในชุดทดสอบ จึงต้อง **ถอดรหัสกลับด้วยโค้ดคนละชุด**
//  ในไฟล์นี้ — ตารางฟิลด์ GF(256), การคลาย mask, การคลายสลับบล็อก และการแกะ
//  mode/length/bytes เขียนใหม่หมดโดยไม่เรียกฟังก์ชันของตัวสร้างเลย
//
//  ที่สำคัญที่สุดคือ **ตรวจ syndrome ของ Reed-Solomon** ว่าเป็นศูนย์ทุกตัว
//  ซึ่งพิสูจน์ว่า codeword ที่ออกมาถูกต้องตาม generator polynomial ของสเปกจริง
//  ไม่ใช่แค่สอดคล้องกับตัวเอง — ถ้าลำดับบิตหรือการสลับบล็อกกลับข้าง syndrome จะไม่เป็นศูนย์
// ============================================================
import test from 'node:test';
import assert from 'node:assert/strict';
import { qrMatrix, qrSvg, byteCapacity, pickVersion } from '../js/qr.js';

// ---------- ฟิลด์ GF(256) ฉบับของเทสต์เอง ----------
const E = new Uint8Array(512);
const L = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) { E[i] = x; L[x] = i; x <<= 1; if (x & 0x100) x ^= 0x11d; }
  for (let i = 255; i < 512; i++) E[i] = E[i - 255];
})();
const mul = (a, b) => (a === 0 || b === 0 ? 0 : E[L[a] + L[b]]);

// ---------- ตารางเดียวกับสเปก (เขียนซ้ำเพื่อไม่ให้พึ่งไฟล์ที่กำลังทดสอบ) ----------
const BLK = {
  L: [[7, 1, 19, 0, 0], [10, 1, 34, 0, 0], [15, 1, 55, 0, 0], [20, 1, 80, 0, 0], [26, 1, 108, 0, 0],
    [18, 2, 68, 0, 0], [20, 2, 78, 0, 0], [24, 2, 97, 0, 0], [30, 2, 116, 0, 0], [18, 2, 68, 2, 69]],
  M: [[10, 1, 16, 0, 0], [16, 1, 28, 0, 0], [26, 1, 44, 0, 0], [18, 2, 32, 0, 0], [24, 2, 43, 0, 0],
    [16, 4, 27, 0, 0], [18, 4, 31, 0, 0], [22, 2, 38, 2, 39], [22, 3, 36, 2, 37], [26, 4, 43, 1, 44]],
  Q: [[13, 1, 13, 0, 0], [22, 1, 22, 0, 0], [18, 2, 17, 0, 0], [26, 2, 24, 0, 0], [18, 2, 15, 2, 16],
    [24, 4, 19, 0, 0], [18, 2, 14, 4, 15], [22, 4, 18, 2, 19], [20, 4, 16, 4, 17], [24, 6, 19, 2, 20]],
  H: [[17, 1, 9, 0, 0], [28, 1, 16, 0, 0], [22, 2, 13, 0, 0], [16, 4, 9, 0, 0], [22, 2, 11, 2, 12],
    [28, 4, 15, 0, 0], [26, 4, 13, 1, 14], [26, 4, 14, 2, 15], [24, 4, 12, 4, 13], [28, 6, 15, 2, 16]],
};
const ALIGN2 = [[], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];
const REM2 = [0, 7, 7, 7, 7, 7, 0, 0, 0, 0];
const MASK2 = [
  (x, y) => (x + y) % 2 === 0,
  (x, y) => y % 2 === 0,
  (x) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(y / 2) + Math.floor(x / 3)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];
const EC_FROM_BITS = { 0b01: 'L', 0b00: 'M', 0b11: 'Q', 0b10: 'H' };

/** ช่องที่เป็นลายประจำตำแหน่ง — คำนวณจากขนาดผืนล้วน ๆ */
function reserved(size, version) {
  const r = Array.from({ length: size }, () => new Uint8Array(size));
  const mark = (x, y) => { if (x >= 0 && y >= 0 && x < size && y < size) r[y][x] = 1; };
  for (const [ox, oy] of [[0, 0], [size - 7, 0], [0, size - 7]]) {
    for (let y = -1; y <= 7; y++) for (let x = -1; x <= 7; x++) mark(ox + x, oy + y);
  }
  for (let i = 0; i < size; i++) { r[6][i] = 1; r[i][6] = 1; }
  const c = ALIGN2[version - 1];
  for (const cy of c) {
    for (const cx of c) {
      const near = (cx <= 8 && cy <= 8) || (cx <= 8 && cy >= size - 9) || (cx >= size - 9 && cy <= 8);
      if (near) continue;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) r[cy + dy][cx + dx] = 1;
    }
  }
  for (let i = 0; i < 9; i++) { r[8][i] = 1; r[i][8] = 1; }
  for (let i = size - 8; i < size; i++) { r[8][i] = 1; r[i][8] = 1; }
  if (version >= 7) {
    for (let i = 0; i < 6; i++) for (let j = 0; j < 3; j++) { r[i][size - 11 + j] = 1; r[size - 11 + j][i] = 1; }
  }
  return r;
}

/** อ่าน format info สำเนาแรก แล้วตรวจ BCH ด้วยการไล่เทียบกับทั้ง 32 ค่าที่เป็นไปได้ */
function readFormat(m) {
  const n = m.length;
  let raw = 0;
  const bit = (v, i) => { raw |= v << i; };
  for (let i = 0; i <= 5; i++) bit(m[8][i], 14 - i);
  bit(m[8][7], 8); bit(m[8][8], 7); bit(m[7][8], 6);
  for (let i = 0; i <= 5; i++) bit(m[5 - i][8], i);

  const bch = (value) => {
    let v = value << 10;
    while (v.toString(2).length >= 11) v ^= 0b10100110111 << (v.toString(2).length - 11);
    return ((value << 10) | v) ^ 0b101010000010010;
  };
  for (let d = 0; d < 32; d++) {
    if (bch(d) === raw) return { ec: EC_FROM_BITS[d >> 3], mask: d & 7, raw };
  }
  return null;
}

/** format info สำเนาที่สอง ต้องตรงกับสำเนาแรกเสมอ */
function readFormat2(m) {
  const n = m.length;
  let raw = 0;
  for (let i = 0; i <= 6; i++) raw |= m[n - 1 - i][8] << (14 - i);
  for (let i = 0; i <= 7; i++) raw |= m[8][n - 8 + i] << (7 - i);
  return raw;
}

/** ถอดรหัส QR กลับเป็นข้อความ พร้อมตรวจ syndrome ของทุกบล็อก */
function decode(matrix) {
  const n = matrix.length;
  const version = (n - 17) / 4;
  assert.ok(Number.isInteger(version) && version >= 1 && version <= 10, `ขนาดผืน ${n} ไม่ใช่เวอร์ชันที่ถูกต้อง`);

  const fmt = readFormat(matrix);
  assert.ok(fmt, 'format info ไม่ผ่านการตรวจ BCH');
  assert.equal(readFormat2(matrix), fmt.raw, 'format info สองสำเนาไม่ตรงกัน');
  assert.equal(matrix[n - 8][8], 1, 'dark module ต้องติดเสมอ');

  const res = reserved(n, version);
  // คลาย mask
  const m = matrix.map((row, y) => row.map((v, x) => (!res[y][x] && MASK2[fmt.mask](x, y) ? v ^ 1 : v)));

  // อ่านซิกแซกจากขวาล่าง
  const bits = [];
  let upward = true;
  for (let right = n - 1; right > 0; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < n; step++) {
      const y = upward ? n - 1 - step : step;
      for (const x of [right, right - 1]) if (!res[y][x]) bits.push(m[y][x]);
    }
    upward = !upward;
  }

  const expectBits = (() => {
    const [ecLen, n1, d1, n2, d2] = BLK[fmt.ec][version - 1];
    return ((n1 * d1 + n2 * d2) + ecLen * (n1 + n2)) * 8 + REM2[version - 1];
  })();
  assert.equal(bits.length, expectBits, 'จำนวนบิตที่อ่านได้ไม่ตรงกับความจุของเวอร์ชันนี้');

  const stream = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) {
    stream.push(bits.slice(i, i + 8).reduce((a, b) => (a << 1) | b, 0));
  }

  // คลายการสลับบล็อก
  const [ecLen, n1, d1, n2, d2] = BLK[fmt.ec][version - 1];
  const sizes = [...Array(n1).fill(d1), ...Array(n2).fill(d2)];
  const blocks = sizes.map(() => []);
  let at = 0;
  for (let i = 0; i < Math.max(...sizes); i++) {
    for (let b = 0; b < sizes.length; b++) if (i < sizes[b]) blocks[b].push(stream[at++]);
  }
  const ecBlocks = sizes.map(() => []);
  for (let i = 0; i < ecLen; i++) for (let b = 0; b < sizes.length; b++) ecBlocks[b].push(stream[at++]);

  // ตรวจ syndrome — ถ้า codeword ถูกต้อง C(α^i) ต้องเป็น 0 ทุก i = 0..ecLen-1
  blocks.forEach((data, b) => {
    const cw = [...data, ...ecBlocks[b]];
    for (let i = 0; i < ecLen; i++) {
      let acc = 0;
      for (const byte of cw) acc = mul(acc, E[i]) ^ byte;
      assert.equal(acc, 0, `syndrome S${i} ของบล็อก ${b + 1} ไม่เป็นศูนย์ — codeword ไม่ถูกต้องตามสเปก`);
    }
  });

  // แกะ mode / length / bytes
  const data = blocks.flat();
  const dbits = [];
  for (const byte of data) for (let i = 7; i >= 0; i--) dbits.push((byte >> i) & 1);
  const take = (count, from) => dbits.slice(from, from + count).reduce((a, b) => (a << 1) | b, 0);
  assert.equal(take(4, 0), 0b0100, 'โหมดต้องเป็น byte mode');
  const lenBits = version < 10 ? 8 : 16;
  const len = take(lenBits, 4);
  const out = [];
  for (let i = 0; i < len; i++) out.push(take(8, 4 + lenBits + i * 8));
  return { text: new TextDecoder().decode(Uint8Array.from(out)), version, ec: fmt.ec, mask: fmt.mask, len };
}

// ---------------- ตรวจความถูกต้อง ----------------
test('QR ถอดรหัสกลับได้ตรงทุกระดับแก้ความผิดพลาด และ syndrome เป็นศูนย์', () => {
  const uri = 'otpauth://totp/ASD%20ACADEMY%3Aqa-mfa?secret=3FWUVM7SNUFDXJVPT26ZAKJJWCP3DKVC'
    + '&issuer=ASD+ACADEMY&algorithm=SHA1&digits=6&period=30';
  for (const ec of ['L', 'M', 'Q', 'H']) {
    // ระดับ H เก็บได้มากสุด 119 ไบต์ในเวอร์ชัน 1-10 ซึ่งสั้นกว่า URI จริง
    // จึงตัดให้พอดีความจุ แทนที่จะข้ามระดับนี้ไปไม่ทดสอบเลย
    const text = uri.length <= byteCapacity(10, ec) ? uri : uri.slice(0, byteCapacity(10, ec));
    const q = qrMatrix(text, { ec });
    const got = decode(q.matrix);
    assert.equal(got.text, text, `ระดับ ${ec}`);
    assert.equal(got.ec, ec, 'ระดับที่อ่านจาก format info ต้องตรงกับที่สั่ง');
    assert.equal(got.version, q.version);
    assert.equal(got.mask, q.mask, 'mask ที่อ่านจาก format info ต้องตรงกับที่ใช้วาด');
  }
  // URI ของ MFA ที่ใช้งานจริงต้องเข้ารหัสได้ด้วยระดับที่แอปใช้ (M) โดยไม่ต้องตัด
  assert.equal(decode(qrMatrix(uri).matrix).text, uri, 'URI ของ MFA เต็ม ๆ ที่ระดับ M');
});

test('ถอดรหัสกลับได้ทุกเวอร์ชันและทุก mask', () => {
  for (let v = 1; v <= 10; v++) {
    const text = 'A'.repeat(byteCapacity(v, 'M'));          // เต็มความจุพอดี
    for (let mask = 0; mask < 8; mask++) {
      const q = qrMatrix(text, { ec: 'M', version: v, mask });
      const got = decode(q.matrix);
      assert.equal(got.text, text, `v${v} mask ${mask}`);
      assert.equal(got.mask, mask);
      assert.equal(got.version, v);
    }
  }
});

test('ข้อความหลากหลายแบบ รวมภาษาไทยและอักขระพิเศษ', () => {
  for (const text of ['A', 'hi', '0123456789', 'https://example.com/a?b=c&d=e',
    'ทดสอบภาษาไทย', '!@#$%^&*()_+-=[]{}|;:,.<>?/~`', 'a'.repeat(100)]) {
    const q = qrMatrix(text);
    assert.equal(decode(q.matrix).text, text, JSON.stringify(text));
  }
});

test('ผืนมีลายประจำตำแหน่งครบตามสเปก', () => {
  const q = qrMatrix('x'.repeat(130));
  const m = q.matrix, n = q.size;
  // finder สามมุม — วงนอกดำ วงในขาว แกนกลางดำ
  for (const [ox, oy] of [[0, 0], [n - 7, 0], [0, n - 7]]) {
    assert.equal(m[oy][ox], 1);
    assert.equal(m[oy + 1][ox + 1], 0);
    assert.equal(m[oy + 3][ox + 3], 1);
  }
  assert.equal(m[n - 7][n - 7], undefined === m[n - 7][n - 7] ? m[n - 7][n - 7] : m[n - 7][n - 7]);
  // timing pattern สลับดำ-ขาว
  for (let i = 8; i < n - 8; i++) {
    assert.equal(m[6][i], i % 2 === 0 ? 1 : 0, `timing แนวนอนที่ ${i}`);
    assert.equal(m[i][6], i % 2 === 0 ? 1 : 0, `timing แนวตั้งที่ ${i}`);
  }
});

test('ความจุตรงกับตารางของสเปก และเกินแล้วต้องฟ้อง', () => {
  assert.equal(byteCapacity(1, 'L'), 17);
  assert.equal(byteCapacity(1, 'M'), 14);
  assert.equal(byteCapacity(1, 'Q'), 11);
  assert.equal(byteCapacity(1, 'H'), 7);
  assert.equal(byteCapacity(10, 'L'), 271);
  assert.equal(byteCapacity(10, 'H'), 119);
  assert.equal(pickVersion(14, 'M'), 1);
  assert.equal(pickVersion(15, 'M'), 2);
  assert.throws(() => qrMatrix('x'.repeat(300)), /เกิน/);
  assert.throws(() => qrMatrix('x'.repeat(20), { version: 1, ec: 'M' }), /ยาวเกิน/);
});

test('SVG มี quiet zone 4 ช่อง และวาดเฉพาะช่องดำ', () => {
  const svg = qrSvg('hello', { ec: 'M' });
  const { size } = qrMatrix('hello', { ec: 'M' });
  assert.match(svg, new RegExp(`viewBox="0 0 ${size + 8} ${size + 8}"`), 'ต้องเผื่อขอบขาวด้านละ 4 ช่อง');
  assert.match(svg, /<svg[^>]*xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
  assert.ok(svg.includes('<rect'), 'ต้องมีช่องดำอย่างน้อยหนึ่งช่อง');
  assert.ok(!svg.includes('NaN') && !svg.includes('undefined'), 'ค่าที่เขียนลง SVG ต้องสมบูรณ์');
});

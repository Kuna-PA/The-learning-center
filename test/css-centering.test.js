// ============================================================
//  กันของที่ "ตั้งใจวางกลาง" หลุดออกจากกลางเพราะ margin shorthand
//
//  ที่มา: หัวเรื่องบนหน้าลงทะเบียน MFA เลื่อนไปทางซ้าย 20px
//  ต้นเหตุคือ .login-card > * ตั้ง margin-left/right:auto ไว้ให้ลูกทุกตัววางกลาง
//  แล้วกฎ .login-card h1 เขียน margin:0 0 18px ทับ ซึ่ง shorthand ตัวนี้
//  ตั้ง margin ซ้ายขวาเป็น 0 ไปด้วย โดยที่คนเขียนตั้งใจจะแก้แค่ระยะล่าง
//
//  เป็นบั๊กที่มองจากโค้ดไม่เห็น ต้องเปิดหน้าเว็บแล้ววัดถึงจะรู้
//  ไฟล์นี้จึงอ่าน CSS ตรง ๆ: หา "กล่องที่วางลูกไว้กลาง" ทุกกล่องในสไตล์ชีต
//  แล้วตรวจว่าไม่มีกฎไหนของลูกไปล้าง auto ทิ้ง
// ============================================================
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const css = readFileSync(join(ROOT, 'css', 'style.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

/** แยกกฎทั้งหมดออกมาเป็น {selector, body} รวมถึงกฎที่อยู่ใน @media ด้วย */
function rules(text) {
  const out = [];
  let i = 0;
  while (i < text.length) {
    const open = text.indexOf('{', i);
    if (open < 0) break;
    const sel = text.slice(i, open).trim();
    // หาปีกกาปิดที่คู่กัน เพราะ @media ซ้อนอีกชั้น
    let depth = 1, j = open + 1;
    while (j < text.length && depth) { if (text[j] === '{') depth++; else if (text[j] === '}') depth--; j++; }
    const body = text.slice(open + 1, j - 1);
    if (sel.startsWith('@')) out.push(...rules(body));        // ลงไปเก็บกฎข้างใน @media
    else if (sel && !sel.startsWith('@')) out.push({ sel, body });
    i = j;
  }
  return out;
}

/** margin ซ้าย/ขวาที่กฎนี้ "ตั้งจริง" หลังรวม shorthand กับ longhand ตามลำดับที่เขียน */
function sideMargins(body) {
  let left = null, right = null;
  for (const decl of body.split(';')) {
    const m = decl.match(/^\s*(margin(?:-left|-right)?)\s*:\s*([^;]+)$/i);
    if (!m) continue;
    const prop = m[1].toLowerCase();
    const val = m[2].trim().replace(/\s*!important$/i, '');
    if (prop === 'margin-left') { left = val; continue; }
    if (prop === 'margin-right') { right = val; continue; }
    const p = val.split(/\s+/);
    if (p.length === 1) { left = right = p[0]; }
    else if (p.length === 2) { left = right = p[1]; }
    else if (p.length === 3) { left = right = p[1]; }
    else if (p.length >= 4) { right = p[1]; left = p[3]; }
  }
  return { left, right };
}

const ALL = rules(css);

/** กล่องที่ประกาศว่า "ลูกทุกตัวของฉันวางกลาง" — เช่น .login-card > * {margin-left:auto;margin-right:auto} */
const centeringBoxes = ALL
  .filter(r => /^[^,]+\s>?\s*\*$/.test(r.sel))
  .filter(r => { const s = sideMargins(r.body); return s.left === 'auto' && s.right === 'auto'; })
  .map(r => ({ prefix: r.sel.replace(/\s*>?\s*\*$/, '').trim(), sel: r.sel }));

test('มีกล่องที่ตั้งให้ลูกวางกลางอยู่จริงในสไตล์ชีต', () => {
  assert.ok(centeringBoxes.length >= 1,
    'หาไม่เจอแม้แต่กล่องเดียว — ถ้าโครงเปลี่ยนไปแล้ว ต้องแก้เทสต์นี้ให้ตามทัน ไม่ใช่ปล่อยให้ผ่านเปล่า ๆ');
});

for (const box of centeringBoxes) {
  test(`ลูกของ ${box.prefix} ต้องไม่มีกฎไหนล้าง margin auto ทิ้ง`, () => {
    const bad = [];
    for (const r of ALL) {
      if (r.sel === box.sel) continue;
      // เอาเฉพาะกฎที่เจาะจงลูกของกล่องนี้ เช่น .login-card h1 หรือ .login-card.wide .sub
      for (const one of r.sel.split(',').map(x => x.trim())) {
        if (!one.startsWith(box.prefix)) continue;
        const rest = one.slice(box.prefix.length);
        if (!/^[.#:\w[]*\s+\S/.test(rest) && !/^\s*>\s*\S/.test(rest)) continue;   // ต้องมีส่วนของลูกต่อท้าย
        if (/\*\s*$/.test(one)) continue;
        const s = sideMargins(r.body);
        for (const [side, v] of [['ซ้าย', s.left], ['ขวา', s.right]]) {
          if (v !== null && v !== 'auto') bad.push(`${one}  →  margin ${side} = ${v}`);
        }
      }
    }
    assert.deepEqual(bad, [],
      `กฎพวกนี้ตั้ง margin ซ้าย/ขวาเป็นค่าตายตัว จึงไปล้าง auto ของ "${box.sel}" ทิ้ง\n`
      + 'ผลคือของที่ควรอยู่กลางจะเลื่อนไปชิดขอบ ทั้งที่ดูจากโค้ดแล้วเหมือนไม่ได้แตะเรื่องตำแหน่งเลย\n'
      + 'แก้โดยเขียน margin เป็น auto ที่ซ้ายขวา เช่น margin:0 auto 18px หรือใช้ margin-bottom ตัวเดียว');
  });
}

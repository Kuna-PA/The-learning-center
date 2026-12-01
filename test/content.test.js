// ============================================================
//  เนื้อหาต้องถูกโครงเสมอ — บทเรียน ข้อสอบ Lab
//  จับของที่ผิดตั้งแต่ตอน commit ไม่ใช่ตอนผู้เรียนกดเข้าไปเจอ
// ============================================================
import test from 'node:test';
import assert from 'node:assert/strict';
import { validateContent, contentStats, commandHeads } from './helpers/validate-content.js';
import { TRACKS, ALL_LABS, labById } from '../data/tracks/index.js';
import { LEVELS } from '../data/levels.js';
import { LAB_CMD_TITLE } from '../data/tracks/lab-commands.js';
import { levelArt } from '../data/level-art.js';
import { XP_TIERS, XP_RATE, maxXp, tierOf, tierProgress } from '../data/xp.js';

test('เนื้อหาทั้งระบบผ่านการตรวจโครงสร้าง', () => {
  assert.deepEqual(validateContent(), []);
});

test('ตัวเลขเนื้อหายังอยู่ในระดับที่ควรเป็น (กัน import หลุดทั้งไฟล์)', () => {
  const s = contentStats();
  assert.ok(s.tracks >= 6, `เหลือ ${s.tracks} หัวข้อ`);
  assert.ok(s.quiz >= 900, `เหลือข้อสอบ ${s.quiz} ข้อ`);
  assert.ok(s.labs >= 130, `เหลือ lab ${s.labs} ชุด`);
  assert.ok(s.survival >= 25, `เหลือเหตุการณ์เอาชีวิตรอด ${s.survival} ชุด`);
  console.log('   ' + JSON.stringify(s));
});

test('ทุก lab หาเจอด้วย labById (router ใช้เส้นทางนี้)', () => {
  for (const l of ALL_LABS) assert.ok(labById(l.track, l.id), `หา ${l.track}/${l.id} ไม่เจอ`);
});

test('ทุกระดับที่หัวข้อใช้ ต้องมีนิยามใน data/levels.js', () => {
  const known = new Set(LEVELS.map(l => l.n));
  for (const t of TRACKS) {
    for (const lv of Object.keys(t.levels).map(Number)) {
      // Cisco/Linux มี 6 ระดับ ส่วน LEVELS นิยามไว้ 5 — ระดับที่เกินต้องเป็นระดับสุดท้ายเท่านั้น
      if (!known.has(lv)) assert.equal(lv, Math.max(...Object.keys(t.levels).map(Number)),
        `${t.id} มีระดับ ${lv} ที่ไม่มีนิยามและไม่ใช่ระดับสุดท้าย`);
    }
  }
});

test('ข้อสอบมีมากพอให้สุ่มแล้วไม่ซ้ำเดิมทุกครั้ง', () => {
  const thin = [];
  for (const t of TRACKS) {
    for (const [lv, d] of Object.entries(t.levels)) {
      if ((d.quiz || []).length < 8) thin.push(`${t.id} L${lv}: ${(d.quiz || []).length} ข้อ`);
    }
  }
  assert.deepEqual(thin, [], 'ระดับที่มีข้อสอบน้อยกว่า 8 ข้อจะออกซ้ำเดิมทุกครั้ง');
});

// ---- โลโก้ · ตัวจูล่ง · ไอคอนของหัวข้อ ----
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

test('ทุกหัวข้อมีทั้งไอคอน SVG และ emoji สำรองสำหรับ dropdown', () => {
  for (const t of TRACKS) {
    assert.match(t.icon, /^<svg /, `${t.id}: icon ต้องเป็น SVG`);
    assert.match(t.icon, /class="ic"/, `${t.id}: SVG ต้องมีคลาส .ic ไม่งั้นขนาดจะไม่ตามที่วาง`);
    assert.ok(t.emoji && t.emoji.length <= 4, `${t.id}: ต้องมี emoji สำรอง (ใช้ใน <option>)`);
  }
});

test('ไฟล์รูปที่หน้าเว็บอ้างถึง มีอยู่จริงทุกไฟล์', () => {
  const files = ['index.html', 'sw.js', 'manifest.webmanifest', 'css/style.css',
    ...readdirSync(join(ROOT, 'js')).filter(f => f.endsWith('.js')).map(f => join('js', f)),
    join('js', 'julong.js')];
  const missing = [];
  for (const f of files) {
    const src = readFileSync(join(ROOT, f), 'utf8');
    for (const m of src.matchAll(/["'(](?:\.\/)?((?:assets\/)?[\w-]+\.(?:png|jpg|svg|webp))["')]/g)) {
      if (!existsSync(join(ROOT, m[1]))) missing.push(`${f} → ${m[1]}`);
    }
  }
  assert.deepEqual(missing, []);
});

/**
 * README โฆษณาตัวเลขเนื้อหาไว้ในตาราง "ภาพรวมเนื้อหา"
 * ถ้าเพิ่มข้อสอบหรือ Lab แล้วลืมแก้ README ตัวเลขจะเพี้ยนเงียบ ๆ จนไม่มีใครรู้
 * — เคยเพี้ยนมาแล้วจริง (เขียน 1,017 ข้อ ทั้งที่มี 1,025)
 * เทสต์นี้อ่านเลขจาก README มาเทียบกับของจริง แล้วบอกเลยว่าควรเป็นเท่าไร
 */
test('ตัวเลขในตาราง "ภาพรวมเนื้อหา" ของ README ตรงกับเนื้อหาจริง', () => {
  const md = readFileSync(join(ROOT, 'README.md'), 'utf8');
  const s = contentStats();
  const num = (label, re) => {
    const m = md.match(re);
    assert.ok(m, `หาบรรทัด "${label}" ใน README ไม่เจอ — ถ้าแก้หัวตารางแล้ว ต้องแก้ regex ในเทสต์นี้ด้วย`);
    return Number(m[1].replace(/,/g, ''));
  };
  const checks = [
    ['หัวข้อ', /\| Learning Path \(หัวข้อ\) \| \*\*([\d,]+)\*\*/, s.tracks],
    ['ข้อสอบ', /\| ข้อสอบ \| \*\*([\d,]+) ข้อ\*\*/, s.quiz],
    ['จำนวนชุดข้อสอบ', /\| ข้อสอบ \| \*\*[\d,]+ ข้อ\*\* \(([\d,]+) ชุด\)/, s.levels],
    ['Lab', /\| Lab ปกติ \| \*\*([\d,]+) ชุด/, s.labs],
    ['ขั้นตอนของ Lab', /\| Lab ปกติ \| \*\*[\d,]+ ชุด \/ ([\d,]+) ขั้นตอน/, s.labTasks],
    ['เหตุการณ์เอาชีวิตรอด', /\| Lab หมวดเอาชีวิตรอด \| \*\*([\d,]+) เหตุการณ์/, s.survival],
    ['ขั้นตอนเอาชีวิตรอด', /\| Lab หมวดเอาชีวิตรอด \| \*\*[\d,]+ เหตุการณ์ \/ ([\d,]+) ขั้นตอน/, s.survivalTasks],
  ];
  const wrong = checks
    .map(([label, re, real]) => ({ label, inReadme: num(label, re), real }))
    .filter(c => c.inReadme !== c.real);
  assert.deepEqual(wrong, [],
    'README ไม่ตรงกับเนื้อหาจริง — แก้ตัวเลขในตาราง "ภาพรวมเนื้อหา" ให้ตรงกับคอลัมน์ real');
});

/** จำนวน Lab ที่เป็นหน้าจอ GUI ก็โฆษณาไว้ใน README เหมือนกัน */
test('จำนวน Lab แบบหน้าจอ GUI ใน README ตรงกับของจริง', () => {
  const md = readFileSync(join(ROOT, 'README.md'), 'utf8');
  const m = md.match(/ในนั้นเป็น Lab หน้าจอ GUI ([\d,]+) ชุด/);
  assert.ok(m, 'หาจำนวน Lab GUI ใน README ไม่เจอ');
  const real = ALL_LABS.filter(l => l.device === 'windows-gui').length;
  assert.equal(Number(m[1].replace(/,/g, '')), real, `ของจริงมี Lab GUI ${real} ชุด`);
});

// ============================================================
//  Lab ต้องทำตามบทเรียนได้จริง
//
//  ผู้เรียนรายงานเข้ามาว่า "เรียนจบ Network บท 3 แล้ว แต่ตอนทำ Lab ไม่มีสอน
//  คำสั่ง add ip บน Windows เลย ทำให้ไปต่อไม่ได้" — เทสต์ชุดนี้คือสิ่งที่กันเรื่องนั้น
//  validateContent() ตรวจทั้งระบบอยู่แล้ว ส่วนตรงนี้ปักหมุดเคสที่ถูกรายงานไว้โดยเฉพาะ
//  จะได้รู้ทันทีถ้าวันหนึ่งมีคนลบเนื้อหาส่วนนี้ทิ้ง
// ============================================================
const lessonsUpTo = (trackId, level) => {
  const t = TRACKS.find(x => x.id === trackId);
  return Object.keys(t.levels).map(Number).filter(n => n <= level)
    .flatMap(n => t.levels[n].sections)
    .map(s => `${s.t} ${s.h}`).join(' ').toLowerCase();
};

test('commandHeads อ่านชื่อคำสั่งออกถูก แม้ hint จะมี sudo หรือหลายคำสั่งต่อกัน', () => {
  assert.deepEqual(commandHeads('ipconfig /all'), ['ipconfig']);
  assert.deepEqual(commandHeads('sudo ip addr add 192.168.10.65/26 dev ens33'), ['ip']);
  assert.deepEqual(commandHeads('configure terminal → interface FastEthernet0/1'), ['configure', 'interface']);
  assert.deepEqual(commandHeads('end → write memory'), ['end', 'write']);
  assert.deepEqual(commandHeads('<code>/system identity set name=X</code>'), ['/system']);
  assert.deepEqual(commandHeads('do show vlan'), ['show']);
  assert.deepEqual(commandHeads('192.168.1.1'), [], 'ค่าที่ไม่ใช่คำสั่งต้องไม่ถูกนับ');
});

test('เคสที่ถูกรายงาน: Network ระดับ 3 ต้องสอนวิธีตั้ง IP จริงทั้ง Windows และ Linux', () => {
  const text = lessonsUpTo('network', 3);
  for (const cmd of [
    'netsh interface ip set address',      // ตั้ง IP/mask/gateway บน Windows
    'netsh interface ip set dns',          // ตั้ง DNS บน Windows
    'netsh interface ipv6 add address',    // ตั้ง IPv6 บน Windows
    'route add',                           // static route บน Windows
    'ip addr add',                         // ตั้ง IP บน Linux
    'ip route add',                        // static route บน Linux
  ]) {
    assert.ok(text.includes(cmd.toLowerCase()),
      `บทเรียน Network ระดับ 1-3 ไม่มี "${cmd}" ทั้งที่ Lab ระดับ 3 บังคับให้พิมพ์`);
  }
});

test('ทุก Lab ที่ใช้คำสั่ง มีบทเรียนรองรับครบ — ไม่มีใครต้องเดาเอาเอง', () => {
  const problems = validateContent().filter(p => p.includes('บังคับให้พิมพ์'));
  assert.deepEqual(problems, []);
});

test('ตารางสรุปคำสั่งอยู่ท้ายบทเสมอ — ผู้เรียนต้องอ่านเนื้อหาก่อนจึงเจอ', () => {
  let found = 0;
  for (const t of TRACKS) {
    for (const lv of Object.keys(t.levels)) {
      const secs = t.levels[lv].sections;
      const i = secs.findIndex(s => s.t === LAB_CMD_TITLE);
      if (i === -1) continue;
      found++;
      assert.equal(i, secs.length - 1, `${t.id} L${lv}: ตารางสรุปคำสั่งไม่ได้อยู่ท้ายสุด`);
      assert.ok(secs.length > 1, `${t.id} L${lv}: มีแต่ตารางคำสั่ง ไม่มีเนื้อหา`);
    }
  }
  assert.ok(found >= 15, `มีตารางสรุปคำสั่งแค่ ${found} ระดับ — น้อยผิดปกติ`);
});

/**
 * ภาพประจำระดับถูกอ้างด้วย path ที่ประกอบจากตัวเลขระดับ (assets/levels/lvN.png)
 * การค้นด้วย regex ในเทสต์ด้านบนจึงหาไม่เจอ — ถ้าไฟล์หาย การ์ดบทเรียนจะโบ๋
 * โดยไม่มีอะไรฟ้อง ต้องเช็คตรง ๆ ว่ามีครบทุกระดับที่หัวข้อไหนก็ตามใช้อยู่
 */
test('ภาพประจำระดับมีไฟล์ครบทุกระดับที่ใช้จริง', () => {
  const used = [...new Set(TRACKS.flatMap(t => Object.keys(t.levels).map(Number)))].sort();
  const missing = [];
  for (const n of used) {
    const html = levelArt(n);
    const m = html.match(/src="([^"]+)"/);
    assert.ok(m, `ระดับ ${n}: levelArt() ไม่คืน <img src>`);
    if (!existsSync(join(ROOT, m[1]))) missing.push(`ระดับ ${n} → ${m[1]}`);
  }
  assert.deepEqual(missing, [], 'รันใหม่ด้วย node scripts/make-level-art.mjs');
});

test('levelArt รับระดับที่ยังไม่มีภาพได้ โดยไม่คืนค่าว่าง', () => {
  for (const n of [0, 7, 99, null, undefined, 'x']) {
    assert.match(levelArt(n), /<img class="lv-art" src="assets\/levels\/lv\d\.png"/,
      `levelArt(${n}) ต้องยังคืนภาพสำรอง ไม่ใช่ปล่อยการ์ดโบ๋`);
  }
});

// ============================================================
//  เกณฑ์ RANK ต้องสมดุลกับปริมาณเนื้อหาเสมอ
//
//  เดิมเกณฑ์เป็นเลขตายตัวที่คิดไว้ตอนเนื้อหาให้ XP ได้ราว 13,200
//  พอเพิ่ม Lab กับข้อสอบจนได้ถึง ~19,000 เกณฑ์เดิมก็เตี้ยเกินไป — เรียนจบ
//  หัวข้อเดียวไต่ได้หลายขั้น และจบ 4 หัวข้อก็ตัน Expert ทั้งที่เหลืออีกครึ่งเว็บ
//  (ผู้เรียนถามเข้ามาตรง ๆ ว่า "เป็น Expert แล้วจะเก็บอะไรต่อ")
//  ตอนนี้คิดจากเนื้อหาจริง เทสต์ชุดนี้กันไม่ให้มันเพี้ยนอีก
// ============================================================
test('เพดาน XP ตรงกับสูตรที่ store.js จ่ายจริง', () => {
  const s = contentStats();
  const expected = s.levels * (XP_RATE.read + XP_RATE.quizBest + XP_RATE.quizPass)
    + (s.labs + s.survival) * XP_RATE.lab
    + XP_RATE.finalPass + XP_RATE.finalBest;
  assert.equal(maxXp(), expected);
  console.log(`   เพดาน XP = ${maxXp().toLocaleString('en-US')}`);
});

test('เกณฑ์ RANK มีครบทุกขั้น เรียงจากน้อยไปมาก และขั้นแรกเริ่มที่ 0', () => {
  assert.equal(XP_TIERS.length, LEVELS.length,
    'จำนวนเกณฑ์ต้องเท่ากับจำนวนระดับใน data/levels.js ไม่งั้นจะมีระดับที่ไต่ไปไม่ถึง');
  assert.equal(XP_TIERS[0], 0);
  for (let i = 1; i < XP_TIERS.length; i++) {
    assert.ok(XP_TIERS[i] > XP_TIERS[i - 1], `เกณฑ์ขั้น ${i + 1} ไม่ได้มากกว่าขั้นก่อนหน้า`);
  }
  assert.ok(XP_TIERS.at(-1) < maxXp(),
    'ขั้นสูงสุดต้องไต่ถึงได้จริง — ตั้งไว้สูงกว่าเพดาน XP ก็ไม่มีใครได้');
});

test('ขั้นสูงสุดต้องกวาดเกือบทั้งเว็บ ไม่ใช่จบไม่กี่หัวข้อก็ตัน', () => {
  const ceiling = maxXp();
  assert.ok(XP_TIERS.at(-1) / ceiling >= 0.8,
    `ขั้นสูงสุดอยู่ที่ ${Math.round(XP_TIERS.at(-1) / ceiling * 100)}% ของ XP ทั้งหมด — ต่ำเกินไป`);
  // เรียนจบหัวข้อที่ให้ XP เยอะที่สุดหัวข้อเดียว ต้องไม่กระโดดเกินหนึ่งขั้น
  const best = Math.max(...TRACKS.map((t) => {
    const lv = Object.keys(t.levels).length;
    const labs = ALL_LABS.filter(l => l.track === t.id).length;
    return lv * (XP_RATE.read + XP_RATE.quizBest + XP_RATE.quizPass) + labs * XP_RATE.lab;
  }));
  assert.ok(tierOf(best) <= 2,
    `จบหัวข้อเดียวได้ ${best} XP แล้วขึ้นไปถึง RANK ${tierOf(best)} — เร็วเกินไป`);
});

test('tierProgress บอกขั้น ความคืบหน้า และจุดที่ตันได้ถูก', () => {
  assert.equal(tierProgress(0).t, 1);
  assert.equal(tierProgress(0).pct, 0);
  assert.equal(tierProgress(XP_TIERS[1] - 1).t, 1, 'ขาดอีกแต้มเดียวต้องยังไม่ขึ้นขั้น');
  assert.equal(tierProgress(XP_TIERS[1]).t, 2, 'ถึงเกณฑ์พอดีต้องขึ้นขั้น');
  const top = tierProgress(XP_TIERS.at(-1));
  assert.equal(top.t, XP_TIERS.length);
  assert.equal(top.max, true, 'ขั้นสูงสุดต้องบอกว่าตันแล้ว');
  assert.equal(top.pct, 100);
  assert.equal(tierProgress(maxXp() * 10).t, XP_TIERS.length, 'XP เกินเพดานต้องไม่ทะลุขั้น');
});

// ============================================================
//  ซอร์สต้องไม่มีอักขระควบคุมหลุดเข้ามา
//
//  โดนมาแล้วสามรอบ: เขียนไฟล์ผ่าน shell แล้ว \b ในสตริงกลายเป็นอักขระ
//  backspace จริง ๆ (0x08) ติดอยู่ในโค้ด เช่น /^Up\b/ กลายเป็น /^Up<BS>/
//  ซึ่งคอมไพล์ผ่าน รันได้ ไม่มี error แต่ไม่เคยแมตช์อะไรเลย
//  มองด้วยตาไม่เห็น ต้องให้เครื่องตรวจให้
// ============================================================
test('ไฟล์ซอร์สต้องไม่มีอักขระควบคุมแปลกปลอม', () => {
  const dirs = ['js', 'server', 'data', 'test', 'scripts', 'css'];
  const bad = [];
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, e.name);
      if (e.isDirectory()) { walk(full); continue; }
      if (!/\.(js|mjs|css|json|html)$/.test(e.name)) continue;
      const text = readFileSync(full, 'utf8');
      // อนุญาตเฉพาะ tab กับ newline — ที่เหลือคืออุบัติเหตุ
      const m = text.match(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/);
      if (m) {
        const at = text.slice(0, text.indexOf(m[0])).split('\n').length;
        bad.push(`${full}:${at} เจออักขระรหัส 0x${m[0].charCodeAt(0).toString(16).padStart(2, '0')}`);
      }
    }
  };
  for (const d of dirs) walk(join(ROOT, d));
  assert.deepEqual(bad, [], 'อักขระควบคุมในซอร์สมักมาจาก \b หรือ \0 ที่หลุดตอนเขียนไฟล์ผ่าน shell');
});

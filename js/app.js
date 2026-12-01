import { TRACKS, trackById, ALL_LABS, labById } from '../data/tracks/index.js';
import { SURVIVAL_LABS, severityLabel, difficultyLabel } from '../data/labs/survival.js';
import { LEVELS, levelOf, PASS_SCORE } from '../data/levels.js';
import { store, tierProgress, XP_TIERS, maxXp, setStoreUser, progressOf, clearProgressOf, setUnlockAllOf } from './store.js';
import { auth } from './auth.js';
import { createTerminal } from './terminal.js';
import { createWindowsGui } from './gui/windows-gui.js';
import { normCmd } from './devices/util.js';
import { DEVICE_LABELS, DEVICE_SHORT, DEVICE_ICONS } from './devices/index.js';
import { createJulong } from './julong.js';
import { createLabTimer, parseDuration, formatClock } from './timer.js';
import { registerServiceWorker } from './pwa.js';
import { overview, summarise, toCsv } from './admin-stats.js';
import { customContent, loadCustomContent, saveCustomContent } from './content.js';
import { blankCustom, RULE_KINDS, MAX_IMAGE_BYTES, imageBytes } from '../data/custom.js';
import { levelArt } from '../data/level-art.js';
import { qrSvg } from './qr.js';
import {
  FINAL_COUNT, FINAL_UNLOCK_SCORE, FINAL_PASS_SCORE,
  buildFinalSet, finalReadiness, blockersByTrack,
} from './final-exam.js';

const $ = s => document.querySelector(s);
const view = () => $('#view');

// บริบทหน้าปัจจุบัน — จูล่งใช้ตัดสินว่าจะช่วยแบบไหน (ทำ Lab / ทำข้อสอบ / ทั่วไป)
let julongCtx = { kind: 'home' };
let julong = null;                  // สร้างจริงตอนบูต — ประกาศไว้ก่อนเพราะ route() อ้างถึง
const setJulongCtx = (c) => { julongCtx = c; if (julong) julong.syncCtx(); };
const strip0 = s => String(s).replace(/<[^>]+>/g, '').trim();

const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const h = (html) => { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstElementChild; };

// ---------------- สุ่มข้อสอบ ----------------
/** สลับลำดับแบบ Fisher-Yates โดยไม่แตะ array ต้นฉบับ */
const shuffled = (arr) => {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};

/** สลับตัวเลือกภายในข้อ พร้อมย้ายเฉลยตามไปด้วย — กันการจำว่า "ข้อนี้ตอบ B" */
function shuffleOptions(q) {
  if (!Array.isArray(q.opts) || q.opts.length < 2) return { ...q };
  const idx = shuffled(q.opts.map((_, i) => i));       // idx[ตำแหน่งใหม่] = ตำแหน่งเดิม
  const remap = (old) => idx.indexOf(old);
  return {
    ...q,
    opts: idx.map(i => q.opts[i]),
    a: Array.isArray(q.a) ? q.a.map(remap).sort((x, y) => x - y) : remap(q.a),
  };
}

/** รหัสประจำข้อที่คงที่แม้ลำดับในไฟล์จะเปลี่ยน — คิดจากข้อความคำถาม */
function qid(q) {
  const s = String(q.q);
  let hv = 5381;
  for (let i = 0; i < s.length; i++) hv = ((hv * 33) ^ s.charCodeAt(i)) >>> 0;
  return hv.toString(36);
}

/**
 * จำนวนข้อที่ออกในหนึ่งครั้ง — ราว 70% ของคลัง แต่ไม่ต่ำกว่า 8 และไม่เกิน 15 ข้อ
 * เพดาน 15 ทำให้ยิ่งคลังใหญ่ยิ่งเดาไม่ถูก โดยข้อสอบไม่ยาวจนล้า
 * (คลัง 30 ข้อ ออก 15 ข้อ = จับคู่ได้ราว 155 ล้านชุด)
 */
const askCount = (poolSize) => (poolSize <= 8 ? poolSize : Math.min(15, Math.max(8, Math.round(poolSize * 0.7))));

/**
 * เลือกชุดข้อสอบของการทำหนึ่งครั้ง — ไม่ได้ออกครบทุกข้อ แต่หมุนเวียนไปเรื่อย ๆ
 *   1. ข้อที่เคยตอบผิดและยังไม่ได้แก้ตัว มาก่อนเสมอ (ผิดบ่อยยิ่งมาก่อน)
 *   2. เติมด้วยข้อที่ "ไม่ได้ออกครั้งที่แล้ว" เพื่อให้เวียนครบคลัง
 *   3. ที่เหลือค่อยหยิบจากข้อที่เพิ่งออกไป
 * จากนั้นสลับลำดับข้อและลำดับตัวเลือกอีกชั้น
 */
function makeQuizSet(trackId, level, pool) {
  const rec = store.quizOf(trackId, level) || {};
  const miss = rec.miss || {};
  const lastAsked = new Set(rec.lastAsked || []);
  const n = askCount(pool.length);

  // ข้อที่เคยผิดกินโควตาได้ไม่เกิน 60% — สอบตกยกชุดก็ยังต้องมีข้อใหม่ปนมาเสมอ
  const wrong = shuffled(pool.filter(q => miss[qid(q)] > 0))
    .sort((a, b) => (miss[qid(b)] || 0) - (miss[qid(a)] || 0))    // ผิดบ่อยมาก่อน
    .slice(0, Math.ceil(n * 0.6));
  const wrongIds = new Set(wrong.map(qid));
  const rest = pool.filter(q => !wrongIds.has(qid(q)));
  const fresh = shuffled(rest.filter(q => !lastAsked.has(qid(q))));
  const seen = shuffled(rest.filter(q => lastAsked.has(qid(q))));

  return shuffled([...wrong, ...fresh, ...seen].slice(0, n)).map(shuffleOptions);
}

function toast(msg, kind = '') {
  const t = h(`<div class="toast ${kind}">${msg}</div>`);
  $('#toast-wrap').appendChild(t);
  setTimeout(() => { t.style.opacity = '0'; t.style.transform = 'translateX(20px)'; t.style.transition = '.3s'; }, 3200);
  setTimeout(() => t.remove(), 3600);
}

// ---------------- ความยากแบบ TryHackMe ----------------
const DIFF = { 1: ['easy', 'EASY'], 2: ['easy', 'EASY'], 3: ['medium', 'MEDIUM'], 4: ['hard', 'HARD'], 5: ['insane', 'INSANE'], 6: ['insane', 'INSANE'] };
const diffPill = lv => { const [c, t] = DIFF[lv] || DIFF[1]; return `<span class="diff ${c}">${t}</span>`; };

/** วงแหวนเล็กไว้ใส่ในเหรียญมุมการ์ด — บอกความคืบหน้าโดยไม่กินที่เท่าแถบยาว */
function miniRing(pct) {
  const r = 14, C = 2 * Math.PI * r;
  return `<svg width="34" height="34" viewBox="0 0 34 34" aria-label="ความคืบหน้า ${pct}%">
    <circle cx="17" cy="17" r="${r}" fill="none" stroke="rgba(255,255,255,.16)" stroke-width="3"></circle>
    <circle cx="17" cy="17" r="${r}" fill="none" stroke="var(--lc)" stroke-width="3" stroke-linecap="round"
      stroke-dasharray="${C}" stroke-dashoffset="${C - C * pct / 100}" transform="rotate(-90 17 17)"></circle>
    <text x="17" y="20.5" text-anchor="middle" font-size="9.5" font-weight="700"
      fill="currentColor" font-family="var(--mono)">${pct}</text>
  </svg>`;
}

function ring(pct, size = 96, color = 'var(--acc)') {
  const r = size / 2 - 7, C = 2 * Math.PI * r;
  return `<div class="ring" style="width:${size}px;height:${size}px">
    <svg width="${size}" height="${size}">
      <circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="#212837" stroke-width="7"></circle>
      <circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="${color}" stroke-width="7"
        stroke-linecap="round" stroke-dasharray="${C}" stroke-dashoffset="${C - C * pct / 100}"></circle>
    </svg><div class="val">${pct}%</div></div>`;
}

// ---------------- progress ----------------
function levelUnlocked(trackId, level) {
  // admin เข้าได้ทุกระดับทุกเมนู — ต้องตรวจ/แก้เนื้อหาได้โดยไม่ต้องไล่สอบก่อน
  // (ใบประกาศยังต้องผ่านแบบทดสอบและ lab จริง ดู trackCertified)
  if (auth.isAdmin || store.all.unlockAll || +level === 1) return true;
  return !unlockNeeds(trackId, level).length;
}

/**
 * สิ่งที่ยังขาดก่อนจะปลดล็อกระดับนี้ — คืนเป็นข้อความพร้อมแสดง
 * ต้องผ่านแบบทดสอบระดับก่อนหน้า "และ" ทำ Lab ของระดับนั้นให้ครบ
 * (สอบผ่านอย่างเดียวแต่ไม่เคยลงมือทำ ยังไม่ถือว่าข้ามระดับได้)
 */
function unlockNeeds(trackId, level) {
  const prev = +level - 1;
  const t = trackById(trackId);
  if (!t || prev < 1) return [];
  const need = [];
  const q = store.quizOf(trackId, prev);
  if (!(q && q.passed)) need.push(`สอบระดับ ${prev} ให้ได้ ${PASS_SCORE}%`);
  const labs = (t.levels[prev] || {}).labs || [];
  const left = labs.filter(l => !(store.labOf(trackId, l.id) || {}).done).length;
  if (left) need.push(`ทำ Lab ระดับ ${prev} ให้ครบ (เหลือ ${left}/${labs.length} ชุด)`);
  return need;
}

/** ข้อความบอกเงื่อนไขที่ยังขาด ใช้ร่วมกันทุกที่ที่เด้งเตือน */
const unlockMsg = (trackId, level) => `ยังไม่ปลดล็อก — ต้อง${unlockNeeds(trackId, level).join(' และ ')}`;
function levelStatus(trackId, level) {
  const q = store.quizOf(trackId, level);
  const t = trackById(trackId);
  const labs = ((t.levels[level] || {}).labs || []);
  const labsDone = labs.filter(l => (store.labOf(trackId, l.id) || {}).done).length;
  return {
    read: store.isRead(trackId, level), quiz: q, passed: !!(q && q.passed),
    labsDone, labsTotal: labs.length, unlocked: levelUnlocked(trackId, level),
  };
}
function levelPct(trackId, level) {
  const s = levelStatus(trackId, level);
  // ระดับที่ไม่มี Lab (หัวข้อเชิงทฤษฎีล้วน) ต้องถ่วงน้ำหนักเฉพาะอ่าน+สอบ
  // ไม่งั้นจะค้างอยู่ที่ 70% ตลอดไปเพราะไม่มี Lab ให้ทำ
  if (!s.labsTotal) return (s.read ? 40 : 0) + (s.passed ? 60 : 0);
  let p = 0;
  if (s.read) p += 30;
  if (s.passed) p += 40;
  p += Math.round((s.labsDone / s.labsTotal) * 30);
  return Math.min(100, p);
}
/** หารด้วยจำนวนระดับที่หัวข้อนั้นมีจริง — บาง track มี 6 ระดับ ไม่ใช่ 5 ทุกอัน */
const trackPct = (id) => {
  const lv = Object.keys(trackById(id).levels);
  return lv.length ? Math.round(lv.reduce((a, l) => a + levelPct(id, +l), 0) / lv.length) : 0;
};
const overallPct = () => Math.round(TRACKS.reduce((a, t) => a + trackPct(t.id), 0) / TRACKS.length);

const survivalDone = () => SURVIVAL_LABS.filter(l => (store.labOf('survival', l.id) || {}).done).length;

/** ระดับที่หัวข้อนี้มีจริง — บาง track ยาวกว่า 5 ระดับ (เช่น CCNA ที่แบ่งตาม 6 domain) */
const levelsOf = id => Object.keys((trackById(id) || { levels: {} }).levels).map(Number).sort((a, b) => a - b);
const maxLevel = id => Math.max(...levelsOf(id), 1);
/** จำนวนระดับมากที่สุดในบรรดาทุกหัวข้อ — ใช้ทำหัวตารางที่ต้องครอบคลุมทุก track */
const widestLevels = () => LEVELS.filter(l => TRACKS.some(t => t.levels[l.n]));
/** จำนวนแบบทดสอบทั้งหมด = ผลรวมของระดับที่แต่ละหัวข้อมีจริง */
const quizTotal = () => TRACKS.reduce((a, t) => a + Object.keys(t.levels).length, 0);

// track ถือว่า "จบ" เมื่อผ่านแบบทดสอบครบ 5 ระดับ และทำ lab ครบทุกชุด
function trackCertified(id) {
  const lv = levelsOf(id);
  return lv.length > 0 && lv.every(l => {
    const s = levelStatus(id, l);
    return s.passed && s.labsDone === s.labsTotal;
  });
}
const allCertified = () => TRACKS.every(t => trackCertified(t.id));

function certCode(trackId) {
  const u = auth.username || 'guest';
  let n = 7;
  const s = `${u}|${trackId}|${trackPct(trackId)}`;
  for (let i = 0; i < s.length; i++) n = ((n * 33) ^ s.charCodeAt(i)) >>> 0;
  return n.toString(36).toUpperCase().padStart(8, '0').slice(0, 8);
}

// ================= LOGIN =================
let loginMode = 'login';
let serverUsers = null;      // จำนวนบัญชีในระบบ — ใช้ตัดสินว่าจะโชว์คำแนะนำครั้งแรกไหม
let serverUp = true;
let openRegister = true;     // เซิร์ฟเวอร์อาจปิดรับสมัครเอง (LC_OPEN_REGISTER=0)
let requireMfa = false;      // เซิร์ฟเวอร์บังคับลงทะเบียน MFA ก่อนใช้งานไหม (LC_REQUIRE_MFA)

/**
 * บล็อกลงทะเบียน MFA — ใช้ร่วมกันสองที่ คือหน้าบัญชีของตัวเอง กับหน้าบังคับลงทะเบียนตอนเข้าใช้งาน
 * ทำเป็นฟังก์ชันเดียวเพราะเนื้อหาขั้นตอนต้องตรงกันเสมอ ถ้าแยกเขียนสองชุดจะเพี้ยนกันภายหลัง
 * @param {string} username ชื่อบัญชี (โชว์ในคำแนะนำ)
 * @param {{uri:string, pretty:string}} r ผลจาก auth.mfaSetup()
 */
function mfaEnrollHtml(username, r) {
  // QR อ่านง่ายกว่าพิมพ์กุญแจ 32 ตัวเยอะ แต่ถ้าสร้างไม่ได้ก็ยังต้องเหลือทางพิมพ์เองไว้
  let qr = '';
  try {
    qr = `<div class="qr-box">${qrSvg(r.uri, { scale: 4, label: `QR ตั้งค่า MFA ของ ${username}` })}</div>`;
  } catch { qr = ''; }
  // วางเป็นสามชั้นตามลำดับที่มือทำจริง: สแกน → (ถ้าสแกนไม่ได้) พิมพ์กุญแจ → ใส่รหัสยืนยัน
  // กุญแจแยกออกมาเป็นแถบเต็มความกว้าง เพราะยัดไว้ในข้อย่อยแล้วตกบรรทัดจนอ่านยาก
  return `
    <div class="mfa-enroll">
      ${qr}
      <ol class="mfa-steps">
        <li>เปิดแอป authenticator ในมือถือ แล้วเลือก <b>สแกน QR</b>${qr ? ' แล้วส่องที่รูปนี้' : ''}</li>
        <li>สแกนไม่ได้ ให้เลือก <b>ใส่กุญแจเอง</b> (Enter a setup key)
            ประเภท <b>Time based</b> แล้วพิมพ์กุญแจด้านล่าง</li>
        <li>แอปจะขึ้นรหัส 6 หลัก เปลี่ยนใหม่ทุก 30 วินาที</li>
      </ol>
    </div>
    <div class="mfa-key-row">
      <div class="mfa-key-cap">กุญแจสำหรับพิมพ์เอง · เว้นวรรคไม่ต้องพิมพ์</div>
      <div class="mfa-key">${esc(r.pretty)}</div>
    </div>
    <div class="mfa-confirm">
      <label for="mfa-code">พิมพ์รหัส 6 หลักที่เห็น<b>ตอนนี้</b></label>
      <input id="mfa-code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="000000">
      <button class="btn primary block" id="mfa-on">ยืนยันและเปิดใช้งาน</button>
    </div>`;
}

/** ผูกปุ่มของบล็อกข้างบน — onDone เรียกเมื่อเปิดใช้งานสำเร็จแล้ว */
function wireMfaEnroll(onDone) {
  const code = $('#mfa-code'), btn = $('#mfa-on');
  if (!code || !btn) return;
  code.focus();
  code.addEventListener('keydown', (e) => { if (e.key === 'Enter') btn.click(); });
  btn.addEventListener('click', async () => {
    btn.disabled = true;
    const got = await auth.mfaEnable(code.value.trim());
    btn.disabled = false;
    if (!got.ok) { code.select(); return toast(got.msg, 'bad'); }
    toast('เปิดการยืนยันสองขั้นตอนแล้ว', 'ok');
    onDone();
  });
}

/**
 * หน้าบังคับลงทะเบียน MFA — ขึ้นก่อนเข้าใช้งานเมื่อเซิร์ฟเวอร์ตั้ง LC_REQUIRE_MFA ไว้
 * ขอกุญแจใหม่ทุกครั้งที่เข้าหน้านี้ เพราะคนที่ค้างไว้ครึ่งทางอาจลบบัญชีในแอปไปแล้ว
 * ด่านจริงอยู่ที่เซิร์ฟเวอร์ หน้านี้แค่ทำให้ผู้ใช้ทำตามได้สะดวก
 */
async function renderMfaEnrollGate() {
  const lw = $('#login-wrap');
  lw.hidden = false;
  $('#app').hidden = true;
  lw.innerHTML = `<div class="login-shell enroll"><section class="login-hero">
      <span class="hero-pill">⚡ ศูนย์ฝึกอบรม IT Infrastructure &amp; System Engineering</span>
      <img class="hero-art" src="assets/levels/lv5.png" alt="" loading="eager" decoding="async">
    </section><div class="login-card"><h1>กำลังเตรียมการลงทะเบียน...</h1></div></div>`;

  const r = await auth.mfaSetup();
  // ขอกุญแจไม่ได้เพราะเปิดไปแล้ว (เช่น ทำค้างไว้อีกแท็บ) — เข้าใช้งานได้เลย
  if (!r.ok && (await auth.refresh())?.mfaEnabled) return startSession();

  lw.innerHTML = `
    <div class="login-shell enroll">
      <section class="login-hero">
        <span class="hero-pill">⚡ ศูนย์ฝึกอบรม IT Infrastructure &amp; System Engineering</span>
        <img class="hero-art" src="assets/levels/lv5.png" alt="" loading="eager" decoding="async">
      </section>
      <div class="login-card wide">
        <div class="brand"><img class="brand-logo" src="assets/logo-full.png" alt="ASD ACADEMY"></div>
        <h1>ลงทะเบียนยืนยันสองขั้นตอน</h1>
        <p class="sub">ทำครั้งเดียว ใช้ได้ตลอด — ถ้าทำมือถือหายให้แจ้งผู้ดูแลระบบรีเซ็ตให้</p>
        ${r.ok ? mfaEnrollHtml(auth.username, r)
      : `<div class="login-err">${esc(r.msg)}</div>`}
        <button class="btn ghost block mfa-quit" id="mfa-quit">ออกจากระบบ</button>
      </div>
    </div>`;

  $('#mfa-quit').addEventListener('click', async () => { await auth.logout(); renderLogin(); });
  wireMfaEnroll(() => startSession());
}

/** โครงหน้าเดียวกับหน้าล็อกอิน — ใช้ซ้ำทุกจอที่ยังไม่ได้เข้าระบบ */
const loginShell = (inner, wide = false) => `
  <div class="login-shell enroll">
    <section class="login-hero">
      <span class="hero-pill">⚡ ศูนย์ฝึกอบรม IT Infrastructure &amp; System Engineering</span>
      <img class="hero-art" src="assets/levels/lv5.png" alt="" loading="eager" decoding="async">
    </section>
    <div class="login-card${wide ? ' wide' : ''}">
      <div class="brand"><img class="brand-logo" src="assets/logo-full.png" alt="ASD ACADEMY"></div>
      ${inner}
    </div>
  </div>`;

/**
 * หน้าตั้งรหัสผ่านจากลิงก์ที่ส่งไปทางอีเมล — #/setup/<token>
 *
 * เส้นทางนี้คือทางเดียวที่ผู้เรียนใหม่เข้าระบบได้ เพราะบัญชีที่ผู้ดูแลสร้างให้
 * ไม่มีรหัสผ่านที่ใครรู้เลย (เซิร์ฟเวอร์สุ่มค่าทิ้งไว้) ตั้งเสร็จแล้วจะถูกพาไป
 * ลงทะเบียน MFA ต่อทันทีด้วยด่านเดิมใน startSession() ไม่ต้องเขียนขั้นตอนซ้ำ
 */
async function renderInviteSetup(token) {
  const lw = $('#login-wrap');
  lw.hidden = false;
  $('#app').hidden = true;
  lw.innerHTML = loginShell('<h1>กำลังตรวจสอบลิงก์...</h1>');

  const info = await auth.inviteInfo(token);
  if (!info.ok) {
    lw.innerHTML = loginShell(`
      <h1>ลิงก์ใช้ไม่ได้</h1>
      <div class="login-err">${esc(info.msg)}</div>
      <p class="sub" style="margin-top:14px">ขอลิงก์ใหม่จากผู้ดูแลระบบ แล้วกดจากอีเมลฉบับล่าสุดเท่านั้น</p>
      <button class="btn ghost block" id="to-login" style="margin-top:12px">ไปหน้าเข้าสู่ระบบ</button>`);
    $('#to-login').addEventListener('click', () => { location.hash = '#/'; renderLogin(); });
    return;
  }

  const isReset = info.kind === 'reset';
  const draw = (err = '') => {
    lw.innerHTML = loginShell(`
      <h1>${isReset ? 'ตั้งรหัสผ่านใหม่' : 'ยินดีต้อนรับสู่ ASD ACADEMY'}</h1>
      <p class="sub">สวัสดีครับคุณ <b>${esc(info.display)}</b><br>
        ตั้งรหัสผ่านของคุณเอง — ผู้ดูแลระบบจะไม่เห็นรหัสนี้</p>
      <div class="setup-who">
        <span class="setup-who-cap">ชื่อผู้ใช้</span>
        <span class="setup-who-val">${esc(info.username)}</span>
      </div>
      ${err ? `<div class="login-err">${esc(err)}</div>` : ''}
      <form id="setup-form">
        <div class="fld"><label>รหัสผ่านใหม่</label>
          <input id="s-pass" type="password" autocomplete="new-password"
            placeholder="อย่างน้อย ${info.minPassword} ตัวอักษร"></div>
        <div class="fld"><label>พิมพ์รหัสผ่านอีกครั้ง</label>
          <input id="s-pass2" type="password" autocomplete="new-password"></div>
        <button class="btn primary block" type="submit" style="margin-top:6px">ตั้งรหัสผ่านและเข้าใช้งาน</button>
      </form>
      ${info.requireMfa ? `<div class="hint-box" style="margin-top:14px">
        📱 <b>เตรียมมือถือไว้ด้วย</b> — ขั้นถัดไปคือลงทะเบียนยืนยันสองขั้นตอน
        ติดตั้งแอป authenticator ไว้ก่อน เช่น Google Authenticator, Microsoft Authenticator หรือ Authy
      </div>` : ''}`);

    $('#setup-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const p1 = $('#s-pass').value, p2 = $('#s-pass2').value;
      if (p1.length < info.minPassword) return draw(`รหัสผ่านต้องยาวอย่างน้อย ${info.minPassword} ตัวอักษร`);
      if (p1 !== p2) return draw('รหัสผ่านทั้งสองช่องไม่ตรงกัน');
      const btn = $('#setup-form button[type="submit"]');
      btn.disabled = true; btn.textContent = 'กำลังบันทึก...';

      // มีคนอื่นล็อกอินค้างอยู่ในเบราว์เซอร์นี้ — ออกให้ก่อน ไม่งั้นคุกกี้สองใบจะทับกัน
      if (auth.current && auth.current.username !== info.username) await auth.logout();

      const r = await auth.inviteClaim(token, p1);
      if (!r.ok) { btn.disabled = false; return draw(r.msg); }
      // บัญชีที่เปิด MFA ไว้แล้ว เซิร์ฟเวอร์ไม่ให้เซสชันมา ต้องล็อกอินใหม่ให้ครบสองขั้น
      if (r.mfaRequired) {
        toast('ตั้งรหัสผ่านใหม่แล้ว — เข้าสู่ระบบด้วยรหัสใหม่และรหัสจากแอป', 'ok');
        location.hash = '#/';
        loginMode = 'login';
        return renderLogin();
      }
      location.hash = '#/';
      toast('ตั้งรหัสผ่านเรียบร้อย', 'ok');
      await startSession();          // ด่าน MFA ใน startSession จะพาไปลงทะเบียนต่อเอง
    });
    $('#s-pass').focus();
  };
  draw();
}

/**
 * ขั้นที่สองของการล็อกอิน — ขอรหัส 6 หลักจากแอป authenticator
 * ใช้โครงเดียวกับหน้าล็อกอิน (กรอบสองแผงเดิม) เปลี่ยนแค่เนื้อในแผงขวา
 * pending มีอายุ 5 นาที ถ้าหมดอายุเซิร์ฟเวอร์จะบอกมาแล้วเด้งกลับไปเริ่มใหม่
 */
function renderMfaStep(username, pending, err = '') {
  const lw = $('#login-wrap');
  lw.hidden = false;
  $('#app').hidden = true;
  lw.innerHTML = `
    <div class="login-shell">
      <section class="login-hero">
        <span class="hero-pill">⚡ ศูนย์ฝึกอบรม IT Infrastructure &amp; System Engineering</span>
        <img class="hero-art" src="assets/levels/lv5.png" alt="" loading="eager" decoding="async">
      </section>
      <div class="login-card">
        <div class="brand"><img class="brand-logo" src="assets/logo-full.png" alt="ASD ACADEMY"></div>
        <h1>ยืนยันสองขั้นตอน</h1>
        <p class="sub">บัญชี <b>${esc(username)}</b> เปิดการยืนยันสองขั้นตอนไว้<br>
          เปิดแอป authenticator แล้วใส่รหัส 6 หลักที่เห็นตอนนี้</p>
        ${err ? `<div class="login-err">${esc(err)}</div>` : ''}
        <form id="mfa-form">
          <div class="fld"><label>รหัส 6 หลัก</label>
            <input id="f-code" inputmode="numeric" autocomplete="one-time-code" maxlength="6"
              placeholder="000000" style="letter-spacing:6px;text-align:center;font-family:var(--mono)"></div>
          <button class="btn primary block" type="submit">ยืนยันและเข้าสู่ระบบ</button>
        </form>
        <button class="btn ghost block" id="mfa-back" style="margin-top:9px">← กลับไปหน้าเข้าสู่ระบบ</button>
      </div>
    </div>`;

  $('#f-code').focus();
  $('#mfa-back').addEventListener('click', () => renderLogin());
  $('#mfa-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('#mfa-form button[type="submit"]');
    btn.disabled = true; btn.textContent = 'กำลังยืนยัน...';
    const r = await auth.loginMfa(pending, $('#f-code').value.trim());
    if (!r.ok) {
      // pending หมดอายุแล้วย้อนไปใส่รหัสซ้ำก็ไม่มีประโยชน์ ต้องเริ่มจากหน้าล็อกอินใหม่
      return r.expired ? renderLogin(r.msg) : renderMfaStep(username, pending, r.msg);
    }
    await startSession();
  });
}

function renderLogin(err = '') {
  if (!openRegister) loginMode = 'login';   // ปิดรับสมัครแล้วก็ไม่ต้องมีแท็บให้กดค้างไว้
  $('#app').hidden = true;
  const lw = $('#login-wrap');
  lw.hidden = false;
  const hasUsers = serverUsers;
  // โลโก้มีคำว่า ASD ACADEMY อยู่ในรูปแล้ว และแท็บด้านล่างก็บอกว่ากำลังอยู่โหมดไหน
  // หัวข้อตรงกลางจึงกลายเป็นคำเดิมซ้ำสองบรรทัดติดกัน ทำให้หัวการ์ดดูหนักและไม่ได้สัดส่วน
  // ตอนมีแท็บจึงซ่อนไว้ให้เฉพาะโปรแกรมอ่านหน้าจอ ส่วนตอนปิดรับสมัคร (ไม่มีแท็บ) ยังแสดงตามปกติ
  const titleCls = openRegister ? ' class="sr-only"' : '';
  // แถบไอคอนวิ่ง — ใช้ภาพประจำระดับชุดเดียวกับการ์ดบทเรียน
  // วางสองชุดต่อกัน แล้วเลื่อนไป -50% พอดีหนึ่งชุด ภาพจึงวนได้ไม่มีรอยต่อ
  const runStrip = `<div class="lv-run" aria-hidden="true"><div class="lv-run-track">${
    [...LEVELS, ...LEVELS].map(l => levelArt(l.n, { eager: true })).join('')}</div></div>`;

  // ตัวเลขบนป้ายลอย — ดึงจากเนื้อหาจริง ไม่ใช่เลขที่พิมพ์ทิ้งไว้แล้วลืมอัปเดต
  const nLabs = ALL_LABS.length + SURVIVAL_LABS.length;
  const nQuiz = TRACKS.reduce((a, t) =>
    a + Object.values(t.levels).reduce((b, l) => b + (l.quiz || []).length, 0), 0);

  lw.innerHTML = `
    <div class="login-shell">
      <section class="login-hero">
        <span class="hero-pill">⚡ ศูนย์ฝึกอบรม IT Infrastructure &amp; System Engineering</span>
        <img class="hero-art" src="assets/levels/lv5.png" alt="" loading="eager" decoding="async">
        <div class="hero-stat a"><b>${nLabs} Labs</b><span>ลงมือทำบนเครื่องจำลองจริง</span></div>
        <div class="hero-stat b"><b>${nQuiz.toLocaleString('en-US')} ข้อสอบ</b><span>สุ่มใหม่ทุกครั้งที่ทำ</span></div>
        ${runStrip}
      </section>

    <div class="login-card">
      <div class="brand">
        <img class="brand-logo" src="assets/logo-full.png" alt="ASD ACADEMY">
      </div>
      <h1${titleCls}>${loginMode === 'login' ? 'เข้าสู่ระบบ' : 'สมัครบัญชีผู้เรียน'}</h1>
      ${openRegister ? `<div class="login-tabs">
        <button data-m="login" class="${loginMode === 'login' ? 'on' : ''}">เข้าสู่ระบบ</button>
        <button data-m="register" class="${loginMode === 'register' ? 'on' : ''}">สมัครใหม่</button>
      </div>` : ''}
      ${err ? `<div class="login-err">${esc(err)}</div>` : ''}
      <form id="login-form">
        <div class="fld"><label>ชื่อผู้ใช้</label>
          <input id="f-user" autocomplete="username" spellcheck="false"></div>
        ${loginMode === 'register' ? `<div class="fld"><label>ชื่อที่แสดง</label>
          <input id="f-display" placeholder="ชื่อ-นามสกุล (ใช้พิมพ์บนใบประกาศ)"></div>` : ''}
        <div class="fld"><label>รหัสผ่าน</label>
          <input id="f-pass" type="password" autocomplete="current-password"></div>
        ${loginMode === 'register' ? `<div class="fld"><label>ยืนยันรหัสผ่าน</label>
          <input id="f-pass2" type="password"></div>` : ''}
        <button class="btn primary block" type="submit" style="margin-top:6px">
          ${loginMode === 'login' ? 'เข้าสู่ระบบ' : 'สมัครและเข้าใช้งาน'}</button>
      </form>
      ${loginMode === 'login' && !serverUp && hasUsers === 0 ? `<div class="hint-box">
        <b>ยังไม่มีบัญชีในเบราว์เซอร์นี้</b> — กด "สมัครบัญชี" เพื่อสร้างบัญชีแรก
        (บัญชีแรกจะได้สิทธิ์ผู้ดูแลระบบอัตโนมัติ)</div>` : ''}
      ${serverUp ? '' : `<div class="hint-box" style="border-style:solid;border-color:var(--warn)">
        💾 <b>โหมดออฟไลน์</b> — หน้านี้เปิดจาก static hosting จึงไม่มีเซิร์ฟเวอร์ให้เก็บข้อมูล
        บัญชีและความคืบหน้าจะอยู่ใน<b>เบราว์เซอร์เครื่องนี้เท่านั้น</b> ล้างข้อมูลเบราว์เซอร์แล้วหาย
        และไม่ตามไปเครื่องอื่น</div>`}
    </div>
    </div>`;

  lw.querySelectorAll('[data-m]').forEach(b =>
    b.addEventListener('click', () => { loginMode = b.dataset.m; renderLogin(); }));

  $('#login-form').addEventListener('submit', async e => {
    e.preventDefault();
    const u = $('#f-user').value.trim().toLowerCase();
    const p = $('#f-pass').value;
    const btn = $('#login-form button[type="submit"]');
    if (btn) { btn.disabled = true; btn.textContent = 'กำลังติดต่อเซิร์ฟเวอร์...'; }
    if (loginMode === 'login') {
      const r = await auth.login(u, p);
      if (!r.ok) return renderLogin(r.msg);
      if (r.mfaRequired) return renderMfaStep(u, r.pending);
      await startSession();
    } else {
      if (p !== $('#f-pass2').value) return renderLogin('รหัสผ่านทั้งสองช่องไม่ตรงกัน');
      const r = await auth.register(u, p, $('#f-display').value.trim(), 'user');
      if (!r.ok) return renderLogin(r.msg);
      await startSession();
    }
  });
  $('#f-user').focus();
}

async function startSession() {
  $('#login-wrap').hidden = true;
  $('#app').hidden = false;
  // ยังใช้รหัสที่ผู้ดูแลตั้งให้อยู่ — เซิร์ฟเวอร์ปฏิเสธทุกเส้นทางอยู่แล้ว
  // จึงต้องพาไปหน้าเปลี่ยนรหัสก่อน ไม่ใช่แค่เตือนแล้วปล่อยให้กดต่อจนเจอ error
  // ตัวบังคับจริงอยู่ใน gateBeforeRoute() ซึ่งทำงานทุกครั้งที่เปลี่ยนหน้า ไม่ใช่แค่ตรงนี้
  if (auth.current.mustChange && !auth.isLocal) {
    toast('ต้องตั้งรหัสผ่านใหม่ก่อน จึงจะเข้าใช้งานส่วนอื่นได้', 'bad');
    if ((location.hash || '') === '#/account') { route(); return; }
    location.hash = '#/account';
    return;
  }
  // บังคับลงทะเบียน MFA — ต้องอยู่หลังด่านเปลี่ยนรหัส เพราะบัญชีใหม่ติดทั้งสองอย่าง
  // และต้องเปลี่ยนรหัสที่ผู้ดูแลตั้งให้ก่อน ไม่งั้นผูกแอปกับรหัสที่คนอื่นก็รู้
  if (requireMfa && !auth.isLocal && !auth.current.mfaEnabled) return renderMfaEnrollGate();

  await loadCustomContent();          // ต้องมาก่อนเรนเดอร์ ไม่งั้นบทเรียนที่เพิ่มเองจะยังไม่โผล่
  await setStoreUser(auth.username);
  if (auth.isAdmin) await auth.loadUsers();
  if (!location.hash || location.hash === '#/') location.hash = '#/';
  route();
}

// ================= CHROME =================
function renderNav() {
  const nav = $('#nav');
  const hash = location.hash || '#/';
  const on = href => hash === href || hash.startsWith(href + '/');
  const item = (href, ico, label, extra = '') =>
    `<div class="nav-i ${on(href) ? 'on' : ''}" data-href="${href}">
       <span class="ico">${ico}</span><span>${label}</span>${extra}</div>`;

  nav.innerHTML =
    item('#/', '🏠', 'หน้าหลัก') +
    item('#/levels', '🪜', 'ระดับความรู้') +
    `<div class="nav-h">Learning Paths</div>` +
    TRACKS.map(t => item(`#/track/${t.id}`, t.icon, t.name, `<span class="pct">${trackPct(t.id)}%</span>`)).join('') +
    item('#/final', '🎓', 'ข้อสอบรวบยอด', finalOpen()
      ? `<span class="cnt">${store.final ? store.final.best + '%' : FINAL_COUNT + ' ข้อ'}</span>`
      : '<span class="cnt">🔒</span>') +
    `<div class="nav-h">ลงมือทำ</div>` +
    item('#/survival', '🔥', 'เอาชีวิตรอด', `<span class="cnt">${survivalDone()}/${SURVIVAL_LABS.length}</span>`) +
    item('#/labs', '🧪', 'Lab ทั้งหมด', `<span class="cnt">${ALL_LABS.length}</span>`) +
    item('#/terminal', '⌨️', 'Command Prompt') +
    `<div class="nav-h">ของฉัน</div>` +
    item('#/progress', '📊', 'ความคืบหน้า') +
    item('#/certificate', '🏅', 'ใบประกาศนียบัตร') +
    item('#/account', '👤', 'บัญชีของฉัน') +
    (auth.isAdmin
      ? `<div class="nav-h">ผู้ดูแลระบบ</div>`
      + item('#/admin', '📋', 'ภาพรวมผู้เรียน')
      + item('#/admin/content', '✏️', 'จัดการเนื้อหา')
      + item('#/admin/users', '🛠️', 'จัดการผู้ใช้')
      : '');

  nav.querySelectorAll('.nav-i').forEach(n =>
    n.addEventListener('click', () => { location.hash = n.dataset.href; $('#sidebar').classList.remove('open'); }));
}

function renderSide() {
  const u = auth.current;
  $('#user-box').innerHTML = `
    <div class="avatar ${u.role === 'admin' ? 'adm' : ''}">${esc((u.display || u.username)[0].toUpperCase())}</div>
    <div style="flex:1;min-width:0">
      <div class="nm">${esc(u.display || u.username)}</div>
      <div class="rl">${u.role === 'admin' ? '⚡ admin' : 'member'}</div>
    </div>`;
  const tp = tierProgress(store.xp);
  const lv = LEVELS[tp.t - 1];
  $('#side-level').innerHTML = `<span class="rank-ico">${levelArt(lv.n)}</span>${esc(lv.name)}`;
  $('#side-bar').style.width = tp.pct + '%';
  $('#side-xp').textContent = `${store.xp} XP`;
  $('#side-next').textContent = tp.max ? 'MAX' : `→ ${tp.hi}`;
  renderRankBadge(tp, lv);
}

/** ป้ายอันดับลอยมุมขวาล่าง — เห็นได้ทุกหน้าโดยไม่ต้องเปิดเมนูข้าง */
function renderRankBadge(tp, lv) {
  const el = $('#rank-badge');
  if (!el) return;
  const color = lv.color;                       // เช่น var(--lv3)
  el.style.setProperty('--rb', color);
  // เงาเรืองใช้สีเดียวกับ tier แต่จาง — ใช้ color-mix เพื่อไม่ต้องแปลงค่าเอง
  el.style.setProperty('--rb-glow', `color-mix(in srgb, ${color} 45%, transparent)`);
  el.innerHTML = `
    <span class="rb-ico">${levelArt(lv.n)}</span>
    <span style="min-width:96px">
      <span class="rb-name">${lv.name}</span>
      <span class="rb-xp" style="display:block">${store.xp} XP ${tp.max ? '· MAX' : `· → ${tp.hi}`}</span>
      <span class="rb-bar" style="display:block"><i style="width:${tp.pct}%"></i></span>
    </span>`;
  el.hidden = false;
}

function crumbs(parts) {
  $('#crumbs').innerHTML = parts.map((p, i) =>
    (i ? '<span class="sep">/</span>' : '') +
    (p.href ? `<span class="lk" data-h="${p.href}">${p.t}</span>` : `<b>${p.t}</b>`)).join(' ');
  $('#crumbs').querySelectorAll('[data-h]').forEach(e =>
    e.addEventListener('click', () => location.hash = e.dataset.h));
}

function topStats() {
  const labsDone = ALL_LABS.filter(l => (store.labOf(l.track, l.id) || {}).done).length;
  const quizPassed = TRACKS.reduce((a, t) =>
    a + Object.keys(t.levels).filter(l => (store.quizOf(t.id, +l) || {}).passed).length, 0);
  $('#topbar-stats').innerHTML =
    `<span title="XP สะสม">⚡ ${store.xp}</span>` +
    `<span title="แบบทดสอบที่ผ่าน">✅ ${quizPassed}/${quizTotal()}</span>` +
    `<span title="Lab">🧪 ${labsDone}/${ALL_LABS.length}</span>` +
    `<span title="เอาชีวิตรอด">🔥 ${survivalDone()}/${SURVIVAL_LABS.length}</span>`;
}
const refreshChrome = () => { renderNav(); renderSide(); topStats(); };

// ================= VIEWS =================
function vDashboard() {
  crumbs([{ t: 'หน้าหลัก' }]);
  const pct = overallPct();
  const u = auth.current;
  view().innerHTML = `
    <div class="room-hero" style="--hero:rgba(230,57,74,.22)">
      <div class="room-ico"><img class="hero-logo" src="assets/logo-mark.png" alt=""></div>
      <div class="room-meta">
        <span class="pill acc">ASD ACADEMY</span>
        <h1>สวัสดี ${esc(u.display || u.username)} 👋</h1>
        <p>เส้นทางเรียนรู้สำหรับ IT / System / Network Engineer — ${TRACKS.length} หัวข้อ 5–6 ระดับ
           พร้อม Lab ที่มี command prompt จำลอง และหมวด "เอาชีวิตรอด" ที่จำลองเหตุการณ์จริง</p>
      </div>
      <div class="room-side">
        ${ring(pct, 96)}
        <div class="ring-cap">ความคืบหน้ารวม</div>
      </div>
    </div>

    <div class="grid g5" style="margin-bottom:6px">
      ${[['⚡', store.xp, 'XP สะสม', 'var(--acc-2)'],
      ['✅', TRACKS.reduce((a, t) => a + Object.keys(t.levels).filter(l => (store.quizOf(t.id, +l) || {}).passed).length, 0) + '/' + quizTotal(), 'แบบทดสอบผ่าน', 'var(--ok)'],
      ['🧪', ALL_LABS.filter(l => (store.labOf(l.track, l.id) || {}).done).length + '/' + ALL_LABS.length, 'Lab สำเร็จ', 'var(--info)'],
      ['🔥', survivalDone() + '/' + SURVIVAL_LABS.length, 'เอาชีวิตรอด', 'var(--acc)'],
      ['🏅', TRACKS.filter(t => trackCertified(t.id)).length + '/' + TRACKS.length, 'ใบประกาศ', 'var(--purple)']]
      .map(([i, v, l, c]) => `<div class="card" style="text-align:center;padding:14px">
        <div style="font-size:20px">${i}</div>
        <div style="font-family:var(--mono);font-size:20px;font-weight:700;color:${c}">${v}</div>
        <div class="muted" style="font-size:10.5px;text-transform:uppercase;letter-spacing:1px">${l}</div>
      </div>`).join('')}
    </div>

    <h2 class="sec">Learning Paths</h2>
    <div class="grid g2" id="tk-grid"></div>

    <h2 class="sec">🔥 เอาชีวิตรอด — เหตุการณ์ล่าสุด</h2>
    <div class="grid g2" id="sv-preview"></div>
    <div style="text-align:center;margin-top:12px">
      <button class="btn" id="more-sv">ดูเหตุการณ์ทั้งหมด (${SURVIVAL_LABS.length}) →</button>
    </div>`;

  $('#tk-grid').innerHTML = TRACKS.map(t => {
    const p = trackPct(t.id);
    const dots = levelsOf(t.id).map(l => {
      const s = levelStatus(t.id, l);
      return `<div class="dot ${s.passed && s.labsDone === s.labsTotal ? 'f' : (s.read || s.quiz) ? 'h' : ''}"></div>`;
    }).join('');
    return `<div class="tk-card" data-t="${t.id}">
      <div class="tk-top">
        <div class="tk-ico">${t.icon}</div>
        <div style="flex:1"><h3>${t.name}</h3><div class="sub">${t.sub}</div></div>
        ${trackCertified(t.id) ? '<span class="pill ok">🏅 จบแล้ว</span>' : `<div style="font-family:var(--mono);font-size:13px;color:var(--acc-hi)">${p}%</div>`}
      </div>
      <div style="font-size:12.5px;color:var(--txt-mute);line-height:1.5">${t.desc}</div>
      <div class="dots">${dots}</div>
    </div>`;
  }).join('');

  $('#sv-preview').innerHTML = SURVIVAL_LABS.slice(0, 2).map(svCard).join('');
  view().querySelectorAll('.tk-card').forEach(c => c.addEventListener('click', () => location.hash = `#/track/${c.dataset.t}`));
  view().querySelectorAll('[data-go]').forEach(c => c.addEventListener('click', () => location.hash = c.dataset.go));
  $('#more-sv').addEventListener('click', () => location.hash = '#/survival');
}

function vLevels() {
  crumbs([{ t: 'หน้าหลัก', href: '#/' }, { t: 'ระดับความรู้' }]);
  view().innerHTML = `
    <div class="page-head">
      <h1>ระดับความรู้</h1>
      <p>อ้างอิงโมเดล Dreyfus — ทุกหัวข้อแบ่งเนื้อหาตามระดับเหล่านี้
      ปลดล็อกระดับถัดไปเมื่อ<b>สอบได้ ${PASS_SCORE}% ขึ้นไปและทำ Lab ของระดับนั้นครบทุกชุด</b></p>
    </div>

    <div class="card" style="margin-bottom:18px;border-color:var(--acc-2)">
      <h3 style="margin:0 0 10px;font-size:15px">ชื่อชุดนี้ใช้สองที่ ซึ่งเป็นคนละบันไดกัน</h3>
      <div class="grid g2" style="gap:12px">
        <div>
          <div style="font-weight:700;margin-bottom:4px">🪜 ระดับ "ในหัวข้อ"</div>
          <div class="muted" style="font-size:12.6px;line-height:1.7">
            ปลดล็อกทีละขั้น<b>ภายในหัวข้อนั้น</b> ด้วยการสอบผ่านและทำ Lab ครบ ·
            เริ่มหัวข้อใหม่ก็เริ่มที่<b>ระดับ 1 ของหัวข้อนั้น</b>เสมอ ไม่ว่า RANK จะสูงแค่ไหน
            เพราะคนที่เก่ง Network อาจยังไม่เคยแตะ MikroTik มาก่อนเลย</div>
        </div>
        <div>
          <div style="font-weight:700;margin-bottom:4px">⚡ RANK ของบัญชี</div>
          <div class="muted" style="font-size:12.6px;line-height:1.7">
            ภาพรวม<b>ทั้งเว็บ</b> คิดจาก XP ที่สะสมได้จากทุกหัวข้อรวมกัน ·
            เรียนจบหนึ่งหัวข้อขยับได้ราวหนึ่งขั้น ส่วนขั้นสูงสุดต้องกวาดเกือบทั้งเว็บ
            รวมหมวดเอาชีวิตรอดและข้อสอบรวบยอด</div>
        </div>
      </div>
      <table class="tbl" style="margin-top:4px">
        <tr><th>RANK</th><th style="text-align:right">ต้องมี XP</th><th>ประมาณว่าเท่ากับ</th></tr>
        ${LEVELS.map((l, i) => `<tr>
          <td><b style="color:${l.color}">${l.icon} ${l.name}</b> <span class="muted">${l.th}</span></td>
          <td style="text-align:right;font-family:var(--mono)">${XP_TIERS[i].toLocaleString('en-US')}</td>
          <td class="muted" style="font-size:12.3px">${[
          'เพิ่งเปิดบัญชี',
          'เรียนจบครบหนึ่งหัวข้อ',
          'จบราวสองหัวข้อ',
          'จบราวสี่หัวข้อ',
          'จบเกือบทุกหัวข้อ',
          'กวาดครบทั้งเว็บ รวมเอาชีวิตรอดและข้อสอบรวบยอด',
        ][i]}</td></tr>`).join('')}
      </table>
      <div class="muted" style="font-size:11.6px">
        เกณฑ์คิดเป็นสัดส่วนของ XP ทั้งหมดที่เนื้อหาชุดปัจจุบันให้ได้ (${maxXp().toLocaleString('en-US')} XP)
        — เพิ่ม Lab หรือข้อสอบเมื่อไร เกณฑ์ขยับตามเอง</div>
    </div>
    ${LEVELS.map(l => `
      <div class="sect" style="border-left:3px solid ${l.color}">
        <h3><span class="num" style="color:${l.color};border-color:${l.color}">LEVEL ${l.n}</span>
          ${l.icon} ${l.name} — ${l.th} ${diffPill(l.n)}</h3>
        ${l.extra ? `<div class="note" style="margin:0 0 10px">
          <b>ไม่ใช่ขั้นของ Dreyfus</b> — เป็นระดับต่อยอดที่มีเฉพาะหัวข้อซึ่งเนื้อหายาวกว่า 5 ระดับ
          (${TRACKS.filter(t => t.levels[l.n]).length} หัวข้อ) และใช้เป็น RANK สูงสุดของบัญชีด้วย</div>` : ''}
        <p>${l.desc}</p>
        <div class="muted" style="font-size:12.3px;margin-bottom:6px">สิ่งที่คนระดับนี้ทำได้:</div>
        <ul>${l.can.map(c => `<li>${c}</li>`).join('')}</ul>
        <div class="row" style="margin-top:10px">
          ${TRACKS.filter(t => t.levels[l.n]).map(t => `<span class="pill" style="cursor:pointer" data-go="#/learn/${t.id}/${l.n}">${t.icon} ${t.name}</span>`).join('')}
        </div>
      </div>`).join('')}`;
  view().querySelectorAll('[data-go]').forEach(e => e.addEventListener('click', () => location.hash = e.dataset.go));
}

function vTrack(id) {
  const t = trackById(id);
  if (!t) return vNotFound();
  crumbs([{ t: 'หน้าหลัก', href: '#/' }, { t: t.name }]);
  const p = trackPct(id);
  const done = trackCertified(id);

  view().innerHTML = `
    <div class="room-hero" style="--hero:rgba(230,57,74,.2)">
      <div class="room-ico">${t.icon}</div>
      <div class="room-meta">
        <div class="row" style="gap:7px">
          <span class="pill acc">LEARNING PATH</span>
          ${done ? '<span class="pill ok">🏅 ได้รับใบประกาศแล้ว</span>' : ''}
        </div>
        <h1>${t.name}</h1>
        <p>${t.desc}</p>
      </div>
      <div class="room-side">${ring(p, 96)}
        <div class="ring-cap">ความคืบหน้าของหัวข้อ</div>
        <div class="ring-sub">${t.sub}</div></div>
    </div>
    <div class="grid g4" id="lvs"></div>`;

  $('#lvs').innerHTML = levelsOf(id).map(levelOf).map(l => {
    const d = t.levels[l.n], s = levelStatus(id, l.n), pct = levelPct(id, l.n);
    const full = s.passed && s.labsDone === s.labsTotal;
    // เหรียญมุมขวาบนบอกสถานะด้วยสัญลักษณ์เดียว — ยังไม่เริ่มก็ไม่ต้องมีอะไรให้รก
    const badge = !s.unlocked ? '<span class="lv-badge" title="ยังล็อก">🔒</span>'
      : full ? '<span class="lv-badge done" title="จบครบแล้ว">✓</span>'
        : pct > 0 ? `<span class="lv-badge ring" title="ความคืบหน้าของบท ${pct}%${
          s.quiz ? ` · คะแนนสอบดีที่สุด ${s.quiz.best}%` : ''}">${miniRing(pct)}</span>` : '';
    return `<div class="lv-card ${s.unlocked ? '' : 'locked'}" style="--lc:${l.color}" data-l="${l.n}">
      <div class="lv-cover" style="color:${l.color}">${levelArt(l.n)}${badge}</div>
      <div class="lv-body">
        <div class="lv-n">${(DIFF[l.n] || DIFF[1])[1]} · L${l.n} · ${l.name}</div>
        <h3>${d.title}</h3>
        <p>${d.objectives[0]}</p>
        <div class="lv-foot">
          <span title="หัวข้อย่อยในบทเรียน">📖 ${d.sections.length}</span>
          <span title="ข้อสอบในคลัง">📝 ${d.quiz.length}</span>
          <span title="Lab ที่ทำแล้ว / ทั้งหมด">🧪 ${s.labsDone}/${s.labsTotal}</span>
          ${s.quiz ? `<span title="คะแนนสอบที่ดีที่สุดของบทนี้">🎯 ${s.quiz.best}%</span>` : ''}
        </div>
      </div>
    </div>`;
  }).join('');

  view().querySelectorAll('.lv-card').forEach(c => c.addEventListener('click', () => {
    const l = +c.dataset.l;
    // ระดับที่ล็อกก็เข้าไปดูได้ว่ามี Lab อะไรบ้าง — หน้าระดับจะบอกเงื่อนไขปลดล็อกเอง
    if (!levelUnlocked(id, l)) toast(`ระดับ ${l} ยังล็อก — ดูได้ว่ามี Lab อะไรรออยู่`);
    location.hash = `#/learn/${id}/${l}`;
  }));
}

function vLearn(id, level) {
  // ผลสอบของบทนี้ — การ์ดท้ายบทเอาไปโชว์ว่าทำไปกี่ครั้งและได้เท่าไรบ้าง
  const qrec = store.quizOf(id, level);
  // สถานะรวมของบท — ใช้กำกับใต้วงแหวนว่าตัวเลขในวงมาจากอะไรบ้าง
  const lvs = levelStatus(id, level);
  const lastAttempt = qrec && Array.isArray(qrec.history) ? qrec.history[qrec.history.length - 1] : null;
  const t = trackById(id);
  if (!t || !t.levels[level]) return vNotFound();
  const d = t.levels[level], l = levelOf(level);
  // ระดับที่ยังไม่ปลดล็อกยังเปิดดูได้ — เห็นว่ามี Lab อะไรรออยู่เท่ากับหน้า "Lab ทั้งหมด"
  // แต่บทเรียนและแบบทดสอบยังปิด และกดเข้า Lab ไม่ได้
  const open = levelUnlocked(id, level);
  crumbs([{ t: 'หน้าหลัก', href: '#/' }, { t: t.name, href: `#/track/${id}` }, { t: `L${level}` }]);

  const labCard = (lb) => {
    const rec = store.labOf(id, lb.id);
    return `<div class="tk-card ${open ? '' : 'locked'}"
      ${open ? `data-go="#/lab/${id}/${lb.id}"` : 'data-lock="1"'}>
      <div class="row" style="justify-content:space-between;align-items:flex-start">
        <h3 style="font-size:14.5px;margin:0;flex:1">${lb.title}</h3>
        ${!open ? '<span class="pill lock">🔒</span>'
        : rec && rec.done ? '<span class="pill ok">✓</span>'
          : rec && rec.best ? `<span class="pill warn">${rec.best}/${lb.tasks.length}</span>` : ''}
      </div>
      <div style="font-size:12.4px;color:var(--txt-mute);line-height:1.5">${lb.brief}</div>
      <div class="row" style="font-size:11px;color:var(--txt-mute)">
        <span class="pill">${DEVICE_LABELS[lb.device]}</span><span>${lb.tasks.length} ขั้นตอน</span></div>
    </div>`;
  };

  view().innerHTML = `
    <div class="room-hero" style="--hero:${l.color}22">
      <div class="room-ico ${open ? 'lv-ico' : ''}">${open ? levelArt(level) : '🔒'}</div>
      <div class="room-meta">
        <div class="row" style="gap:7px">
          <span class="pill" style="color:${l.color};border-color:${l.color}">LEVEL ${level} · ${l.name}</span>
          ${diffPill(level)}<span class="pill">${t.icon} ${t.name}</span>
          ${open ? '' : '<span class="pill lock">🔒 ยังล็อกอยู่</span>'}
        </div>
        <h1>${d.title}</h1>
      </div>
      <div class="room-side">${ring(levelPct(id, level), 96, l.color)}
        <div class="ring-cap">ความคืบหน้าของบทนี้</div>
        <div class="ring-sub">อ่าน ${lvs.read ? '✓' : '—'} · สอบ ${lvs.quiz ? lvs.quiz.best + '%' : '—'}${
        lvs.labsTotal ? ` · Lab ${lvs.labsDone}/${lvs.labsTotal}` : ''}</div>
      </div>
    </div>

    ${open ? '' : `<div class="note warn" id="lock-note" style="margin-bottom:14px">
      <b>ระดับนี้ยังล็อกอยู่</b> — ต้องทำให้ครบก่อน:
      <ul style="margin:6px 0 0;padding-left:20px">
        ${unlockNeeds(id, level).map(x => `<li>${x}</li>`).join('')}
      </ul>
      ${(d.labs || []).length ? `<div class="muted" style="font-size:12px;margin-top:6px">
        ด้านล่างคือ Lab ทั้ง ${d.labs.length} ชุดที่รออยู่ในระดับนี้</div>` : ''}
      <div style="margin-top:10px"><button class="btn sm primary" id="to-prev">← ไปที่ระดับ ${+level - 1}</button></div>
    </div>`}

    <div class="lesson">
      <div>
        <div class="sect">
          <h3><span class="num">TASK</span> จบบทนี้แล้วคุณจะ...</h3>
          <ul>${d.objectives.map(o => `<li>${o}</li>`).join('')}</ul>
        </div>
        ${open ? d.sections.map((s, i) => `<div class="sect" id="s${i}">
          <h3><span class="num">${i + 1}</span> ${s.t}${s.custom ? ' <span class="pill" title="เนื้อหาที่ผู้ดูแลเพิ่มเองจากหน้าจัดการเนื้อหา">เพิ่มโดยผู้ดูแล</span>' : ''}</h3>${s.h}</div>`).join('') : ''}

        ${open ? `<div class="card" style="text-align:center">
          <h3 style="margin:0 0 6px">พร้อมทดสอบความเข้าใจหรือยัง?</h3>
          <p class="muted" style="font-size:12.8px;margin:0 0 14px">
            ${d.quiz.length} ข้อ · ต้องได้ ${PASS_SCORE}% ขึ้นไป${(d.labs || []).length ? ' <b>และทำ Lab ของระดับนี้ให้ครบ</b>' : ''} จึงจะปลดล็อกระดับถัดไป</p>
          ${qrec ? `<div class="cert-stats" style="margin:0 0 14px">
            <div><b style="color:${qrec.passed ? 'var(--ok)' : 'var(--warn)'}">${qrec.best}%</b><span>คะแนนดีที่สุด</span></div>
            <div><b>${qrec.attempts}</b><span>ครั้งที่ทำ</span></div>
            <div><b>${lastAttempt ? lastAttempt.pct + '%' : '—'}</b><span>ครั้งล่าสุด</span></div>
          </div>` : ''}
          <button class="btn primary" id="to-quiz">📝 ${qrec ? 'ทำแบบทดสอบอีกครั้ง' : 'ทำแบบทดสอบ'}</button>
          ${qrec ? `<div class="muted" style="font-size:11.8px;margin-top:9px">
            ทำซ้ำได้ไม่จำกัด — ระบบเก็บคะแนนทุกครั้งไว้ให้ และนับคะแนนที่ดีที่สุดเป็นผลของบทนี้</div>` : ''}
          ${qrec ? attemptsTable(qrec, PASS_SCORE) : ''}
        </div>` : ''}

        ${(d.labs || []).length ? `<h2 class="sec">Lab ของระดับนี้ (${d.labs.length})</h2>
        <div class="grid g2">${d.labs.map(labCard).join('')}</div>` : ''}
      </div>

      <div class="toc">
        <h4>ในบทนี้</h4>
        ${open ? d.sections.map((s, i) => `<a data-s="s${i}">${i + 1}. ${s.t}</a>`).join('')
      : '<div class="muted" style="font-size:12px;padding:5px 8px">บทเรียนจะเปิดเมื่อปลดล็อกระดับนี้</div>'}
        <div style="border-top:1px solid var(--line-soft);margin:9px 0 7px"></div>
        ${open ? `<a data-go="#/quiz/${id}/${level}">📝 แบบทดสอบ (${d.quiz.length})</a>` : ''}
        ${(d.labs || []).map(lb => open
        ? `<a data-go="#/lab/${id}/${lb.id}">🧪 ${lb.title.split('—')[0].trim()}</a>`
        : `<div class="muted" style="font-size:12.4px;padding:5px 8px">🔒 ${lb.title.split('—')[0].trim()}</div>`).join('')}
        <div style="border-top:1px solid var(--line-soft);margin:9px 0 7px"></div>
        ${level > 1 ? `<a data-go="#/learn/${id}/${+level - 1}">← ระดับ ${+level - 1}</a>` : ''}
        ${+level < maxLevel(id) ? `<a data-go="#/learn/${id}/${+level + 1}">ระดับ ${+level + 1} →</a>` : ''}
      </div>
    </div>`;

  view().querySelectorAll('.toc a[data-s]').forEach(a =>
    a.addEventListener('click', () => $('#' + a.dataset.s).scrollIntoView({ behavior: 'smooth' })));
  view().querySelectorAll('[data-go]').forEach(a => a.addEventListener('click', () => location.hash = a.dataset.go));
  view().querySelectorAll('[data-lock]').forEach(c => c.addEventListener('click', () =>
    toast(unlockMsg(id, level), 'bad')));
  $('#to-quiz')?.addEventListener('click', () => location.hash = `#/quiz/${id}/${level}`);
  $('#to-prev')?.addEventListener('click', () => { location.hash = `#/learn/${id}/${+level - 1}`; });

  if (!open) return;   // ระดับที่ล็อกอยู่ไม่นับว่าอ่านแล้วและไม่ได้ XP
  const g = store.markRead(id, level);
  if (g) { toast(`+${g} XP · อ่านบทเรียนแล้ว`, 'ok'); refreshChrome(); }
}

// ---------------- QUIZ ----------------
/** ตอบข้อนี้ไปหรือยัง — ใช้นับความคืบหน้าและเตือนตอนกดส่ง */
function answered(q, a) {
  if (q.type === 'cmd') return String(a ?? '').trim() !== '';
  if (q.type === 'multi') return Array.isArray(a) && a.length > 0;
  return a !== null && a !== undefined;
}

/** คำตอบที่ผู้เรียนเลือก เขียนเป็นข้อความ — ใช้ในหน้าสรุปผล */
function myAnswerText(q, a) {
  if (!answered(q, a)) return '<i class="muted">ไม่ได้ตอบ</i>';
  if (q.type === 'cmd') return `<code>${esc(a)}</code>`;
  if (q.type === 'multi') return a.slice().sort((x, y) => x - y).map(i => q.opts[i]).join(' · ');
  return q.opts[a];
}

/** คำตอบที่ถูก เขียนเป็นข้อความ */
function rightAnswerText(q) {
  if (q.type === 'cmd') return `<code>${esc(q.ans[0])}</code>`;
  if (q.type === 'multi') return q.a.slice().sort((x, y) => x - y).map(i => q.opts[i]).join(' · ');
  return q.opts[q.a];
}

/**
 * สรุปรายข้อหลังส่งคำตอบ — ตอนนี้เป็น**ที่เดียว**ที่ผู้เรียนเห็นเฉลย
 * จึงต้องบอกครบว่าตอบอะไรไป คำตอบที่ถูกคืออะไร และทำไม
 */
function reviewList(items, st, { source = false } = {}) {
  return items.map((q, i) => {
    const ok = st.correct[i];
    return `<div class="ri"><span>${ok ? '✅' : '❌'}</span>
      <div>
        ${source && q.trackName ? `<div class="muted" style="font-size:11.5px;margin-bottom:2px">${q.icon} ${esc(q.trackName)} · ระดับ ${q.level}</div>` : ''}
        <div>${q.q}</div>
        <div class="ri-ans">
          <span class="${ok ? 'ok' : 'bad'}">ตอบไป: ${myAnswerText(q, st.ans[i])}</span>
          ${ok ? '' : `<span class="ok">ที่ถูกคือ: ${rightAnswerText(q)}</span>`}
        </div>
        <div class="muted" style="font-size:12.2px;margin-top:4px">${q.why}</div>
      </div></div>`;
  }).join('');
}

/**
 * เครื่องเล่นข้อสอบ — ใช้ร่วมกันระหว่างแบบทดสอบท้ายบทและข้อสอบรวบยอด
 * ผู้เรียกเป็นคนวาดหัวข้อสอบกับหน้าสรุปผลเอง ส่วนตัวนี้ดูแลการเดินข้อ
 * ต้องมี #qbar #qcount #qbox อยู่ในหน้าก่อนเรียก start()
 *
 * **ไม่เฉลยระหว่างทำ** — ทำให้ครบทุกข้อก่อน แล้วค่อยตรวจทีเดียวตอนกดส่ง
 * เหมือนสอบจริง · ระหว่างทำจึงเดินหน้า–ถอยหลังแก้คำตอบได้อิสระ
 * จบชุดแล้วจะเรียก onDone(st) โดย st.correct คือผลรายข้อเรียงตาม items
 */
function quizEngine(items, onDone) {
  const st = {
    i: 0,
    ans: new Array(items.length).fill(null),
    correct: new Array(items.length).fill(false),
  };
  const doneCount = () => items.filter((q, i) => answered(q, st.ans[i])).length;

  function renderQ() {
    const q = items[st.i];
    const n = doneCount();
    $('#qbar').style.width = (n / items.length * 100) + '%';
    $('#qcount').textContent = `ข้อ ${st.i + 1} / ${items.length} · ตอบแล้ว ${n}`;
    const typeLabel = { mcq: 'เลือกคำตอบที่ถูกที่สุด', multi: 'เลือกได้มากกว่า 1 ข้อ', cmd: 'พิมพ์คำสั่ง' }[q.type];
    const last = st.i === items.length - 1;

    $('#qbox').innerHTML = `<div class="q-card">
      <div class="q-type">${typeLabel}</div>
      ${q.trackName ? `<div class="q-src">${q.icon} ${esc(q.trackName)} · ระดับ ${q.level}</div>` : ''}
      <div class="q-text">${q.q}</div>
      ${q.img ? `<img class="q-img" src="${esc(q.img)}" alt="ภาพประกอบคำถาม" loading="lazy">` : ''}
      <div id="opts"></div>
      <div class="q-foot">
        <button class="btn ghost" id="prev"${st.i === 0 ? ' disabled' : ''}>← ข้อก่อนหน้า</button>
        <button class="btn primary" id="act">${last ? '📩 ส่งคำตอบ' : 'ข้อถัดไป →'}</button>
      </div></div>`;

    const optsEl = $('#opts');
    if (q.type === 'cmd') {
      optsEl.innerHTML = `<input class="q-input" id="cmdin" placeholder="พิมพ์คำสั่งที่นี่..." autocomplete="off" spellcheck="false">`;
      const inp = $('#cmdin');
      inp.value = st.ans[st.i] ?? '';
      inp.focus();
      // เก็บทุกตัวอักษรที่พิมพ์ ไม่ใช่เก็บตอนกดตรวจ — เดินข้อไปมาแล้วคำตอบต้องยังอยู่
      inp.addEventListener('input', () => {
        st.ans[st.i] = inp.value;
        $('#qcount').textContent = `ข้อ ${st.i + 1} / ${items.length} · ตอบแล้ว ${doneCount()}`;
        $('#qbar').style.width = (doneCount() / items.length * 100) + '%';
      });
      inp.addEventListener('keydown', e => { if (e.key === 'Enter') $('#act').click(); });
    } else {
      const sel = st.ans[st.i];
      optsEl.innerHTML = q.opts.map((o, i) => {
        const isSel = q.type === 'multi' ? (sel || []).includes(i) : sel === i;
        return `<div class="opt ${isSel ? 'sel' : ''}" data-i="${i}">
          <div class="mk">${String.fromCharCode(65 + i)}</div><div class="ot">${o}</div></div>`;
      }).join('');
      optsEl.querySelectorAll('.opt').forEach(o => o.addEventListener('click', () => {
        const i = +o.dataset.i;
        if (q.type === 'multi') {
          const cur = new Set(st.ans[st.i] || []);
          cur.has(i) ? cur.delete(i) : cur.add(i);
          st.ans[st.i] = [...cur];
        } else st.ans[st.i] = i;
        renderQ();
      }));
    }

    $('#prev').addEventListener('click', () => { if (st.i > 0) { st.i--; renderQ(); top(); } });
    $('#act').addEventListener('click', () => (last ? submit() : (st.i++, renderQ(), top())));
  }

  const top = () => window.scrollTo({ top: 0, behavior: 'smooth' });

  /** ตรวจทุกข้อทีเดียวตอนจบ */
  function grade() {
    items.forEach((q, i) => {
      const a = st.ans[i];
      if (q.type === 'cmd') st.correct[i] = answered(q, a) && q.ans.some(x => normCmd(x) === normCmd(a));
      else if (q.type === 'multi') {
        const picked = (a || []).slice().sort().join(',');
        st.correct[i] = picked !== '' && picked === q.a.slice().sort().join(',');
      } else st.correct[i] = a === q.a;
    });
  }

  function submit() {
    const left = items.length - doneCount();
    if (left && !confirm(`ยังไม่ได้ตอบอีก ${left} ข้อ — ข้อที่ไม่ได้ตอบจะถือว่าผิด\nส่งคำตอบเลยไหม?`)) return;
    grade();
    onDone(st);
  }

  return { st, start: renderQ };
}

/** วันที่-เวลาแบบสั้นของไทย — ใช้ในตารางประวัติการสอบ */
const shortTime = ts => new Date(ts).toLocaleString('th-TH',
  { day: '2-digit', month: 'short', year: '2-digit', hour: '2-digit', minute: '2-digit' });

/**
 * ตารางประวัติการสอบย้อนหลังของบทหนึ่ง (หรือของข้อสอบรวบยอด)
 * แบบทดสอบทำซ้ำได้ไม่จำกัด ระบบจึงต้องเก็บไว้ว่าทำไปกี่ครั้งและแต่ละครั้งได้เท่าไร
 * เก็บรายละเอียดย้อนหลังได้ไม่เกิน QUIZ_HISTORY_MAX ครั้ง แต่ช่อง attempts นับครบทุกครั้งจริง
 */
function attemptsTable(rec, passScore) {
  const hist = (rec && Array.isArray(rec.history) ? rec.history : []).slice().reverse();
  if (!hist.length) return '';
  const trimmed = rec.attempts > hist.length;
  const rows = hist.map((a, i) => {
    const n = rec.attempts - i;
    const ok = a.passed ?? (a.pct >= passScore);
    return `<tr>
      <td style="font-family:var(--mono)">#${n}</td>
      <td class="muted" style="font-size:12px">${shortTime(a.at)}</td>
      <td style="text-align:right;font-family:var(--mono);color:${ok ? 'var(--ok)' : 'var(--warn)'}">${a.pct}%</td>
      <td style="text-align:right;font-family:var(--mono)" class="muted">${a.total ? `${a.right}/${a.total}` : '—'}</td>
      <td>${ok ? '✅ ผ่าน' : '❌ ไม่ผ่าน'}</td></tr>`;
  }).join('');
  return `<div class="attempts">
    <h4>ประวัติการสอบ — ทำไปแล้ว ${rec.attempts} ครั้ง · ดีที่สุด ${rec.best}%</h4>
    <table class="tbl">
      <tr><th>ครั้งที่</th><th>เมื่อ</th><th style="text-align:right">คะแนน</th><th style="text-align:right">ตอบถูก</th><th>ผล</th></tr>
      ${rows}
    </table>
    ${trimmed ? `<div class="muted" style="font-size:11.5px;margin-top:6px">
      แสดง ${hist.length} ครั้งล่าสุด — ครั้งก่อนหน้านั้นไม่ได้เก็บรายละเอียดไว้ แต่ยังนับรวมในจำนวนครั้งทั้งหมด</div>` : ''}
  </div>`;
}

function vQuiz(id, level) {
  const t = trackById(id);
  if (!t || !t.levels[level]) return vNotFound();
  if (!levelUnlocked(id, level)) {
    toast(unlockMsg(id, level), 'bad');
    location.hash = `#/learn/${id}/${level}`;
    return;
  }
  // สุ่มลำดับข้อและตัวเลือกใหม่ทุกครั้งที่เข้ามาทำ — สอบตกแล้วทำใหม่จะไม่ได้ชุดเดิม
  const d = t.levels[level], items = makeQuizSet(id, level, d.quiz);
  const before = store.quizOf(id, level);
  setJulongCtx({ kind: 'quiz', track: id, level: +level });
  crumbs([{ t: 'หน้าหลัก', href: '#/' }, { t: t.name, href: `#/track/${id}` },
  { t: `L${level}`, href: `#/learn/${id}/${level}` }, { t: 'แบบทดสอบ' }]);

  view().innerHTML = `<div class="q-wrap">
    <div class="q-head">
      <div class="row"><span class="pill acc">${t.icon} ${t.name} · L${level}</span>${diffPill(level)}
        ${before ? `<span class="pill" title="ทำซ้ำได้ไม่จำกัด ระบบเก็บคะแนนทุกครั้งไว้ให้">ครั้งที่ ${before.attempts + 1} · ดีที่สุด ${before.best}%</span>` : ''}</div>
      <div class="q-prog"><div id="qbar" style="width:0"></div></div>
      <div class="row" style="justify-content:space-between;align-items:center">
        <span class="muted" style="font-size:11.5px">🎲 สุ่ม ${items.length} ข้อจากคลัง ${d.quiz.length} ข้อ · เฉลยทั้งหมดหลังส่งคำตอบ</span>
        <span class="muted" style="font-family:var(--mono);font-size:12px" id="qcount"></span>
      </div>
    </div><div id="qbox"></div></div>`;

  function finish(st) {
    const right = st.correct.filter(Boolean).length;
    const pct = Math.round(right / items.length * 100);
    const passed = pct >= PASS_SCORE;
    // ส่งผลรายข้อไปด้วย เพื่อให้ครั้งหน้าหยิบข้อที่ยังตอบผิดมาถามซ้ำ
    const gained = store.recordQuiz(id, level, pct, passed, {
      asked: items.map(qid),
      wrong: items.filter((_, i) => !st.correct[i]).map(qid),
    });
    const rec = store.quizOf(id, level);
    refreshChrome();
    const C = 2 * Math.PI * 62;
    view().innerHTML = `<div class="q-wrap"><div class="card result">
      <div class="score-ring"><svg width="150" height="150">
        <circle cx="75" cy="75" r="62" fill="none" stroke="#212837" stroke-width="11"></circle>
        <circle cx="75" cy="75" r="62" fill="none" stroke="${passed ? 'var(--ok)' : 'var(--warn)'}"
          stroke-width="11" stroke-linecap="round" stroke-dasharray="${C}" stroke-dashoffset="${C - C * pct / 100}"></circle>
      </svg><div class="val">${pct}%</div></div>
      <h2>${passed ? '🎉 ผ่านแล้ว!' : '📚 ยังไม่ผ่าน ลองอีกครั้ง'}</h2>
      <p class="muted">ครั้งที่ ${rec.attempts} · ตอบถูก ${right}/${items.length} · เกณฑ์ ${PASS_SCORE}%${gained ? ` · <b style="color:var(--ok)">+${gained} XP</b>` : ''}</p>
      ${rec.attempts > 1 ? `<p class="dim" style="font-size:12.2px">คะแนนดีที่สุดของบทนี้คือ <b>${rec.best}%</b>${pct === rec.best && pct > 0 ? ' — ครั้งนี้เองที่ทำได้' : ''}</p>` : ''}
      ${right < items.length ? `<p class="dim" style="font-size:12.2px">🎯 ${items.length - right} ข้อที่ตอบผิดจะถูกหยิบมาถามซ้ำในครั้งถัดไป จนกว่าจะตอบถูก</p>` : ''}
      ${passed && +level < maxLevel(id) ? `<p class="dim">ทำ Lab ระดับนี้ให้ครบเพื่อปลดล็อกระดับ ${+level + 1}</p>` : ''}
      ${passed && +level === maxLevel(id) && trackCertified(id) ? `<p style="color:var(--acc-2)"><b>🏅 คุณจบหัวข้อนี้ครบแล้ว — รับใบประกาศได้เลย</b></p>` : ''}
      <div class="row" style="justify-content:center;margin-top:16px">
        <button class="btn" id="again">ทำใหม่</button>
        <button class="btn" id="back">กลับไปอ่าน</button>
        ${passed && +level < maxLevel(id) ? `<button class="btn primary" id="nextlv">ระดับ ${+level + 1} →</button>` : ''}
        ${(t.levels[level].labs || []).length ? `<button class="btn ok" id="dolab">🧪 ทำ Lab</button>` : ''}
      </div>
      ${attemptsTable(rec, PASS_SCORE)}
      <div class="review"><h4 style="margin:0 0 8px;font-size:12px;color:var(--txt-mute);font-family:var(--mono)">สรุปรายข้อพร้อมเฉลย</h4>
        ${reviewList(items, st)}
      </div></div></div>`;
    $('#again').addEventListener('click', () => vQuiz(id, level));
    $('#back').addEventListener('click', () => location.hash = `#/learn/${id}/${level}`);
    const n = $('#nextlv'); if (n) n.addEventListener('click', () => location.hash = `#/learn/${id}/${+level + 1}`);
    const dl = $('#dolab'); if (dl) dl.addEventListener('click', () => location.hash = `#/lab/${id}/${t.levels[level].labs[0].id}`);
    if (passed) toast(`ผ่านระดับ ${level} ของ ${t.name}!`, 'ok');
  }

  quizEngine(items, finish).start();
}

// ---------------- FINAL EXAM ----------------
/** ข้อสอบรวบยอดเปิดให้ทำได้หรือยัง — ผู้ดูแลเข้าได้เสมอเพื่อตรวจข้อสอบ */
const finalOpen = () => auth.isAdmin || store.all.unlockAll
  || finalReadiness(store.all, TRACKS).ready;

function vFinal() {
  crumbs([{ t: 'หน้าหลัก', href: '#/' }, { t: 'ข้อสอบรวบยอด' }]);
  setJulongCtx({ kind: 'home' });
  const rdy = finalReadiness(store.all, TRACKS);
  const rec = store.final;
  const open = finalOpen();

  view().innerHTML = `
    <div class="page-head"><h1>🎓 ข้อสอบรวบยอด</h1>
      <p>ข้อสอบชุดสุดท้าย ${FINAL_COUNT} ข้อ รวบรวมจากทุกหัวข้อทุกระดับ —
         ไม่รวมหมวดเอาชีวิตรอดซึ่งวัดการลงมือทำ ไม่ใช่ความรู้ที่ถามเป็นข้อได้</p></div>

    <div class="card" style="margin-bottom:16px;border-color:${open ? 'var(--acc)' : 'var(--line)'}">
      <div class="row" style="justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px">
        <div>
          <div style="font-size:17px;font-weight:700">${open ? '✅ ปลดล็อกแล้ว' : '🔒 ยังล็อกอยู่'}</div>
          <div class="muted" style="font-size:12.5px;margin-top:3px">
            เรียนจบแล้ว ${rdy.doneLevels}/${rdy.totalLevels} บท · ทุกบทต้องทำคะแนนได้ ${FINAL_UNLOCK_SCORE}% ขึ้นไป</div>
        </div>
        ${open ? `<button class="btn primary" id="start-final">📝 เริ่มทำข้อสอบ (${FINAL_COUNT} ข้อ)</button>` : ''}
      </div>
      <div class="bar" style="margin-top:12px"><div class="bar-fill" style="width:${Math.round(rdy.doneLevels / (rdy.totalLevels || 1) * 100)}%"></div></div>
      ${auth.isAdmin && !rdy.ready ? `<div class="muted" style="font-size:11.8px;margin-top:8px">
        ⚡ คุณเป็นผู้ดูแลระบบ จึงเข้าทำได้โดยไม่ต้องผ่านเงื่อนไข — ผู้เรียนทั่วไปยังถูกล็อกอยู่</div>` : ''}
    </div>

    <div class="card" style="margin-bottom:16px">
      <h3 style="margin:0 0 8px;font-size:14px">เกณฑ์</h3>
      <ul class="bul" style="margin:0">
        <li>ปลดล็อกเมื่อ<b>เรียนจบครบทุกบท</b> (อ่านบทเรียน · สอบผ่าน · ทำ Lab ครบ)
            และ<b>ทุกบททำคะแนนได้ ${FINAL_UNLOCK_SCORE}% ขึ้นไป</b></li>
        <li>ออก <b>${FINAL_COUNT} ข้อ</b> กระจายครบทั้ง ${rdy.totalLevels} บท — สุ่มใหม่ทุกครั้งที่ทำ</li>
        <li>สอบผ่านต้องได้ <b>${FINAL_PASS_SCORE}% ขึ้นไป</b> · ทำซ้ำได้ไม่จำกัด ระบบเก็บคะแนนทุกครั้งไว้ให้</li>
      </ul>
    </div>

    ${rec ? `<div class="card" style="margin-bottom:16px">
      <h3 style="margin:0 0 10px;font-size:14px">ผลของคุณ</h3>
      <div class="cert-stats" style="margin:0 0 6px">
        <div><b style="color:${rec.passed ? 'var(--ok)' : 'var(--warn)'}">${rec.best}%</b><span>คะแนนดีที่สุด</span></div>
        <div><b>${rec.attempts}</b><span>ครั้งที่ทำ</span></div>
        <div><b>${rec.passed ? '🏆' : '—'}</b><span>${rec.passed ? 'สอบผ่านแล้ว' : 'ยังไม่ผ่าน'}</span></div>
      </div>
      ${attemptsTable(rec, FINAL_PASS_SCORE)}
    </div>` : ''}

    ${rdy.ready ? '' : `<h2 class="sec">ยังเหลืออีก ${rdy.blockers.length} บท</h2>
      ${blockersByTrack(rdy.blockers).map(g => `<div class="card" style="margin-bottom:10px">
        <div style="font-weight:700;margin-bottom:6px">${g.icon} ${esc(g.trackName)}</div>
        <table class="tbl"><tr><th style="width:90px">บท</th><th>ยังขาด</th><th style="width:110px"></th></tr>
        ${g.levels.map(l => `<tr>
          <td style="font-family:var(--mono)">ระดับ ${l.level}</td>
          <td class="muted" style="font-size:12.5px">${l.miss.map(esc).join(' · ')}</td>
          <td><button class="btn sm ghost" data-go="#/learn/${g.track}/${l.level}">ไปทำ →</button></td></tr>`).join('')}
        </table></div>`).join('')}`}`;

  view().querySelectorAll('[data-go]').forEach(a => a.addEventListener('click', () => location.hash = a.dataset.go));
  $('#start-final')?.addEventListener('click', runFinal);
}

function runFinal() {
  if (!finalOpen()) { toast('ยังปลดล็อกข้อสอบรวบยอดไม่ได้', 'bad'); return vFinal(); }
  const items = buildFinalSet(TRACKS, FINAL_COUNT).map(shuffleOptions);
  const before = store.final;
  setJulongCtx({ kind: 'quiz', track: null, level: null });
  crumbs([{ t: 'หน้าหลัก', href: '#/' }, { t: 'ข้อสอบรวบยอด', href: '#/final' }, { t: 'กำลังสอบ' }]);

  view().innerHTML = `<div class="q-wrap">
    <div class="q-head">
      <div class="row"><span class="pill acc">🎓 ข้อสอบรวบยอด</span>
        <span class="diff insane">FINAL</span>
        ${before ? `<span class="pill">ครั้งที่ ${before.attempts + 1} · ดีที่สุด ${before.best}%</span>` : ''}</div>
      <div class="q-prog"><div id="qbar" style="width:0"></div></div>
      <div class="row" style="justify-content:space-between;align-items:center">
        <span class="muted" style="font-size:11.5px">🎲 ${items.length} ข้อ กระจายครบทุกหัวข้อทุกระดับ · เกณฑ์ผ่าน ${FINAL_PASS_SCORE}% · เฉลยหลังส่งคำตอบ</span>
        <span class="muted" style="font-family:var(--mono);font-size:12px" id="qcount"></span>
      </div>
    </div><div id="qbox"></div></div>`;

  function finish(st) {
    const right = st.correct.filter(Boolean).length;
    const pct = Math.round(right / items.length * 100);
    const passed = pct >= FINAL_PASS_SCORE;
    const gained = store.recordFinal(pct, passed, {
      asked: items.map(qid),
      wrong: items.filter((_, i) => !st.correct[i]).map(qid),
    });
    const rec = store.final;
    refreshChrome();

    // แยกคะแนนรายหัวข้อ — บอกได้ว่าควรกลับไปทบทวนเรื่องไหน
    const byTrack = new Map();
    items.forEach((q, i) => {
      const cur = byTrack.get(q.track) || { name: q.trackName, icon: q.icon, right: 0, total: 0 };
      cur.total++; if (st.correct[i]) cur.right++;
      byTrack.set(q.track, cur);
    });
    const trackRows = [...byTrack.values()]
      .sort((a, b) => a.right / a.total - b.right / b.total)
      .map(v => {
        const p = Math.round(v.right / v.total * 100);
        return `<tr><td>${v.icon} ${esc(v.name)}</td>
          <td style="text-align:right;font-family:var(--mono)">${v.right}/${v.total}</td>
          <td style="text-align:right;font-family:var(--mono);color:${p >= FINAL_PASS_SCORE ? 'var(--ok)' : 'var(--warn)'}">${p}%</td></tr>`;
      }).join('');

    const C = 2 * Math.PI * 62;
    view().innerHTML = `<div class="q-wrap"><div class="card result">
      <div class="score-ring"><svg width="150" height="150">
        <circle cx="75" cy="75" r="62" fill="none" stroke="#212837" stroke-width="11"></circle>
        <circle cx="75" cy="75" r="62" fill="none" stroke="${passed ? 'var(--ok)' : 'var(--warn)'}"
          stroke-width="11" stroke-linecap="round" stroke-dasharray="${C}" stroke-dashoffset="${C - C * pct / 100}"></circle>
      </svg><div class="val">${pct}%</div></div>
      <h2>${passed ? '👑 ผ่านข้อสอบรวบยอดแล้ว!' : '📚 ยังไม่ผ่าน ลองอีกครั้ง'}</h2>
      <p class="muted">ครั้งที่ ${rec.attempts} · ตอบถูก ${right}/${items.length} · เกณฑ์ ${FINAL_PASS_SCORE}%${gained ? ` · <b style="color:var(--ok)">+${gained} XP</b>` : ''}</p>
      ${rec.attempts > 1 ? `<p class="dim" style="font-size:12.2px">คะแนนดีที่สุดคือ <b>${rec.best}%</b></p>` : ''}
      <div class="row" style="justify-content:center;margin-top:16px">
        <button class="btn primary" id="again">ทำใหม่</button>
        <button class="btn" id="back">กลับหน้าข้อสอบรวบยอด</button>
      </div>

      <div class="attempts">
        <h4>คะแนนรายหัวข้อ</h4>
        <table class="tbl"><tr><th>หัวข้อ</th><th style="text-align:right">ตอบถูก</th><th style="text-align:right">%</th></tr>
        ${trackRows}
        </table>
      </div>

      ${attemptsTable(rec, FINAL_PASS_SCORE)}
      <div class="review"><h4 style="margin:0 0 8px;font-size:12px;color:var(--txt-mute);font-family:var(--mono)">สรุปรายข้อพร้อมเฉลย</h4>
        ${reviewList(items, st, { source: true })}
      </div></div></div>`;
    $('#again').addEventListener('click', runFinal);
    $('#back').addEventListener('click', () => { location.hash = '#/final'; vFinal(); });
    if (passed) toast('ผ่านข้อสอบรวบยอดแล้ว! 👑', 'ok');
  }

  quizEngine(items, finish).start();
}

// ---------------- LAB (ใช้ร่วมกับ survival) ----------------
/**
 * ปลายทางของปุ่มท้าย Lab — Lab ถัดไปในหัวข้อเดียวกัน และทางกลับไปบทเรียนที่มา
 * Lab ถัดไปจะข้ามระดับที่ผู้เรียนคนนี้ยังปลดล็อกไม่ได้
 */
function labNav(lab, trackId) {
  if (trackId === 'survival') {
    const i = SURVIVAL_LABS.findIndex(l => l.id === lab.id);
    const n = SURVIVAL_LABS[i + 1];
    return {
      group: 'หมวดนี้',
      back: '#/survival', backLabel: 'กลับไปหมวดเอาชีวิตรอด',
      next: n ? { href: `#/survive/${n.id}`, title: n.title } : null,
    };
  }
  const inTrack = ALL_LABS.filter(l => l.track === trackId);
  const i = inTrack.findIndex(l => l.id === lab.id);
  const n = inTrack.slice(i + 1).find(l => levelUnlocked(l.track, l.level));
  return {
    group: 'หัวข้อนี้',
    back: `#/learn/${trackId}/${lab.level}`, backLabel: `กลับไปบทเรียนระดับ ${lab.level}`,
    next: n ? { href: `#/lab/${n.track}/${n.id}`, title: n.title, level: n.level } : null,
  };
}

// นาฬิกาของหน้า Lab ที่เปิดอยู่ตอนนี้ — เก็บไว้เพื่อหยุดตอนออกจากหน้า
let activeTimer = null;
const stopLabTimer = () => { if (activeTimer) { activeTimer.destroy(); activeTimer = null; } };

function runLabView({ lab, trackId, backHref, hero, timeLimit = 0 }) {
  const done = new Array(lab.tasks.length).fill(false);
  let recorded = (store.labOf(trackId, lab.id) || {}).done;
  const prevBest = (store.labOf(trackId, lab.id) || {}).bestSeconds || 0;

  view().innerHTML = `
    ${hero}
    <div class="lab">
      <div id="term-mount"></div>
      <div class="lab-side">
        <div id="timer-slot"></div>
        <!-- ปุ่มจบ Lab อยู่เหนือรายการสิ่งที่ต้องทำ จะได้ไม่ต้องเลื่อนหาตอนทำเสร็จ -->
        <div id="nav-slot"></div>
        <div class="tasks">
          <h4>สิ่งที่ต้องทำ <span class="muted" style="font-weight:400;font-size:11.5px;font-family:var(--mono)">(<span id="tdone">0</span>/${lab.tasks.length})</span></h4>
          <div class="bar" style="margin:8px 0 4px"><div class="bar-fill" id="tbar" style="width:0"></div></div>
          <div id="tlist"></div>
          <button class="btn sm ghost block" id="toggle-hints" style="margin-top:10px">แสดงคำใบ้ทุกข้อ</button>
          <button class="btn sm ghost block" id="restart-lab" hidden style="margin-top:6px">↺ เริ่ม Lab นี้ใหม่</button>
        </div>
        <div class="cheat" id="cheat-slot"></div>
        <div class="cheat"><h5>หมายเหตุ</h5>
          <div style="font-family:var(--sans);font-size:11.8px;line-height:1.6">
            คำสั่งที่พิมพ์ผิดจะไม่ถูกนับว่าทำแล้ว — ต้องรันสำเร็จจริงเท่านั้น</div></div>
        <div id="debrief-slot"></div>
      </div>
    </div>`;

  // คำใบ้เปิด/ปิดแยกทีละข้อ — เดิมกดทีเดียวเปิดหมดทุกข้อจนเห็นคำตอบที่ยังไม่ถึงคิว
  const hintOpen = new Array(lab.tasks.length).fill(false);
  function renderTasks() {
    $('#tlist').innerHTML = lab.tasks.map((tk, i) => `
      <div class="task ${done[i] ? 'done' : ''}">
        <div class="chk">${done[i] ? '✓' : ''}</div>
        <div style="flex:1">
          <div class="tt">${tk.t}</div>
          ${hintOpen[i] && tk.hint ? `<div class="hint">💡 ${esc(tk.hint)}</div>` : ''}
        </div>
        ${tk.hint ? `<button class="hint-btn ${hintOpen[i] ? 'on' : ''}" data-hint="${i}"
          title="${hintOpen[i] ? 'ซ่อนคำใบ้ข้อนี้' : 'ดูคำใบ้ข้อนี้'}">💡</button>` : ''}
      </div>`).join('');
    $('#tlist').querySelectorAll('[data-hint]').forEach(b =>
      b.addEventListener('click', () => { const i = +b.dataset.hint; hintOpen[i] = !hintOpen[i]; renderTasks(); }));
    const n = done.filter(Boolean).length;
    $('#tdone').textContent = n;
    $('#tbar').style.width = (n / lab.tasks.length * 100) + '%';
    $('#toggle-hints').textContent = hintOpen.some(Boolean) ? 'ซ่อนคำใบ้ทั้งหมด' : 'แสดงคำใบ้ทุกข้อ';
  }
  $('#toggle-hints').addEventListener('click', () => {
    const anyOpen = hintOpen.some(Boolean);
    hintOpen.fill(!anyOpen);
    renderTasks();
  });

  // ปุ่มท้าย Lab: ไป Lab ถัดไป · กลับบทเรียนที่มา · กลับหน้าหลัก
  const nav = labNav(lab, trackId);
  let finished = false;
  function showFinish(usedSeconds = 0) {
    if (finished) return;
    finished = true;
    const timeLine = usedSeconds
      ? `<div style="font-size:11.8px;margin-bottom:8px;font-family:var(--mono);color:var(--txt-dim)">
          ใช้เวลา <b style="color:var(--ok)">${formatClock(usedSeconds)}</b>${timeLimit
        ? (usedSeconds <= timeLimit ? ' · ทันเวลาเป้าหมาย 🎯' : ' · ช้ากว่าเป้าหมาย')
        : ''}${prevBest && usedSeconds < prevBest ? ' · ทำลายสถิติเดิม!' : ''}</div>`
      : '';
    $('#nav-slot').innerHTML = `<div class="card" id="lab-finish" style="margin-bottom:12px;border-color:var(--ok)">
      <h4 style="margin:0 0 4px;font-size:13px;font-family:var(--mono);color:var(--ok)">✓ ทำครบทุกข้อแล้ว</h4>
      ${timeLine}
      ${nav.next ? `<div class="muted" style="font-size:11.8px;line-height:1.5;margin-bottom:10px">
        ถัดไป: ${esc(nav.next.title)}</div>`
      : `<div class="muted" style="font-size:11.8px;line-height:1.5;margin-bottom:10px">
        นี่คือ Lab สุดท้ายที่เปิดให้ทำใน${nav.group}แล้ว</div>`}
      <div class="row" style="gap:7px">
        ${nav.next ? '<button class="btn sm primary" data-nav="next">Next →</button>' : ''}
        <button class="btn sm" data-nav="back">↩ Return</button>
        <button class="btn sm ghost" data-nav="home">🏠 Home</button>
      </div>
      <div class="muted" style="font-size:11px;margin-top:8px">Return = ${esc(nav.backLabel)}</div>
    </div>`;
    const go = { next: nav.next && nav.next.href, back: backHref || nav.back, home: '#/' };
    $('#nav-slot').querySelectorAll('[data-nav]').forEach(b =>
      b.addEventListener('click', () => { location.hash = go[b.dataset.nav]; }));
  }

  // ---------- จับเวลา ----------
  // Lab ปกตินับขึ้นเฉย ๆ · เอาชีวิตรอดนับถอยหลังจากเวลาเป้าหมายของเหตุการณ์
  const timer = createLabTimer({
    limit: timeLimit,
    onExpire: () => {
      if (!julong) return;
      julong.defeat({
        title: 'หมดเวลาแล้ว',
        sub: `เป้าหมายคือ ${formatClock(timeLimit)} — ทำได้ ${done.filter(Boolean).length}/${lab.tasks.length} ข้อ`,
        onRetry: () => { term.reset(); location.reload(); },
      });
    },
  });
  activeTimer = timer;
  $('#timer-slot').appendChild(timer.el);
  if (prevBest) {
    const badge = h(`<div class="lab-best">สถิติของคุณ <b>${formatClock(prevBest)}</b></div>`);
    $('#timer-slot').appendChild(badge);
  }

  // บอกจูล่งว่ากำลังทำ Lab ไหน ค้างข้อไหน จะได้ใบ้ได้ตรงจุด
  setJulongCtx({
    kind: 'lab', track: trackId, labTitle: strip0(lab.title),
    device: lab.device, tasks: lab.tasks, done,
  });

  const isGui = lab.device === 'windows-gui';
  let replaying = false;            // ระหว่างเล่นคำสั่งเก่าซ้ำ ไม่ต้องเด้ง toast รบกวน
  let cheered = false;              // จูล่งแสดงความยินดีไปแล้วในรอบนี้หรือยัง
  const term = (isGui ? createWindowsGui : createTerminal)({
    device: lab.device, initial: lab.init || {},
    onExec: ({ state, history }) => {
      let changed = false;
      lab.tasks.forEach((tk, i) => {
        if (done[i]) return;
        let ok = false;
        try { ok = !!tk.check(state, history); } catch { ok = false; }
        if (ok) { done[i] = true; changed = true; }
      });
      if (!changed) return;
      renderTasks();
      const n = done.filter(Boolean).length;
      // เก็บคำสั่งที่รันสำเร็จไว้ด้วย จะได้กลับมาทำต่อจากตรงนี้ได้
      const finished = n === lab.tasks.length;
      // เวลาที่ใช้นับเฉพาะรอบที่ลงมือทำจริง — ตอนเล่นคำสั่งเก่าซ้ำไม่นับ
      const usedSeconds = finished && !replaying ? timer.stop({ finished: true }) : 0;
      store.recordLab(trackId, lab.id, n, lab.tasks.length, isGui ? null : history, usedSeconds);
      refreshChrome();
      if (finished) {
        showFinish(usedSeconds);
        // จูล่งโผล่มาแสดงความยินดีทุกครั้งที่ทำจบในรอบนี้ (แม้เคยผ่านมาแล้วก็ยินดีด้วยอีก)
        // แต่ไม่โผล่ตอนเล่นคำสั่งเก่าซ้ำตอนกลับมาทำต่อ เพราะผู้ใช้ยังไม่ได้ลงมือทำอะไร
        if (!cheered && !replaying && julong) {
          cheered = true;
          julong.celebrate({
            title: `ผ่าน ${strip0(lab.title)} แล้ว`,
            sub: `ครบทั้ง ${lab.tasks.length} ข้อ`,
          });
        }
        if (!recorded) {
          recorded = true;
          toast('🎉 ทำสำเร็จครบทุกข้อ!', 'ok');
          if (lab.debrief) {
            $('#debrief-slot').innerHTML = `<div class="card" style="margin-top:12px">
              <h4 style="margin:0 0 8px;font-size:13px;font-family:var(--mono);color:var(--ok)">📋 DEBRIEF</h4>
              <div class="debrief">${lab.debrief}</div></div>`;
          }
        }
        if (!replaying) $('#nav-slot').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      } else if (!replaying) toast('✅ ผ่านอีกหนึ่งข้อ', 'ok');
    },
  });
  $('#cheat-slot').innerHTML = isGui
    ? `<h5>วิธีใช้หน้าจอ GUI</h5>
       <div style="font-family:var(--sans);font-size:11.8px;line-height:1.7">
         • <b>ดับเบิลคลิก</b>ไอคอนบนเดสก์ท็อปเพื่อเปิดโปรแกรม<br>
         • ลากแถบหัวหน้าต่างเพื่อย้าย · ปุ่ม – ย่อ · ✕ ปิด<br>
         • ปุ่ม <b>Start</b> มุมล่างซ้ายมีรายการโปรแกรมทั้งหมด<br>
         • มี <b>Command Prompt</b> ให้ใช้ด้วยถ้าอยากพิมพ์คำสั่ง
       </div>`
    : `<h5>คีย์ลัด</h5>
       <div>↑ / ↓ — เรียกคำสั่งเก่า</div>
       <div>Tab — เติมคำสั่งอัตโนมัติ</div>
       <div>Ctrl+L — ล้างหน้าจอ</div>
       <div>? — ดูคำสั่งที่ใช้ได้</div>`;
  $('#term-mount').appendChild(term.el);
  renderTasks();

  // ---- กลับมาทำต่อจากที่ค้างไว้ ----
  // เล่นคำสั่งที่เคยรันสำเร็จซ้ำเข้า emulator เพื่อคืนสถานะเดิม ไม่ต้องพิมพ์ใหม่ทั้งหมด
  const saved = (store.labOf(trackId, lab.id) || {}).history || [];
  if (!isGui && saved.length && term.runSilent) {
    replaying = true;
    saved.forEach(c => { try { term.runSilent(c); } catch { /* คำสั่งเก่าใช้ไม่ได้แล้วก็ข้าม */ } });
    replaying = false;
    renderTasks();
    const n = done.filter(Boolean).length;
    if (n === lab.tasks.length) showFinish();
    toast(`↩ ทำต่อจากที่ค้างไว้ — เล่นคำสั่งเดิม ${saved.length} คำสั่งให้แล้ว (${n}/${lab.tasks.length})`, 'ok');
    $('#restart-lab').hidden = false;
  }
  $('#restart-lab').addEventListener('click', () => {
    store.clearLabProgress(trackId, lab.id);
    location.reload();
  });

  term.focus();
}

function vLab(trackId, labId) {
  const lab = labById(trackId, labId);
  if (!lab) return vNotFound();
  // พิมพ์ URL ตรงมาก็ข้ามด่านไม่ได้ — เงื่อนไขเดียวกับหน้า Learning Path
  if (!levelUnlocked(trackId, lab.level)) {
    toast(unlockMsg(trackId, lab.level), 'bad');
    location.hash = `#/track/${trackId}`;
    return;
  }
  const t = trackById(trackId), l = levelOf(lab.level);
  crumbs([{ t: 'หน้าหลัก', href: '#/' }, { t: t.name, href: `#/track/${trackId}` },
  { t: `L${lab.level}`, href: `#/learn/${trackId}/${lab.level}` }, { t: 'Lab' }]);

  runLabView({
    lab, trackId,
    hero: `<div class="room-hero" style="--hero:${l.color}1f">
      <div class="room-ico">${DEVICE_ICONS[lab.device]
        ? `<img class="dev-ico" src="${DEVICE_ICONS[lab.device]}" alt="${esc(DEVICE_SHORT[lab.device] || '')}">`
        : '🧪'}</div>
      <div class="room-meta">
        <div class="row" style="gap:7px">
          <span class="pill">${t.icon} ${t.name}</span>${diffPill(lab.level)}
          <span class="pill">${DEVICE_LABELS[lab.device] || lab.device}</span>
        </div>
        <h1>${lab.title}</h1><p>${lab.brief}</p>
        ${lab.img ? `<img class="lab-img" src="${esc(lab.img)}" alt="ภาพประกอบของ Lab" loading="lazy">` : ''}
      </div></div>`,
  });
}

// ---------------- SURVIVAL ----------------
function svCard(l) {
  const rec = store.labOf('survival', l.id);
  const sev = severityLabel[l.severity] || severityLabel.high;
  const dif = difficultyLabel[l.difficulty] || difficultyLabel.medium;
  return `<div class="sv-card" style="--sv:${sev.color}" data-go="#/survive/${l.id}">
    <div class="sv-top">
      <div class="sv-ico">${l.icon}</div>
      <div style="flex:1">
        <div class="row" style="gap:6px;margin-bottom:5px">
          <span class="diff ${dif.cls}">${dif.th}</span>
          <span class="pill" style="color:${sev.color};border-color:${sev.color}55">${sev.icon} ${sev.th}</span>
          <span class="pill">⏱ ${l.time}</span>
          <span class="pill">${DEVICE_LABELS[l.device] || l.device}</span>
        </div>
        <h3>${l.title}</h3>
      </div>
      ${rec && rec.done ? '<span class="pill ok">✓ รอด</span>' : rec && rec.best ? `<span class="pill warn">${rec.best}/${l.tasks.length}</span>` : ''}
    </div>
    <div class="sv-story">${l.story}</div>
    <div class="sv-impact">⚠️ ${l.impact}</div>
  </div>`;
}

let svFilter = { diff: 'all', device: 'all', status: 'all' };

function vSurvival() {
  crumbs([{ t: 'หน้าหลัก', href: '#/' }, { t: 'เอาชีวิตรอด' }]);
  const d = survivalDone();
  const byDiff = {};
  SURVIVAL_LABS.forEach(l => { byDiff[l.difficulty] = (byDiff[l.difficulty] || 0) + 1; });
  const devices = [...new Set(SURVIVAL_LABS.map(l => l.device))];

  view().innerHTML = `
    <div class="room-hero" style="--hero:rgba(230,57,74,.3)">
      <div class="room-ico">🔥</div>
      <div class="room-meta">
        <span class="pill acc">SURVIVAL MODE</span>
        <h1>เอาชีวิตรอด <span class="muted" style="font-size:16px;font-weight:400">${SURVIVAL_LABS.length} เหตุการณ์</span></h1>
        <p>เหตุการณ์จริงที่คุณจะเจอหน้างาน — ไม่มีคู่มือทีละขั้น มีแต่<b>อาการ ความกดดัน และเวลา</b>
           แต่ละเหตุการณ์มีสรุปบทเรียน (debrief) ให้อ่านเมื่อแก้ได้สำเร็จ</p>
      </div>
      <div class="room-side">${ring(Math.round(d / SURVIVAL_LABS.length * 100), 96, 'var(--acc)')}
        <div class="muted" style="font-size:10.5px;margin-top:6px;font-family:var(--mono)">รอดแล้ว ${d}/${SURVIVAL_LABS.length}</div></div>
    </div>

    <div class="card" style="padding:12px 14px;margin-bottom:16px">
      <div class="row" style="gap:16px;align-items:flex-start">
        <div>
          <div class="muted" style="font-size:10px;letter-spacing:1px;margin-bottom:6px;font-family:var(--mono)">ความยาก</div>
          <div class="row" id="s-diff" style="gap:6px">
            <span class="pill ${svFilter.diff === 'all' ? 'acc' : ''}" data-v="all" style="cursor:pointer">ทั้งหมด</span>
            ${Object.entries(difficultyLabel).map(([k, v]) =>
      `<span class="diff ${v.cls}" data-v="${k}" style="cursor:pointer;opacity:${svFilter.diff === 'all' || svFilter.diff === k ? 1 : .4}">${v.th} ${byDiff[k] || 0}</span>`).join('')}
          </div>
        </div>
        <div>
          <div class="muted" style="font-size:10px;letter-spacing:1px;margin-bottom:6px;font-family:var(--mono)">ระบบ</div>
          <div class="row" id="s-device" style="gap:6px">
            <span class="pill ${svFilter.device === 'all' ? 'acc' : ''}" data-v="all" style="cursor:pointer">ทั้งหมด</span>
            ${devices.map(dv => `<span class="pill ${svFilter.device === dv ? 'acc' : ''}" data-v="${dv}" style="cursor:pointer">${DEVICE_SHORT[dv] || dv}</span>`).join('')}
          </div>
        </div>
        <div>
          <div class="muted" style="font-size:10px;letter-spacing:1px;margin-bottom:6px;font-family:var(--mono)">สถานะ</div>
          <div class="row" id="s-status" style="gap:6px">
            ${[['all', 'ทั้งหมด'], ['todo', 'ยังไม่รอด'], ['done', 'รอดแล้ว']]
      .map(([v, t]) => `<span class="pill ${svFilter.status === v ? 'acc' : ''}" data-v="${v}" style="cursor:pointer">${t}</span>`).join('')}
          </div>
        </div>
      </div>
    </div>

    <div id="svgrid"></div>`;

  const order = { easy: 0, medium: 1, hard: 2, insane: 3 };
  const shown = SURVIVAL_LABS.filter(l => {
    const rec = store.labOf('survival', l.id) || {};
    if (svFilter.diff !== 'all' && l.difficulty !== svFilter.diff) return false;
    if (svFilter.device !== 'all' && l.device !== svFilter.device) return false;
    if (svFilter.status === 'done' && !rec.done) return false;
    if (svFilter.status === 'todo' && rec.done) return false;
    return true;
  }).sort((a, b) => (order[a.difficulty] ?? 9) - (order[b.difficulty] ?? 9));

  if (!shown.length) {
    $('#svgrid').innerHTML = `<div class="empty"><div class="big">🔍</div><p>ไม่มีเหตุการณ์ที่ตรงกับตัวกรอง</p></div>`;
  } else {
    const groups = {};
    shown.forEach(l => (groups[l.difficulty] ||= []).push(l));
    $('#svgrid').innerHTML = Object.entries(groups).map(([k, labs]) => {
      const v = difficultyLabel[k] || difficultyLabel.medium;
      return `<h2 class="sec">ระดับ ${v.th} <span class="muted" style="font-weight:400">(${labs.length})</span></h2>
      <div class="grid g2">${labs.map(svCard).join('')}</div>`;
    }).join('');
  }

  const wire = (sel, key) => $(sel).querySelectorAll('[data-v]').forEach(e =>
    e.addEventListener('click', () => { svFilter[key] = e.dataset.v; vSurvival(); }));
  wire('#s-diff', 'diff'); wire('#s-device', 'device'); wire('#s-status', 'status');
  view().querySelectorAll('[data-go]').forEach(c => c.addEventListener('click', () => location.hash = c.dataset.go));
}

function vSurvive(id) {
  const lab = SURVIVAL_LABS.find(l => l.id === id);
  if (!lab) return vNotFound();
  const sev = severityLabel[lab.severity] || severityLabel.high;
  const dif = difficultyLabel[lab.difficulty] || difficultyLabel.medium;
  crumbs([{ t: 'หน้าหลัก', href: '#/' }, { t: 'เอาชีวิตรอด', href: '#/survival' }, { t: lab.title }]);

  runLabView({
    lab, trackId: 'survival',
    timeLimit: parseDuration(lab.time),
    hero: `
      <div class="alarm">
        <div class="hdr"><span class="blink">🚨</span> INCIDENT · ${sev.th} · แจ้งโดย ${esc(lab.caller)} · เป้าหมาย ${lab.time}</div>
        <div style="font-size:13.6px;line-height:1.7">${lab.story}</div>
      </div>
      <div class="room-hero" style="--hero:${sev.color}2a">
        <div class="room-ico">${lab.icon}</div>
        <div class="room-meta">
          <div class="row" style="gap:7px">
            <span class="diff ${dif.cls}">ความยาก ${dif.th}</span>
            <span class="pill" style="color:${sev.color};border-color:${sev.color}55">${sev.icon} ผลกระทบ${sev.th}</span>
            <span class="pill">${DEVICE_LABELS[lab.device] || lab.device}</span>
          </div>
          <h1>${lab.title}</h1>
          <p>⚠️ <b>ผลกระทบ:</b> ${lab.impact}</p>
        </div>
      </div>`,
  });
}

// ---------------- LABS LIST ----------------
let labFilter = { track: 'all', level: 'all', status: 'all' };
function vLabs() {
  crumbs([{ t: 'หน้าหลัก', href: '#/' }, { t: 'Lab ทั้งหมด' }]);
  const doneCount = ALL_LABS.filter(l => (store.labOf(l.track, l.id) || {}).done).length;
  const steps = ALL_LABS.reduce((a, l) => a + l.tasks.length, 0);
  const lockedCount = ALL_LABS.filter(l => !levelUnlocked(l.track, l.level)).length;

  view().innerHTML = `
    <div class="page-head">
      <h1>Lab ทั้งหมด <span class="muted" style="font-size:16px;font-weight:400">${ALL_LABS.length} ชุด · ${steps} ขั้นตอน</span></h1>
      <p>ทุก Lab ตรวจผลจากสถานะจริงของอุปกรณ์ — ทำสำเร็จแล้ว <b style="color:var(--ok)">${doneCount}</b> จาก ${ALL_LABS.length}
      ${lockedCount ? `· <span class="muted">🔒 ยังล็อกอยู่ ${lockedCount} ชุด (ผ่านแบบทดสอบระดับก่อนหน้าเพื่อปลดล็อก)</span>` : ''}</p>
    </div>
    <div class="card" style="padding:12px 14px;margin-bottom:16px">
      <div class="row" style="gap:16px;align-items:flex-start">
        ${[['หัวข้อ', 'f-track', [['all', 'ทั้งหมด'], ...TRACKS.map(t => [t.id, `${t.emoji} ${t.name}`])], labFilter.track],
      ['ระดับ', 'f-level', [['all', 'ทั้งหมด'], ...LEVELS.map(l => [String(l.n), 'L' + l.n])], labFilter.level],
      ['สถานะ', 'f-status', [['all', 'ทั้งหมด'], ['todo', 'ยังไม่เสร็จ'], ['done', 'สำเร็จแล้ว']], labFilter.status]]
      .map(([lbl, fid, opts, cur]) => `<div>
        <div class="muted" style="font-size:10px;letter-spacing:1px;margin-bottom:6px;font-family:var(--mono)">${lbl}</div>
        <div class="row" id="${fid}" style="gap:6px">
          ${opts.map(([v, t]) => `<span class="pill ${cur === v ? 'acc' : ''}" data-v="${v}" style="cursor:pointer">${t}</span>`).join('')}
        </div></div>`).join('')}
      </div>
    </div>
    <div id="labgrid"></div>`;

  const shown = ALL_LABS.filter(l => {
    const rec = store.labOf(l.track, l.id) || {};
    if (labFilter.track !== 'all' && l.track !== labFilter.track) return false;
    if (labFilter.level !== 'all' && String(l.level) !== labFilter.level) return false;
    if (labFilter.status === 'done' && !rec.done) return false;
    if (labFilter.status === 'todo' && rec.done) return false;
    return true;
  });

  if (!shown.length) $('#labgrid').innerHTML = `<div class="empty"><div class="big">🔍</div><p>ไม่มี Lab ที่ตรงกับตัวกรอง</p></div>`;
  else {
    const groups = {};
    shown.forEach(l => (groups[l.track] ||= []).push(l));
    $('#labgrid').innerHTML = Object.entries(groups).map(([tid, labs]) => {
      const t = trackById(tid);
      return `<h2 class="sec">${t.icon} ${t.name} <span class="muted" style="font-weight:400">(${labs.length})</span></h2>
      <div class="grid g2">${labs.sort((a, b) => a.level - b.level).map(l => {
        const rec = store.labOf(l.track, l.id), n = rec ? (rec.best || 0) : 0;
        // ระดับที่ยังไม่ปลดล็อกก็ยังแสดงให้เห็นว่ามีอะไรรออยู่ แต่กดเข้าไม่ได้ — ตรงกับหน้า Learning Path
        const open = levelUnlocked(l.track, l.level);
        return `<div class="tk-card ${open ? '' : 'locked'}"
          ${open ? `data-go="#/lab/${l.track}/${l.id}"` : `data-lock="${l.track}:${l.level}"`}>
          <div class="row" style="justify-content:space-between;align-items:flex-start">
            <div style="flex:1">${diffPill(l.level)}<h3 style="font-size:14.5px;margin:7px 0 0">${l.title}</h3></div>
            ${!open ? '<span class="pill lock">🔒 ล็อก</span>'
        : rec && rec.done ? '<span class="pill ok">✓ สำเร็จ</span>' : n ? `<span class="pill warn">${n}/${l.tasks.length}</span>` : ''}
          </div>
          <div style="font-size:12.4px;color:var(--txt-mute);line-height:1.5">${l.brief}</div>
          <div class="row" style="font-size:11px;color:var(--txt-mute)">
            <span class="pill">${DEVICE_LABELS[l.device]}</span><span>${l.tasks.length} ขั้นตอน</span></div>
        </div>`;
      }).join('')}</div>`;
    }).join('');
  }

  const wire = (sel, key) => $(sel).querySelectorAll('[data-v]').forEach(e =>
    e.addEventListener('click', () => { labFilter[key] = e.dataset.v; vLabs(); }));
  wire('#f-track', 'track'); wire('#f-level', 'level'); wire('#f-status', 'status');
  view().querySelectorAll('[data-go]').forEach(c => c.addEventListener('click', () => location.hash = c.dataset.go));
  view().querySelectorAll('[data-lock]').forEach(c => c.addEventListener('click', () => {
    const [tid, lv] = c.dataset.lock.split(':');
    toast(`${trackById(tid).name}: ${unlockMsg(tid, lv)}`, 'bad');
  }));
}

// ---------------- TERMINAL PLAYGROUND ----------------
let pgDevice = 'cisco';
function vTerminal() {
  crumbs([{ t: 'หน้าหลัก', href: '#/' }, { t: 'Command Prompt' }]);
  view().innerHTML = `
    <div class="page-head">
      <h1>Command Prompt</h1>
      <p>ห้องฝึกอิสระ ไม่มีโจทย์กำกับ — ทุกอุปกรณ์จำลองสถานะจริง พิมพ์ <code>?</code> เพื่อดูคำสั่งที่รองรับ</p>
    </div>
    <div class="row" id="devsel" style="margin-bottom:14px">
      ${Object.keys(DEVICE_LABELS).map(d => `<button class="btn sm ${d === pgDevice ? 'primary' : ''}" data-d="${d}">${DEVICE_LABELS[d]}</button>`).join('')}
    </div>
    <div id="pg"></div>
    <div class="card" id="samples-card" style="margin-top:14px">
      <h3 style="margin:0 0 8px;font-size:13px;font-family:var(--mono)">ตัวอย่างคำสั่ง (คลิกเพื่อรัน)</h3>
      <div id="samples" class="row" style="gap:6px"></div>
    </div>`;

  $('#devsel').querySelectorAll('[data-d]').forEach(b =>
    b.addEventListener('click', () => { pgDevice = b.dataset.d; vTerminal(); }));

  // หน้าจอ GUI เป็นเดสก์ท็อปจำลอง ไม่ใช่หน้าจอพิมพ์คำสั่ง
  const isGui = pgDevice === 'windows-gui';
  const term = isGui
    ? createWindowsGui({ device: pgDevice, initial: {} })
    // อุปกรณ์อย่าง Cisco มีคำสั่งคนละชุดในแต่ละโหมด — ถ้าไม่รีเฟรชหลังรันคำสั่ง
    // ผู้เรียนจะเข้า config mode แล้วยังเห็นตัวอย่างของ user mode ค้างอยู่
    : createTerminal({ device: pgDevice, height: '54vh', onExec: () => showSamples() });
  $('#pg').appendChild(term.el);
  term.focus();

  if (isGui) {
    // เดสก์ท็อปไม่มี runSilent — แทนด้วยวิธีใช้หน้าจอ
    $('#samples-card').innerHTML = `
      <h3 style="margin:0 0 8px;font-size:13px;font-family:var(--mono)">วิธีใช้หน้าจอ GUI</h3>
      <div style="font-size:12px;line-height:1.8">
        • <b>ดับเบิ้ลคลิก</b>ไอคอนบนเดสก์ท็อปเพื่อเปิดโปรแกรม<br>
        • ลากแถบหัวหน้าต่างเพื่อย้าย · ปุ่ม – ย่อ · ✕ ปิด<br>
        • ปุ่ม <b>Start</b> มุมล่างซ้ายมีรายการโปรแกรมทั้งหมด<br>
        • มี <b>Command Prompt</b> ให้ใช้ด้วยถ้าอยากพิมพ์คำสั่ง
      </div>`;
    return;
  }

  showSamples();

  function showSamples() {
    const box = $('#samples');
    if (!box) return;                                  // เปลี่ยนหน้าไปแล้ว
    const list = term.device.completions ? term.device.completions().slice(0, 14) : [];
    box.innerHTML = list.map(c => `<span class="pill" style="cursor:pointer" data-c="${esc(c)}">${esc(c)}</span>`).join('');
    box.querySelectorAll('[data-c]').forEach(p =>
      p.addEventListener('click', () => { term.runSilent(p.dataset.c); term.focus(); }));
  }
}

// ---------------- PROGRESS ----------------
function vProgress() {
  crumbs([{ t: 'หน้าหลัก', href: '#/' }, { t: 'ความคืบหน้า' }]);
  const tp = tierProgress(store.xp), cur = LEVELS[tp.t - 1];
  const frdy = finalReadiness(store.all, TRACKS);
  const fin = store.final;

  view().innerHTML = `
    <div class="page-head"><h1>ความคืบหน้าของคุณ</h1>
      <p>เก็บไว้ในเบราว์เซอร์ของคุณเอง แยกตามบัญชีผู้ใช้ ไม่ได้ส่งออกไปที่ไหน</p></div>

    <div class="card" style="display:flex;gap:22px;align-items:center;flex-wrap:wrap;margin-bottom:16px">
      <div style="font-size:42px">${cur.icon}</div>
      <div style="flex:1;min-width:220px">
        <div class="muted" style="font-size:10.5px;letter-spacing:1.5px;font-family:var(--mono)">RANK ปัจจุบัน</div>
        <div style="font-size:19px;font-weight:700">${cur.name} — ${cur.th}</div>
        <div class="muted" style="font-size:12.3px;margin-bottom:8px">${cur.desc}</div>
        <div class="bar"><div class="bar-fill" style="width:${tp.pct}%"></div></div>
        <div class="row" style="justify-content:space-between;font-family:var(--mono);font-size:10.5px;color:var(--txt-mute);margin-top:5px">
          <span>${store.xp} XP</span><span>${tp.max ? 'สูงสุดแล้ว' : tp.hi + ' XP'}</span></div>
      </div>
    </div>

    <h2 class="sec">รายหัวข้อ</h2>
    <table class="tbl">
      <tr><th>หัวข้อ</th>${widestLevels().map(l => `<th style="text-align:center">L${l.n}</th>`).join('')}<th>รวม</th><th>ใบประกาศ</th></tr>
      ${TRACKS.map(t => `<tr><td><b>${t.icon} ${t.name}</b></td>
        ${widestLevels().map(l => {
    if (!t.levels[l.n]) return '<td style="text-align:center" class="muted">—</td>';
    const s = levelStatus(t.id, l.n);
    const icon = !s.unlocked ? '🔒' : s.passed && s.labsDone === s.labsTotal ? '🟢' : s.passed ? '🟡' : s.read ? '⚪' : '·';
    const qt = s.quiz ? `ดีที่สุด ${s.quiz.best}% · สอบไปแล้ว ${s.quiz.attempts} ครั้ง` : 'ยังไม่เคยสอบ';
    return `<td style="text-align:center" title="${qt} · lab ${s.labsDone}/${s.labsTotal}">${icon}</td>`;
  }).join('')}
        <td style="font-family:var(--mono);color:var(--acc-hi)">${trackPct(t.id)}%</td>
        <td>${trackCertified(t.id) ? '🏅' : '—'}</td></tr>`).join('')}
    </table>
    <div class="muted" style="font-size:11.5px">🟢 ผ่านครบ · 🟡 ผ่านแบบทดสอบ · ⚪ อ่านแล้ว · 🔒 ยังล็อก</div>
    <div class="muted" style="font-size:11.5px">เอาเมาส์ชี้ที่สัญลักษณ์เพื่อดูคะแนนและจำนวนครั้งที่สอบของบทนั้น</div>

    <h2 class="sec">🎓 ข้อสอบรวบยอด</h2>
    <div class="card" style="cursor:pointer" data-go="#/final">
      <div class="row" style="justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px">
        <div>
          <div style="font-weight:700">${finalOpen() ? '✅ ปลดล็อกแล้ว' : '🔒 ยังล็อกอยู่'}
            ${fin ? `<span class="pill ${fin.passed ? 'ok' : 'warn'}">ดีที่สุด ${fin.best}% · ${fin.attempts} ครั้ง</span>` : ''}</div>
          <div class="muted" style="font-size:12.3px;margin-top:3px">
            เรียนจบแล้ว ${frdy.doneLevels}/${frdy.totalLevels} บท · ทุกบทต้องได้ ${FINAL_UNLOCK_SCORE}% ขึ้นไปจึงจะเปิดข้อสอบ ${FINAL_COUNT} ข้อชุดสุดท้าย</div>
        </div>
        <button class="btn sm ghost" data-go="#/final">ดูรายละเอียด →</button>
      </div>
      <div class="bar" style="margin-top:11px"><div class="bar-fill" style="width:${Math.round(frdy.doneLevels / (frdy.totalLevels || 1) * 100)}%"></div></div>
    </div>

    <h2 class="sec">🔥 เอาชีวิตรอด</h2>
    <div class="grid g3">
      ${SURVIVAL_LABS.map(l => {
    const rec = store.labOf('survival', l.id);
    return `<div class="card" style="padding:11px 13px;cursor:pointer" data-go="#/survive/${l.id}">
      <div class="row" style="gap:8px"><div style="font-size:19px">${l.icon}</div>
      <div style="flex:1;font-size:12.8px">${l.title}</div>
      ${rec && rec.done ? '<span class="pill ok">✓</span>' : `<span class="pill">${rec ? rec.best : 0}/${l.tasks.length}</span>`}</div></div>`;
  }).join('')}
    </div>

    ${store.all.unlockAll ? `<div class="note" style="margin-top:18px">
      🔓 <b>บัญชีนี้ถูกปลดล็อกทุกระดับโดยผู้ดูแลระบบ</b> — เข้าบทเรียนได้ทุกระดับโดยไม่ต้องไล่สอบตามลำดับ
      แต่<b>ใบประกาศยังต้องผ่านแบบทดสอบและ Lab จริง</b>เท่านั้น</div>` : ''}

    ${serverUp ? '' : `<h2 class="sec">สำรองข้อมูล</h2>
    <div class="card">
      <div class="muted" style="font-size:12.5px;margin-bottom:12px">
        โหมดออฟไลน์ไม่มีเซิร์ฟเวอร์เก็บความคืบหน้าให้ และไม่มีผู้ดูแลระบบมาช่วยกู้
        จึงต้องดาวน์โหลดเก็บไว้เอง ถ้าล้างข้อมูลเบราว์เซอร์แล้วจะหายถาวร</div>
      <div class="row">
        <button class="btn sm" id="exp">ดาวน์โหลดความคืบหน้า (.json)</button>
        <button class="btn sm" id="imp">นำเข้าไฟล์</button>
        <button class="btn sm danger" id="rst">ล้างความคืบหน้าของฉัน</button>
        <input type="file" id="impf" accept="application/json" hidden>
      </div>
    </div>`}`;

  view().querySelectorAll('[data-go]').forEach(c => c.addEventListener('click', () => location.hash = c.dataset.go));
  if (!serverUp) bindBackupButtons();
}

/** ปุ่มสำรอง/นำเข้า/ล้าง — ใช้เฉพาะโหมดออฟไลน์ที่ไม่มีผู้ดูแลระบบมาช่วย */
function bindBackupButtons() {
  $('#exp').addEventListener('click', () => {
    const blob = new Blob([store.export()], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `asd-academy-${auth.username}.json`;
    a.click(); URL.revokeObjectURL(a.href);
  });
  $('#imp').addEventListener('click', () => $('#impf').click());
  $('#impf').addEventListener('change', e => {
    const f = e.target.files[0]; if (!f) return;
    const r = new FileReader();
    r.onload = () => {
      if (store.import(r.result)) { toast('นำเข้าเรียบร้อย', 'ok'); refreshChrome(); vProgress(); }
      else toast('ไฟล์ไม่ถูกต้อง', 'bad');
    };
    r.readAsText(f);
  });
  $('#rst').addEventListener('click', () => {
    if (confirm('ล้างความคืบหน้าทั้งหมดของบัญชีนี้ใช่หรือไม่?')) {
      store.reset(); refreshChrome(); vProgress(); toast('ล้างแล้ว');
    }
  });
}

// ---------------- CERTIFICATE ----------------
function certCard(t) {
  const ok = trackCertified(t.id);
  const u = auth.current;
  const lv = levelsOf(t.id);
  const rec = store.quizOf(t.id, maxLevel(t.id));
  const avg = Math.round(lv.reduce((a, l) => a + ((store.quizOf(t.id, l) || {}).best || 0), 0) / (lv.length || 1));
  const labs = ALL_LABS.filter(l => l.track === t.id).length;
  const date = ok && rec ? new Date(rec.at).toLocaleDateString('th-TH', { year: 'numeric', month: 'long', day: 'numeric' }) : '—';
  return `<div class="cert ${ok ? '' : 'locked'}" style="margin-bottom:18px">
    <div class="cert-seal">${ok ? '🏅' : '🔒'}</div>
    <h2>Certificate of Completion</h2>
    <div class="what">ขอมอบใบประกาศนียบัตรฉบับนี้ให้แก่</div>
    <div class="who">${esc(u.display || u.username)}</div>
    <div class="what">ผู้สำเร็จหลักสูตร <span class="track-name">${t.icon} ${t.name}</span><br>
      ครบทั้ง ${lv.length} ระดับ ของหัวข้อนี้</div>
    <div class="cert-stats">
      <div><b>${avg}%</b><span>คะแนนเฉลี่ย</span></div>
      <div><b>${lv.length}/${lv.length}</b><span>ระดับ</span></div>
      <div><b>${labs}</b><span>Lab</span></div>
    </div>
    <div class="cert-foot">
      <span>ออกให้เมื่อ ${date}</span>
      <span>รหัสอ้างอิง ${ok ? certCode(t.id) : '––––––––'}</span>
    </div>
    ${ok ? `<div class="no-print" style="margin-top:16px"><button class="btn primary" data-print="1">🖨️ พิมพ์ / บันทึกเป็น PDF</button></div>`
      : `<div class="no-print muted" style="margin-top:14px;font-size:12.5px">
         ต้องผ่านแบบทดสอบทั้ง ${lv.length} ระดับ และทำ Lab ครบทุกชุดของหัวข้อนี้ก่อน</div>`}
  </div>`;
}

function vCertificate() {
  crumbs([{ t: 'หน้าหลัก', href: '#/' }, { t: 'ใบประกาศนียบัตร' }]);
  const u = auth.current;
  const gotAll = allCertified();
  const totalLabs = ALL_LABS.length + SURVIVAL_LABS.length;
  const doneLabs = ALL_LABS.filter(l => (store.labOf(l.track, l.id) || {}).done).length + survivalDone();

  view().innerHTML = `
    <div class="page-head no-print">
      <h1>ใบประกาศนียบัตร</h1>
      <p>ได้รับเมื่อ<b>ผ่านแบบทดสอบครบทุกระดับ</b> และ<b>ทำ Lab ครบทุกชุด</b>ของหัวข้อนั้น
         — ใบ Master จะได้เมื่อจบครบทุกหัวข้อ</p>
    </div>

    ${gotAll ? `<div class="cert master" style="margin-bottom:22px">
      <div class="cert-seal">👑</div>
      <h2>Master Certificate</h2>
      <div class="what">ขอมอบใบประกาศนียบัตรสูงสุดให้แก่</div>
      <div class="who">${esc(u.display || u.username)}</div>
      <div class="what">ผู้สำเร็จหลักสูตร <span class="track-name">ครบทั้ง ${TRACKS.length} หัวข้อ</span><br>
        ${TRACKS.map(t => esc(t.name)).join(' · ')}</div>
      <div class="cert-stats">
        <div><b>${quizTotal()}</b><span>ระดับที่ผ่าน</span></div>
        <div><b>${doneLabs}/${totalLabs}</b><span>Lab</span></div>
        <div><b>${store.xp}</b><span>XP</span></div>
      </div>
      <div class="cert-foot">
        <span>ออกให้เมื่อ ${new Date().toLocaleDateString('th-TH', { year: 'numeric', month: 'long', day: 'numeric' })}</span>
        <span>รหัสอ้างอิง ${certCode('master')}</span>
      </div>
      <div class="no-print" style="margin-top:16px"><button class="btn primary" data-print="1">🖨️ พิมพ์ / บันทึกเป็น PDF</button></div>
    </div>` : `<div class="card no-print" style="margin-bottom:20px;text-align:center">
      <div style="font-size:34px">👑</div>
      <h3 style="margin:6px 0 4px">Master Certificate</h3>
      <p class="muted" style="font-size:13px;margin:0">
        จบครบ ${TRACKS.filter(t => trackCertified(t.id)).length} จาก ${TRACKS.length} หัวข้อ —
        เหลืออีก ${TRACKS.length - TRACKS.filter(t => trackCertified(t.id)).length} หัวข้อจึงจะได้รับใบนี้</p>
    </div>`}

    <h2 class="sec no-print">ใบประกาศรายหัวข้อ</h2>
    ${TRACKS.map(certCard).join('')}`;

  view().querySelectorAll('[data-print]').forEach(b => b.addEventListener('click', () => window.print()));
}

// ---------------- ACCOUNT ----------------
function vAccount() {
  crumbs([{ t: 'หน้าหลัก', href: '#/' }, { t: 'บัญชีของฉัน' }]);
  const u = auth.current;
  view().innerHTML = `
    <div class="page-head"><h1>บัญชีของฉัน</h1>
      <p>แก้ข้อมูลประจำตัว เปลี่ยนรหัสผ่าน และตั้งการยืนยันสองขั้นตอน</p></div>

    <div class="grid g2">
      <div class="card">
        <h3 style="margin:0 0 12px;font-size:15px">ข้อมูลบัญชี</h3>
        <table class="tbl"><tr><th>ชื่อผู้ใช้</th><td><code>${esc(u.username)}</code></td></tr>
        <tr><th>บทบาท</th><td>${u.role === 'admin' ? '⚡ ผู้ดูแลระบบ (admin)' : 'ผู้เรียน (user)'}</td></tr>
        <tr><th>สร้างเมื่อ</th><td>${new Date(u.createdAt).toLocaleString('th-TH')}</td></tr>
        <tr><th>เข้าล่าสุด</th><td>${u.lastLogin ? new Date(u.lastLogin).toLocaleString('th-TH') : '—'}</td></tr></table>
        <div class="fld" style="margin-top:12px"><label>ชื่อที่แสดง / ชื่อบนใบประกาศ</label>
          <input id="a-display" value="${esc(u.display || '')}"></div>
        <div class="fld"><label>อีเมล</label>
          <input id="a-email" type="email" value="${esc(u.email || '')}" placeholder="name@company.co.th"></div>
        <div class="fld"><label>รหัสพนักงาน</label>
          <input id="a-emp" value="${esc(u.empId || '')}" placeholder="เช่น EMP-00123"></div>
        <button class="btn primary sm" id="a-save">บันทึกข้อมูล</button>
      </div>

      <div class="card">
        <h3 style="margin:0 0 12px;font-size:15px">เปลี่ยนรหัสผ่าน</h3>
        ${u.mustChange ? `<div class="login-err">ต้องตั้งรหัสผ่านใหม่ก่อน จึงจะใช้งานส่วนอื่นได้<br>(รหัสปัจจุบันคือรหัสที่ผู้ดูแลระบบตั้งให้ ซึ่งผู้ดูแลก็รู้)</div>` : ''}
        <div class="fld"><label>รหัสผ่านเดิม</label><input id="p-old" type="password"></div>
        <div class="fld"><label>รหัสผ่านใหม่ (อย่างน้อย 8 ตัว)</label><input id="p-new" type="password"></div>
        <div class="fld"><label>ยืนยันรหัสผ่านใหม่</label><input id="p-new2" type="password"></div>
        <button class="btn primary sm" id="p-save">เปลี่ยนรหัสผ่าน</button>
      </div>
    </div>

    <h2 class="sec">🔐 การยืนยันสองขั้นตอน (MFA)</h2>
    <div class="card" id="mfa-card">
      ${serverUp ? (u.mfaEnabled ? `
        <div class="row" style="justify-content:space-between;align-items:flex-start;gap:14px">
          <div style="flex:1;min-width:240px">
            <div style="font-weight:700;color:var(--ok)">✅ เปิดใช้งานอยู่</div>
            <div class="muted" style="font-size:12.6px;line-height:1.7;margin-top:4px">
              ทุกครั้งที่เข้าสู่ระบบจะต้องใส่รหัส 6 หลักจากแอป authenticator เพิ่มอีกขั้น
              ถ้าทำมือถือหายให้แจ้งผู้ดูแลระบบรีเซ็ตให้</div>
          </div>
        </div>
        ${requireMfa ? `<div class="hint-box" style="margin-top:14px">
          ระบบนี้บังคับให้ทุกบัญชีเปิดการยืนยันสองขั้นตอน จึงปิดเองไม่ได้ —
          เปลี่ยนมือถือหรือทำเครื่องหายให้แจ้งผู้ดูแลระบบ <b>รีเซ็ต MFA</b> ให้
          แล้วลงทะเบียนใหม่ตอนเข้าสู่ระบบครั้งถัดไป</div>` : `
        <div class="fld" style="margin-top:14px;max-width:320px"><label>ยืนยันด้วยรหัสผ่านของคุณเพื่อปิด</label>
          <input id="mfa-pass" type="password" autocomplete="current-password"></div>
        <button class="btn sm danger" id="mfa-off">ปิดการยืนยันสองขั้นตอน</button>`}
      ` : `
        <div class="muted" style="font-size:12.8px;line-height:1.75;margin-bottom:14px">
          เพิ่มอีกชั้นนอกเหนือจากรหัสผ่าน — ต้องใส่รหัส 6 หลักที่เปลี่ยนทุก 30 วินาทีจากแอปในมือถือด้วย
          ใช้ได้กับ Google Authenticator, Microsoft Authenticator, Authy, 2FAS และแอปที่รองรับ TOTP ทั่วไป</div>
        <button class="btn primary sm" id="mfa-start">เริ่มตั้งค่า</button>
        <div id="mfa-steps"></div>
      `) : `<div class="muted" style="font-size:12.8px">
        โหมดออฟไลน์ไม่มีเซิร์ฟเวอร์ยืนยันตัวตน จึงใช้การยืนยันสองขั้นตอนไม่ได้</div>`}
    </div>`;

  $('#a-save').addEventListener('click', async () => {
    const r = await auth.updateProfile({
      display: $('#a-display').value.trim(),
      email: $('#a-email').value.trim(),
      empId: $('#a-emp').value.trim(),
    });
    if (!r.ok) return toast(r.msg, 'bad');
    refreshChrome(); toast('บันทึกข้อมูลแล้ว', 'ok');
  });

  // ---------- ยืนยันสองขั้นตอน ----------
  $('#mfa-start')?.addEventListener('click', async () => {
    const r = await auth.mfaSetup();
    if (!r.ok) return toast(r.msg, 'bad');
    $('#mfa-start').hidden = true;
    $('#mfa-steps').innerHTML = mfaEnrollHtml(u.username, r);
    wireMfaEnroll(() => vAccount());
  });

  $('#mfa-off')?.addEventListener('click', async () => {
    const r = await auth.mfaDisable($('#mfa-pass').value);
    if (!r.ok) return toast(r.msg, 'bad');
    toast('ปิดการยืนยันสองขั้นตอนแล้ว');
    vAccount();
  });
  $('#p-save').addEventListener('click', async () => {
    if ($('#p-new').value !== $('#p-new2').value) return toast('รหัสผ่านใหม่ไม่ตรงกัน', 'bad');
    const r = await auth.changePassword(u.username, $('#p-new').value, $('#p-old').value);
    if (!r.ok) return toast(r.msg, 'bad');
    toast('เปลี่ยนรหัสผ่านเรียบร้อย', 'ok');
    if (u.mustChange) return startSession();   // เพิ่งปลดล็อก — โหลดความคืบหน้าและเมนูที่เหลือ
    vAccount();
  });
}

// ---------------- ADMIN ----------------
/** ข้อมูลที่ admin-stats ต้องใช้ — รวมไว้ที่เดียวจะได้ไม่ต้องส่งทีละตัว */
const CONTENT = { tracks: TRACKS, allLabs: ALL_LABS, survivalLabs: SURVIVAL_LABS };

/** แถบเมนูย่อยของหน้าผู้ดูแลระบบ */
const adminTabs = (active) => `<div class="login-tabs adm-tabs">
  ${[['#/admin', 'ภาพรวม'], ['#/admin/users', 'จัดการผู้ใช้'], ['#/admin/content', 'จัดการเนื้อหา']]
    .map(([href, label]) => `<button data-go="${href}" class="${active === href ? 'on' : ''}">${label}</button>`).join('')}
</div>`;

const goHooks = () => view().querySelectorAll('[data-go]').forEach(b =>
  b.addEventListener('click', () => { location.hash = b.dataset.go; }));

/** แถบความคืบหน้าเล็ก ๆ ที่ใช้ซ้ำหลายที่ในหน้าผู้ดูแล */
const miniBar = (pct, color = 'var(--acc)') =>
  `<div class="bar" style="height:6px"><div class="bar-fill" style="width:${pct}%;background:${color}"></div></div>`;

// ---------------- ADMIN · ภาพรวม ----------------
function vAdmin() {
  if (!auth.isAdmin) { location.hash = '#/'; return; }
  crumbs([{ t: 'หน้าหลัก', href: '#/' }, { t: 'ผู้ดูแลระบบ' }]);
  const users = Object.values(auth.users);
  const o = overview(users, CONTENT);

  const card = (icon, value, label, color) => `<div class="card" style="text-align:center;padding:14px">
    <div style="font-size:18px">${icon}</div>
    <div style="font-family:var(--mono);font-size:20px;font-weight:700;color:${color}">${value}</div>
    <div class="muted" style="font-size:10.5px;text-transform:uppercase;letter-spacing:1px">${label}</div>
  </div>`;

  view().innerHTML = `
    <div class="page-head"><h1>ภาพรวมผู้เรียน</h1>
      <p>สรุปว่าตอนนี้ทีมเรียนไปถึงไหนแล้ว ใครยังไม่เริ่ม และหัวข้อไหนคนไปไม่ถึง</p></div>
    ${adminTabs('#/admin')}

    <div class="grid g5" style="margin-bottom:6px">
      ${card('👥', o.users, 'บัญชีทั้งหมด', 'var(--info)')}
      ${card('🟢', o.active7, 'เข้าใช้ใน 7 วัน', 'var(--ok)')}
      ${card('📈', o.avgPct + '%', 'ความคืบหน้าเฉลี่ย', 'var(--acc-2)')}
      ${card('🧪', o.labsDone, 'Lab ที่ทำสำเร็จ', 'var(--purple)')}
      ${card('🏅', o.certs, 'ใบประกาศที่ได้', 'var(--warn)')}
    </div>

    ${o.neverStarted ? `<div class="note warn">มี <b>${o.neverStarted} คน</b> ที่ยังไม่เริ่มเรียนเลย —
      ลองทักไปช่วยตั้งต้นให้ หรือมอบหมายหัวข้อแรกให้ชัดเจน</div>` : ''}

    <h2 class="sec">ความคืบหน้ารายหัวข้อ</h2>
    <div class="card" style="padding:0;overflow:hidden">
      <table class="adm">
        <tr><th>หัวข้อ</th><th style="width:38%">ความคืบหน้าเฉลี่ย</th><th>เรียนจบแล้ว</th><th>ระดับที่ไปถึง</th></tr>
        ${o.perTrack.map(t => `<tr>
          <td><b>${esc(t.name)}</b></td>
          <td><div class="row" style="gap:9px;flex-wrap:nowrap;align-items:center">
            <div style="flex:1;min-width:90px">${miniBar(t.avgPct)}</div>
            <span style="font-family:var(--mono);font-size:12px">${t.avgPct}%</span></div></td>
          <td style="font-family:var(--mono)">${t.finished}/${o.learners || o.users} คน</td>
          <td style="font-family:var(--mono)">${t.deepestLevel ? 'ระดับ ' + t.deepestLevel : '—'}</td>
        </tr>`).join('')}
      </table>
    </div>

    <h2 class="sec">ผู้เรียนรายคน <span class="muted" style="font-weight:400;font-size:12px">(${o.rows.length} คน · เรียงตามความคืบหน้า)</span></h2>
    <div class="card" style="padding:0;overflow:hidden">
      <table class="adm">
        <tr><th>ผู้ใช้</th><th style="width:24%">ความคืบหน้า</th><th>XP</th><th>แบบทดสอบ</th><th>Lab</th>
          <th>เอาชีวิตรอด</th><th>ใบประกาศ</th><th>เข้าล่าสุด</th><th></th></tr>
        ${o.rows.map(({ user: u, stats }) => `<tr>
          <td><div class="row" style="gap:9px;flex-wrap:nowrap">
            <div class="avatar ${u.role === 'admin' ? 'adm' : ''}" style="width:28px;height:28px;flex:0 0 28px;font-size:12px">${esc((u.display || u.username)[0].toUpperCase())}</div>
            <div><div style="font-size:13px;font-weight:600">${esc(u.display || u.username)}</div>
            <div class="muted" style="font-size:10.5px;font-family:var(--mono)">${esc(u.username)}${u.role === 'admin' ? ' · admin' : ''}</div></div></div></td>
          <td><div class="row" style="gap:9px;flex-wrap:nowrap;align-items:center">
            <div style="flex:1;min-width:70px">${miniBar(stats.pct, stats.pct >= 80 ? 'var(--ok)' : stats.pct >= 40 ? 'var(--warn)' : 'var(--acc)')}</div>
            <span style="font-family:var(--mono);font-size:12px">${stats.pct}%</span></div></td>
          <td style="font-family:var(--mono)">${stats.xp}</td>
          <td style="font-family:var(--mono)">${stats.quizPassed}/${stats.quizTotal}</td>
          <td style="font-family:var(--mono)">${stats.labsDone}/${stats.labsTotal}</td>
          <td style="font-family:var(--mono)">${stats.survivalDone}/${stats.survivalTotal}</td>
          <td style="font-family:var(--mono)">${stats.masterCert ? '👑 Master' : stats.certs ? '🏅 ' + stats.certs : '—'}</td>
          <td class="muted" style="font-size:11.5px">${u.lastLogin ? new Date(u.lastLogin).toLocaleDateString('th-TH') : 'ยังไม่เคยเข้า'}</td>
          <td><button class="btn sm ghost" data-go="#/admin/user/${encodeURIComponent(u.username)}">ดูรายละเอียด</button></td>
        </tr>`).join('')}
      </table>
    </div>

    <div class="row" style="gap:8px;margin-top:14px">
      <button class="btn" id="adm-csv">⬇ ดาวน์โหลดเป็น CSV</button>
      <button class="btn ghost" data-go="#/admin/users">จัดการผู้ใช้ →</button>
    </div>`;

  goHooks();
  $('#adm-csv').addEventListener('click', () => {
    const blob = new Blob(['\uFEFF' + toCsv(o.rows, CONTENT)], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `asd-academy-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  });
}

// ---------------- ADMIN · รายบุคคล ----------------
function vAdminUser(username) {
  if (!auth.isAdmin) { location.hash = '#/'; return; }
  const u = auth.users[username];
  if (!u) { toast('ไม่พบผู้ใช้นี้', 'bad'); location.hash = '#/admin'; return; }
  crumbs([{ t: 'หน้าหลัก', href: '#/' }, { t: 'ผู้ดูแลระบบ', href: '#/admin' }, { t: esc(u.display || u.username) }]);
  const stats = summarise(u.progress, CONTENT);
  const unlocked = !!(u.progress && u.progress.unlockAll);

  const mark = (ok) => (ok ? '<span style="color:var(--ok)">✓</span>' : '<span class="muted">—</span>');

  view().innerHTML = `
    <div class="page-head"><h1>${esc(u.display || u.username)}</h1>
      <p><code>${esc(u.username)}</code> · ${u.role === 'admin' ? 'ผู้ดูแลระบบ' : 'ผู้เรียน'} ·
        เข้าล่าสุด ${u.lastLogin ? new Date(u.lastLogin).toLocaleString('th-TH') : 'ยังไม่เคยเข้า'}</p></div>

    <div class="grid g5" style="margin-bottom:6px">
      ${[['ความคืบหน้ารวม', stats.pct + '%'], ['XP', stats.xp],
      ['แบบทดสอบผ่าน', `${stats.quizPassed}/${stats.quizTotal}`],
      ['Lab สำเร็จ', `${stats.labsDone}/${stats.labsTotal}`],
      ['เอาชีวิตรอด', `${stats.survivalDone}/${stats.survivalTotal}`]]
      .map(([l, v]) => `<div class="card" style="text-align:center;padding:14px">
        <div style="font-family:var(--mono);font-size:20px;font-weight:700;color:var(--acc-2)">${v}</div>
        <div class="muted" style="font-size:10.5px;text-transform:uppercase;letter-spacing:1px">${l}</div></div>`).join('')}
    </div>

    ${stats.perTrack.map(t => `
      <h2 class="sec">${esc(t.name)} <span class="muted" style="font-weight:400;font-size:12px">${t.pct}%${t.certified ? ' · 🏅 จบแล้ว' : ''}</span></h2>
      <div class="card" style="padding:0;overflow:hidden">
        <table class="adm">
          <tr><th>ระดับ</th><th>อ่านบทเรียน</th><th>แบบทดสอบ</th><th>คะแนนดีที่สุด</th><th>ครั้งที่สอบ</th><th>Lab</th><th style="width:20%">รวม</th></tr>
          ${t.levels.map(l => `<tr>
            <td><b>ระดับ ${l.n}</b></td>
            <td>${mark(l.read)}</td>
            <td>${l.passed ? '<span class="pill ok">ผ่าน</span>' : l.attempts ? '<span class="pill">ยังไม่ผ่าน</span>' : '<span class="muted">ยังไม่ได้สอบ</span>'}</td>
            <td style="font-family:var(--mono)">${l.attempts ? l.best + '%' : '—'}</td>
            <td style="font-family:var(--mono)">${l.attempts || '—'}</td>
            <td style="font-family:var(--mono)">${l.labsTotal ? `${l.labsDone}/${l.labsTotal}` : '—'}</td>
            <td><div class="row" style="gap:8px;flex-wrap:nowrap;align-items:center">
              <div style="flex:1;min-width:60px">${miniBar(l.pct)}</div>
              <span style="font-family:var(--mono);font-size:11.5px">${l.pct}%</span></div></td>
          </tr>`).join('')}
        </table>
      </div>`).join('')}

    <h2 class="sec">สิทธิ์การเข้าบทเรียน</h2>
    <div class="card">
      <label class="row" style="cursor:pointer;align-items:flex-start">
        <input type="checkbox" id="adm-unlock" ${unlocked ? 'checked' : ''} style="width:17px;height:17px;margin-top:3px">
        <div style="flex:1;min-width:220px"><b>ปลดล็อกทุกระดับให้ผู้เรียนคนนี้</b>
          <div class="muted" style="font-size:12.3px;line-height:1.65">
            ข้ามเงื่อนไขที่ต้องสอบผ่านและทำ Lab ของระดับก่อนหน้าให้ครบ — ใช้กับคนที่มีพื้นฐานมาแล้ว
            หรือคนที่ต้องข้ามไปเรียนเรื่องใดเรื่องหนึ่งก่อน<br>
            <b>ใบประกาศยังต้องผ่านแบบทดสอบและ Lab จริงเท่านั้น</b> การปลดล็อกไม่ได้ทำให้ได้ใบประกาศฟรี</div>
        </div>
      </label>
    </div>

    <div class="row" style="gap:8px;margin-top:16px">
      <button class="btn ghost" data-go="#/admin">← กลับไปภาพรวม</button>
      <button class="btn ghost" data-go="#/admin/users">จัดการผู้ใช้</button>
    </div>`;

  // ติ๊กแล้วบันทึกทันที ถ้าเซิร์ฟเวอร์ไม่รับก็ดีดกลับ จะได้ไม่เข้าใจผิดว่าบันทึกแล้ว
  $('#adm-unlock').addEventListener('change', async (e) => {
    const on = e.target.checked;
    e.target.disabled = true;
    const ok = await setUnlockAllOf(username, on);
    e.target.disabled = false;
    if (!ok) { e.target.checked = !on; return toast('บันทึกไม่สำเร็จ', 'bad'); }
    if (u.progress) u.progress.unlockAll = on;    // ให้หน้าเดิมแสดงค่าที่เพิ่งตั้งได้ถูก
    toast(on ? `ปลดล็อกทุกระดับให้ ${username} แล้ว` : `ยกเลิกการปลดล็อกของ ${username} แล้ว`, 'ok');
    refreshChrome();
  });

  goHooks();
}

// ---------------- ADMIN · จัดการผู้ใช้ ----------------
/**
 * ลิงก์ที่เพิ่งออกให้ผู้ใช้คนล่าสุด
 *
 * เก็บไว้นอกฟังก์ชันเพราะหลังสร้างบัญชีต้องเรนเดอร์ตารางใหม่ (ไม่งั้นคนที่เพิ่งเพิ่มไม่โผล่)
 * แต่การเรนเดอร์ใหม่ล้าง DOM เดิมทิ้งทั้งก้อน ลิงก์ที่โชว์อยู่จะหายไปด้วย
 * ซึ่งอันตราย เพราะถ้าส่งอีเมลไม่สำเร็จ ลิงก์นั้นคือทางเดียวที่เหลือ และออกใหม่ก็ทับของเก่า
 */
let lastInvite = null;

function vAdminUsers() {
  if (!auth.isAdmin) { location.hash = '#/'; return; }
  crumbs([{ t: 'หน้าหลัก', href: '#/' }, { t: 'ผู้ดูแลระบบ', href: '#/admin' }, { t: 'จัดการผู้ใช้' }]);
  const users = Object.values(auth.users);

  const summary = un => {
    const p = (auth.users[un] || {}).progress;
    if (!p) return { xp: 0, quiz: 0, labs: 0, certs: 0 };
    const quiz = Object.values(p.quiz || {}).filter(q => q.passed).length;
    const labs = Object.values(p.labs || {}).filter(l => l.done).length;
    const certs = TRACKS.filter(t => Object.keys(t.levels).map(Number).every(l => {
      const q = (p.quiz || {})[`${t.id}:${l}`];
      const tl = (t.levels[l].labs || []);
      return q && q.passed && tl.every(lb => ((p.labs || {})[`${t.id}:${lb.id}`] || {}).done);
    })).length;
    return { xp: p.xp || 0, quiz, labs, certs };
  };

  view().innerHTML = `
    <div class="page-head"><h1>จัดการผู้ใช้</h1>
      <p>เพิ่ม/ลบผู้ใช้ กำหนดบทบาท และรีเซ็ตรหัสผ่าน — เห็นเฉพาะบัญชี admin</p></div>
    ${adminTabs('#/admin/users')}

    <div class="card" style="margin-bottom:16px">
      <h3 style="margin:0 0 4px;font-size:15px">เพิ่มผู้ใช้ใหม่</h3>
      <p class="muted" style="margin:0 0 12px;font-size:12.3px">
        ระบบจะส่งอีเมลให้ผู้เรียน<b>ตั้งรหัสผ่านและลงทะเบียน MFA เอง</b> —
        ไม่มีใครรู้รหัสผ่านของผู้เรียนเลยแม้แต่ผู้ดูแลระบบ
      </p>
      <div class="row" style="align-items:flex-end;gap:12px">
        <div class="fld" style="margin:0;flex:1;min-width:140px"><label>ชื่อผู้ใช้</label><input id="n-user" placeholder="a-z 0-9"></div>
        <div class="fld" style="margin:0;flex:1;min-width:140px"><label>ชื่อที่แสดง</label><input id="n-display" placeholder="ชื่อ-นามสกุล"></div>
        <div class="fld" style="margin:0;flex:1.3;min-width:180px"><label>อีเมล</label><input id="n-email" type="email" placeholder="name@company.co.th"></div>
        <div class="fld" style="margin:0;flex:1;min-width:120px"><label>รหัสพนักงาน</label><input id="n-emp" placeholder="EMP-00123"></div>
        <div class="fld" style="margin:0;min-width:110px"><label>บทบาท</label>
          <select id="n-role"><option value="user">user</option><option value="admin">admin</option></select></div>
        <button class="btn primary" id="n-add">สร้างและส่งลิงก์</button>
      </div>

      <details class="adm-alt">
        <summary>ตั้งรหัสผ่านให้เองแทน (ใช้เมื่อผู้เรียนไม่มีอีเมล)</summary>
        <div class="row" style="align-items:flex-end;gap:12px;margin-top:10px">
          <div class="fld" style="margin:0;flex:1;min-width:180px"><label>รหัสผ่านเริ่มต้น</label>
            <input id="n-pass" type="text" placeholder="อย่างน้อย 8 ตัว"></div>
          <button class="btn ghost" id="n-add-pass">สร้างด้วยรหัสนี้</button>
        </div>
        <div class="note warn" style="margin-top:10px">
          ทางนี้ผู้ดูแลจะรู้รหัสผ่านของผู้เรียน และรหัสต้องเดินทางผ่านช่องทางอื่น (แชต/ปากเปล่า)
          ซึ่งตรวจสอบย้อนหลังไม่ได้ — ใช้เท่าที่จำเป็น ผู้เรียนยังถูกบังคับให้เปลี่ยนรหัสตอนเข้าครั้งแรกอยู่ดี
        </div>
      </details>

      <div id="n-result"></div>
    </div>

    <h2 class="sec">ผู้ใช้ทั้งหมด (${users.length})</h2>
    <div class="card" style="padding:0;overflow:hidden">
      <table class="adm">
        <tr><th>ผู้ใช้</th><th>อีเมล / รหัสพนักงาน</th><th>บทบาท</th><th>MFA</th><th>XP</th><th>แบบทดสอบ</th><th>Lab</th><th>เข้าล่าสุด</th><th>จัดการ</th></tr>
        ${users.map(u => {
    const s = summary(u.username);
    return `<tr>
      <td><div class="row" style="gap:9px;flex-wrap:nowrap">
        <div class="avatar ${u.role === 'admin' ? 'adm' : ''}" style="width:28px;height:28px;flex:0 0 28px;font-size:12px">${esc((u.display || u.username)[0].toUpperCase())}</div>
        <div><div style="font-size:13px;font-weight:600">${esc(u.display || u.username)}</div>
        <div class="muted" style="font-size:10.5px;font-family:var(--mono)">${esc(u.username)}${u.disabled ? ' · ระงับ' : ''}</div></div></div></td>
      <td style="font-size:11.8px;line-height:1.5">
        ${u.email ? esc(u.email) : '<span class="muted">— ยังไม่ได้ใส่ —</span>'}
        <div class="muted" style="font-family:var(--mono);font-size:10.5px">${u.empId ? esc(u.empId) : '—'}</div></td>
      <td><span class="pill ${u.role === 'admin' ? 'acc' : ''}">${u.role}</span></td>
      <td>${u.invite ? `<span class="pill warn" title="ส่งลิงก์ไปแล้วแต่ยังไม่มีใครเปิด — หมดอายุ ${esc(new Date(u.invite.expiresAt).toLocaleString('th-TH'))}">✉️ รอตั้งรหัส</span>`
        : u.mfaEnabled ? '<span class="pill ok" title="เปิดการยืนยันสองขั้นตอนอยู่">🔐 เปิด</span>'
          : '<span class="muted" style="font-size:11.5px">ปิด</span>'}</td>
      <td style="font-family:var(--mono)">${s.xp}</td>
      <td style="font-family:var(--mono)">${s.quiz}/${quizTotal()}</td>
      <td style="font-family:var(--mono)">${s.labs}${s.certs ? ` · 🏅${s.certs}` : ''}</td>
      <td class="muted" style="font-size:11.5px">${u.lastLogin ? new Date(u.lastLogin).toLocaleDateString('th-TH') : '—'}</td>
      <td><div class="row" style="gap:5px;flex-wrap:nowrap">
        <button class="btn sm primary" data-act="edit" data-u="${u.username}">แก้ไข</button>
        <button class="btn sm ghost" data-act="pass" data-u="${u.username}">รีเซ็ตรหัส</button>
        <button class="btn sm ghost" data-act="prog" data-u="${u.username}">ล้างคืบหน้า</button>
        <button class="btn sm danger" data-act="del" data-u="${u.username}">ลบ</button>
      </div></td></tr>
      <tr class="adm-edit" id="edit-${u.username}" hidden><td colspan="9">
        <div class="row" style="align-items:flex-end;gap:12px">
          <div class="fld" style="margin:0;flex:1;min-width:150px"><label>ชื่อที่แสดง</label>
            <input data-f="display" data-u="${u.username}" value="${esc(u.display || '')}"></div>
          <div class="fld" style="margin:0;flex:1;min-width:180px"><label>อีเมล</label>
            <input data-f="email" data-u="${u.username}" type="email" value="${esc(u.email || '')}" placeholder="name@company.co.th"></div>
          <div class="fld" style="margin:0;flex:1;min-width:130px"><label>รหัสพนักงาน</label>
            <input data-f="empId" data-u="${u.username}" value="${esc(u.empId || '')}" placeholder="EMP-00123"></div>
          <div class="fld" style="margin:0;min-width:110px"><label>บทบาท</label>
            <select data-f="role" data-u="${u.username}" ${u.username === 'admin' ? 'disabled' : ''}>
              <option value="user" ${u.role === 'user' ? 'selected' : ''}>user</option>
              <option value="admin" ${u.role === 'admin' ? 'selected' : ''}>admin</option></select></div>
          <label class="row" style="margin:0;gap:6px;cursor:pointer;white-space:nowrap">
            <input type="checkbox" data-f="disabled" data-u="${u.username}" ${u.disabled ? 'checked' : ''}
              ${u.username === 'admin' ? 'disabled' : ''} style="width:16px;height:16px">
            <span style="font-size:12.5px">ระงับการใช้งาน</span></label>
          <button class="btn primary" data-act="save" data-u="${u.username}">บันทึก</button>
          <button class="btn ghost" data-act="cancel" data-u="${u.username}">ยกเลิก</button>
        </div>
        <div class="row" style="margin-top:10px;gap:10px;align-items:center">
          <span class="muted" style="font-size:12.3px">✉️ ส่งลิงก์ให้เจ้าตัวตั้งรหัสผ่านใหม่เอง —
            ใช้แทนการตั้งรหัสให้แล้วบอกกันปากเปล่า</span>
          <button class="btn sm primary" data-act="invite" data-u="${u.username}">ส่งลิงก์ตั้งรหัส</button>
        </div>
        ${u.mfaEnabled ? `<div class="row" style="margin-top:10px;gap:10px;align-items:center">
          <span class="muted" style="font-size:12.3px">🔐 เปิดการยืนยันสองขั้นตอนอยู่ —
            รีเซ็ตเมื่อผู้เรียนเปลี่ยนมือถือหรือทำเครื่องหาย</span>
          <button class="btn sm danger" data-act="mfareset" data-u="${u.username}">รีเซ็ต MFA</button>
        </div>` : ''}
        <div class="inv-out" data-out="${u.username}"></div>
      </td></tr>`;
  }).join('')}
      </table>
    </div>

    ${auth.isLocal ? `<div class="note warn" style="margin-top:16px">
      <b>ข้อจำกัดที่ต้องรู้:</b> ตอนนี้เปิดจาก static hosting จึงไม่มีเซิร์ฟเวอร์ —
      บัญชีและความคืบหน้าอยู่ใน<b>เบราว์เซอร์เครื่องนี้เท่านั้น</b> ไม่ sync ข้ามเครื่อง
      และไม่ใช่ระบบยืนยันตัวตนจริง<br>
      อยากให้ผู้เรียนเข้าจากเครื่องไหนก็ได้และผู้ดูแลเห็นของทุกคน ให้รันเซิร์ฟเวอร์เองด้วย <code>npm start</code>
    </div>` : `<div class="note" style="margin-top:16px">
      บัญชีและความคืบหน้าเก็บที่เซิร์ฟเวอร์ · รหัสผ่านแฮชด้วย scrypt ·
      บัญชีที่สร้างหรือรีเซ็ตรหัสจากหน้านี้ จะถูกบังคับให้เจ้าตัวตั้งรหัสใหม่ก่อนใช้งาน
    </div>`}`;

  goHooks();      // แท็บด้านบน (ภาพรวม / จัดการผู้ใช้ / จัดการเนื้อหา) ใช้ [data-go] เหมือนหน้าอื่น

  /**
   * กล่องแสดงลิงก์ที่เพิ่งออก — โชว์เสมอ ไม่ใช่เฉพาะตอนส่งเมลพลาด
   * เครือข่ายปิดที่ไม่มี SMTP ต้องมีทางคัดลอกไปส่งเองทาง LINE/แชตภายใน
   * ไม่งั้นฟีเจอร์นี้ใช้ไม่ได้เลยในที่ที่ตั้งใจเอาไปใช้
   */
  const inviteBox = (inv, who) => `
    <div class="inv-card ${inv.emailed ? 'ok' : 'warn'}">
      <div class="inv-head">
        ${inv.emailed
    ? `✅ ส่งอีเมลถึง <b>${esc(who)}</b> แล้ว`
    : `⚠️ ยังส่งอีเมลไม่ได้ — ${esc(inv.mailError || 'ไม่ได้ตั้งค่าเซิร์ฟเวอร์อีเมล')}`}
      </div>
      <div class="inv-sub">ลิงก์ใช้ได้ครั้งเดียว · หมดอายุ ${esc(new Date(inv.expiresAt).toLocaleString('th-TH'))}
        ${inv.emailed ? '' : ' — คัดลอกลิงก์นี้ส่งให้เจ้าตัวเอง'}</div>
      <div class="inv-link"><code>${esc(inv.url)}</code>
        <button class="btn sm ghost" data-copy="${esc(inv.url)}">คัดลอก</button></div>
    </div>`;

  const wireCopy = (root) => root.querySelectorAll('[data-copy]').forEach((b) =>
    b.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(b.dataset.copy); toast('คัดลอกลิงก์แล้ว', 'ok'); }
      catch { toast('คัดลอกไม่สำเร็จ — ลากคลุมแล้วกด Ctrl+C แทน', 'bad'); }
    }));

  const newFields = () => ({
    username: String($('#n-user').value || '').trim().toLowerCase(),
    display: $('#n-display').value.trim(),
    email: $('#n-email').value.trim(),
    empId: $('#n-emp').value.trim(),
    role: $('#n-role').value,
  });

  // เรนเดอร์ตารางใหม่ทุกครั้งหลังสร้างบัญชี ลิงก์ล่าสุดจึงต้องถูกวางกลับเข้ามาเอง
  if (lastInvite) {
    const box = $('#n-result');
    box.innerHTML = inviteBox(lastInvite.inv, lastInvite.who);
    wireCopy(box);
  }

  // ทางหลัก — ไม่ส่งรหัสผ่านไปเลย เซิร์ฟเวอร์จะสุ่มค่าที่ไม่มีใครรู้แล้วออกลิงก์แทน
  $('#n-add').addEventListener('click', async () => {
    const f = newFields();
    if (!f.email) return toast('ต้องใส่อีเมล — หรือเปิดหัวข้อด้านล่างเพื่อตั้งรหัสผ่านให้เอง', 'bad');
    const btn = $('#n-add'); btn.disabled = true; btn.textContent = 'กำลังส่ง...';
    const r = await auth.adminInviteUser(f);
    btn.disabled = false; btn.textContent = 'สร้างและส่งลิงก์';
    if (!r.ok) return toast(r.msg, 'bad');

    toast(r.invite?.emailed ? 'สร้างบัญชีและส่งอีเมลแล้ว' : 'สร้างบัญชีแล้ว — ส่งอีเมลไม่สำเร็จ',
      r.invite?.emailed ? 'ok' : 'bad');
    // เก็บลิงก์ไว้ก่อนเรนเดอร์ใหม่ แล้วให้ vAdminUsers() วางกลับเข้ามาให้เอง
    lastInvite = r.invite ? { inv: r.invite, who: f.email } : null;
    vAdminUsers();
  });

  // ทางสำรอง — ผู้ดูแลตั้งรหัสให้เอง ใช้เมื่อผู้เรียนไม่มีอีเมล
  $('#n-add-pass').addEventListener('click', async () => {
    const f = newFields();
    const r = await auth.register(f.username, $('#n-pass').value, f.display, f.role);
    if (!r.ok) return toast(r.msg, 'bad');
    if (f.email || f.empId) {
      const p = await auth.adminUpdateProfile(f.username, { email: f.email, empId: f.empId });
      if (!p.ok) toast(`สร้างบัญชีแล้ว แต่บันทึกอีเมล/รหัสพนักงานไม่สำเร็จ: ${p.msg}`, 'bad');
    }
    toast('เพิ่มผู้ใช้แล้ว', 'ok'); vAdminUsers();
  });

  const editRow = (un) => $(`#edit-${CSS.escape(un)}`);
  const field = (un, f) => view().querySelector(`[data-f="${f}"][data-u="${un}"]`);

  view().querySelectorAll('[data-act]').forEach(b => b.addEventListener('click', async () => {
    const un = b.dataset.u, act = b.dataset.act;
    if (act === 'edit') { const r = editRow(un); r.hidden = !r.hidden; if (!r.hidden) field(un, 'display').focus(); return; }
    if (act === 'cancel') { editRow(un).hidden = true; return; }
    if (act === 'invite') {
      // อ่านอีเมลจากช่องที่เปิดแก้อยู่ ไม่ใช่จากค่าที่โหลดมาตอนแรก
      // ผู้ดูแลมักพิมพ์อีเมลแล้วกดส่งลิงก์เลยโดยยังไม่กดบันทึก
      const email = (field(un, 'email')?.value || '').trim();
      b.disabled = true; b.textContent = 'กำลังส่ง...';
      const r = await auth.adminSendInvite(un, email);
      b.disabled = false; b.textContent = 'ส่งลิงก์ตั้งรหัส';
      if (!r.ok) return toast(r.msg, 'bad');
      toast(r.invite.emailed ? `ส่งลิงก์ไปที่ ${email} แล้ว` : 'ออกลิงก์แล้ว แต่ส่งอีเมลไม่สำเร็จ',
        r.invite.emailed ? 'ok' : 'bad');
      const out = view().querySelector(`[data-out="${CSS.escape(un)}"]`);
      out.innerHTML = inviteBox(r.invite, email);
      wireCopy(out);
      return;
    }
    if (act === 'save') {
      b.disabled = true;
      const patch = {
        display: field(un, 'display').value.trim(),
        email: field(un, 'email').value.trim(),
        empId: field(un, 'empId').value.trim(),
      };
      // บทบาทกับการระงับของบัญชี admin หลักถูกล็อกไว้ ส่งไปก็โดนปฏิเสธ จึงไม่ส่ง
      if (un !== 'admin') {
        patch.role = field(un, 'role').value;
        patch.disabled = field(un, 'disabled').checked;
      }
      const r = await auth.adminUpdateProfile(un, patch);
      b.disabled = false;
      if (!r.ok) return toast(r.msg, 'bad');
      toast(`บันทึกข้อมูลของ ${un} แล้ว`, 'ok');
      return vAdminUsers();
    }
    if (act === 'mfareset') {
      if (!confirm(`รีเซ็ต MFA ของ ${un} ใช่หรือไม่?\n\n`
        + `• กุญแจเดิมในแอป authenticator จะใช้ไม่ได้อีก\n`
        + `• ถ้าค้างล็อกอินอยู่ที่ไหน จะถูกเตะออกจากระบบทั้งหมด\n`
        + `• เจ้าตัวต้องลงทะเบียนใหม่ตอนเข้าสู่ระบบครั้งถัดไป`)) return;
      const r = await auth.adminUpdateProfile(un, { mfaEnabled: false });
      if (!r.ok) return toast(r.msg, 'bad');
      toast(`รีเซ็ต MFA ของ ${un} แล้ว — ให้เจ้าตัวลงทะเบียนใหม่`, 'ok');
      return vAdminUsers();
    }
    if (act === 'pass') {
      const np = prompt(`ตั้งรหัสผ่านใหม่ให้ ${un} (อย่างน้อย 8 ตัว)`);
      if (!np) return;
      const r = await auth.changePassword(un, np);
      if (!r.ok) return toast(r.msg, 'bad');
      toast('รีเซ็ตรหัสผ่านแล้ว', 'ok');
    }
    if (act === 'prog') {
      if (!confirm(`ล้างความคืบหน้าทั้งหมดของ ${un} ใช่หรือไม่?`)) return;
      await clearProgressOf(un);
      if (un === auth.username) await setStoreUser(un);
      await auth.loadUsers();   // ตัวเลขในตารางต้องอัปเดตตามด้วย
      toast('ล้างความคืบหน้าแล้ว', 'ok');
    }
    if (act === 'del') {
      if (!confirm(`ลบผู้ใช้ ${un} และความคืบหน้าทั้งหมดใช่หรือไม่?`)) return;
      const r = await auth.remove(un);
      if (!r.ok) return toast(r.msg, 'bad');
      toast('ลบผู้ใช้แล้ว', 'ok');
    }
    refreshChrome(); vAdminUsers();
  }));
}

// ---------------- ADMIN · จัดการเนื้อหา ----------------
const trackOptions = (sel = '') => TRACKS
  .map(t => `<option value="${t.id}" ${t.id === sel ? 'selected' : ''}>${esc(t.emoji + ' ' + t.name)}</option>`).join('');
const levelOptions = (trackId) => levelsOf(trackId)
  .map(l => `<option value="${l}">ระดับ ${l} — ${esc((trackById(trackId).levels[l] || {}).title || '')}</option>`).join('');

/** ช่องเลือกหัวข้อ + ระดับ ที่ระดับเปลี่ยนตามหัวข้อ */
function trackLevelPicker(prefix) {
  return `<div class="row" style="gap:12px">
    <div class="fld" style="flex:1;min-width:160px;margin:0"><label>หัวข้อ</label>
      <select id="${prefix}-track">${trackOptions()}</select></div>
    <div class="fld" style="flex:1;min-width:200px;margin:0"><label>ระดับ</label>
      <select id="${prefix}-level">${levelOptions(TRACKS[0].id)}</select></div>
  </div>`;
}
function bindPicker(prefix) {
  const t = $(`#${prefix}-track`), l = $(`#${prefix}-level`);
  t.addEventListener('change', () => { l.innerHTML = levelOptions(t.value); });
}

const newId = (kind) => `${kind}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

/**
 * ย่อรูปในเบราว์เซอร์ก่อนฝังลงเนื้อหา
 * รูปจากมือถือหรือ screenshot ขนาดจริงมักหลายเมกะไบต์ ถ้าฝังดิบ ๆ
 * เนื้อหาจะบวมจนเกินโควตา localStorage และทำให้เว็บโหลดช้าสำหรับผู้เรียนทุกคน
 */
async function shrinkImage(file, maxW = 1280, quality = 0.82) {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, maxW / bitmap.width);
  const w = Math.max(1, Math.round(bitmap.width * scale));
  const h = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  canvas.getContext('2d').drawImage(bitmap, 0, 0, w, h);
  bitmap.close?.();
  // webp เล็กกว่าทั้งภาพถ่ายและไดอะแกรม — เบราว์เซอร์ที่ไม่รองรับจะคืน png มาให้เอง
  let out = canvas.toDataURL('image/webp', quality);
  if (!out.startsWith('data:image/webp')) out = canvas.toDataURL('image/jpeg', quality);
  return out;
}

const kb = (src) => Math.round(imageBytes(src) / 1024) + ' KB';

/**
 * ช่องแนบรูป — คืน HTML และตัวอ่านค่ากลับ
 * เก็บรูปเป็น data URI ในตัวแปร ไม่ต้องมีที่เก็บไฟล์แยก จึงใช้ได้ทั้งบนเซิร์ฟเวอร์และ static hosting
 */
function imagePicker(id, { multiple = false, note = '' } = {}) {
  return `<div class="fld img-pick" id="${id}-wrap">
    <label>ภาพประกอบ ${multiple ? '(ใส่ได้หลายรูป)' : '(ไม่ใส่ก็ได้)'}</label>
    <div class="row" style="gap:8px;align-items:center">
      <button type="button" class="btn sm ghost" id="${id}-pick">🖼️ เลือกรูป</button>
      <input type="file" id="${id}-file" accept="image/*" ${multiple ? 'multiple' : ''} hidden>
      <span class="muted" style="font-size:11.5px">${note || 'ระบบย่อรูปให้อัตโนมัติก่อนบันทึก'}</span>
    </div>
    <div class="img-list" id="${id}-list"></div>
  </div>`;
}

/** ผูก event ให้ช่องแนบรูป — onInsert ใช้ตอนอยากแทรกโค้ดอ้างรูปลงในเนื้อหา */
function bindImagePicker(id, { multiple = false, onInsert = null } = {}) {
  const picked = [];
  const list = $(`#${id}-list`);

  const render = () => {
    list.innerHTML = picked.map((src, i) => `<div class="img-item">
      <img src="${src}" alt="">
      <div class="img-meta">
        <span>รูปที่ ${i + 1} · ${kb(src)}</span>
        ${onInsert ? `<button type="button" class="btn sm ghost" data-insert="${i}">แทรกในเนื้อหา</button>` : ''}
        <button type="button" class="btn sm danger" data-drop="${i}">ลบ</button>
      </div></div>`).join('');
    list.querySelectorAll('[data-drop]').forEach(b => b.addEventListener('click', () => {
      picked.splice(+b.dataset.drop, 1); render();
    }));
    list.querySelectorAll('[data-insert]').forEach(b => b.addEventListener('click', () => {
      onInsert(`[[รูป ${+b.dataset.insert + 1}]]`);
    }));
  };

  $(`#${id}-pick`).addEventListener('click', () => $(`#${id}-file`).click());
  $(`#${id}-file`).addEventListener('change', async (e) => {
    for (const file of [...e.target.files]) {
      try {
        const src = await shrinkImage(file);
        if (imageBytes(src) > MAX_IMAGE_BYTES) { toast(`รูป "${file.name}" ใหญ่เกินไป (${kb(src)}) ลองย่อก่อนอัปโหลด`, 'bad'); continue; }
        if (!multiple) picked.length = 0;
        picked.push(src);
      } catch { toast(`เปิดไฟล์ "${file.name}" ไม่ได้ — รองรับเฉพาะไฟล์รูป`, 'bad'); }
    }
    e.target.value = '';
    render();
  });

  return { get all() { return [...picked]; }, get one() { return picked[0] || ''; } };
}

function vAdminContent() {
  if (!auth.isAdmin) { location.hash = '#/'; return; }
  crumbs([{ t: 'หน้าหลัก', href: '#/' }, { t: 'ผู้ดูแลระบบ', href: '#/admin' }, { t: 'จัดการเนื้อหา' }]);
  const c = customContent.all;

  view().innerHTML = `
    <div class="page-head"><h1>จัดการเนื้อหา</h1>
      <p>เพิ่มบทเรียน ข้อสอบ และ Lab ได้เองจากหน้านี้ — ของที่เพิ่มจะไปต่อท้ายเนื้อหาเดิมของระดับที่เลือก</p></div>
    ${adminTabs('#/admin/content')}

    <div class="grid g5" style="margin-bottom:6px">
      ${[['บทเรียนที่เพิ่ม', c.sections.length], ['ข้อสอบที่เพิ่ม', c.quiz.length], ['Lab ที่เพิ่ม', c.labs.length]]
      .map(([l, v]) => `<div class="card" style="text-align:center;padding:14px">
        <div style="font-family:var(--mono);font-size:20px;font-weight:700;color:var(--acc-2)">${v}</div>
        <div class="muted" style="font-size:10.5px;text-transform:uppercase;letter-spacing:1px">${l}</div></div>`).join('')}
      <div class="card" style="text-align:center;padding:14px">
        <div style="font-size:13px;font-weight:700;color:${auth.isLocal ? 'var(--warn)' : 'var(--ok)'}">${auth.isLocal ? 'เครื่องนี้เท่านั้น' : 'เซิร์ฟเวอร์'}</div>
        <div class="muted" style="font-size:10.5px;text-transform:uppercase;letter-spacing:1px">ที่เก็บเนื้อหา</div></div>
      <div class="card" style="text-align:center;padding:14px">
        <div style="font-size:13px;font-weight:700">${c.updatedAt ? new Date(c.updatedAt).toLocaleDateString('th-TH') : '—'}</div>
        <div class="muted" style="font-size:10.5px;text-transform:uppercase;letter-spacing:1px">แก้ล่าสุด</div></div>
    </div>

    ${auth.isLocal ? `<div class="note warn">ตอนนี้ไม่มีเซิร์ฟเวอร์ เนื้อหาที่เพิ่มจะอยู่ใน<b>เบราว์เซอร์เครื่องนี้เท่านั้น</b> —
      กด "ดาวน์โหลดไฟล์เนื้อหา" เก็บไว้ แล้วนำเข้าที่เครื่องอื่นหรือส่งให้คนดูแล repo เอาไปใส่ถาวรได้</div>` : ''}

    <div class="login-tabs adm-tabs" style="margin-top:16px">
      <button data-form="sec" class="on">➕ บทเรียน</button>
      <button data-form="quiz">➕ ข้อสอบ</button>
      <button data-form="lab">➕ Lab</button>
    </div>

    <!-- ---------- ฟอร์มบทเรียน ---------- -->
    <div class="card" id="form-sec" style="margin-bottom:16px">
      <h3 style="margin:0 0 12px;font-size:15px">เพิ่มบทเรียน</h3>
      ${trackLevelPicker('sec')}
      <div class="fld"><label>หัวข้อย่อย</label><input id="sec-title" placeholder="เช่น VLAN คืออะไร"></div>
      <div class="fld"><label>เนื้อหา (ใส่ HTML ได้ เช่น &lt;p&gt; &lt;ul&gt; &lt;code&gt;)</label>
        <textarea id="sec-html" rows="7" placeholder="<p>อธิบายเนื้อหาตรงนี้</p>&#10;วางรูปตรงไหนก็ได้ด้วยโค้ด [[รูป 1]]"></textarea></div>
      ${imagePicker('sec-img', { multiple: true, note: 'กด "แทรกในเนื้อหา" เพื่อวางรูปตรงตำแหน่งที่ต้องการ — ไม่แทรกก็จะไปต่อท้ายบทเรียนให้เอง' })}
      <button class="btn primary" id="sec-add">เพิ่มบทเรียน</button>
    </div>

    <!-- ---------- ฟอร์มข้อสอบ ---------- -->
    <div class="card" id="form-quiz" hidden style="margin-bottom:16px">
      <h3 style="margin:0 0 12px;font-size:15px">เพิ่มข้อสอบ</h3>
      ${trackLevelPicker('quiz')}
      <div class="fld"><label>ชนิดข้อสอบ</label>
        <select id="quiz-type">
          <option value="mcq">เลือกตอบข้อเดียว</option>
          <option value="multi">เลือกตอบหลายข้อ</option>
          <option value="cmd">พิมพ์คำสั่ง</option>
        </select></div>
      <div class="fld"><label>คำถาม</label><textarea id="quiz-q" rows="2"></textarea></div>
      <div id="quiz-opts">
        ${[0, 1, 2, 3].map(i => `<div class="row" style="gap:9px;align-items:center;margin-bottom:7px">
          <input type="checkbox" data-correct="${i}" title="ติ๊กถ้าข้อนี้ถูก">
          <input class="q-opt" data-i="${i}" placeholder="ตัวเลือกที่ ${i + 1}" style="flex:1">
        </div>`).join('')}
        <div class="muted" style="font-size:11.5px">ติ๊กช่องหน้าตัวเลือกที่เป็นคำตอบที่ถูก (เลือกตอบข้อเดียว = ติ๊กอันเดียว)</div>
      </div>
      <div class="fld" id="quiz-ans-wrap" hidden><label>คำตอบที่ยอมรับ (บรรทัดละ 1 แบบ)</label>
        <textarea id="quiz-ans" rows="3" placeholder="conf t&#10;configure terminal"></textarea></div>
      <div class="fld"><label>คำอธิบายเฉลย</label><textarea id="quiz-why" rows="3"></textarea></div>
      ${imagePicker('quiz-img', { note: 'เช่นภาพ topology หรือ output ที่ต้องอ่านเพื่อตอบคำถาม' })}
      <button class="btn primary" id="quiz-add">เพิ่มข้อสอบ</button>
    </div>

    <!-- ---------- ฟอร์ม Lab ---------- -->
    <div class="card" id="form-lab" hidden style="margin-bottom:16px">
      <h3 style="margin:0 0 12px;font-size:15px">เพิ่ม Lab</h3>
      ${trackLevelPicker('lab')}
      <div class="row" style="gap:12px">
        <div class="fld" style="flex:2;min-width:200px"><label>ชื่อ Lab</label><input id="lab-title" placeholder="เช่น Lab 1F — ตั้งค่า VLAN"></div>
        <div class="fld" style="flex:1;min-width:180px"><label>อุปกรณ์</label>
          <select id="lab-device">${Object.entries(DEVICE_LABELS).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('')}</select></div>
      </div>
      <div class="fld"><label>สถานการณ์ (brief)</label><textarea id="lab-brief" rows="2"></textarea></div>
      ${imagePicker('lab-img', { note: 'เช่นผังเครือข่ายของ Lab นี้' })}

      <h4 style="margin:14px 0 8px;font-size:13px;font-family:var(--mono);color:var(--txt-dim)">ขั้นตอนที่ผู้เรียนต้องทำ</h4>
      <div id="lab-tasks"></div>
      <button class="btn sm ghost" id="lab-add-task">+ เพิ่มขั้นตอน</button>

      <div class="fld" style="margin-top:14px"><label>สรุปบทเรียนท้าย Lab (debrief)</label><textarea id="lab-debrief" rows="3"></textarea></div>
      <button class="btn primary" id="lab-add">เพิ่ม Lab</button>
    </div>

    <h2 class="sec">เนื้อหาที่เพิ่มไว้แล้ว</h2>
    <div class="card" style="padding:0;overflow:hidden">
      <table class="adm">
        <tr><th>ชนิด</th><th>อยู่ที่</th><th>รายละเอียด</th><th></th></tr>
        ${[...c.sections.map(x => ({ kind: 'บทเรียน', id: x.id, at: `${x.track} · ระดับ ${x.level}`, what: x.t, imgs: (x.imgs || []).length, go: `#/learn/${x.track}/${x.level}` })),
      ...c.quiz.map(x => ({ kind: 'ข้อสอบ', id: x.id, at: `${x.track} · ระดับ ${x.level}`, what: x.q, imgs: x.img ? 1 : 0, go: `#/learn/${x.track}/${x.level}` })),
      ...c.labs.map(x => ({ kind: 'Lab', id: x.id, at: `${x.track} · ระดับ ${x.level}`, what: `${x.title} (${(x.tasks || []).length} ขั้นตอน)`, imgs: x.img ? 1 : 0, go: `#/lab/${x.track}/${x.id}` }))]
      .map(row => `<tr>
        <td><span class="pill">${row.kind}</span></td>
        <td style="font-family:var(--mono);font-size:11.5px">${esc(row.at)}</td>
        <td>${esc(String(row.what).replace(/<[^>]+>/g, '').slice(0, 90))}${row.imgs ? ` <span class="pill">🖼️ ${row.imgs}</span>` : ''}</td>
        <td><div class="row" style="gap:6px;flex-wrap:nowrap">
          <button class="btn sm ghost" data-go="${row.go}">เปิดดู</button>
          <button class="btn sm danger" data-del="${row.id}">ลบ</button></div></td>
      </tr>`).join('') || '<tr><td colspan="4" class="muted" style="padding:16px">ยังไม่มีเนื้อหาที่เพิ่มเอง</td></tr>'}
      </table>
    </div>

    <div class="row" style="gap:8px;margin-top:14px">
      <button class="btn ghost" id="ct-export">⬇ ดาวน์โหลดไฟล์เนื้อหา</button>
      <button class="btn ghost" id="ct-import">⬆ นำเข้าไฟล์เนื้อหา</button>
      <input type="file" id="ct-file" accept="application/json" hidden>
    </div>`;

  bindPicker('sec'); bindPicker('quiz'); bindPicker('lab');
  const secImgs = bindImagePicker('sec-img', {
    multiple: true,
    onInsert: (token) => {
      const box = $('#sec-html');
      const at = box.selectionStart ?? box.value.length;
      box.value = box.value.slice(0, at) + token + box.value.slice(at);
      box.focus();
      box.selectionStart = box.selectionEnd = at + token.length;
    },
  });
  const quizImg = bindImagePicker('quiz-img');
  const labImg = bindImagePicker('lab-img');
  goHooks();

  // สลับฟอร์ม
  view().querySelectorAll('[data-form]').forEach(b => b.addEventListener('click', () => {
    view().querySelectorAll('[data-form]').forEach(x => x.classList.toggle('on', x === b));
    ['sec', 'quiz', 'lab'].forEach(k => { $(`#form-${k}`).hidden = k !== b.dataset.form; });
  }));

  // ข้อสอบ: สลับระหว่างตัวเลือกกับช่องพิมพ์คำสั่ง
  const syncQuizType = () => {
    const cmd = $('#quiz-type').value === 'cmd';
    $('#quiz-opts').hidden = cmd;
    $('#quiz-ans-wrap').hidden = !cmd;
  };
  $('#quiz-type').addEventListener('change', syncQuizType);
  syncQuizType();

  // ---------- ขั้นตอนของ Lab ----------
  const taskRow = () => {
    const row = h(`<div class="card" style="background:var(--bg-2);margin-bottom:9px">
      <div class="row" style="gap:9px">
        <div class="fld" style="flex:2;min-width:180px;margin:0"><label>สิ่งที่ต้องทำ</label><input class="tk-t"></div>
        <div class="fld" style="flex:2;min-width:180px;margin:0"><label>คำใบ้ (คำสั่งจริง)</label><input class="tk-hint"></div>
      </div>
      <div class="row" style="gap:9px;margin-top:9px;align-items:flex-end">
        <div class="fld" style="flex:1;min-width:190px;margin:0"><label>ตรวจว่าผ่านด้วยกติกา</label>
          <select class="tk-kind">${RULE_KINDS.map(r => `<option value="${r.kind}">${esc(r.label)}</option>`).join('')}</select></div>
        <div class="fld tk-f-a" style="flex:1;min-width:160px;margin:0"><label class="tk-l-a">รูปแบบคำสั่ง</label><input class="tk-a"></div>
        <div class="fld tk-f-op" style="min-width:120px;margin:0" hidden><label>เงื่อนไข</label>
          <select class="tk-op">
            <option value="eq">เท่ากับ</option><option value="ne">ไม่เท่ากับ</option>
            <option value="contains">มีคำว่า</option><option value="exists">มีค่าอยู่</option>
            <option value="gt">มากกว่า</option><option value="lt">น้อยกว่า</option>
          </select></div>
        <div class="fld tk-f-b" style="flex:1;min-width:130px;margin:0" hidden><label class="tk-l-b">ค่า</label><input class="tk-b"></div>
        <button class="btn sm ghost tk-del" title="ลบขั้นตอนนี้">ลบ</button>
      </div>
      <div class="muted tk-hintline" style="font-size:11.3px;margin-top:7px"></div>
    </div>`);

    const kind = row.querySelector('.tk-kind');
    const sync = () => {
      const k = kind.value;
      const meta = RULE_KINDS.find(r => r.kind === k) || {};
      row.querySelector('.tk-hintline').textContent = meta.hint || '';
      row.querySelector('.tk-f-op').hidden = k !== 'state';
      row.querySelector('.tk-f-b').hidden = !(k === 'state' || k === 'file' || k === 'ranCount');
      row.querySelector('.tk-l-a').textContent = (k === 'state' || k === 'file') ? 'path' : 'รูปแบบคำสั่ง';
      row.querySelector('.tk-l-b').textContent = k === 'ranCount' ? 'อย่างน้อยกี่ครั้ง' : k === 'file' ? 'ต้องมีคำว่า' : 'ค่า';
      if (k === 'ranCount') row.querySelector('.tk-b').value = row.querySelector('.tk-b').value || '2';
    };
    kind.addEventListener('change', sync);
    sync();
    row.querySelector('.tk-del').addEventListener('click', () => {
      if ($('#lab-tasks').children.length > 1) row.remove();
      else toast('Lab ต้องมีอย่างน้อย 1 ขั้นตอน', 'bad');
    });
    return row;
  };
  $('#lab-tasks').appendChild(taskRow());
  $('#lab-add-task').addEventListener('click', () => $('#lab-tasks').appendChild(taskRow()));

  // ---------- บันทึก ----------
  const persist = async (next, okMsg) => {
    const r = await saveCustomContent(next);
    if (!r.ok) return toast(r.problems[0], 'bad');
    toast(okMsg + (r.mode === 'local' ? ' (เก็บในเครื่องนี้)' : ''), 'ok');
    setTimeout(() => location.reload(), 600);      // merge ไปแล้วตอนเปิดหน้า ต้องโหลดใหม่ให้เห็นผล
  };

  $('#sec-add').addEventListener('click', () => {
    const item = {
      id: newId('sec'), track: $('#sec-track').value, level: +$('#sec-level').value,
      t: $('#sec-title').value.trim(), h: $('#sec-html').value.trim(),
      imgs: secImgs.all,
    };
    if (!item.t || !item.h) return toast('ใส่หัวข้อและเนื้อหาให้ครบก่อน', 'bad');
    persist({ ...c, sections: [...c.sections, item] }, 'เพิ่มบทเรียนแล้ว');
  });

  $('#quiz-add').addEventListener('click', () => {
    const type = $('#quiz-type').value;
    const item = {
      id: newId('q'), track: $('#quiz-track').value, level: +$('#quiz-level').value,
      type, q: $('#quiz-q').value.trim(), why: $('#quiz-why').value.trim(),
      img: quizImg.one,
    };
    if (type === 'cmd') {
      item.ans = $('#quiz-ans').value.split('\n').map(x => x.trim()).filter(Boolean);
    } else {
      const opts = [...view().querySelectorAll('.q-opt')].map(i => i.value.trim());
      const correct = [...view().querySelectorAll('[data-correct]')].map((cb, i) => (cb.checked ? i : -1)).filter(i => i >= 0);
      item.opts = opts.filter(Boolean);
      if (correct.some(i => i >= item.opts.length)) return toast('ติ๊กคำตอบที่ถูกให้ตรงกับตัวเลือกที่กรอกไว้', 'bad');
      item.a = type === 'mcq' ? (correct[0] ?? -1) : correct;
    }
    persist({ ...c, quiz: [...c.quiz, item] }, 'เพิ่มข้อสอบแล้ว');
  });

  $('#lab-add').addEventListener('click', () => {
    const tasks = [...$('#lab-tasks').children].map(row => {
      const kind = row.querySelector('.tk-kind').value;
      const a = row.querySelector('.tk-a').value.trim();
      const b = row.querySelector('.tk-b').value.trim();
      const rule = { kind };
      if (kind === 'ran') rule.pattern = a;
      if (kind === 'ranCount') { rule.pattern = a; rule.min = +b || 2; }
      if (kind === 'state') { rule.path = a; rule.op = row.querySelector('.tk-op').value; rule.value = b; }
      if (kind === 'file') { rule.path = a; rule.contains = b; }
      return { t: row.querySelector('.tk-t').value.trim(), hint: row.querySelector('.tk-hint').value.trim(), rules: [rule] };
    });
    const item = {
      id: newId('lab'), track: $('#lab-track').value, level: +$('#lab-level').value,
      title: $('#lab-title').value.trim(), brief: $('#lab-brief').value.trim(),
      device: $('#lab-device').value, debrief: $('#lab-debrief').value.trim(), tasks,
      img: labImg.one,
    };
    persist({ ...c, labs: [...c.labs, item] }, 'เพิ่ม Lab แล้ว');
  });

  view().querySelectorAll('[data-del]').forEach(b => b.addEventListener('click', () => {
    const id = b.dataset.del;
    if (!confirm('ลบเนื้อหาชิ้นนี้ออกจากเว็บใช่หรือไม่?')) return;
    persist({
      ...c,
      sections: c.sections.filter(x => x.id !== id),
      quiz: c.quiz.filter(x => x.id !== id),
      labs: c.labs.filter(x => x.id !== id),
    }, 'ลบแล้ว');
  }));

  // ---------- ย้ายเนื้อหาข้ามเครื่อง ----------
  $('#ct-export').addEventListener('click', () => {
    const blob = new Blob([JSON.stringify(c, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `asd-academy-content-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  });
  $('#ct-import').addEventListener('click', () => $('#ct-file').click());
  $('#ct-file').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      const merged = {
        ...blankCustom(),
        sections: [...c.sections, ...(data.sections || [])],
        quiz: [...c.quiz, ...(data.quiz || [])],
        labs: [...c.labs, ...(data.labs || [])],
      };
      persist(merged, 'นำเข้าเนื้อหาแล้ว');
    } catch { toast('อ่านไฟล์ไม่ได้ — ต้องเป็นไฟล์ที่ดาวน์โหลดจากหน้านี้', 'bad'); }
  });
}

function vNotFound() {
  crumbs([{ t: 'ไม่พบหน้า' }]);
  view().innerHTML = `<div class="empty"><div class="big">🧭</div>
    <h2>ไม่พบหน้าที่ต้องการ</h2><p>ลิงก์อาจไม่ถูกต้อง</p>
    <button class="btn primary" id="gohome">กลับหน้าหลัก</button></div>`;
  $('#gohome').addEventListener('click', () => location.hash = '#/');
}

// ---------------- ROUTER ----------------
/**
 * ด่านที่ต้องผ่านก่อนเข้าหน้าใดก็ได้ — คืน true แปลว่าถูกสกัดไว้แล้ว อย่าเรนเดอร์ต่อ
 *
 * เดิมด่านอยู่ใน startSession() ที่เดียว ซึ่งทำงานครั้งเดียวตอนล็อกอิน
 * พอตั้ง hash ไป #/account แล้วก็จบ — ผู้ใช้กดเมนูอื่นต่อได้ทันที เพราะ route()
 * ที่ถูกเรียกจาก hashchange ไม่เคยตรวจอะไรเลย ด่านจึงเป็นแค่การ "พาไป" ไม่ใช่ "บังคับ"
 * ฝั่งเซิร์ฟเวอร์ปฏิเสธ API อยู่แล้ว แต่บทเรียนส่วนใหญ่มากับตัวเว็บ จึงเปิดดูได้โดยไม่ต้องยิง API
 */
function gateBeforeRoute() {
  if (!auth.current || auth.isLocal) return false;

  if (auth.current.mustChange) {
    if ((location.hash || '').replace(/^#\/?/, '').split('/')[0] === 'account') return false;
    toast('ต้องตั้งรหัสผ่านใหม่ก่อน จึงจะเข้าใช้งานส่วนอื่นได้', 'bad');
    location.hash = '#/account';     // hashchange จะเรียก route() ซ้ำเอง
    return true;
  }
  // ยังไม่ได้ลงทะเบียน MFA ทั้งที่เซิร์ฟเวอร์บังคับ — กลับไปหน้าลงทะเบียน ไม่ใช่ปล่อยเข้า
  if (requireMfa && !auth.current.mfaEnabled) { renderMfaEnrollGate(); return true; }
  return false;
}

/** ลิงก์ตั้งรหัสผ่านจากอีเมล — รูปแบบเดียวกับที่ประกอบไว้ฝั่งเซิร์ฟเวอร์ */
const SETUP_HASH = /^#\/setup\/([A-Za-z0-9_-]{10,200})$/;

function route() {
  // ต้องเป็นอย่างแรกสุด ก่อนทั้งด่านล็อกอินและด่านบังคับเปลี่ยนรหัส
  // คนที่เปิดแอปค้างอยู่แล้ววางลิงก์ลงแถบที่อยู่ จะเป็นแค่ hashchange ไม่ใช่โหลดหน้าใหม่
  // โค้ดที่บูตจึงไม่ทำงาน ถ้าไม่ดักตรงนี้ด้วยจะตกไปหน้า "ไม่พบหน้าที่ต้องการ"
  const setupTok = (location.hash || '').match(SETUP_HASH);
  if (setupTok && !auth.isLocal) return renderInviteSetup(setupTok[1]);

  if (!auth.current) return renderLogin();
  if (gateBeforeRoute()) return;
  const parts = (location.hash.replace(/^#\/?/, '') || '').split('/').filter(Boolean);
  window.scrollTo(0, 0);
  refreshChrome();
  // ค่าเริ่มต้นของบริบทจูล่ง — หน้า lab/quiz จะเขียนทับเองตอนเรนเดอร์
  setJulongCtx({ kind: 'home', track: parts[0] === 'track' || parts[0] === 'learn' ? parts[1] : null });
  if (julong) julong.reset();
  switch (parts[0]) {
    case undefined: return vDashboard();
    case 'levels': return vLevels();
    case 'track': return vTrack(parts[1]);
    case 'learn': return vLearn(parts[1], +parts[2]);
    case 'quiz': return vQuiz(parts[1], +parts[2]);
    case 'lab': return vLab(parts[1], parts[2]);
    case 'labs': return vLabs();
    case 'final': return vFinal();
    case 'survival': return vSurvival();
    case 'survive': return vSurvive(parts[1]);
    case 'terminal': return vTerminal();
    case 'progress': return vProgress();
    case 'certificate': return vCertificate();
    case 'account': lastInvite = null; return vAccount();
    case 'admin':
      if (parts[1] === 'users') return vAdminUsers();
      if (parts[1] === 'user') return vAdminUser(decodeURIComponent(parts[2] || ''));
      if (parts[1] === 'content') return vAdminContent();
      return vAdmin();
    default: return vNotFound();
  }
}

// หน้า Lab สร้างนาฬิกาไว้ ถ้าเปลี่ยนหน้าแล้วไม่หยุด มันจะเดินต่อและเด้งจูล่งมาฟันคอทั้งที่ออกไปแล้ว
window.addEventListener('hashchange', () => { stopLabTimer(); route(); });
window.addEventListener('progress-changed', () => { if (auth.current) { renderSide(); topStats(); } });
$('#menu-toggle').addEventListener('click', () => $('#sidebar').classList.toggle('open'));
$('#rank-badge').addEventListener('click', () => { location.hash = '#/progress'; });

// จูล่ง — ผู้ช่วยลอยอยู่ทุกหน้า สร้างครั้งเดียวตอนบูต
julong = createJulong({ getCtx: () => julongCtx });
$('#app').appendChild(julong.el);
$('#btn-logout').addEventListener('click', async () => {
  await auth.logout(); await setStoreUser(null); loginMode = 'login'; renderLogin();
});

// ---------------- BOOT ----------------
// อ่านเซสชันจากเซิร์ฟเวอร์ก่อน แล้วค่อยตัดสินว่าจะเข้าหน้าเรียนหรือหน้าล็อกอิน
registerServiceWorker(() => toast('มีเวอร์ชันใหม่ของเว็บแล้ว — รีเฟรชหน้าเพื่ออัปเดต', 'ok'));

(async () => {
  await auth.bootstrap();               // ตัดสินเองว่าเป็นโหมดเซิร์ฟเวอร์หรือออฟไลน์
  serverUp = !auth.isLocal;
  const info = await auth.serverInfo();
  serverUsers = info ? info.users : null;
  openRegister = !info || info.openRegister !== false;
  requireMfa = !!(info && info.requireMfa);
  // ลิงก์จากอีเมลต้องมาก่อนเสมอ — ถึงจะมีใครล็อกอินค้างอยู่ในเบราว์เซอร์นี้ก็ตาม
  // (เครื่องที่ใช้ร่วมกันในห้องอบรมเจอบ่อย) ไม่งั้นคนที่กดลิงก์จะเด้งเข้าบัญชีคนอื่น
  const setup = (location.hash || '').match(SETUP_HASH);
  if (setup && !auth.isLocal) return renderInviteSetup(setup[1]);

  if (auth.current) await startSession();
  else renderLogin();
})();

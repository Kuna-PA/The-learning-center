// ============================================================
//  REST API — ทุกเส้นทางอยู่ใต้ /api
//  ผู้ใช้ทั่วไปแก้ได้เฉพาะของตัวเอง · admin เห็นและจัดการได้ทุกคน
// ============================================================
import { randomBytes } from 'node:crypto';
import { users, sessions, progress, content } from './db.js';
import {
  register, login, loginMfa, changePassword, removeUser, publicUser,
  currentUser, sessionCookie, clearCookie, isSecureRequest,
  updateProfile, startMfaSetup, enableMfa, disableMfa, createSessionFor,
  SESSION_TTL, USERNAME_RE, MIN_PASSWORD, EMAIL_RE,
} from './auth.js';
import { issueInvite, readInvite, claimInvite, pendingInvite, mailInvite, INVITE_TTL_HOURS } from './invites.js';
import { mailerReady } from './mailer.js';

// เปิดให้คนนอกสมัครเองได้ไหม — ตั้ง LC_OPEN_REGISTER=0 เมื่อเอาขึ้นอินเทอร์เน็ตแล้วอยากให้ admin เป็นคนสร้างบัญชีเท่านั้น
export const OPEN_REGISTER = process.env.LC_OPEN_REGISTER !== '0';

/**
 * บังคับให้ทุกบัญชีลงทะเบียนยืนยันสองขั้นตอนก่อนใช้งาน (ค่าเริ่มต้น: บังคับ)
 * ตั้ง LC_REQUIRE_MFA=0 เพื่อปิดการบังคับ — เผื่อไว้สองกรณี
 *   1. ห้องอบรมที่ผู้เรียนไม่มีมือถือติดตัว
 *   2. ผู้ดูแลทำมือถือหายเองและไม่มีใครรีเซ็ตให้ (คู่กับ scripts/reset-mfa.mjs)
 */
export const REQUIRE_MFA = process.env.LC_REQUIRE_MFA !== '0';

/**
 * IP ของผู้เรียก — ใช้จำกัดการเดารหัส
 * ไม่เชื่อ X-Forwarded-For เว้นแต่ตั้ง LC_TRUST_PROXY=1 เอง
 * เพราะถ้าเชื่อทั้งที่ไม่มี proxy ใครก็ปลอม header หนีการนับได้
 */
const clientIp = (req) => {
  if (process.env.LC_TRUST_PROXY === '1') {
    const fwd = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
    if (fwd) return fwd;
  }
  return req.socket?.remoteAddress || null;
};

/**
 * ที่อยู่เว็บที่ใช้ประกอบลิงก์ในอีเมล
 *
 * ตั้ง LC_BASE_URL ไว้เสมอเมื่อขึ้นอินเทอร์เน็ตจริง — ถ้าไม่ตั้งต้องเดาจากหัว Host
 * ซึ่งผู้เรียกเป็นคนกำหนด ใครยิงคำขอพร้อม Host ปลอมได้ ก็พาลิงก์ในจดหมาย
 * ไปโผล่ที่เว็บของเขาแทน (ผู้รับกดแล้วมอบรหัสผ่านให้เขาตรง ๆ)
 */
function baseUrl(req) {
  const set = String(process.env.LC_BASE_URL || '').trim().replace(/\/+$/, '');
  if (set) return set;
  const host = String(req.headers.host || 'localhost');
  const proto = process.env.LC_TRUST_PROXY === '1'
    ? String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() || 'http'
    : (isSecureRequest(req) ? 'https' : 'http');
  return `${proto}://${host}`;
}

const inviteUrl = (req, token) => `${baseUrl(req)}/#/setup/${token}`;

/**
 * จำกัดการเดาโทเคนรายไอพี — โทเคนยาว 32 ไบต์สุ่ม เดาไม่ติดอยู่แล้ว
 * แต่ไม่มีเพดานเลยแปลว่าใครก็ยิงหมื่นครั้งต่อวินาทีใส่เซิร์ฟเวอร์ได้ฟรี ๆ
 */
const inviteTries = new Map();
const INVITE_TRY_MAX = 20;
const INVITE_TRY_MS = 10 * 60 * 1000;

function inviteThrottled(ip) {
  if (!ip) return false;
  const now = Date.now();
  for (const [k, v] of inviteTries) if (now - v.at > INVITE_TRY_MS) inviteTries.delete(k);
  const f = inviteTries.get(ip);
  return !!f && f.count >= INVITE_TRY_MAX;
}
function noteInviteTry(ip) {
  if (!ip) return;
  const f = inviteTries.get(ip);
  if (f && Date.now() - f.at <= INVITE_TRY_MS) { f.count += 1; f.at = Date.now(); }
  else inviteTries.set(ip, { count: 1, at: Date.now() });
}

// เส้นทางที่ยังเรียกได้ทั้งที่ยังไม่ได้เปลี่ยนรหัสเริ่มต้น
const ALLOW_WHILE_LOCKED = new Set(['auth/me', 'auth/password', 'auth/logout', 'health']);

// เส้นทางที่ยังเรียกได้ทั้งที่ยังไม่ได้ลงทะเบียน MFA — พอให้ลงทะเบียนให้จบได้เท่านั้น
// ต้องมี auth/password ด้วย เพราะบัญชีที่ผู้ดูแลเพิ่งสร้างต้องเปลี่ยนรหัสก่อนแล้วจึงตั้ง MFA
const ALLOW_WHILE_NO_MFA = new Set([
  'auth/me', 'auth/password', 'auth/logout', 'auth/profile',
  'auth/mfa/setup', 'auth/mfa/enable', 'health',
]);

const json = (res, code, body, headers = {}) => {
  const txt = JSON.stringify(body);
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...headers,
  });
  res.end(txt);
};

const MAX_BODY = 1 << 20;        // 1 MB — ความคืบหน้าก้อนเดียวไม่ควรใหญ่กว่านี้
const MAX_CONTENT_BODY = 6 << 20; // 6 MB — เนื้อหาที่ผู้ดูแลเพิ่มเองมีรูปฝังมาด้วย

function readBody(req, limit = MAX_BODY) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(new Error('payload ใหญ่เกินไป')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
      catch { reject(new Error('รูปแบบ JSON ไม่ถูกต้อง')); }
    });
    req.on('error', reject);
  });
}

/**
 * โครงเนื้อหาที่ผู้ดูแลเพิ่มเอง — เก็บเฉพาะ field ที่รู้จัก
 * ตัวตรวจเนื้อหาแบบละเอียด (เช่นเฉลยอยู่ในช่วงตัวเลือกไหม) อยู่ที่ data/custom.js
 * ฝั่งนี้ทำหน้าที่กันของแปลกปลอมและกันขนาดล้นเท่านั้น
 */
function sanitiseContent(c) {
  const arr = (v) => (Array.isArray(v) ? v : []);
  // รูปต้องเป็นรูปที่ฝังมากับเนื้อหา ไฟล์ใน repo หรือลิงก์ https เท่านั้น
  const safeImage = (v) => /^data:image\/(png|jpeg|jpg|gif|webp|svg\+xml);base64,/i.test(String(v || ''))
    || /^https:\/\//i.test(String(v || ''))
    || /^(\.\/|\/)?assets\//i.test(String(v || ''));
  const out = {
    version: 1,
    updatedAt: Number(c?.updatedAt) || Date.now(),
    sections: arr(c?.sections).map(s => ({
      id: String(s.id || ''), track: String(s.track || ''), level: Number(s.level) || 1,
      t: String(s.t || ''), h: String(s.h || ''),
      imgs: arr(s.imgs).map(String).filter(safeImage),
    })),
    quiz: arr(c?.quiz).map(q => ({
      id: String(q.id || ''), track: String(q.track || ''), level: Number(q.level) || 1,
      type: String(q.type || 'mcq'), q: String(q.q || ''), why: String(q.why || ''),
      opts: arr(q.opts).map(String), a: Array.isArray(q.a) ? q.a.map(Number) : Number(q.a) || 0,
      ans: arr(q.ans).map(String),
      img: safeImage(q.img) ? String(q.img) : '',
    })),
    labs: arr(c?.labs).map(l => ({
      id: String(l.id || ''), track: String(l.track || ''), level: Number(l.level) || 1,
      title: String(l.title || ''), brief: String(l.brief || ''), device: String(l.device || ''),
      debrief: String(l.debrief || ''),
      img: safeImage(l.img) ? String(l.img) : '',
      tasks: arr(l.tasks).map(t => ({
        t: String(t.t || ''), hint: String(t.hint || ''),
        rules: arr(t.rules).map(r => ({
          kind: String(r.kind || ''), pattern: String(r.pattern || ''), min: Number(r.min) || 0,
          path: String(r.path || ''), op: String(r.op || ''), value: String(r.value ?? ''),
          contains: String(r.contains || ''),
        })),
      })),
    })),
  };
  const total = out.sections.length + out.quiz.length + out.labs.length;
  if (total > 2000) throw new Error('เนื้อหาที่เพิ่มเองเยอะผิดปกติ');
  return out;
}

/** โครงความคืบหน้าที่ยอมรับ — กันไม่ให้ client ยัดอะไรแปลก ๆ ลงฐานข้อมูล */
function sanitiseProgress(p) {
  const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
  const out = {
    version: 1,
    xp: Math.max(0, Math.min(1e7, Number(p?.xp) || 0)),
    read: obj(p?.read),
    quiz: obj(p?.quiz),
    labs: obj(p?.labs),
    // ข้อสอบรวบยอด — มีได้ก้อนเดียว ไม่ใช่ map เหมือนสามช่องบน
    // ต้องมีชื่อช่องอยู่ตรงนี้ด้วย ไม่งั้นผลสอบจะถูกตัดทิ้งทุกครั้งที่ซิงก์
    final: p?.final && typeof p.final === 'object' && !Array.isArray(p.final) ? p.final : null,
    unlockAll: !!p?.unlockAll,
    createdAt: Number(p?.createdAt) || Date.now(),
  };
  if (Object.keys(out.read).length > 5000 || Object.keys(out.quiz).length > 5000
    || Object.keys(out.labs).length > 5000) throw new Error('ข้อมูลความคืบหน้าใหญ่ผิดปกติ');
  return out;
}

export default async function api(req, res, pathname) {
  const parts = pathname.replace(/^\/api\/?/, '').split('/').filter(Boolean);
  const me = currentUser(req);
  const isAdmin = !!me && me.role === 'admin';
  const method = req.method;

  const needAuth = () => { json(res, 401, { error: 'ต้องเข้าสู่ระบบก่อน' }); return true; };
  const needAdmin = () => { json(res, 403, { error: 'ต้องเป็นผู้ดูแลระบบ' }); return true; };

  let body = {};
  if (method === 'POST' || method === 'PUT' || method === 'PATCH') {
    const limit = parts[0] === 'content' ? MAX_CONTENT_BODY : MAX_BODY;
    try { body = await readBody(req, limit); }
    catch (e) { return json(res, 400, { error: e.message }); }
  }

  const route = parts.join('/');

  // ---------------- ลิงก์เชิญ / ตั้งรหัสผ่านใหม่ (ไม่ต้องล็อกอิน) ----------------
  // วางไว้ก่อนด่านบังคับเปลี่ยนรหัสและด่าน MFA ตั้งใจ — คนที่ถือลิงก์ยังเข้าระบบไม่ได้
  // ถ้าวางไว้หลังด่าน ผู้ใช้ที่ล็อกอินค้างอยู่แล้วติดด่านจะเปิดลิงก์ของตัวเองไม่ได้
  if (parts[0] === 'invite' && parts[1]) {
    const ip = clientIp(req);
    if (inviteThrottled(ip)) return json(res, 429, { error: 'ลองเปิดลิงก์บ่อยเกินไป — รอสักครู่แล้วลองใหม่' });
    const token = String(parts[1]);

    if (method === 'GET') {
      const r = readInvite(token);
      if (!r.ok) { noteInviteTry(ip); return json(res, 404, { error: r.msg }); }
      return json(res, 200, { invite: r, requireMfa: REQUIRE_MFA });
    }
    if (method === 'POST') {
      const r = claimInvite(token, body.password);
      if (!r.ok) { noteInviteTry(ip); return json(res, 400, { error: r.msg }); }
      // บัญชีที่เปิด MFA ไว้แล้ว (เช่นลืมรหัสแล้วขอลิงก์ใหม่) ห้ามข้ามขั้นที่สอง
      // ไม่งั้นใครเข้าถึงอีเมลได้ ก็ยึดบัญชีได้โดยไม่ต้องมีมือถือของเจ้าของเลย
      if (r.user && r.user.mfaEnabled) {
        return json(res, 200, { ok: true, user: r.user, mfaRequired: true });
      }
      const sess = createSessionFor(r.username);
      return json(res, 200, { ok: true, user: sess.user },
        { 'Set-Cookie': sessionCookie(sess.token, sess.ttl, isSecureRequest(req)) });
    }
    return json(res, 404, { error: 'ไม่พบเส้นทางนี้' });
  }

  // บังคับเปลี่ยนรหัสที่ "เซิร์ฟเวอร์" ไม่ใช่แค่ที่หน้าจอ — ไม่งั้นข้ามได้ด้วยการยิง API ตรง
  if (me && me.mustChange && !ALLOW_WHILE_LOCKED.has(route)) {
    return json(res, 403, { error: 'ต้องตั้งรหัสผ่านใหม่ก่อนจึงจะใช้งานส่วนอื่นได้', code: 'must_change' });
  }

  // บังคับลงทะเบียน MFA ก่อนใช้งาน — ด่านอยู่ที่เซิร์ฟเวอร์ด้วยเหตุผลเดียวกับข้างบน
  // ถ้าเช็คแค่ที่หน้าจอ ใครเปิด DevTools ยิง /api/progress ตรง ๆ ก็ข้ามด่านได้ทั้งหมด
  if (me && REQUIRE_MFA && !me.mfaEnabled && !ALLOW_WHILE_NO_MFA.has(route)) {
    return json(res, 403, {
      error: 'ต้องลงทะเบียนการยืนยันสองขั้นตอนก่อนจึงจะใช้งานได้',
      code: 'mfa_setup',
    });
  }

  // ---------------- auth ----------------
  if (parts[0] === 'auth') {
    if (parts[1] === 'me' && method === 'GET') {
      return json(res, 200, { user: me ? publicUser(users.get(me.username)) : null });
    }
    if (parts[1] === 'register' && method === 'POST') {
      if (!OPEN_REGISTER) return json(res, 403, { error: 'เซิร์ฟเวอร์นี้ปิดรับสมัครเอง — ให้ผู้ดูแลระบบสร้างบัญชีให้' });
      const r = register({ username: body.username, password: body.password, display: body.display });
      if (!r.ok) return json(res, 400, { error: r.msg });
      const l = login({ username: body.username, password: body.password, ip: clientIp(req) });
      return json(res, 201, { user: r.user }, { 'Set-Cookie': sessionCookie(l.token, SESSION_TTL, isSecureRequest(req)) });
    }
    if (parts[1] === 'login' && method === 'POST') {
      const r = login({ username: body.username, password: body.password, ip: clientIp(req) });
      if (!r.ok) return json(res, 401, { error: r.msg });
      // เปิด MFA ไว้ → ยังไม่ตั้ง cookie ต้องผ่านขั้นที่สองก่อน
      if (r.mfaRequired) return json(res, 200, { mfaRequired: true, pending: r.pending });
      return json(res, 200, { user: r.user }, { 'Set-Cookie': sessionCookie(r.token, r.ttl, isSecureRequest(req)) });
    }
    // ขั้นที่สองของการล็อกอิน — ส่ง pending ที่ได้จากขั้นแรกมาพร้อมรหัส 6 หลัก
    if (parts[1] === 'login-mfa' && method === 'POST') {
      const r = loginMfa({ pending: body.pending, code: body.code, ip: clientIp(req) });
      if (!r.ok) return json(res, 401, { error: r.msg, expired: !!r.expired });
      return json(res, 200, { user: r.user }, { 'Set-Cookie': sessionCookie(r.token, r.ttl, isSecureRequest(req)) });
    }
    if (parts[1] === 'logout' && method === 'POST') {
      if (me) sessions.destroy(me.token);
      return json(res, 200, { ok: true }, { 'Set-Cookie': clearCookie(isSecureRequest(req)) });
    }
    if (parts[1] === 'password' && method === 'POST') {
      if (!me) return needAuth();
      // ต้องยืนยันรหัสเดิมเสมอ — เดิมถ้า client ไม่ส่ง oldPass มาก็เปลี่ยนได้เลย
      // แปลว่าใครยืมเครื่องที่ล็อกอินค้างไว้ ยึดบัญชีได้ทันทีโดยไม่รู้รหัสเดิม
      const r = changePassword({ username: me.username, newPass: body.newPass, oldPass: String(body.oldPass ?? '') });
      return r.ok ? json(res, 200, { ok: true }) : json(res, 400, { error: r.msg });
    }
    if (parts[1] === 'display' && method === 'POST') {
      if (!me) return needAuth();
      const d = String(body.display || '').trim().slice(0, 40) || me.username;
      users.setDisplay(me.username, d);
      return json(res, 200, { ok: true, display: d });
    }
    // แก้ข้อมูลประจำตัวของตัวเอง — ชื่อที่แสดง อีเมล รหัสพนักงาน
    if (parts[1] === 'profile' && (method === 'PATCH' || method === 'POST')) {
      if (!me) return needAuth();
      const r = updateProfile(me.username, body);
      return r.ok ? json(res, 200, { user: r.user }) : json(res, 400, { error: r.msg });
    }
    // ---------- ยืนยันสองขั้นตอนของบัญชีตัวเอง ----------
    if (parts[1] === 'mfa') {
      if (!me) return needAuth();
      // ขอกุญแจใหม่ — ยังไม่เปิดใช้จนกว่าจะยืนยันด้วยรหัสจากแอปได้จริง
      if (parts[2] === 'setup' && method === 'POST') {
        const r = startMfaSetup(me.username);
        return r.ok ? json(res, 200, r) : json(res, 400, { error: r.msg });
      }
      if (parts[2] === 'enable' && method === 'POST') {
        const r = enableMfa(me.username, body.code);
        return r.ok ? json(res, 200, { ok: true }) : json(res, 400, { error: r.msg });
      }
      if (parts[2] === 'disable' && method === 'POST') {
        const r = disableMfa(me.username, { password: String(body.password ?? '') });
        return r.ok ? json(res, 200, { ok: true }) : json(res, 400, { error: r.msg });
      }
      return json(res, 404, { error: 'ไม่พบเส้นทางนี้' });
    }
    return json(res, 404, { error: 'ไม่พบเส้นทางนี้' });
  }

  // ---------------- progress ของตัวเอง ----------------
  if (parts[0] === 'progress') {
    if (!me) return needAuth();
    if (method === 'GET') {
      const row = progress.get(me.username);
      return json(res, 200, { data: row ? row.data : null, updatedAt: row ? row.updatedAt : null });
    }
    // POST รองรับด้วยเพราะ navigator.sendBeacon ส่งได้แค่ POST (ใช้ตอนผู้ใช้ปิดแท็บ)
    if (method === 'PUT' || method === 'POST') {
      let clean;
      try { clean = sanitiseProgress(body.data ?? body); }
      catch (e) { return json(res, 400, { error: e.message }); }
      progress.save(me.username, clean);
      return json(res, 200, { ok: true, updatedAt: Date.now() });
    }
    if (method === 'DELETE') {
      progress.clear(me.username);
      return json(res, 200, { ok: true });
    }
  }

  // ---------------- admin ----------------
  if (parts[0] === 'admin') {
    if (!me) return needAuth();
    if (!isAdmin) return needAdmin();

    if (parts[1] === 'users' && method === 'GET') {
      const prog = Object.fromEntries(progress.all().map((p) => [p.username, p.data]));
      return json(res, 200, {
        users: users.all().map((u) => {
          const p = prog[u.username] || {};
          return {
            ...publicUser(u),
            xp: p.xp || 0,
            labsDone: Object.values(p.labs || {}).filter((l) => l.done).length,
            quizPassed: Object.values(p.quiz || {}).filter((q) => q.passed).length,
            // ส่งก้อนความคืบหน้ามาด้วย เพื่อให้หน้า admin คำนวณใบประกาศได้โดยไม่ต้องยิงรายคน
            progress: prog[u.username] || null,
            // ลิงก์ที่ออกไปแล้วแต่ยังไม่มีใครเปิด — ผู้ดูแลจะได้รู้ว่าใครยังค้างอยู่
            invite: pendingInvite(u.username),
          };
        }),
        mailer: mailerReady(),
        inviteTtlHours: INVITE_TTL_HOURS,
      });
    }
    if (parts[1] === 'users' && method === 'POST') {
      const email = String(body.email || '').trim();
      // ไม่ส่งรหัสผ่านมา = ให้เจ้าตัวตั้งเองผ่านลิงก์ ซึ่งเป็นทางที่ควรใช้เป็นปกติ
      const byInvite = !body.password;
      if (byInvite && !email) return json(res, 400, { error: 'ต้องใส่อีเมล หรือไม่ก็ตั้งรหัสผ่านให้เอง' });
      if (email && !EMAIL_RE.test(email)) return json(res, 400, { error: 'รูปแบบอีเมลไม่ถูกต้อง' });

      const r = register({
        username: body.username,
        // บัญชีที่รอลิงก์ต้องมีรหัสผ่านในฐานอยู่ดี (คอลัมน์ hash ห้ามว่าง)
        // จึงยัดค่าสุ่มที่ไม่มีใครรู้ลงไป — ไม่ใช่ค่าคงที่ ไม่ใช่ค่าว่าง และไม่เคยถูกส่งออกไปไหน
        password: byInvite ? randomBytes(32).toString('base64url') : body.password,
        display: body.display, role: body.role === 'admin' ? 'admin' : 'user',
        mustChange: 1,   // รหัสที่ผู้ดูแลตั้งให้ ผู้ดูแลก็รู้ — ต้องให้เจ้าตัวเปลี่ยนก่อนใช้งาน
      });
      if (!r.ok) return json(res, 400, { error: r.msg });

      const uname = r.user.username;
      if (email || body.empId) {
        const p = updateProfile(uname, { email, empId: String(body.empId || '') });
        if (!p.ok) return json(res, 400, { error: p.msg });
      }
      if (!byInvite) return json(res, 201, { user: publicUser(users.get(uname)) });

      const inv = issueInvite(uname, { kind: 'invite', sentTo: email });
      const url = inviteUrl(req, inv.token);
      const sent = await mailInvite({
        to: email, display: r.user.display, username: uname, url,
        expiresAt: inv.expiresAt, kind: 'invite',
      });
      // ส่งลิงก์กลับไปให้ผู้ดูแลเสมอ ไม่ใช่เฉพาะตอนส่งเมลพลาด
      // เครือข่ายปิดที่ไม่มี SMTP ต้องมีทางส่งต่อด้วยมือ ไม่งั้นฟีเจอร์นี้ใช้ไม่ได้เลย
      return json(res, 201, {
        user: publicUser(users.get(uname)),
        invite: { url, expiresAt: inv.expiresAt, emailed: sent.ok, mailError: sent.ok ? null : sent.msg },
      });
    }

    const target = parts[2] ? String(parts[2]).toLowerCase() : null;
    if (parts[1] === 'user' && target) {
      if (!users.get(target)) return json(res, 404, { error: 'ไม่พบผู้ใช้' });

      if (method === 'PATCH') {
        if ('role' in body) {
          if (target === 'admin' && body.role !== 'admin') return json(res, 400, { error: 'ห้ามลดสิทธิ์บัญชี admin หลัก' });
          users.setRole(target, body.role === 'admin' ? 'admin' : 'user');
        }
        if ('disabled' in body) {
          if (target === 'admin') return json(res, 400, { error: 'ห้ามระงับบัญชี admin หลัก' });
          users.setDisabled(target, !!body.disabled);
          if (body.disabled) sessions.destroyUser(target);
        }
        if ('display' in body || 'email' in body || 'empId' in body) {
          const r = updateProfile(target, body);
          if (!r.ok) return json(res, 400, { error: r.msg });
        }
        // ปิดการยืนยันสองขั้นตอนให้ — ใช้ตอนผู้เรียนทำมือถือหาย ซึ่งเป็นทางออกเดียวที่มี
        if ('mfaEnabled' in body && !body.mfaEnabled) disableMfa(target, { byAdmin: true });
        if ('password' in body) {
          const r = changePassword({ username: target, newPass: body.password, mustChange: 1 });
          if (!r.ok) return json(res, 400, { error: r.msg });
          sessions.destroyUser(target);   // บังคับให้ล็อกอินใหม่ด้วยรหัสใหม่
        }
        return json(res, 200, { user: publicUser(users.get(target)) });
      }
      if (method === 'DELETE') {
        const r = removeUser(target);
        return r.ok ? json(res, 200, { ok: true }) : json(res, 400, { error: r.msg });
      }
    }

    // ส่งลิงก์ตั้งรหัสผ่านใหม่ให้ผู้ใช้ที่มีอยู่แล้ว — ใช้แทนการตั้งรหัสให้แล้วบอกปากเปล่า
    if (parts[1] === 'invite' && target && method === 'POST') {
      const row = users.get(target);
      if (!row) return json(res, 404, { error: 'ไม่พบผู้ใช้' });
      const email = String(body.email || row.email || '').trim();
      if (!email) return json(res, 400, { error: 'ผู้ใช้รายนี้ยังไม่มีอีเมล — ใส่อีเมลให้ก่อน' });
      if (!EMAIL_RE.test(email)) return json(res, 400, { error: 'รูปแบบอีเมลไม่ถูกต้อง' });

      const inv = issueInvite(target, { kind: 'reset', sentTo: email });
      if (!inv.ok) return json(res, 400, { error: inv.msg });
      const url = inviteUrl(req, inv.token);
      const sent = await mailInvite({
        to: email, display: row.display || target, username: target, url,
        expiresAt: inv.expiresAt, kind: 'reset',
      });
      return json(res, 200, {
        ok: true,
        invite: { url, expiresAt: inv.expiresAt, emailed: sent.ok, mailError: sent.ok ? null : sent.msg },
      });
    }

    if (parts[1] === 'progress' && target) {
      if (method === 'GET') {
        const row = progress.get(target);
        return json(res, 200, { data: row ? row.data : null, updatedAt: row ? row.updatedAt : null });
      }
      if (method === 'DELETE') { progress.clear(target); return json(res, 200, { ok: true }); }
      // ปลดล็อกทุกระดับให้ผู้เรียน — เดิมผู้เรียนติ๊กเองได้ซึ่งทำให้ด่านทั้งหมดไร้ความหมาย
      // ย้ายมาเป็นสิทธิ์ของผู้ดูแล แก้เฉพาะช่อง unlockAll ช่องเดียว ไม่แตะความคืบหน้าอื่น
      if (method === 'PATCH') {
        if (!users.get(target)) return json(res, 404, { error: 'ไม่พบผู้ใช้นี้' });
        const row = progress.get(target);
        const data = row ? row.data : {};
        progress.save(target, sanitiseProgress({ ...data, unlockAll: !!body.unlockAll }));
        return json(res, 200, { ok: true, unlockAll: !!body.unlockAll });
      }
    }
  }

  // ---------------- เนื้อหาที่ผู้ดูแลเพิ่มเอง ----------------
  // ผู้เรียนทุกคนต้องอ่านได้ (ไม่งั้นจะไม่เห็นบทเรียนที่เพิ่มเข้ามา) แต่เขียนได้เฉพาะ admin
  if (parts[0] === 'content') {
    if (!me) return needAuth();
    if (method === 'GET') {
      const row = content.get();
      return json(res, 200, { data: row ? row.data : null, updatedAt: row ? row.updatedAt : null, updatedBy: row ? row.updatedBy : null });
    }
    if (method === 'PUT' || method === 'POST') {
      if (!isAdmin) return needAdmin();
      let clean;
      try { clean = sanitiseContent(body.data ?? body); }
      catch (e) { return json(res, 400, { error: e.message }); }
      content.save(clean, me.username);
      return json(res, 200, { ok: true, updatedAt: Date.now() });
    }
    return json(res, 405, { error: 'วิธีเรียกไม่ถูกต้อง' });
  }

  // ---------------- health ----------------
  if (parts[0] === 'health' && method === 'GET') {
    return json(res, 200, {
      ok: true, users: users.count(), uptime: Math.round(process.uptime()),
      openRegister: OPEN_REGISTER, requireMfa: REQUIRE_MFA,
    });
  }

  return json(res, 404, { error: 'ไม่พบเส้นทางนี้' });
}

export { USERNAME_RE, MIN_PASSWORD };

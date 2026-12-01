// ============================================================
//  การยืนยันตัวตนฝั่งเซิร์ฟเวอร์
//  - รหัสผ่านเก็บเป็น scrypt hash พร้อม salt รายคน (ไม่เคยเก็บรหัสจริง)
//  - เซสชันเป็น token สุ่มใน cookie แบบ httpOnly — สคริปต์ในหน้าเว็บอ่านไม่ได้
// ============================================================
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { users, sessions, progress } from './db.js';
import { newSecret, verifyTotp, otpauthUri, prettySecret, stepOf } from './totp.js';

const SESSION_TTL = 30 * 24 * 3600 * 1000;   // 30 วัน
const COOKIE = 'lc_session';
const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 };

const hashPassword = (password, salt) =>
  scryptSync(String(password), salt, SCRYPT.keylen, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p }).toString('hex');

/** เทียบแบบ constant-time เพื่อไม่ให้เดารหัสจากเวลาที่ใช้ตอบ */
function samePassword(password, row) {
  const got = Buffer.from(hashPassword(password, row.salt), 'hex');
  const want = Buffer.from(row.hash, 'hex');
  return got.length === want.length && timingSafeEqual(got, want);
}

const newSalt = () => randomBytes(16).toString('hex');
const newToken = () => randomBytes(32).toString('hex');

export const USERNAME_RE = /^[a-z0-9._-]{3,20}$/;
export const MIN_PASSWORD = 8;

/** ครั้งแรกที่ยังไม่มีใครในระบบ สร้าง admin ให้ พร้อมบังคับเปลี่ยนรหัส */
export function ensureFirstAdmin() {
  if (users.count() > 0) return null;
  // ไม่ตั้งรหัสตายตัวไว้ในโค้ด — ถ้าไม่ได้กำหนดมาเองจะสุ่มให้ แล้วพิมพ์ออก console ครั้งเดียว
  const fromEnv = String(process.env.LC_ADMIN_PASSWORD || '');
  const usable = fromEnv.length >= MIN_PASSWORD;
  const password = usable ? fromEnv : randomBytes(9).toString('base64url');
  const salt = newSalt();
  users.create({
    username: 'admin', display: 'ผู้ดูแลระบบ', role: 'admin',
    salt, hash: hashPassword(password, salt), mustChange: 1,
  });
  return { username: 'admin', password, generated: !usable, envTooShort: !!fromEnv && !usable };
}

export function register({ username, password, display, role = 'user', mustChange = 0 }) {
  const uname = String(username || '').trim().toLowerCase();
  if (!USERNAME_RE.test(uname)) return { ok: false, msg: 'ชื่อผู้ใช้ต้องเป็น a-z 0-9 . _ - ยาว 3–20 ตัว' };
  if (users.get(uname)) return { ok: false, msg: 'มีชื่อผู้ใช้นี้อยู่แล้ว' };
  if (String(password || '').length < MIN_PASSWORD) return { ok: false, msg: `รหัสผ่านต้องยาวอย่างน้อย ${MIN_PASSWORD} ตัวอักษร` };
  const salt = newSalt();
  users.create({ username: uname, display: display || uname, role, salt, hash: hashPassword(password, salt), mustChange });
  return { ok: true, user: publicUser(users.get(uname)) };
}

/**
 * จำกัดการเดารหัส 2 ชั้น
 *  - รายชื่อผู้ใช้ : กันเดารหัสของคนใดคนหนึ่ง (ล็อกเร็ว)
 *  - ราย IP       : กันยิงหว่านสลับชื่อไปเรื่อย ๆ ซึ่งชั้นแรกจับไม่ได้เลย
 *                   เพดาน IP ตั้งสูงกว่ามาก เพื่อไม่ให้ NAT ทั้งออฟฟิศโดนล็อกเพราะคนเดียวพิมพ์ผิด
 */
const failures = new Map();
const ipFailures = new Map();
const LOCK_AFTER = 8;
const LOCK_MS = 5 * 60 * 1000;
const IP_LOCK_AFTER = 30;
const IP_LOCK_MS = 10 * 60 * 1000;

const locked = (map, key, after, ms) => {
  const f = map.get(key);
  if (!f || f.count < after) return 0;
  const left = ms - (Date.now() - f.at);
  return left > 0 ? Math.ceil(left / 1000) : 0;
};
const noteFail = (map, key) => {
  if (!key) return;
  const cur = map.get(key) || { count: 0 };
  map.set(key, { count: cur.count + 1, at: Date.now() });
};

/** ล้างตัวนับที่หมดอายุ ไม่ให้ Map โตไม่หยุดจากการยิงสุ่มชื่อ */
export function purgeLoginFailures(now = Date.now()) {
  for (const [k, f] of failures) if (now - f.at > LOCK_MS) failures.delete(k);
  for (const [k, f] of ipFailures) if (now - f.at > IP_LOCK_MS) ipFailures.delete(k);
}

export function login({ username, password, ip = null }) {
  const uname = String(username || '').trim().toLowerCase();
  const waitUser = locked(failures, uname, LOCK_AFTER, LOCK_MS);
  const waitIp = ip ? locked(ipFailures, ip, IP_LOCK_AFTER, IP_LOCK_MS) : 0;
  const wait = Math.max(waitUser, waitIp);
  if (wait) return { ok: false, msg: `ใส่รหัสผิดหลายครั้งเกินไป ลองใหม่ใน ${wait} วินาที` };

  const row = users.get(uname);
  // ตอบข้อความเดียวกันทั้งกรณีไม่มีผู้ใช้และรหัสผิด เพื่อไม่ให้ใช้เดาว่ามีชื่อนี้ในระบบไหม
  if (!row || !samePassword(password, row)) {
    noteFail(failures, uname);
    noteFail(ipFailures, ip);
    return { ok: false, msg: 'ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง' };
  }
  if (row.disabled) return { ok: false, msg: 'บัญชีนี้ถูกระงับการใช้งาน' };

  failures.delete(uname);
  if (ip) ipFailures.delete(ip);

  // เปิด MFA ไว้ → ยังไม่ออกเซสชัน ต้องผ่านรหัสจากแอปอีกขั้นก่อน
  if (row.mfa_enabled && row.mfa_secret) {
    purgeMfaPending();
    const pending = newToken();
    mfaPending.set(pending, { username: uname, at: Date.now() });
    return { ok: true, mfaRequired: true, pending };
  }
  return startSession(uname);
}

/** ออกเซสชันให้ผู้ใช้ที่ผ่านการยืนยันครบแล้ว */
function startSession(uname) {
  users.touchLogin(uname);
  const token = newToken();
  sessions.create(token, uname, SESSION_TTL);
  return { ok: true, token, ttl: SESSION_TTL, user: publicUser(users.get(uname)) };
}

/**
 * เปิดเซสชันให้โดยไม่ผ่านหน้าล็อกอิน — ใช้ตอนตั้งรหัสผ่านผ่านลิงก์เชิญสำเร็จ
 *
 * ปลอดภัยเพราะกว่าจะมาถึงตรงนี้ได้ต้องถือโทเคนที่สุ่มมา 32 ไบต์ ซึ่งส่งไปทางอีเมล
 * ของเจ้าของบัญชีเท่านั้น และผู้เรียกเพิ่งตั้งรหัสผ่านใหม่ไปในคำขอเดียวกัน
 * ผู้เรียกที่มี MFA เปิดอยู่แล้ว เส้นทาง /api/invite จะไม่เรียกฟังก์ชันนี้
 */
export const createSessionFor = (username) => startSession(username);

// ---------- ขั้นที่สองของการล็อกอิน (MFA) ----------
// เก็บในหน่วยความจำ ไม่ลงฐาน เพราะมีอายุแค่ไม่กี่นาทีและหายไปตอนรีสตาร์ตก็ไม่เสียหาย
// (ผู้ใช้แค่ล็อกอินใหม่) · ตัวที่หมดอายุถูกกวาดทิ้งทุกครั้งที่มีคนล็อกอิน
const mfaPending = new Map();
const MFA_PENDING_MS = 5 * 60 * 1000;
/** รหัสที่เพิ่งใช้ไปของแต่ละคน — กันเอารหัสเดิมมาใช้ซ้ำภายในช่วงที่ยังไม่หมดอายุ */
const mfaUsed = new Map();

export function purgeMfaPending(now = Date.now()) {
  for (const [k, v] of mfaPending) if (now - v.at > MFA_PENDING_MS) mfaPending.delete(k);
  for (const [k, v] of mfaUsed) if (now - v.at > 2 * 60 * 1000) mfaUsed.delete(k);
}

/** ขั้นที่สอง: ยืนยันด้วยรหัส 6 หลักจากแอป */
export function loginMfa({ pending, code, ip = null }) {
  purgeMfaPending();
  const p = mfaPending.get(String(pending || ''));
  if (!p) return { ok: false, msg: 'ขั้นตอนยืนยันหมดอายุแล้ว — กรุณาเข้าสู่ระบบใหม่', expired: true };

  const wait = locked(failures, p.username, LOCK_AFTER, LOCK_MS);
  if (wait) return { ok: false, msg: `ใส่รหัสผิดหลายครั้งเกินไป ลองใหม่ใน ${wait} วินาที` };

  const row = users.get(p.username);
  if (!row || !row.mfa_enabled) { mfaPending.delete(pending); return { ok: false, msg: 'บัญชีนี้ไม่ได้เปิดการยืนยันสองขั้นตอน' }; }

  const given = String(code || '').replace(/\s/g, '');
  const used = mfaUsed.get(p.username);
  // เดิมกันแค่ "รหัสเดิมเป๊ะ ๆ" ซึ่งยังเปิดช่องให้เอารหัสของช่วงก่อนหน้ามาใช้ได้
  // ของจริงต้องเป็น one-time use: พอผ่านไปหนึ่งครั้งแล้ว รหัสของช่วงนั้นและก่อนหน้าต้องตายหมด
  const nowStep = stepOf();
  if (used && (used.code === given || used.step >= nowStep)) {
    return { ok: false, msg: 'รหัสนี้ใช้ไปแล้วหรือหมดอายุแล้ว — รอรหัสชุดถัดไปจากแอป' };
  }
  if (!verifyTotp(row.mfa_secret, given)) {
    noteFail(failures, p.username);
    noteFail(ipFailures, ip);
    return { ok: false, msg: 'รหัสยืนยันไม่ถูกต้อง หรือหมดอายุไปแล้ว — ใช้รหัสที่แอปโชว์อยู่ตอนนี้' };
  }

  mfaPending.delete(pending);
  mfaUsed.set(p.username, { code: given, step: nowStep, at: Date.now() });
  failures.delete(p.username);
  if (ip) ipFailures.delete(ip);
  return startSession(p.username);
}

// ---------- ตั้งค่า MFA ----------
/** ขอกุญแจใหม่ — เก็บไว้ก่อนแต่ยังไม่เปิดใช้ จนกว่าจะยืนยันด้วยรหัสจากแอปได้จริง */
export function startMfaSetup(username) {
  const row = users.get(username);
  if (!row) return { ok: false, msg: 'ไม่พบผู้ใช้' };
  if (row.mfa_enabled) return { ok: false, msg: 'บัญชีนี้เปิดการยืนยันสองขั้นตอนอยู่แล้ว' };
  const secret = newSecret();
  users.setMfa(username, secret, 0);
  return { ok: true, secret, pretty: prettySecret(secret), uri: otpauthUri({ user: username, secret }) };
}

/** ยืนยันว่าแอปตั้งถูกจริงแล้วค่อยเปิดใช้ ไม่งั้นผู้ใช้จะล็อกตัวเองออกจากระบบ */
export function enableMfa(username, code) {
  const row = users.get(username);
  if (!row) return { ok: false, msg: 'ไม่พบผู้ใช้' };
  if (row.mfa_enabled) return { ok: false, msg: 'เปิดอยู่แล้ว' };
  if (!row.mfa_secret) return { ok: false, msg: 'ยังไม่ได้ขอกุญแจ — กดเริ่มตั้งค่าก่อน' };
  if (!verifyTotp(row.mfa_secret, code)) return { ok: false, msg: 'รหัสยืนยันไม่ถูกต้อง — ตรวจว่านาฬิกาของมือถือตรงกับเวลาจริง' };
  users.setMfa(username, row.mfa_secret, 1);
  return { ok: true };
}

/**
 * ปิดการยืนยันสองขั้นตอนและลบกุญแจทิ้ง
 * เจ้าของบัญชีต้องยืนยันด้วยรหัสผ่านของตัวเอง ส่วนผู้ดูแลปิดให้ได้เลย
 * (ไว้ใช้ตอนผู้เรียนทำมือถือหาย ซึ่งเป็นเหตุผลหลักที่ต้องมีทางออกนี้)
 */
export function disableMfa(username, { password = null, byAdmin = false } = {}) {
  const row = users.get(username);
  if (!row) return { ok: false, msg: 'ไม่พบผู้ใช้' };
  if (!byAdmin && !samePassword(password, row)) return { ok: false, msg: 'รหัสผ่านไม่ถูกต้อง' };
  users.setMfa(username, '', 0);
  // ผู้ดูแลรีเซ็ตให้ = มือถือหายหรือบัญชีมีปัญหา จึงเตะที่ค้างล็อกอินอยู่ออกให้หมด
  // (เจ้าตัวที่ปิดเองยังนั่งอยู่หน้าเครื่อง ไม่ต้องไล่ออกจากระบบ)
  if (byAdmin) sessions.destroyUser(username);
  return { ok: true };
}

export function changePassword({ username, newPass, oldPass = null, mustChange = 0 }) {
  const row = users.get(username);
  if (!row) return { ok: false, msg: 'ไม่พบผู้ใช้' };
  if (oldPass !== null && !samePassword(oldPass, row)) return { ok: false, msg: 'รหัสผ่านเดิมไม่ถูกต้อง' };
  if (String(newPass || '').length < MIN_PASSWORD) return { ok: false, msg: `รหัสผ่านใหม่ต้องยาวอย่างน้อย ${MIN_PASSWORD} ตัวอักษร` };
  const salt = newSalt();
  users.setPassword(username, salt, hashPassword(newPass, salt), mustChange);
  return { ok: true };
}

export function removeUser(username) {
  if (username === 'admin') return { ok: false, msg: 'ห้ามลบบัญชี admin หลัก' };
  if (!users.get(username)) return { ok: false, msg: 'ไม่พบผู้ใช้' };
  sessions.destroyUser(username);
  progress.clear(username);
  users.remove(username);
  return { ok: true };
}

export const publicUser = (row) => (row ? {
  username: row.username,
  display: row.display,
  role: row.role,
  disabled: !!row.disabled,
  mustChange: !!row.must_change,
  createdAt: row.created_at,
  lastLogin: row.last_login,
  email: row.email || '',
  empId: row.emp_id || '',
  mfaEnabled: !!row.mfa_enabled,
  // ไม่ส่ง mfa_secret ออกไปเด็ดขาด — ส่งเฉพาะตอนขอตั้งค่าครั้งแรกเท่านั้น
} : null);

/** รูปแบบอีเมลแบบหลวม ๆ พอกันพิมพ์ผิด ไม่ได้ตั้งใจบังคับตาม RFC */
export const EMAIL_RE = /^[^\s@]+@[^\s@.]+\.[^\s@]{2,}$/;

/** แก้ข้อมูลประจำตัว — ใช้ทั้งฝั่งผู้ดูแลและเจ้าของบัญชีเอง */
export function updateProfile(username, { display, email, empId }) {
  const row = users.get(username);
  if (!row) return { ok: false, msg: 'ไม่พบผู้ใช้' };
  const name = display === undefined ? row.display : String(display).trim();
  const mail = email === undefined ? (row.email || '') : String(email).trim();
  const emp = empId === undefined ? (row.emp_id || '') : String(empId).trim();
  if (!name) return { ok: false, msg: 'ชื่อที่แสดงห้ามว่าง' };
  if (name.length > 60) return { ok: false, msg: 'ชื่อที่แสดงยาวเกินไป' };
  if (mail && !EMAIL_RE.test(mail)) return { ok: false, msg: 'รูปแบบอีเมลไม่ถูกต้อง' };
  if (emp.length > 30) return { ok: false, msg: 'รหัสพนักงานยาวเกินไป' };
  users.setProfile(username, { display: name, email: mail, empId: emp });
  return { ok: true, user: publicUser(users.get(username)) };
}

// ---------- cookie ----------
export function readCookie(req, name = COOKIE) {
  const raw = req.headers.cookie || '';
  for (const part of raw.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return null;
}

/**
 * request นี้มาทาง HTTPS ไหม — ดูทั้ง TLS ตรง ๆ และ header ที่ reverse proxy ใส่มาให้
 * ตั้ง LC_SECURE_COOKIE=1 เพื่อบังคับ (กรณี proxy ไม่ได้ส่ง X-Forwarded-Proto)
 */
export function isSecureRequest(req) {
  if (process.env.LC_SECURE_COOKIE === '1') return true;
  if (process.env.LC_SECURE_COOKIE === '0') return false;
  if (req?.socket?.encrypted) return true;
  return String(req?.headers?.['x-forwarded-proto'] || '').split(',')[0].trim() === 'https';
}

export const sessionCookie = (token, ttl, secure = false) =>
  `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.floor(ttl / 1000)}${secure ? '; Secure' : ''}`;
export const clearCookie = (secure = false) =>
  `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure ? '; Secure' : ''}`;

/** ผู้ใช้ของ request นี้ (หรือ null) */
export function currentUser(req) {
  const row = sessions.get(readCookie(req));
  if (!row) return null;
  if (row.disabled) return null;
  return {
    username: row.username, display: row.display, role: row.role,
    mustChange: !!row.must_change, mfaEnabled: !!row.mfa_enabled, token: row.token,
  };
}

export { SESSION_TTL, COOKIE };

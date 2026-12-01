// ============================================================
//  ลิงก์เชิญเข้าใช้งาน — ผู้ดูแลสร้างบัญชี ระบบส่งอีเมล ผู้เรียนตั้งรหัสผ่านเอง
//
//  ของเดิม: ผู้ดูแลพิมพ์รหัสผ่านให้แล้วบอกปากเปล่า/ทางแชต แปลว่า
//    1. ผู้ดูแลรู้รหัสของทุกคน ตรวจสอบย้อนหลังไม่ได้ว่าใครเป็นคนทำอะไร
//    2. รหัสเดินทางผ่านช่องที่ไม่ได้เข้ารหัสและค้างอยู่ในประวัติแชตตลอดไป
//  ของใหม่: ไม่มีใครรู้รหัสของผู้เรียนเลยแม้แต่ระบบ มีแต่ลิงก์อายุสั้นที่ใช้ได้ครั้งเดียว
// ============================================================
import { randomBytes, createHash, timingSafeEqual } from 'node:crypto';
import { users, invites, sessions } from './db.js';
import { changePassword, publicUser, MIN_PASSWORD } from './auth.js';
import { sendMail, mailerReady } from './mailer.js';

/** อายุลิงก์ — สั้นพอที่ลิงก์หลุดแล้วไม่ค้างนาน ยาวพอให้คนลาพักร้อนกลับมาทัน */
export const INVITE_TTL_HOURS = Math.min(336, Math.max(1,
  parseInt(process.env.LC_INVITE_TTL_HOURS || '72', 10) || 72));

const hashToken = (t) => createHash('sha256').update(String(t)).digest('hex');

/**
 * เทียบแฮชแบบคงเวลา — ถึงจะค้นด้วย primary key แล้วก็ยังเทียบซ้ำอีกชั้น
 * เพื่อไม่ให้เวลาที่ใช้ตอบบอกใบ้ว่าโทเคนที่เดามาใกล้ของจริงแค่ไหน
 */
function sameHash(a, b) {
  const x = Buffer.from(String(a), 'utf8'), y = Buffer.from(String(b), 'utf8');
  return x.length === y.length && timingSafeEqual(x, y);
}

/**
 * ออกลิงก์ใหม่ให้ผู้ใช้คนหนึ่ง — ของเก่าที่ยังไม่ได้ใช้จะถูกยกเลิกทิ้งทั้งหมด
 * @param {string} username
 * @param {{kind?: 'invite'|'reset', sentTo?: string}} opt
 * @returns {{ok:boolean, token?:string, expiresAt?:number, msg?:string}}
 */
export function issueInvite(username, { kind = 'invite', sentTo = '' } = {}) {
  const row = users.get(username);
  if (!row) return { ok: false, msg: 'ไม่พบผู้ใช้' };
  invites.purge();
  invites.killFor(username);
  const token = randomBytes(32).toString('base64url');
  const expiresAt = Date.now() + INVITE_TTL_HOURS * 3600 * 1000;
  invites.create({ tokenHash: hashToken(token), username, kind, expiresAt, sentTo });
  return { ok: true, token, expiresAt };
}

/** อ่านลิงก์โดยยังไม่ใช้ — หน้าเว็บเรียกตอนเปิดลิงก์ เพื่อรู้ว่าจะทักชื่อใคร */
export function readInvite(token) {
  if (!token || typeof token !== 'string' || token.length > 200) {
    return { ok: false, msg: 'ลิงก์ไม่ถูกต้อง' };
  }
  const h = hashToken(token);
  const row = invites.get(h);
  // ข้อความเดียวกันหมดทุกกรณี — ไม่บอกว่า "ไม่มีลิงก์นี้" หรือ "ลิงก์นี้ใช้ไปแล้ว"
  // เพราะต่างกันเมื่อไหร่ คนที่ยิงเดาโทเคนจะรู้ทันทีว่าเดาถูกบางส่วน
  const bad = { ok: false, msg: 'ลิงก์นี้ใช้ไม่ได้แล้ว — หมดอายุ ถูกใช้ไปแล้ว หรือมีการออกลิงก์ใหม่ทับ' };
  if (!row || !sameHash(row.token_hash, h)) return bad;
  if (row.used_at) return bad;
  if (row.expires_at < Date.now()) return bad;
  const u = users.get(row.username);
  if (!u) return bad;
  if (u.disabled) return { ok: false, msg: 'บัญชีนี้ถูกระงับอยู่ — ติดต่อผู้ดูแลระบบ' };
  return {
    ok: true,
    username: u.username,
    display: u.display || u.username,
    email: u.email || '',
    kind: row.kind,
    expiresAt: row.expires_at,
    minPassword: MIN_PASSWORD,
  };
}

/**
 * ใช้ลิงก์: ตั้งรหัสผ่านใหม่แล้วเปิดเซสชันให้เลย
 * เปิดเซสชันให้ทันทีเพราะขั้นถัดไปคือลงทะเบียน MFA ซึ่งต้องมีเซสชันอยู่แล้ว
 * ถ้าให้ไปล็อกอินใหม่เองจะเจอด่าน MFA ที่ยังตั้งไม่ได้ กลายเป็นวนลูป
 */
export function claimInvite(token, password) {
  const info = readInvite(token);
  if (!info.ok) return info;
  const pass = String(password ?? '');
  if (pass.length < MIN_PASSWORD) return { ok: false, msg: `รหัสผ่านต้องยาวอย่างน้อย ${MIN_PASSWORD} ตัวอักษร` };

  // ตัดโทเคนทิ้งก่อนเปลี่ยนรหัส — ถ้าสองคำขอมาพร้อมกัน จะมีแค่คำขอเดียวที่ผ่าน
  if (!invites.use(hashToken(token))) {
    return { ok: false, msg: 'ลิงก์นี้ถูกใช้ไปแล้ว' };
  }
  const r = changePassword({ username: info.username, newPass: pass, mustChange: 0 });
  if (!r.ok) return r;

  // เตะเซสชันเก่าทิ้งทั้งหมด — ถ้าลิงก์นี้ถูกใช้เพราะบัญชีโดนยึด คนที่ยึดไว้ต้องหลุดด้วย
  sessions.destroyUser(info.username);
  return { ok: true, username: info.username, user: publicUser(users.get(info.username)) };
}

/** ลิงก์ที่ยังใช้ได้อยู่ของผู้ใช้คนหนึ่ง — หน้า admin ใช้โชว์ว่าเชิญไปแล้วหรือยัง */
export function pendingInvite(username) {
  const row = invites.latestFor(username);
  return row ? { createdAt: row.created_at, expiresAt: row.expires_at, sentTo: row.sent_to, kind: row.kind } : null;
}

// ---------------------------------------------------------------
//  เนื้อจดหมาย
// ---------------------------------------------------------------

const thDate = (ms) => new Date(ms).toLocaleString('th-TH', {
  dateStyle: 'full', timeStyle: 'short', timeZone: process.env.TZ || 'Asia/Bangkok',
});

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/**
 * ประกอบจดหมายเชิญ — มีทั้งข้อความล้วนและ HTML
 * ตั้งใจไม่ใส่รูปจากภายนอก เพราะโปรแกรมอ่านเมลส่วนใหญ่บล็อกรูปไว้ก่อน
 * จดหมายที่พึ่งรูปจะมาถึงเป็นกล่องเปล่า และยังเป็นตัวบอกผู้ส่งว่าใครเปิดอ่านแล้วด้วย
 */
export function inviteEmail({ display, username, url, expiresAt, kind = 'invite', siteName = 'ASD ACADEMY' }) {
  const isReset = kind === 'reset';
  const subject = isReset
    ? `ตั้งรหัสผ่านใหม่สำหรับบัญชี ${username} — ${siteName}`
    : `เชิญเข้าใช้งาน ${siteName} — ตั้งรหัสผ่านของคุณ`;

  const head = isReset
    ? `มีการขอตั้งรหัสผ่านใหม่ให้บัญชี ${username} ของคุณ`
    : `ผู้ดูแลระบบได้สร้างบัญชีผู้เรียนให้คุณแล้ว`;

  const text = [
    `สวัสดีครับคุณ${display}`,
    '',
    head,
    '',
    `ชื่อผู้ใช้ของคุณคือ : ${username}`,
    '',
    'เปิดลิงก์ด้านล่างเพื่อตั้งรหัสผ่านด้วยตัวเอง',
    url,
    '',
    `ลิงก์นี้ใช้ได้ครั้งเดียว และหมดอายุ ${thDate(expiresAt)}`,
    '',
    'สิ่งที่ต้องเตรียม',
    '  หลังตั้งรหัสผ่านเสร็จ ระบบจะให้ลงทะเบียนยืนยันสองขั้นตอน (MFA) ทันที',
    '  ติดตั้งแอป authenticator ในมือถือไว้ก่อน เช่น Google Authenticator,',
    '  Microsoft Authenticator หรือ Authy แล้วใช้แอปนั้นสแกน QR ที่หน้าจอ',
    '',
    'ถ้าคุณไม่ได้เป็นคนขอ หรือไม่รู้จักระบบนี้ ให้ลบอีเมลฉบับนี้ทิ้ง',
    'ตราบใดที่ไม่มีใครเปิดลิงก์ บัญชีจะยังเข้าใช้งานไม่ได้',
    '',
    `— ${siteName}`,
  ].join('\n');

  const html = `<!doctype html><html lang="th"><body style="margin:0;padding:24px;background:#f4f6fb;
  font-family:'Segoe UI',Tahoma,'Noto Sans Thai',sans-serif;color:#1c2333">
  <div style="max-width:560px;margin:0 auto;background:#fff;border-radius:14px;
    box-shadow:0 2px 14px rgba(20,30,60,.08);overflow:hidden">
    <div style="background:#10172c;padding:22px 28px">
      <div style="color:#fff;font-size:19px;font-weight:700;letter-spacing:.5px">${esc(siteName)}</div>
      <div style="color:#8fa3c8;font-size:12.5px;margin-top:3px">ศูนย์ฝึกอบรม IT Infrastructure &amp; System Engineering</div>
    </div>
    <div style="padding:26px 28px">
      <p style="margin:0 0 14px;font-size:15px">สวัสดีครับคุณ <b>${esc(display)}</b></p>
      <p style="margin:0 0 18px;font-size:14px;line-height:1.75;color:#3b4761">${esc(head)}</p>
      <table style="margin:0 0 20px;font-size:13.5px;border-collapse:collapse">
        <tr><td style="padding:3px 14px 3px 0;color:#6b7893">ชื่อผู้ใช้</td>
            <td style="padding:3px 0;font-family:ui-monospace,Consolas,monospace;font-weight:600">${esc(username)}</td></tr>
      </table>
      <a href="${esc(url)}" style="display:inline-block;background:#e4344f;color:#fff;text-decoration:none;
        padding:13px 26px;border-radius:9px;font-size:15px;font-weight:600">ตั้งรหัสผ่านของฉัน</a>
      <p style="margin:18px 0 0;font-size:12.5px;color:#6b7893;line-height:1.7">
        กดปุ่มไม่ได้ ให้คัดลอกลิงก์นี้ไปวางในเบราว์เซอร์<br>
        <span style="word-break:break-all;color:#3b5bdb">${esc(url)}</span>
      </p>
      <p style="margin:16px 0 0;font-size:12.5px;color:#6b7893">
        ลิงก์นี้ <b>ใช้ได้ครั้งเดียว</b> และหมดอายุ ${esc(thDate(expiresAt))}
      </p>
      <div style="margin:22px 0 0;padding:14px 16px;background:#f4f7fc;border-left:3px solid #3b5bdb;border-radius:0 8px 8px 0">
        <div style="font-size:13.5px;font-weight:600;margin-bottom:6px">เตรียมมือถือไว้ด้วย</div>
        <div style="font-size:12.8px;line-height:1.75;color:#3b4761">
          หลังตั้งรหัสผ่านเสร็จ ระบบจะให้ลงทะเบียนยืนยันสองขั้นตอนทันที
          ติดตั้งแอป authenticator ไว้ก่อน เช่น Google Authenticator,
          Microsoft Authenticator หรือ Authy แล้วใช้แอปนั้นสแกน QR ที่หน้าจอ
        </div>
      </div>
      <p style="margin:20px 0 0;font-size:12px;color:#8a95ad;line-height:1.7">
        ถ้าคุณไม่ได้เป็นคนขอ หรือไม่รู้จักระบบนี้ ให้ลบอีเมลฉบับนี้ทิ้ง —
        ตราบใดที่ไม่มีใครเปิดลิงก์ บัญชีจะยังเข้าใช้งานไม่ได้
      </p>
    </div>
  </div>
</body></html>`;

  return { subject, text, html };
}

/**
 * ส่งลิงก์ให้ผู้ใช้ทางอีเมล
 * ไม่โยน Error ออกไป — ส่งไม่สำเร็จไม่ควรทำให้ "สร้างบัญชี" ล้มตาม
 * เพราะบัญชีสร้างไปแล้วจริง ๆ และผู้ดูแลยังส่งลิงก์ให้ด้วยมือได้
 */
export async function mailInvite({ to, display, username, url, expiresAt, kind }) {
  if (!mailerReady()) return { ok: false, msg: 'ยังไม่ได้ตั้งค่าเซิร์ฟเวอร์อีเมล', notConfigured: true };
  if (!to) return { ok: false, msg: 'ผู้ใช้รายนี้ยังไม่มีอีเมล' };
  const { subject, text, html } = inviteEmail({ display, username, url, expiresAt, kind });
  try {
    const r = await sendMail({ to, subject, text, html });
    return { ok: true, messageId: r.messageId };
  } catch (e) {
    return { ok: false, msg: e.message };
  }
}

// ============================================================
//  ลิงก์เชิญทางอีเมล — ผู้ดูแลสร้างบัญชี ผู้เรียนตั้งรหัสผ่านและ MFA เอง
//
//  ทดสอบกับเซิร์ฟเวอร์จริง + เซิร์ฟเวอร์ SMTP จำลอง เพื่อให้แน่ใจว่า
//  "ลิงก์ที่อยู่ในอีเมลจริง ๆ" ใช้งานได้ ไม่ใช่แค่ฟังก์ชันภายในคืนค่าถูก
// ============================================================
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import { startServer, client } from './helpers/server.js';
import { totp } from '../server/totp.js';

/** เซิร์ฟเวอร์ SMTP จำลอง — เก็บจดหมายทุกฉบับไว้ให้ตรวจ */
function mailbox() {
  const mails = [];
  const srv = createServer((sock) => {
    let inData = false, data = '', buf = '';
    sock.setEncoding('utf8');
    sock.write('220 fake ESMTP\r\n');
    sock.on('data', (chunk) => {
      buf += chunk;
      let i;
      while ((i = buf.indexOf('\r\n')) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 2);
        if (inData) {
          if (line === '.') { inData = false; mails.push(data); data = ''; sock.write('250 OK\r\n'); }
          else data += line + '\r\n';
          continue;
        }
        const cmd = line.split(' ')[0].toUpperCase();
        if (cmd === 'EHLO') sock.write('250-fake\r\n250 8BITMIME\r\n');
        else if (cmd === 'DATA') { inData = true; sock.write('354 go\r\n'); }
        else if (cmd === 'QUIT') { sock.write('221 bye\r\n'); sock.end(); }
        else sock.write('250 OK\r\n');
      }
    });
    sock.on('error', () => {});
  });
  return { srv, mails };
}

const listen = (srv) => new Promise((r) => srv.listen(0, '127.0.0.1', () => r(srv.address().port)));

/** ถอดเนื้อจดหมาย (base64 ทั้งก้อน) กลับมาเป็นข้อความอ่านได้ */
function mailText(raw) {
  return raw.split(/\r\n--/).map((part) => {
    const body = part.split('\r\n\r\n').slice(1).join('\r\n\r\n');
    try { return Buffer.from(body.replace(/\r\n/g, ''), 'base64').toString('utf8'); }
    catch { return ''; }
  }).join('\n');
}

/** เปิดเซิร์ฟเวอร์พร้อมตั้งค่า SMTP ให้ชี้มาที่กล่องจดหมายจำลอง */
async function withMail(extraEnv = {}) {
  const box = mailbox();
  const port = await listen(box.srv);
  const srv = await startServer({
    LC_SMTP_HOST: '127.0.0.1', LC_SMTP_PORT: String(port), LC_SMTP_SECURE: 'none',
    LC_SMTP_FROM: 'ศูนย์ฝึกอบรม ASD <noreply@asd-academy.com>',
    LC_BASE_URL: 'https://asd-academy.test',
    ...extraEnv,
  });
  const stop = async () => { await srv.stop(); box.srv.close(); };
  return { srv, mails: box.mails, stop };
}

/**
 * ล็อกอิน admin แล้วปลดด่านบังคับเปลี่ยนรหัสให้เรียบร้อย
 * บัญชี admin แรกเริ่มติด must_change อยู่ ถ้าไม่ปลดก่อน เส้นทาง /api/admin/* จะถูกปฏิเสธหมด
 * (ซึ่งเป็นพฤติกรรมที่ถูกแล้ว — จึงต้องทำให้เหมือนของจริง ไม่ใช่ไปปิดด่านทิ้ง)
 */
const ADMIN_PASS = 'admin-changed-12345';
const loginAdmin = async (c, srv) => {
  const r = await c.req('POST', '/api/auth/login', { username: 'admin', password: srv.adminPass });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const ch = await c.req('POST', '/api/auth/password', { oldPass: srv.adminPass, newPass: ADMIN_PASS });
  assert.equal(ch.status, 200, JSON.stringify(ch.data));
};

// ---------------------------------------------------------------

test('สร้างบัญชีโดยไม่ตั้งรหัส → ส่งอีเมลพร้อมลิงก์ให้เจ้าตัวตั้งเอง', async (t) => {
  const { srv, mails, stop } = await withMail();
  t.after(stop);
  const admin = client(srv.base);
  await loginAdmin(admin, srv);

  const r = await admin.req('POST', '/api/admin/users', {
    username: 'somchai', display: 'สมชาย ใจดี', email: 'somchai@company.co.th',
  });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(r.data.invite.emailed, true, `ส่งเมลไม่สำเร็จ: ${r.data.invite.mailError}`);
  assert.match(r.data.invite.url, /^https:\/\/asd-academy\.test\/#\/setup\/[A-Za-z0-9_-]+$/);

  // จดหมายต้องถึงจริง และมีลิงก์ตัวเดียวกับที่ตอบกลับมา
  assert.equal(mails.length, 1, 'ต้องมีจดหมายหนึ่งฉบับ');
  const body = mailText(mails[0]);
  assert.ok(body.includes(r.data.invite.url), 'ลิงก์ในจดหมายไม่ตรงกับที่ API ตอบ');
  assert.ok(body.includes('somchai'), 'จดหมายต้องบอกชื่อผู้ใช้');
  assert.ok(/authenticator/i.test(body), 'จดหมายต้องบอกให้เตรียมแอป authenticator');

  // รหัสผ่านที่เซิร์ฟเวอร์สุ่มไว้ต้องไม่หลุดออกมาทางไหนเลย
  assert.ok(!('password' in r.data.user), 'ห้ามส่งรหัสผ่านกลับมาใน response');
});

test('ไม่ใส่ทั้งอีเมลและรหัสผ่าน ต้องถูกปฏิเสธ — ไม่ใช่สร้างบัญชีที่ไม่มีใครเข้าได้ทิ้งไว้', async (t) => {
  const { srv, stop } = await withMail();
  t.after(stop);
  const admin = client(srv.base);
  await loginAdmin(admin, srv);

  const r = await admin.req('POST', '/api/admin/users', { username: 'ghost', display: 'ไร้ตัวตน' });
  assert.equal(r.status, 400);
  assert.match(r.data.error, /อีเมล/);

  const list = await admin.req('GET', '/api/admin/users');
  assert.ok(!list.data.users.some((u) => u.username === 'ghost'), 'ห้ามสร้างบัญชีค้างไว้');
});

test('ลิงก์ใช้ตั้งรหัสผ่านได้ เข้าระบบต่อได้เลย และไม่ติดด่านเปลี่ยนรหัสซ้ำ', async (t) => {
  const { srv, stop } = await withMail();
  t.after(stop);
  const admin = client(srv.base);
  await loginAdmin(admin, srv);

  const made = await admin.req('POST', '/api/admin/users', {
    username: 'somsri', display: 'สมศรี', email: 'somsri@company.co.th',
  });
  const token = made.data.invite.url.split('/setup/')[1];

  const learner = client(srv.base);
  const peek = await learner.req('GET', `/api/invite/${token}`);
  assert.equal(peek.status, 200);
  assert.equal(peek.data.invite.username, 'somsri');
  assert.equal(peek.data.invite.display, 'สมศรี');
  assert.ok(!('token' in peek.data.invite), 'ห้ามสะท้อนโทเคนกลับมา');

  const claim = await learner.req('POST', `/api/invite/${token}`, { password: 'my-own-pass-99' });
  assert.equal(claim.status, 200, JSON.stringify(claim.data));
  assert.ok(claim.setCookie.length, 'ต้องได้คุกกี้เซสชันมาเลย ไม่ต้องล็อกอินซ้ำ');

  // สำคัญ: ต้องไม่ติด must_change อีก ไม่งั้นเพิ่งตั้งรหัสเองก็ยังโดนบังคับให้ตั้งใหม่
  const me = await learner.req('GET', '/api/auth/me');
  assert.equal(me.data.user.username, 'somsri');
  assert.equal(me.data.user.mustChange, false, 'ตั้งรหัสเองแล้วต้องไม่ติดด่านเปลี่ยนรหัส');

  // และรหัสที่ตั้งเองต้องใช้ล็อกอินได้จริง
  const again = client(srv.base);
  const li = await again.req('POST', '/api/auth/login', { username: 'somsri', password: 'my-own-pass-99' });
  assert.equal(li.status, 200, JSON.stringify(li.data));
});

test('ลิงก์ใช้ได้ครั้งเดียว — ยิงซ้ำต้องไม่ผ่าน', async (t) => {
  const { srv, stop } = await withMail();
  t.after(stop);
  const admin = client(srv.base);
  await loginAdmin(admin, srv);
  const made = await admin.req('POST', '/api/admin/users', {
    username: 'once', display: 'ครั้งเดียว', email: 'once@company.co.th',
  });
  const token = made.data.invite.url.split('/setup/')[1];

  assert.equal((await client(srv.base).req('POST', `/api/invite/${token}`, { password: 'first-pass-11' })).status, 200);

  const second = await client(srv.base).req('POST', `/api/invite/${token}`, { password: 'second-pass-22' });
  assert.equal(second.status, 400, 'ลิงก์เดิมต้องใช้ซ้ำไม่ได้');

  // รหัสต้องยังเป็นของครั้งแรก ไม่ใช่ถูกเขียนทับด้วยคำขอที่สอง
  const li = await client(srv.base).req('POST', '/api/auth/login', { username: 'once', password: 'first-pass-11' });
  assert.equal(li.status, 200, 'รหัสจากการใช้ครั้งแรกต้องยังใช้ได้');
});

test('ออกลิงก์ใหม่ทับ → ลิงก์เก่าตายทันที', async (t) => {
  const { srv, stop } = await withMail();
  t.after(stop);
  const admin = client(srv.base);
  await loginAdmin(admin, srv);
  const made = await admin.req('POST', '/api/admin/users', {
    username: 'resend', display: 'ส่งซ้ำ', email: 'resend@company.co.th',
  });
  const oldToken = made.data.invite.url.split('/setup/')[1];

  const again = await admin.req('POST', '/api/admin/invite/resend', {});
  assert.equal(again.status, 200, JSON.stringify(again.data));
  const newToken = again.data.invite.url.split('/setup/')[1];
  assert.notEqual(newToken, oldToken);

  assert.equal((await client(srv.base).req('GET', `/api/invite/${oldToken}`)).status, 404,
    'ลิงก์เก่าที่หลุดไปแล้วต้องใช้ไม่ได้อีก');
  assert.equal((await client(srv.base).req('GET', `/api/invite/${newToken}`)).status, 200);
});

test('โทเคนมั่ว / ว่าง / ยาวเกิน ต้องถูกปฏิเสธด้วยข้อความเดียวกันหมด', async (t) => {
  const { srv, stop } = await withMail();
  t.after(stop);
  const c = client(srv.base);
  const msgs = new Set();
  for (const bad of ['abcdefghijklmnop', 'x'.repeat(199), '....', '%2F%2Fetc']) {
    const r = await c.req('GET', `/api/invite/${bad}`);
    assert.equal(r.status, 404, bad);
    msgs.add(r.data.error);
  }
  assert.equal(msgs.size, 1, `ข้อความต้องเหมือนกันหมด ไม่งั้นบอกใบ้ว่าเดาใกล้แค่ไหน — ได้: ${[...msgs].join(' / ')}`);
});

test('บัญชีที่เปิด MFA ไว้แล้ว ใช้ลิงก์ตั้งรหัสใหม่ต้องไม่ได้เซสชันทันที', async (t) => {
  const { srv, stop } = await withMail({ LC_REQUIRE_MFA: '1' });
  t.after(stop);
  const admin = client(srv.base);
  await loginAdmin(admin, srv);

  // admin ต้องตั้ง MFA ของตัวเองก่อน ถึงจะเรียกเส้นทางอื่นได้เมื่อบังคับ MFA
  const setup = await admin.req('POST', '/api/auth/mfa/setup');
  await admin.req('POST', '/api/auth/mfa/enable', { code: totp(setup.data.secret) });

  const made = await admin.req('POST', '/api/admin/users', {
    username: 'hasmfa', display: 'มีเอ็มเอฟเอ', email: 'hasmfa@company.co.th',
  });
  const learner = client(srv.base);
  await learner.req('POST', `/api/invite/${made.data.invite.url.split('/setup/')[1]}`, { password: 'learner-pass-1' });

  // ผู้เรียนเปิด MFA ของตัวเอง
  const ls = await learner.req('POST', '/api/auth/mfa/setup');
  await learner.req('POST', '/api/auth/mfa/enable', { code: totp(ls.data.secret) });

  // ต่อมาลืมรหัส ผู้ดูแลส่งลิงก์ตั้งรหัสใหม่ให้
  const reset = await admin.req('POST', '/api/admin/invite/hasmfa', {});
  const token = reset.data.invite.url.split('/setup/')[1];

  const thief = client(srv.base);
  const claim = await thief.req('POST', `/api/invite/${token}`, { password: 'stolen-pass-9' });
  assert.equal(claim.status, 200);
  assert.equal(claim.data.mfaRequired, true, 'ต้องบอกว่ายังต้องผ่านขั้นที่สอง');
  assert.equal(claim.setCookie.length, 0,
    'คนที่เข้าถึงอีเมลได้ ต้องยังยึดบัญชีไม่ได้ถ้าไม่มีมือถือของเจ้าของ');
  assert.equal((await thief.req('GET', '/api/auth/me')).data.user, null);
});

test('คนที่ไม่ใช่ admin ออกลิงก์ให้ใครไม่ได้', async (t) => {
  const { srv, stop } = await withMail();
  t.after(stop);
  const admin = client(srv.base);
  await loginAdmin(admin, srv);
  const made = await admin.req('POST', '/api/admin/users', {
    username: 'plain', display: 'ผู้เรียน', email: 'plain@company.co.th',
  });
  const learner = client(srv.base);
  await learner.req('POST', `/api/invite/${made.data.invite.url.split('/setup/')[1]}`, { password: 'plain-pass-123' });

  assert.equal((await learner.req('POST', '/api/admin/invite/admin', {})).status, 403);
  assert.equal((await learner.req('POST', '/api/admin/users',
    { username: 'evil', display: 'x', email: 'e@e.co' })).status, 403);
});

test('ส่งเมลไม่ได้ ต้องยังสร้างบัญชีสำเร็จและคืนลิงก์ให้ผู้ดูแลส่งเอง', async (t) => {
  // ไม่ตั้ง SMTP เลย — เครือข่ายปิดที่ไม่มีเมลเซิร์ฟเวอร์ต้องยังใช้ระบบนี้ได้
  const srv = await startServer({ LC_BASE_URL: 'https://asd-academy.test', LC_SMTP_HOST: '' });
  t.after(() => srv.stop());
  const admin = client(srv.base);
  await loginAdmin(admin, srv);

  const r = await admin.req('POST', '/api/admin/users', {
    username: 'offline', display: 'ออฟไลน์', email: 'offline@company.co.th',
  });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(r.data.invite.emailed, false);
  assert.ok(r.data.invite.mailError, 'ต้องบอกด้วยว่าส่งไม่ได้เพราะอะไร');
  assert.match(r.data.invite.url, /\/#\/setup\//, 'ต้องคืนลิงก์มาให้ส่งเอง');

  // ลิงก์ที่ได้มาต้องใช้ได้จริง
  const token = r.data.invite.url.split('/setup/')[1];
  assert.equal((await client(srv.base).req('POST', `/api/invite/${token}`,
    { password: 'offline-pass-1' })).status, 200);
});

test('หน้า admin เห็นว่าใครยังมีลิงก์ค้างอยู่ และหายไปเมื่อใช้แล้ว', async (t) => {
  const { srv, stop } = await withMail();
  t.after(stop);
  const admin = client(srv.base);
  await loginAdmin(admin, srv);
  const made = await admin.req('POST', '/api/admin/users', {
    username: 'waiting', display: 'รออยู่', email: 'waiting@company.co.th',
  });

  const before = (await admin.req('GET', '/api/admin/users')).data.users.find((u) => u.username === 'waiting');
  assert.ok(before.invite, 'ต้องบอกว่ามีลิงก์ค้าง');
  assert.equal(before.invite.sentTo, 'waiting@company.co.th');

  await client(srv.base).req('POST', `/api/invite/${made.data.invite.url.split('/setup/')[1]}`,
    { password: 'waiting-pass-1' });

  const after = (await admin.req('GET', '/api/admin/users')).data.users.find((u) => u.username === 'waiting');
  assert.equal(after.invite, null, 'ใช้ลิงก์แล้วต้องไม่ค้างอยู่อีก');
});

test('รหัสผ่านสั้นเกินไปต้องถูกปฏิเสธ และลิงก์ต้องยังใช้ได้อยู่', async (t) => {
  const { srv, stop } = await withMail();
  t.after(stop);
  const admin = client(srv.base);
  await loginAdmin(admin, srv);
  const made = await admin.req('POST', '/api/admin/users', {
    username: 'shorty', display: 'สั้น', email: 'shorty@company.co.th',
  });
  const token = made.data.invite.url.split('/setup/')[1];
  const c = client(srv.base);

  assert.equal((await c.req('POST', `/api/invite/${token}`, { password: 'abc' })).status, 400);
  // ต้องไม่เผาลิงก์ทิ้งเพราะพิมพ์รหัสสั้น ไม่งั้นผู้ใช้ต้องขอลิงก์ใหม่ทุกครั้งที่พิมพ์ผิด
  assert.equal((await c.req('POST', `/api/invite/${token}`, { password: 'long-enough-pass' })).status, 200);
});

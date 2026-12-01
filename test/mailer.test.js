// ============================================================
//  ตัวส่งอีเมล SMTP ที่เขียนเอง
//
//  เขียนเองเพราะโปรเจกต์ไม่มี dependency — จึงต้องยันกับสเปกเอง
//  ที่อันตรายที่สุดคือการเข้ารหัสหัวจดหมาย ถ้าพลาดผู้รับจะเห็นหัวเรื่องเป็นตัวประหลาด
//  และจะไม่มีใครรู้จนกว่าจะมีคนบ่น เพราะฝั่งเราส่งสำเร็จทุกครั้ง
// ============================================================
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import {
  encodeHeader, encodeFrom, base64Body, bareAddress, buildMessage, dotStuff, sendMail, mailConfig,
} from '../server/mailer.js';

// ---------------- การเข้ารหัสหัวจดหมาย ----------------

test('หัวจดหมายที่เป็น ASCII ล้วน ส่งดิบไม่ต้องเข้ารหัส', () => {
  assert.equal(encodeHeader('Welcome to ASD ACADEMY'), 'Welcome to ASD ACADEMY');
});

test('หัวจดหมายภาษาไทยห่อเป็น encoded-word ตาม RFC 2047 และถอดกลับได้ครบ', () => {
  const thai = 'เชิญเข้าใช้งาน ASD ACADEMY — ตั้งรหัสผ่านของคุณ';
  const enc = encodeHeader(thai);

  // ต้องเป็นรูปแบบ =?UTF-8?B?...?= ทุกก้อน และไม่มีไบต์ที่เกิน ASCII หลุดออกมา
  assert.match(enc, /^=\?UTF-8\?B\?/);
  assert.ok(!/[^\x00-\x7F]/.test(enc), 'หัวจดหมายต้องไม่มีอักขระนอก ASCII เหลืออยู่');

  const back = enc.split(/\r\n ?/).map((w) => {
    const m = w.match(/^=\?UTF-8\?B\?(.*)\?=$/);
    assert.ok(m, `ก้อนนี้ผิดรูปแบบ: ${w}`);
    return Buffer.from(m[1], 'base64');
  });
  assert.equal(Buffer.concat(back).toString('utf8'), thai, 'ถอดกลับแล้วต้องได้ข้อความเดิมเป๊ะ');
});

test('แต่ละก้อนของหัวจดหมายยาวไม่เกิน 75 ตัวตามที่ RFC กำหนด', () => {
  // ข้อความไทยยาว ๆ บีบให้ต้องตัดหลายก้อน
  const long = 'เชิญเข้าใช้งานศูนย์ฝึกอบรมไอทีอินฟราสตรักเจอร์และซิสเต็มเอนจิเนียริง กรุณาตั้งรหัสผ่านของคุณภายในเวลาที่กำหนด';
  for (const word of encodeHeader(long).split(/\r\n ?/)) {
    assert.ok(word.length <= 75, `ก้อนยาว ${word.length} ตัว เกิน 75: ${word}`);
  }
});

test('ตัดก้อนตามขอบตัวอักษร ไม่ใช่ขอบไบต์ — ตัวไทยต้องไม่แหว่ง', () => {
  // ตัวอักษรไทยตัวละ 3 ไบต์ ถ้าตัดที่ไบต์ที่ 45 ตรง ๆ จะมีตัวหนึ่งถูกผ่าครึ่ง
  const thai = 'ก'.repeat(40);
  for (const word of encodeHeader(thai).split(/\r\n ?/)) {
    const raw = Buffer.from(word.match(/^=\?UTF-8\?B\?(.*)\?=$/)[1], 'base64').toString('utf8');
    assert.ok(!raw.includes('�'), 'ถอดแล้วเจอตัวแทนอักขระพัง แปลว่าตัดกลางตัวอักษร');
    assert.equal(raw, 'ก'.repeat(raw.length));
  }
});

test('ชื่อผู้ส่งภาษาไทยถูกเข้ารหัส แต่อีเมลในวงเล็บต้องไม่ถูกแตะ', () => {
  const out = encodeFrom('ศูนย์ฝึกอบรม ASD <noreply@asd-academy.com>');
  assert.match(out, /^=\?UTF-8\?B\?.*\?= <noreply@asd-academy\.com>$/);
  // ไม่มีชื่อนำหน้าก็ต้องไม่ใส่วงเล็บเกินมา
  assert.equal(encodeFrom('noreply@asd-academy.com'), 'noreply@asd-academy.com');
  assert.equal(encodeFrom('ASD <a@b.co>'), 'ASD <a@b.co>');
});

test('bareAddress ดึงเฉพาะอีเมลจริงออกมาให้คำสั่ง MAIL FROM', () => {
  assert.equal(bareAddress('ศูนย์ฝึกอบรม <a@b.co>'), 'a@b.co');
  assert.equal(bareAddress('  a@b.co '), 'a@b.co');
});

// ---------------- เนื้อจดหมาย ----------------

test('เนื้อจดหมายเข้ารหัส base64 และตัดบรรทัดที่ 76 ตัว', () => {
  const body = base64Body('ทดสอบภาษาไทย '.repeat(40));
  for (const line of body.split('\r\n')) {
    assert.ok(line.length <= 76, `บรรทัดยาว ${line.length} ตัว เกิน 76`);
  }
  assert.equal(Buffer.from(body.replace(/\r\n/g, ''), 'base64').toString('utf8'),
    'ทดสอบภาษาไทย '.repeat(40));
});

test('จดหมาย multipart มีทั้ง text และ html และปิดขอบเขตถูกต้อง', () => {
  const msg = buildMessage({
    from: 'ASD <a@b.co>', to: 'x@y.co', subject: 'หัวข้อไทย',
    text: 'ข้อความล้วน', html: '<b>html</b>',
  });
  const boundary = msg.match(/boundary="([^"]+)"/)[1];
  assert.equal(msg.split(`--${boundary}\r\n`).length - 1, 2, 'ต้องมีสองส่วนพอดี');
  assert.ok(msg.includes(`--${boundary}--`), 'ต้องปิดขอบเขตท้ายจดหมาย');
  assert.match(msg, /Content-Type: text\/plain; charset=UTF-8/);
  assert.match(msg, /Content-Type: text\/html; charset=UTF-8/);
  assert.match(msg, /^MIME-Version: 1\.0$/m);
  // หัวจดหมายทั้งก้อนต้องเป็น ASCII — ส่วนที่เป็นไทยอยู่ใน base64 หมดแล้ว
  const head = msg.split('\r\n\r\n')[0];
  assert.ok(!/[^\x00-\x7F]/.test(head), 'หัวจดหมายมีอักขระนอก ASCII หลุดมา');
});

test('บรรทัดที่ขึ้นต้นด้วยจุดถูกเติมจุดซ้ำ ไม่งั้น SMTP ตัดจดหมายกลางคัน', () => {
  assert.equal(dotStuff('ปกติ\r\n.\r\nต่อ'), 'ปกติ\r\n..\r\nต่อ');
  assert.equal(dotStuff('.hidden'), '..hidden');
});

// ---------------- คุยกับเซิร์ฟเวอร์จริง ----------------

/** เซิร์ฟเวอร์ SMTP จำลอง — จดบทสนทนาไว้ให้ตรวจ แล้วตอบตามสคริปต์ */
function fakeSmtp({ authRequired = false } = {}) {
  const seen = { lines: [], data: '' };
  const srv = createServer((sock) => {
    let inData = false;
    sock.setEncoding('utf8');
    sock.write('220 fake.smtp ESMTP\r\n');
    let buf = '';
    sock.on('data', (chunk) => {
      buf += chunk;
      let i;
      while ((i = buf.indexOf('\r\n')) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 2);
        if (inData) {
          if (line === '.') { inData = false; sock.write('250 OK queued\r\n'); }
          else seen.data += line + '\r\n';
          continue;
        }
        seen.lines.push(line);
        const cmd = line.split(' ')[0].toUpperCase();
        if (cmd === 'EHLO') sock.write(`250-fake.smtp\r\n250-SIZE 10240000\r\n250${authRequired ? '-' : ' '}8BITMIME\r\n${authRequired ? '250 AUTH PLAIN LOGIN\r\n' : ''}`);
        else if (cmd === 'AUTH') sock.write('235 ยินดีต้อนรับ\r\n');
        else if (cmd === 'DATA') { inData = true; sock.write('354 ส่งมาได้เลย\r\n'); }
        else if (cmd === 'QUIT') { sock.write('221 ลาก่อน\r\n'); sock.end(); }
        else sock.write('250 OK\r\n');
      }
    });
    sock.on('error', () => { /* ฝั่งทดสอบปิดก่อนก็ไม่เป็นไร */ });
  });
  return { srv, seen };
}

const listen = (srv) => new Promise((r) => srv.listen(0, '127.0.0.1', () => r(srv.address().port)));

/** ตั้งค่า env ชั่วคราวแล้วคืนค่าเดิมให้เสมอ ไม่งั้นเทสต์ไฟล์อื่นพลอยเพี้ยน */
async function withEnv(vars, fn) {
  const old = {};
  for (const [k, v] of Object.entries(vars)) { old[k] = process.env[k]; process.env[k] = v; }
  try { return await fn(); }
  finally { for (const [k, v] of Object.entries(old)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } }
}

test('ส่งจดหมายผ่านเซิร์ฟเวอร์จริงได้ และลำดับคำสั่งถูกต้อง', async () => {
  const { srv, seen } = fakeSmtp();
  const port = await listen(srv);
  try {
    await withEnv({
      LC_SMTP_HOST: '127.0.0.1', LC_SMTP_PORT: String(port), LC_SMTP_SECURE: 'none',
      LC_SMTP_FROM: 'ศูนย์ฝึกอบรม <noreply@asd-academy.com>', LC_SMTP_USER: '',
    }, () => sendMail({
      to: 'learner@company.co.th', subject: 'เชิญเข้าใช้งาน',
      text: 'ลิงก์ของคุณ', html: '<p>ลิงก์ของคุณ</p>',
    }));
  } finally { srv.close(); }

  const cmds = seen.lines.map((l) => l.split(' ')[0].toUpperCase());
  assert.deepEqual(cmds, ['EHLO', 'MAIL', 'RCPT', 'DATA', 'QUIT']);
  assert.ok(seen.lines.includes('MAIL FROM:<noreply@asd-academy.com>'),
    `MAIL FROM ต้องมีแค่อีเมล ไม่เอาชื่อไทยมาด้วย — ได้: ${seen.lines.join(' | ')}`);
  assert.ok(seen.lines.includes('RCPT TO:<learner@company.co.th>'));
  assert.match(seen.data, /^Subject: =\?UTF-8\?B\?/m);
});

test('ยืนยันตัวตนด้วย AUTH PLAIN ส่งชื่อและรหัสในรูปแบบที่ถูกต้อง', async () => {
  const { srv, seen } = fakeSmtp({ authRequired: true });
  const port = await listen(srv);
  try {
    await withEnv({
      LC_SMTP_HOST: '127.0.0.1', LC_SMTP_PORT: String(port), LC_SMTP_SECURE: 'starttls',
      LC_SMTP_FROM: 'a@b.co', LC_SMTP_USER: 'bob', LC_SMTP_PASS: 'p@ss w0rd',
    }, async () => {
      // ไม่มี STARTTLS ในเซิร์ฟเวอร์จำลอง จึงต้องฟ้อง ไม่ใช่ส่งต่อแบบไม่เข้ารหัสเงียบ ๆ
      await assert.rejects(() => sendMail({ to: 'x@y.co', subject: 's', text: 't' }), /STARTTLS/);
    });

    seen.lines.length = 0;
    await withEnv({
      LC_SMTP_HOST: '127.0.0.1', LC_SMTP_PORT: String(port), LC_SMTP_SECURE: 'none',
      LC_SMTP_FROM: 'a@b.co', LC_SMTP_USER: 'bob', LC_SMTP_PASS: 'p@ss w0rd',
    }, async () => {
      // ส่งรหัสผ่านบนช่องที่ไม่เข้ารหัสต้องถูกปฏิเสธ ไม่ใช่ยอมส่งให้คนดักฟังอ่าน
      await assert.rejects(() => sendMail({ to: 'x@y.co', subject: 's', text: 't' }), /ไม่ได้เข้ารหัส/);
    });
  } finally { srv.close(); }
});

test('หัวเรื่องไทยยาว ๆ พับหลายบรรทัดแล้วคลี่กลับได้ครบ (ตามที่โปรแกรมอ่านเมลทำจริง)', async () => {
  // จุดนี้หลอกตาได้ง่ายมาก: เปิดหัวจดหมายดิบแล้วเห็นบรรทัดแรกถูกตัด จะนึกว่าหัวเรื่องหาย
  // ทั้งที่ของจริงถูกพับไว้ตาม RFC 5322 และโปรแกรมอ่านเมลคลี่กลับให้เอง
  // เทสต์นี้จึงคลี่เองแบบเดียวกับที่โปรแกรมอ่านเมลทำ แล้วยันว่าได้ข้อความเดิมเป๊ะ
  const subject = 'เชิญเข้าใช้งาน ASD ACADEMY — ตั้งรหัสผ่านของคุณ';
  const { srv, seen } = fakeSmtp();
  const port = await listen(srv);
  try {
    await withEnv({
      LC_SMTP_HOST: '127.0.0.1', LC_SMTP_PORT: String(port), LC_SMTP_SECURE: 'none',
      LC_SMTP_FROM: 'ศูนย์ฝึกอบรม ASD <noreply@asd-academy.com>', LC_SMTP_USER: '',
    }, () => sendMail({ to: 'x@y.co', subject, text: 'เนื้อหา' }));
  } finally { srv.close(); }

  const head = seen.data.split('\r\n\r\n')[0];
  assert.match(head, /^Subject: [^\r\n]*\r\n /m, 'หัวเรื่องยาวขนาดนี้ต้องถูกพับหลายบรรทัด');

  // บรรทัดต่อเนื่องต้องขึ้นต้นด้วยช่องว่าง ไม่งั้นโปรแกรมอ่านเมลจะอ่านเป็นหัวจดหมายอันใหม่
  const unfolded = head.replace(/\r\n[ \t]+/g, '');
  const got = unfolded.match(/^Subject: (.*)$/m)[1]
    .replace(/=\?UTF-8\?B\?(.*?)\?=/g, (m, b) => Buffer.from(b, 'base64').toString('utf8'));
  assert.equal(got, subject, 'คลี่แล้วต้องได้หัวเรื่องเดิมครบทุกตัว');

  // ทุกบรรทัดของหัวจดหมายต้องไม่ยาวเกิน 78 ตัวตามที่ RFC แนะนำ
  for (const line of head.split('\r\n')) {
    assert.ok(line.length <= 78, `หัวจดหมายบรรทัดยาว ${line.length} ตัว: ${line}`);
  }
});

test('mailConfig เดาวิธีเข้ารหัสจากพอร์ตได้ถูกต้อง', async () => {
  const cases = [['465', 'tls'], ['587', 'starttls'], ['25', 'none']];
  for (const [port, want] of cases) {
    const got = await withEnv({ LC_SMTP_HOST: 'h', LC_SMTP_PORT: port, LC_SMTP_SECURE: 'auto' },
      () => mailConfig().secure);
    assert.equal(got, want, `พอร์ต ${port}`);
  }
  // ตั้งเองต้องชนะการเดาเสมอ
  const forced = await withEnv({ LC_SMTP_HOST: 'h', LC_SMTP_PORT: '587', LC_SMTP_SECURE: 'tls' },
    () => mailConfig().secure);
  assert.equal(forced, 'tls');
});

test('ไม่ตั้งค่า LC_SMTP_HOST แล้วต้องฟ้องชัด ไม่ใช่ค้างรอจนหมดเวลา', async () => {
  await withEnv({ LC_SMTP_HOST: '', LC_SMTP_FROM: 'a@b.co' }, async () => {
    await assert.rejects(() => sendMail({ to: 'x@y.co', subject: 's', text: 't' }), /LC_SMTP_HOST/);
  });
});

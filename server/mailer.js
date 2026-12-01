// ============================================================
//  ส่งอีเมลผ่าน SMTP — เขียนเองด้วย node:net + node:tls
//
//  ทำไมไม่ใช้ nodemailer: ทั้งโปรเจกต์ไม่มี dependency สักตัว เพราะต้องลงได้
//  ในเครือข่ายปิดที่ไม่มี npm registry ให้ดึง การเพิ่มไลบรารีเพื่อส่งอีเมลอย่างเดียว
//  จะทำลายข้อนี้ทิ้ง — SMTP ที่เราต้องใช้จริงมีแค่ EHLO/STARTTLS/AUTH/MAIL/RCPT/DATA
//
//  รองรับสามแบบที่เจอจริง
//    465  implicit TLS   — เข้ารหัสตั้งแต่วินาทีแรก (Gmail, SES, ส่วนใหญ่ของ SaaS)
//    587  STARTTLS       — ต่อแบบ plain ก่อนแล้วยกระดับเป็น TLS (มาตรฐาน submission)
//    25   plain          — relay ภายในองค์กรที่ไม่ได้เปิด TLS (AWS บล็อกขาออกพอร์ตนี้)
// ============================================================
import { createConnection } from 'node:net';
import { connect as tlsConnect } from 'node:tls';
import { randomUUID } from 'node:crypto';

const env = (k, d = '') => (process.env[k] ?? d).trim();

/** อ่านค่าตั้งใหม่ทุกครั้ง เพื่อให้เทสต์สลับค่าได้โดยไม่ต้องรีสตาร์ทโมดูล */
export function mailConfig() {
  const host = env('LC_SMTP_HOST');
  const port = parseInt(env('LC_SMTP_PORT', '0'), 10) || (env('LC_SMTP_SECURE') === 'tls' ? 465 : 587);
  // auto = เดาจากพอร์ต ซึ่งถูกเกือบทุกครั้ง · ตั้งเองได้ด้วย tls | starttls | none
  const mode = env('LC_SMTP_SECURE', 'auto').toLowerCase();
  const secure = mode === 'auto' ? (port === 465 ? 'tls' : port === 25 ? 'none' : 'starttls') : mode;
  return {
    host,
    port,
    secure,                                   // 'tls' | 'starttls' | 'none'
    user: env('LC_SMTP_USER'),
    pass: process.env.LC_SMTP_PASS || '',     // รหัสผ่านห้าม trim ช่องว่างอาจเป็นส่วนหนึ่งของรหัส
    from: env('LC_SMTP_FROM') || env('LC_SMTP_USER'),
    ehlo: env('LC_SMTP_EHLO', 'localhost'),
    timeout: parseInt(env('LC_SMTP_TIMEOUT', '20000'), 10) || 20000,
    // ยอมรับใบรับรองที่ตรวจไม่ผ่านไหม — relay ภายในมักใช้ใบ self-signed
    insecureTls: env('LC_SMTP_INSECURE_TLS') === '1',
  };
}

export const mailerReady = () => {
  const c = mailConfig();
  return !!(c.host && c.from);
};

// ---------------------------------------------------------------
//  การเข้ารหัสหัวจดหมายและเนื้อหา
// ---------------------------------------------------------------

/**
 * หัวจดหมายต้องเป็น ASCII ล้วน ภาษาไทยจึงต้องห่อเป็น encoded-word ตาม RFC 2047
 * และแต่ละก้อนยาวได้ไม่เกิน 75 ตัว — ต้องตัดตามขอบตัวอักษร ไม่ใช่ขอบไบต์
 * ตัดกลางตัวอักษรไทยแล้วจะกลายเป็นตัวประหลาดในหัวเรื่องของผู้รับ
 */
export function encodeHeader(text) {
  const s = String(text);
  if (/^[\x20-\x7E]*$/.test(s)) return s;          // ASCII ล้วน ส่งดิบได้เลย
  const words = [];
  let buf = '';
  // RFC 2047 ให้ encoded-word ยาวได้ 75 ตัว แต่บรรทัดแรกยังต้องมีชื่อหัวนำหน้าด้วย
  // `Subject: ` กินไป 9 ตัว ถ้าอัดก้อนเต็ม 75 บรรทัดจะยาว 84 ทะลุเพดาน 78 ของ RFC 5322
  // ย้อนคิดกลับ: 78 − 9 = 69 → หัก '=?UTF-8?B?' กับ '?=' อีก 12 → base64 เหลือ 57 ตัว
  // → ข้อมูลดิบ 42 ไบต์ (ตัวไทย 14 ตัว) ซึ่งพอดีทั้งบรรทัดแรกและบรรทัดต่อเนื่อง
  const MAX_BYTES = 42;
  for (const ch of s) {                             // for..of เดินทีละตัวอักษร ไม่ใช่ทีละ code unit
    if (Buffer.byteLength(buf + ch) > MAX_BYTES) { words.push(buf); buf = ''; }
    buf += ch;
  }
  if (buf) words.push(buf);
  return words.map((w) => `=?UTF-8?B?${Buffer.from(w, 'utf8').toString('base64')}?=`).join('\r\n ');
}

/**
 * พับหัวจดหมายให้ทุกบรรทัดไม่เกิน 78 ตัวตามที่ RFC 5322 แนะนำ
 *
 * encodeHeader พับเฉพาะ encoded-word ของตัวเอง แต่หัวอย่าง From ยังมีส่วนอื่นต่อท้าย
 * เช่น `From: =?UTF-8?B?...?= <noreply@asd-academy.com>` ซึ่งรวมแล้วทะลุ 78 ได้สบาย
 * MTA ที่เข้มงวดบางตัวตัดบรรทัดยาวให้เองตรงกลาง base64 แล้วหัวเรื่องจะเพี้ยนทั้งอัน
 * บรรทัดต่อเนื่องต้องขึ้นต้นด้วยช่องว่าง ไม่งั้นผู้รับอ่านเป็นหัวจดหมายอันใหม่
 */
export function foldHeader(name, value) {
  const LIMIT = 78;
  const words = String(value).split(/\r\n | /).filter((w) => w !== '');
  let out = `${name}:`;
  let len = out.length;
  for (const w of words) {
    if (len + 1 + w.length > LIMIT && len > name.length + 1) {
      out += `\r\n ${w}`;
      len = 1 + w.length;
    } else {
      out += ` ${w}`;
      len += 1 + w.length;
    }
  }
  return out;
}

/** base64 ของเนื้อจดหมาย ต้องตัดบรรทัดที่ 76 ตัว ไม่งั้น MTA บางตัวตัดให้เองจนพัง */
export const base64Body = (text) =>
  Buffer.from(String(text), 'utf8').toString('base64').replace(/(.{76})/g, '$1\r\n');

/** แยกอีเมลจริงออกจากรูปแบบ `ชื่อ <a@b.c>` — MAIL FROM/RCPT TO รับได้แค่ตัวในวงเล็บ */
export const bareAddress = (addr) => {
  const m = String(addr).match(/<([^>]+)>/);
  return (m ? m[1] : String(addr)).trim();
};

/** ชื่อผู้ส่งที่เป็นภาษาไทยต้องเข้ารหัส ส่วนอีเมลในวงเล็บห้ามแตะ */
export function encodeFrom(from) {
  const m = String(from).match(/^(.*?)\s*<([^>]+)>\s*$/);
  if (!m) return String(from).trim();
  const name = m[1].replace(/^"|"$/g, '').trim();
  return name ? `${encodeHeader(name)} <${m[2].trim()}>` : m[2].trim();
}

/**
 * ประกอบจดหมายแบบ multipart/alternative — ใส่ทั้ง text และ html
 * ผู้รับที่ปิดรูปภาพหรืออ่านในเทอร์มินัลจะได้ข้อความล้วน ที่เหลือได้แบบจัดหน้า
 */
export function buildMessage({ from, to, subject, text, html, date = new Date() }) {
  const boundary = `=_lc_${randomUUID().replace(/-/g, '')}`;
  const head = [
    foldHeader('From', encodeFrom(from)),
    foldHeader('To', encodeFrom(to)),
    foldHeader('Subject', encodeHeader(subject)),
    `Date: ${date.toUTCString().replace('GMT', '+0000')}`,
    `Message-ID: <${randomUUID()}@${bareAddress(from).split('@')[1] || 'localhost'}>`,
    'MIME-Version: 1.0',
  ];
  if (!html) {
    return [...head, 'Content-Type: text/plain; charset=UTF-8',
      'Content-Transfer-Encoding: base64', '', base64Body(text)].join('\r\n');
  }
  return [
    ...head,
    foldHeader('Content-Type', `multipart/alternative; boundary="${boundary}"`),
    '',
    `--${boundary}`,
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    base64Body(text),
    `--${boundary}`,
    'Content-Type: text/html; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    base64Body(html),
    `--${boundary}--`,
    '',
  ].join('\r\n');
}

/**
 * บรรทัดที่ขึ้นต้นด้วยจุดต้องเติมจุดอีกตัว ไม่งั้น SMTP จะนึกว่าเป็นจุดจบจดหมาย
 * base64 ไม่มีทางสร้างบรรทัดแบบนั้น แต่ใส่ไว้เพราะวันหนึ่งอาจเปลี่ยนไปส่งข้อความดิบ
 */
export const dotStuff = (msg) => msg.replace(/^\./gm, '..');

// ---------------------------------------------------------------
//  ตัวคุยกับเซิร์ฟเวอร์ SMTP
// ---------------------------------------------------------------

/** อ่านคำตอบทีละชุด — ตอบหลายบรรทัดได้ ชุดจบเมื่อเจอบรรทัด "250 " (เว้นวรรค ไม่ใช่ขีด) */
function makeReader(sock, timeout) {
  let buf = '';
  const waiting = [];
  let failed = null;

  const flush = () => {
    while (waiting.length) {
      const m = buf.match(/^(?:\d{3}-[^\n]*\n)*(\d{3}) [^\n]*\n/);
      if (!m) return;
      const reply = { code: parseInt(m[1], 10), text: buf.slice(0, m[0].length).trim() };
      buf = buf.slice(m[0].length);
      waiting.shift().resolve(reply);
    }
  };
  const blowUp = (err) => {
    failed = err;
    while (waiting.length) waiting.shift().reject(err);
  };

  sock.setEncoding('utf8');
  sock.on('data', (d) => { buf += d; flush(); });
  sock.on('error', blowUp);
  sock.on('close', () => blowUp(new Error('เซิร์ฟเวอร์ SMTP ปิดการเชื่อมต่อกลางคัน')));

  return {
    read() {
      if (failed) return Promise.reject(failed);
      return new Promise((resolve, reject) => {
        const t = setTimeout(() => reject(new Error('เซิร์ฟเวอร์ SMTP ไม่ตอบภายในเวลาที่กำหนด')), timeout);
        waiting.push({
          resolve: (v) => { clearTimeout(t); resolve(v); },
          reject: (e) => { clearTimeout(t); reject(e); },
        });
        flush();
      });
    },
    // ใช้ตอนยกระดับเป็น TLS — ต้องถอดตัวอ่านเก่าออกจาก socket เดิม
    detach() { sock.removeAllListeners('data'); sock.removeAllListeners('error'); sock.removeAllListeners('close'); },
  };
}

const connectPlain = (host, port, timeout) => new Promise((resolve, reject) => {
  const sock = createConnection({ host, port });
  sock.setTimeout(timeout);
  sock.once('connect', () => { sock.setTimeout(0); resolve(sock); });
  sock.once('timeout', () => { sock.destroy(); reject(new Error(`ต่อ ${host}:${port} ไม่ได้ภายในเวลาที่กำหนด`)); });
  sock.once('error', reject);
});

const upgradeTls = (socket, host, insecure) => new Promise((resolve, reject) => {
  const t = tlsConnect({ socket, servername: host, rejectUnauthorized: !insecure });
  t.once('secureConnect', () => resolve(t));
  t.once('error', reject);
});

/**
 * ส่งจดหมายหนึ่งฉบับ — เปิดการเชื่อมต่อใหม่ทุกครั้ง
 * จำนวนอีเมลของระบบนี้คือ "ตอนเพิ่มผู้ใช้" ซึ่งนับครั้งได้ การคงการเชื่อมต่อไว้ไม่คุ้มความซับซ้อน
 * @returns {Promise<{ok:true, messageId:string}>} โยน Error ถ้าส่งไม่สำเร็จ
 */
export async function sendMail({ to, subject, text, html }) {
  const c = mailConfig();
  if (!c.host) throw new Error('ยังไม่ได้ตั้งค่าเซิร์ฟเวอร์อีเมล (LC_SMTP_HOST)');
  if (!c.from) throw new Error('ยังไม่ได้ตั้งค่าผู้ส่ง (LC_SMTP_FROM)');

  let sock = await connectPlain(c.host, c.port, c.timeout);
  if (c.secure === 'tls') sock = await upgradeTls(sock, c.host, c.insecureTls);

  let r = makeReader(sock, c.timeout);
  const say = async (line, ok = [250]) => {
    sock.write(line + '\r\n');
    const rep = await r.read();
    if (!ok.includes(rep.code)) throw new Error(`SMTP ปฏิเสธคำสั่ง ${line.split(' ')[0]} — ${rep.text}`);
    return rep;
  };

  try {
    const hello = await r.read();
    if (hello.code !== 220) throw new Error(`เซิร์ฟเวอร์ SMTP ทักทายผิดปกติ — ${hello.text}`);

    let caps = (await say(`EHLO ${c.ehlo}`)).text;

    if (c.secure === 'starttls') {
      if (!/STARTTLS/i.test(caps)) throw new Error('เซิร์ฟเวอร์ไม่รองรับ STARTTLS — ตั้ง LC_SMTP_SECURE=none ถ้าตั้งใจส่งแบบไม่เข้ารหัส');
      await say('STARTTLS', [220]);
      r.detach();
      sock = await upgradeTls(sock, c.host, c.insecureTls);
      r = makeReader(sock, c.timeout);
      caps = (await say(`EHLO ${c.ehlo}`)).text;   // ต้องทัก EHLO ใหม่หลังยกระดับ ค่าเก่าใช้ไม่ได้แล้ว
    }

    if (c.user) {
      // ส่งรหัสผ่านแบบ plain บนช่องที่ไม่ได้เข้ารหัส = ยกรหัสให้คนที่ดักฟังอยู่กลางทาง
      if (c.secure === 'none') throw new Error('ปฏิเสธการส่งรหัสผ่าน SMTP บนช่องที่ไม่ได้เข้ารหัส — ใช้พอร์ต 587 หรือ 465');
      if (/AUTH[ =-][^\n]*PLAIN/i.test(caps)) {
        const token = Buffer.from(`\0${c.user}\0${c.pass}`, 'utf8').toString('base64');
        await say(`AUTH PLAIN ${token}`, [235]);
      } else if (/AUTH[ =-][^\n]*LOGIN/i.test(caps)) {
        await say('AUTH LOGIN', [334]);
        await say(Buffer.from(c.user, 'utf8').toString('base64'), [334]);
        await say(Buffer.from(c.pass, 'utf8').toString('base64'), [235]);
      } else {
        throw new Error('เซิร์ฟเวอร์ไม่รองรับการยืนยันตัวตนแบบ PLAIN หรือ LOGIN');
      }
    }

    await say(`MAIL FROM:<${bareAddress(c.from)}>`);
    await say(`RCPT TO:<${bareAddress(to)}>`, [250, 251]);
    await say('DATA', [354]);

    const msg = buildMessage({ from: c.from, to, subject, text, html });
    sock.write(dotStuff(msg) + '\r\n.\r\n');
    const done = await r.read();
    if (done.code !== 250) throw new Error(`เซิร์ฟเวอร์ไม่รับจดหมาย — ${done.text}`);

    try { await say('QUIT', [221]); } catch { /* ปิดท้ายไม่สำเร็จก็ไม่เป็นไร จดหมายส่งไปแล้ว */ }
    return { ok: true, messageId: msg.match(/^Message-ID: <([^>]+)>/m)?.[1] || '' };
  } finally {
    sock.destroy();
  }
}

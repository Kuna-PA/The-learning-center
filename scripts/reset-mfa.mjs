// ============================================================
//  รีเซ็ตการยืนยันสองขั้นตอน (MFA) ให้ผู้ใช้ — ทางออกสุดท้ายเมื่อเข้าหน้าเว็บไม่ได้
//  ต้องมีสิทธิ์เข้าถึงไฟล์ฐานข้อมูลบนเครื่องเซิร์ฟเวอร์ (คือเป็นผู้ดูแลเครื่องอยู่แล้ว)
//
//  มีไว้ทำไมในเมื่อหน้าผู้ดูแลก็กดรีเซ็ตได้:
//  ปกติให้ผู้ดูแลกดจากหน้าเว็บ แต่ถ้า "ผู้ดูแลเอง" ทำมือถือหายและไม่มี admin คนอื่น
//  จะไม่มีใครเข้าไปกดได้เลย — สคริปต์นี้คือทางออกของกรณีนั้น
//
//  รันด้วย:  npm run reset-mfa -- admin
//            npm run reset-mfa -- --list     (ดูว่าใครเปิด MFA อยู่)
//
//  ผลที่ได้: กุญแจเดิมในแอป authenticator ใช้ไม่ได้อีก และผู้ใช้ถูกเตะออกจากระบบทุกที่
//  ถ้าเซิร์ฟเวอร์ตั้ง LC_REQUIRE_MFA ไว้ (ค่าเริ่มต้น) ผู้ใช้จะต้องลงทะเบียนใหม่ทันทีที่ล็อกอิน
// ============================================================
const [username] = process.argv.slice(2);

if (!username) {
  console.error('ใช้: npm run reset-mfa -- <ชื่อผู้ใช้>');
  console.error('     npm run reset-mfa -- --list');
  process.exit(1);
}

// import หลังตรวจ argument เพราะการ import จะเปิด/สร้างไฟล์ฐานข้อมูลทันที
const { users } = await import('../server/db.js');
const { disableMfa } = await import('../server/auth.js');

if (username === '--list' || username === '-l') {
  const on = users.all().filter((u) => u.mfa_enabled);
  console.log('');
  console.log(on.length ? '  บัญชีที่เปิดการยืนยันสองขั้นตอนอยู่:' : '  ยังไม่มีบัญชีไหนเปิดการยืนยันสองขั้นตอน');
  for (const u of on) console.log(`    - ${u.username}${u.role === 'admin' ? '  (ผู้ดูแลระบบ)' : ''}`);
  console.log('');
  process.exit(0);
}

const row = users.get(username);
if (!row) {
  console.error(`ไม่พบผู้ใช้ "${username}"`);
  console.error('ผู้ใช้ที่มีอยู่: ' + (users.all().map((u) => u.username).join(', ') || '(ยังไม่มีใครเลย)'));
  process.exit(1);
}

if (!row.mfa_enabled && !row.mfa_secret) {
  console.log(`  "${username}" ยังไม่ได้ตั้งการยืนยันสองขั้นตอนไว้ — ไม่มีอะไรต้องรีเซ็ต`);
  process.exit(0);
}

const r = disableMfa(username, { byAdmin: true });
if (!r.ok) {
  console.error('รีเซ็ตไม่สำเร็จ: ' + r.msg);
  process.exit(1);
}

console.log('');
console.log(`  รีเซ็ต MFA ของ "${username}" เรียบร้อย`);
console.log('    - กุญแจเดิมในแอป authenticator ใช้ไม่ได้อีกแล้ว (ลบบัญชีนั้นในแอปทิ้งได้)');
console.log('    - ที่ค้างล็อกอินอยู่ทุกเครื่องถูกเตะออกจากระบบแล้ว');
console.log('    - ล็อกอินครั้งถัดไปจะให้ลงทะเบียนใหม่ (ถ้าเซิร์ฟเวอร์บังคับ MFA อยู่)');
console.log('');

// ============================================================
//  "พิมพ์ flag ที่ไม่มีอยู่จริง ต้องถูกปฏิเสธ"
//
//  ที่มา: ผู้เรียนพิมพ์ `arp -a\ll` ใน Lab 1X แล้วได้ตาราง ARP ที่ถูกต้องออกมา
//  ทั้งที่บนเครื่องจริง bash จะกิน backslash ทิ้งก่อนกลายเป็น `arp -all`
//  แล้ว arp จะฟ้อง invalid option -- 'l' — ผู้เรียนจึงเชื่อว่าคำสั่งนี้ใช้ได้
//
//  มีสองชั้นที่พังพร้อมกัน
//    1. ตัวตัด token ไม่รู้จัก backslash เลย ส่ง `-a\ll` ต่อไปดิบ ๆ
//    2. ไม่มีคำสั่งไหนตรวจ flag ของตัวเอง — ทั้ง 38 คำสั่งรับอะไรก็ได้
//
//  ไฟล์นี้กันทั้งสองชั้น บวกกับกันพลาดอีกด้านหนึ่งคือ "ห้ามปฏิเสธของที่พิมพ์ถูก"
//  ซึ่งอันตรายกว่า เพราะผู้เรียนที่ทำถูกจะติดอยู่ตรงนั้นโดยไม่รู้ว่าผิดตรงไหน
// ============================================================
import test from 'node:test';
import assert from 'node:assert/strict';
import { createDevice } from '../js/devices/index.js';
import { commandFailed } from '../js/devices/util.js';

const linux = () => createDevice('linux');
const run = (dev, cmd) => dev.exec(cmd).map(l => (typeof l === 'string' ? l : l.s)).join('\n');
const errored = (dev, cmd) => dev.exec(cmd).some(l => l && typeof l === 'object' && l.c === 'err');

// ---------------- ตัวตัด token รู้จัก backslash ----------------

test('backslash นอกเครื่องหมายคำพูดถูกกินทิ้งเหมือน bash', () => {
  const dev = linux();
  // `echo a\bc` บน bash ได้ abc — backslash หายไป ไม่ใช่ตัวอักษรหนึ่งตัว
  assert.equal(run(dev, 'echo a\\bc'), 'abc');
  assert.equal(run(dev, 'echo \\-n'), '-n', 'escape แล้วต้องไม่ถูกอ่านเป็น flag');
});

test("backslash ใน '...' เก็บไว้ทั้งตัว ส่วนใน \"...\" มีผลเฉพาะอักขระพิเศษ", () => {
  const dev = linux();
  assert.equal(run(dev, "echo 'a\\nb'"), 'a\\nb', "single quote ไม่มี escape อะไรเลย");
  // ต้องเหลือ \n ไว้ให้ echo -e เอาไปตีความเอง ไม่ใช่ถูกกินตั้งแต่ตอนตัด token
  assert.equal(run(dev, 'echo "a\\nb"'), 'a\\nb');
  assert.equal(run(dev, 'echo "a\\"b"'), 'a"b', 'backslash หน้า " ต้องมีผล');
});

test('backslash ตัวท้ายบรรทัดไม่ทำให้คำสั่งเพี้ยน', () => {
  const dev = linux();
  // bash จะขึ้น prompt ต่อบรรทัด ที่นี่ไม่มีบรรทัดถัดไปจึงตัดทิ้งแล้วรันคำสั่งเดิม
  assert.equal(run(dev, 'arp -a\\'), run(linux(), 'arp -a'));
});

// ---------------- เคสที่ผู้เรียนรายงานเข้ามา ----------------

test('arp -a\\ll ต้องถูกปฏิเสธ ไม่ใช่ได้ตาราง ARP ที่ถูกต้อง', () => {
  const dev = linux();
  const out = run(dev, 'arp -a\\ll');
  assert.ok(errored(dev, 'arp -a\\ll'), 'ต้องเป็นบรรทัด error ไม่งั้น task จะติ๊กผ่านให้');
  assert.match(out, /invalid option -- 'l'/, `ได้: ${out}`);
  assert.doesNotMatch(out, /00:0c:29/, 'ห้ามมี MAC หลุดออกมาเลยแม้แต่บรรทัดเดียว');
});

test('คำสั่งที่ error ต้องไม่ถูกนับว่าทำแล้ว — ไม่งั้น task ติ๊กผ่านทั้งที่พิมพ์ผิด', () => {
  // ยันกฎตัวจริงที่ js/terminal.js ใช้ ไม่ใช่คัดลอกเงื่อนไขมาเขียนใหม่ในเทสต์
  // (รอบแรกคัดลอกมาแล้วเขียนพลาด เทสต์เลยเขียวทั้งที่ของจริงยังติ๊ก task ให้อยู่)
  assert.equal(commandFailed(linux().exec('arp -a\ll')), true,
    'คำสั่งที่พิมพ์ flag ผิดต้องถือว่าล้มเหลวทั้งหมด');
  assert.equal(commandFailed(linux().exec('free -Y')), true);

  // ของที่ต้องไม่ถูกตีว่าล้มเหลว
  assert.equal(commandFailed(linux().exec('arp -a')), false);
  assert.equal(commandFailed(linux().exec('ls /etc')), false);
});

test('บล็อก usage ที่ตามหลัง error ต้องไม่ถูกนับเป็นผลลัพธ์', () => {
  // ต้นเหตุจริงของรอบแรก: usage เป็นบรรทัดสีจาง ซึ่งกฎเดิมนับว่าเป็น "ผลลัพธ์ปกติ"
  // คำสั่งที่ flag ผิดจึงดูเหมือนสำเร็จ แล้ว task ก็ติ๊กให้ — เห็นชัดตอนลองบนหน้าเว็บจริง
  const out = linux().exec('arp -a\ll');
  assert.ok(out.length > 1, 'ต้องมีทั้งบรรทัด error และ usage');
  assert.ok(out.some(o => o.c === 'err'), 'ต้องมีบรรทัด error');
  assert.ok(out.some(o => o.c === 'dimc'), 'usage ต้องเป็นบรรทัดสีจาง');
  assert.equal(commandFailed(out), true, 'มี usage สีจางตามมาก็ยังต้องนับว่าล้มเหลว');
});

// ---------------- arp ต้องเป็น arp ไม่ใช่ ip neigh ----------------

test('arp -a ใช้รูปแบบ BSD ของ arp จริง ไม่ใช่รูปแบบของ ip neigh', () => {
  const out = run(linux(), 'arp -a');
  // ของจริง: _gateway (192.168.10.1) at 00:0c:29:11:00:01 [ether] on ens33
  assert.match(out, /\(\d+\.\d+\.\d+\.\d+\) at ([0-9a-f]{2}:){5}[0-9a-f]{2} \[ether\] on \w+/);
  assert.doesNotMatch(out, /lladdr|REACHABLE|STALE/, 'คำพวกนี้เป็นของ ip neigh ไม่ใช่ arp');
});

test('arp เปล่า ๆ ให้ตารางแบบ Linux ที่มีหัวคอลัมน์', () => {
  const out = run(linux(), 'arp');
  assert.match(out, /Address\s+HWtype\s+HWaddress\s+Flags Mask\s+Iface/);
  assert.match(out, /ether/);
});

test('arp -n ต่างจาก arp เปล่า จริง ๆ ไม่ใช่ flag ที่ไม่มีผล', () => {
  const plain = run(linux(), 'arp');
  const numeric = run(linux(), 'arp -n');
  assert.notEqual(plain, numeric, '-n ที่ไม่ทำอะไรเลย = ผู้เรียนไม่มีทางรู้ว่ามันมีไว้ทำไม');
  assert.match(plain, /_gateway/, 'ไม่ใส่ -n ต้องแปลงชื่อให้');
  assert.doesNotMatch(numeric, /_gateway/, 'ใส่ -n แล้วต้องเป็นตัวเลขล้วน');
});

test('ip neigh ยังทำงานเหมือนเดิมหลังแยกแหล่งข้อมูลร่วมกับ arp', () => {
  const out = run(linux(), 'ip neigh');
  assert.match(out, /dev \w+ lladdr ([0-9a-f]{2}:){5}[0-9a-f]{2} (REACHABLE|STALE)/);
});

test('arp -d ต้องเป็น root และลบรายการออกจากตารางจริง', () => {
  const dev = linux();
  assert.match(run(dev, 'arp -d 192.168.10.1'), /SIOCDARP: Operation not permitted/);
  assert.match(run(dev, 'arp -a'), /192\.168\.10\.1/, 'ลบไม่สำเร็จ รายการต้องยังอยู่');

  assert.equal(run(dev, 'sudo arp -d 192.168.10.1'), '', 'สำเร็จแล้วเงียบ เหมือนของจริง');
  assert.doesNotMatch(run(dev, 'arp -a'), /192\.168\.10\.1 \)|\(192\.168\.10\.1\)/,
    'ลบแล้วต้องหายจากตารางจริง ไม่ใช่แค่ไม่ฟ้อง');
});

test('arp -i กับ interface ที่ไม่มีอยู่ ต้องฟ้อง ไม่ใช่เทตารางทั้งหมดออกมา', () => {
  const dev = linux();
  assert.match(run(dev, 'arp -i eth9 -a'), /unknown interface/);
  assert.match(run(linux(), 'arp -i ens33 -a'), /ens33/);
});

// ---------------- ชั้นระบบ ----------------

test('คำสั่งกลุ่มดูสถานะ ปฏิเสธ flag ที่ไม่มีอยู่จริง', () => {
  // เลือกตัวที่ชุด option นิ่งและยืนยันได้ — ไม่รวม ls/grep ที่มี option เป็นร้อยตัว
  const CMDS = ['free', 'df', 'du', 'uptime', 'who', 'w', 'last', 'lsblk', 'lscpu',
    'lsmod', 'id', 'dmesg', 'ifconfig', 'netstat', 'ss', 'vgs', 'lvs', 'pvs',
    'date', 'top', 'journalctl', 'systemctl', 'vmstat', 'iostat'];
  // ใช้ -Y เพราะไม่มีคำสั่งไหนในรายการนี้ใช้จริง
  // (เคยใช้ -Z แล้วเทสต์ฟ้องผิด เพราะ id/netstat/ss มี -Z จริงสำหรับ SELinux context)
  const missed = [];
  for (const c of CMDS) {
    const dev = linux();
    const out = run(dev, `${c} -Y`);
    if (!/invalid option -- 'Y'/.test(out)) missed.push(`${c} → ${out.split('\n')[0]}`);
  }
  assert.deepEqual(missed, [], 'คำสั่งพวกนี้ยังรับ flag มั่ว ๆ ได้');
});

test('ห้ามปฏิเสธ flag ที่กินค่าต่อท้าย — อันตรายกว่าปล่อยผ่าน', () => {
  // ตอนเขียนตัวตรวจรอบแรกลืมข้อนี้ `ping -c1 192.168.10.1` เลยถูกปฏิเสธทันที
  // ทั้งที่เป็นรูปแบบที่คนพิมพ์กันจริงและถูกต้องสมบูรณ์
  const OK = ['ping -c1 192.168.10.1', 'ping -c 1 192.168.10.1', 'last -n5', 'du -d1 /var',
    'free -s2', 'df -BM', 'dmesg -n5', 'journalctl -n20', 'top -n1', 'lsblk -o NAME,SIZE'];
  const wrong = [];
  for (const c of OK) {
    const dev = linux();
    if (/invalid option/.test(run(dev, c))) wrong.push(c);
  }
  assert.deepEqual(wrong, [], 'คำสั่งที่พิมพ์ถูกกลับถูกปฏิเสธ');
});

test('flag ที่ Lab สอนให้พิมพ์ ต้องไม่โดนตัวตรวจปฏิเสธสักอัน', () => {
  // กันการเพิ่มคำสั่งเข้าตารางแล้วลืมใส่ option ที่บทเรียนใช้อยู่
  // ถ้าพลาด ผู้เรียนที่ทำตาม hint เป๊ะ ๆ จะทำ Lab ไม่ผ่าน
  const LESSON = [
    'ss -tuln', 'ss -tan', 'ss -tulpn', 'ss -tunp', 'netstat -ano', 'df -h', 'df -i',
    'du -sh /var', 'free -h', 'last -n 5', 'dmesg -T', 'journalctl -u sshd', 'journalctl -p err',
    'id student', 'date -u', 'lsblk -f', 'vgs -o vg_name', 'ping -c 1 192.168.10.1',
    'systemctl -l', 'iptables -L', 'iptables -Z', 'arp -a', 'arp -n', 'dig example.com',
  ];
  const broken = [];
  for (const c of LESSON) {
    const dev = linux();
    if (/invalid option|unrecognized option/.test(run(dev, c))) broken.push(c);
  }
  assert.deepEqual(broken, [], 'คำสั่งที่บทเรียนสอนกลับถูกปฏิเสธ');
});

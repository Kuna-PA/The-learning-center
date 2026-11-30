// ============================================================
//  "พิมพ์คนละคำสั่ง ต้องได้คนละผล"
//
//  ที่มา: ผู้เรียนพิมพ์ ss -tuln / ss -tan / ss -tulpn ใน Lab เดียวกัน
//  แล้วได้ตารางเดิมเป๊ะทั้งสามครั้ง เพราะ emulator พ่นข้อความตายตัวไว้ชุดเดียว
//  ผลคือ Lab สอนผิด — ผู้เรียนจะเชื่อว่า -l กับ -a หรือ -p กับไม่ใส่ ไม่ต่างกัน
//
//  ไฟล์นี้กันสองชั้น
//    1. ชั้นหยาบ — คำสั่งในกลุ่มเดียวกันห้ามให้ผลซ้ำกันเป๊ะ (จับของใหม่ที่ลืมแยก)
//    2. ชั้นละเอียด — ผลต้องมีสิ่งที่ flag นั้นสัญญาไว้จริง ๆ (จับของที่ต่างแต่ต่างผิด)
// ============================================================
import test from 'node:test';
import assert from 'node:assert/strict';
import { createDevice } from '../js/devices/index.js';

const linux = () => createDevice('linux');
const windows = () => createDevice('windows');
/** รันคำสั่งแล้วคืนข้อความล้วน — โครงบรรทัดเป็น string บ้าง object บ้าง */
const run = (dev, cmd) => dev.exec(cmd).map(l => (typeof l === 'string' ? l : l.s)).join('\n');

// ---------------- ชั้นหยาบ ----------------
test('คำสั่งที่ flag ต่างกัน ต้องไม่ได้ผลลัพธ์เหมือนกันเป๊ะ', () => {
  const dev = linux();
  // ให้มีของให้ดูก่อน ไม่งั้นบางคำสั่งว่างเปล่าเหมือนกันโดยชอบธรรม
  dev.exec('sudo systemctl start nginx');
  dev.exec('sudo ufw enable');
  dev.exec('sudo ufw allow 22');

  const groups = [
    ['ss -tuln', 'ss -tan', 'ss -tulpn', 'ss -tul', 'ss -t', 'ss -ua'],
    ['netstat -tulpn', 'netstat -tan', 'netstat -tuln'],
    ['ss -tuln', 'netstat -tuln'],
    ['dig example.com', 'dig example.com MX', 'dig example.com AAAA', 'dig +short example.com'],
    ['nmap -sn 192.168.10.0/24', 'nmap -sV 192.168.10.20', 'nmap 192.168.10.20'],
    ['curl -I https://example.com', 'curl https://example.com'],
    ['ps', 'ps -ef', 'ps aux'],
    ['free', 'free -h', 'free -m'],
    ['ls -l /etc/ssh', 'ls -la /etc/ssh'],
    ['ufw status', 'ufw status verbose'],
    ['iptables -L', 'iptables -L -n'],
  ];
  for (const group of groups) {
    const seen = new Map();
    for (const cmd of group) {
      const o = run(dev, cmd);
      assert.ok(!seen.has(o), `"${seen.get(o)}" กับ "${cmd}" ให้ผลเหมือนกันเป๊ะ — flag ถูกเมินอยู่`);
      seen.set(o, cmd);
    }
  }
});

// ---------------- ss ----------------
test('ss เคารพ flag ทีละตัว', async (t) => {
  const dev = linux();

  await t.test('-p เท่านั้นที่โชว์ process เจ้าของ', () => {
    assert.match(run(dev, 'ss -tulpn'), /users:\(\("sshd",pid=1440/);
    assert.doesNotMatch(run(dev, 'ss -tuln'), /users:\(/,
      'ไม่ได้สั่ง -p แต่กลับเห็นชื่อ process — Lab ที่ให้ "ดูพร้อม process เจ้าของ" จะไม่มีความหมาย');
  });

  await t.test('-t ตัด udp ออก และ -u ตัด tcp ออก', () => {
    assert.doesNotMatch(run(dev, 'ss -tan'), /^udp/m);
    assert.doesNotMatch(run(dev, 'ss -uan'), /^tcp/m);
  });

  await t.test('-l เห็นเฉพาะที่รอฟัง ไม่ใส่ -l เห็นเฉพาะที่เชื่อมต่ออยู่', () => {
    const listen = run(dev, 'ss -tln');
    assert.match(listen, /LISTEN/);
    assert.doesNotMatch(listen, /ESTAB/, '-l ไม่ควรโชว์การเชื่อมต่อที่คุยกันอยู่');

    const estab = run(dev, 'ss -tn');
    assert.match(estab, /ESTAB/, 'ค่าเริ่มต้นของ ss คือโชว์สิ่งที่เชื่อมต่ออยู่');
    assert.doesNotMatch(estab, /LISTEN/);

    assert.match(run(dev, 'ss -tan'), /LISTEN[\s\S]*ESTAB|ESTAB[\s\S]*LISTEN/, '-a ต้องเห็นทั้งสองแบบ');
  });

  await t.test('-n ไม่แปลงพอร์ตเป็นชื่อ', () => {
    assert.match(run(dev, 'ss -tln'), /0\.0\.0\.0:22\b/);
    assert.match(run(dev, 'ss -tl'), /0\.0\.0\.0:ssh\b/, 'ไม่ใส่ -n ของจริงจะแปลง 22 เป็น ssh');
  });

  await t.test('-4 / -6 แยก IPv4 กับ IPv6', () => {
    assert.doesNotMatch(run(dev, 'ss -tln4'), /\[::\]/);
    assert.match(run(dev, 'ss -tln6'), /\[::\]:22/);
  });

  await t.test('เลือกโปรโตคอลเดียวแล้วคอลัมน์ Netid หายไปเหมือนของจริง', () => {
    assert.match(run(dev, 'ss -tuln').split('\n')[0], /^Netid/);
    assert.doesNotMatch(run(dev, 'ss -tan').split('\n')[0], /^Netid/);
  });

  await t.test('พอร์ตที่โชว์มาจากบริการที่เปิดอยู่จริง', () => {
    assert.doesNotMatch(run(dev, 'ss -tlnp'), /:80\b/, 'nginx ยังไม่ได้สตาร์ต ไม่ควรมีพอร์ต 80');
    dev.exec('sudo systemctl start nginx');
    assert.match(run(dev, 'ss -tlnp'), /0\.0\.0\.0:80[\s\S]*nginx/);
  });
});

// ---------------- netstat ----------------
test('netstat หน้าตาเป็นของตัวเอง ไม่ใช่ ss ปลอมตัว', async (t) => {
  const dev = linux();

  await t.test('หัวตารางเป็นแบบ netstat', () => {
    const o = run(dev, 'netstat -tulpn');
    assert.match(o, /^Active Internet connections \(only servers\)/);
    assert.match(o, /Proto\s+Recv-Q\s+Send-Q\s+Local Address\s+Foreign Address\s+State\s+PID\/Program name/);
    assert.match(o, /1440\/sshd/, '-p ของ netstat เขียนเป็น PID/ชื่อโปรแกรม ไม่ใช่ users:((...))');
  });

  await t.test('บรรทัดหัวบอกได้ว่ากำลังดูอะไรอยู่', () => {
    assert.match(run(dev, 'netstat -tan'), /\(servers and established\)/);
    assert.match(run(dev, 'netstat -tn'), /\(w\/o servers\)/);
  });

  await t.test('IPv6 ขึ้นต้นด้วย tcp6/udp6 แบบ netstat', () => {
    assert.match(run(dev, 'netstat -tuln'), /^tcp6\s/m);
  });
});

// ---------------- dig / nslookup / host ----------------
test('การถาม DNS ต้องตอบตามชนิดเรคคอร์ดที่ถาม', async (t) => {
  const dev = linux();

  await t.test('A / AAAA / MX ตอบคนละอย่าง', () => {
    assert.match(run(dev, 'dig example.com'), /IN\tA\t93\.184\.216\.34/);
    assert.match(run(dev, 'dig example.com AAAA'), /IN\tAAAA\t2606:2800/);
    const mx = run(dev, 'dig example.com MX');
    assert.match(mx, /IN\tMX\t10 mail1\.example\.com\./);
    assert.doesNotMatch(mx, /93\.184\.216\.34/, 'ถาม MX แต่ได้ IP ของเว็บมา — คนละเรื่องกับที่โจทย์ถาม');
  });

  await t.test('-t กับ +short ทำงาน', () => {
    assert.match(run(dev, 'dig -t NS example.com'), /IN\tNS\ta\.iana-servers\.net\./);
    assert.equal(run(dev, 'dig +short example.com'), '93.184.216.34');
  });

  await t.test('@server เปลี่ยนเซิร์ฟเวอร์ที่ไปถามจริง', () => {
    assert.match(run(dev, 'dig example.com'), /SERVER: 127\.0\.0\.53#53/);
    assert.match(run(dev, 'dig @8.8.8.8 example.com'), /SERVER: 8\.8\.8\.8#53/);
  });

  await t.test('โดเมนที่ไม่มีจริงต้องเป็น NXDOMAIN ไม่ใช่ตอบ IP มั่ว', () => {
    const o = run(dev, 'dig nope.invalid');
    assert.match(o, /NXDOMAIN/);
    assert.doesNotMatch(o, /ANSWER SECTION/);
  });

  await t.test('nslookup กับ host ใช้ได้และหน้าตาต่างกัน', () => {
    assert.match(run(dev, 'host example.com'), /^example\.com has address 93\.184\.216\.34$/);
    assert.match(run(dev, 'host -t mx example.com'), /mail is handled by 10 mail1/);
    assert.match(run(dev, 'nslookup example.com'), /^Server:\t\t127\.0\.0\.53/);
    assert.match(run(dev, 'nslookup -type=mx example.com'), /mail exchanger = 10 mail1/);
  });
});

// ---------------- nmap ----------------
test('nmap แยก "ใครออนไลน์" ออกจาก "เปิดพอร์ตอะไร"', async (t) => {
  const dev = linux();

  await t.test('-sn สำรวจวงโดยไม่สแกนพอร์ต', () => {
    const o = run(dev, 'nmap -sn 192.168.10.0/24');
    assert.doesNotMatch(o, /PORT\s+STATE/, '-sn คือ ping sweep ไม่ควรมีตารางพอร์ต');
    assert.match(o, /192\.168\.10\.1\b/);
    assert.match(o, /256 IP addresses \(4 hosts up\)/);
  });

  await t.test('-sV เพิ่มคอลัมน์เวอร์ชัน ส่วนไม่ใส่ก็ไม่มี', () => {
    assert.match(run(dev, 'nmap -sV 192.168.10.20'), /VERSION[\s\S]*OpenSSH 8\.9p1/);
    assert.doesNotMatch(run(dev, 'nmap 192.168.10.20'), /VERSION/);
  });

  await t.test('พอร์ตที่เห็นตรงกับบริการที่เปิดจริงบนเครื่องนั้น', () => {
    assert.doesNotMatch(run(dev, 'nmap 192.168.10.20'), /80\/tcp/);
    dev.exec('sudo systemctl start nginx');
    assert.match(run(dev, 'nmap 192.168.10.20'), /80\/tcp\s+open/);
  });

  await t.test('-p ที่ไม่ได้เปิดต้องรายงานว่า closed', () => {
    assert.match(run(dev, 'nmap -p 22,445 192.168.10.55'), /22\/tcp\s+closed[\s\S]*445\/tcp\s+open/);
  });

  await t.test('IP ที่ไม่มีเครื่องอยู่จริงต้องไม่ตอบว่า host is up', () => {
    const o = run(dev, 'nmap 192.168.10.99');
    assert.match(o, /Host seems down/);
    assert.match(o, /\(0 hosts up\)/);
  });
});

// ---------------- curl ----------------
test('curl ดูปลายทางจริง ไม่ได้ตอบ 200 ให้ทุกอย่าง', async (t) => {
  const dev = linux();

  await t.test('-I ได้เฉพาะ header ส่วนไม่ใส่ได้เนื้อหน้า', () => {
    assert.match(run(dev, 'curl -I https://example.com'), /^HTTP\/2 200/);
    assert.match(run(dev, 'curl https://example.com'), /<h1>Example Domain<\/h1>/);
  });

  await t.test('โดเมนที่แปลงชื่อไม่ได้ต้องตายตั้งแต่ขั้น DNS', () => {
    assert.match(run(dev, 'curl -I https://nope.invalid'), /Could not resolve host/);
  });

  await t.test('เว็บในเครื่องขึ้นกับ nginx ว่าสตาร์ตหรือยัง', () => {
    assert.match(run(dev, 'curl -I http://localhost'), /Connection refused/);
    dev.exec('sudo systemctl start nginx');
    assert.match(run(dev, 'curl -I http://localhost'), /HTTP\/1\.1 200 OK[\s\S]*nginx/);
  });
});

// ---------------- ps / free / ls ----------------
test('ps มีสามหน้าตาตามที่สั่ง', () => {
  const dev = linux();
  const plain = run(dev, 'ps');
  assert.match(plain, /^    PID TTY          TIME CMD/);
  assert.doesNotMatch(plain, /systemd/, 'ps เปล่า ๆ เห็นแค่ process ของ terminal ตัวเอง');

  assert.match(run(dev, 'ps -ef'), /^UID          PID    PPID  C STIME TTY          TIME CMD/);
  assert.match(run(dev, 'ps aux'), /^USER       PID %CPU %MEM/);
  assert.match(run(dev, 'ps aux'), /sshd/);
});

test('free เปลี่ยนหน่วยตาม flag', () => {
  const dev = linux();
  assert.match(run(dev, 'free'), /Mem:\s+4005672/, 'ค่าเริ่มต้นของ free คือ KiB ล้วน');
  assert.match(run(dev, 'free -h'), /Mem:\s+3\.8Gi/);
  assert.match(run(dev, 'free -m'), /Mem:\s+3912/);
});

test('ls -a เห็น . และ .. เหมือนของจริง', () => {
  const dev = linux();
  const la = run(dev, 'ls -la /etc/ssh');
  assert.match(la, /\s\.$/m);
  assert.match(la, /\s\.\.$/m);
  assert.doesNotMatch(run(dev, 'ls -l /etc/ssh'), /\s\.\.$/m);
});

// ---------------- Windows ----------------
test('netstat ของ Windows อ่าน flag ที่ติดกันได้', async (t) => {
  const dev = windows();

  await t.test('-ano ต้องมีคอลัมน์ PID', () => {
    const o = run(dev, 'netstat -ano');
    assert.match(o, /State\s+PID/, '"-ano" คือคำสั่งที่ Lab สอนตรง ๆ ถ้าอ่าน o ไม่เจอก็ไม่มี PID ให้ดู');
    assert.match(o, /LISTENING\s+812/);
  });

  await t.test('ไม่ใส่ -a เห็นเฉพาะที่เชื่อมต่ออยู่', () => {
    const o = run(dev, 'netstat -no');
    assert.match(o, /ESTABLISHED/);
    assert.doesNotMatch(o, /LISTENING/);
  });
});

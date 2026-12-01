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
    ['sudo ufw status', 'sudo ufw status verbose'],
    ['sudo iptables -L', 'sudo iptables -L -n'],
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

// ---------------- คำสั่งอื่นที่เจอโรคเดียวกันตอนไล่ดูทั้ง emulator ----------------
test('คำสั่งที่เหลือก็ต้องอ่าน argument ที่ส่งมา', async (t) => {
  const dev = linux();

  await t.test('cut -d: -f1 แบบเขียนติดกัน ต้องตัดจริง', () => {
    assert.equal(run(dev, 'cat /etc/passwd | cut -d: -f1').split('\n')[0], 'root');
    assert.equal(run(dev, 'cut -d: -f1,3 /etc/passwd').split('\n')[0], 'root:0');
  });

  await t.test('id ตามด้วยชื่อ ต้องดูของคนนั้น', () => {
    dev.exec('sudo useradd -m ops1');
    dev.exec('sudo usermod -aG sudo ops1');
    assert.match(run(dev, 'id ops1'), /\(ops1\)[\s\S]*sudo/);
    assert.doesNotMatch(run(dev, 'id ops1'), /\(student\)/, 'ใส่ชื่อมาแล้วยังตอบของตัวเอง');
    assert.match(run(dev, 'id nobodyhere'), /no such user/);
  });

  await t.test('ip addr show <iface> เห็นแค่ตัวนั้น และเลข index ไม่เปลี่ยน', () => {
    const one = run(dev, 'ip addr show ens33');
    assert.doesNotMatch(one, /\blo\b/);
    assert.match(one, /^2: ens33:/, 'กรองแล้วเลขลำดับของ interface ต้องยังเป็นเลขเดิม');
    assert.match(run(dev, 'ip a'), /\blo\b/);
    assert.doesNotMatch(run(dev, 'ip -6 addr show ens33'), /\blo\b/);
  });

  await t.test('journalctl -p err กรองเฉพาะระดับ error · --disk-usage เป็นคนละเรื่อง', () => {
    const err = run(dev, 'journalctl -p err');
    assert.match(err, /EXT4-fs error/);
    assert.doesNotMatch(err, /run-parts/, '-p err ไม่ควรมีบรรทัดระดับ info ปน');
    assert.match(run(dev, 'journalctl --disk-usage'), /take up 56\.0M/);
  });

  await t.test('openssl x509 -text กางทั้งใบ ส่วน -dates ขอแค่วันที่', () => {
    const dates = run(dev, 'openssl x509 -in /etc/ssl/cert.pem -noout -dates');
    assert.equal(dates.split('\n').length, 2);
    const text = run(dev, 'openssl x509 -in /etc/ssl/cert.pem -noout -text');
    assert.match(text, /Certificate:[\s\S]*Public Key Algorithm/);
  });

  await t.test('aide --init คือสร้างฐานเทียบ ไม่ใช่รายงานความต่าง', () => {
    const init = run(dev, 'sudo aide --init');
    assert.match(init, /initialized database/);
    assert.doesNotMatch(init, /found differences/, 'ยังไม่มีฐานให้เทียบ จะรายงานความต่างไม่ได้');
    assert.match(run(dev, 'sudo aide --check'), /found differences/);
  });

  await t.test('ansible-playbook --check ต้องไม่นับเป็นการรันจริง', () => {
    dev.exec('echo "- hosts: all" > site.yml');
    dev.exec('echo "  tasks:" >> site.yml');
    dev.exec('echo "    - name: install nginx" >> site.yml');
    const dry = run(dev, 'ansible-playbook --check site.yml');
    assert.match(dry, /changed=0/);
    assert.equal(dev.state.ansibleRuns.length, 0, 'check mode ไม่ควรถูกบันทึกว่ารันจริง');
    const real = run(dev, 'ansible-playbook site.yml');
    assert.match(real, /changed=1/);
    assert.equal(dev.state.ansibleRuns.length, 1);
  });
});

test('Get-EventLog แยกตาม log ที่ขอ', () => {
  const dev = windows();
  const sec = run(dev, 'Get-EventLog -LogName Security');
  assert.match(sec, /4625 An account failed to log on/);
  assert.doesNotMatch(sec, /DCOM/, 'ขอ Security แต่ได้ event ของ System มา');
  assert.match(run(dev, 'Get-EventLog -LogName System'), /DCOM/);
  assert.match(run(dev, 'Get-EventLog -LogName Application'), /MsiInstaller/);
  assert.doesNotMatch(run(dev, 'Get-EventLog -LogName Security -EntryType FailureAudit'), /SuccessAudit/);
  assert.match(run(dev, 'Get-EventLog -LogName NoSuchLog'), /ไม่พบ log/);
});

// ---------------- คำสั่งที่ทำสำเร็จแล้ว แต่ผลไม่ไปโผล่ที่คำสั่ง "ดู" ----------------
test('สิ่งที่เพิ่งตั้งค่าไป ต้องเห็นได้จากคำสั่งที่ใช้ดู', async (t) => {
  await t.test('ip route add แล้วต้องเห็นใน ip route', () => {
    const dev = linux();
    dev.exec('sudo ip route add 10.20.0.0/16 via 192.168.10.254');
    dev.exec('sudo ip route add default via 192.168.10.1');
    const o = run(dev, 'ip route');
    assert.match(o, /^default via 192\.168\.10\.1 dev ens33/m);
    assert.match(o, /^10\.20\.0\.0\/16 via 192\.168\.10\.254 dev ens33/m,
      'Lab สั่งให้เพิ่ม route แล้วให้ "ตรวจตารางเส้นทางที่ได้" — ถ้าไม่โผล่ก็ไม่มีอะไรให้ตรวจ');

    dev.exec('sudo ip route del 10.20.0.0/16');
    assert.doesNotMatch(run(dev, 'ip route'), /10\.20\.0\.0/);
  });

  await t.test('ip -6 route add แยกตระกูลกับ IPv4', () => {
    const dev = linux();
    dev.exec('sudo ip -6 route add 2001:db8:a::/64 via fe80::1 dev ens33');
    assert.match(run(dev, 'ip -6 route'), /2001:db8:a::\/64 via fe80::1 dev ens33/);
    assert.doesNotMatch(run(dev, 'ip route'), /2001:db8/, 'เส้นทาง IPv6 ต้องไม่ไปโผล่ในตาราง IPv4');
  });

  await t.test('สร้าง VG/LV เองแล้วต้องเห็นใน vgs / lvs / lsblk', () => {
    const dev = linux();
    dev.exec('sudo pvcreate /dev/sdb');
    dev.exec('sudo vgcreate vgdata /dev/sdb');
    dev.exec('sudo lvcreate -n lvapp -L 10G vgdata');
    assert.match(run(dev, 'sudo vgs'), /vgdata\s+1\s+1/);
    assert.match(run(dev, 'sudo lvs'), /lvapp\s+vgdata/,
      'สร้าง LV สำเร็จแต่ lvs ไม่เห็น = คำสั่งบอกอย่าง ผลบอกอีกอย่าง');
    assert.match(run(dev, 'sudo pvs'), /\/dev\/sdb\s+vgdata/);
    assert.match(run(dev, 'lsblk'), /vgdata-lvapp/);
  });

  await t.test('ขนาด VG มาจากดิสก์จริง และสร้าง LV เกินพื้นที่ไม่ได้', () => {
    const dev = linux();
    dev.exec('sudo pvcreate /dev/sdb');            // sdb = 30G
    dev.exec('sudo vgcreate vgdata /dev/sdb');
    assert.match(run(dev, 'sudo vgs'), /vgdata\s+1\s+0\s+0 wz--n- 30G/);
    assert.match(run(dev, 'sudo lvcreate -n big -L 100G vgdata'), /insufficient free space/);
    assert.doesNotMatch(run(dev, 'sudo lvs'), /big/);
  });

  await t.test('mount device ที่ไม่มีอยู่จริงต้องฟ้อง ไม่ใช่เงียบแล้วเข้าไปอยู่ในตาราง', () => {
    const dev = linux();
    dev.exec('sudo mkdir -p /mnt/data');
    assert.match(run(dev, 'sudo mount /dev/sdzz /mnt/data'), /special device \/dev\/sdzz does not exist/);
    assert.doesNotMatch(run(dev, 'mount'), /sdzz/);
    assert.equal(run(dev, 'sudo mount /dev/sdb1 /mnt/data'), '', 'ดิสก์ที่มีอยู่จริงต้อง mount ได้เงียบ ๆ');
    assert.match(run(dev, 'mount'), /\/dev\/sdb1 on \/mnt\/data/);
  });
});

// ---------------- du / glob / sort -h ----------------
test('du ไล่ดูได้จริง ไม่ใช่ตอบได้แค่ยอดรวมของโฟลเดอร์ที่ถามตรง ๆ', async (t) => {
  const big = () => createDevice('linux', { apply: (st) => { st.dirSizes['/mnt/app'] = '29G'; st.dirSizes['/mnt/app/uploads'] = '24G'; } });

  await t.test('-s กับ --max-depth ให้คนละภาพ', () => {
    const dev = big();
    const sum = run(dev, 'du -sh /mnt/app');
    assert.equal(sum.split('\n').length, 1, '-s คือสรุปบรรทัดเดียว');
    assert.match(sum, /29G\s+\/mnt\/app/);

    const deep = run(dev, 'du -h --max-depth=1 /mnt/app');
    assert.match(deep, /24G\s+\/mnt\/app\/uploads/, 'ต้องเห็นตัวการข้างในได้โดยไม่ต้องรู้ชื่อมาก่อน');
    assert.notEqual(sum, deep);
  });

  await t.test('ขนาดของโฟลเดอร์แม่รวมลูกเข้าไปด้วย', () => {
    const dev = createDevice('linux');
    dev.exec('mkdir -p /tmp/a/b');
    dev.exec('echo ' + 'x'.repeat(5000) + ' > /tmp/a/b/big.txt');
    const o = run(dev, 'du -k /tmp/a');
    assert.match(o, /\/tmp\/a\/b\b/);
    const total = +o.split('\n').pop().trim().split(/\s+/)[0];
    assert.ok(total >= 5, `โฟลเดอร์แม่ควรรวมขนาดไฟล์ลูก แต่ได้ ${total}K`);
  });

  await t.test('shell ขยาย * ให้ก่อนส่งเข้าคำสั่ง', () => {
    const dev = big();
    const o = run(dev, 'du -sh /mnt/app/*');
    assert.match(o, /\/mnt\/app\/uploads/);
    assert.doesNotMatch(o, /\*/, 'ถ้ายังมี * ติดอยู่ แปลว่าไม่ได้ขยายให้');
    assert.match(run(dev, 'ls /etc/*.conf'), /resolv\.conf/);
    // ไม่ตรงกับอะไรเลย ต้องส่งคำเดิมไป เหมือน bash ที่ไม่ได้เปิด nullglob
    assert.match(run(dev, 'du -sh /nope/*'), /cannot access '\/nope\/\*'/);
  });

  await t.test('sort -h เรียงตามขนาดที่มีหน่วย', () => {
    const dev = big();
    const lines = run(dev, 'du -sh /mnt/app/* | sort -h').split('\n');
    assert.match(lines[lines.length - 1], /24G/, 'ตัวใหญ่สุดต้องอยู่ท้ายสุด');
    assert.match(lines[0], /4K/);
  });
});

// ---------------- สิทธิ์: ไม่มี sudo ต้องทำไม่ได้ ----------------
test('คำสั่งที่ต้องใช้สิทธิ์ root ต้องไม่ผ่านถ้าไม่มี sudo', async (t) => {
  const err = (dev, cmd) => dev.exec(cmd).some(l => l && typeof l === 'object' && l.c === 'err');

  await t.test('แก้ระบบโดยไม่มี sudo ต้องโดนปฏิเสธ และสถานะต้องไม่เปลี่ยน', () => {
    const dev = linux();
    assert.ok(err(dev, 'systemctl start nginx'), 'start service ต้องใช้สิทธิ์');
    assert.equal(dev.state.services.nginx.active, false, 'ถูกปฏิเสธแล้วต้องไม่เผลอสตาร์ตให้จริง');

    assert.ok(err(dev, 'ufw enable'));
    assert.equal(dev.state.ufw.active, false);

    assert.ok(err(dev, 'useradd ops9'));
    assert.equal(dev.state.users.ops9, undefined);

    assert.ok(err(dev, 'ip addr add 10.0.0.9/24 dev ens33'));
    assert.notEqual(dev.state.ifaces.ens33.ip, '10.0.0.9');

    assert.ok(err(dev, 'rm /etc/passwd'), 'ลบไฟล์ระบบไม่ได้');
    assert.match(run(dev, 'ls /etc'), /passwd/, 'ไฟล์ต้องยังอยู่');
  });

  await t.test('redirect เข้าไดเรกทอรีของระบบไม่ได้ ต้องใช้ sudo tee', () => {
    const dev = linux();
    dev.exec('sudo mkdir -p /etc/sysctl.d');
    assert.match(run(dev, 'echo "a = 1" > /etc/sysctl.d/x.conf'), /Permission denied/,
      'sudo echo > file ก็ไม่ได้ผลบนเครื่องจริง เพราะ redirect ทำงานในสิทธิ์ของ shell');
    assert.match(run(dev, 'echo "a = 1" | tee /etc/sysctl.d/x.conf'), /Permission denied/,
      'ต่อท่อแทนก็ต้องไม่หลุดด่าน');
    assert.equal(run(dev, 'echo "a = 1" | sudo tee /etc/sysctl.d/x.conf'), 'a = 1');
    assert.match(run(dev, 'cat /etc/sysctl.d/x.conf'), /a = 1/);
  });

  await t.test('ใส่ sudo แล้วทำได้ตามปกติ', () => {
    const dev = linux();
    dev.exec('sudo systemctl start nginx');
    assert.equal(dev.state.services.nginx.active, true);
    dev.exec('sudo ufw enable');
    assert.equal(dev.state.ufw.active, true);
  });

  await t.test('คำสั่งอ่านอย่างเดียวไม่ต้องใช้ sudo', () => {
    const dev = linux();
    assert.doesNotMatch(run(dev, 'mount'), /only root/, 'mount เปล่า ๆ คือดูรายการ');
    assert.doesNotMatch(run(dev, 'systemctl status sshd'), /authentication/);
    assert.doesNotMatch(run(dev, 'ip addr'), /not permitted/);
    assert.doesNotMatch(run(dev, 'cat /etc/passwd'), /Permission/);
  });

  await t.test('สั่งกับของที่ไม่มีอยู่จริงต้องฟ้อง', () => {
    const dev = linux();
    assert.match(run(dev, 'sudo usermod -aG nosuchgrp student'), /group 'nosuchgrp' does not exist/);
    assert.match(run(dev, 'kill 99999'), /No such process/);
    assert.match(run(dev, 'sudo umount /mnt/nothing'), /not mounted/);
  });

  await t.test('เครื่องหมายคำพูดต้องกันทั้ง > และ | ไม่ให้ถูกตีความ', () => {
    const dev = linux();
    assert.equal(run(dev, 'echo "a|b"'), 'a|b');
    assert.equal(run(dev, 'echo "x > y"'), 'x > y', 'ข้อความในเครื่องหมายคำพูดไม่ใช่ redirect');
    dev.exec('echo "ping > pong" > /tmp/q.txt');
    assert.match(run(dev, 'cat /tmp/q.txt'), /ping > pong/);
    assert.equal(run(dev, 'ls /tmp > /dev/null'), '', '/dev/null ต้องทิ้งผล ไม่ใช่สร้างไฟล์');
  });
});

// ---------------- คำสั่งตรวจสอบต้องเห็นของที่ติดมากับเครื่อง ----------------
test('show ip dhcp snooping ต้องตอบเรื่อง snooping ไม่ใช่เรื่อง DHCP pool', () => {
  const c = createDevice('cisco', {});
  c.exec('enable');
  assert.match(run(c, 'show ip dhcp snooping'), /snooping/i,
    'เดิมถูกตัวจัดการ DHCP pool กลืนไป เลยตอบว่า "ยังไม่ได้สร้าง DHCP pool" ซึ่งคนละเรื่อง');
  assert.doesNotMatch(run(c, 'show ip dhcp snooping'), /DHCP pool/);
  c.exec('configure terminal');
  c.exec('ip dhcp snooping');
  assert.match(run(c, 'do show ip dhcp snooping'), /enabled/i);
});

test('Windows มี firewall rule ติดเครื่องมาตั้งแต่ต้น', () => {
  const w = createDevice('windows', {});
  const o = run(w, 'Get-NetFirewallRule');
  assert.match(o, /Core Networking/, 'เครื่องจริงมี rule ติดมาเป็นร้อย ไม่ใช่ตารางว่าง');
  assert.match(o, /LocalPort/, 'ต้องเห็นพอร์ตด้วย ไม่งั้นดูไม่ออกว่าใครเปิดช่องอะไรไว้');
  w.exec('New-NetFirewallRule -DisplayName "Allow-App" -Direction Inbound -Protocol TCP -LocalPort 8080');
  assert.match(run(w, 'Get-NetFirewallRule'), /Allow-App\s+Inbound\s+Allow\s+TCP\s+8080/);
});

test('docker ps เห็น container ที่สถานะเขียนแบบเต็ม ("Up 6 days")', () => {
  const dev = createDevice('linux', {
    apply: (st) => st.containers.push(
      { name: 'web', image: 'nginx:1.25-alpine', state: 'Up 6 days', ports: '0.0.0.0:80->80/tcp' },
      { name: 'old', image: 'ubuntu:22.04', state: 'Exited (0) 2 days ago', ports: '' }),
  });
  const ps = run(dev, 'docker ps');
  assert.match(ps, /web/, 'เดิมเทียบ state === "Up" เป๊ะ ๆ container ที่ lab วางไว้จึงไม่เคยโผล่');
  assert.doesNotMatch(ps, /old/, 'ตัวที่ Exited ต้องไม่โผล่ถ้าไม่ใส่ -a');
  assert.match(run(dev, 'docker ps -a'), /old/);
  assert.match(run(dev, 'docker stats'), /web/);
});

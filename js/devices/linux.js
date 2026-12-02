// ============================================================
//  Linux shell emulator (bash) + virtual filesystem
// ============================================================
import { words, pad, lpad, E, D, H, OK } from './util.js';

// ---- ขนาดพื้นที่: เก็บเป็น KiB เหมือนที่ df ใช้จริง แล้วค่อยจัดรูปตอนแสดง ----
const UNIT = { K: 1, M: 1024, G: 1024 ** 2, T: 1024 ** 3 };

/** '30G' → จำนวน KiB */
export function toKiB(v) {
  const m = String(v ?? '').trim().match(/^\+?([\d.]+)\s*([KMGT])?i?B?$/i);
  if (!m) return 0;
  return Math.round(parseFloat(m[1]) * (UNIT[(m[2] || 'K').toUpperCase()] || 1));
}

/** จำนวน KiB → '40G' / '8.4G' / '974M' แบบเดียวกับ df -h */
export function humanKiB(kib) {
  if (!kib) return '0';
  for (const u of ['T', 'G', 'M']) {
    const v = kib / UNIT[u];
    if (v >= 1) return (v >= 10 ? Math.round(v) : Math.round(v * 10) / 10) + u;
  }
  return Math.round(kib) + 'K';
}

const dir = (children = {}, mode = '755', owner = 'root') => ({ t: 'd', mode, owner, group: owner, children });
const file = (content = '', mode = '644', owner = 'root') => ({ t: 'f', mode, owner, group: owner, content });

function baseFs() {
  return dir({
    etc: dir({
      passwd: file('root:x:0:0:root:/root:/bin/bash\ndaemon:x:1:1:daemon:/usr/sbin:/usr/sbin/nologin\nsshd:x:105:65534::/run/sshd:/usr/sbin/nologin\nstudent:x:1000:1000:Student:/home/student:/bin/bash\n'),
      group: file('root:x:0:\nsudo:x:27:student\nstudent:x:1000:\n'),
      shadow: file('root:*:19700:0:99999:7:::\nstudent:$6$xyz$hash:19800:0:99999:7:::\n', '640'),
      hostname: file('srv01\n'),
      hosts: file('127.0.0.1   localhost\n127.0.1.1   srv01\n'),
      fstab: file('UUID=8f3a-21bc  /       ext4  defaults        0 1\nUUID=1a2b-33cd  /boot   ext4  defaults        0 2\n/swap.img       none    swap  sw              0 0\n'),
      'os-release': file('NAME="Ubuntu"\nVERSION="22.04.4 LTS (Jammy Jellyfish)"\nID=ubuntu\nVERSION_ID="22.04"\n'),
      'resolv.conf': file('# ไฟล์นี้ systemd-resolved เป็นคนดูแล\nnameserver 127.0.0.53\noptions edns0 trust-ad\nsearch example.co.th\n'),
      ssl: dir({ 'cert.pem': file('-----BEGIN CERTIFICATE-----\n(ใบรับรองตัวอย่างของ lab)\n-----END CERTIFICATE-----\n') }),
      ssh: dir({ sshd_config: file('#Port 22\n#PermitRootLogin prohibit-password\nPasswordAuthentication yes\n') }),
      nginx: dir({ 'nginx.conf': file('user www-data;\nworker_processes auto;\nhttp {\n  server {\n    listen 80;\n    root /var/www/html;\n  }\n}\n') }),
      netplan: dir({ '01-netcfg.yaml': file('network:\n  version: 2\n  ethernets:\n    ens33:\n      dhcp4: false\n      addresses: [192.168.10.20/24]\n      routes:\n        - to: default\n          via: 192.168.10.1\n      nameservers:\n        addresses: [8.8.8.8]\n') }),
      crontab: file('# m h dom mon dow user  command\n17 *  * * *  root  cd / && run-parts --report /etc/cron.hourly\n'),
      'logrotate.d': dir({
        nginx: file('/var/log/nginx/*.log {\n  daily\n  rotate 14\n  compress\n  missingok\n}\n'),
        rsyslog: file('/var/log/syslog {\n  rotate 7\n  daily\n  compress\n}\n'),
      }),
    }),
    home: dir({
      student: dir({
        'notes.txt': file('งานที่ต้องทำวันนี้:\n- ตรวจ log ของ ssh\n- backup /var/www\n', '644', 'student'),
        scripts: dir({
          'backup.sh': file('#!/bin/bash\nset -e\nSRC=/var/www/html\nDST=/backup\ntar -czf "$DST/www-$(date +%F).tar.gz" "$SRC"\necho "backup done"\n', '644', 'student'),
        }, '755', 'student'),
      }, '755', 'student'),
    }),
    root: dir({}, '700'),
    var: dir({
      log: dir({
        // มีบรรทัดระดับ error อยู่ด้วย ไม่งั้น journalctl -p err จะว่างเปล่าตลอด และ Lab ที่ให้ 'หาสาเหตุจาก log' จะไม่มีอะไรให้หา
        syslog: file('Aug 21 09:00:01 srv01 CRON[1201]: (root) CMD (run-parts /etc/cron.hourly)\nAug 21 09:12:44 srv01 systemd[1]: Started Session 12 of user student.\nAug 21 09:15:20 srv01 kernel: [  788.42] EXT4-fs error (device sda1): ext4_lookup:1784: inode #131074: comm backup.sh: deleted inode referenced\nAug 21 09:16:03 srv01 backup.sh[1588]: error: cannot write to /mnt/backup: Read-only file system\nAug 21 09:18:02 srv01 kernel: [  822.11] EXT4-fs (sda1): mounted filesystem\n'),
        'auth.log': file('Aug 21 09:12:40 srv01 sshd[1440]: Accepted password for student from 192.168.10.55 port 51022 ssh2\nAug 21 09:13:55 srv01 sshd[1466]: Failed password for invalid user admin from 45.9.148.3 port 40122 ssh2\nAug 21 09:13:58 srv01 sshd[1466]: Failed password for invalid user admin from 45.9.148.3 port 40122 ssh2\nAug 21 09:14:02 srv01 sshd[1470]: Failed password for root from 45.9.148.3 port 40190 ssh2\n'),
        nginx: dir({ 'access.log': file('192.168.10.55 - - [21/Aug/2026:09:20:11 +0700] "GET / HTTP/1.1" 200 612\n192.168.10.60 - - [21/Aug/2026:09:20:33 +0700] "GET /api HTTP/1.1" 404 153\n') }),
      }),
      www: dir({ html: dir({ 'index.html': file('<h1>It works!</h1>\n', '644', 'www-data') }) }),
    }),
    tmp: dir({}, '777'),
    opt: dir({}),
    backup: dir({}),
    usr: dir({ bin: dir({}), local: dir({ bin: dir({}) }), share: dir({}) }),
    proc: dir({}),
    mnt: dir({ app: dir({ uploads: dir({}), tmp: dir({}) }, '755', 'www-data') }),
  });
}

/**
 * ตัดบรรทัดเป็น token แบบเดียวกับ shell จริง — รู้จักทั้งเครื่องหมายคำพูดและ backslash
 *
 * ของเดิมใช้ regex ก้อนเดียว `/"([^"]*)"|'([^']*)'|(\S+)/` ซึ่งไม่รู้จัก backslash เลย
 * ผู้เรียนพิมพ์ `arp -a\ll` จึงได้ token `-a\ll` ส่งต่อไปดิบ ๆ แล้วคำสั่งที่ไม่ตรวจ flag
 * ก็ทำงานให้ตามปกติ — ทั้งที่บน Linux จริง bash จะกิน backslash ทิ้งก่อน กลายเป็น `-all`
 * แล้ว arp จะฟ้อง `invalid option -- 'l'` (ผู้เรียนรายงานเข้ามาจริง)
 *
 * กฎที่ทำตาม bash
 *   นอกเครื่องหมายคำพูด : `\X` → `X` ทุกตัว
 *   ใน "..."            : `\` มีผลเฉพาะหน้า `$` `` ` `` `"` `\` นอกนั้นเก็บไว้ทั้งคู่
 *                         (เพื่อให้ `echo -e "a\nb"` ยังส่ง `\n` ต่อไปได้)
 *   ใน '...'            : ไม่มี escape อะไรเลย
 */
function shTokens(line) {
  const s = String(line);
  const out = [];
  let cur = '', started = false, i = 0;
  const push = () => { if (started) { out.push(cur); cur = ''; started = false; } };

  while (i < s.length) {
    const c = s[i];

    if (/\s/.test(c)) { push(); i++; continue; }

    if (c === '\\') {
      // backslash ตัวท้ายบรรทัด = การต่อบรรทัดของ bash ที่นี่ไม่มีบรรทัดถัดไป จึงตัดทิ้ง
      if (i + 1 >= s.length) { i++; continue; }
      cur += s[i + 1]; started = true; i += 2; continue;
    }

    if (c === '"') {
      i++; started = true;
      while (i < s.length && s[i] !== '"') {
        if (s[i] === '\\' && i + 1 < s.length && /["$`\\]/.test(s[i + 1])) { cur += s[i + 1]; i += 2; }
        else { cur += s[i]; i++; }
      }
      i++; continue;
    }

    if (c === "'") {
      i++; started = true;
      while (i < s.length && s[i] !== "'") { cur += s[i]; i++; }
      i++; continue;
    }

    cur += c; started = true; i++;
  }
  push();
  return out;
}

export function createLinux(init = {}) {
  const st = {
    vendor: 'linux',
    hostname: init.hostname || 'srv01',
    user: init.user || 'student',
    cwd: init.cwd || `/home/${init.user || 'student'}`,
    fs: baseFs(),
    env: { PATH: '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin', HOME: `/home/${init.user || 'student'}`, SHELL: '/bin/bash', LANG: 'en_US.UTF-8' },
    services: {
      sshd: { active: true, enabled: true, desc: 'OpenBSD Secure Shell server', pid: 1440 },
      nginx: { active: false, enabled: false, desc: 'A high performance web server', pid: null },
      cron: { active: true, enabled: true, desc: 'Regular background program processing daemon', pid: 812 },
      'systemd-resolved': { active: true, enabled: true, desc: 'Network Name Resolution', pid: 640 },
      firewalld: { active: false, enabled: false, desc: 'firewalld - dynamic firewall daemon', pid: null },
      chronyd: { active: true, enabled: true, desc: 'NTP client/server', pid: 733 },
      fail2ban: { active: false, enabled: false, desc: 'Fail2Ban Service', pid: null },
      auditd: { active: false, enabled: false, desc: 'Security Auditing Service', pid: null },
    },
    ifaces: {
      lo: { ip: '127.0.0.1', prefix: 8, up: true, mac: '00:00:00:00:00:00' },
      ens33: { ip: init.ip || '192.168.10.20', prefix: 24, up: true, mac: '00:0c:29:5b:11:a2' },
    },
    gateway: init.gw || '192.168.10.1',
    dns: ['8.8.8.8'],
    users: { root: { uid: 0, home: '/root', shell: '/bin/bash', groups: ['root'] }, student: { uid: 1000, home: '/home/student', shell: '/bin/bash', groups: ['student', 'sudo'] } },
    groups: { root: 0, sudo: 27, student: 1000 },
    ufw: { active: false, rules: [] },
    hosts: init.hosts || { '8.8.8.8': 'dns', '192.168.10.1': 'gw' },
    history: [],
    // --- สำหรับหัวข้อ scripts / IaC / storage ---
    scriptRuns: [],      // ไฟล์สคริปต์ที่ถูกรันสำเร็จ
    ansibleRuns: [],     // คำสั่ง ansible ที่รัน
    ansiblePlays: [],    // {file, tasks[]} ของ playbook ที่รัน
    vgs: {},             // volume group ที่สร้างเอง
    lvs: {},             // logical volume ที่สร้างเอง
    formatted: [],       // {dev, type} ที่ผ่าน mkfs
    lastCode: 0,
    // --- สำหรับ lab ระดับสูง ---
    sysctl: { 'net.ipv4.ip_forward': '0', 'net.ipv4.tcp_syncookies': '1', 'kernel.randomize_va_space': '0' },
    mounts: [{ dev: '/dev/sda1', mp: '/', fs: 'ext4', opts: 'defaults' }],
    // สิ่งที่ df รายงาน — หน่วยเป็น KiB · lab ตั้งค่าเริ่มต้นทับได้ผ่าน init.apply
    // มีทั้งพื้นที่และจำนวน inode เพราะ "ดิสก์ว่างแต่เขียนไฟล์ไม่ได้" คือเคสที่ inode หมด
    filesystems: [
      { dev: '/dev/sda1', mp: '/', type: 'ext4', size: 41943040, used: 12582912, avail: 27262976, inodes: 2621440, iused: 315234 },
      { dev: 'tmpfs', mp: '/dev/shm', type: 'tmpfs', size: 1992294, used: 0, avail: 1992294, inodes: 489283, iused: 1 },
      { dev: '/dev/sda2', mp: '/boot', type: 'ext4', size: 997376, used: 131072, avail: 797696, inodes: 65536, iused: 316 },
      { dev: '/dev/mapper/vg_data-lv_app', mp: '/mnt/app', type: 'ext4', size: 31457280, used: 8808038, avail: 21012480, inodes: 1966080, iused: 74213 },
    ],
    // ขนาดที่ du รายงานรายโฟลเดอร์ — lab ที่เล่าเรื่องดิสก์เต็มตั้งค่าทับได้
    dirSizes: { '/var/log': '148K', '/var': '1.2G', '/home': '820M', '/mnt/app': '8.4G' },
    disks: [
      { name: 'sda', size: '40G', parts: [{ name: 'sda1', size: '39G', mp: '/' }, { name: 'sda2', size: '1G', mp: '/boot' }] },
      { name: 'sdb', size: '30G', parts: [] },     // ดิสก์ก้อนใหม่ ยังไม่ได้ใช้
      { name: 'sdc', size: '40G', parts: [] },     // physical volume ของ vg_data
    ],
    lvm: { pvs: ['/dev/sdc'], vgs: { vg_data: { size: '40G', free: '10G', pvs: ['/dev/sdc'] } }, lvs: { lv_app: { vg: 'vg_data', size: '30G', mp: '/mnt/app' } } },
    procs: [],            // process ที่ lab วางเพิ่ม (เช่นตัวที่กิน CPU) — ps จะเอามาแสดงด้วย
    containers: [],
    images: ['nginx:1.25-alpine', 'postgres:16-alpine', 'ubuntu:22.04'],
    timezone: 'Etc/UTC',
    ntpSync: true,
    fail2ban: { active: false, jails: [] },
    selinux: init.selinux || 'Permissive',
  };
  // ถ้า lab กำหนดผู้ใช้อื่น ให้สร้าง home directory และบัญชีให้ด้วย
  if (st.user !== 'student') {
    const home = st.fs.children.home;
    if (!home.children[st.user]) {
      home.children[st.user] = dir({
        'notes.txt': file('บันทึกงาน:\n- ตรวจ log\n- ทำรายงานส่งหัวหน้า\n', '644', st.user),
      }, '755', st.user);
    }
    st.users[st.user] ||= { uid: 1001, home: `/home/${st.user}`, shell: '/bin/bash', groups: [st.user, 'sudo'] };
    st.groups[st.user] ??= 1001;
  }
  // ส่งเครื่องมือให้ lab ใช้ตอนตั้งค่าเริ่มต้นด้วย — บาง lab ต้องวาง "ของกลาง" ไว้ให้ผู้เรียนหาเจอ
  // เช่น log ที่มีร่องรอยการโจมตีจริง หรือ process ที่กิน CPU จริง
  if (init.apply) init.apply(st, { writeFile, node });

  // ---------- path helpers ----------
  function norm(p) {
    if (!p) return st.cwd;
    if (p === '~') return st.env.HOME;
    if (p.startsWith('~/')) p = st.env.HOME + p.slice(1);
    if (p === '-') return st.cwd;
    const abs = p.startsWith('/') ? p : st.cwd + '/' + p;
    const parts = [];
    abs.split('/').forEach(s => {
      if (!s || s === '.') return;
      if (s === '..') parts.pop();
      else parts.push(s);
    });
    return '/' + parts.join('/');
  }
  function node(p) {
    const parts = norm(p).split('/').filter(Boolean);
    let n = st.fs;
    for (const s of parts) {
      if (!n || n.t !== 'd' || !n.children[s]) return null;
      n = n.children[s];
    }
    return n;
  }
  function parentOf(p) {
    const abs = norm(p);
    const i = abs.lastIndexOf('/');
    const dp = i === 0 ? '/' : abs.slice(0, i);
    return { parent: node(dp), name: abs.slice(i + 1), abs, dirPath: dp };
  }
  function modeStr(n) {
    const m = n.mode.padStart(3, '0');
    const map = ['---', '--x', '-w-', '-wx', 'r--', 'r-x', 'rw-', 'rwx'];
    return (n.t === 'd' ? 'd' : '-') + m.split('').map(d => map[+d]).join('');
  }

  const prompt = () =>
    `${st.user}@${st.hostname}:${st.cwd === st.env.HOME ? '~' : st.cwd.replace(st.env.HOME, '~')}${st.user === 'root' ? '#' : '$'} `;

  // ---------- เติมชื่อไฟล์ด้วย Tab ----------
  /**
   * รายชื่อ path ที่ขึ้นต้นด้วย token — ใช้กับปุ่ม Tab ในหน้า Lab
   * ไม่โชว์ไฟล์ซ่อนเว้นแต่ผู้ใช้พิมพ์จุดนำหน้ามาเอง เหมือน shell จริง
   */
  function completePath(token) {
    const t = String(token || '');
    const cut = t.lastIndexOf('/');
    const dirPart = cut === -1 ? '' : t.slice(0, cut + 1);
    const base = cut === -1 ? t : t.slice(cut + 1);
    const dir = node(dirPart || '.');
    if (!dir || dir.t !== 'd') return [];
    return Object.keys(dir.children)
      .filter(n => n.startsWith(base) && (base.startsWith('.') || !n.startsWith('.')))
      .sort()
      .map(n => dirPart + n + (dir.children[n].t === 'd' ? '/' : ''));
  }

  // ---------- ขยาย path สัมพัทธ์ให้เป็น path เต็ม ----------
  /**
   * `cd /tmp` แล้ว `cat README.txt` ควรมีค่าเท่ากับ `cat /tmp/README.txt`
   * ตัวตรวจ task ส่วนใหญ่เขียน regex ด้วย path เต็ม ถ้าไม่แปลงให้ ผู้เรียนที่ cd เข้าไป
   * ก่อนแล้วพิมพ์ชื่อไฟล์เปล่า ๆ จะทำ task ไม่ผ่านทั้งที่ทำถูกทุกอย่าง
   *
   * ขยายเฉพาะ token ที่ชี้ไปยังไฟล์/โฟลเดอร์ที่ **มีอยู่จริง** เท่านั้น
   * ไม่งั้นคำอย่าง `aux` ใน `ps aux` จะโดนแปลงเป็น path มั่ว ๆ ไปด้วย
   *
   * ยังมีโอกาสบังเอิญอยู่บ้าง เช่น `systemctl status nginx` ตอนที่ cwd คือ /etc
   * จะได้ `systemctl status /etc/nginx` เพราะมีโฟลเดอร์ชื่อเดียวกันพอดี
   * ไม่เป็นไรเพราะ said() เทียบรูปที่พิมพ์จริง**ก่อน**เสมอ รูปที่ขยายเป็นแค่โอกาสเพิ่ม
   * ไม่ใช่ตัวแทน — และถ้ากรองให้แคบกว่านี้ (เช่นเอาเฉพาะไฟล์) `ls -la log`
   * ตอนอยู่ที่ /var จะขยายไม่ได้ ซึ่งเป็นสิ่งที่ผู้เรียนพิมพ์กันจริง ๆ
   */
  function absolutize(cmd) {
    return String(cmd).split(' ').map((tok, i) => {
      if (i === 0 || !tok) return tok;
      if (tok === 'sudo') return tok;
      if (tok.startsWith('-') || tok.startsWith('/') || tok.startsWith('~')) return tok;
      if (!/^[\w.][\w./+-]*$/.test(tok)) return tok;     // มี = : " ' | > ฯลฯ ถือว่าไม่ใช่ path
      const abs = norm(tok);
      return abs !== tok && node(abs) ? abs : tok;
    }).join(' ');
  }

  // ---------- individual commands ----------
  function ls(args) {
    const flags = args.filter(a => a.startsWith('-')).join('');
    const targets = args.filter(a => !a.startsWith('-'));
    const t = targets[0] || '.';
    const n = node(t);
    if (!n) return [E(`ls: cannot access '${t}': No such file or directory`)];
    if (n.t === 'f') return flags.includes('l') ? [`${modeStr(n)} 1 ${n.owner} ${n.group} ${lpad(n.content.length, 6)} Aug 21 09:41 ${t}`] : [t];
    let names = Object.keys(n.children).sort();
    if (!flags.includes('a')) names = names.filter(x => !x.startsWith('.'));
    // -a ของจริงเห็น . กับ .. ด้วยเสมอ ซึ่งเป็นจุดที่ผู้เรียนใช้ดูว่าตัวเองอยู่ที่ไหน
    else names = ['.', '..', ...names];
    if (!names.length) return [];
    if (flags.includes('l')) {
      const self = { t: 'd', mode: '755', owner: 'root', group: 'root', children: {} };
      const human = (b) => (b < 1024 ? String(b)
        : b < 1024 ** 2 ? (b / 1024 < 10 ? (b / 1024).toFixed(1) : Math.round(b / 1024)) + 'K'
          : (b / 1024 ** 2 < 10 ? (b / 1024 ** 2).toFixed(1) : Math.round(b / 1024 ** 2)) + 'M');
      const out = [`total ${names.length * 4}`];
      names.forEach(k => {
        const c = k === '.' || k === '..' ? self : n.children[k];
        const size = c.t === 'd' ? 4096 : c.content.length;
        const sizeText = flags.includes('h') ? human(size) : String(size);
        out.push(`${modeStr(c)} ${c.t === 'd' ? 2 : 1} ${pad(c.owner, 8)} ${pad(c.group, 8)} ${lpad(sizeText, 6)} Aug 21 09:41 ${c.t === 'd' ? H(k).s : k}`);
      });
      return out;
    }
    return [names.map(k => (n.children[k].t === 'd' ? k + '/' : k)).join('  ')];
  }

  function catf(args) {
    const out = [];
    const targets = args.filter(a => !a.startsWith('-'));
    if (!targets.length) return [E('cat: ต้องระบุไฟล์')];
    for (const t of targets) {
      const n = node(t);
      if (!n) { out.push(E(`cat: ${t}: No such file or directory`)); continue; }
      if (n.t === 'd') { out.push(E(`cat: ${t}: Is a directory`)); continue; }
      n.content.replace(/\n$/, '').split('\n').forEach(l => out.push(l));
    }
    return out;
  }

  function writeFile(path, content, append) {
    const { parent, name } = parentOf(path);
    if (!parent || parent.t !== 'd') return false;
    if (parent.children[name] && parent.children[name].t === 'f') {
      parent.children[name].content = append ? parent.children[name].content + content : content;
    } else {
      parent.children[name] = file(content, '644', st.user);
    }
    return true;
  }

  function systemctl(args) {
    const [sub, ...rest] = args.filter(a => !a.startsWith('-'));
    const name = (rest[0] || '').replace(/\.service$/, '');
    const svc = st.services[name];
    if (!sub || sub === 'list-units' || sub === 'list-unit-files') {
      const out = ['UNIT                       LOAD   ACTIVE   SUB     DESCRIPTION'];
      Object.entries(st.services).forEach(([k, s]) =>
        out.push(`${pad(k + '.service', 26)} loaded ${pad(s.active ? 'active' : 'inactive', 8)} ${pad(s.active ? 'running' : 'dead', 7)} ${s.desc}`));
      return out;
    }
    if (!svc) return [E(`Unit ${name}.service could not be found.`)];
    switch (sub) {
      case 'status': {
        const dot = svc.active ? OK('●') : E('●');
        return [
          { s: `${svc.active ? '●' : '○'} ${name}.service - ${svc.desc}`, c: svc.active ? 'okc' : 'dimc' },
          `     Loaded: loaded (/lib/systemd/system/${name}.service; ${svc.enabled ? 'enabled' : 'disabled'}; preset: enabled)`,
          svc.active
            ? { s: `     Active: active (running) since Fri 2026-08-21 08:55:12 +07; 46min ago`, c: 'okc' }
            : { s: `     Active: inactive (dead)`, c: 'dimc' },
          ...(svc.active ? [`   Main PID: ${svc.pid} (${name})`, `      Tasks: 2 (limit: 4571)`, `     Memory: 6.1M`] : []),
        ];
      }
      case 'start': svc.active = true; svc.pid ||= 2000 + Math.floor(Math.random() * 900); return [];
      case 'stop': svc.active = false; return [];
      case 'restart': svc.active = true; return [];
      case 'reload': return svc.active ? [] : [E(`Job for ${name}.service failed because the unit is not active.`)];
      case 'enable': svc.enabled = true; return [D(`Created symlink /etc/systemd/system/multi-user.target.wants/${name}.service → /lib/systemd/system/${name}.service.`)];
      case 'disable': svc.enabled = false; return [D(`Removed /etc/systemd/system/multi-user.target.wants/${name}.service.`)];
      case 'is-active': return [svc.active ? 'active' : 'inactive'];
      case 'is-enabled': return [svc.enabled ? 'enabled' : 'disabled'];
      default: return [E(`Unknown operation ${sub}.`)];
    }
  }

  /** link-local ของ IPv6 สร้างจาก MAC แบบ EUI-64 — ของจริงทุก interface มีเสมอ */
  function linkLocal(mac) {
    const b = String(mac || '00:0c:29:aa:bb:cc').split(':');
    if (b.length !== 6) return 'fe80::1';
    const first = (parseInt(b[0], 16) ^ 0x02).toString(16).padStart(2, '0');
    return `fe80::${first}${b[1]}:${b[2]}ff:fe${b[3]}:${b[4]}${b[5]}`;
  }

  function ipCmd(args) {
    // แยก option นำหน้าออกก่อน เช่น  ip -s link · ip -6 addr · ip -br a
    const opts = [];
    while (args.length && /^-/.test(args[0])) opts.push(args.shift().toLowerCase());
    const stats = opts.some(o => /^-s/.test(o));
    const v6 = opts.includes('-6');

    const a = args.map(x => x.toLowerCase());

    // ---- ip neigh — ตาราง ARP (v4) หรือ NDP (v6) ----
    if (['n', 'neigh', 'neighbor', 'neighbour'].includes(a[0])) {
      if (v6) {
        const rows = Object.entries(st.ifaces).filter(([n, i]) => n !== 'lo' && i.ip);
        if (!rows.length) return [D('(ตารางว่าง)')];
        return rows.map(([n, i]) => `${linkLocal(i.mac)} dev ${n} lladdr ${i.mac} router REACHABLE`);
      }
      const rows = neighRows();
      if (!rows.length) return [D('(ตารางว่าง)')];
      return rows.map(r => `${r.ip} dev ${r.dev} lladdr ${r.mac} ${r.state}`);
    }

    if (!a.length || ['a', 'addr', 'address'].includes(a[0])) {
      if (a[1] === 'add') {
        const dev = args[args.indexOf('dev') + 1];
        const raw = args[2] || '';
        if (raw.includes(':')) {                                  // IPv6
          const m6 = raw.match(/^([0-9a-f:]+)\/(\d+)$/i);
          if (!m6 || !dev) return [E('Usage: ip addr add IP/PREFIX dev IFACE')];
          st.ifaces[dev] ||= { up: true, mac: '00:0c:29:aa:bb:cc' };
          (st.ifaces[dev].ip6 ||= []).push({ ip: m6[1], prefix: +m6[2] });
          return [];
        }
        const m = raw.match(/^(\d+\.\d+\.\d+\.\d+)\/(\d+)$/);
        if (!m || !dev) return [E('Usage: ip addr add IP/PREFIX dev IFACE')];
        st.ifaces[dev] ||= { up: true, mac: '00:0c:29:aa:bb:cc' };
        st.ifaces[dev].ip = m[1]; st.ifaces[dev].prefix = +m[2];
        return [];
      }
      // ระบุชื่อ interface มาก็ต้องเห็นแค่ตัวนั้น — ip addr show ens33 / ip a ens33
      const only = args.slice(a[0] && a[0] !== 'show' ? 1 : 0).find(x => st.ifaces[x])
        || args.find(x => st.ifaces[x]);
      const picked = Object.entries(st.ifaces).filter(([name]) => !only || name === only);
      // เลขนำหน้าคือ index จริงของ interface ในเคอร์เนล ต้องไม่เปลี่ยนตามการกรอง
      const idxOf = (name) => Object.keys(st.ifaces).indexOf(name) + 1;
      if (v6) {
        const out6 = [];
        picked.forEach(([name, i]) => {
          const k = idxOf(name);
          out6.push(`${k}: ${name}: <${i.up ? 'BROADCAST,MULTICAST,UP,LOWER_UP' : 'BROADCAST,MULTICAST'}> mtu ${i.mtu || 1500} state ${i.up ? 'UP' : 'DOWN'}`);
          if (name === 'lo') out6.push('    inet6 ::1/128 scope host');
          else {
            (i.ip6 || []).forEach(x => out6.push(`    inet6 ${x.ip}/${x.prefix} scope global`));
            out6.push(`    inet6 ${linkLocal(i.mac)}/64 scope link`);
          }
        });
        return out6;
      }
      const out = [];
      picked.forEach(([name, i]) => {
        const n = idxOf(name);
        out.push(`${n}: ${name}: <${name === 'lo' ? 'LOOPBACK,UP,LOWER_UP' : i.up ? 'BROADCAST,MULTICAST,UP,LOWER_UP' : 'BROADCAST,MULTICAST'}> mtu 1500 state ${i.up ? 'UP' : 'DOWN'}`);
        out.push(`    link/${name === 'lo' ? 'loopback' : 'ether'} ${i.mac} brd ff:ff:ff:ff:ff:ff`);
        if (i.ip) out.push(`    inet ${i.ip}/${i.prefix} brd ${i.ip.split('.').slice(0, 3).join('.')}.255 scope global ${name}`);
      });
      return out;
    }
    if (['r', 'route'].includes(a[0])) {
      // เพิ่ม/ลบเส้นทาง — เก็บ dev กับตระกูล IP ไว้ด้วย จะได้แสดงกลับมาให้ถูก
      // เดิมเก็บลง st.routes แล้วไม่เคยเอามาแสดง ผู้เรียนจึงเพิ่ม route สำเร็จ
      // แล้วพิมพ์ ip route ดูก็ไม่เห็นอะไรเปลี่ยน ซึ่งขัดกับโจทย์ของ Lab ตรง ๆ
      if (a[1] === 'add' || a[1] === 'del' || a[1] === 'delete' || a[1] === 'replace') {
        const dst = args[2] || '';
        const vi = args.indexOf('via'), di = args.indexOf('dev');
        const via = vi >= 0 ? args[vi + 1] : null;
        const dev = di >= 0 ? args[di + 1] : 'ens33';
        const isDefault = dst === 'default' || dst === '0.0.0.0/0' || dst === '::/0';
        const fam = dst.includes(':') || (via || '').includes(':') ? 6 : 4;
        st.routes ||= [];
        if (a[1] === 'del' || a[1] === 'delete') {
          if (isDefault && fam === 4) st.gateway = null;
          st.routes = st.routes.filter(r => r.dst !== dst);
          return [];
        }
        if (!dst) return [E('Usage: ip route add DST via GATEWAY [dev IFACE]')];
        if (isDefault && fam === 4) { st.gateway = via; return []; }
        if (!via && di < 0) return [E(`Error: any valid prefix is expected rather than "${dst}".`)];
        st.routes = st.routes.filter(r => r.dst !== dst);
        st.routes.push({ dst, via, dev, fam });
        return [];
      }
      const extra = (st.routes || []).filter(r => (v6 ? r.fam === 6 : r.fam !== 6));
      if (v6) {
        const out6 = [];
        extra.forEach(r => out6.push(`${r.dst} via ${r.via} dev ${r.dev} metric 1024 pref medium`));
        Object.entries(st.ifaces).forEach(([name, i]) => {
          if (name === 'lo') return;
          (i.ip6 || []).forEach(x => out6.push(`${x.ip}/${x.prefix} dev ${name} proto kernel metric 256 pref medium`));
          out6.push(`fe80::/64 dev ${name} proto kernel metric 256 pref medium`);
        });
        return out6.length ? out6 : [D('(ยังไม่มีเส้นทาง IPv6)')];
      }
      const out = [];
      if (st.gateway) out.push(`default via ${st.gateway} dev ens33 proto static`);
      extra.forEach(r => out.push(r.via
        ? `${r.dst} via ${r.via} dev ${r.dev} proto static`
        : `${r.dst} dev ${r.dev} proto static scope link`));
      Object.entries(st.ifaces).forEach(([name, i]) => {
        if (i.ip && name !== 'lo') out.push(`${i.ip.split('.').slice(0, 3).join('.')}.0/${i.prefix} dev ${name} proto kernel scope link src ${i.ip}`);
      });
      return out;
    }
    if (['l', 'link'].includes(a[0])) {
      if (a[1] === 'set') {
        const dev = args[2];
        if (!st.ifaces[dev]) return [E(`Cannot find device "${dev}"`)];
        const mi = a.indexOf('mtu');
        if (mi >= 0) { st.ifaces[dev].mtu = +args[mi + 1] || 1500; return []; }
        if (a.includes('up') || a.includes('down')) st.ifaces[dev].up = a.includes('up');
        return [];
      }
      // เลือกเฉพาะ interface ที่ระบุ เช่น  ip -s link show eth0
      const only = args.filter(x => !/^(show|dev)$/i.test(x)).slice(1)[0];
      const names = Object.keys(st.ifaces).filter(n => !only || n === only);
      if (only && !names.length) return [E(`Device "${only}" does not exist.`)];
      const out = [];
      names.forEach((n) => {
        const i = st.ifaces[n];
        const idx = Object.keys(st.ifaces).indexOf(n) + 1;
        out.push(`${idx}: ${n}: <${i.up ? 'BROADCAST,MULTICAST,UP,LOWER_UP' : 'BROADCAST,MULTICAST'}> mtu ${i.mtu || 1500} state ${i.up ? 'UP' : 'DOWN'}`);
        out.push(`    link/${n === 'lo' ? 'loopback' : 'ether'} ${i.mac} brd ff:ff:ff:ff:ff:ff`);
        if (stats) {
          const e = i.errors || 0;
          out.push('    RX: bytes  packets  errors  dropped overrun mcast');
          out.push(`    ${lpad(84213904, 12)} ${lpad(412330, 8)} ${lpad(e, 7)} ${lpad(0, 7)} ${lpad(0, 7)} ${lpad(120, 5)}`);
          out.push('    TX: bytes  packets  errors  dropped carrier collsns');
          out.push(`    ${lpad(20114552, 12)} ${lpad(388120, 8)} ${lpad(0, 7)} ${lpad(0, 7)} ${lpad(0, 7)} ${lpad(0, 7)}`);
        }
      });
      return out;
    }
    return [E('Object "' + a[0] + '" is unknown')];
  }

  /**
   * df — อ่านจากสถานะจริงของเครื่อง ไม่ใช่ข้อความตายตัว
   * รองรับ -h (หน่วยที่คนอ่านออก) · -i (จำนวน inode) · -T (ชนิด filesystem) และระบุ path ได้
   * เคยเป็นข้อความตายตัวชุดเดียว ทำให้ df -i ได้ผลเหมือน df -h เป๊ะ ๆ
   * และพื้นที่ไม่เคยเปลี่ยนแม้จะขยาย logical volume ไปแล้ว
   */
  function dfCmd(args) {
    const flags = args.filter(a => /^-/.test(a)).join('');
    const human = /h/.test(flags);
    const inode = /i/.test(flags);
    const withType = /T/.test(flags);

    let rows = st.filesystems;
    const target = args.find(a => !a.startsWith('-'));
    if (target) {
      const path = norm(target);
      const isMount = rows.some(f => f.mp === path);
      if (!isMount && !node(path)) return [E(`df: ${target}: No such file or directory`)];
      const hit = rows
        .filter(f => path === f.mp || path.startsWith(f.mp === '/' ? '/' : f.mp + '/'))
        .sort((a, b) => b.mp.length - a.mp.length)[0];
      rows = hit ? [hit] : rows.filter(f => f.mp === '/');
    }

    const pct = (used, total) => (total > 0 ? Math.ceil((used / total) * 100) : 0) + '%';
    const num = v => (human ? humanKiB(v) : String(v));
    const cnt = v => (human ? humanKiB(v) : String(v));

    const head = inode
      ? ['Filesystem', 'Inodes', 'IUsed', 'IFree', 'IUse%', 'Mounted on']
      : ['Filesystem', human ? 'Size' : '1K-blocks', 'Used', 'Avail', 'Use%', 'Mounted on'];
    if (withType) head.splice(1, 0, 'Type');

    const body = rows.map(f => {
      const cells = inode
        ? [f.dev, cnt(f.inodes), cnt(f.iused), cnt(f.inodes - f.iused), pct(f.iused, f.inodes), f.mp]
        : [f.dev, num(f.size), num(f.used), num(f.avail), pct(f.used, f.used + f.avail), f.mp];
      if (withType) cells.splice(1, 0, f.type);
      return cells;
    });

    // จัดคอลัมน์ตามค่าที่กว้างที่สุดจริง ๆ เหมือน df ของจริง
    const width = head.map((h, i) =>
      Math.max(h.length, ...body.map(r => r[i].length)));
    const line = (cells) => cells
      .map((c, i) => (i === 0 ? pad(c, width[0]) : i === cells.length - 1 ? ' ' + c : ' ' + lpad(c, width[i])))
      .join('').replace(/\s+$/, '');
    return [line(head), ...body.map(line)];
  }

  /** lsblk — สร้างจากรายการดิสก์จริงในสถานะ จะได้เห็นดิสก์ก้อนใหม่ที่เพิ่งเสียบเข้าเครื่อง */
  /**
   * LVM ของเครื่องนี้ถูกเก็บสองที่: st.lvm คือของที่ติดมากับเครื่องตั้งแต่ต้น
   * ส่วน st.vgs / st.lvs คือของที่ผู้เรียนสร้างเองใน Lab (ตัวตรวจ task อ่านสองที่นี้แยกกัน)
   * แต่คำสั่งที่ใช้ "ดู" กลับอ่านแค่ st.lvm ผู้เรียนจึงสร้าง LV สำเร็จ
   * แล้วพิมพ์ lvs ดูไม่เห็นของที่เพิ่งสร้าง ซึ่งขัดกับสิ่งที่คำสั่งเพิ่งบอกว่าทำเสร็จแล้ว
   * สองฟังก์ชันนี้รวมทั้งสองคลังให้เป็นภาพเดียวสำหรับการแสดงผล
   */
  const allVgs = () => ({ ...st.lvm.vgs, ...Object.fromEntries(Object.entries(st.vgs || {})
    .map(([k, v]) => [k, { size: v.size, free: v.free, pvs: v.pvs || [] }])) });
  const allLvs = () => ({ ...st.lvm.lvs, ...Object.fromEntries(Object.entries(st.lvs || {})
    .map(([k, v]) => [k, { vg: v.vg, size: v.size, mp: v.mp || mountOf(v.path || `/dev/${v.vg}/${k}`), fs: v.fs }])) });
  /** จุด mount ปัจจุบันของ device หนึ่ง ๆ — ใช้เติมคอลัมน์ MOUNTPOINTS ของ lsblk */
  const mountOf = (dev) => (st.mounts.find(m => m.dev === dev) || {}).mp || '';

  /**
   * ขนาดของไดเรกทอรีหนึ่ง ๆ เป็น KiB
   *
   * เดิม du ตอบได้ทีละหนึ่งบรรทัดจากตารางขนาดที่ตั้งไว้ล่วงหน้า แปลว่าโจทย์
   * "หาว่าโฟลเดอร์ไหนกินพื้นที่มากที่สุด" ตอบได้ก็ต่อเมื่อรู้คำตอบอยู่แล้ว
   * ซึ่งกลับหัวกลับหางกับสิ่งที่ Lab ต้องการฝึก คือการไล่หาเองจากบนลงล่าง
   *
   * ตอนนี้คิดจากไฟล์จริงในระบบไฟล์จำลอง แล้วให้ st.dirSizes เป็นค่าขั้นต่ำทับลงไป
   * (lab ที่อยากให้ /var/log ใหญ่ผิดปกติ ก็ยังกำหนดได้เหมือนเดิม)
   */
  function duKiB(path) {
    const n = node(path);
    if (!n) return 0;
    if (n.t === 'f') return Math.max(4, Math.ceil((n.content || '').length / 1024));
    let total = 4;                                   // ตัวไดเรกทอรีเองกินหนึ่งบล็อก
    for (const k of Object.keys(n.children)) total += duKiB(path.replace(/\/$/, '') + '/' + k);
    return Math.max(total, toKiB(st.dirSizes[norm(path)] || 0));
  }

  /** du — รองรับ -s, -h, -a, --max-depth=N และหลายเป้าหมายพร้อมกัน */
  function duCmd(args) {
    const human = args.includes('-h') || args.includes('--human-readable') || /^-\w*h/.test(args.find(a => /^-\w+$/.test(a)) || '');
    const summary = args.some(a => /^-\w*s/.test(a)) || args.includes('--summarize');
    const all = args.some(a => /^-\w*a/.test(a)) || args.includes('--all');
    const di = args.findIndex(a => a === '-d' || a === '--max-depth');
    const dEq = args.find(a => a.startsWith('--max-depth='));
    const maxDepth = summary ? 0
      : di >= 0 ? parseInt(args[di + 1], 10)
        : dEq ? parseInt(dEq.split('=')[1], 10) : Infinity;

    const targets = args.filter((a, i) => !a.startsWith('-') && !(di >= 0 && i === di + 1));
    const list = (targets.length ? targets : ['.']).map(norm);
    const size = (kib) => (human ? humanKiB(kib) : String(kib));

    const out = [];
    for (const t of list) {
      const n = node(t);
      if (!n) { out.push(E(`du: cannot access '${t}': No such file or directory`)); continue; }
      const walk = (path, depth) => {
        const cur = node(path);
        if (cur && cur.t === 'd' && depth < maxDepth) {
          for (const k of Object.keys(cur.children).sort()) {
            const child = path.replace(/\/$/, '') + '/' + k;
            if (node(child).t === 'd' || all) walk(child, depth + 1);
          }
        }
        out.push(`${lpad(size(duKiB(path)), 7)}\t${path}`);   // du พิมพ์ลูกก่อนแล้วค่อยพิมพ์ตัวเอง
      };
      walk(t, 0);
    }
    return out;
  }

  function lsblkCmd() {
    const rows = [['NAME', 'MAJ:MIN', 'RM', 'SIZE', 'RO', 'TYPE', 'MOUNTPOINTS']];
    const vgs = allVgs(), lvs = allLvs();
    const lvsOf = (dev, indent) => Object.entries(lvs)
      .filter(([, lv]) => vgs[lv.vg] && vgs[lv.vg].pvs.includes(dev))
      .map(([name, lv], i, arr) =>
        [`${indent}${i === arr.length - 1 ? '└─' : '├─'}${lv.vg}-${name}`, '253:' + i, '0', lv.size, '0', 'lvm', lv.mp || '']);
    let major = 0;
    st.disks.forEach((d) => {
      rows.push([d.name, `8:${major}`, '0', d.size, '0', 'disk', '']);
      rows.push(...lvsOf('/dev/' + d.name, ''));
      d.parts.forEach((part, i) => {
        const last = i === d.parts.length - 1;
        rows.push([`${last ? '└─' : '├─'}${part.name}`, `8:${major + i + 1}`, '0', part.size, '0', 'part', part.mp]);
        rows.push(...lvsOf('/dev/' + part.name, last ? '  ' : '│ '));
      });
      major += 16;
    });
    // NAME / MAJ:MIN / TYPE ชิดซ้าย · RM / SIZE / RO ชิดขวา — ตามหน้าตาของ lsblk จริง
    const alignLeft = [true, true, false, false, false, true, true];
    const width = rows[0].map((_, i) => Math.max(...rows.map(r => (r[i] || '').length)));
    return rows.map(r => r
      .map((c, i) => (i === 0 ? pad(c, width[0])
        : ' ' + (alignLeft[i] ? pad(c || '', width[i]) : lpad(c || '', width[i]))))
      .join('').replace(/\s+$/, ''));
  }

  /**
   * ps — สามหน้าตาตาม flag เหมือนของจริง
   *   ps        เห็นเฉพาะ process ของ shell ตัวเอง (คนมักแปลกใจว่าทำไมสั้นจัง)
   *   ps -ef    คอลัมน์แบบ System V (UID PID PPID C STIME TTY TIME CMD)
   *   ps aux    คอลัมน์แบบ BSD (มี %CPU %MEM)
   * เดิมพิมพ์แบบไหนก็ได้ตาราง aux เหมือนกันหมด ซึ่งลบความต่างที่ต้องสอนทิ้งไป
   */
  function ps(args = []) {
    const flags = args.join('');
    const rows = [['1', 'root', '0', 'systemd'], ['640', 'systemd+', '1', '/lib/systemd/systemd-resolved'],
    ['812', 'root', '1', '/usr/sbin/cron -f'], ['1440', 'root', '1', 'sshd: /usr/sbin/sshd -D'],
    ['1466', 'student', '1440', '-bash'], ['1502', 'student', '1466', ('ps ' + args.join(' ')).trim()]];
    Object.entries(st.services).filter(([, x]) => x.active && x.pid).forEach(([k, x]) => {
      if (!rows.some(r => r[0] === String(x.pid))) rows.push([String(x.pid), 'root', '1', `/usr/sbin/${k}`]);
    });
    // process ที่ lab วางไว้ — เช่นตัวที่กิน CPU ในโจทย์ "CPU 100%"
    // ถ้าไม่มีตัวนี้ ผู้เรียนจะเห็นทุกแถวเป็น 0.0 ทั้งที่โจทย์บอกว่าเครื่องแทบไม่ไหวแล้ว
    (st.procs || []).forEach(x => rows.push([String(x.pid), x.user || 'root', String(x.ppid || 1), x.cmd, x.cpu, x.mem]));
    rows.sort((a, b) => +a[0] - +b[0]);

    if (!args.length) {
      // ไม่ใส่ flag = เห็นแค่ของ terminal ตัวเอง
      return ['    PID TTY          TIME CMD',
        ...rows.filter(r => r[1] === 'student')
          .map(r => `${lpad(r[0], 7)} pts/0    00:00:00 ${r[3].replace(/^-/, '')}`)];
    }
    if (/e/.test(flags) && /f/.test(flags)) {
      return ['UID          PID    PPID  C STIME TTY          TIME CMD',
        ...rows.map(r => `${pad(r[1], 10)} ${lpad(r[0], 6)} ${lpad(r[2], 7)} ${lpad(Math.round(r[4] || 0), 2)} 08:55 ${r[1] === 'student' ? 'pts/0   ' : '?       '} 00:00:00 ${r[3]}`)];
    }
    const cpu = (r) => (r[4] === undefined ? '0.0' : Number(r[4]).toFixed(1));
    const mem = (r) => (r[5] === undefined ? (r[2] === '0' ? '0.4' : '0.6') : Number(r[5]).toFixed(1));
    return ['USER       PID %CPU %MEM    VSZ   RSS TTY      STAT START   TIME COMMAND',
      ...rows.map(r => `${pad(r[1], 10)} ${lpad(r[0], 4)} ${lpad(cpu(r), 4)} ${lpad(mem(r), 4)} ${lpad(16820, 6)} ${lpad(9280, 5)} ${r[1] === 'student' ? 'pts/0   ' : '?       '} ${r[4] ? 'R' : 'S'}s   08:55   ${r[4] ? '9:41' : '0:00'} ${r[3]}`)];
  }

  function useradd(args) {
    const name = args.filter(a => !a.startsWith('-') && !['-m', '-s', '-G', '-g', '-u'].includes(a)).pop();
    if (!name) return [E('useradd: ต้องระบุชื่อผู้ใช้')];
    if (st.users[name]) return [E(`useradd: user '${name}' already exists`)];
    const gi = args.indexOf('-G');
    const si = args.indexOf('-s');
    const uid = 1000 + Object.keys(st.users).length;
    st.users[name] = { uid, home: `/home/${name}`, shell: si > 0 ? args[si + 1] : '/bin/bash', groups: [name, ...(gi > 0 ? args[gi + 1].split(',') : [])] };
    const p = node('/home');
    if (args.includes('-m')) p.children[name] = dir({}, '755', name);
    const pw = node('/etc/passwd');
    pw.content += `${name}:x:${uid}:${uid}::/home/${name}:${st.users[name].shell}\n`;
    return [];
  }

  function chmod(args) {
    const [m, ...t] = args.filter(a => !a.startsWith('-'));
    if (!m || !t.length) return [E('chmod: missing operand')];
    const out = [];
    t.forEach(p => {
      const n = node(p);
      if (!n) { out.push(E(`chmod: cannot access '${p}': No such file or directory`)); return; }
      if (/^\d{3,4}$/.test(m)) n.mode = m.slice(-3);
      else if (/^[ugoa]*[+-][rwx]+$/.test(m)) {
        const add = m.includes('+');
        const bits = { r: 4, w: 2, x: 1 };
        const delta = m.split(/[+-]/)[1].split('').reduce((s, c) => s + (bits[c] || 0), 0);
        const who = m.split(/[+-]/)[0] || 'a';
        n.mode = n.mode.split('').map((d, i) => {
          const key = ['u', 'g', 'o'][i];
          if (who !== 'a' && !who.includes(key)) return d;
          return String(add ? (+d | delta) : (+d & ~delta));
        }).join('');
      } else out.push(E(`chmod: invalid mode: '${m}'`));
    });
    return out;
  }

  function grep(args, stdin) {
    const flags = args.filter(a => a.startsWith('-')).join('');
    const rest = args.filter(a => !a.startsWith('-'));
    const pat = (rest[0] || '').replace(/^["']|["']$/g, '');
    const files = rest.slice(1);
    // -F = หาแบบข้อความตรง ๆ ไม่ใช่ regex · ไม่มีตัวนี้ "../" จะกลายเป็น "อักขระอะไรก็ได้สองตัวแล้วตามด้วย /"
    // ซึ่งแมตช์แทบทุกบรรทัด ทำให้โจทย์ "หาร่องรอย directory traversal" ได้ผลลวง
    const esc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const body = flags.includes('F') ? esc(pat) : pat;
    const whole = flags.includes('w') ? `\\b(?:${body})\\b` : body;
    let re;
    try { re = new RegExp(whole, flags.includes('i') ? 'i' : ''); }
    catch { re = new RegExp(esc(pat), flags.includes('i') ? 'i' : ''); }
    const scan = (lines, tag) => {
      const hit = lines.filter(l => re.test(l) !== flags.includes('v'));
      if (flags.includes('c')) return [files.length > 1 ? `${tag}:${hit.length}` : String(hit.length)];
      return hit.map((l) => {
        const n = flags.includes('n') ? `${lines.indexOf(l) + 1}:` : '';
        return files.length > 1 ? `${tag}:${n}${l}` : `${n}${l}`;
      });
    };
    if (!files.length) return stdin ? scan(stdin, '') : [E('grep: ต้องระบุไฟล์ หรือใช้กับ pipe')];
    const out = [];
    const recursive = flags.includes('r') || flags.includes('R');
    /** ไล่ทุกไฟล์ในไดเรกทอรี — ใช้กับ grep -r */
    const walk = (n, path, acc) => {
      if (n.t === 'f') { acc.push([path, n]); return acc; }
      Object.entries(n.children || {}).forEach(([k, v]) => walk(v, `${path}/${k}`, acc));
      return acc;
    };
    files.forEach(f => {
      const n = node(f);
      if (!n) { out.push(E(`grep: ${f}: No such file or directory`)); return; }
      if (n.t === 'd') {
        if (!recursive) { out.push(E(`grep: ${f}: Is a directory`)); return; }
        walk(n, f.replace(/\/$/, ''), []).forEach(([p, fn]) =>
          fn.content.replace(/\n$/, '').split('\n')
            .filter(l => re.test(l) !== flags.includes('v'))
            .forEach(l => out.push(`${p}:${l}`)));
        return;
      }
      out.push(...scan(n.content.replace(/\n$/, '').split('\n'), f));
    });
    return out;   // -c นับให้ตั้งแต่ใน scan() แล้ว (นับต่อไฟล์ เหมือน grep จริง)
  }

  function findCmd(args) {
    const start = args[0] && !args[0].startsWith('-') ? args[0] : '.';
    const ni = args.indexOf('-name');
    const ti = args.indexOf('-type');
    const patt = ni > 0 ? args[ni + 1].replace(/^["']|["']$/g, '') : null;
    const re = patt ? new RegExp('^' + patt.replace(/\./g, '\\.').replace(/\*/g, '.*') + '$') : null;
    const want = ti > 0 ? args[ti + 1] : null;
    const out = [];
    const walk = (n, p) => {
      const base = p.split('/').pop() || '/';
      const typeOk = !want || (want === 'd' ? n.t === 'd' : n.t === 'f');
      if ((!re || re.test(base)) && typeOk) out.push(p);
      if (n.t === 'd') Object.entries(n.children).forEach(([k, c]) => walk(c, (p === '/' ? '' : p) + '/' + k));
    };
    const root = node(start);
    if (!root) return [E(`find: '${start}': No such file or directory`)];
    walk(root, norm(start));
    return out.length ? out : [];
  }

  function ufwCmd(args) {
    const a = args.map(x => x.toLowerCase());
    if (a[0] === 'status') {
      if (!st.ufw.active) return ['Status: inactive'];
      const out = [OK('Status: active')];
      // verbose เพิ่มสองบรรทัดที่สำคัญกว่าตัวกฎเสียอีก — นโยบายตั้งต้นและการเก็บ log
      if (a[1] === 'verbose') out.push('Logging: on (low)',
        'Default: deny (incoming), allow (outgoing), disabled (routed)', 'New profiles: skip');
      out.push('', 'To                         Action      From', '--                         ------      ----');
      st.ufw.rules.forEach(r => out.push(`${pad(r.to, 26)} ${pad(r.action.toUpperCase(), 11)} ${r.from}`));
      return out;
    }
    if (a[0] === 'enable') { st.ufw.active = true; return ['Firewall is active and enabled on system startup']; }
    if (a[0] === 'disable') { st.ufw.active = false; return ['Firewall stopped and disabled on system startup']; }
    if (a[0] === 'allow' || a[0] === 'deny') {
      st.ufw.rules.push({ to: args[1], action: a[0], from: 'Anywhere' });
      return ['Rule added'];
    }
    if (a[0] === 'default') return [`Default ${a[1]} policy changed to '${a[1]}'`];
    return [E('ufw: unknown command')];
  }

  // ---------- ซ็อกเก็ต: แหล่งข้อมูลเดียวที่ ss กับ netstat ใช้ร่วมกัน ----------
  /**
   * รายการซ็อกเก็ตของเครื่องตามบริการที่เปิดอยู่จริงใน st.services
   *
   * เดิม ss กับ netstat พ่นข้อความตายตัวชุดเดียวกัน ใส่ flag อะไรไปก็ได้ผลเท่ากัน
   * ผู้เรียนจึงเห็น ss -tuln, ss -tan, ss -tulpn ออกมาเหมือนกันหมด
   * ทั้งที่ของจริงต่างกันทุกตัว และนั่นคือสิ่งที่ Lab ตั้งใจจะสอน
   */
  function sockets() {
    const ip = st.ifaces.ens33?.ip || '192.168.10.20';
    const list = [];
    const add = (o) => list.push({ rq: 0, sq: 0, pport: '*', ...o });

    if (st.services.sshd.active) {
      const pid = st.services.sshd.pid;
      add({ netid: 'tcp', v: 4, state: 'LISTEN', sq: 128, lip: '0.0.0.0', lport: 22, pip: '0.0.0.0', pid, prog: 'sshd', fd: 3 });
      add({ netid: 'tcp', v: 6, state: 'LISTEN', sq: 128, lip: '::', lport: 22, pip: '::', pid, prog: 'sshd', fd: 4 });
      // เซสชันที่ผู้เรียนกำลังนั่งอยู่ — ตรงกับ banner "Last login ... from 192.168.10.55"
      add({ netid: 'tcp', v: 4, state: 'ESTAB', lip: ip, lport: 22, pip: '192.168.10.55', pport: 54021, pid, prog: 'sshd', fd: 5 });
    }
    if (st.services.nginx.active) {
      const pid = st.services.nginx.pid;
      add({ netid: 'tcp', v: 4, state: 'LISTEN', sq: 511, lip: '0.0.0.0', lport: 80, pip: '0.0.0.0', pid, prog: 'nginx', fd: 6 });
      add({ netid: 'tcp', v: 6, state: 'LISTEN', sq: 511, lip: '::', lport: 80, pip: '::', pid, prog: 'nginx', fd: 7 });
    }
    if (st.services['systemd-resolved'].active) {
      const pid = st.services['systemd-resolved'].pid;
      add({ netid: 'udp', v: 4, state: 'UNCONN', lip: '127.0.0.53', lport: 53, pip: '0.0.0.0', pid, prog: 'systemd-resolve', fd: 12 });
      add({ netid: 'tcp', v: 4, state: 'LISTEN', sq: 4096, lip: '127.0.0.53', lport: 53, pip: '0.0.0.0', pid, prog: 'systemd-resolve', fd: 13 });
    }
    if (st.services.chronyd.active) {
      const pid = st.services.chronyd.pid;
      add({ netid: 'udp', v: 4, state: 'UNCONN', lip: '127.0.0.1', lport: 323, pip: '0.0.0.0', pid, prog: 'chronyd', fd: 5 });
      add({ netid: 'udp', v: 6, state: 'UNCONN', lip: '::1', lport: 323, pip: '::', pid, prog: 'chronyd', fd: 6 });
    }
    return list;
  }

  /**
   * free — ตัวเลขชุดเดียวกัน แต่หน่วยเปลี่ยนตาม flag
   * ค่าเริ่มต้นของจริงคือ KiB ล้วน ๆ ซึ่งเป็นเหตุผลที่ทุกคนติดนิสัยพิมพ์ -h
   */
  function freeCmd(args) {
    const f = args.join('');
    const KiB = { total: 4005672, used: 831488, free: 1996148, shared: 12544, cache: 1178036, avail: 2936124 };
    const SW = { total: 2097148, used: 0, free: 2097148 };
    const h = (k) => (k === 0 ? '0B' : k >= 1024 ** 2 ? (k / 1024 ** 2).toFixed(1) + 'Gi' : Math.round(k / 1024) + 'Mi');
    const m = (k) => String(Math.round(k / 1024));
    const fmt = f.includes('h') ? h : f.includes('m') ? m : (k) => String(k);
    const row = (name, v) => name + v.map(x => lpad(fmt(x), 12)).join('');
    return ['              ' + ['total', 'used', 'free', 'shared', 'buff/cache', 'available'].map(x => lpad(x, 12)).join(''),
      row(pad('Mem:', 14), [KiB.total, KiB.used, KiB.free, KiB.shared, KiB.cache, KiB.avail]),
      row(pad('Swap:', 14), [SW.total, SW.used, SW.free])];
  }

  /** ชื่อบริการตามพอร์ต — ใช้ตอนไม่ได้สั่ง -n (ของจริงจะแปลงให้) */
  const PORT_NAME = { 22: 'ssh', 25: 'smtp', 53: 'domain', 80: 'http', 123: 'ntp', 443: 'https', 3306: 'mysql', 8080: 'http-alt' };
  const portText = (port, numeric) => (numeric || port === '*' ? String(port) : (PORT_NAME[port] || String(port)));

  /**
   * แยก flag ของ ss / netstat — รองรับทั้งแบบรวมกลุ่ม (-tulpn) และแบบยาว (--listening)
   * คืนฟังก์ชัน has(ตัวอักษรสั้น, ชื่อยาว) ไว้ถามทีละตัว
   */
  function flagReader(args) {
    const long = args.filter(a => a.startsWith('--')).map(a => a.slice(2).toLowerCase());
    const short = args.filter(a => /^-[a-zA-Z0-9]+$/.test(a)).join('');
    return (ch, name) => short.includes(ch) || (!!name && long.includes(name));
  }

  /** กรองซ็อกเก็ตตาม flag ที่สั่งมา — ใช้ร่วมกันทั้ง ss และ netstat */
  function filterSockets(has) {
    const tcp = has('t', 'tcp'), udp = has('u', 'udp');
    const listening = has('l', 'listening'), all = has('a', 'all');
    const only4 = has('4', 'ipv4'), only6 = has('6', 'ipv6');
    return sockets().filter((k) => {
      if (tcp !== udp && k.netid !== (tcp ? 'tcp' : 'udp')) return false;
      if (only4 !== only6 && k.v !== (only4 ? 4 : 6)) return false;
      const isListen = k.state === 'LISTEN' || k.state === 'UNCONN';
      // ไม่ใส่ -l และไม่ใส่ -a = เห็นเฉพาะที่เชื่อมต่ออยู่จริง ซึ่งเป็นค่าเริ่มต้นของทั้งคู่
      if (!all && listening !== isListen) return false;
      return true;
    });
  }

  /** ss — จัดคอลัมน์แบบ iproute2 */
  function ssCmd(args) {
    const has = flagReader(args);
    const numeric = has('n', 'numeric'), proc = has('p', 'processes');
    const tcp = has('t', 'tcp'), udp = has('u', 'udp');
    // ของจริงตัดคอลัมน์ Netid ทิ้งเมื่อเลือกโปรโตคอลเดียว เพราะรู้อยู่แล้วว่าเป็นอะไร
    const showNetid = tcp === udp;
    const addr = (ipv, ip, port) => `${ipv === 6 ? `[${ip}]` : ip}:${portText(port, numeric)}`;
    const row = (c) => [showNetid ? pad(c[0], 6) : null, pad(c[1], 7), lpad(c[2], 6), lpad(c[3], 6),
      ' ' + pad(c[4], 22), pad(c[5], 22), c[6]].filter(x => x !== null).join(' ').trimEnd();

    const out = [H(row(['Netid', 'State', 'Recv-Q', 'Send-Q', 'Local Address:Port', 'Peer Address:Port', 'Process']))];
    for (const k of filterSockets(has)) {
      out.push(row([k.netid, k.state, k.rq, k.sq, addr(k.v, k.lip, k.lport), addr(k.v, k.pip, k.pport),
        proc ? `users:(("${k.prog}",pid=${k.pid},fd=${k.fd}))` : '']));
    }
    return out;
  }

  // ---------- DNS จำลอง ----------
  /**
   * โซนของโดเมนที่ Lab ใช้ — ตอบตาม "ชนิดเรคคอร์ด" ที่ถามจริง
   *
   * เดิม dig ตอบ A record เสมอ ไม่ว่าจะสั่ง dig MX หรือ dig AAAA ก็ได้บรรทัดเดิม
   * ซึ่งขัดกับโจทย์ของ Lab ที่ให้ "ถาม MX เพื่อดูว่าเมลไปที่ไหน" โดยตรง
   */
  const ZONES = {
    'example.com': {
      A: ['93.184.216.34'],
      AAAA: ['2606:2800:220:1:248:1893:25c8:1946'],
      MX: ['10 mail1.example.com.', '20 mail2.example.com.'],
      NS: ['a.iana-servers.net.', 'b.iana-servers.net.'],
      TXT: ['"v=spf1 -all"'],
      SOA: ['ns.icann.org. noc.dns.icann.org. 2026083101 7200 3600 1209600 3600'],
    },
    'example.co.th': {
      A: ['203.150.20.10'],
      AAAA: ['2403:6200:88a0::10'],
      MX: ['10 mail.example.co.th.'],
      NS: ['ns1.example.co.th.', 'ns2.example.co.th.'],
      TXT: ['"v=spf1 include:_spf.example.co.th ~all"'],
      SOA: ['ns1.example.co.th. hostmaster.example.co.th. 2026083101 7200 3600 1209600 3600'],
    },
  };

  /** เรคคอร์ดของชื่อ+ชนิดที่ถาม — ชื่อที่ไม่รู้จักถือว่าไม่มีในโลกนี้ (NXDOMAIN) */
  function dnsLookup(name, type) {
    const n = String(name).replace(/\.$/, '').toLowerCase();
    const t = String(type).toUpperCase();
    const zone = ZONES[n];
    // www.<โดเมน> เป็น CNAME ชี้กลับโดเมนหลัก เหมือนที่เว็บจริงส่วนใหญ่ตั้งกัน
    const base = n.startsWith('www.') ? ZONES[n.slice(4)] : null;
    if (base && (t === 'A' || t === 'AAAA' || t === 'CNAME')) {
      const apex = n.slice(4);
      return t === 'CNAME' ? { ok: true, ttl: 300, data: [`${apex}.`] }
        : { ok: true, ttl: 300, cname: `${apex}.`, data: base[t] || [] };
    }
    if (!zone && !base) return { ok: false };
    const z = zone || base;
    return { ok: true, ttl: t === 'SOA' ? 3600 : 300, data: z[t] || [] };
  }

  const DIG_TYPES = ['a', 'aaaa', 'mx', 'ns', 'txt', 'cname', 'soa', 'ptr', 'srv', 'any'];

  /** dig — เคารพทั้งชนิดเรคคอร์ด, @server และ +short */
  function digCmd(args) {
    const at = args.find(a => a.startsWith('@'));
    const server = at ? at.slice(1) : '127.0.0.53';
    const plus = args.filter(a => a.startsWith('+')).map(a => a.slice(1).toLowerCase());
    const ti = args.findIndex(a => a === '-t');
    const rest = args.filter(a => !a.startsWith('-') && !a.startsWith('@') && !a.startsWith('+'));

    let type = 'A', name = null;
    for (const r of rest) {
      if (DIG_TYPES.includes(r.toLowerCase())) type = r.toUpperCase();
      else if (!name) name = r;
    }
    if (ti >= 0 && args[ti + 1]) type = args[ti + 1].toUpperCase();
    if (!name) return [E(';; ต้องระบุชื่อโดเมน เช่น dig example.com MX')];

    const r = dnsLookup(name, type);
    const short = plus.includes('short');
    const answers = r.ok ? r.data : [];

    if (short) return answers.length ? answers : [D('(ไม่มีเรคคอร์ดชนิดนี้)')];

    const out = [D(`; <<>> DiG 9.18.18 <<>> ${at ? at + ' ' : ''}${name}${type === 'A' ? '' : ' ' + type}`),
      D(';; global options: +cmd'),
      D(';; Got answer:'),
      D(`;; ->>HEADER<<- opcode: QUERY, status: ${r.ok ? 'NOERROR' : 'NXDOMAIN'}, id: 41107`),
      '',
      ';; QUESTION SECTION:', `;${name}.\t\t\tIN\t${type}`, ''];

    if (!r.ok) out.push(D(';; ไม่มีโดเมนนี้ในระบบ DNS'));
    else if (!answers.length) out.push(D(`;; ไม่มีเรคคอร์ดชนิด ${type} ของ ${name}`));
    else {
      out.push(H(';; ANSWER SECTION:'));
      if (r.cname) out.push(`${name}.\t\t${r.ttl}\tIN\tCNAME\t${r.cname}`);
      answers.forEach(a => out.push(`${r.cname ? r.cname.replace(/\.$/, '') : name}.\t\t${r.ttl}\tIN\t${type}\t${a}`));
    }
    out.push('', D(`;; Query time: ${at ? 24 : 12} msec`), D(`;; SERVER: ${server}#53(${server}) (UDP)`),
      D(`;; MSG SIZE  rcvd: ${60 + answers.join('').length}`));
    return out;
  }

  /** nslookup — หน้าตาคนละแบบกับ dig แต่ถามเรื่องเดียวกัน */
  function nslookupCmd(args) {
    const ti = args.findIndex(a => /^-(type|querytype|q)=?/.test(a));
    let type = 'A';
    const flat = args.find(a => /^-(type|querytype|q)=/.test(a));
    if (flat) type = flat.split('=')[1].toUpperCase();
    else if (ti >= 0 && args[ti + 1]) type = args[ti + 1].toUpperCase();
    const rest = args.filter(a => !a.startsWith('-'));
    const name = rest[0];
    const server = rest[1] || '127.0.0.53';
    if (!name) return [E('nslookup: ต้องระบุชื่อโดเมน เช่น nslookup example.com')];

    const r = dnsLookup(name, type);
    const out = [`Server:\t\t${server}`, `Address:\t${server}#53`, ''];
    if (!r.ok) return out.concat([D('** server can\'t find ' + name + ': NXDOMAIN')]);
    if (!r.data.length) return out.concat([D(`*** ไม่มีเรคคอร์ดชนิด ${type} ของ ${name}`)]);
    out.push(D('Non-authoritative answer:'));
    if (r.cname) out.push(`${name}\tcanonical name = ${r.cname}`);
    for (const d of r.data) {
      if (type === 'A') out.push(`Name:\t${name}`, `Address: ${d}`);
      else if (type === 'AAAA') out.push(`Name:\t${name}`, `Address: ${d}`);
      else if (type === 'MX') out.push(`${name}\tmail exchanger = ${d.replace(' ', ' ')}`);
      else if (type === 'NS') out.push(`${name}\tnameserver = ${d}`);
      else if (type === 'TXT') out.push(`${name}\ttext = ${d}`);
      else out.push(`${name}\t${type} = ${d}`);
    }
    return out;
  }

  /** host — บรรทัดเดียวจบ เหมาะกับการเช็คเร็ว ๆ */
  function hostCmd(args) {
    const ti = args.indexOf('-t');
    const type = ti >= 0 && args[ti + 1] ? args[ti + 1].toUpperCase() : 'A';
    const name = args.filter(a => !a.startsWith('-'))[ti >= 0 ? 1 : 0];
    if (!name) return [E('host: ต้องระบุชื่อโดเมน เช่น host example.com')];
    const r = dnsLookup(name, type);
    if (!r.ok) return [D(`Host ${name} not found: 3(NXDOMAIN)`)];
    if (!r.data.length) return [D(`${name} has no ${type} record`)];
    const label = { A: 'has address', AAAA: 'has IPv6 address', MX: 'mail is handled by',
      NS: 'name server', TXT: 'descriptive text', CNAME: 'is an alias for' }[type] || `${type} record`;
    const out = [];
    if (r.cname) out.push(`${name} is an alias for ${r.cname}`);
    r.data.forEach(d => out.push(`${r.cname ? r.cname.replace(/\.$/, '') : name} ${label} ${d}`));
    return out;
  }

  // ---------- เครื่องอื่นในวง: ใช้ร่วมกันระหว่าง nmap กับ curl ----------
  /**
   * เครื่องที่มีอยู่จริงในวงของ Lab — อิงข้อมูลที่โผล่ในที่อื่นของ emulator อยู่แล้ว
   * (.55 คือเครื่องที่ ssh เข้ามาตาม banner · .60 คือ client ใน access.log ของ nginx)
   * เพื่อให้ nmap -sn เห็นภาพเดียวกับ log และ tcpdump ไม่ใช่ตัวเลขลอย ๆ
   */
  function netHosts() {
    const ip = st.ifaces.ens33?.ip || '192.168.10.20';
    // พอร์ตของเครื่องเราเอง = ที่ฟังอยู่จริง และต้องไม่ใช่ที่ผูกกับ loopback
    // เพราะมองจากเครื่องอื่นในวงจะไม่เห็นพอร์ตที่ bind 127.0.0.x
    const SELF_VER = { 22: 'OpenSSH 8.9p1 Ubuntu 3ubuntu0.4', 80: 'nginx 1.24.0' };
    const mine = sockets()
      .filter(k => k.netid === 'tcp' && k.v === 4 && k.state === 'LISTEN' && !k.lip.startsWith('127.'))
      .map(k => [k.lport, PORT_NAME[k.lport] || 'unknown', SELF_VER[k.lport] || '']);
    return [
      { ip: st.gateway, name: '_gateway', ports: [[22, 'ssh', 'Dropbear sshd 2022.82'], [80, 'http', 'lighttpd 1.4.59'], [443, 'https', 'lighttpd 1.4.59']] },
      { ip, name: 'srv01', self: true, ports: mine },
      { ip: '192.168.10.55', name: 'admin-pc', ports: [[135, 'msrpc', 'Microsoft Windows RPC'], [445, 'microsoft-ds', 'Windows 10 microsoft-ds']] },
      { ip: '192.168.10.60', name: 'client60', ports: [[22, 'ssh', 'OpenSSH 8.9p1 Ubuntu 3ubuntu0.4']] },
    ];
  }

  /** nmap — เคารพ -sn (สำรวจว่าใครออนไลน์) / -sV (ถามเวอร์ชัน) / -p (เลือกพอร์ต) */
  function nmapCmd(args) {
    const has = flagReader(args);
    const sweep = args.some(a => /^-sn$/i.test(a) || /^-sP$/i.test(a));
    const ver = args.some(a => /^-s[VA]$/i.test(a) || a === '-A');
    const osDetect = args.some(a => a === '-O' || a === '-A');
    const pi = args.findIndex(a => a === '-p' || /^-p./.test(a));
    const pArg = pi >= 0 ? (args[pi] === '-p' ? args[pi + 1] : args[pi].slice(2)) : null;
    const wanted = pArg && pArg !== '-' ? pArg.split(',').map(x => parseInt(x, 10)).filter(Boolean) : null;
    const target = args.find(a => !a.startsWith('-') && a !== pArg);
    if (!target) return [E('Nmap: ต้องระบุเป้าหมาย เช่น nmap 192.168.10.0/24')];

    const all = netHosts();
    let scope = [], total = 1;
    const cidr = target.match(/^(\d+\.\d+\.\d+)\.\d+\/(\d+)$/);
    if (cidr && +cidr[2] <= 24) {
      scope = all.filter(h => h.ip && h.ip.startsWith(cidr[1] + '.'));
      total = 2 ** (32 - +cidr[2]);
    } else {
      // ชื่อโดเมนต้องถาม DNS ก่อน เหมือน nmap ของจริง
      const byName = /^[a-z]/i.test(target) ? (dnsLookup(target, 'A').data || [])[0] : target;
      const ipTarget = target === 'localhost' ? '127.0.0.1' : byName;
      const found = all.find(h => h.ip === ipTarget);
      const myNet = (st.ifaces.ens33?.ip || '').split('.').slice(0, 3).join('.');
      if (found) scope = [{ ...found, shown: target }];
      // IP ในวงเดียวกันที่ไม่มีเครื่องอยู่จริง ต้องเงียบ ไม่ใช่ตอบว่าเปิดเว็บอยู่
      else if (ipTarget && ipTarget.startsWith(myNet + '.')) scope = [];
      else if (ipTarget) scope = [{ ip: ipTarget, shown: target, name: '', external: true,
        ports: [[80, 'http', 'nginx'], [443, 'https', 'nginx']] }];
      else return [D(`Failed to resolve "${target}".`), 'WARNING: No targets were specified, so 0 hosts scanned.'];
    }

    const out = [D('Starting Nmap 7.94 ( https://nmap.org ) at 2026-08-21 09:41 +07')];
    if (!scope.length) {
      out.push('', D('Note: Host seems down. If it is really up, but blocking our ping probes, try -Pn'));
      out.push(D(`Nmap done: ${total} IP address${total > 1 ? 'es' : ''} (0 hosts up) scanned in 2.05 seconds`));
      return out;
    }

    for (const h of scope) {
      const label = h.shown && h.shown !== h.ip ? `${h.shown} (${h.ip})` : (h.name && !h.self ? `${h.name} (${h.ip})` : h.ip);
      out.push(H(`Nmap scan report for ${label}`));
      out.push(h.self ? 'Host is up.' : `Host is up (0.000${40 + (parseInt(h.ip.split('.')[3], 10) % 50)}s latency).`);
      if (sweep) { out.push(''); continue; }

      const open = (h.ports || []).filter(pp => !wanted || wanted.includes(pp[0]));
      // พอร์ตที่สั่งสแกนเองแต่ไม่ได้เปิด ต้องรายงานว่า closed ให้เห็นกับตา
      // ไม่ใช่เงียบหายไป เพราะ "ปิดอยู่" คือคำตอบที่ผู้เรียนกำลังตามหา
      const closed = (wanted || []).filter(x => !open.some(pp => pp[0] === x))
        .map(x => [x, PORT_NAME[x] || 'unknown', '', true]);
      const ports = [...open, ...closed].sort((a, b) => a[0] - b[0]);
      out.push('');
      if (!ports.length) {
        out.push(D(`All 1000 scanned ports on ${h.ip} are in ignored states.`));
      } else {
        out.push(H(`PORT     STATE  SERVICE${ver ? '      VERSION' : ''}`));
        ports.forEach(([pt, sv, vr, shut]) => out.push(
          `${pad(pt + '/tcp', 8)} ${shut ? 'closed' : 'open  '} ${ver ? pad(sv, 12) + ' ' + vr : sv}`.trimEnd()));
      }
      if (osDetect) out.push('', h.self || h.name === 'client60' ? 'OS details: Linux 5.15 - 5.19'
        : h.name === 'admin-pc' ? 'OS details: Microsoft Windows 10 1909 - 21H1' : 'OS details: Linux 4.x (embedded)');
      out.push('');
    }
    const up = scope.length;
    out.push(D(`Nmap done: ${total} IP address${total > 1 ? 'es' : ''} (${up} host${up > 1 ? 's' : ''} up) scanned in ${(1.2 + up * 0.4).toFixed(2)} seconds`));
    return out;
  }

  /** curl — ดูปลายทางจริงจาก URL ไม่ใช่ตอบ 200 ให้ทุกอย่าง */
  function curlCmd(args) {
    const url = args.filter(a => !a.startsWith('-'))[0];
    if (!url) return [E("curl: try 'curl --help' for more information")];
    const headOnly = args.includes('-I') || args.includes('--head');
    const m = String(url).match(/^(?:(https?):\/\/)?([^/:]+)(?::(\d+))?(\/\S*)?$/i);
    if (!m) return [E(`curl: (3) URL rejected: ${url}`)];
    const [, scheme0, hostRaw, portRaw, path] = m;
    const scheme = (scheme0 || 'http').toLowerCase();
    const port = portRaw ? +portRaw : (scheme === 'https' ? 443 : 80);
    const host = hostRaw.toLowerCase();

    const localIps = ['127.0.0.1', 'localhost', ...Object.values(st.ifaces).map(i => i.ip)];
    if (localIps.includes(host)) {
      if (!st.services.nginx.active) {
        return [D(`*   Trying ${host === 'localhost' ? '127.0.0.1' : host}:${port}...`),
          E(`curl: (7) Failed to connect to ${host} port ${port}: Connection refused`)];
      }
      return headOnly
        ? [H('HTTP/1.1 200 OK'), 'Server: nginx/1.24.0', 'Content-Type: text/html', 'Content-Length: 21', '']
        : ['<h1>It works!</h1>'];
    }

    // โดเมนข้างนอกต้องแปลงชื่อให้ได้ก่อน ไม่งั้น curl ตายตั้งแต่ขั้น DNS
    const ipv4 = /^\d+\.\d+\.\d+\.\d+$/.test(host) ? host : (dnsLookup(host, 'A').data || [])[0];
    if (!ipv4) return [E(`curl: (6) Could not resolve host: ${host}`)];

    const h2 = scheme === 'https';
    const head = h2
      ? [H('HTTP/2 200'), 'content-type: text/html; charset=UTF-8', 'server: ECAcc (dcb/7F3B)',
        'cache-control: max-age=604800', 'content-length: 1256', '']
      : [H('HTTP/1.1 200 OK'), 'Content-Type: text/html; charset=UTF-8', 'Server: ECAcc (dcb/7F3B)',
        'Content-Length: 1256', ''];
    if (headOnly) return head;
    return ['<!doctype html>', '<html>', '<head><title>Example Domain</title></head>',
      '<body>', `<h1>Example Domain</h1>`,
      `<p>${path && path !== '/' ? 'หน้านี้คือ ' + path + ' ของ ' : ''}${host} (${ipv4})</p>`,
      '</body>', '</html>'];
  }

  /** netstat — คนละหน้าตากับ ss ทั้งหัวตารางและลำดับคอลัมน์ */
  function netstatCmd(args) {
    const has = flagReader(args);
    const numeric = has('n', 'numeric'), proc = has('p', 'program');
    const listening = has('l', 'listening'), all = has('a', 'all');
    const title = all ? '(servers and established)' : listening ? '(only servers)' : '(w/o servers)';
    const addr = (ipv, ip, port) => `${ip}:${portText(port, numeric)}`;
    const row = (c) => [pad(c[0], 5), lpad(c[1], 6), lpad(c[2], 6), ' ' + pad(c[3], 23), pad(c[4], 23), pad(c[5], 11), c[6]]
      .join(' ').trimEnd();

    const out = [`Active Internet connections ${title}`,
      H(row(['Proto', 'Recv-Q', 'Send-Q', 'Local Address', 'Foreign Address', 'State', proc ? 'PID/Program name' : '']))];
    for (const k of filterSockets(has)) {
      out.push(row([k.netid + (k.v === 6 ? '6' : ''), k.rq, k.sq,
        addr(k.v, k.lip, k.lport), addr(k.v, k.pip, k.pport),
        k.netid === 'udp' ? '' : (k.state === 'ESTAB' ? 'ESTABLISHED' : k.state), proc ? `${k.pid}/${k.prog}` : '']));
    }
    return out;
  }

  // ---------- dispatcher ----------
  /** รันไฟล์สคริปต์ทีละบรรทัดผ่าน shell ตัวเดียวกัน — รองรับ #! และคอมเมนต์ */
  function runScript(file) {
    const n = node(norm(file));
    if (!n) return [E(`bash: ${file}: No such file or directory`)];
    if (n.t === 'd') return [E(`bash: ${file}: Is a directory`)];
    const lines = String(n.content || '').split('\n')
      .map(l => l.trim()).filter(l => l && !l.startsWith('#'));
    if (!lines.length) return [];
    st.scriptRuns.push(norm(file));
    const out = [];
    for (const l of lines) {
      const r = runOne(l, null) || [];
      r.forEach(x => out.push(x));
    }
    return out;
  }

  /**
   * ขยาย * และ ? ในชื่อไฟล์แบบที่ shell ทำให้ก่อนส่งถึงคำสั่ง
   *
   * ของจริง du -sh /var/log/* คือ shell หาไฟล์ให้ก่อน แล้วส่งรายชื่อจริงเข้า du
   * ที่นี่ไม่เคยขยายให้ คำสั่งจึงได้สตริง "/var/log/*" ไปตรง ๆ แล้วตอบว่าไม่มีไฟล์นี้
   * ทั้งที่เป็นรูปแบบที่คนพิมพ์กันทุกวัน
   *
   * ไม่เจอสักอันก็คืนคำเดิมไป เหมือน bash ที่ไม่ได้เปิด nullglob
   */
  function expandGlobs(tokens) {
    const out = [];
    for (const tok of tokens) {
      if (!/[*?]/.test(tok) || tok.startsWith('-')) { out.push(tok); continue; }
      const full = norm(tok);
      const cut = full.lastIndexOf('/');
      const dir = cut <= 0 ? '/' : full.slice(0, cut);
      const pat = full.slice(cut + 1);
      const parent = node(dir);
      if (!parent || parent.t !== 'd' || /[*?]/.test(dir)) { out.push(tok); continue; }
      const re = new RegExp('^' + pat.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]') + '$');
      const hits = Object.keys(parent.children).filter(k => re.test(k) && !(k.startsWith('.') && !pat.startsWith('.'))).sort();
      if (!hits.length) { out.push(tok); continue; }
      // คืนรูปแบบเดิมที่ผู้ใช้พิมพ์ (relative ก็ยัง relative) เพื่อให้ผลลัพธ์อ่านแล้วตรงกับที่พิมพ์
      const prefix = tok.slice(0, tok.lastIndexOf('/') + 1);
      hits.forEach(k => out.push(prefix + k));
    }
    return out;
  }

  /**
   * คำสั่งที่ต้องเป็น root — พิมพ์โดยไม่มี sudo ต้องโดนปฏิเสธเหมือนเครื่องจริง
   *
   * เดิมทำได้หมดทุกอย่างโดยไม่ต้องมี sudo: start service, แก้ IP, ลบไฟล์ใน /etc
   * ผู้เรียนจึงไม่มีทางรู้เลยว่าทำไม Lab ถึงให้พิมพ์ sudo นำหน้า และพอไปเจอเครื่องจริง
   * ก็จะงงว่าคำสั่งเดียวกันทำไมไม่ผ่าน
   *
   * คืนข้อความที่เครื่องจริงตอบ ไม่ใช่คำอธิบายของเราเอง
   */
  /**
   * เพื่อนบ้านในตาราง ARP — แหล่งข้อมูลเดียวที่ทั้ง `ip neigh` และ `arp` ใช้ร่วมกัน
   * เดิมต่างคนต่างประกอบบรรทัดเอง ถ้าวันหนึ่งแก้ที่เดียวอีกที่จะเพี้ยนตามไม่รู้ตัว
   */
  function neighRows() {
    const out = [];
    for (const [dev, i] of Object.entries(st.ifaces)) {
      if (dev === 'lo' || !i.ip) continue;
      const base = i.ip.split('.').slice(0, 3).join('.');
      out.push({ ip: `${base}.1`, mac: '00:0c:29:11:00:01', dev, state: 'REACHABLE' });
      out.push({ ip: `${base}.24`, mac: 'a4:5e:60:c1:22:01', dev, state: 'STALE' });
    }
    return out.filter(r => !(st.arpDeleted || []).includes(r.ip));
  }

  /** ข้อความ usage ของ arp ตัวจริงจาก net-tools — ขึ้นทุกครั้งที่ flag ผิด */
  const ARP_USAGE = () => [
    'Usage:',
    '  arp [-vn]  [<HW>] [-i <if>] [-a] [<hostname>]             <-Display ARP cache',
    '  arp [-v]          [-i <if>] -d  <host> [pub]              <-Delete ARP entry',
    '  arp [-vnD] [<HW>] [-i <if>] -f  [<filename>]              <-Add entry from file',
    '  arp [-v]   [<HW>] [-i <if>] -s  <host> <hwaddr> [temp]    <-Add entry',
  ].map(D);

  /**
   * arp ของ net-tools
   *
   * ของเดิมเขียนไว้บรรทัดเดียวว่า `out = ipCmd(['neigh'])` ซึ่งมีปัญหาสองข้อ
   *   1. โยน args ทิ้งทั้งหมด — พิมพ์ flag อะไรมาก็ได้ตารางเดิมเสมอ ผู้เรียนพิมพ์ผิด
   *      แล้วไม่มีอะไรเตือน (มีคนพิมพ์ `arp -a\ll` แล้วได้คำตอบถูกต้อง จึงรายงานเข้ามา)
   *   2. พ่นรูปแบบของ `ip neigh` ออกมา ซึ่งหน้าตาคนละอย่างกับ arp จริง
   *      ผู้เรียนที่เอาไปเทียบกับเครื่องจริงจะเจอคนละแบบ
   */
  function arpCmd(args) {
    const SHORT = 'aenvDdsfiH';          // flag ตัวเดียวทั้งหมดที่ net-tools รองรับ
    const LONG = {
      '--all': 'a', '--numeric': 'n', '--verbose': 'v', '--delete': 'd',
      '--device': 'i', '--set': 's', '--file': 'f', '--hw-type': 'H',
    };
    const flags = new Set();
    const rest = [];

    for (const a of args) {
      if (a === '--help') return ARP_USAGE();
      if (a.startsWith('--')) {
        if (!(a in LONG)) return [E(`arp: unrecognized option '${a}'`), ...ARP_USAGE()];
        flags.add(LONG[a]);
        continue;
      }
      if (a.startsWith('-') && a.length > 1) {
        for (const ch of a.slice(1)) {
          // ฟ้องตัวแรกที่ผิดแล้วหยุด เหมือน getopt จริง ไม่ไล่ฟ้องทีเดียวทั้งพวง
          if (!SHORT.includes(ch)) return [E(`arp: invalid option -- '${ch}'`), ...ARP_USAGE()];
          flags.add(ch);
        }
        continue;
      }
      rest.push(a);
    }

    // ---- ลบรายการ: แก้ตาราง ARP ของเคอร์เนล ต้องเป็น root ----
    if (flags.has('d')) {
      const host = rest[0];
      if (!host) return [E('arp: need host name'), ...ARP_USAGE()];
      if (st.user !== 'root') return [E('SIOCDARP: Operation not permitted')];
      st.arpDeleted = [...(st.arpDeleted || []), host];
      return [];
    }
    if (flags.has('s')) {
      if (rest.length < 2) return [E('arp: need host name and hardware address'), ...ARP_USAGE()];
      if (st.user !== 'root') return [E('SIOCSARP: Operation not permitted')];
      return [];
    }

    let rows = neighRows();
    const dev = flags.has('i') ? rest.shift() : null;   // -i กินชื่อ interface ตัวถัดไป
    if (dev) {
      if (!st.ifaces[dev]) return [E(`arp: ${dev}: unknown interface`)];
      rows = rows.filter(r => r.dev === dev);
    }
    if (rest.length) rows = rows.filter(r => r.ip === rest[0] || st.hosts?.[rest[0]] === r.ip);
    if (!rows.length) {
      return rest.length ? [`${rest[0]} (${rest[0]}) -- no entry`] : [D('(ตารางว่าง)')];
    }

    // ชื่อเครื่องที่รู้จัก — arp จะแปลงให้เว้นแต่สั่ง -n
    const nameOf = (ip) => {
      if (flags.has('n')) return '?';
      if (ip === st.gateway) return '_gateway';
      const hit = Object.entries(st.hosts || {}).find(([, v]) => v === ip);
      return hit ? hit[0] : '?';
    };

    // -a = รูปแบบ BSD ซึ่งเป็นแบบที่บทเรียนสอนและคนใช้กันจริง
    if (flags.has('a')) {
      return rows.map(r => `${nameOf(r.ip)} (${r.ip}) at ${r.mac} [ether] on ${r.dev}`);
    }
    // ไม่ใส่ flag หรือ -e = ตารางแบบ Linux
    // ช่อง Address แสดงชื่อเครื่องถ้าแปลงกลับได้ ซึ่งเป็นเหตุผลเดียวที่ -n มีอยู่
    // ถ้าสองแบบให้ผลเหมือนกันเป๊ะ ผู้เรียนจะไม่มีทางเห็นว่า -n ทำอะไร
    return [
      H(`${pad('Address', 24)} ${pad('HWtype', 7)} ${pad('HWaddress', 19)} ${pad('Flags Mask', 21)} Iface`),
      ...rows.map((r) => {
        const name = nameOf(r.ip);
        return `${pad(name === '?' ? r.ip : name, 24)} ${pad('ether', 7)} ${pad(r.mac, 19)} ${pad('C', 21)} ${r.dev}`;
      }),
    ];
  }

  const ROOT_ONLY = {
    systemctl: (a) => (/^(start|stop|restart|reload|enable|disable|mask|unmask|daemon-reload)$/.test(a[0] || '')
      ? `Failed to ${a[0]} ${a[1] || ''}: Interactive authentication required.` : null),
    service: () => 'Failed to restart: Interactive authentication required.',
    ufw: () => 'ERROR: You need to be root to run this script',
    useradd: () => 'useradd: Permission denied.',
    adduser: () => 'adduser: Only root may add a user or group to the system.',
    usermod: () => 'usermod: Permission denied.',
    groupadd: () => 'groupadd: Permission denied.',
    userdel: () => 'userdel: Permission denied.',
    mount: (a) => (a.length ? 'mount: only root can do that' : null),   // เปล่า ๆ = แค่ดูรายการ
    umount: () => 'umount: only root can do that',
    pvcreate: (a) => `  ${a[0] || ''}: open failed: Permission denied`,
    vgcreate: () => '  Permission denied.',
    vgextend: () => '  Permission denied.',
    lvcreate: () => '  Permission denied.',
    lvextend: () => '  Permission denied.',
    resize2fs: () => 'resize2fs: Permission denied while trying to open device',
    'mkfs.ext4': (a) => `mke2fs: Permission denied while trying to determine filesystem size of ${a[0] || ''}`,
    'mkfs.xfs': () => 'mkfs.xfs: Permission denied',
    mkfs: () => 'mkfs: Permission denied',
    iptables: () => 'iptables v1.8.7 (nf_tables): Permission denied (you must be root)',
    auditctl: () => 'You must be root to run this program.',
    setenforce: () => 'setenforce: setenforce() failed',
    tcpdump: () => "tcpdump: ens33: You don't have permission to capture on that device",
    aide: () => 'aide: Permission denied',
    rkhunter: () => 'Please run as root.',
    lynis: () => 'Error: please run this program as root or with sudo.',
    hostnamectl: (a) => (/^set-/.test(a[0] || '') ? 'Could not set property: Access denied' : null),
    timedatectl: (a) => (/^set-/.test(a[0] || '') ? 'Failed to set time zone: Access denied' : null),
    sysctl: (a) => (a.includes('-w') || a.includes('--system') || a.some(x => /=/.test(x))
      ? `sysctl: permission denied on key "${(a.find(x => /=/.test(x)) || '').split('=')[0] || 'kernel'}"` : null),
    apt: (a) => (/^(install|remove|update|upgrade|autoremove)$/.test(a[0] || '')
      ? 'E: Could not open lock file /var/lib/dpkg/lock-frontend - open (13: Permission denied)' : null),
    ip: (a) => (/^(a|addr|address|l|link|r|route|neigh)$/.test(a[0] || '')
      && /^(add|del|delete|set|replace|flush)$/.test(a[1] || '') ? 'RTNETLINK answers: Operation not permitted' : null),
    'fail2ban-client': (a) => (a[0] === 'status' ? null : 'ERROR   Permission denied to socket'),
  };

  /**
   * ชุด option ที่แต่ละคำสั่งรองรับจริง — ไว้ปฏิเสธ flag ที่ไม่มีอยู่
   *
   * เดิมทุกคำสั่งรับ flag อะไรก็ได้แล้วให้ผลเหมือนเดิมเป๊ะ ผู้เรียนพิมพ์ `free -Zq`
   * หรือ `arp -a\ll` จะได้คำตอบที่ถูกต้องโดยไม่มีอะไรบอกว่าพิมพ์ผิด แล้วพอไปเจอ
   * เครื่องจริงถึงเพิ่งรู้ว่าคำสั่งนั้นใช้ไม่ได้ — ผู้เรียนรายงานเข้ามาจริงจาก Lab 1X
   *
   * คุมเฉพาะกลุ่มคำสั่ง "ดูสถานะ" ที่ชุด option นิ่งและตรวจสอบได้แน่ชัด
   * คำสั่งอย่าง ls / grep / find ที่มี option เป็นร้อยตัวไม่เอาเข้าตาราง เพราะถ้าลืมใส่
   * สักตัว ผู้เรียนที่พิมพ์ถูกจะโดนปฏิเสธ ซึ่งแย่กว่าปล่อยให้พิมพ์ผิดแล้วผ่าน
   *
   * ตัวเลขใน ss คือ -4/-6 (เลือกตระกูล IP) จึงต้องมีอยู่ในชุดด้วย
   */
  const FLAGS = {
    free:     'bkmgthslwcV',
    df:       'aBhHiklPtTvx',
    du:       'abcdhklmsxBDHLPSX0',
    uptime:   'phsV',
    who:      'abdHlmpqrstTuA',
    w:        'husfoVin',
    last:     'adFinRstwxfp',
    lsblk:    'abDdefhiJlmnoOpPrsStTxz',
    lscpu:    'abcehJpsxyV',
    lsmod:    '',
    id:       'aZgGnruz',
    dmesg:    'CcDdEeFfHhkLlnPrSsTtuwxWz',
    ifconfig: 'asv',
    netstat:  'aAcCeFghiIlMnNoprstuvwxZ',
    ss:       'abdDeEfFHiKlmnNoOprstuwxzZ0123456',
    vgs:      'aoOvS',
    lvs:      'aoOvS',
    pvs:      'aoOvS',
    vmstat:   'afmnsdDpSwt',
    date:     'dfIrRsu',
    dig:      'bcfkmpqtvxy46',
    host:     'aAcCdilNrRstTUvVwW46m',
    ping:     'aAbBcdDfhiIlLmMnOpqQsStTUvVwW46',
    ping6:    'aAbBcdDfhiIlLmMnOpqQsStTUvVwW46',
    top:      'bcdEeHinoOpsSuUw1',
    journalctl: 'abDefFghklmMnNopqrStuUx',
    systemctl: 'afhHlMnopPqrstTuiV',
    // -Z ของ iptables คือสั่งล้างตัวนับ (zero counters) ไม่ใช่ flag มั่ว
    iptables: 'ACDIRLSFZNXEPhjpsdiomtvnx',
    iostat:   'cdhjkmNptVxyz',
  };

  /**
   * flag ที่ "กินค่าต่อท้าย" ได้ เช่น `ping -c1` `last -n5` `du -d2`
   * ต้องรู้ไว้ ไม่งั้นจะอ่าน 1 ใน -c1 เป็น flag อีกตัวแล้วปฏิเสธคำสั่งที่พิมพ์ถูก
   * (ผมเขียนตัวตรวจรอบแรกโดยลืมข้อนี้ แล้ว `ping -c1 192.168.10.1` ก็ถูกปฏิเสธทันที)
   */
  const ARG_FLAGS = {
    df: 'Btx', du: 'BdXt', free: 'sc', last: 'nfts', lsblk: 'oex',
    dmesg: 'nlsF', journalctl: 'noputgMDSUb', systemctl: 'tponMHs',
    iptables: 'ACDIRLSNXEPjpsdiomt', top: 'dnpuUow', iostat: 'pjt',
    dig: 'bcfkmpqtxy', host: 'ctWRm', netstat: 'AT', ss: 'oFDN',
    date: 'dfIrs', lscpu: 'pb', vgs: 'oOS', lvs: 'oOS', pvs: 'oOS',
    ping: 'cistWwIMpQSlm', ping6: 'cistWwIMpQSlm', vmstat: 'p',
  };

  /**
   * flag ตัวแรกที่ไม่มีอยู่จริง — คืน null ถ้าทุกตัวถูกต้อง
   *
   * ไม่ตรวจ option แบบยาว (--xxx) เพราะชุดของมันยาวและต่างกันไปตามเวอร์ชัน
   * มากเกินกว่าจะยืนยันได้ — ปล่อยผ่านดีกว่าปฏิเสธของที่ผู้เรียนพิมพ์ถูก
   */
  function badFlag(cmd, args) {
    const ok = FLAGS[cmd];
    if (ok === undefined) return null;
    const takesArg = ARG_FLAGS[cmd] || '';
    for (const a of args) {
      if (!/^-[^-]/.test(a)) continue;      // ข้าม --long, ตัวเลขลบ และ argument ธรรมดา
      const body = a.slice(1);
      for (let i = 0; i < body.length; i++) {
        const ch = body[i];
        if (!ok.includes(ch)) return ch;
        // flag ที่กินค่า — ที่เหลือในก้อนนี้คือค่าของมัน ไม่ใช่ flag อีกต่อไป
        if (takesArg.includes(ch)) break;
        // กันพลาดชั้นสอง: ถ้าที่เหลือเป็นตัวเลขล้วน ให้ถือว่าเป็นค่า
        // เผื่อ flag ที่กินค่าได้แต่ผมไม่ได้ใส่ไว้ในตารางข้างบน
        if (/^\d+$/.test(body.slice(i + 1))) break;
      }
    }
    return null;
  }

  /** ไดเรกทอรีของระบบ — ผู้ใช้ธรรมดาเขียนหรือลบของข้างในไม่ได้ */
  const SYS_DIR = /^\/(etc|usr|bin|sbin|lib|boot|var|opt|srv|root)(\/|$)/;
  const canWrite = (path) => st.user === 'root' || !SYS_DIR.test(norm(path));

  /**
   * ตำแหน่งของอักขระที่อยู่ "นอกเครื่องหมายคำพูด" เท่านั้น
   *
   * เดิมตัดท่อ (|) และ redirect (>) ด้วยการค้นทั้งบรรทัดดื้อ ๆ
   * บรรทัดอย่าง echo "df -h >> /var/log/health.log" | sudo tee -a file
   * จึงถูกอ่านว่ามี redirect ไป /var/log/health.log" ทั้งที่นั่นเป็นข้อความในเครื่องหมายคำพูด
   */
  function outsideQuotes(line, re) {
    const hits = [];
    let q = null;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (q) { if (c === q) q = null; continue; }
      if (c === '"' || c === "'") { q = c; continue; }
      re.lastIndex = i;
      const m = re.exec(line);
      if (m && m.index === i) { hits.push({ i, text: m[0] }); i += m[0].length - 1; }
    }
    return hits;
  }

  function runOne(cmdline, stdin) {
    let redirect = null, append = false;
    let line = cmdline;
    const reds = outsideQuotes(line, /\s(>>?)\s*/g);
    const last = reds[reds.length - 1];
    if (last) {
      const rest = line.slice(last.i + last.text.length).trim();
      const target = rest.split(/\s+/)[0];
      if (target) {
        append = last.text.includes('>>');
        redirect = target;
        line = line.slice(0, last.i) + rest.slice(target.length);
      }
    }

    let t = shTokens(line);
    if (!t.length) return [];
    let cmd = t[0];
    let args = expandGlobs(t.slice(1));

    // เรียกสคริปต์ด้วย path ตรง ๆ เช่น ./backup.sh หรือ /usr/local/bin/x.sh
    if (/^(\.\/|\/|~\/)/.test(cmd) && /\.sh$/.test(cmd)) {
      const n = node(norm(cmd));
      if (!n) return [E(`bash: ${cmd}: No such file or directory`)];
      if (!(+String(n.mode || '644')[0] & 1)) return [E(`bash: ${cmd}: Permission denied`)];
      return runScript(cmd);
    }

    if (cmd === 'sudo') {
      if (!args.length) return [E('usage: sudo command')];
      const prev = st.user; st.user = 'root';
      const r = runOne(args.join(' '), stdin);
      st.user = prev;
      return r;
    }

    // ด่านสิทธิ์ — ต้องมาก่อนทำงานจริง ไม่งั้นของถูกแก้ไปแล้วค่อยฟ้องก็สาย
    // flag ที่ไม่มีอยู่จริงต้องถูกปฏิเสธก่อนทำอะไรทั้งสิ้น เหมือน getopt บนเครื่องจริง
    // ตรวจก่อนด่าน root ด้วย เพราะเครื่องจริงก็ฟ้อง option ผิดก่อนจะไปถึงเรื่องสิทธิ์
    const bad = badFlag(cmd, args);
    if (bad !== null) {
      return [E(`${cmd}: invalid option -- '${bad}'`),
        D(`Try '${cmd} --help' for more information.`)];
    }

    if (st.user !== 'root' && ROOT_ONLY[cmd]) {
      const msg = ROOT_ONLY[cmd](args);
      if (msg) return [E(msg)];
    }
    // เขียน/ลบของในไดเรกทอรีของระบบก็ต้องเป็น root เหมือนกัน
    if (st.user !== 'root') {
      if (redirect && !canWrite(redirect)) return [E(`bash: ${redirect}: Permission denied`)];
      if ((cmd === 'rm' || cmd === 'mv' || cmd === 'touch' || cmd === 'mkdir' || cmd === 'cp')
        && args.some(a => !a.startsWith('-') && SYS_DIR.test(norm(a)) && cmd !== 'cp')) {
        const bad = args.find(a => !a.startsWith('-') && SYS_DIR.test(norm(a)));
        return [E(`${cmd}: cannot ${cmd === 'rm' ? 'remove' : 'create'} '${bad}': Permission denied`)];
      }
      if (cmd === 'cp' && args.length > 1 && SYS_DIR.test(norm(args[args.length - 1]))) {
        return [E(`cp: cannot create regular file '${args[args.length - 1]}': Permission denied`)];
      }
      if ((cmd === 'chmod' || cmd === 'chown') && args.some(a => SYS_DIR.test(norm(a)))) {
        const bad = args.find(a => SYS_DIR.test(norm(a)));
        return [E(`${cmd}: changing ${cmd === 'chmod' ? 'permissions' : 'ownership'} of '${bad}': Operation not permitted`)];
      }
    }

    let out;
    switch (cmd) {
      case 'pwd': out = [st.cwd]; break;
      case 'whoami': out = [st.user]; break;
      case 'id': {
        // ใส่ชื่อผู้ใช้มาก็ต้องดูของคนนั้น ไม่ใช่ของตัวเองเสมอ
        // เดิมเมิน argument ทิ้ง ทำให้ task แนว "ตรวจว่า ops1 อยู่กลุ่มอะไรบ้าง" ไม่มีความหมาย
        const who = args.filter(a => !a.startsWith('-'))[0] || st.user;
        const u = st.users[who];
        if (!u) { out = [E(`id: '${who}': no such user`)]; break; }
        const gid = st.groups[u.groups?.[0]] ?? u.uid;
        out = [`uid=${u.uid}(${who}) gid=${gid}(${u.groups?.[0] || who}) groups=${(u.groups || [who]).map(g => `${st.groups[g] ?? u.uid}(${g})`).join(',')}`];
        break;
      }
      case 'hostname': out = args.length ? (st.hostname = args[0], []) : [st.hostname]; break;
      case 'hostnamectl':
        if (args[0] === 'set-hostname') { st.hostname = args[1]; node('/etc/hostname').content = args[1] + '\n'; out = []; }
        else out = [`   Static hostname: ${st.hostname}`, `         Icon name: computer-vm`, `        Machine ID: 9f2c1b4d`,
          `  Operating System: Ubuntu 22.04.4 LTS`, `            Kernel: Linux 5.15.0-105-generic`, `      Architecture: x86-64`];
        break;
      case 'uname':
        out = [args.includes('-a')
          ? `Linux ${st.hostname} 5.15.0-105-generic #115-Ubuntu SMP Mon Apr 15 09:52:04 UTC 2026 x86_64 x86_64 x86_64 GNU/Linux`
          : 'Linux'];
        break;
      case 'ls': case 'll': out = ls(cmd === 'll' ? ['-l', ...args] : args); break;
      case 'cd': {
        const target = args[0] ? norm(args[0]) : st.env.HOME;
        const n = node(target);
        if (!n) out = [E(`bash: cd: ${args[0]}: No such file or directory`)];
        else if (n.t !== 'd') out = [E(`bash: cd: ${args[0]}: Not a directory`)];
        else { st.cwd = target || '/'; out = []; }
        break;
      }
      case 'cat': out = catf(args); break;

      // ---------- Authoring Text Files ----------
      case 'tee': {
        const txt = (stdin || []).map(o => (typeof o === 'string' ? o : o.s)).join('\n');
        const target = args.find(a => !a.startsWith('-'));
        if (!target) { out = [E('tee: ต้องระบุชื่อไฟล์')]; break; }
        // ไม่งั้นเลี่ยงด่านสิทธิ์ได้ด้วยการต่อท่อแทนการ redirect
        if (!canWrite(target)) { out = [E(`tee: ${target}: Permission denied`)]; break; }
        writeFile(target, txt + '\n', args.includes('-a'));
        out = stdin || [];
        break;
      }
      case 'sed': {
        const script = args.find(a => /^(-n\s*)?['"]?s\//.test(a) || /^\d+[pd]$/.test(a) || /^s\//.test(a));
        const files = args.filter(a => !a.startsWith('-') && a !== script);
        const inPlace = args.includes('-i');
        const quiet = args.includes('-n');
        const src = files.length ? catf([files[0]]) : (stdin || []);
        if (!script) { out = [E('sed: ต้องระบุคำสั่ง เช่น sed -i "s/เดิม/ใหม่/" file')]; break; }
        const lines = src.map(o => (typeof o === 'string' ? o : o.s));
        const m = String(script).replace(/^['"]|['"]$/g, '').match(/^s\/(.*?)\/(.*?)\/(g?)$/);
        let res;
        if (m) {
          const re = new RegExp(m[1], m[3] ? 'g' : '');
          res = lines.map(l => l.replace(re, m[2]));
        } else {
          const pm = String(script).match(/^(\d+)([pd])$/);
          if (!pm) { out = [E('sed: รูปแบบที่รองรับคือ s/a/b/ หรือ Np / Nd')]; break; }
          const idx = +pm[1] - 1;
          res = pm[2] === 'p' ? [lines[idx] ?? ''] : lines.filter((_, i) => i !== idx);
        }
        if (inPlace && files.length) { writeFile(files[0], res.join('\n') + '\n', false); out = []; }
        else out = quiet && m ? res.filter(Boolean) : res;
        break;
      }

      // ---------- Implementing Simple Scripts ----------
      case 'bash': case 'sh': {
        const f = args.find(a => !a.startsWith('-'));
        if (!f) { out = [E(`${cmd}: ต้องระบุไฟล์สคริปต์`)]; break; }
        out = runScript(f);
        break;
      }

      // ---------- Infrastructure as Code ----------
      case 'ansible': {
        if (args.includes('--version')) { out = ['ansible [core 2.16.3]', '  config file = /etc/ansible/ansible.cfg', '  python version = 3.10.12']; break; }
        const mi = args.indexOf('-m');
        const mod = mi >= 0 ? args[mi + 1] : 'ping';
        const host = args[0] || 'all';
        st.ansibleRuns.push(`ansible ${host} -m ${mod}`);
        out = [OK(`${host} | SUCCESS => {`), '    "changed": false,', `    "ping": "pong"`, '}'];
        break;
      }
      case 'ansible-playbook': {
        const f = args.find(a => !a.startsWith('-'));
        const n = f ? node(norm(f)) : null;
        if (!n || n.t === 'd') { out = [E(`ERROR! the playbook: ${f} could not be found`)]; break; }
        const body = String(n.content || '');
        const tasks = (body.match(/^\s*-\s+name:\s*(.+)$/gm) || []).map(x => x.replace(/^\s*-\s+name:\s*/, '').trim());
        if (!tasks.length) { out = [E('ERROR! playbook ต้องมีอย่างน้อยหนึ่ง task ที่มี name:')]; break; }
        // --check คือซ้อมเปล่า ไม่แตะของจริง จึงต้องไม่นับเป็นการรันและต้องได้ changed=0
        // ถ้าตอบเหมือนรันจริง ผู้เรียนจะไม่มีทางรู้ว่า --check ปลอดภัยกว่าตรงไหน
        const dry = args.includes('--check') || args.includes('-C');
        if (!dry) {
          st.ansibleRuns.push(`ansible-playbook ${f}`);
          st.ansiblePlays.push({ file: f, tasks });
        }
        out = [`PLAY [${(body.match(/^\s*-?\s*hosts:\s*(.+)$/m) || [, 'all'])[1].trim()}] ${'*'.repeat(30)}`, ''];
        tasks.forEach((tk) => {
          out.push(`TASK [${tk}] ${'*'.repeat(Math.max(4, 40 - tk.length))}`);
          out.push(dry ? D('ok: [localhost]  (check mode — ยังไม่ได้แก้ของจริง)') : OK('changed: [localhost]'), '');
        });
        out.push(`PLAY RECAP ${'*'.repeat(40)}`);
        out.push(dry
          ? `localhost : ok=${tasks.length}    changed=0    unreachable=0    failed=0`
          : `localhost : ok=${tasks.length}    changed=${tasks.length}    unreachable=0    failed=0`);
        break;
      }

      // ---------- Administering Storage (สร้างใหม่ ไม่ใช่แค่ขยาย) ----------
      case 'vgcreate': {
        const [vg, ...pvs] = args.filter(a => !a.startsWith('-'));
        if (!vg || !pvs.length) { out = [E('usage: vgcreate <vg> <pv...>')]; break; }
        const missing = pvs.find(x => !st.lvm.pvs.includes(x));
        if (missing) {
          out = [E(`  Physical volume "${missing}" not found.`), D('สร้างเป็น physical volume ก่อนด้วย pvcreate')];
          break;
        }
        // ขนาดมาจากดิสก์จริง ไม่ใช่เลขตายตัว ไม่งั้น vgs/lvcreate จะบอกขนาดไม่ตรงกับ lsblk
        const total = pvs.reduce((n, x) => n + toKiB((st.disks.find(d => '/dev/' + d.name === x) || {}).size || '20G'), 0);
        st.vgs[vg] = { pvs, size: humanKiB(total), free: humanKiB(total) };
        out = [OK(`  Volume group "${vg}" successfully created`)];
        break;
      }
      case 'lvcreate': {
        const ni = args.findIndex(a => a === '-n' || a === '--name');
        const li = args.findIndex(a => a === '-L' || a === '--size');
        const name = ni >= 0 ? args[ni + 1] : null;
        const size = li >= 0 ? args[li + 1] : '1G';
        const vg = args.filter(a => !a.startsWith('-') && a !== name && a !== size).pop();
        if (!name || !vg) { out = [E('usage: lvcreate -n <name> -L <size> <vg>')]; break; }
        const group = st.vgs[vg] || st.lvm.vgs[vg];
        if (!group) { out = [E(`  Volume group "${vg}" not found`)]; break; }
        if (toKiB(size) > toKiB(group.free)) {
          out = [E(`  Volume group "${vg}" has insufficient free space (${group.free} < ${size}).`)];
          break;
        }
        group.free = humanKiB(toKiB(group.free) - toKiB(size));
        st.lvs[name] = { vg, size, fs: null, path: `/dev/${vg}/${name}` };
        out = [OK(`  Logical volume "${name}" created.`)];
        break;
      }
      case 'mkfs.ext4': case 'mkfs.xfs': case 'mkfs': {
        const type = cmd === 'mkfs' ? (args[args.indexOf('-t') + 1] || 'ext4') : cmd.split('.')[1];
        const dev = args.filter(a => !a.startsWith('-') && a !== type).pop();
        if (!dev) { out = [E('usage: mkfs.ext4 <device>')]; break; }
        const lv = Object.values(st.lvs).find(l => l.path === dev)
          || Object.entries(st.lvm.lvs).find(([k, l]) => dev === `/dev/${l.vg}/${k}` || dev === `/dev/mapper/${l.vg}-${k}`)?.[1];
        if (lv) lv.fs = type;
        st.formatted.push({ dev, type });
        out = [`mke2fs 1.46.5 (30-Dec-2021)`, OK(`Creating filesystem with 1310720 4k blocks on ${dev} (${type})`), 'done'];
        break;
      }
      case 'head': case 'tail': {
        const ni = args.findIndex(a => a === '-n');
        const cnt = ni >= 0 ? +args[ni + 1] : 10;
        const f = args.filter(a => !a.startsWith('-') && a !== String(cnt));
        const src = f.length ? (node(f[0]) ? node(f[0]).content.replace(/\n$/, '').split('\n') : null) : stdin;
        if (!src) { out = [E(`${cmd}: ${f[0]}: No such file or directory`)]; break; }
        out = cmd === 'head' ? src.slice(0, cnt) : src.slice(-cnt);
        break;
      }
      case 'wc': {
        const f = args.filter(a => !a.startsWith('-'));
        const src = f.length ? (node(f[0]) ? node(f[0]).content : null) : (stdin || []).join('\n') + '\n';
        if (src === null) { out = [E(`wc: ${f[0]}: No such file or directory`)]; break; }
        const lines = src.replace(/\n$/, '').split('\n').length;
        out = [args.includes('-l') ? `${lines} ${f[0] || ''}`.trim()
          : `${lpad(lines, 6)} ${lpad(src.split(/\s+/).filter(Boolean).length, 6)} ${lpad(src.length, 6)} ${f[0] || ''}`.trimEnd()];
        break;
      }
      case 'grep': out = grep(args, stdin); break;
      case 'echo': {
        let s = args.join(' ').replace(/^["']|["']$/g, '');
        s = s.replace(/\$(\w+)/g, (_, k) => st.env[k] ?? '');
        out = [s];
        break;
      }
      case 'touch': {
        args.filter(a => !a.startsWith('-')).forEach(p => {
          const { parent, name } = parentOf(p);
          if (parent && parent.t === 'd' && !parent.children[name]) parent.children[name] = file('', '644', st.user);
        });
        out = [];
        break;
      }
      case 'mkdir': {
        const p_ = args.includes('-p');
        out = [];
        args.filter(a => !a.startsWith('-')).forEach(p => {
          if (p_) {
            let cur = '';
            norm(p).split('/').filter(Boolean).forEach(seg => {
              cur += '/' + seg;
              const { parent, name } = parentOf(cur);
              if (parent && !parent.children[name]) parent.children[name] = dir({}, '755', st.user);
            });
          } else {
            const { parent, name } = parentOf(p);
            if (!parent) out.push(E(`mkdir: cannot create directory '${p}': No such file or directory`));
            else if (parent.children[name]) out.push(E(`mkdir: cannot create directory '${p}': File exists`));
            else parent.children[name] = dir({}, '755', st.user);
          }
        });
        break;
      }
      case 'rm': {
        const rec = args.some(a => a.startsWith('-') && a.includes('r'));
        out = [];
        args.filter(a => !a.startsWith('-')).forEach(p => {
          const { parent, name } = parentOf(p);
          const n = parent && parent.children[name];
          if (!n) { if (!args.some(a => a.includes('f'))) out.push(E(`rm: cannot remove '${p}': No such file or directory`)); return; }
          if (n.t === 'd' && !rec) { out.push(E(`rm: cannot remove '${p}': Is a directory`)); return; }
          delete parent.children[name];
        });
        break;
      }
      case 'cp': case 'mv': {
        const f = args.filter(a => !a.startsWith('-'));
        if (f.length < 2) { out = [E(`${cmd}: missing destination file operand`)]; break; }
        const src = node(f[0]);
        if (!src) { out = [E(`${cmd}: cannot stat '${f[0]}': No such file or directory`)]; break; }
        const dst = node(f[1]);
        const nm = f[0].split('/').pop();
        const clone = JSON.parse(JSON.stringify(src));
        if (dst && dst.t === 'd') dst.children[nm] = clone;
        else { const { parent, name } = parentOf(f[1]); if (!parent) { out = [E(`${cmd}: target ไม่ถูกต้อง`)]; break; } parent.children[name] = clone; }
        if (cmd === 'mv') { const { parent, name } = parentOf(f[0]); delete parent.children[name]; }
        out = [];
        break;
      }
      case 'chmod': out = chmod(args); break;
      case 'chown': {
        const [own, ...t2] = args.filter(a => !a.startsWith('-'));
        out = [];
        t2.forEach(p => { const n = node(p); if (n) { n.owner = own.split(':')[0]; n.group = own.split(':')[1] || n.owner; } else out.push(E(`chown: cannot access '${p}'`)); });
        break;
      }
      case 'find': out = findCmd(args); break;
      case 'df': out = dfCmd(args); break;
      case 'du': out = duCmd(args); break;
      case 'free': out = freeCmd(args); break;
      case 'lsblk': out = lsblkCmd(); break;
      case 'uptime': {
        // load ต้องสอดคล้องกับ process ที่กิน CPU อยู่จริง ไม่งั้น lab ที่บอกว่า "CPU ค้าง 100%"
        // จะมี uptime ขึ้น 0.08 สวนทางกับโจทย์ของตัวเอง
        const load = (st.procs || []).reduce((n, x) => n + (+x.cpu || 0), 0) / 100;
        const f = (n) => (Math.round(n * 100) / 100).toFixed(2);
        out = load > 0.1
          ? [` 09:41:33 up 3 days,  4:12,  1 user,  load average: ${f(load * 1.9)}, ${f(load * 1.75)}, ${f(load * 1.4)}`]
          : [' 09:41:33 up 3 days,  4:12,  1 user,  load average: 0.08, 0.12, 0.09'];
        break;
      }
      case 'date': out = ['Fri Aug 21 09:41:33 +07 2026']; break;
      case 'ps': out = ps(args); break;
      case 'top': out = [D('(top เป็น interactive — lab นี้ใช้ ps aux แทน)')]; break;
      case 'kill': {
        const pid = args.filter(a => !a.startsWith('-'))[0];
        const alive = [...(st.procs || []).map(x => String(x.pid)),
          ...Object.values(st.services).filter(x => x.active && x.pid).map(x => String(x.pid)),
          '1', '640', '812', '1440', '1466'];
        out = pid && !alive.includes(String(pid))
          ? [E(`bash: kill: (${pid}) - No such process`)] : [];
        break;
      }
      case 'systemctl': out = systemctl(args); break;
      case 'service': out = systemctl([args[1], args[0]]); break;
      case 'journalctl': {
        const n = node('/var/log/syslog');
        if (args.includes('--disk-usage')) {
          out = ['Archived and active journals take up 56.0M in the file system.'];
          break;
        }
        out = args.includes('-u') ? [`-- Logs begin at Fri 2026-08-21 08:55:12 +07 --`,
          `Aug 21 08:55:12 ${st.hostname} systemd[1]: Started ${args[args.indexOf('-u') + 1]}.`]
          : n.content.replace(/\n$/, '').split('\n');
        // -p err = เอาเฉพาะบรรทัดระดับ error ขึ้นไป ไม่ใช่เทมาทั้ง log
        const pi = args.findIndex(a => a === '-p' || a === '--priority');
        if (pi >= 0) {
          const lvl = String(args[pi + 1] || '').toLowerCase();
          const hard = ['err', 'error', '3', 'crit', '2', 'alert', '1', 'emerg', '0'].includes(lvl);
          out = out.filter(l => (hard ? /error|fail|denied|refused|critical/i.test(String(l)) : true));
          if (!out.length) out = [D('-- No entries --')];
        }
        // -n N = เอาเฉพาะ N บรรทัดท้าย ซึ่งเป็นวิธีดู log ที่ใช้บ่อยที่สุด
        const ni = args.findIndex(a => a === '-n' || a === '--lines');
        const lim = ni >= 0 ? parseInt(args[ni + 1], 10) : NaN;
        if (lim > 0 && out.length > lim) out = out.slice(-lim);
        break;
      }
      case 'ip': out = ipCmd(args); break;
      case 'ifconfig': out = ipCmd(['a']); break;
      case 'arp': out = arpCmd(args); break;
      case 'ethtool': {
        const dev = args.filter(x => !x.startsWith('-'))[0];
        const i = st.ifaces[dev];
        if (!i) { out = [E(`ethtool: Cannot get device settings: No such device (${dev || 'ไม่ได้ระบุ interface'})`)]; break; }
        out = [`Settings for ${dev}:`,
          '\tSupported ports: [ TP ]',
          '\tSupported link modes:   10baseT/Half 10baseT/Full',
          '\t                        100baseT/Half 100baseT/Full',
          '\t                        1000baseT/Full',
          '\tSupports auto-negotiation: Yes',
          `\tSpeed: ${i.up ? '1000Mb/s' : 'Unknown!'}`,
          `\tDuplex: ${i.up ? 'Full' : 'Unknown!'}`,
          '\tPort: Twisted Pair',
          '\tAuto-negotiation: on',
          `\tLink detected: ${i.up ? 'yes' : 'no'}`];
        break;
      }
      case 'ping6': case 'ping': {
        const host = args.filter(a => !a.startsWith('-') && !/^\d+$/.test(a))[0];
        if (!host) { out = [E('ping: usage error: Destination address required')]; break; }
        const ok = st.hosts[host] !== undefined || host === '127.0.0.1' || Object.values(st.ifaces).some(i => i.ip === host) || host === st.gateway
          // IPv6: loopback, link-local และ address ที่ตั้งไว้บนเครื่องเอง ต้องตอบได้
          || host === '::1' || /^fe80:/i.test(host)
          || Object.values(st.ifaces).some(i => (i.ip6 || []).some(x => x.ip === host));
        out = [`PING ${host} (${host}) 56(84) bytes of data.`];
        for (let i = 1; i <= 4; i++) out.push(ok ? `64 bytes from ${host}: icmp_seq=${i} ttl=64 time=0.${i}${i} ms` : '');
        out.push('', `--- ${host} ping statistics ---`);
        out.push(ok ? OK('4 packets transmitted, 4 received, 0% packet loss, time 3005ms')
          : E('4 packets transmitted, 0 received, 100% packet loss, time 3050ms'));
        break;
      }
      case 'ss': out = ssCmd(args); break;
      case 'netstat': out = netstatCmd(args); break;
      case 'useradd': case 'adduser': out = useradd(args); break;
      case 'usermod': {
        const gi = args.indexOf('-aG');
        const name = args[args.length - 1];
        if (!st.users[name]) { out = [E(`usermod: user '${name}' does not exist`)]; break; }
        if (gi >= 0) {
          const grp = args[gi + 1];
          // กลุ่มที่ไม่มีอยู่จริงต้องฟ้อง ไม่ใช่เงียบแล้วผู้เรียนเข้าใจว่าเพิ่มสำเร็จ
          if (!(grp in st.groups)) { out = [E(`usermod: group '${grp}' does not exist`)]; break; }
          if (!st.users[name].groups.includes(grp)) st.users[name].groups.push(grp);
        }
        out = [];
        break;
      }
      case 'groupadd': st.groups[args[0]] = 1001; out = []; break;
      case 'passwd': out = [D('(lab นี้ข้ามการตั้งรหัสผ่านจริง)'), OK('passwd: password updated successfully')]; break;
      case 'su': out = [D(`(สลับผู้ใช้เป็น ${args[0] || 'root'})`)], st.user = (args[0] === '-' ? args[1] : args[0]) || 'root'; break;
      case 'ufw': out = ufwCmd(args); break;
      case 'firewall-cmd': out = args.includes('--list-all')
        ? ['public (active)', '  target: default', '  interfaces: ens33', '  services: dhcpv6-client ssh', '  ports: ']
        : [OK('success')]; break;
      case 'tar': {
        const create = args.some(x => /^-?c/.test(x) && /f/.test(x));
        if (!create) { out = [D('(tar)')]; break; }
        // สร้างไฟล์ archive จริงในระบบไฟล์ จะได้ sha256sum / ls ต่อได้
        const fi = args.findIndex(x => /^-?[czjvf]*f$/.test(x));
        const target = fi >= 0 ? args[fi + 1] : args.filter(x => /\.(tar|tgz|gz)/.test(x))[0];
        if (target) { writeFile(norm(target), '(binary archive data)\n'); out = [D(`(สร้าง ${target} แล้ว)`)]; }
        else out = [D('(สร้าง archive แล้ว)')];
        break;
      }
      case 'nano': case 'vi': case 'vim': out = [D(`(editor แบบ interactive ใช้ใน lab ไม่ได้ — ใช้ echo "..." > ${args[0] || 'file'} แทน)`)]; break;
      case 'which': out = [args[0] ? `/usr/bin/${args[0]}` : E('which: missing argument')]; break;
      case 'env': out = Object.entries(st.env).map(([k, v]) => `${k}=${v}`); break;
      case 'export': {
        const m = args.join(' ').match(/^(\w+)=(.*)$/);
        if (m) st.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
        out = [];
        break;
      }
      case 'history': out = st.history.map((h, i) => `${lpad(i + 1, 5)}  ${h}`); break;
      case 'crontab': out = args.includes('-l') ? ['# m h  dom mon dow   command', '0 2 * * * /home/student/scripts/backup.sh'] : [D('(crontab editor ใช้ไม่ได้ใน lab)')]; break;
      case 'apt': case 'apt-get': case 'yum': case 'dnf':
        out = [D(`Reading package lists... Done`), D('Building dependency tree... Done'), OK(`${args[1] || 'package'} พร้อมใช้งาน (จำลอง)`)]; break;
      case 'sort': {
        const f = args.filter(a => !a.startsWith('-'));
        let src = f.length ? (node(f[0]) ? node(f[0]).content.replace(/\n$/, '').split('\n') : null) : stdin;
        if (!src) { out = [E(`sort: ${f[0] || ''}: No such file or directory`)]; break; }
        // -h = เรียงตามขนาดที่มีหน่วยต่อท้าย (2.1G ต้องมากกว่า 148K) ซึ่งเป็นคู่หูของ du -h
        const flags = args.filter(a => a.startsWith('-')).join('');
        const human = flags.includes('h');
        const numeric = flags.includes('n');
        const unit = (x) => {
          const m = String(x).trim().match(/^([\d.]+)\s*([KMGT])?/i);
          if (!m) return -Infinity;
          const mul = { K: 1, M: 1024, G: 1024 ** 2, T: 1024 ** 3 }[(m[2] || 'K').toUpperCase()] || 1;
          return parseFloat(m[1]) * mul;
        };
        src = [...src].sort((a, b) => (human ? unit(a) - unit(b)
          : numeric ? parseFloat(a) - parseFloat(b) : String(a).localeCompare(String(b))));
        if (args.some(a => a.startsWith('-') && a.includes('r'))) src.reverse();
        out = src;
        break;
      }
      case 'uniq': {
        const src = stdin || [];
        if (args.includes('-c')) {
          const seen = [];
          src.forEach(l => {
            const last = seen[seen.length - 1];
            if (last && last[1] === l) last[0]++;
            else seen.push([1, l]);
          });
          out = seen.map(([n, l]) => `${lpad(n, 7)} ${l}`);
        } else out = src.filter((l, i) => l !== src[i - 1]);
        break;
      }
      case 'cut': {
        // ของจริงเขียนติดกันได้ทั้งคู่: cut -d: -f1 ซึ่งเป็นรูปที่ทุกคู่มือใช้
        // เดิมหาแต่ '-d' กับ '-f' แบบแยกคำ จึงกลายเป็นตัดด้วย TAB = ได้ทั้งบรรทัดคืนมา
        const valueOf = (short, long) => {
          const i = args.findIndex(a => a === short || a === long);
          if (i >= 0) return args[i + 1];
          const glued = args.find(a => a.startsWith(short) && a.length > short.length);
          if (glued) return glued.slice(short.length);
          const eq = args.find(a => a.startsWith(long + '='));
          return eq ? eq.slice(long.length + 1) : null;
        };
        const delim = (valueOf('-d', '--delimiter') ?? '\t').replace(/^["']|["']$/g, '');
        const spec = valueOf('-f', '--fields') || '1';
        // รองรับทั้ง -f1 · -f1,3 · -f2-4 เพราะสามแบบนี้เจอพอ ๆ กันในงานจริง
        const want = [];
        for (const part of String(spec).split(',')) {
          const r = part.match(/^(\d+)-(\d+)$/);
          if (r) { for (let i = +r[1]; i <= +r[2]; i++) want.push(i); }
          else if (/^\d+$/.test(part)) want.push(+part);
        }
        const used = new Set();
        args.forEach((a, i) => {
          if (a === '-d' || a === '-f' || a === '--delimiter' || a === '--fields') { used.add(i); used.add(i + 1); }
          else if (a.startsWith('-')) used.add(i);
        });
        const f = args.filter((a, i) => !used.has(i));
        const src = f.length ? (node(f[0]) ? node(f[0]).content.replace(/\n$/, '').split('\n') : null) : stdin;
        if (!src) { out = [E('cut: ต้องระบุไฟล์ หรือใช้กับ pipe')]; break; }
        out = src.map((l) => {
          const cols = l.split(delim);
          // บรรทัดที่ไม่มีตัวคั่นเลย ของจริงจะปล่อยผ่านทั้งบรรทัด
          if (cols.length === 1) return l;
          return want.map(i => cols[i - 1]).filter(x => x !== undefined).join(delim);
        });
        break;
      }
      case 'ln': {
        const f = args.filter(a => !a.startsWith('-'));
        if (f.length < 2) { out = [E('ln: missing file operand')]; break; }
        const src = node(f[0]);
        if (!src) { out = [E(`ln: failed to access '${f[0]}': No such file or directory`)]; break; }
        const { parent, name } = parentOf(f[1]);
        if (!parent) { out = [E('ln: ปลายทางไม่ถูกต้อง')]; break; }
        parent.children[name] = { ...JSON.parse(JSON.stringify(src)), link: norm(f[0]) };
        out = [];
        break;
      }
      case 'stat': {
        const n = node(args[0]);
        if (!n) { out = [E(`stat: cannot statx '${args[0]}': No such file or directory`)]; break; }
        out = [`  File: ${args[0]}`, `  Size: ${n.t === 'd' ? 4096 : n.content.length}\tBlocks: 8\t${n.t === 'd' ? 'directory' : 'regular file'}`,
        `Access: (0${n.mode}/${modeStr(n)})  Uid: ( 1000/${n.owner})   Gid: ( 1000/${n.group})`,
        `Modify: 2026-08-21 09:41:33.000000000 +0700`];
        break;
      }
      case 'sysctl': {
        if (args.includes('-a')) { out = Object.entries(st.sysctl).map(([k, v]) => `${k} = ${v}`); break; }
        if (args.includes('--system') || args.includes('-p')) {
          const f = node('/etc/sysctl.d/99-hardening.conf');
          if (f) f.content.split('\n').filter(Boolean).forEach(l => {
            const m = l.match(/^\s*([\w.]+)\s*=\s*(\S+)/);
            if (m) st.sysctl[m[1]] = m[2];
          });
          out = [D('* Applying /etc/sysctl.d/99-hardening.conf ...'),
          ...Object.entries(st.sysctl).map(([k, v]) => `${k} = ${v}`)];
          break;
        }
        const wi = args.indexOf('-w');
        if (wi >= 0) {
          const m = args[wi + 1].match(/^([\w.]+)=(\S+)$/);
          if (m) { st.sysctl[m[1]] = m[2]; out = [`${m[1]} = ${m[2]}`]; }
          else out = [E('sysctl: ต้องเป็นรูปแบบ key=value')];
          break;
        }
        const k = args.filter(a => !a.startsWith('-'))[0];
        // sysctl ของจริงรับ key=value ได้โดยไม่ต้องใส่ -w
        const kv = k && k.match(/^([\w.]+)=(\S+)$/);
        if (kv) { st.sysctl[kv[1]] = kv[2]; out = [`${kv[1]} = ${kv[2]}`]; break; }
        out = k ? [st.sysctl[k] !== undefined ? `${k} = ${st.sysctl[k]}` : E(`sysctl: cannot stat /proc/sys/${k.replace(/\./g, '/')}`)]
          : [E('usage: sysctl [-a] [-w key=value] [--system]')];
        break;
      }
      case 'mount': {
        if (!args.length) { out = st.mounts.map(m => `${m.dev} on ${m.mp} type ${m.fs} (${m.opts})`); break; }
        if (args.includes('-a')) { out = [D('(อ่าน /etc/fstab และ mount ทั้งหมด — สำเร็จ)')]; break; }
        const f = args.filter(a => !a.startsWith('-'));
        if (f.length < 2) { out = [E('mount: ต้องระบุ device และ mountpoint')]; break; }
        if (!node(f[1])) { out = [E(`mount: mount point ${f[1]} does not exist`)]; break; }
        // ต้องมี device นั้นอยู่จริงด้วย ไม่งั้นพิมพ์ชื่อดิสก์ผิดแล้วระบบเงียบ
        // ผู้เรียนจะเข้าใจว่า mount สำเร็จ แล้วไปงงตอนหาไฟล์ไม่เจอ
        const known = [
          ...st.disks.flatMap(d => [`/dev/${d.name}`, ...d.parts.map(x => `/dev/${x.name}`)]),
          ...Object.entries(allLvs()).flatMap(([name, lv]) => [`/dev/${lv.vg}/${name}`, `/dev/mapper/${lv.vg}-${name}`]),
        ];
        // ยอมรับพาร์ทิชันที่เพิ่งสร้างด้วย เช่น /dev/sdb1 บนดิสก์ sdb ที่มีอยู่จริง
        const onKnownDisk = /^\/dev\/([a-z]+)\d+$/.test(f[0]) && st.disks.some(d => d.name === f[0].replace(/^\/dev\/([a-z]+)\d+$/, '$1'));
        if (!/^\/dev\//.test(f[0])) { /* label หรือ UUID — ปล่อยผ่าน */ }
        else if (!known.includes(f[0]) && !onKnownDisk) {
          out = [E(`mount: ${f[1]}: special device ${f[0]} does not exist.`)];
          break;
        }
        // เก็บเป็น path เต็มเสมอ — ผู้ใช้ที่ cd เข้าไปก่อนแล้วสั่ง mount ด้วยชื่อสั้น
        // ต้องได้ผลเหมือนพิมพ์ path เต็ม ไม่งั้นตาราง mount จะมีทั้งสองรูปปนกัน
        st.mounts.push({ dev: f[0], mp: norm(f[1]), fs: 'ext4', opts: 'defaults' });
        out = [];
        break;
      }
      case 'umount': {
        const target = args[0] ? norm(args[0]) : '';
        if (target && !st.mounts.some(m => m.mp === target || m.dev === args[0])) {
          out = [E(`umount: ${args[0]}: not mounted.`)];
          break;
        }
        st.mounts = st.mounts.filter(m => m.mp !== target && m.mp !== args[0] && m.dev !== args[0]);
        out = [];
        break;
      }
      case 'blkid': {
        // ดิสก์ที่ยังไม่ถูกใช้จะไม่มีบรรทัดของตัวเอง เหมือน blkid จริง ๆ
        const uuid = (name) => {
          let h = 0x9e37;
          for (let i = 0; i < name.length; i++) h = ((h * 33) ^ name.charCodeAt(i)) >>> 0;
          const hex = (k) => ((h * (k + 7)) >>> 0).toString(16).padStart(8, '0').slice(0, k);
          return `${hex(8)}-${hex(4)}-4${hex(3)}-a${hex(3)}-${hex(8)}${hex(4)}`;
        };
        const lines = [];
        st.disks.forEach((d) => {
          d.parts.forEach((part) => {
            const dev = '/dev/' + part.name;
            const type = st.lvm.pvs.includes(dev) ? 'LVM2_member'
              : (st.formatted.find(f => f.dev === dev) || {}).type || 'ext4';
            lines.push(`${dev}: UUID="${uuid(part.name)}" TYPE="${type}"`);
          });
          const dev = '/dev/' + d.name;
          if (!d.parts.length) {
            const fmt = st.formatted.find(f => f.dev === dev);
            if (st.lvm.pvs.includes(dev)) lines.push(`${dev}: UUID="${uuid(d.name)}" TYPE="LVM2_member"`);
            else if (fmt) lines.push(`${dev}: UUID="${uuid(d.name)}" TYPE="${fmt.type}"`);
          }
        });
        Object.entries(st.lvm.lvs).forEach(([name, lv]) => {
          lines.push(`/dev/mapper/${lv.vg}-${name}: UUID="${uuid(name)}" TYPE="ext4"`);
        });
        out = lines;
        break;
      }
      case 'pvcreate': st.lvm.pvs.push(args[0]); out = [OK(`Physical volume "${args[0]}" successfully created.`)]; break;
      case 'vgextend': {
        const vg = st.lvm.vgs[args[0]];
        if (!vg) { out = [E(`Volume group "${args[0]}" not found`)]; break; }
        const pv = args[1];
        if (!st.lvm.pvs.includes(pv)) {
          out = [E(`  Physical volume "${pv}" not found.`), D('สร้างเป็น physical volume ก่อนด้วย pvcreate')];
          break;
        }
        if (vg.pvs.includes(pv)) { out = [E(`  Physical volume "${pv}" อยู่ใน ${args[0]} อยู่แล้ว`)]; break; }
        vg.pvs.push(pv);
        const disk = st.disks.find(d => '/dev/' + d.name === pv);
        const add = toKiB(disk ? disk.size : '20G');
        vg.size = humanKiB(toKiB(vg.size) + add);
        vg.free = humanKiB(toKiB(vg.free) + add);
        out = [OK(`Volume group "${args[0]}" successfully extended`)];
        break;
      }
      case 'vgs': {
        const lvs = allLvs();
        out = ['  VG       #PV #LV #SN Attr   VSize  VFree',
          ...Object.entries(allVgs()).map(([k, v]) => `  ${pad(k, 8)} ${lpad(v.pvs.length, 3)} ${lpad(Object.values(lvs).filter(l => l.vg === k).length, 3)}   0 wz--n- ${pad(v.size, 6)} ${v.free}`)];
        break;
      }
      case 'pvs': {
        // ขนาดของแต่ละ PV มาจากดิสก์จริง ส่วนพื้นที่ว่างของ VG จะเหลืออยู่ที่ PV ตัวท้ายที่เพิ่มเข้ามา
        // (LVM จัดสรรเรียงไปข้างหน้า) — ผลรวมจึงตรงกับที่ vgs รายงาน
        const sizeOf = (pv) => {
          for (const d of st.disks) {
            if ('/dev/' + d.name === pv) return toKiB(d.size);
            const part = d.parts.find(x => '/dev/' + x.name === pv);
            if (part) return toKiB(part.size);
          }
          return toKiB('40G');
        };
        const vgsAll = allVgs();
        const vgOf = (pv) => Object.keys(vgsAll).find(k => vgsAll[k].pvs.includes(pv)) || '';
        const freeLeft = {};
        Object.entries(vgsAll).forEach(([k, v]) => { freeLeft[k] = toKiB(v.free); });
        const freeOf = {};
        [...st.lvm.pvs].reverse().forEach((pv) => {
          const vg = vgOf(pv);
          if (!vg) { freeOf[pv] = sizeOf(pv); return; }        // ยังไม่ได้เข้า VG ก็ว่างทั้งก้อน
          const take = Math.min(freeLeft[vg] || 0, sizeOf(pv));
          freeOf[pv] = take;
          freeLeft[vg] -= take;
        });
        out = ['  PV         VG      Fmt  Attr PSize   PFree',
        ...st.lvm.pvs.map((pv) => {
          const vg = vgOf(pv);
          return `  ${pad(pv, 10)} ${pad(vg || '', 7)} lvm2 ${vg ? 'a--' : '---'}  ${pad(humanKiB(sizeOf(pv)), 7)} ${humanKiB(freeOf[pv])}`;
        })];
        break;
      }
      case 'lvs': out = ['  LV     VG      Attr       LSize  Pool Origin',
      ...Object.entries(allLvs()).map(([k, v]) => `  ${pad(k, 6)} ${pad(v.vg, 7)} -wi-ao---- ${v.size}`)]; break;
      case 'lvextend': {
        const target = args.filter(a => !a.startsWith('-')).pop();
        const name = String(target).split('/').pop();
        const lv = st.lvm.lvs[name] || (st.lvs || {})[name];
        if (!lv) { out = [E(`Logical volume "${target}" not found.`)]; break; }
        const vg = st.lvm.vgs[lv.vg];
        const free = toKiB(vg ? vg.free : 0);
        // -l +100%FREE = เอาที่ว่างทั้งหมดของ VG · -L +20G = ระบุขนาดเอง
        const sized = args.find(a => /^\+?[\d.]+[KMGT]i?B?$/i.test(a));
        const add = /%FREE/i.test(args.join(' ')) || !sized ? free : toKiB(sized);
        if (add <= 0) { out = [E('  Insufficient free space: 0 extents needed, but only 0 available')]; break; }
        if (add > free) {
          out = [E(`  Insufficient free space: ต้องการ ${humanKiB(add)} แต่ ${lv.vg} เหลือ ${humanKiB(free)}`),
            D('เพิ่มดิสก์เข้า volume group ด้วย pvcreate + vgextend ก่อน')];
          break;
        }
        lv.size = humanKiB(toKiB(lv.size) + add);
        if (vg) vg.free = humanKiB(free - add);
        lv.pendingResize = true;
        lv.pendingGrow = (lv.pendingGrow || 0) + add;
        out = [OK(`Size of logical volume ${lv.vg}/${name} changed to ${lv.size}.`),
        OK('Logical volume successfully resized.'),
        D('อย่าลืมขยาย filesystem ด้วย resize2fs หรือ xfs_growfs — ไม่งั้น df ยังเห็นขนาดเท่าเดิม')];
        break;
      }
      case 'resize2fs': case 'xfs_growfs': {
        const arg = args.find(a => !a.startsWith('-'));
        const byPath = arg ? Object.entries(st.lvm.lvs)
          .find(([nm, l]) => String(arg).endsWith(nm) || arg === l.path) : null;
        const entry = byPath || Object.entries(st.lvm.lvs).find(([, l]) => l.pendingResize);
        const lv = entry ? entry[1] : null;
        if (!lv) { out = [E(`${cmd}: ไม่พบ logical volume ตามที่ระบุ`)]; break; }
        if (!lv.pendingResize) {
          out = [D('The filesystem is already the requested size. Nothing to do!')];
          break;
        }
        // ตรงนี้คือหัวใจของ lab: พื้นที่ใหม่จะโผล่ใน df ก็ต่อเมื่อขยาย filesystem แล้วเท่านั้น
        const target = st.filesystems.find(f => f.mp === lv.mp
          || f.dev === `/dev/mapper/${lv.vg}-${entry[0]}`);
        if (target) {
          target.size += lv.pendingGrow || 0;
          target.avail += lv.pendingGrow || 0;
          target.inodes += Math.round((lv.pendingGrow || 0) / 16);
        }
        lv.pendingResize = false;
        lv.pendingGrow = 0;
        out = [OK(`The filesystem on /dev/mapper/${lv.vg}-${entry[0]} is now ${Math.round((target ? target.size : 0) / 4)} (4k) blocks long.`)];
        break;
      }
      case 'timedatectl': {
        if (args[0] === 'set-timezone') { st.timezone = args[1]; out = []; break; }
        if (args[0] === 'set-ntp') { st.ntpSync = /true|1|yes/i.test(args[1]); out = []; break; }
        out = [`               Local time: Fri 2026-08-21 09:41:33 +07`,
          `           Universal time: Fri 2026-08-21 02:41:33 UTC`,
          `                Time zone: ${st.timezone} (+07, +0700)`,
          `System clock synchronized: ${st.ntpSync ? 'yes' : 'no'}`,
          `              NTP service: ${st.ntpSync ? 'active' : 'inactive'}`];
        break;
      }
      case 'ssh-keygen': {
        const home = st.env.HOME;
        let ssh = node(home + '/.ssh');
        if (!ssh) { const p2 = node(home); if (p2) { p2.children['.ssh'] = dir({}, '700', st.user); ssh = p2.children['.ssh']; } }
        const typ = args.includes('-t') ? args[args.indexOf('-t') + 1] : 'rsa';
        ssh.children[`id_${typ}`] = file('-----BEGIN OPENSSH PRIVATE KEY-----\n...\n', '600', st.user);
        ssh.children[`id_${typ}.pub`] = file(`ssh-${typ} AAAAC3NzaC1lZDI1NTE5AAAAI${st.user}@${st.hostname}\n`, '644', st.user);
        out = [`Generating public/private ${typ} key pair.`,
        `Your identification has been saved in ${home}/.ssh/id_${typ}`,
        `Your public key has been saved in ${home}/.ssh/id_${typ}.pub`];
        break;
      }
      case 'docker': {
        const sub = args[0];
        if (sub === 'ps') {
          // เทียบแบบขึ้นต้นด้วย Up เพราะสถานะจริงเขียนว่า "Up 6 days" ไม่ใช่ "Up" เฉย ๆ
          // ของเดิมเทียบเท่ากันเป๊ะ container ที่ lab วางไว้จึงไม่เคยโผล่
          const list = st.containers.filter(c => args.includes('-a') || /^Up\b/.test(c.state || ''));
          out = ['CONTAINER ID   IMAGE                  STATUS      PORTS                NAMES',
            ...list.map((c, i) => `${pad('a1b2c3d' + i, 14)} ${pad(c.image, 22)} ${pad(c.state, 11)} ${pad(c.ports || '', 20)} ${c.name}`)];
          if (list.length === 0) out.push(D('(ยังไม่มี container)'));
          break;
        }
        if (sub === 'images') { out = ['REPOSITORY   TAG            IMAGE ID       SIZE', ...st.images.map(i => `${pad(i.split(':')[0], 12)} ${pad(i.split(':')[1] || 'latest', 14)} ${'e3f1a2b4c5d6'} ${'48.2MB'}`)]; break; }
        if (sub === 'run') {
          const ni = args.indexOf('--name');
          const pi = args.indexOf('-p');
          const image = args.filter(a => !a.startsWith('-')).slice(1).find(a => st.images.some(i => i.startsWith(a.split(':')[0])));
          if (!image) { out = [E('Unable to find image locally — ลอง docker images เพื่อดู image ที่มี')]; break; }
          const name = ni >= 0 ? args[ni + 1] : 'container' + (st.containers.length + 1);
          st.containers.push({ name, image, state: 'Up', ports: pi >= 0 ? args[pi + 1] : '' });
          out = [OK('a1b2c3d4e5f6' + name)];
          break;
        }
        if (sub === 'stop' || sub === 'rm') {
          const c = st.containers.find(x => x.name === args[1]);
          if (!c) { out = [E(`Error: No such container: ${args[1]}`)]; break; }
          if (sub === 'stop') c.state = 'Exited'; else st.containers = st.containers.filter(x => x !== c);
          out = [args[1]];
          break;
        }
        if (sub === 'logs') out = [D(`(log ของ container ${args[args.length - 1]})`), '2026/08/21 09:41:33 [notice] start worker processes'];
        else if (sub === 'stats') {
          const up = st.containers.filter(c => /^Up\b/.test(c.state || ''));
          out = ['CONTAINER   CPU %   MEM USAGE / LIMIT   NET I/O',
            ...up.map(c => `${pad(c.name, 11)} ${lpad((c.cpu ?? 0.05).toFixed(2) + '%', 6)}  ${pad((c.mem || '12.4MiB') + ' / 1.9GiB', 18)}  1.2kB / 850B`)];
          if (!up.length) out.push(D('(ยังไม่มี container ที่รันอยู่)'));
        }
        else out = [D('docker: รองรับ ps, images, run, stop, rm, logs, stats')];
        break;
      }
      case 'fail2ban-client': {
        if (args[0] === 'status') {
          // service ถูกสั่ง start แล้วก็ถือว่าใช้ได้ ไม่ต้องพึ่ง flag แยกอีกตัว
          out = (st.fail2ban.active || (st.services.fail2ban || {}).active)
            ? ['Status', '|- Number of jail:\t1', '`- Jail list:\tsshd']
            : [E('ERROR   Failed to access socket path — ยังไม่ได้เริ่ม service fail2ban')];
          break;
        }
        out = [D('(fail2ban-client: รองรับ status)')];
        break;
      }
      case 'getenforce': out = [st.selinux]; break;
      case 'setenforce': st.selinux = args[0] === '1' ? 'Enforcing' : 'Permissive'; out = []; break;
      case 'curl': out = curlCmd(args); break;
      case 'dig': out = digCmd(args); break;
      case 'nslookup': out = nslookupCmd(args); break;
      case 'host': out = hostCmd(args); break;
      case 'traceroute': out = [`traceroute to ${args[0] || '8.8.8.8'} (${args[0] || '8.8.8.8'}), 30 hops max`,
        ` 1  ${st.gateway} (${st.gateway})  0.412 ms  0.388 ms`,
        ` 2  10.0.0.1 (10.0.0.1)  4.221 ms  4.115 ms`,
      ` 3  ${args[0] || '8.8.8.8'} (${args[0] || '8.8.8.8'})  11.902 ms  11.774 ms`]; break;
      case 'nmcli': {
        if (args[0] === 'con' && args[1] === 'mod') {
          const ai = args.findIndex(a => a === 'ipv4.addresses');
          const gi = args.findIndex(a => a === 'ipv4.gateway');
          const dev = args[2];
          st.ifaces[dev] ||= { up: true, mac: '00:0c:29:aa:bb:cc' };
          if (ai > 0) { const m = args[ai + 1].match(/^(\d+\.\d+\.\d+\.\d+)\/(\d+)$/); if (m) { st.ifaces[dev].ip = m[1]; st.ifaces[dev].prefix = +m[2]; } }
          if (gi > 0) st.gateway = args[gi + 1];
          out = [];
          break;
        }
        if (args[0] === 'con' && args[1] === 'up') { out = [OK('Connection successfully activated')]; break; }
        out = ['DEVICE  TYPE      STATE      CONNECTION',
          ...Object.keys(st.ifaces).map(k => `${pad(k, 7)} ${pad(k === 'lo' ? 'loopback' : 'ethernet', 9)} ${pad(st.ifaces[k].up ? 'connected' : 'disconnected', 10)} ${k}`)];
        break;
      }
      // ---------------- เครื่องมือด้าน Security / Forensics ----------------
      case 'awk': {
        // เดิมอ่านแต่ stdin ทำให้ awk '{print $1}' access.log (รูปแบบที่ใช้กันที่สุด) ไม่ได้อะไรเลย
        const fi = args.indexOf('-F');
        const fileArg = args.filter((a, i) => !a.startsWith('-') && i !== fi + 1 && !/\{/.test(a))[0];
        const fnode = fileArg ? node(fileArg) : null;
        if (fileArg && !fnode) { out = [E(`awk: cannot open ${fileArg} (No such file or directory)`)]; break; }
        const src = fnode ? fnode.content.replace(/\n$/, '').split('\n') : (stdin || []);
        const fs2 = fi >= 0 ? args[fi + 1].replace(/^["']|["']$/g, '') : /\s+/;
        const prog = args.filter(a => /\{/.test(a)).join(' ') || '';
        const m = String(prog).match(/print\s+\$(\d+)/);
        if (!m) { out = [D('(lab นี้รองรับ awk เฉพาะรูปแบบ \'{print $N}\')')]; break; }
        const col = +m[1];
        out = src.map(l => (col === 0 ? l : (String(l).trim().split(fs2)[col - 1] ?? '')));
        break;
      }
      case 'nmap': out = nmapCmd(args); break;
      case 'tcpdump': {
        const ii = args.indexOf('-i');
        const iface = ii >= 0 ? args[ii + 1] : 'any';
        if (iface !== 'any' && !st.ifaces[iface]) { out = [E(`tcpdump: ${iface}: No such device exists`)]; break; }
        out = [`tcpdump: verbose output suppressed, use -v[v]... for full protocol decode`,
          `listening on ${iface}, link-type EN10MB (Ethernet), snapshot length 262144 bytes`,
          '09:41:33.104821 IP 192.168.10.55.51022 > 192.168.10.20.22: Flags [P.], length 96',
          '09:41:33.104988 IP 192.168.10.20.22 > 192.168.10.55.51022: Flags [.], ack 96',
          '09:41:34.221004 IP 45.9.148.3.40122 > 192.168.10.20.22: Flags [S], seq 1042, length 0',
          '09:41:34.221156 IP 45.9.148.3.40124 > 192.168.10.20.22: Flags [S], seq 1043, length 0',
          '09:41:34.221302 IP 45.9.148.3.40126 > 192.168.10.20.22: Flags [S], seq 1044, length 0',
          '', '6 packets captured'];
        break;
      }
      case 'sha256sum': case 'md5sum': {
        const f = args.filter(a => !a.startsWith('-'));
        if (!f.length) { out = [E(`${cmd}: ต้องระบุไฟล์`)]; break; }
        out = f.map(x => {
          const n = node(x);
          if (!n) return E(`${cmd}: ${x}: No such file or directory`);
          let hsh = 0;
          const content = n.t === 'd' ? x : n.content;
          for (let i = 0; i < content.length; i++) hsh = (hsh * 31 + content.charCodeAt(i)) >>> 0;
          const len = cmd === 'md5sum' ? 32 : 64;
          const hex = hsh.toString(16).padStart(8, '0').repeat(Math.ceil(len / 8)).slice(0, len);
          return `${hex}  ${x}`;
        });
        break;
      }
      case 'last': case 'lastb': {
        out = cmd === 'last'
          ? ['student  pts/0        192.168.10.55    Fri Aug 21 09:12   still logged in',
            'root     pts/1        192.168.10.55    Fri Aug 21 08:40 - 08:55  (00:15)',
            'reboot   system boot  5.15.0-105       Fri Aug 21 08:31   still running', '',
            'wtmp begins Mon Aug 18 07:02:11 2026']
          : [E('admin    ssh:notty    45.9.148.3       Fri Aug 21 09:13 - 09:13  (00:00)'),
            E('admin    ssh:notty    45.9.148.3       Fri Aug 21 09:13 - 09:13  (00:00)'),
            E('root     ssh:notty    45.9.148.3       Fri Aug 21 09:14 - 09:14  (00:00)'),
            '', 'btmp begins Fri Aug 21 09:13:55 2026'];
        break;
      }
      case 'who': out = [`${st.user}   pts/0        2026-08-21 09:12 (192.168.10.55)`]; break;
      case 'w': out = [' 09:41:33 up 3 days,  4:12,  1 user,  load average: 0.08, 0.12, 0.09',
        'USER     TTY      FROM             LOGIN@   IDLE   WHAT',
        `${pad(st.user, 8)} pts/0    192.168.10.55    09:12    0.00s  w`]; break;
      case 'iptables': case 'nft': {
        // -n = ไม่แปลงเป็นชื่อ ทั้งฝั่ง address และฝั่งพอร์ต (ของจริงเร็วขึ้นเพราะไม่ต้องรอ DNS)
        const num = args.includes('-n') || args.includes('--numeric');
        const anywhere = num ? '0.0.0.0/0' : 'anywhere';
        const portText2 = (v) => (num ? String(v) : (PORT_NAME[v] || String(v)));
        out = ['Chain INPUT (policy ' + (st.ufw.active ? 'DROP' : 'ACCEPT') + ')',
          'target     prot opt source               destination',
          ...st.ufw.rules.map(r => `${pad(r.action === 'allow' ? 'ACCEPT' : 'DROP', 10)} tcp  --  ${pad(/^[\d.]+$/.test(r.from) ? r.from : anywhere, 20)} ${pad(anywhere, 11)} tcp dpt:${portText2(r.to)}`),
          '', 'Chain FORWARD (policy DROP)', 'Chain OUTPUT (policy ACCEPT)'];
        break;
      }
      case 'lynis': {
        const score = 45 + (st.ufw.active ? 12 : 0) + (st.sysctl['net.ipv4.tcp_syncookies'] === '1' ? 8 : 0)
          + (st.services.auditd.active ? 10 : 0) + (st.services.fail2ban.active ? 8 : 0);
        out = ['[ Lynis 3.0.9 ]', '', '  - Performing system checks...',
          '  [+] Boot and services                                    [ DONE ]',
          '  [+] Kernel hardening                                     [ DONE ]',
          '  [+] Authentication                                       [ DONE ]',
          '  [+] Networking                                           [ DONE ]', '',
          '  Warnings:',
          ...(st.ufw.active ? [] : [E('  ! ไม่พบ firewall ที่ทำงานอยู่ [FIRE-4512]')]),
          ...(st.services.auditd.active ? [] : [E('  ! auditd ไม่ทำงาน — ไม่มี audit trail [ACCT-9628]')]),
          ...(st.smb1 === false ? [] : []),
          '', { s: `  Hardening index : ${Math.min(score, 100)} [${'#'.repeat(Math.floor(score / 10))}${'.'.repeat(10 - Math.floor(score / 10))}]`, c: score >= 70 ? 'okc' : 'hl' }];
        break;
      }
      case 'rkhunter': case 'chkrootkit': {
        out = ['Checking system commands...', '  Performing check of known rootkit files and directories',
          '  /usr/bin/ls                    [ OK ]', '  /usr/bin/ps                    [ OK ]',
          '  /usr/sbin/sshd                 [ OK ]', '',
          'Checking for suspicious files...',
          node('/tmp/.hidden') ? E('  พบไฟล์ซ่อนที่น่าสงสัย: /tmp/.hidden') : '  ไม่พบไฟล์ที่น่าสงสัยใน /tmp',
          '', OK('System checks summary: ' + (node('/tmp/.hidden') ? '1 warning' : 'no warnings found'))];
        break;
      }
      case 'aide': {
        // --init คือ "ถ่ายรูประบบไว้เป็นฐานเทียบ" จึงรายงานความต่างไม่ได้ ยังไม่มีอะไรให้เทียบ
        if (args.includes('--init') || args.includes('-i')) {
          writeFile('/var/lib/aide/aide.db.new.gz', '(aide database)\n');
          out = ['Start timestamp: 2026-08-21 09:41:33 +0700 (AIDE 0.17.4)',
            'AIDE initialized database at /var/lib/aide/aide.db.new.gz',
            '', D('เอาไปใช้จริงต้องเปลี่ยนชื่อเป็น aide.db.gz ก่อน แล้วค่อย aide --check ครั้งต่อไป'),
            'Number of entries:\t42891'];
          break;
        }
        out = ['AIDE 0.17.4 found differences between database and filesystem!!',
          '', 'Summary:', '  Total number of entries:\t42891',
          '  Added entries:\t\t' + (node('/tmp/.hidden') ? '1' : '0'),
          '  Removed entries:\t\t0', '  Changed entries:\t\t0'];
        break;
      }
      case 'auditctl': {
        if (args.includes('-l')) {
          out = st.services.auditd.active
            ? ['-w /etc/passwd -p wa -k identity', '-w /etc/sudoers -p wa -k scope', '-a always,exit -F arch=b64 -S execve -k exec']
            : [D('No rules — auditd ยังไม่ทำงาน')];
        } else out = [OK('rule added')];
        break;
      }
      case 'ausearch': {
        out = st.services.auditd.active
          ? ['----', 'time->Fri Aug 21 09:14:02 2026',
            'type=USER_AUTH msg=audit(1755765242.113:842): pid=1470 uid=0 auid=4294967295 ses=4294967295',
            ' msg=\'op=PAM:authentication acct="root" exe="/usr/sbin/sshd" hostname=45.9.148.3 res=failed\'']
          : [E('<no matches> — ต้องเปิด auditd ก่อน')];
        break;
      }
      case 'openssl': {
        if (args[0] === 'x509') {
          // -dates/-subject/-issuer คือการ "ขอเฉพาะส่วนนั้น" ส่วน -text คือกางใบรับรองทั้งใบ
          // เดิมตอบชุดเดียวกันหมด ทำให้ task ที่ให้ดูวันหมดอายุกับดูรายละเอียดเต็มแยกกันไม่ออก
          const dates = ['notBefore=Jan 15 00:00:00 2026 GMT', 'notAfter=Apr 15 23:59:59 2026 GMT'];
          const subj = 'subject=CN = www.company.co.th';
          const issuer = 'issuer=C = US, O = Let\'s Encrypt, CN = R3';
          const pick = ['-dates', '-subject', '-issuer', '-enddate', '-startdate'].filter(x => args.includes(x));
          if (args.includes('-text')) {
            out = ['Certificate:', '    Data:', '        Version: 3 (0x2)',
              '        Serial Number: 04:1f:9c:22:bd:7a:31:ee',
              '    Signature Algorithm: sha256WithRSAEncryption',
              `        Issuer: ${issuer.slice(7)}`, '        Validity',
              `            Not Before: ${dates[0].slice(10)}`, `            Not After : ${dates[1].slice(9)}`,
              `        Subject: ${subj.slice(8)}`,
              '        Subject Public Key Info:', '            Public Key Algorithm: rsaEncryption',
              '                RSA Public-Key: (2048 bit)', '        X509v3 extensions:',
              '            X509v3 Subject Alternative Name:',
              '                DNS:www.company.co.th, DNS:company.co.th'];
          } else if (pick.length) {
            out = [];
            if (args.includes('-dates')) out.push(...dates);
            if (args.includes('-startdate')) out.push(dates[0]);
            if (args.includes('-enddate')) out.push(dates[1]);
            if (args.includes('-subject')) out.push(subj);
            if (args.includes('-issuer')) out.push(issuer);
          } else out = [...dates, subj, issuer];
        } else if (args[0] === 's_client') {
          out = ['CONNECTED(00000003)', 'depth=2 C = US, O = Internet Security Research Group, CN = ISRG Root X1',
            'verify return:1', '---', 'SSL handshake has read 5142 bytes', 'Protocol  : TLSv1.3',
            'Cipher    : TLS_AES_256_GCM_SHA384'];
        } else if (args[0] === 'rand') out = [OK('bR7xK2mQ9vN4pL8sT1wY6zC3fH5jD0gA')];
        else if (args[0] === 'genrsa') {
          const o = args[args.indexOf('-out') + 1];
          const bits = args.find(x => /^\d{4}$/.test(x)) || '2048';
          if (o) writeFile(norm(o), '-----BEGIN PRIVATE KEY-----\n(lab key data)\n-----END PRIVATE KEY-----\n');
          out = [`Generating RSA private key, ${bits} bit long modulus (2 primes)`, '.....++++', 'e is 65537 (0x010001)',
            ...(o ? [OK(`เขียนคีย์ลง ${o} แล้ว`)] : [])];
        } else if (args[0] === 'req') {
          const o = args[args.indexOf('-out') + 1];
          if (args.includes('-new') && o) {
            writeFile(norm(o), '-----BEGIN CERTIFICATE REQUEST-----\n(lab csr data)\n-----END CERTIFICATE REQUEST-----\n');
            out = [D('กรอกข้อมูลองค์กรสำหรับใบรับรอง (lab นี้ใส่ค่าตัวอย่างให้แล้ว)'),
              'Country Name (2 letter code) [TH]:', 'Organization Name [Example Co., Ltd.]:',
              'Common Name (e.g. server FQDN) [www.example.co.th]:', OK(`สร้าง CSR ที่ ${o} แล้ว`)];
          } else {
            out = ['Certificate Request:', '    Data:', '        Version: 1 (0x0)',
              '        Subject: C = TH, O = Example Co., Ltd., CN = www.example.co.th',
              '        Subject Public Key Info:', '            Public Key Algorithm: rsaEncryption',
              '                RSA Public-Key: (2048 bit)'];
          }
        } else if (args[0] === 'verify') {
          const f = args.filter(x => !x.startsWith('-'))[1];
          out = node(norm(f || '')) ? [OK(`${f}: OK`)] : [E(`${f}: ไม่พบไฟล์`)];
        } else if (args[0] === 'enc') {
          const o = args[args.indexOf('-out') + 1];
          const i = args[args.indexOf('-in') + 1];
          if (i && !node(norm(i))) { out = [E(`openssl: ${i}: No such file or directory`)]; break; }
          if (o) writeFile(norm(o), 'Salted__(ciphertext)\n');
          out = [OK(o ? `เข้ารหัสแล้วเขียนลง ${o}` : 'เข้ารหัสแล้ว')];
        } else if (/^(sha256|sha1|md5|dgst)$/.test(args[0])) {
          const f = args.filter(x => !x.startsWith('-') && x !== args[0])[0];
          const n = f && node(norm(f));
          out = n ? [`SHA256(${f})= 9f2c4a1e7b3d5068ac91fe4472bd8e0351c6a7d9f0b2e4318c5a6d7e8f901234`]
            : [E(`openssl: ${f || '(ไม่ได้ระบุไฟล์)'}: No such file or directory`)];
        } else out = [D('openssl: lab นี้รองรับ x509, s_client, rand, genrsa, req, verify, enc, sha256')];
        break;
      }
      case 'file': {
        const n = node(args[0]);
        out = n ? [`${args[0]}: ${n.t === 'd' ? 'directory' : /^#!/.test(n.content) ? 'Bourne-Again shell script, ASCII text executable' : 'ASCII text'}`]
          : [E(`${args[0]}: cannot open (No such file or directory)`)];
        break;
      }
      case 'strings': {
        const n = node(args[0]);
        out = n && n.t === 'f' ? n.content.split('\n').filter(l => l.trim().length > 3) : [E(`strings: ${args[0]}: No such file`)];
        break;
      }
      case 'chage': {
        // แยกค่าที่ตามหลัง flag ออกก่อน ไม่งั้น chage -M 90 -W 7 somchai จะเข้าใจว่า user คือ "90"
        const FLAGV = new Set(['-m', '-M', '-W', '-E', '-I', '-d']);
        const rest = [];
        for (let k = 0; k < args.length; k++) {
          if (FLAGV.has(args[k])) { k++; continue; }
          if (!args[k].startsWith('-')) rest.push(args[k]);
        }
        const u = rest[0];
        if (u && st.users[u] && args.some(x => FLAGV.has(x))) {
          const g = f => { const i = args.indexOf(f); return i >= 0 ? args[i + 1] : null; };
          const p = (st.users[u].pwAge ||= {});
          if (g('-M')) p.max = +g('-M');
          if (g('-m')) p.min = +g('-m');
          if (g('-W')) p.warn = +g('-W');
          if (g('-E')) p.expire = g('-E');
          out = [];
          break;
        }
        out = st.users[u]
          ? [`Last password change\t\t\t\t\t: Aug 01, 2026`, `Password expires\t\t\t\t\t: never`,
            `Password inactive\t\t\t\t\t: never`, `Account expires\t\t\t\t\t\t: never`,
            `Minimum number of days between password change\t\t: 0`,
            `Maximum number of days between password change\t\t: 99999`]
          : [E(`chage: user '${u}' does not exist`)];
        break;
      }
      case 'clear': out = ['\x00CLEAR']; break;
      case 'exit': case 'logout': out = [D('(ออกจาก shell)')]; break;
      case 'man': out = [D(`ดู help ของ ${args[0] || 'command'} — ใน lab ใช้ ? เพื่อดูคำสั่งที่รองรับ`)]; break;
      case 'help': case '?': out = helpList(); break;
      default:
        out = [E(`${cmd}: command not found`)];
        st.lastCode = 127;
    }

    if (redirect === '/dev/null') return [];     // ทิ้งผลลัพธ์ ไม่ใช่สร้างไฟล์ชื่อ null จริง ๆ
    if (redirect) {
      // stderr ไม่ไหลลงไฟล์ (ของจริงต้องเขียน 2> เอง) — คำสั่งที่พังจึงได้ไฟล์ว่าง
      // และ error ยังโผล่บนจอ ไม่ถูกกลืนหายจนดูเหมือนคำสั่งทำงานสำเร็จ
      const isErr = o => o && typeof o === 'object' && o.c === 'err';
      const errs = out.filter(isErr);
      out = out.filter(o => !isErr(o));
      const txt = out.map(o => (typeof o === 'string' ? o : o.s)).join('\n') + '\n';
      writeFile(redirect, txt, append);
      return errs;
    }
    return out;
  }

  function exec(raw) {
    const line = raw.trim();
    if (!line) return [];
    st.history.push(line);
    if (line === '?') return helpList();

    // pipes
    // ตัดท่อเฉพาะที่อยู่นอกเครื่องหมายคำพูด — echo "a|b" ต้องไม่ถูกหั่นกลางข้อความ
    const cuts = outsideQuotes(line, /\|/g).map(h => h.i);
    const parts = [];
    let from = 0;
    for (const c of cuts) { parts.push(line.slice(from, c).trim()); from = c + 1; }
    parts.push(line.slice(from).trim());
    let stdin = null, out = [];
    for (const p of parts) {
      out = runOne(p, stdin);
      // ต้นทางพังทั้งอัน — หยุดตรงนี้ ไม่ส่งท่อต่อ ไม่งั้นคำสั่งถัดไปจะพ่นผลออกมา
      // แล้วทั้งบรรทัดถูกนับว่า "รันสำเร็จ" ทั้งที่ผู้เรียนพิมพ์ผิด
      if (out.length && out.every(o => o && typeof o === 'object' && o.c === 'err')) return out;
      stdin = out.map(o => (typeof o === 'string' ? o : o.s));
    }
    return out;
  }

  function helpList() {
    return [
      D('คำสั่งที่ lab นี้รองรับ:'),
      '  ไฟล์/ไดเรกทอรี : ls  cd  pwd  cat  head  tail  touch  mkdir  rm  cp  mv  find  grep  wc  du',
      '  สิทธิ์/ผู้ใช้   : chmod  chown  useradd  usermod  groupadd  passwd  id  whoami  su  sudo',
      '  ระบบ          : systemctl  service  journalctl  ps  df  free  lsblk  uptime  uname  hostnamectl',
      '  เครือข่าย      : ip a  ip r  ip addr add  ip link set  ping  ss  netstat  ufw  firewall-cmd',
      '  อื่น ๆ         : echo  export  env  history  crontab -l  apt  tar  date  clear',
      '  ข้อความ/pipe   : sort  uniq -c  cut -d: -f1  ln -s  stat',
      '  Storage/LVM   : blkid  mount  umount  pvcreate  vgextend  lvextend  resize2fs  pvs  vgs  lvs',
      '  Tuning/เวลา    : sysctl -a  sysctl -w  sysctl --system  timedatectl',
      '  Container     : docker ps  docker images  docker run  docker stop  docker logs  docker stats',
      '  Security      : ssh-keygen  fail2ban-client status  getenforce  setenforce',
      '  Net เพิ่มเติม   : curl  dig  traceroute  nmcli',
      '  Security tools: nmap  tcpdump  lynis  rkhunter  aide  auditctl  ausearch  openssl',
      '  Forensics     : last  lastb  who  w  sha256sum  md5sum  file  strings  awk  iptables -L  chage',
      D('  รองรับ pipe (|) และ redirect (> , >>)'),
    ];
  }

  return {
    state: st,
    prompt,
    exec,
    hint: helpList,
    banner: () => [
      D('Welcome to Ubuntu 22.04.4 LTS (GNU/Linux 5.15.0-105-generic x86_64)'),
      D(' * Documentation:  https://help.ubuntu.com'),
      D(`Last login: Fri Aug 21 09:12:40 2026 from 192.168.10.55`),
      D('พิมพ์ ? เพื่อดูคำสั่งที่รองรับ'),
      '',
    ],
    completePath,
    absolutize,
    completions: () => [
      'ls -la', 'cd /etc', 'pwd', 'cat /etc/os-release', 'cat /etc/passwd', 'grep -i fail /var/log/auth.log',
      'systemctl status sshd', 'systemctl start nginx', 'systemctl enable nginx', 'systemctl restart sshd',
      'ip a', 'ip r', 'ip neigh', 'ip link set ens33 up',
      // มีตัวอย่างของคำสั่งที่มีคำสั่งย่อยไว้ด้วย Tab จะได้เติมคำสั่งย่อยให้ได้
      'docker ps', 'docker images', 'docker stats', 'docker logs web', 'docker stop web',
      'apt update', 'apt list --installed', 'systemctl list-units --type=service', 'ip addr add 192.168.10.30/24 dev ens33', 'ping 8.8.8.8', 'ss -tulpn',
      'useradd -m -s /bin/bash ops1', 'usermod -aG sudo ops1', 'chmod 750 /home/student/scripts',
      'chown student:student /var/www/html', 'df -h', 'free -h', 'ps aux', 'find /etc -name "*.conf"',
      'ufw allow 22/tcp', 'ufw enable', 'ufw status', 'journalctl -u sshd', 'mkdir -p /backup/www',
      'echo "hello" > /tmp/test.txt', 'tail -n 20 /var/log/syslog', 'hostnamectl set-hostname web01',
    ],
  };
}

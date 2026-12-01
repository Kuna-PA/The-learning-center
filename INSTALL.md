# วิธีติดตั้ง — ASD ACADEMY

ติดตั้งด้วย **Docker อย่างเดียว** — ไม่ต้องลง Node ไม่ต้องสนใจว่าเครื่องมี Node เวอร์ชันอะไร
และไม่ต้อง `npm install` เพราะทุกอย่างอยู่ใน image หมดแล้ว

> อยากรันแบบไม่ใช้ Docker ตอนพัฒนา ใช้ `npm start` ได้ (ต้องมี Node 22.5 ขึ้นไป) ดูใน [README](README.md)
> แต่สำหรับการ**ติดตั้งใช้งานจริง** ให้ใช้ Docker ตามคู่มือนี้

---

## 1. สิ่งที่ต้องมี

| | ต้องการ | ตรวจด้วย |
|---|---|---|
| Docker | รุ่นที่มี `docker compose` ในตัว | `docker --version` |
| พื้นที่ดิสก์ | ~700 MB (image + โค้ด) + ฐานข้อมูลที่โตตามจำนวนผู้เรียน | |
| เบราว์เซอร์ | Chrome / Edge / Firefox รุ่นใหม่ | |

```bash
docker --version && docker compose version
```

ถ้ายังไม่มี Docker — ลงด้วยสคริปต์ทางการของ Docker เอง:

```bash
curl -fsSL https://get.docker.com -o /tmp/get-docker.sh
```

สคริปต์นี้รันด้วยสิทธิ์ root เปิดอ่านก่อนได้:

```bash
less /tmp/get-docker.sh
```

```bash
sudo sh /tmp/get-docker.sh
```

ให้ผู้ใช้ปัจจุบันสั่ง docker ได้โดยไม่ต้อง sudo:

```bash
sudo usermod -aG docker $USER && newgrp docker
```

> บน Windows / macOS ให้ลง **Docker Desktop** จาก <https://docker.com> แทน
> คำสั่งหลังจากนี้ใช้ได้เหมือนกันทุกระบบ

---

## 2. เอาไฟล์โปรเจกต์มาวาง

### แบบ A — git (อัปเดตง่ายกว่า)

```bash
sudo git clone https://github.com/Kuna-PA/The-learning-center.git /opt/asd-academy
```

```bash
sudo chown -R $USER:$USER /opt/asd-academy
```

### แบบ B — ไม่มี git / เครือข่ายปิด

ดาวน์โหลด ZIP จากหน้า repo (ปุ่ม **Code → Download ZIP**) หรือคัดลอกโฟลเดอร์ทั้งก้อนมาจากเครื่องที่มีอยู่แล้ว

> ถ้าคัดลอกจากเครื่องอื่น **ไม่ต้องเอาโฟลเดอร์ `data-db/` และ `backup/` มาด้วย**
> นั่นคือฐานข้อมูลผู้ใช้ของเครื่องนั้น เครื่องใหม่จะสร้างของตัวเองให้อัตโนมัติ

---

## 3. สั่งรัน

```bash
cd /opt/asd-academy && docker compose up -d --build
```

ครั้งแรกจะใช้เวลาสักพักเพราะต้องโหลด image ของ Node ครั้งต่อไปจะเร็วมาก

```bash
docker compose logs
```

จะได้ข้อความแบบนี้:

```
asd-academy  | ASD ACADEMY พร้อมใช้งานที่  http://localhost:5173
asd-academy  | ฐานข้อมูล: /data/learning-center.db
asd-academy  |
asd-academy  |   สร้างบัญชีผู้ดูแลระบบให้แล้ว:
asd-academy  |     ชื่อผู้ใช้ : admin
asd-academy  |     รหัสผ่าน  : xUywaHeu1Lmr
asd-academy  |     รหัสนี้แสดงครั้งเดียวเท่านั้น และต้องเปลี่ยนทันทีที่ล็อกอินครั้งแรก
```

แล้วเปิดเบราว์เซอร์ไปที่ <http://localhost:5173>

### ล็อกอินครั้งแรก

1. **คัดลอกรหัสผ่านจาก log ไว้ก่อน** — มันแสดงครั้งเดียวจริง ๆ (ไม่ได้เก็บไว้ที่ไหนเลย)
2. ล็อกอินด้วย `admin` + รหัสนั้น
3. ระบบจะบังคับให้ตั้งรหัสใหม่ทันที (อย่างน้อย 8 ตัวอักษร) ยังทำอะไรอื่นไม่ได้จนกว่าจะตั้งเสร็จ

ถ้าเผลอปิดไปก่อนคัดลอกรหัส ไม่ต้องลบอะไร — สั่งรีเซ็ตได้เลย:

```bash
docker compose exec asd-academy npm run reset-password -- admin
```

### ตั้งรหัส admin เองตั้งแต่แรก

แก้ `docker-compose.yml` เอาเครื่องหมาย `#` หน้าบรรทัด `LC_ADMIN_PASSWORD` ออกแล้วใส่รหัสที่ต้องการ
(ต้องยาว 8 ตัวขึ้นไป ไม่งั้นระบบจะสุ่มให้แทน) — ต้องทำ**ก่อน**สั่ง up ครั้งแรก
เพราะตัวแปรนี้มีผลเฉพาะตอนสร้างบัญชีครั้งแรกเท่านั้น

### ให้คนอื่นในวงเข้ามาใช้ด้วย

หาไอพีของเครื่อง:

```bash
hostname -I
```

แล้วให้ผู้อบรมเข้าที่ `http://<ไอพีเครื่องนี้>:5173`

ถ้าเปิดไฟร์วอลล์ไว้ ต้องเปิดพอร์ตก่อน:

```bash
sudo ufw allow 5173/tcp
```

---

## 4. ตัวแปรแวดล้อม

แก้ในส่วน `environment:` ของ `docker-compose.yml` แล้วสั่ง `docker compose up -d` ใหม่

| ตัวแปร | ค่าเริ่มต้น | ใช้ทำอะไร |
|---|---|---|
| `LC_OPEN_REGISTER` | `0` (ปิดไว้ใน compose) | `1` = เปิดให้คนนอกกดสมัครเองได้ |
| `LC_ADMIN_PASSWORD` | สุ่มให้ | รหัส admin ตอนสร้างครั้งแรกเท่านั้น · สั้นกว่า 8 ตัวจะสุ่มให้แทน |
| `LC_SECURE_COOKIE` | ตรวจเอง | `1` = บังคับติด `Secure` ที่คุกกี้ (ใช้เมื่อ reverse proxy ไม่ส่ง `X-Forwarded-Proto`) |
| `LC_TRUST_PROXY` | `0` | `1` = เชื่อ `X-Forwarded-For` ตอนนับการเดารหัส — **เปิดเฉพาะเมื่อมี reverse proxy จริง** ไม่งั้นคนยิงปลอม IP หนีการล็อกได้ |
| `LC_REQUIRE_MFA` | `1` | `0` = ไม่บังคับลงทะเบียนยืนยันสองขั้นตอน (ใช้เมื่อผู้เรียนไม่มีมือถือ) |
| `LC_BASE_URL` | เดาจากหัว `Host` | ที่อยู่เว็บสำหรับประกอบลิงก์ในอีเมล เช่น `https://asd-academy.com` — **ตั้งเสมอเมื่อขึ้นอินเทอร์เน็ตจริง** |
| `LC_SMTP_HOST` | ไม่ตั้ง | เซิร์ฟเวอร์อีเมลขาออก · ไม่ตั้ง = ไม่ส่งเมล แต่ระบบยังคืนลิงก์ให้คัดลอกส่งเอง |
| `LC_SMTP_PORT` | `587` | `465` = TLS ตั้งแต่แรก · `587` = STARTTLS · `25` = ไม่เข้ารหัส |
| `LC_SMTP_SECURE` | `auto` | เดาจากพอร์ต · ตั้งเองได้เป็น `tls` / `starttls` / `none` |
| `LC_SMTP_USER` · `LC_SMTP_PASS` | ไม่ตั้ง | บัญชีสำหรับยืนยันตัวตน · ไม่ตั้ง = ไม่ยืนยันตัวตน (relay ภายใน) |
| `LC_SMTP_FROM` | ใช้ค่า `LC_SMTP_USER` | ผู้ส่งที่ผู้รับเห็น เช่น `ศูนย์ฝึกอบรม ASD <noreply@asd-academy.com>` |
| `LC_INVITE_TTL_HOURS` | `72` | อายุลิงก์เชิญ (ชั่วโมง) · 1–336 |
| `PORT` · `LC_DATA_DIR` | `5173` · `/data` | ตั้งไว้ใน Dockerfile แล้ว ไม่ต้องแก้ |

เปลี่ยนพอร์ตที่เปิดออกนอกเครื่อง ให้แก้ฝั่งซ้ายของ `ports:` ใน compose เช่น `"8080:5173"`

### ตั้งค่าอีเมล เพื่อให้ผู้เรียนตั้งรหัสผ่านเอง

ค่าเริ่มต้นของการเพิ่มผู้ใช้คือ **ผู้ดูแลไม่ต้องตั้งรหัสผ่านให้** — กรอกแค่ชื่อผู้ใช้
ชื่อที่แสดง และอีเมล ระบบจะส่งลิงก์ไปให้เจ้าตัวตั้งรหัสผ่านและลงทะเบียน MFA เอง

ทำไมถึงออกแบบแบบนี้ — วิธีเดิมที่ผู้ดูแลตั้งรหัสให้แล้วบอกทางแชต มีปัญหาสองข้อที่แก้ไม่ได้
คือ **ผู้ดูแลรู้รหัสผ่านของทุกคน** (ตรวจสอบย้อนหลังไม่ได้ว่าใครเป็นคนทำอะไร) และ
**รหัสค้างอยู่ในประวัติแชตตลอดไป** ลิงก์เชิญใช้ได้ครั้งเดียวแล้วตายทันที
และตัวระบบเองก็ไม่เคยรู้รหัสของผู้เรียนเลย

**ลิงก์เชิญทำงานยังไง**

1. ผู้ดูแลกด **สร้างและส่งลิงก์** → ระบบสร้างบัญชีพร้อมรหัสผ่านสุ่มที่ไม่มีใครรู้
2. ออกโทเคนสุ่ม 32 ไบต์ เก็บลงฐานเฉพาะ**แฮช**ของมัน (ฐานข้อมูลรั่วก็ใช้ยึดบัญชีไม่ได้)
3. ส่งอีเมลพร้อมลิงก์ `https://<โดเมน>/#/setup/<โทเคน>`
4. ผู้เรียนเปิดลิงก์ → ตั้งรหัสผ่าน → ระบบพาไปลงทะเบียน MFA ต่อทันที
5. ลิงก์ตาย — ใช้ซ้ำไม่ได้ และการออกลิงก์ใหม่จะฆ่าลิงก์เก่าทิ้งเสมอ

**ไม่มีเมลเซิร์ฟเวอร์ก็ใช้ได้** — ไม่ตั้ง `LC_SMTP_HOST` ระบบจะแสดงลิงก์บนหน้าจอ
พร้อมปุ่มคัดลอก ให้ผู้ดูแลส่งต่อเองทางช่องทางภายใน ฟีเจอร์ไม่ล้มทั้งอัน

**ตัวอย่างค่าที่ใช้จริง**

<details>
<summary><b>Gmail / Google Workspace</b></summary>

```yaml
LC_SMTP_HOST: "smtp.gmail.com"
LC_SMTP_PORT: "587"
LC_SMTP_USER: "noreply@yourdomain.com"
LC_SMTP_PASS: "xxxx xxxx xxxx xxxx"
LC_SMTP_FROM: "ศูนย์ฝึกอบรม ASD <noreply@yourdomain.com>"
```

> ต้องใช้ **App Password** ไม่ใช่รหัสผ่านบัญชีจริง — เปิด 2-Step Verification ที่
> myaccount.google.com แล้วสร้าง App Password ขึ้นมาเฉพาะงานนี้
> รหัสบัญชีจริงจะถูก Google ปฏิเสธด้วย `535-5.7.8 Username and Password not accepted`

</details>

<details>
<summary><b>Amazon SES</b> (เข้ากันดีที่สุดถ้าเครื่องอยู่บน AWS อยู่แล้ว)</summary>

```yaml
LC_SMTP_HOST: "email-smtp.ap-southeast-2.amazonaws.com"
LC_SMTP_PORT: "587"
LC_SMTP_USER: "<SES SMTP username>"
LC_SMTP_PASS: "<SES SMTP password>"
LC_SMTP_FROM: "ศูนย์ฝึกอบรม ASD <noreply@asd-academy.com>"
```

สองอย่างที่ต้องทำก่อน ไม่งั้นส่งไม่ออก

1. **ยืนยันโดเมนผู้ส่ง** ใน SES → Verified identities → ใส่ระเบียน DKIM ที่ SES ให้มา
   ลงใน DNS (ถ้าใช้ Cloudflare ก็เพิ่มที่นั่น) ไม่ยืนยันแล้วส่งได้เฉพาะหาที่อยู่ที่ยืนยันไว้
2. **ขอออกจาก sandbox** — SES บัญชีใหม่อยู่ในโหมดทดสอบ ส่งได้เฉพาะอีเมลที่ยืนยันแล้วเท่านั้น
   กด Request production access ใน SES console

> **AWS บล็อกพอร์ต 25 ขาออกของทุก EC2 โดยปริยาย** — อย่าตั้ง `LC_SMTP_PORT: "25"`
> จะค้างจนหมดเวลาแล้วฟ้องว่าต่อไม่ได้ ใช้ 587 หรือ 465 เท่านั้น

</details>

<details>
<summary><b>Mail relay ภายในองค์กร</b> (ไม่ต้องยืนยันตัวตน)</summary>

```yaml
LC_SMTP_HOST: "mail.company.local"
LC_SMTP_PORT: "25"
LC_SMTP_SECURE: "none"
LC_SMTP_FROM: "ASD ACADEMY <asd-academy@company.co.th>"
```

ไม่ต้องใส่ `LC_SMTP_USER` / `LC_SMTP_PASS` เลย

> ระบบจะ**ปฏิเสธการส่งรหัสผ่าน SMTP บนช่องที่ไม่ได้เข้ารหัส** — ถ้าตั้ง `LC_SMTP_USER`
> คู่กับ `LC_SMTP_SECURE: "none"` จะฟ้องทันทีแทนที่จะยกรหัสให้คนดักฟังกลางทาง
> ถ้า relay ใช้ใบรับรองที่ออกเองภายใน ให้ตั้ง `LC_SMTP_INSECURE_TLS: "1"` เพิ่ม

</details>

**ทดสอบว่าส่งได้จริง** — สร้างผู้ใช้ทดสอบที่ใช้อีเมลของตัวเอง ถ้าส่งไม่สำเร็จ
หน้าจอจะขึ้นกล่องสีเหลืองพร้อม**ข้อความผิดพลาดจริงจากเซิร์ฟเวอร์อีเมล** เช่น
`535 Authentication failed` หรือ `ต่อ ... ไม่ได้ภายในเวลาที่กำหนด` ซึ่งบอกได้เลยว่าติดตรงไหน

---

## 5. คำสั่งที่ใช้บ่อย

| คำสั่ง | ทำอะไร |
|---|---|
| `docker compose up -d --build` | สร้างและรัน |
| `docker compose logs -f` | ดู log สด ๆ |
| `docker compose ps` | ดูสถานะและผล healthcheck |
| `docker compose restart` | รีสตาร์ต |
| `docker compose down` | หยุด · **ข้อมูลยังอยู่** |
| `docker compose exec asd-academy npm run backup` | สำรองฐานข้อมูล |
| `docker compose exec asd-academy npm run reset-password -- admin` | รีเซ็ตรหัสผู้ใช้ |

ตรวจว่าระบบยังดีอยู่ไหม:

```bash
curl -s http://localhost:5173/api/health
```

ได้ `ok`, จำนวนผู้ใช้, uptime และสถานะการเปิดสมัครกลับมา

> ⚠️ `docker compose down -v` จะ**ลบ volume ทิ้งด้วย** = บัญชีผู้เรียนและความคืบหน้าหายหมด
> ใช้ตอนอยากเริ่มใหม่จริง ๆ เท่านั้น

---

## 6. ครอบ HTTPS

container เปิดพอร์ต HTTP เปล่า ให้เอา reverse proxy (nginx / Caddy / Traefik) ครอบ
แล้ว proxy มาที่ `localhost:5173` พร้อมส่ง header ต่อไปนี้:

```nginx
proxy_set_header Host              $host;
proxy_set_header X-Real-IP         $remote_addr;
proxy_set_header X-Forwarded-For   $proxy_add_x_forwarded_for;
proxy_set_header X-Forwarded-Proto $scheme;
```

แล้วตั้ง `LC_TRUST_PROXY: "1"` ใน compose เพื่อให้การนับความพยายามเดารหัสเห็น IP จริงของผู้ใช้
(ถ้าไม่ตั้ง ทุกคนจะถูกนับรวมเป็น IP ของ proxy ตัวเดียว)

เมื่อขึ้นอินเทอร์เน็ตแล้วอย่าลืม:
- `LC_OPEN_REGISTER` ต้องเป็น `0` — ไม่ให้คนนอกสมัครบัญชีเอง (ค่าเริ่มต้นเป็น 0 อยู่แล้ว)
- เปลี่ยนรหัส admin ให้เรียบร้อย
- ไม่ต้อง expose พอร์ต 5173 ออกไปตรง ๆ — แก้ `ports:` เป็น `"127.0.0.1:5173:5173"` ให้เข้าได้เฉพาะจากเครื่องเดียวกัน

---

## 7. ฐานข้อมูล · สำรอง · กู้คืน · อัปเกรด

ข้อมูลทั้งหมด (บัญชีผู้ใช้, เซสชัน, ความคืบหน้า, เนื้อหาที่ admin เพิ่มเอง) อยู่ใน
**volume ชื่อ `asd-data`** ที่ mount ไว้ที่ `/data` ใน container —
ไม่ได้อยู่ใน image ฉะนั้นลบ container ทิ้งหรือ build ใหม่ ข้อมูลก็ยังอยู่

> ชื่อไฟล์ยังเป็น `learning-center.db` ตามเดิม **โดยตั้งใจ** — ตอนเปลี่ยนชื่อเว็บเป็น ASD ACADEMY
> ไม่ได้เปลี่ยนชื่อไฟล์นี้ด้วย เพราะจะทำให้ระบบมองไม่เห็นข้อมูลเดิมแล้วสร้างฐานข้อมูลเปล่าขึ้นใหม่

### สำรอง

```bash
docker compose exec asd-academy npm run backup
```

ได้ไฟล์ใน `/data/backup/` ซึ่งอยู่ใน volume เดียวกับข้อมูล — **ทำได้ขณะเซิร์ฟเวอร์ยังทำงาน**
เพราะใช้ backup API ของ SQLite เอง ไม่ใช่การ copy ไฟล์ดิบ (ฐานข้อมูลเปิดโหมด WAL
การคัดลอกแค่ไฟล์ `.db` จะได้ข้อมูลไม่ครบ)

ดึงไฟล์สำรองออกมาเก็บนอกเครื่อง:

```bash
docker compose cp asd-academy:/data/backup ./backup-from-container
```

ตั้งให้สำรองทุกคืนด้วย cron:

```bash
(crontab -l 2>/dev/null; echo "0 23 * * * cd /opt/asd-academy && docker compose exec -T asd-academy npm run backup") | crontab -
```

### กู้คืน

```bash
docker compose cp ./learning-center-20261124-2300.db asd-academy:/data/restore.db
```

```bash
docker compose exec asd-academy sh -c 'rm -f /data/learning-center.db* && mv /data/restore.db /data/learning-center.db'
```

```bash
docker compose restart
```

### อัปเกรดเป็นเวอร์ชันใหม่

ฐานข้อมูลใช้ `CREATE TABLE IF NOT EXISTS` และสร้างตารางที่ยังไม่มีให้เองตอนสตาร์ต
ดังนั้นแค่ดึงโค้ดใหม่แล้ว build ใหม่ ข้อมูลเดิมไม่หายเพราะอยู่คนละที่กับ image

```bash
docker compose exec asd-academy npm run backup
```

```bash
cd /opt/asd-academy && git pull && docker compose up -d --build
```

หลังอัปเดตให้ผู้ใช้กด `Ctrl+Shift+R` หนึ่งครั้ง (หรือรอ toast แจ้งเวอร์ชันใหม่)
เพื่อให้ service worker โหลดไฟล์ใหม่

---

## 8. ปัญหาที่พบบ่อย

| อาการ | สาเหตุ / วิธีแก้ |
|---|---|
| `permission denied while trying to connect to the Docker daemon` | ผู้ใช้ยังไม่อยู่ในกลุ่ม docker — `sudo usermod -aG docker $USER` แล้ว `newgrp docker` หรือล็อกเอาต์เข้าใหม่ |
| `ports are not available ... 5173` | มีโปรแกรมอื่นยึดพอร์ตอยู่ — หาด้วย `ss -ltnp 'sport = :5173'` แล้วปิด หรือเปลี่ยนฝั่งซ้ายของ `ports:` เป็นพอร์ตอื่น |
| container ขึ้นแล้วดับทันที | ดูสาเหตุด้วย `docker compose logs` |
| `docker compose ps` ขึ้น `unhealthy` | แอปไม่ตอบ `/api/health` — ดู log · ถ้าเพิ่งสตาร์ตให้รออีก 30 วินาที |
| ลืม/ไม่ได้คัดลอกรหัส admin | `docker compose exec asd-academy npm run reset-password -- admin` · ข้อมูลผู้เรียนไม่หาย |
| ล็อกอินผิดหลายครั้งแล้วถูกล็อก | ผิด 8 ครั้งต่อบัญชีจะล็อก 5 นาที (ต่อ IP 30 ครั้ง / 10 นาที) — รอให้ครบเวลา หรือ `docker compose restart` เพราะตัวนับอยู่ในหน่วยความจำ |
| คนอื่นในวงเข้าไม่ได้ | ไฟร์วอลล์บล็อก — `sudo ufw allow 5173/tcp` |
| หน้าเว็บไม่อัปเดตหลัง build ใหม่ | service worker แคชไว้ — กด `Ctrl+Shift+R` |
| ฟอนต์ไม่สวยในเครือข่ายปิด | เรียก Google Fonts ไม่ออก ระบบจะใช้ฟอนต์ของเครื่องแทน ใช้งานได้ปกติทุกอย่าง |
| อยากเริ่มใหม่ทั้งหมด | `docker compose down -v` แล้ว `up -d --build` — **ข้อมูลผู้เรียนหายหมด** |

---

## 9. ขึ้น AWS (เปิดให้เข้าจากอินเทอร์เน็ตจริง)

แอปนี้ต้องการสองอย่างที่ serverless ให้ไม่ได้ คือ **process ที่รันค้างไว้** กับ **ดิสก์ถาวร**
(ฐานข้อมูลเป็นไฟล์ SQLite) จึงต้องใช้เครื่องจริง ไม่ใช่ Lambda หรือ App Runner

| บริการ | เหมาะเมื่อ | ราคาคร่าว ๆ |
|---|---|---|
| **EC2** *(คู่มือนี้ใช้ตัวนี้)* | อยากคุมเองทุกอย่าง · มี free tier 12 เดือนแรก | `t3.micro` ~$8/เดือน (ฟรีปีแรก) + ดิสก์ 20GB ~$1.6 |
| **Lightsail** | อยากได้ราคาคงที่ ไม่ต้องคิดเยอะ | $5–10/เดือน รวมดิสก์และทราฟฟิก |

ทั้งสองตัวขั้นตอนหลังจากได้เครื่องมาแล้วเหมือนกันหมด ต่างกันแค่หน้าจอตอนสร้าง

---

### 9.1 สร้างเครื่อง

AWS Console → **EC2** → **Launch instance**

| ช่อง | ใส่อะไร | ทำไม |
|---|---|---|
| Name | `asd-academy` | |
| AMI | **Ubuntu Server 24.04 LTS** | Docker ลงง่าย เอกสารเยอะ |
| Instance type | `t3.micro` (หรือ `t3.small` ถ้าผู้เรียนเกิน 50 คน) | แอปไม่มี dependency เลย กิน RAM น้อยมาก |
| Key pair | สร้างใหม่ แล้ว**เก็บไฟล์ .pem ไว้ให้ดี** | ไฟล์นี้คือกุญแจ SSH ทำหายแล้วเข้าเครื่องไม่ได้อีก |
| Storage | **20 GiB gp3** | 8 GiB เริ่มต้นเล็กไปเมื่อรวม image และไฟล์สำรอง |

**Security group** — เปิดแค่สามพอร์ตนี้พอ

| Type | Port | Source | หมายเหตุ |
|---|---|---|---|
| SSH | 22 | **My IP** | อย่าเปิด `0.0.0.0/0` — จะโดนยิงรหัสทั้งวัน |
| HTTP | 80 | `0.0.0.0/0` | ให้ Caddy ขอใบรับรองได้ และ redirect ไป HTTPS |
| HTTPS | 443 | `0.0.0.0/0` | ทางเข้าจริงของผู้ใช้ |

> **ห้ามเปิดพอร์ต 5173 ออกอินเทอร์เน็ต** — ตัวแอปพูด HTTP เปล่า ต้องให้ Caddy ครอบ HTTPS เท่านั้น

<details>
<summary><b>กดตรงไหนถึงจะได้สามแถวนี้</b></summary>

**ถ้ายังอยู่ในหน้า Launch instance** — เลื่อนไปกล่อง **Network settings** → กด **Edit**
(มุมขวาบนของกล่อง) → จะมีปุ่ม **Add security group rule** ให้กดเพิ่มทีละแถว

**ถ้าสร้างเครื่องไปแล้ว** — EC2 → **Instances** → คลิกเครื่อง → แท็บ **Security** →
คลิกชื่อ security group (ขึ้นต้นด้วย `sg-`) → ปุ่ม **Edit inbound rules** → **Add rule**

แต่ละแถวใส่สามช่อง แล้วกด **Save rules**

| Type | Source | ช่อง Port Range |
|---|---|---|
| `SSH` | `My IP` | เติมให้เอง (22) |
| `HTTP` | `Anywhere-IPv4` | เติมให้เอง (80) |
| `HTTPS` | `Anywhere-IPv4` | เติมให้เอง (443) |

เลือก Type เป็นชื่อโปรโตคอลแล้ว AWS จะเติมเลขพอร์ตให้เอง ไม่ต้องพิมพ์
ส่วน Source เลือก **Anywhere-IPv4** จะได้ `0.0.0.0/0` อัตโนมัติ

> ช่อง **Description** ใส่หรือไม่ใส่ก็ได้ แต่ใส่ไว้ช่วยตัวเองในอนาคต เช่น `caddy acme + redirect`

สั่งจาก AWS CLI แทนก็ได้ ถ้าไม่อยากกดทีละจอ:

```bash
SG=sg-xxxxxxxx                       # ดูได้จากแท็บ Security ของ instance
aws ec2 authorize-security-group-ingress --group-id $SG --protocol tcp --port 80  --cidr 0.0.0.0/0
aws ec2 authorize-security-group-ingress --group-id $SG --protocol tcp --port 443 --cidr 0.0.0.0/0
```

</details>

**ทำไมต้องเปิด 80 ทั้งที่ผู้ใช้เข้าผ่าน 443**

1. **Let's Encrypt ต้องเข้ามาทางพอร์ต 80** — Caddy ใช้วิธี HTTP-01 คือวางไฟล์ไว้ที่
   `http://asd-academy.com/.well-known/acme-challenge/...` แล้วให้ Let's Encrypt
   เข้ามาอ่านเพื่อพิสูจน์ว่าเราคุมโดเมนนี้จริง ปิดพอร์ต 80 = ขอใบรับรองไม่ผ่าน
   และต่ออายุอัตโนมัติทุก 60 วันก็จะไม่ผ่านด้วย
2. **คนพิมพ์ `asd-academy.com` เฉย ๆ เข้ามาทางพอร์ต 80 เสมอ** — Caddy รับแล้วตอบ
   `301` พาไป `https://` ให้เอง ถ้าปิดพอร์ตนี้ คนที่ไม่ได้พิมพ์ `https://` นำหน้าจะเจอหน้าเว็บเปิดไม่ขึ้น

ทั้งสองอย่าง Caddy จัดการให้เองหมด ไม่ต้องเขียน redirect เพิ่มใน Caddyfile

### 9.2 จอง IP ให้อยู่กับที่ (Elastic IP)

EC2 → **Elastic IPs** → Allocate → Associate เข้ากับ instance

ถ้าไม่ทำขั้นนี้ IP จะเปลี่ยนทุกครั้งที่ stop/start เครื่อง แล้ว DNS ที่ชี้ไว้จะพังทันที
Elastic IP ที่ผูกกับเครื่องที่เปิดอยู่ **ไม่เสียเงิน** (เสียเฉพาะตอนจองไว้เฉย ๆ ไม่ได้ใช้)

### 9.3 เข้าเครื่องแล้วลง Docker

ไฟล์ `.pem` คือกุญแจ SSH — AWS ให้ดาวน์โหลด **ครั้งเดียวตอนสร้าง key pair**
ปกติจะอยู่ใน `Downloads` ทำหายแล้วโหลดซ้ำไม่ได้

**macOS / Linux**

```bash
chmod 400 ~/Downloads/asd-academy.pem
ssh -i ~/Downloads/asd-academy.pem ubuntu@<Elastic-IP>
```

**Windows (PowerShell)** — Windows 10/11 มี `ssh` ติดมาให้แล้ว ไม่ต้องลง PuTTY

```powershell
icacls "$env:USERPROFILE\Downloads\asd-academy.pem" /inheritance:r /grant:r "$($env:USERNAME):(R)"
ssh -i "$env:USERPROFILE\Downloads\asd-academy.pem" ubuntu@<Elastic-IP>
```

> บรรทัด `icacls` จำเป็นเสมอบน Windows — ถ้าข้ามไป `ssh` จะปฏิเสธด้วย
> **UNPROTECTED PRIVATE KEY FILE** เพราะไฟล์กุญแจยังเปิดให้ผู้ใช้อื่นในเครื่องอ่านได้
> (`/inheritance:r` ตัดสิทธิ์ที่สืบทอดมาจากโฟลเดอร์ทิ้ง แล้วให้สิทธิ์อ่านเฉพาะตัวเอง)

ชื่อผู้ใช้ขึ้นกับ AMI ที่เลือก — **Ubuntu ใช้ `ubuntu`** · Amazon Linux ใช้ `ec2-user` ·
Debian ใช้ `admin` · ใส่ผิดจะขึ้น `Permission denied (publickey)`

ครั้งแรกจะถามว่า `Are you sure you want to continue connecting?` ให้พิมพ์ `yes`
(เป็นการจำลายนิ้วมือของเครื่องไว้ ครั้งต่อไปไม่ถามอีก)

> **ถ้าทำไฟล์ .pem หาย** ยังเข้าได้ทางอื่น: EC2 → เลือกเครื่อง → ปุ่ม **Connect** →
> แท็บ **EC2 Instance Connect** → กด Connect จะได้หน้าจอ terminal ในเบราว์เซอร์เลย
> (ใช้ได้กับ AMI ของ Ubuntu/Amazon Linux ที่ AWS ทำมาให้)

<details>
<summary><b>ถ้าโหลดกุญแจมาเป็นไฟล์ .ppk (รูปแบบของ PuTTY)</b></summary>

ตอนสร้าง key pair AWS ให้เลือกได้สองรูปแบบ — `.pem` (OpenSSH) กับ `.ppk` (PuTTY)
ถ้าเผลอเลือก `.ppk` ไว้ `ssh` ของ Windows จะอ่านไม่ออก มีสองทางเลือก

**ทาง 1 — ใช้ PuTTY ต่อเลย ไม่ต้องแปลง**

1. เปิด **PuTTY**
2. ช่อง **Host Name** ใส่ `ubuntu@<Elastic-IP>` · Port `22`
3. เมนูซ้าย **Connection → SSH → Auth → Credentials** → ช่อง *Private key file*
   กด **Browse** เลือกไฟล์ `.ppk`
4. กลับไปหน้า **Session** → ตั้งชื่อในช่อง Saved Sessions → **Save** (ครั้งหน้ากด Load ได้เลย)
5. กด **Open**

**ทาง 2 — แปลงเป็น .pem แล้วใช้ `ssh` ของ Windows** (แนะนำ เพราะใช้ `scp` ต่อได้ด้วย)

เปิด **PuTTYgen** → เมนู **File → Load private key** → เลือกไฟล์ `.ppk`
→ เมนู **Conversions → Export OpenSSH key** → ตั้งชื่อลงท้าย `.pem` → Save

> ต้องทำผ่านหน้าจอ PuTTYgen เท่านั้น — `puttygen.exe` บน Windows เป็นโปรแกรมแบบ GUI
> สั่งจากบรรทัดคำสั่งจะคืนค่า exit 0 เหมือนสำเร็จแต่ไม่ได้ไฟล์ออกมาจริง

แปลงเสร็จแล้วอย่าลืมตั้งสิทธิ์ด้วย `icacls` ตามด้านบนก่อนใช้ `ssh`

</details>

```bash
sudo apt update && sudo apt install -y docker.io docker-compose-v2 git
sudo usermod -aG docker $USER && newgrp docker
```

### 9.4 เอาโปรเจกต์ขึ้นแล้วรัน

```bash
sudo mkdir -p /opt/asd-academy && sudo chown $USER /opt/asd-academy
git clone https://github.com/Kuna-PA/The-learning-center.git /opt/asd-academy
cd /opt/asd-academy
```

แก้ `docker-compose.yml` สามจุดก่อนรัน — **สำคัญ**

```yaml
    ports:
      - "127.0.0.1:5173:5173"      # ให้เข้าได้เฉพาะจากในเครื่อง ไม่โผล่ออกเน็ต
    environment:
      LC_OPEN_REGISTER: "0"
      LC_TRUST_PROXY: "1"          # ให้ตัวนับการเดารหัสเห็น IP จริงของผู้ใช้
      LC_SECURE_COOKIE: "1"        # คุกกี้ติด Secure เพราะอยู่หลัง HTTPS
```

```bash
docker compose up -d --build
docker compose logs | grep -i รหัส      # รหัส admin ครั้งแรก — แสดงครั้งเดียว
```

### 9.5 ครอบ HTTPS ด้วย Caddy (ขอใบรับรองให้เอง)

```bash
sudo apt install -y debian-keyring debian-archive-keyring apt-transport-https curl
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | sudo gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | sudo tee /etc/apt/sources.list.d/caddy-stable.list
sudo apt update && sudo apt install -y caddy
```

เขียน `/etc/caddy/Caddyfile` ให้เหลือแค่นี้:

```
asd-academy.com, www.asd-academy.com {
	reverse_proxy 127.0.0.1:5173
}
```

```bash
sudo systemctl reload caddy
```

Caddy จะขอใบรับรองจาก Let's Encrypt ให้เอง ต่ออายุให้เอง และ redirect 80 → 443 ให้เอง
**แต่ต้องชี้ DNS มาที่เครื่องนี้ก่อน** ไม่งั้นขอใบรับรองไม่ผ่าน

### 9.6 ชี้โดเมนมาที่เครื่อง

ที่ผู้ให้บริการ DNS ของโดเมน (Namecheap BasicDNS / Cloudflare / อื่น ๆ) เพิ่มสองเรคคอร์ด

```
A     @      <Elastic-IP>     TTL อัตโนมัติ
A     www    <Elastic-IP>     TTL อัตโนมัติ
```

> ถ้าใช้ Cloudflare ให้ตั้งเป็น **DNS only (เมฆสีเทา)** ตอนขอใบรับรองครั้งแรก
> เปิด proxy ทีหลังได้เมื่อ HTTPS ขึ้นแล้ว

เช็คว่าขึ้นจริงยัง:

```bash
dig +short asd-academy.com          # ต้องได้ Elastic IP
curl -I https://asd-academy.com     # ต้องได้ HTTP/2 200
```

### 9.7 ครั้งแรกที่เข้าใช้

1. เปิด `https://asd-academy.com` → ล็อกอิน `admin` ด้วยรหัสจาก log
2. ระบบบังคับ**เปลี่ยนรหัสผ่าน**ก่อน (รหัสจาก log ผู้ดูแลเครื่องก็เห็น)
3. จากนั้นบังคับ**ลงทะเบียน MFA** — สแกน QR ด้วยแอป authenticator
   ถ้าทำมือถือหายและไม่มี admin คนอื่น กู้ได้ด้วย
   `docker compose exec asd-academy npm run reset-mfa -- admin`
4. เพิ่มบัญชีผู้เรียนที่ `#/admin/users`

### 9.8 สำรองข้อมูลขึ้น S3

ฐานข้อมูลอยู่ใน volume `asd-data` ถ้าเครื่องหายข้อมูลหายด้วย ต้องส่งออกนอกเครื่อง

```bash
sudo apt install -y awscli
aws configure            # ใส่ access key ที่มีสิทธิ์เขียน bucket เท่านั้น
```

```bash
cat > /opt/asd-academy/backup-to-s3.sh <<'EOF'
#!/bin/bash
set -e
cd /opt/asd-academy
docker compose exec -T asd-academy npm run backup
docker compose cp asd-academy:/data/backup /tmp/asd-backup
aws s3 sync /tmp/asd-backup s3://<ชื่อ-bucket>/asd-academy/ --delete
rm -rf /tmp/asd-backup
EOF
chmod +x /opt/asd-academy/backup-to-s3.sh
```

ตั้งให้ทำทุกวันตีสอง:

```bash
(crontab -l 2>/dev/null; echo "0 2 * * * /opt/asd-academy/backup-to-s3.sh >> /var/log/asd-backup.log 2>&1") | crontab -
```

> ใช้ `npm run backup` ไม่ใช่ `cp` ไฟล์ `.db` ตรง ๆ เพราะฐานข้อมูลเปิดโหมด WAL อยู่
> การคัดลอกไฟล์เฉย ๆ ขณะเซิร์ฟเวอร์ยังรันจะได้ข้อมูลไม่ครบ

### 9.9 อัปเดตเวอร์ชันใหม่

```bash
cd /opt/asd-academy && ./backup-to-s3.sh      # สำรองก่อนเสมอ
git pull && docker compose up -d --build
```

ข้อมูลอยู่ใน volume จึงไม่หายไปกับการ build ใหม่ · ผู้เรียนที่เปิดค้างไว้จะเห็น
toast แจ้งว่ามีเวอร์ชันใหม่ แล้วอัปเดตให้ตอนรีเฟรช

### 9.10 ปัญหาที่เจอบ่อยเฉพาะบน AWS

| อาการ | สาเหตุ / วิธีแก้ |
|---|---|
| `curl` จากข้างนอกค้างไม่มีอะไรตอบ | Security group ยังไม่เปิด 80/443 |
| Caddy ขอใบรับรองไม่ผ่าน | DNS ยังไม่ชี้มาที่ Elastic IP · ดู `sudo journalctl -u caddy -n 50` |
| เข้าเว็บได้แต่ล็อกอินแล้วเด้งออก | ลืมตั้ง `LC_SECURE_COOKIE: "1"` หรือยังเข้าผ่าน `http://` อยู่ |
| ตัวนับการเดารหัสล็อกทุกคนพร้อมกัน | ลืม `LC_TRUST_PROXY: "1"` ทุกคนเลยถูกนับเป็น IP เดียวกัน (IP ของ Caddy) |
| IP เปลี่ยนหลัง stop/start | ไม่ได้จอง Elastic IP |
| ดิสก์เต็ม | `docker system prune -a` ลบ image เก่าที่ไม่ใช้ |
| หน้าเว็บไม่อัปเดตหลัง deploy | service worker แคชไว้ — `Ctrl+Shift+R` หนึ่งครั้ง |

---

## ทำอะไรต่อ

- เพิ่มบัญชีผู้เรียน: ล็อกอินเป็น admin แล้วไปที่ `#/admin/users`
- เพิ่มบทเรียน/ข้อสอบ/Lab จากหน้าเว็บโดยไม่ต้องแตะโค้ด: `#/admin/content`
- ดูความคืบหน้าของผู้เรียนทุกคน: `#/admin`
- รายละเอียดเนื้อหา โครงสร้างโปรเจกต์ และวิธีเพิ่มเนื้อหาในโค้ด: [README.md](README.md)
- เปิดให้เข้าจากอินเทอร์เน็ตจริงบน AWS: [ข้อ 9 ด้านบน](#9-ขึ้น-aws-เปิดให้เข้าจากอินเทอร์เน็ตจริง)

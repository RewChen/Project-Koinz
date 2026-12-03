# ต่อโดเมนของร้านผ่าน Cloudflare (เซิร์ฟเวอร์ยังอยู่บน Railway)

```
ลูกค้า → Cloudflare (DNS + proxy สีส้ม + HTTPS) → Railway (แอป + PostgreSQL)
```

Cloudflare ดูแลแค่โดเมน, DNS และกันบอท ตัวเว็บยังรันบน Railway เหมือนเดิม ไม่ต้องแก้โค้ด

## 1. โดเมน

ซื้อที่ Cloudflare Registrar (Domain Registration → Register Domains) หรือย้ายโดเมนที่มีอยู่มาใส่ Cloudflare (Add a domain → เปลี่ยน nameserver ที่ผู้ขายโดเมนเป็นของ Cloudflare)

## 2. Railway: เพิ่ม Custom Domain

service ของแอป → **Settings → Networking → Custom Domain** → ใส่โดเมน เช่น `koinz.example.com` หรือ `example.com`

Railway จะให้ค่ามา 2 อย่าง:
- **CNAME** ชี้ไปที่ `xxxx.up.railway.app`
- **TXT** สำหรับยืนยันว่าเป็นเจ้าของโดเมน (ถ้ามี)

## 3. Cloudflare: DNS

Cloudflare → โดเมน → **DNS → Records** → เพิ่มตามที่ Railway ให้

| Type | Name | Target | Proxy |
| --- | --- | --- | --- |
| CNAME | `@` หรือชื่อย่อย เช่น `koinz` | ค่าที่ Railway ให้ | Proxied (สีส้ม) |
| TXT | ตามที่ Railway ให้ | ตามที่ Railway ให้ | – |

รอจน Railway ขึ้นว่าโดเมนผ่าน (มักไม่กี่นาที)

## 4. Cloudflare: SSL/TLS

**SSL/TLS → Overview → Full (strict)** เท่านั้น

ห้ามใช้ **Flexible** เพราะ Cloudflare จะต่อ Railway ด้วย HTTP แล้วแอปส่ง HSTS / Railway บังคับ HTTPS → หน้าเว็บ redirect วนไม่จบ

## 5. Cloudflare: ให้ webhook ผ่าน

ถ้าเปิด **Bot Fight Mode** หรือกฎกันบอท ผู้ให้บริการที่ยิง webhook (ไม่ใช่เบราว์เซอร์) อาจโดนบล็อก

**Security → WAF → Custom rules → Create rule**
- ชื่อ: `webhooks`
- เงื่อนไข: URI Path starts with `/api/webhooks/`
- Action: **Skip** (ข้าม Bot Fight Mode / Super Bot Fight Mode และกฎที่ท้าทายด้วย challenge)

path ที่เกี่ยว: `/api/webhooks/payment`, `/api/webhooks/bank-transfer` — ทั้งสองตรวจลายเซ็น HMAC ในแอปอยู่แล้ว

Bot Fight Mode แบบฟรีบางทีตั้ง Skip ไม่ได้ ถ้าเป็นแบบนั้นให้ปิด Bot Fight Mode ไว้

## 6. Railway: ตัวแปร

| ตัวแปร | ค่า | ทำไม |
| --- | --- | --- |
| `PUBLIC_URL` | `https://<โดเมนใหม่>` | ลิงก์ในอีเมล และ redirect URI ของ Google/Facebook |
| `TRUST_PROXY` | `1` (เหมือนเดิม) | proxy ของ Railway 1 ชั้น |
| `TRUST_CLOUDFLARE` | `1` | ให้ rate limit เห็น IP ลูกค้าจาก `CF-Connecting-IP` แทน IP ของ Cloudflare |

`TRUST_CLOUDFLARE=1` เชื่อ `CF-Connecting-IP` เฉพาะเมื่อคำขอมาจาก IP ของ Cloudflare จริง (รายการอยู่ใน `src/client-ip.js`) คนที่ยิงตรงเข้าโดเมน `*.up.railway.app` จึงปลอม IP ด้วย header นี้ไม่ได้

ถ้าไม่ตั้ง ลูกค้าทุกคนที่เข้าผ่าน Cloudflare จุดเดียวกันจะถูกนับเป็น IP เดียว → โดน rate limit ล็อกอิน/สั่งซื้อพร้อมกัน

## 7. Google / Facebook

เพิ่ม redirect URI ของโดเมนใหม่ใน client เดิม (เก็บอันเก่าไว้ได้)
- Google: `https://<โดเมนใหม่>/api/auth/oauth/google/callback`
- Facebook: `https://<โดเมนใหม่>/api/auth/oauth/facebook/callback`

## 8. ตรวจ

- เปิด `https://<โดเมนใหม่>/` และ `/api/config` ได้ ไม่ redirect วน
- หน้าออเดอร์อัปเดตสถานะเอง (SSE ส่ง ping ทุก 25 วินาที ต่ำกว่าเวลาตัดการเชื่อมต่อ 100 วินาทีของ Cloudflare)
- ล็อกอินผิดจากเครื่องหนึ่ง 6 ครั้ง → เครื่องนั้นได้ 429 แต่อีกเครื่องยังล็อกอินได้
- ส่ง webhook ทดสอบจากผู้ให้บริการแล้วไม่โดน challenge

## ถ้า Cloudflare เพิ่มช่วง IP

ดูรายการล่าสุดที่ https://www.cloudflare.com/ips-v4 และ https://www.cloudflare.com/ips-v6 แล้วแก้ `src/client-ip.js`

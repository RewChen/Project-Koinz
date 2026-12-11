// ชั้นข้อมูลแบบไฟล์ JSON (data/*.json) — ใช้เมื่อไม่ได้ตั้ง DATABASE_URL
// ทุกฟังก์ชันเป็น async ให้ interface ตรงกับ ./pg.js แต่ข้างในเป็น synchronous จึงไม่มีงานอื่นแทรกระหว่างอ่าน-เขียน
const fs = require('fs');
const path = require('path');
const store = require('../store');
const { dataDir } = require('../config');

const AUDIT_MAX = 5000;
const REDACTED_MESSAGE = '[ข้อความถูกลบตามคำขอลบบัญชี]';

// ---------- รูปเกม: ข้อมูลรูปใน game_covers.json · ไบต์ของรูปเป็นไฟล์ใน <dataDir>/covers/<slug>.bin ----------
const coverFile = (slug) => path.join(dataDir, 'covers', `${slug}.bin`);
function deleteCoversSync(slugs) {
  if (!slugs.length) return;
  store.update('game_covers', [], (list) => {
    const keep = list.filter((c) => !slugs.includes(c.slug));
    list.splice(0, list.length, ...keep);
  });
  for (const slug of slugs) fs.rmSync(coverFile(slug), { force: true });
}
const thaiDate = (ms) => new Date(ms + 7 * 3600000).toISOString().slice(0, 10);
const satang = (n) => Math.round(Number(n) * 100);

function appendAuditSync(entries) {
  store.update('audit', [], (list) => {
    list.push(...entries);
    if (list.length > AUDIT_MAX) list.splice(0, list.length - AUDIT_MAX);
  });
}

// ---------- กระเป๋าเงิน (เงินเป็นสตางค์) ----------
const walletBalanceSync = (userId) => store.read('wallets', []).find((w) => w.userId === userId)?.balanceSatang ?? 0;

// → { entry, balance, applied } · (source, ref) ซ้ำ → รายการเดิม applied: false · ยอดจะติดลบ → throw INSUFFICIENT_FUNDS
// ตรวจทุกอย่างก่อนเขียน จึงถ้า throw จะไม่มีไฟล์ไหนเปลี่ยน
function applyWalletEntrySync(e) {
  const entries = store.read('wallet_entries', []);
  const dup = entries.find((x) => x.source === e.source && x.ref === e.ref);
  if (dup) return { entry: dup, balance: walletBalanceSync(e.userId), applied: false };
  const after = walletBalanceSync(e.userId) + e.amountSatang;
  if (after < 0) {
    const err = new Error('INSUFFICIENT_FUNDS');
    err.code = 'INSUFFICIENT_FUNDS';
    throw err;
  }
  const at = e.createdAt || new Date().toISOString();
  const entry = {
    id: (entries.at(-1)?.id || 0) + 1,
    userId: e.userId, amountSatang: e.amountSatang, balanceAfter: after, source: e.source, ref: e.ref,
    orderId: e.orderId ?? null, note: e.note || '', actor: e.actor, createdAt: at,
  };
  store.update('wallet_entries', [], (list) => {
    list.push(entry);
  });
  store.update('wallets', [], (list) => {
    const w = list.find((x) => x.userId === e.userId);
    if (w) Object.assign(w, { balanceSatang: after, updatedAt: at });
    else list.push({ userId: e.userId, balanceSatang: after, updatedAt: at });
  });
  return { entry, balance: after, applied: true };
}

// พร้อมเพย์ที่ยังรับยอดได้: รอโอน หรือหมดเวลาแล้ว (สร้างหลัง sinceIso)
function promptPayOpenSync(sinceIso) {
  const since = Date.parse(sinceIso);
  return store.read('topups', []).filter((t) =>
    t.method === 'promptpay' && (t.status === 'pending' || t.status === 'expired') && Date.parse(t.createdAt) >= since);
}

// เปลี่ยนข้อมูลครั้งเดียว คู่กับ db/migrations/*.sql ชื่อเดียวกัน · ที่ทำแล้วบันทึกใน data/migrations.json
// (บันทึกแม้ยังไม่มี games.json — ไม่งั้นเกมที่แอดมินเปิดกลับเองจะถูกปิดซ้ำตอน restart)
const LAUNCH_GAMES = ['rov', 'valorant'];
const COMING_SOON = ['mobile-legends', 'free-fire', 'genshin-impact', 'delta-force'];
const JSON_MIGRATIONS = [
  ['008_launch_games', () => {
    const games = store.read('games', null);
    if (!games) return;
    for (const g of games) {
      g.active = LAUNCH_GAMES.includes(g.slug);
      if (COMING_SOON.includes(g.slug)) g.comingSoon = true;
    }
    store.write('games', games);
  }],
];

module.exports = {
  kind: 'json',
  async init({ log = console.log } = {}) {
    const done = new Set(store.read('migrations', []).map((m) => m.name));
    for (const [name, run] of JSON_MIGRATIONS) {
      if (done.has(name)) continue;
      run();
      store.update('migrations', [], (list) => {
        list.push({ name, appliedAt: new Date().toISOString() });
      });
      log(`migrate: ${name} ✓`);
    }
  },
  async close() {},

  // ---------- เกม ----------
  async listGames() {
    return store.read('games', []);
  },
  async replaceGames(games) {
    store.write('games', games);
    // เกมที่ถูกลบออกจากแคตตาล็อก → ลบรูปของเกมนั้นด้วย (เหมือน pg)
    const slugs = new Set(games.map((g) => g.slug));
    deleteCoversSync(store.read('game_covers', []).map((c) => c.slug).filter((s) => !slugs.has(s)));
  },

  // ---------- รูปเกม ----------
  async listGameCovers() {
    return store.read('game_covers', []);
  },
  async getGameCover(slug) {
    const c = store.read('game_covers', []).find((x) => x.slug === slug);
    if (!c) return null;
    try {
      return { ...c, data: fs.readFileSync(coverFile(slug)) };
    } catch {
      return null;
    }
  },
  // เขียนไฟล์รูปก่อน (ไฟล์ชั่วคราว → rename) แล้วค่อยบันทึกข้อมูลรูป
  async putGameCover({ slug, mime, size, sha256, updatedAt, data }) {
    const file = coverFile(slug);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, data);
    try {
      fs.renameSync(tmp, file);
    } catch (e) {
      // Windows: ไฟล์เดิมถูกเปิดค้างอยู่ → เขียนทับตรง ๆ (แบบเดียวกับ store.js)
      fs.rmSync(tmp, { force: true });
      if (e.code !== 'EPERM' && e.code !== 'EBUSY' && e.code !== 'EACCES') throw e;
      fs.writeFileSync(file, data);
    }
    store.update('game_covers', [], (list) => {
      const row = { slug, mime, size, sha256, updatedAt };
      const i = list.findIndex((c) => c.slug === slug);
      if (i >= 0) list[i] = row;
      else list.push(row);
    });
  },
  async deleteGameCover(slug) {
    if (!store.read('game_covers', []).some((c) => c.slug === slug)) return false;
    deleteCoversSync([slug]);
    return true;
  },

  // ---------- ออเดอร์ ----------
  // → { order, created } (idempotencyKey ซ้ำ → คืนออเดอร์เดิม created: false)
  async insertOrder(order, auditEntry) {
    const result = store.update('orders', [], (list) => {
      const dup = order.idempotencyKey && list.find((o) => o.idempotencyKey === order.idempotencyKey);
      if (dup) return { order: dup, created: false };
      list.push(order);
      return { order, created: true };
    });
    if (result.created) appendAuditSync([auditEntry]);
    return result;
  },
  async getOrder(id) {
    return store.read('orders', []).find((o) => o.id === id) || null;
  },
  async findOrderByIdempotencyKey(key) {
    return store.read('orders', []).find((o) => o.idempotencyKey === key) || null;
  },
  async findOrderByPaymentRef(ref) {
    return store.read('orders', []).find((o) => o.paymentRef === ref) || null;
  },
  async listAllOrders() {
    return store.read('orders', []);
  },
  async listOrders({ status = '', q = '', limit = 500 } = {}) {
    const all = store.read('orders', []);
    const needle = q.toLowerCase();
    const out = [];
    for (let i = all.length - 1; i >= 0 && out.length < limit; i--) {
      const o = all[i];
      if (status && o.status !== status) continue;
      if (needle) {
        const hay = [o.id, o.playerLabel, o.playerId, o.playerNickname, o.contact, o.lineId, o.paymentRef, o.supplierRef,
          ...Object.values(o.playerInputs || {})];
        if (!hay.some((v) => v && String(v).toLowerCase().includes(needle))) continue;
      }
      out.push(o);
    }
    return out;
  },
  // apply(orderปัจจุบัน|null) → { patch, history, audit } หรือ throw — ทั้งหมดในจังหวะเดียว
  // walletEntry (ถ้ามี): ตัด/คืนยอดเงินก่อนบันทึกออเดอร์ — ยอดไม่พอ = throw และออเดอร์ไม่เปลี่ยน
  async transitionOrder(id, apply, walletEntry = null) {
    let auditEntry;
    const order = store.update('orders', [], (list) => {
      const cur = list.find((o) => o.id === id) || null;
      const { patch, history, audit } = apply(cur ? structuredClone(cur) : null);
      if (walletEntry) applyWalletEntrySync({ ...walletEntry, createdAt: history.at });
      Object.assign(cur, patch);
      cur.history = [...(cur.history || []), history];
      auditEntry = audit;
      return cur;
    });
    appendAuditSync([auditEntry]);
    return order;
  },
  async listExpiredPending(nowMs) {
    return store
      .read('orders', [])
      .filter((o) => o.status === 'pending_payment' && o.expiresAt && Date.parse(o.expiresAt) <= nowMs)
      .map((o) => o.id);
  },
  async stats(statuses) {
    const byStatus = Object.fromEntries(statuses.map((s) => [s, 0]));
    const today = thaiDate(Date.now());
    let revenue = 0;
    for (const o of store.read('orders', [])) {
      byStatus[o.status] = (byStatus[o.status] || 0) + 1;
      if (o.status !== 'completed') continue;
      const done = (o.history || []).filter((h) => h.status === 'completed').at(-1);
      if (done && thaiDate(Date.parse(done.at)) === today) revenue += satang(o.amount);
    }
    return { byStatus, revenueToday: revenue / 100 };
  },

  // ---------- audit ----------
  async appendAudit(entry) {
    appendAuditSync([entry]);
  },
  async auditFor(orderId) {
    return store.read('audit', []).filter((a) => a.orderId === orderId);
  },
  async listAudit() {
    return store.read('audit', []);
  },

  // ---------- คิวงาน ----------
  async enqueueJob(job) {
    return store.update('jobs', [], (list) => {
      const active = list.find((j) => j.type === job.type && j.orderId === job.orderId && !j.done);
      if (active) return { job: active, created: false };
      list.push(job);
      return { job, created: true };
    });
  },
  async activeJobFor(orderId) {
    return store.read('jobs', []).find((j) => j.orderId === orderId && !j.done) || null;
  },
  // จองงานที่ถึงเวลา: นับ attempts +1 และเลื่อน runAt ออกไปเป็น "สัญญาเช่า" กันถูกหยิบซ้ำ
  async claimDueJobs(nowMs, leaseMs, limit = 10) {
    return store.update('jobs', [], (list) => {
      const due = list
        .filter((j) => !j.done && Date.parse(j.runAt) <= nowMs)
        .sort((a, b) => Date.parse(a.runAt) - Date.parse(b.runAt))
        .slice(0, limit);
      for (const j of due) {
        j.attempts += 1;
        j.runAt = new Date(nowMs + leaseMs).toISOString();
      }
      return structuredClone(due);
    });
  },
  async updateJob(id, patch) {
    return store.update('jobs', [], (list) => {
      const job = list.find((j) => j.id === id);
      if (job) Object.assign(job, patch);
      return job || null;
    });
  },
  async cleanupJobs(cutoffMs) {
    const list = store.read('jobs', []);
    const keep = list.filter((j) => !j.done || Date.parse(j.finishedAt || j.createdAt) > cutoffMs);
    if (keep.length !== list.length) store.write('jobs', keep);
  },
  async listJobs() {
    return store.read('jobs', []);
  },
  async paidOrdersWithoutActiveJob() {
    const active = new Set(store.read('jobs', []).filter((j) => !j.done).map((j) => j.orderId));
    return store.read('orders', []).filter((o) => o.status === 'paid' && !active.has(o.id)).map((o) => o.id);
  },
  // ---------- สมาชิก ----------
  // → { user, created } (อีเมลซ้ำ → created: false, user: null)
  async createUser(user) {
    return store.update('users', [], (list) => {
      if (list.some((u) => u.email === user.email)) return { user: null, created: false };
      list.push(user);
      return { user: structuredClone(user), created: true };
    });
  },
  // ---------- บัญชี Google / Facebook ที่ผูกไว้ ----------
  async findIdentity(provider, subject) {
    const i = store.read('user_identities', []).find((x) => x.provider === provider && x.subject === subject);
    if (!i) return null;
    const u = store.read('users', []).find((x) => x.id === i.userId);
    return u && !u.deletedAt ? { userId: i.userId } : null;
  },
  async linkIdentity({ provider, subject, userId, email, at }) {
    return store.update('user_identities', [], (list) => {
      if (list.some((x) => x.provider === provider && x.subject === subject)) return false;
      list.push({ provider, subject, userId, email: email || '', createdAt: at, lastLoginAt: at });
      return true;
    });
  },
  async touchIdentity(provider, subject, at) {
    store.update('user_identities', [], (list) => {
      const i = list.find((x) => x.provider === provider && x.subject === subject);
      if (i) i.lastLoginAt = at;
    });
  },
  async listIdentities(userId) {
    return store.read('user_identities', []).filter((x) => x.userId === userId).map((x) => x.provider);
  },

  async findUserByEmail(email) {
    return store.read('users', []).find((u) => u.email === email && !u.deletedAt) || null;
  },
  async getUser(id) {
    return store.read('users', []).find((u) => u.id === id && !u.deletedAt) || null;
  },
  // ล็อกอินผิด: นับในหน้าต่างเวลา ครบ max → ตั้ง lockedUntil แล้วเริ่มนับใหม่ → { locked, lockedUntil }
  async recordLoginFailure(id, { now, windowStart, max, lockUntil }) {
    return store.update('users', [], (list) => {
      const u = list.find((x) => x.id === id && !x.deletedAt);
      if (!u) return { locked: false, lockedUntil: null };
      if (!u.failedWindowStartedAt || Date.parse(u.failedWindowStartedAt) <= Date.parse(windowStart)) {
        u.failedLogins = 1;
        u.failedWindowStartedAt = now;
      } else {
        u.failedLogins += 1;
      }
      let locked = false;
      if (u.failedLogins >= max) {
        u.lockedUntil = lockUntil;
        u.failedLogins = 0;
        u.failedWindowStartedAt = null;
        locked = true;
      }
      u.updatedAt = now;
      return { locked, lockedUntil: u.lockedUntil || null };
    });
  },
  // ล็อกอินสำเร็จ: ล้างตัวนับ (และเปลี่ยน hash ถ้าส่งมา)
  async recordLoginSuccess(id, { now, passwordHash = null }) {
    store.update('users', [], (list) => {
      const u = list.find((x) => x.id === id);
      if (!u) return;
      Object.assign(u, { failedLogins: 0, failedWindowStartedAt: null, lockedUntil: null, updatedAt: now });
      if (passwordHash) u.passwordHash = passwordHash;
    });
  },

  // ---------- session (id = sha256 ของ token) ----------
  async createSession(session) {
    store.update('sessions', [], (list) => {
      list.push(session);
    });
  },
  async getSession(id) {
    return store.read('sessions', []).find((s) => s.id === id) || null;
  },
  async touchSession(id, now) {
    store.update('sessions', [], (list) => {
      const s = list.find((x) => x.id === id);
      if (s) s.lastSeenAt = now;
    });
  },
  async deleteSession(id) {
    store.update('sessions', [], (list) => {
      const i = list.findIndex((s) => s.id === id);
      if (i >= 0) list.splice(i, 1);
    });
  },
  // ลบทุก session ของ user (ยกเว้น exceptId) → จำนวนที่ลบ
  async deleteUserSessions(userId, exceptId = null) {
    return store.update('sessions', [], (list) => {
      const before = list.length;
      const keep = list.filter((s) => s.userId !== userId || s.id === exceptId);
      list.splice(0, list.length, ...keep);
      return before - keep.length;
    });
  },
  async countActiveSessions(userId, { now, idleCutoff }) {
    return store
      .read('sessions', [])
      .filter((s) => s.userId === userId && Date.parse(s.expiresAt) > Date.parse(now) && Date.parse(s.lastSeenAt) > Date.parse(idleCutoff))
      .length;
  },
  async deleteStaleSessions({ now, idleCutoff }) {
    const list = store.read('sessions', []);
    const keep = list.filter((s) => Date.parse(s.expiresAt) > Date.parse(now) && Date.parse(s.lastSeenAt) > Date.parse(idleCutoff));
    if (keep.length !== list.length) store.write('sessions', keep);
  },

  // ---------- ลิงก์ตั้งรหัสผ่านใหม่ (tokenHash = sha256 ของ token) ----------
  async createPasswordReset(reset) {
    store.update('password_resets', [], (list) => {
      list.push(reset);
    });
  },
  async getPasswordReset(tokenHash) {
    return store.read('password_resets', []).find((r) => r.tokenHash === tokenHash) || null;
  },
  async deleteStalePasswordResets(now) {
    const list = store.read('password_resets', []);
    const keep = list.filter((r) => !r.usedAt && Date.parse(r.expiresAt) > Date.parse(now));
    if (keep.length !== list.length) store.write('password_resets', keep);
  },
  // ใช้ลิงก์ครั้งเดียว: ยังไม่ใช้ + ยังไม่หมดอายุ → ตั้ง usedAt แล้วคืนแถว (ไม่งั้น null) ในจังหวะเดียว
  async consumePasswordReset(tokenHash, now) {
    return store.update('password_resets', [], (list) => {
      const r = list.find((x) => x.tokenHash === tokenHash);
      if (!r || r.usedAt || Date.parse(r.expiresAt) <= Date.parse(now)) return null;
      r.usedAt = now;
      return structuredClone(r);
    });
  },
  async deleteUserPasswordResets(userId) {
    store.update('password_resets', [], (list) => {
      const keep = list.filter((r) => r.userId !== userId);
      list.splice(0, list.length, ...keep);
    });
  },
  // เปลี่ยนรหัส (และปลดล็อกบัญชี)
  async updateUserPassword(id, { now, passwordHash }) {
    store.update('users', [], (list) => {
      const u = list.find((x) => x.id === id && !x.deletedAt);
      if (!u) return;
      Object.assign(u, { passwordHash, failedLogins: 0, failedWindowStartedAt: null, lockedUntil: null, updatedAt: now });
    });
  },
  // ลบบัญชี (PDPA): ลบ session/UID/ลิงก์รีเซ็ต, ออเดอร์เก่าไม่ผูกกับ user แล้ว, แถว users เหลือแบบไม่มีข้อมูลส่วนตัว
  // ข้อความที่ลูกค้าพิมพ์ในแชทของออเดอร์ของบัญชีนี้ → แทนด้วยข้อความว่าถูกลบ (ทำก่อนตัดออเดอร์ออกจากบัญชี)
  async deleteUserAccount(id, now) {
    const mine = new Set(store.read('orders', []).filter((o) => o.userId === id).map((o) => o.id));
    if (mine.size) {
      store.update('order_messages', [], (list) => {
        for (const m of list) if (m.sender === 'customer' && mine.has(m.orderId)) m.body = REDACTED_MESSAGE;
      });
    }
    for (const name of ['sessions', 'saved_players', 'password_resets', 'user_identities']) {
      store.update(name, [], (list) => {
        const keep = list.filter((x) => x.userId !== id);
        list.splice(0, list.length, ...keep);
      });
    }
    store.update('orders', [], (list) => {
      for (const o of list) if (o.userId === id) delete o.userId;
    });
    store.update('users', [], (list) => {
      const u = list.find((x) => x.id === id);
      if (!u) return;
      Object.assign(u, {
        email: `deleted-${id}@invalid`, passwordHash: '!', marketingOptIn: false,
        failedLogins: 0, failedWindowStartedAt: null, lockedUntil: null, updatedAt: now, deletedAt: now,
      });
    });
  },

  // ---------- UID ที่สมาชิกบันทึกไว้ (1 แถวต่อเกม) ----------
  async upsertSavedPlayer(p) {
    store.update('saved_players', [], (list) => {
      const cur = list.find((x) => x.userId === p.userId && x.gameSlug === p.gameSlug);
      if (cur) Object.assign(cur, { inputs: p.inputs, label: p.label, updatedAt: p.updatedAt });
      else list.push({ userId: p.userId, gameSlug: p.gameSlug, inputs: p.inputs, label: p.label, updatedAt: p.updatedAt });
    });
  },
  async listSavedPlayers(userId) {
    return store
      .read('saved_players', [])
      .filter((x) => x.userId === userId)
      .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  },
  async deleteSavedPlayer(userId, gameSlug) {
    return store.update('saved_players', [], (list) => {
      const i = list.findIndex((x) => x.userId === userId && x.gameSlug === gameSlug);
      if (i < 0) return false;
      list.splice(i, 1);
      return true;
    });
  },

  // ---------- แชทในออเดอร์ ----------
  // → { message, created } · kind ซ้ำในออเดอร์เดียวกัน (ข้อความระบบครั้งเดียว) → created: false
  async insertMessage(m) {
    return store.update('order_messages', [], (list) => {
      const dup = m.kind && list.find((x) => x.orderId === m.orderId && x.kind === m.kind);
      if (dup) return { message: dup, created: false };
      const row = { readByAdminAt: null, readByCustomerAt: null, kind: null, ...m };
      list.push(row);
      return { message: structuredClone(row), created: true };
    });
  },
  async listMessages(orderId) {
    return store.read('order_messages', []).filter((m) => m.orderId === orderId)
      .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
  },
  // side 'customer' = ลูกค้าอ่านข้อความของแอดมิน/ระบบแล้ว · 'admin' = แอดมินอ่านข้อความลูกค้าแล้ว → จำนวนที่เปลี่ยน
  async markMessagesRead(orderId, side, at) {
    const field = side === 'admin' ? 'readByAdminAt' : 'readByCustomerAt';
    return store.update('order_messages', [], (list) => {
      let n = 0;
      for (const m of list) {
        if (m.orderId !== orderId || m[field]) continue;
        if (side === 'admin' ? m.sender !== 'customer' : m.sender === 'customer') continue;
        m[field] = at;
        n++;
      }
      return n;
    });
  },
  // หลังบ้าน: ออเดอร์ที่ลูกค้าเคยทัก เรียงตามข้อความล่าสุด
  async messageInbox(limit = 200) {
    const byOrder = new Map();
    for (const m of store.read('order_messages', [])) {
      const t = byOrder.get(m.orderId) || { orderId: m.orderId, total: 0, unread: 0, fromCustomer: 0, last: null };
      t.total++;
      if (m.sender === 'customer') {
        t.fromCustomer++;
        if (!m.readByAdminAt) t.unread++;
      }
      if (!t.last || Date.parse(m.createdAt) >= Date.parse(t.last.createdAt)) t.last = m;
      byOrder.set(m.orderId, t);
    }
    const orders = new Map(store.read('orders', []).map((o) => [o.id, o]));
    return [...byOrder.values()]
      .filter((t) => t.fromCustomer > 0 && orders.has(t.orderId))
      .sort((a, b) => Date.parse(b.last.createdAt) - Date.parse(a.last.createdAt))
      .slice(0, limit)
      .map((t) => ({ order: orders.get(t.orderId), total: t.total, unread: t.unread, last: t.last }));
  },
  async deleteMessagesBefore(cutoffIso) {
    const cut = Date.parse(cutoffIso);
    const list = store.read('order_messages', []);
    const keep = list.filter((m) => Date.parse(m.createdAt) >= cut);
    if (keep.length !== list.length) store.write('order_messages', keep);
    return list.length - keep.length;
  },

  // ---------- ออเดอร์ของสมาชิก ----------
  async listOrdersByUser(userId, limit = 50) {
    const all = store.read('orders', []);
    const out = [];
    for (let i = all.length - 1; i >= 0 && out.length < limit; i--) if (all[i].userId === userId) out.push(all[i]);
    return out;
  },
  // ผูกออเดอร์กับ user เฉพาะเมื่อยังไม่มีเจ้าของ → true/false
  async claimOrder(id, userId) {
    return store.update('orders', [], (list) => {
      const o = list.find((x) => x.id === id);
      if (!o || o.userId) return false;
      o.userId = userId;
      return true;
    });
  },

  // ---------- กระเป๋าเงิน (เงินเป็นสตางค์) ----------
  async getWalletBalance(userId) {
    return walletBalanceSync(userId);
  },
  async listWalletEntries(userId, limit = 50) {
    const all = store.read('wallet_entries', []);
    const out = [];
    for (let i = all.length - 1; i >= 0 && out.length < limit; i--) if (all[i].userId === userId) out.push(all[i]);
    return out;
  },
  async applyWalletEntry(entry) {
    return applyWalletEntrySync(entry);
  },
  // หลังบ้าน: q ว่าง = ทุกบัญชีที่มีกระเป๋าเงิน · มี q = ค้นจากอีเมล (รวมบัญชีที่ยังไม่เคยเติม)
  async listWallets({ q = '', limit = 100 } = {}) {
    const wallets = new Map(store.read('wallets', []).map((w) => [w.userId, w]));
    const needle = q.toLowerCase();
    return store
      .read('users', [])
      .filter((u) => !u.deletedAt && (needle ? u.email.toLowerCase().includes(needle) : wallets.has(u.id)))
      .map((u) => {
        const w = wallets.get(u.id);
        return { userId: u.id, email: u.email, balanceSatang: w?.balanceSatang ?? 0, updatedAt: w?.updatedAt ?? null };
      })
      .sort((a, b) => (Date.parse(b.updatedAt) || 0) - (Date.parse(a.updatedAt) || 0) || a.email.localeCompare(b.email))
      .slice(0, limit);
  },
  async walletTotal() {
    return store.read('wallets', []).reduce((sum, w) => sum + w.balanceSatang, 0);
  },

  // ---------- คำขอเติมเงิน ----------
  async insertTopup(t) {
    store.update('topups', [], (list) => {
      // เหมือน unique index ใน pg: ยอดพร้อมเพย์ที่รอโอนห้ามซ้ำ
      if (t.method === 'promptpay' && t.status === 'pending'
        && list.some((x) => x.method === 'promptpay' && x.status === 'pending' && x.amountSatang === t.amountSatang)) {
        const e = new Error('duplicate pending promptpay amount');
        e.code = '23505';
        throw e;
      }
      list.push({ amountSatang: null, reason: '', secret: null, ...t });
    });
    return t;
  },
  async getTopup(id) {
    return store.read('topups', []).find((t) => t.id === id) || null;
  },
  // อัปเดตเฉพาะเมื่อสถานะปัจจุบันอยู่ใน fromStatuses → รายการใหม่ หรือ null
  async updateTopup(id, patch, fromStatuses = null) {
    return store.update('topups', [], (list) => {
      const t = list.find((x) => x.id === id);
      if (!t || (fromStatuses && !fromStatuses.includes(t.status))) return null;
      for (const k of ['status', 'amountSatang', 'reason', 'secret', 'updatedAt', 'payRef', 'paidAt']) if (k in patch) t[k] = patch[k];
      return structuredClone(t);
    });
  },
  async listTopups({ status = '', limit = 100 } = {}) {
    const emails = new Map(store.read('users', []).map((u) => [u.id, u.email]));
    const all = store.read('topups', []);
    const out = [];
    for (let i = all.length - 1; i >= 0 && out.length < limit; i--) {
      if (!status || all[i].status === status) out.push({ ...all[i], email: emails.get(all[i].userId) || '' });
    }
    return out;
  },
  async listUserTopups(userId, limit = 50) {
    return store.read('topups', []).filter((t) => t.userId === userId).reverse().slice(0, limit);
  },
  // พร้อมเพย์: ยอด (สตางค์) ที่ถูกจองอยู่ = รอโอน หรือหมดเวลาแต่ยังรับยอดที่มาช้าได้ (สร้างหลัง sinceIso)
  async reservedPromptPayAmounts(sinceIso) {
    return promptPayOpenSync(sinceIso).map((t) => t.amountSatang);
  },
  async findPromptPayByAmount(amountSatang, sinceIso) {
    return promptPayOpenSync(sinceIso).filter((t) => t.amountSatang === amountSatang).reverse();
  },
  async findTopupByPayRef(ref) {
    return store.read('topups', []).find((t) => t.payRef === ref) || null;
  },
  async expireTopups(nowIso) {
    const ids = [];
    store.update('topups', [], (list) => {
      for (const t of list) {
        if (t.method === 'promptpay' && t.status === 'pending' && t.expiresAt && Date.parse(t.expiresAt) <= Date.parse(nowIso)) {
          Object.assign(t, { status: 'expired', updatedAt: nowIso });
          ids.push(t.id);
        }
      }
    });
    return ids;
  },

  // ---------- คูปองเติมเงิน ----------
  async insertCoupons(list) {
    store.update('coupons', [], (all) => {
      const codes = new Set(all.map((k) => k.code));
      for (const k of list) {
        if (codes.has(k.code)) {
          const e = new Error('duplicate coupon code');
          e.code = '23505';
          throw e;
        }
        codes.add(k.code);
      }
      for (const k of list) all.push({ usedCount: 0, active: true, note: '', expiresAt: null, ...k });
    });
    return list;
  },
  async listCoupons(limit = 200) {
    return store.read('coupons', []).slice().reverse().slice(0, limit);
  },
  async setCouponActive(id, active) {
    return store.update('coupons', [], (list) => {
      const k = list.find((x) => x.id === id);
      if (!k) return null;
      k.active = active;
      return structuredClone(k);
    });
  },
  // ใช้คูปอง → { coupon, entry, balance } หรือ { error: not_found|inactive|expired|mine|used_up }
  async redeemCoupon({ code, userId, at }) {
    const k = store.read('coupons', []).find((x) => x.code === code);
    if (!k) return { error: 'not_found' };
    if (!k.active) return { error: 'inactive' };
    if (k.expiresAt && Date.parse(k.expiresAt) <= Date.parse(at)) return { error: 'expired' };
    if (store.read('coupon_redemptions', []).some((r) => r.couponId === k.id && r.userId === userId)) return { error: 'mine' };
    if (k.usedCount >= k.maxUses) return { error: 'used_up' };
    const w = applyWalletEntrySync({
      userId, amountSatang: k.amountSatang, source: 'coupon', ref: `${k.id}:${userId}`,
      note: 'คูปองเติมเงิน', actor: 'customer', createdAt: at,
    });
    store.update('coupon_redemptions', [], (list) => {
      list.push({ couponId: k.id, userId, createdAt: at });
    });
    const coupon = store.update('coupons', [], (list) => {
      const x = list.find((y) => y.id === k.id);
      x.usedCount += 1;
      return structuredClone(x);
    });
    return { coupon, entry: w.entry, balance: w.balance };
  },
};


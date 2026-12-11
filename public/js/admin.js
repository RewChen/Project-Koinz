// ย้ายมาจาก inline script ใน admin.html (Content-Security-Policy: script-src 'self')
let token = sessionStorage.getItem('koinz_admin') || '';
const auth = () => ({ Authorization: 'Bearer ' + token });
const REFRESH_MS = 15000;
const ACTOR = { customer: 'ลูกค้า', admin: 'แอดมิน', webhook: 'webhook', system: 'ระบบ' };
// ป้ายสถานะแบบสั้นสำหรับหลังบ้าน
const ST = {
  pending_payment: 'รอโอน', paid_pending_review: 'รอตรวจยอด', paid: 'ยืนยันยอดแล้ว', processing: 'กำลังเติม',
  completed: 'เติมสำเร็จ', expired: 'หมดเวลา', cancelled: 'ยกเลิก', refund_needed: 'ต้องคืนเงิน', refunded: 'คืนเงินแล้ว',
};
const FILTERS = [['paid_pending_review', 'รอตรวจ'], ['paid', 'ยืนยันยอดแล้ว'], ['processing', 'กำลังเติม'],
  ['refund_needed', 'ต้องคืนเงิน'], ['completed', 'สำเร็จ'], ['', 'ทั้งหมด']];
let stats = {}, gamesBySlug = {}, current = new Map(), openId = null, refreshTimer;
let filter = sessionStorage.getItem('koinz_filter') ?? 'paid_pending_review';

const AUDIT_LABEL = {
  create: 'สร้างออเดอร์', retry: 'สั่งเติมใหม่', supplier_create: 'ส่งคำสั่งเติมไป supplier',
  supplier_check: 'เช็คสถานะกับ supplier', supplier_callback: 'supplier แจ้งผลกลับ (callback)',
};
let supplierInfo = null; // GET /api/admin/supplier
let coverUrls = {}; // slug → URL รูปเกมที่อัปโหลด (GET /api/admin/game-covers)
// ไอคอนเกม 32px · เกมที่ไม่มีในแคตตาล็อกแล้ว → ตัวอักษรแรกของชื่อ
const adminIcon = (slug, name, size = 32) => {
  const g = gamesBySlug[slug] || {};
  return gameIcon({ name: g.name || name, color: g.color, initial: g.initial, cover: coverUrls[slug] || g.cover }, size);
};
async function loadCovers() {
  const list = await api('/api/admin/game-covers', { headers: auth() });
  coverUrls = Object.fromEntries(list.map((c) => [c.slug, c.url]));
  return list;
}
const badge = (s) => `<span class="badge ${esc(s)}">${ST[s] || esc(s)}</span>`;

function showLogin(msg = '') {
  clearInterval(refreshTimer);
  clearInterval(chatTimer);
  $('#logout').hidden = true;
  $('#tabs').hidden = true;
  $('#modes').innerHTML = '';
  $('#app').innerHTML = `
    <form class="login-card" id="login">
      <h1>เข้าสู่ระบบหลังบ้าน</h1>
      <label for="pw">รหัสผ่าน</label>
      <div class="capsule"><input id="pw" type="password" autocomplete="current-password" required></div>
      <p class="error" id="err" role="alert">${esc(msg)}</p>
      <button class="btn btn-red">เข้าสู่ระบบ</button>
    </form>`;
  $('#pw').focus();
  $('#login').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      ({ token } = await api('/api/admin/login', { method: 'POST', body: { password: $('#pw').value } }));
      sessionStorage.setItem('koinz_admin', token);
      showDashboard();
    } catch (ex) { $('#err').textContent = ex.message; }
  });
}

function flash(msg, ok = false) {
  const el = $('#flash');
  if (!el) return;
  el.textContent = msg;
  el.className = ok ? 'nick' : 'error';
}

async function guarded(fn) {
  try { return await fn(); }
  catch (e) {
    if (/เข้าสู่ระบบ/.test(e.message)) { sessionStorage.removeItem('koinz_admin'); showLogin(e.message); }
    else flash(e.message);
  }
}

// ---------- แดชบอร์ด ----------
async function showDashboard() {
  $('#logout').hidden = false;
  $('#tabs').hidden = false;
  $('#app').innerHTML = `<section class="tiles" id="tiles" aria-label="สรุป"></section><p id="flash" role="status"></p><section id="tab"></section>`;
  guarded(async () => {
    const games = await api('/api/admin/games', { headers: auth() });
    gamesBySlug = Object.fromEntries(games.map((g) => [g.slug, g]));
    await loadCovers();
  });
  await loadStats(); // ปุ่มลัดขึ้นกับโหมดเติมอัตโนมัติ
  if (!$('#tab')) return;
  showOrders();
  // แชท: ตัวนับที่หัวแท็บ + รายการ/เธรดที่เปิดอยู่ อัปเดตทุก 10 วินาที
  clearInterval(chatTimer);
  loadInbox();
  chatTimer = setInterval(() => { if (!document.hidden && $('#tabs') && !$('#tabs').hidden) loadInbox(); }, CHAT_POLL_MS);
  clearInterval(refreshTimer);
  refreshTimer = setInterval(() => {
    if (document.hidden || !$('#tiles')) return;
    loadStats();
    if ($('#rows')) loadOrders();
  }, REFRESH_MS);
}

document.querySelectorAll('[data-tab]').forEach((b) =>
  b.addEventListener('click', () => {
    document.querySelectorAll('[data-tab]').forEach((x) => x.setAttribute('aria-selected', x === b));
    flash('');
    chatId = null;
    ({ orders: showOrders, chat: showChat, wallets: showWallets, games: showGames }[b.dataset.tab] || showOrders)();
  })
);

async function loadStats() {
  await guarded(async () => {
    stats = await api('/api/admin/stats', { headers: auth() });
    const n = stats.byStatus;
    const mode = (label, on) => `<span class="mode ${on ? 'on' : ''}">${label}</span>`;
    $('#modes').innerHTML =
      mode(`ยืนยันยอด: ${stats.webhookEnabled ? 'webhook' : 'ตรวจเอง'}`, stats.webhookEnabled) +
      mode(`เติมเกม: ${stats.autoFulfill ? 'อัตโนมัติ' : 'แอดมินเติม'}`, stats.autoFulfill) +
      mode(`ตรวจชื่อ: ${stats.lookupEnabled ? 'เปิด' : 'ปิด'}`, stats.lookupEnabled) +
      '<span id="deposit"></span>';
    loadDeposit();
    const tile = (f, label, value, sub, dot) => `
      <button type="button" class="tile" data-filter="${f}" aria-pressed="${filter === f}" style="--dot: var(${dot})">
        <span class="t-label">${label}</span><b>${value}</b><small>${sub}</small>
      </button>`;
    $('#tiles').innerHTML =
      tile('paid_pending_review', 'รอตรวจยอด', n.paid_pending_review, 'ลูกค้ากดแจ้งโอนแล้ว', '--st-review-fg') +
      tile('processing', 'กำลังเติม', n.processing + n.paid, stats.autoFulfill ? 'ส่งให้ supplier แล้ว' : 'ยืนยันยอดแล้ว รอแอดมินเติม', '--st-proc-fg') +
      tile('refund_needed', 'ต้องคืนเงิน', n.refund_needed, 'เติมไม่สำเร็จ', '--red') +
      tile('completed', 'ยอดขายวันนี้', baht(stats.revenueToday), `สำเร็จทั้งหมด ${n.completed} ออเดอร์`, '--green');
    document.querySelectorAll('.tile').forEach((b) => b.addEventListener('click', () => {
      if (!$('#rows')) document.querySelector('[data-tab="orders"]').click();
      setFilter(b.dataset.filter);
    }));
  });
}

// ยอด deposit ที่ supplier (Lapakgaming) — เซิร์ฟเวอร์ cache 60 วินาที
async function loadDeposit() {
  try {
    supplierInfo = await api('/api/admin/supplier', { headers: auth() });
  } catch { return; }
  const el = $('#deposit');
  if (!el || !supplierInfo.balance) return;
  const b = supplierInfo.balance;
  const low = !b.error && b.amount < supplierInfo.lowBalanceAlert;
  el.innerHTML = b.error
    ? `<span class="mode" title="${esc(b.error)}">deposit: ดูยอดไม่ได้</span>`
    : `<span class="mode ${low ? '' : 'on'}">deposit: ${esc(b.amount.toLocaleString('th-TH'))} ${esc(b.currency)}${low ? ' (ต่ำ)' : ''}</span>`;
}

// ---------- ออเดอร์ ----------
function showOrders() {
  $('#tab').innerHTML = `
    <div class="admin-tools">
      <div class="capsule">${ICON.search()}<label for="q" class="sr-only">ค้นหาออเดอร์</label>
        <input id="q" type="search" placeholder="ค้นหาเลขออเดอร์ / UID / LINE / เลขอ้างอิงการโอน"></div>
      <div class="filters" role="group" aria-label="กรองสถานะ">
        ${FILTERS.map(([v, l]) => `<button type="button" class="filter" data-f="${v}" aria-pressed="${filter === v}">${l}</button>`).join('')}
      </div>
      <span class="auto">อัปเดตอัตโนมัติทุก 15 วินาที · <span id="count"></span></span>
    </div>
    <div class="admin-main">
      <section class="orders-box" aria-label="รายการออเดอร์">
        <table>
          <thead><tr><th>ออเดอร์</th><th>เกม · แพ็กเกจ</th><th>ผู้เล่น</th><th>LINE ID</th><th class="r">ยอด</th><th>สถานะ</th><th>ทำต่อ</th></tr></thead>
          <tbody id="rows"></tbody>
        </table>
      </section>
      <aside class="detail" id="detail" aria-label="รายละเอียดออเดอร์" hidden></aside>
    </div>`;
  document.querySelectorAll('.filter').forEach((b) => b.addEventListener('click', () => setFilter(b.dataset.f)));
  let debounce;
  $('#q').addEventListener('input', () => { clearTimeout(debounce); debounce = setTimeout(loadOrders, 300); });
  loadOrders();
}

function setFilter(v) {
  filter = v;
  sessionStorage.setItem('koinz_filter', v);
  document.querySelectorAll('.filter').forEach((b) => b.setAttribute('aria-pressed', b.dataset.f === v));
  document.querySelectorAll('.tile').forEach((b) => b.setAttribute('aria-pressed', b.dataset.filter === v));
  loadOrders();
}

// ปุ่มตามสถานะ → [label, action, ประเภท]  ประเภท: primary (แดง) / danger (ต้องกดซ้ำ) / ''
function actionsFor(o) {
  const auto = stats.autoFulfill;
  switch (o.status) {
    case 'pending_payment':
    case 'paid_pending_review':
    case 'expired':
      return [['ยืนยันยอดเข้าแล้ว', 'status:paid', 'primary'], ['ยกเลิก', 'status:cancelled', 'danger']];
    case 'paid':
      return auto ? [] : [['เติมสำเร็จ', 'status:completed', 'primary'], ['เติมไม่สำเร็จ', 'status:refund_needed', 'danger']];
    case 'processing':
      return auto ? [['เติมใหม่', 'retry', 'primary'], ['เติมสำเร็จ', 'status:completed', '']] : [['เติมสำเร็จ', 'status:completed', 'primary']];
    case 'refund_needed':
      return [
        auto ? ['เติมใหม่', 'retry', 'primary'] : ['เติมสำเร็จแล้ว', 'status:completed', 'primary'],
        // จ่ายด้วยยอดเงิน → คืนเข้ายอดเงินให้ทันที · จ่ายด้วย QR → แอดมินโอนคืนเองแล้วกด "คืนเงินแล้ว"
        o.paidWith === 'wallet' ? ['คืนเข้ายอดเงิน', 'refund-wallet', 'danger'] : ['คืนเงินแล้ว', 'status:refunded', 'danger'],
      ];
    default:
      return [];
  }
}

// ปุ่มในแถว: เฉพาะงานหลักของสถานะนั้น (แดงเฉพาะ "ยืนยันยอดเข้าแล้ว" ของออเดอร์รอตรวจ)
function rowAction(o) {
  if (['pending_payment', 'expired'].includes(o.status)) return '';
  const a = actionsFor(o)[0];
  if (!a) return '';
  const primary = o.status === 'paid_pending_review';
  return `<button type="button" class="act ${primary ? 'primary' : ''}" data-act="${a[1]}" data-id="${esc(o.id)}">${a[0]}</button>`;
}

async function loadOrders() {
  if (!$('#q')) return; // อยู่แท็บอื่น (เช่น แชท) — ไม่มีตารางออเดอร์ให้วาด
  await guarded(async () => {
    const params = new URLSearchParams({ status: filter, q: $('#q').value.trim() });
    const list = await api('/api/admin/orders?' + params, { headers: auth() });
    if (!$('#rows')) return;
    current = new Map(list.map((o) => [o.id, o]));
    $('#count').textContent = `${list.length} รายการ`;
    const searchAll = $('#q').value.trim() && filter ? ' <button type="button" class="act" id="search-all">ค้นหาทุกสถานะ</button>' : '';
    $('#rows').innerHTML = list.length ? list.map((o) => `
      <tr data-row="${esc(o.id)}" class="${o.id === openId ? 'open' : ''}">
        <td><button type="button" class="row-open" data-open="${esc(o.id)}"><b>${esc(o.id)}</b><small>${thaiTime(o.createdAt)}</small></button></td>
        <td><div class="g-line">${adminIcon(o.gameSlug, o.gameName)}<div>${esc(o.gameName)}<small>${esc(o.packageName)}</small></div></div></td>
        <td>${esc(playerText(o))}${o.playerNickname ? `<small class="nick">${esc(o.playerNickname)}</small>` : ''}</td>
        <td>${esc(o.lineId || '–')}</td>
        <td class="r"><b>${baht(o.amount)}</b></td>
        <td>${badge(o.status)}</td>
        <td>${rowAction(o)}</td>
      </tr>`).join('')
      : `<tr><td colspan="7" class="empty" style="text-align:left">ไม่มีออเดอร์ในสถานะนี้${searchAll}</td></tr>`;
    if ($('#search-all')) $('#search-all').addEventListener('click', () => setFilter(''));
    bindActions($('#rows'));
    document.querySelectorAll('[data-open]').forEach((b) => b.addEventListener('click', () => openDetail(b.dataset.open)));
    // แผงรายละเอียด: เลือกแถวแรกให้อัตโนมัติ / อัปเดตเมื่อออเดอร์เปลี่ยน (ถ้าไม่ได้พิมพ์หมายเหตุค้างไว้)
    const note = $('#d-note');
    if (!openId && list.length) openDetail(list[0].id);
    else if (openId && current.has(openId) && current.get(openId).updatedAt !== $('#detail').dataset.updated && !(note && note.value)) {
      openDetail(openId);
    }
  });
}

function bindActions(root) {
  root.querySelectorAll('[data-act]').forEach((b) => b.addEventListener('click', () => runAction(b)));
}

async function runAction(btn, note = '') {
  // ปุ่มอันตรายต้องกดซ้ำภายใน 4 วินาที
  if (btn.hasAttribute('data-danger') && !btn.dataset.armed) {
    const label = btn.textContent;
    btn.dataset.armed = '1';
    btn.textContent = `กดอีกครั้งเพื่อ${label}`;
    setTimeout(() => { delete btn.dataset.armed; btn.textContent = label; }, 4000);
    return;
  }
  const id = btn.dataset.id;
  const [kind, status] = btn.dataset.act.split(':');
  btn.disabled = true;
  await guarded(async () => {
    const path = { retry: 'retry', 'refund-wallet': 'refund-wallet' }[kind] || 'status';
    const url = `/api/admin/orders/${encodeURIComponent(id)}/${path}`;
    const r = await api(url, { method: 'POST', headers: auth(), body: kind === 'status' ? { status, note } : { note } });
    if (kind === 'refund-wallet') return flash(`${id}: คืนเข้ายอดเงินลูกค้าแล้ว (ยอดคงเหลือ ${baht(r.balance)})`, true);
    flash(r.autoFulfillQueued
      ? `${id}: ${kind === 'retry' ? 'สั่งเติมใหม่แล้ว' : ST[status]} — ระบบกำลังเติมอัตโนมัติ`
      : `${id}: เปลี่ยนเป็น "${ST[status]}" แล้ว`, true);
  });
  btn.disabled = false;
  await Promise.all([loadStats(), loadOrders()]);
  if (openId === id) openDetail(id);
}

async function openDetail(id) {
  openId = id;
  document.querySelectorAll('[data-row]').forEach((tr) => tr.classList.toggle('open', tr.dataset.row === id));
  const box = $('#detail');
  // ออเดอร์อาจหลุดจากตัวกรองหลังเปลี่ยนสถานะ → ดึงด้วยเลขออเดอร์ เพื่อให้แผงยังเปิดอยู่
  const o = current.get(id) || ((await guarded(() =>
    api('/api/admin/orders?q=' + encodeURIComponent(id), { headers: auth() }))) || []).find((x) => x.id === id);
  if (!o || openId !== id || !box) { if (box && openId === id) box.hidden = true; return; }
  const audit = (await guarded(() => api(`/api/admin/orders/${encodeURIComponent(id)}/audit`, { headers: auth() }))) || [];
  if (openId !== id) return;

  const game = gamesBySlug[o.gameSlug];
  const fieldLabel = (name) => ((game && game.fields) || []).find((f) => f.name === name)?.label || name;
  const row = (k, v) => (v ? `<dt>${k}</dt><dd>${esc(v)}</dd>` : '');
  const inputs = Object.entries(o.playerInputs || {});
  const acts = actionsFor(o).map(([label, act, kind]) =>
    `<button type="button" class="act ${kind === 'primary' ? 'primary' : ''}" data-act="${act}" data-id="${esc(o.id)}" ${kind === 'danger' ? 'data-danger' : ''}>${label}</button>`).join('');

  box.dataset.updated = o.updatedAt || '';
  box.hidden = false;
  box.innerHTML = `
    <div class="detail-head">
      <div><small>${thaiTime(o.createdAt)}</small><h2>${esc(o.id)}</h2></div>
      ${badge(o.status)}
    </div>
    <div class="player-box">
      <div class="g-line">${adminIcon(o.gameSlug, o.gameName)}<small>${esc(o.gameName)} · ${esc(o.packageName)}</small></div>
      <p class="uid-big">${esc(playerText(o))}</p>
      ${o.playerNickname ? `<p class="nick">✓ ชื่อในเกม: ${esc(o.playerNickname)}</p>` : '<p class="nick none">ยังไม่ได้ตรวจชื่อในเกม</p>'}
    </div>
    <dl>
      <dt>ยอด</dt><dd><b>${baht(o.amount)}</b></dd>
      ${inputs.length > 1 ? inputs.map(([k, v]) => row(esc(fieldLabel(k)), v)).join('') : ''}
      <dt>LINE</dt><dd>${esc(o.lineId || '–')}</dd>
      ${row('ติดต่อ', o.contact)}
      <dt>หมายเหตุลูกค้า</dt><dd>${esc(o.customerNote || '–')}</dd>
      <dt>อ้างอิงการโอน</dt><dd>${esc(o.paymentRef || '–')}</dd>
      ${row('อ้างอิง supplier', o.supplierRef)}
      ${row('หมดเวลาชำระ', o.expiresAt && thaiTime(o.expiresAt))}
    </dl>
    <div>
      <label for="d-note" class="sr-only">หมายเหตุของแอดมิน</label>
      <div class="capsule" style="min-height:44px"><input id="d-note" maxlength="200" autocomplete="off" placeholder="หมายเหตุของแอดมิน (บันทึกในประวัติ)"></div>
    </div>
    ${acts ? `<div class="detail-acts">${acts}</div>` : ''}
    <details>
      <summary>เปลี่ยนสถานะเอง</summary>
      <div class="row">
        <label for="d-status" class="sr-only">สถานะใหม่</label>
        <select id="d-status">${Object.entries(ST).filter(([k]) => k !== o.status).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select>
        <button type="button" class="act" id="d-set">บันทึก</button>
      </div>
    </details>
    <div>
      <h3>ประวัติ</h3>
      <ol class="log">
        ${audit.map((a) => `
          <li><span class="t">${clockTime(a.at)}</span>
            <span class="x">${AUDIT_LABEL[a.action] || `${a.from ? `${esc(ST[a.from] || a.from)} → ` : ''}${esc(ST[a.to] || a.to || a.action)}`}
              ${a.note ? `<small>${esc(a.note)}</small>` : ''}</span>
            <span class="by">${esc(ACTOR[a.actor] || a.actor)}</span></li>`).join('') || '<li>ยังไม่มีประวัติ</li>'}
      </ol>
    </div>`;
  box.querySelectorAll('.detail-acts [data-act]').forEach((b) => b.addEventListener('click', () => runAction(b, $('#d-note').value)));
  $('#d-set').addEventListener('click', () => {
    const b = $('#d-set');
    b.dataset.id = id;
    b.dataset.act = 'status:' + $('#d-status').value;
    runAction(b, $('#d-note').value);
  });
}

// ---------- แชทในออเดอร์ ----------
const CHAT_POLL_MS = 10000;
const QUICK_REPLIES = [
  'รับทราบครับ กำลังเติมให้ รอสักครู่',
  'เติมเรียบร้อยแล้วครับ ตรวจในเกมได้เลย',
  'UID ไม่ถูกต้อง รบกวนตรวจสอบ OpenID/Riot ID อีกครั้งครับ',
  'ยังไม่พบยอดโอนเข้า รบกวนตรวจสอบยอดและเวลาที่โอนครับ',
];
let chatTimer, chatId = null, chatThreads = [], chatSig = '';

// ตัวนับรวมที่หัวแท็บ + รายการเธรด (ถ้าเปิดแท็บแชทอยู่) + เธรดที่เปิดอยู่เมื่อมีข้อความใหม่
async function loadInbox() {
  await guarded(async () => {
    const r = await api('/api/admin/messages', { headers: auth() });
    chatThreads = r.threads;
    const badge = $('#chat-count');
    badge.hidden = !r.unread;
    badge.textContent = r.unread > 99 ? '99+' : String(r.unread);
    $('[data-tab="chat"]').setAttribute('aria-label', r.unread ? `แชท ยังไม่อ่าน ${r.unread} ข้อความ` : 'แชท');
    if (!$('#threads')) return;
    renderThreads();
    const t = chatThreads.find((x) => x.orderId === chatId);
    const sig = t ? `${t.total}:${t.last && t.last.createdAt}` : '';
    if (chatId && sig !== chatSig) openThread(chatId, { keepInput: true });
  });
}

function showChat() {
  openId = null;
  $('#tab').innerHTML = `
    <div class="chat-admin">
      <section class="panel ca-list" aria-labelledby="ca-title">
        <h2 id="ca-title">แชทจากลูกค้า</h2>
        <p class="muted" style="font-size:13px">เรียงตามข้อความล่าสุด · อัปเดตทุก 10 วินาที</p>
        <ul class="threads" id="threads"><li class="muted">กำลังโหลด…</li></ul>
      </section>
      <section class="panel ca-thread" id="ca-thread" aria-label="เธรดแชท"><p class="muted">เลือกออเดอร์ทางซ้ายเพื่อดูแชท</p></section>
    </div>`;
  loadInbox();
}

function renderThreads() {
  const box = $('#threads');
  if (!box) return;
  if (!chatThreads.length) return void (box.innerHTML = '<li class="muted">ยังไม่มีลูกค้าทักในออเดอร์</li>');
  box.innerHTML = chatThreads.map((t) => `
    <li><button type="button" class="thread" data-thread="${esc(t.orderId)}" aria-pressed="${t.orderId === chatId}">
      ${adminIcon(t.gameSlug, t.gameName)}
      <span class="th-text"><b>${esc(t.orderId)}</b><small>${esc(t.gameName)} · ${esc(t.packageName)}</small>
        <span class="th-last"></span></span>
      <span class="th-side"><small>${t.last ? esc(clockTime(t.last.createdAt)) : ''}</small>
        ${t.unread ? `<span class="th-unread" aria-label="ยังไม่อ่าน ${t.unread} ข้อความ">${t.unread}</span>` : ''}</span>
    </button></li>`).join('');
  // ต้นข้อความล่าสุดใส่ด้วย textContent (ข้อความของลูกค้า)
  box.querySelectorAll('[data-thread]').forEach((b) => {
    const t = chatThreads.find((x) => x.orderId === b.dataset.thread);
    const last = b.querySelector('.th-last');
    if (t.last) last.textContent = `${t.last.sender === 'admin' ? 'คุณ: ' : t.last.sender === 'system' ? 'ระบบ: ' : ''}${t.last.body}`;
    b.addEventListener('click', () => openThread(b.dataset.thread));
  });
}

function messageItem(m) {
  const li = document.createElement('li');
  // หลังบ้าน: ข้อความแอดมินชิดขวา · ลูกค้าชิดซ้าย (ป้าย "ลูกค้า") · ระบบอยู่กลาง
  li.className = `oc-msg ${m.sender === 'admin' ? 'me' : m.sender === 'customer' ? 'admin' : 'system'}`;
  if (m.sender === 'customer') {
    const who = document.createElement('span');
    who.className = 'oc-who';
    who.textContent = 'ลูกค้า';
    li.append(who);
  }
  const p = document.createElement('p');
  p.className = 'oc-text';
  p.textContent = m.body;
  const time = document.createElement('time');
  time.dateTime = m.createdAt;
  time.textContent = `${thaiTime(m.createdAt)}${m.sender === 'admin' && m.readByCustomerAt ? ' · ลูกค้าอ่านแล้ว' : ''}`;
  li.append(p, time);
  return li;
}

async function openThread(id, { keepInput = false } = {}) {
  const box = $('#ca-thread');
  if (!box) return;
  const draft = keepInput && $('#ca-input') ? $('#ca-input').value : '';
  const typing = keepInput && document.activeElement === $('#ca-input');
  chatId = id;
  document.querySelectorAll('[data-thread]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.thread === id)));
  const r = await guarded(() => api(`/api/admin/orders/${encodeURIComponent(id)}/messages`, { headers: auth() }));
  if (!r || chatId !== id || !$('#ca-thread')) return;
  const o = r.order;
  current.set(o.id, o); // ให้ปุ่มเปลี่ยนสถานะ (runAction) ใช้ได้
  const acts = actionsFor(o).map(([label, act, kind]) =>
    `<button type="button" class="act ${kind === 'primary' ? 'primary' : ''}" data-act="${act}" data-id="${esc(o.id)}" ${kind === 'danger' ? 'data-danger' : ''}>${label}</button>`).join('');
  box.innerHTML = `
    <div class="ca-head">
      ${adminIcon(o.gameSlug, o.gameName)}
      <div class="ca-sum"><h2>${esc(o.id)}</h2>
        <small>${esc(o.gameName)} · ${esc(o.packageName)} · UID ${esc(playerText(o))} · <b>${baht(o.amount)}</b></small></div>
      ${badge(o.status)}
    </div>
    ${acts ? `<div class="detail-acts">${acts}</div>` : ''}
    <ol class="oc-list ca-msgs" id="ca-msgs" aria-label="ข้อความในออเดอร์ ${esc(o.id)}"></ol>
    ${r.canSend || ['completed', 'refunded'].includes(o.status) ? `
    <form class="ca-form" id="ca-form" novalidate>
      <div class="quick" role="group" aria-label="ข้อความตอบด่วน">
        ${QUICK_REPLIES.map((q, i) => `<button type="button" class="act" data-quick="${i}">${esc(q)}</button>`).join('')}
      </div>
      <div class="oc-box">
        <label class="sr-only" for="ca-input">ข้อความตอบลูกค้า</label>
        <textarea id="ca-input" rows="2" maxlength="500" placeholder="พิมพ์ตอบลูกค้า (Enter ส่ง · Shift+Enter ขึ้นบรรทัด)"></textarea>
        <button type="submit" class="oc-send" aria-label="ส่งข้อความ">${ICON.send}</button>
      </div>
      <div class="oc-meta"><span class="oc-err" id="ca-err" role="alert"></span><span class="oc-count" id="ca-count">0/500</span></div>
      ${r.state === 'closed' ? '<p class="muted" style="font-size:12px">แชทฝั่งลูกค้าปิดแล้ว (เกิน 7 วันหลังจบออเดอร์) ลูกค้ายังอ่านข้อความใหม่ได้</p>' : ''}
    </form>` : '<p class="muted">ออเดอร์นี้ยังไม่ได้ชำระเงิน ลูกค้ายังไม่เห็นแชท</p>'}`;
  const list = $('#ca-msgs');
  r.messages.forEach((m) => list.append(messageItem(m)));
  list.scrollTop = list.scrollHeight;
  const t = chatThreads.find((x) => x.orderId === id);
  chatSig = t ? `${t.total}:${t.last && t.last.createdAt}` : '';
  box.querySelectorAll('.detail-acts [data-act]').forEach((b) => b.addEventListener('click', async () => {
    await runAction(b);
    openThread(id, { keepInput: true });
  }));
  bindReply(id, draft);
  if (typing) $('#ca-input').focus();
  // อ่านแล้ว → ตัวนับหาย
  if (r.messages.some((m) => m.sender === 'customer' && !m.readByAdminAt)) {
    await guarded(() => api(`/api/admin/orders/${encodeURIComponent(id)}/messages/read`, { method: 'POST', headers: auth(), body: {} }));
    loadInbox();
  }
}

function bindReply(id, draft) {
  const form = $('#ca-form');
  if (!form) return;
  const input = $('#ca-input');
  const sync = () => ($('#ca-count').textContent = `${[...input.value].length}/500`);
  input.value = draft;
  sync();
  input.addEventListener('input', sync);
  form.querySelectorAll('[data-quick]').forEach((b) => b.addEventListener('click', () => {
    input.value = QUICK_REPLIES[Number(b.dataset.quick)];
    sync();
    input.focus();
  }));
  const send = async () => {
    const err = $('#ca-err');
    err.textContent = '';
    if (!input.value.trim()) return input.focus();
    const btn = form.querySelector('.oc-send');
    btn.disabled = true;
    await guarded(async () => {
      try {
        await api(`/api/admin/orders/${encodeURIComponent(id)}/messages`, { method: 'POST', headers: auth(), body: { body: input.value } });
      } catch (e) {
        if (/เข้าสู่ระบบ/.test(e.message)) throw e;
        err.textContent = e.message;
        btn.disabled = false;
        return;
      }
      input.value = '';
      await openThread(id);
      loadInbox();
      $('#ca-input')?.focus();
    });
  };
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      send();
    }
  });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    send();
  });
}

// ---------- ยอดเงินลูกค้า ----------
const SOURCE = {
  order: 'จ่ายออเดอร์', refund: 'คืนเงินออเดอร์', admin: 'แอดมินปรับยอด', truemoney: 'ซองอั่งเปา TrueMoney',
  promptpay: 'เติมผ่านพร้อมเพย์', coupon: 'คูปองเติมเงิน',
};
let walletUser = null; // { userId, email }

async function showWallets() {
  openId = null;
  walletUser = null;
  $('#tab').innerHTML = `
    <section class="panel w-pending" id="w-pending" aria-labelledby="w-pending-title" hidden></section>
    <div class="wallet-admin">
      <section class="panel" aria-labelledby="w-find">
        <h2 id="w-find">ค้นหาลูกค้า</h2>
        <p class="muted w-total">ยอดเงินลูกค้ารวม <b id="w-total">–</b> (ร้านต้องให้บริการตามยอดนี้)</p>
        <div class="capsule">${ICON.search()}<label for="wq" class="sr-only">อีเมลลูกค้า</label>
          <input id="wq" type="search" placeholder="ค้นจากอีเมล (ว่าง = บัญชีที่มียอดเงิน)"></div>
        <div class="w-list" id="w-list"></div>
      </section>
      <section class="panel" id="w-detail" aria-labelledby="w-detail-title" hidden></section>
    </div>
    <div class="wallet-admin coupon-admin">
      <section class="panel" aria-labelledby="cp-new-title">
        <h2 id="cp-new-title">สร้างคูปองเติมเงิน</h2>
        <form class="cp-form" id="cp-form" novalidate>
          <label>มูลค่า (บาท)<input id="cp-amount" inputmode="decimal" required></label>
          <label>จำนวนใบ<input id="cp-count" inputmode="numeric" value="1"></label>
          <label>ใช้ได้กี่ครั้งต่อใบ<input id="cp-uses" inputmode="numeric" value="1"></label>
          <label>หมดอายุ (ไม่ใส่ = ไม่หมด)<input id="cp-exp" type="date"></label>
          <label class="wide">หมายเหตุ (เห็นเฉพาะหลังบ้าน)<input id="cp-note" maxlength="100"></label>
          <button class="btn btn-red wide" type="submit" id="cp-go">สร้างคูปอง</button>
        </form>
        <div class="cp-made" id="cp-made" hidden></div>
      </section>
      <section class="panel" aria-labelledby="cp-list-title">
        <h2 id="cp-list-title">คูปองทั้งหมด</h2>
        <div class="cp-list" id="cp-list"><p class="muted">กำลังโหลด…</p></div>
      </section>
    </div>`;
  let debounce;
  $('#wq').addEventListener('input', () => { clearTimeout(debounce); debounce = setTimeout(loadWallets, 300); });
  $('#cp-form').addEventListener('submit', createCoupons);
  loadWallets();
  loadPendingTopups();
  loadCoupons();
}

// การเติมเงินที่ระบบภายนอกตอบไม่ชัด (เช่น TrueMoney ไม่ตอบ) — ลองใหม่ หรือปฏิเสธ
const METHOD = { truemoney: 'ซองอั่งเปา TrueMoney', promptpay: 'พร้อมเพย์ (QR ยอดรวมสตางค์)' };
async function loadPendingTopups() {
  await guarded(async () => {
    const list = await api('/api/admin/topups', { headers: auth() });
    const box = $('#w-pending');
    if (!box) return;
    box.hidden = !list.length;
    if (!list.length) return;
    box.innerHTML = `
      <h2 id="w-pending-title">การเติมเงินที่ต้องตรวจด้วยมือ (${list.length})</h2>
      <p class="muted w-total">พร้อมเพย์: ดูในแอปธนาคารของร้านว่ามีเงินเข้า<b>ตรงยอดทุกสตางค์</b>แล้วกด "ยืนยันได้รับเงิน" · TrueMoney: ตรวจในแอป TrueMoney ของร้าน เข้าแล้วแต่ยอดลูกค้ายังไม่ขึ้นให้ "ลองอีกครั้ง" ถ้ายังไม่ขึ้นให้ปฏิเสธแล้วปรับยอดด้วยมือ</p>
      <ul class="w-entries">${list.map((t) => {
        const pp = t.method === 'promptpay';
        const what = [METHOD[t.method] || t.method, t.amount != null ? money2(t.amount) : '', thaiTime(t.createdAt),
          t.status === 'expired' ? 'QR หมดเวลาแล้ว' : pp ? 'รอโอน' : '', t.reason].filter(Boolean).join(' · ');
        return `
        <li><span>${esc(t.id)} · ${esc(t.email)}<small>${esc(what)}</small></span>
          <span class="w-acts">
            ${pp ? `<button type="button" class="act primary" data-topup="approve" data-id="${esc(t.id)}">ยืนยันได้รับเงิน ${esc(money2(t.amount))}</button>`
              : `<button type="button" class="act primary" data-topup="retry" data-id="${esc(t.id)}">ลองอีกครั้ง</button>`}
            <button type="button" class="act" data-topup="reject" data-id="${esc(t.id)}">ปฏิเสธ</button>
          </span></li>`;
      }).join('')}
      </ul>`;
    box.querySelectorAll('[data-topup]').forEach((b) => b.addEventListener('click', () => topupAction(b)));
  });
}

async function topupAction(btn) {
  // ปฏิเสธ / ยืนยันได้รับเงิน ต้องกดซ้ำภายใน 4 วินาที (เหมือนปุ่มอันตรายอื่น)
  if ((btn.dataset.topup === 'reject' || btn.dataset.topup === 'approve') && !btn.dataset.armed) {
    const label = btn.textContent;
    btn.dataset.armed = '1';
    btn.textContent = btn.dataset.topup === 'reject' ? 'กดอีกครั้งเพื่อปฏิเสธ' : 'เงินเข้าจริงแล้ว? กดอีกครั้ง';
    setTimeout(() => { delete btn.dataset.armed; btn.textContent = label; }, 4000);
    return;
  }
  btn.disabled = true;
  const id = btn.dataset.id;
  await guarded(async () => {
    try {
      const r = await api(`/api/admin/topups/${encodeURIComponent(id)}/${btn.dataset.topup}`, { method: 'POST', headers: auth(), body: {} });
      if (btn.dataset.topup === 'reject') flash(`${id}: ปฏิเสธแล้ว`, true);
      else if (r.status === 'credited') flash(`${id}: เติมเข้ายอดเงินแล้ว ${baht(r.amount)}`, true);
      else if (r.status === 'duplicate') flash(`${id}: รายการนี้เข้ายอดไปแล้ว`, true);
      else if (r.status === 'rejected') flash(`${id}: TrueMoney ปฏิเสธซองนี้ — ${r.message}`);
      else flash(`${id}: TrueMoney ยังไม่ตอบ ลองใหม่ภายหลัง`);
    } catch (e) {
      if (/เข้าสู่ระบบ/.test(e.message)) throw e;
      flash(e.message);
    }
  });
  await Promise.all([loadPendingTopups(), loadWallets()]);
}

// ---------- คูปองเติมเงิน ----------
const money2 = (n) => '฿' + Number(n).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

async function loadCoupons() {
  await guarded(async () => {
    const list = await api('/api/admin/coupons', { headers: auth() });
    const box = $('#cp-list');
    if (!box) return;
    if (!list.length) return void (box.innerHTML = '<p class="muted">ยังไม่มีคูปอง สร้างได้จากฟอร์มด้านซ้าย</p>');
    const now = Date.now();
    box.innerHTML = `<ul class="w-entries">${list.map((k) => {
      const expired = k.expiresAt && Date.parse(k.expiresAt) <= now;
      const state = !k.active ? 'ปิดแล้ว' : expired ? 'หมดอายุ' : k.usedCount >= k.maxUses ? 'ใช้ครบแล้ว' : '';
      const detail = [`ใช้แล้ว ${k.usedCount} / ${k.maxUses}`, k.expiresAt ? `หมดอายุ ${thaiTime(k.expiresAt)}` : 'ไม่หมดอายุ', k.note, state]
        .filter(Boolean).join(' · ');
      return `<li class="${state ? 'off' : ''}"><span><code class="cp-code">${esc(k.code)}</code><small>${esc(detail)}</small></span>
        <span class="w-acts"><b>${esc(money2(k.amount))}</b>
          <button type="button" class="act" data-cp="${esc(k.id)}" data-on="${k.active ? '0' : '1'}">${k.active ? 'ปิดคูปอง' : 'เปิดอีกครั้ง'}</button></span></li>`;
    }).join('')}</ul>`;
    box.querySelectorAll('[data-cp]').forEach((b) => b.addEventListener('click', () => toggleCoupon(b)));
  });
}

async function toggleCoupon(btn) {
  btn.disabled = true;
  await guarded(async () => {
    try {
      await api(`/api/admin/coupons/${encodeURIComponent(btn.dataset.cp)}/active`, { method: 'POST', headers: auth(), body: { active: btn.dataset.on === '1' } });
    } catch (e) {
      if (/เข้าสู่ระบบ/.test(e.message)) throw e;
      flash(e.message);
    }
  });
  loadCoupons();
}

async function createCoupons(ev) {
  ev.preventDefault();
  const btn = $('#cp-go');
  const exp = $('#cp-exp').value;
  const body = {
    amount: Number($('#cp-amount').value.replace(/[,\s฿]/g, '')),
    count: Number($('#cp-count').value || 1),
    maxUses: Number($('#cp-uses').value || 1),
    // วันที่ที่เลือก = ใช้ได้ถึงสิ้นวันนั้นตามเวลาไทย
    expiresAt: exp ? new Date(`${exp}T23:59:59+07:00`).toISOString() : null,
    note: $('#cp-note').value.trim(),
  };
  btn.disabled = true;
  await guarded(async () => {
    try {
      const list = await api('/api/admin/coupons', { method: 'POST', headers: auth(), body });
      const codes = list.map((k) => k.code).join('\n');
      const made = $('#cp-made');
      made.innerHTML = `<p><b>สร้างแล้ว ${list.length} ใบ × ${esc(money2(list[0].amount))}</b> · คัดลอกรหัสไปแจกได้เลย</p>
        <textarea class="cp-codes" readonly rows="${Math.min(list.length, 8)}" aria-label="รหัสคูปองที่สร้าง">${esc(codes)}</textarea>
        <button type="button" class="act primary" id="cp-copy">คัดลอกรหัสทั้งหมด</button>`;
      made.hidden = false;
      $('#cp-copy').addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(codes);
          flash('คัดลอกรหัสแล้ว', true);
        } catch {
          $('.cp-codes').select();
        }
      });
      $('#cp-form').reset();
      loadCoupons();
    } catch (e) {
      if (/เข้าสู่ระบบ/.test(e.message)) throw e;
      flash(e.message);
    }
  });
  btn.disabled = false;
}

async function loadWallets() {
  await guarded(async () => {
    const r = await api('/api/admin/wallets?' + new URLSearchParams({ q: $('#wq').value.trim() }), { headers: auth() });
    if (!$('#w-list')) return;
    $('#w-total').textContent = baht(r.total);
    $('#w-list').innerHTML = r.wallets.length
      ? r.wallets.map((w) => `
        <button type="button" class="w-row" data-user="${esc(w.userId)}" data-email="${esc(w.email)}" aria-pressed="${walletUser && walletUser.userId === w.userId}">
          <span>${esc(w.email)}<small>${w.updatedAt ? `เคลื่อนไหวล่าสุด ${esc(thaiTime(w.updatedAt))}` : 'ยังไม่เคยมียอดเงิน'}</small></span>
          <b>${baht(w.balance)}</b>
        </button>`).join('')
      : '<p class="empty">ไม่พบบัญชี</p>';
    document.querySelectorAll('.w-row').forEach((b) => b.addEventListener('click', () => {
      walletUser = { userId: b.dataset.user, email: b.dataset.email };
      document.querySelectorAll('.w-row').forEach((x) => x.setAttribute('aria-pressed', x === b));
      loadWalletDetail();
    }));
  });
}

async function loadWalletDetail() {
  const box = $('#w-detail');
  if (!box || !walletUser) return;
  await guarded(async () => {
    const d = await api(`/api/admin/wallets/${encodeURIComponent(walletUser.userId)}`, { headers: auth() });
    box.hidden = false;
    box.innerHTML = `
      <h2 id="w-detail-title">${esc(d.email)}</h2>
      <p class="w-balance">ยอดคงเหลือ <b>${baht(d.balance)}</b></p>
      <form id="w-adjust" class="w-adjust" novalidate>
        <h3>ปรับยอดด้วยมือ</h3>
        <label for="w-amt">จำนวน (บาท — ใส่ติดลบเพื่อหัก)</label>
        <input id="w-amt" inputmode="decimal" autocomplete="off" placeholder="เช่น 50 หรือ -20">
        <label for="w-reason">เหตุผล (จำเป็น · บันทึกใน audit)</label>
        <input id="w-reason" maxlength="200" autocomplete="off" placeholder="เช่น ชดเชยออเดอร์ล่าช้า">
        <p class="error" id="w-err" role="alert"></p>
        <button class="btn btn-red btn-sm" type="submit">บันทึกการปรับยอด</button>
      </form>
      <h3>ประวัติรายการ</h3>
      ${d.entries.length ? `<ul class="w-entries">${d.entries.map((e) => `
        <li><span>${esc(SOURCE[e.source] || e.source)}${e.note ? ` · ${esc(e.note)}` : ''}<small>${esc(thaiTime(e.createdAt))}${e.orderId ? ` · ${esc(e.orderId)}` : ''}</small></span>
          <b class="${e.amount > 0 ? 'plus' : ''}">${e.amount > 0 ? '+' : '−'}${baht(Math.abs(e.amount))}</b></li>`).join('')}</ul>`
        : '<p class="empty">ยังไม่มีรายการ</p>'}`;
    $('#w-adjust').addEventListener('submit', (ev) => {
      ev.preventDefault();
      adjustWallet();
    });
  });
}

async function adjustWallet() {
  const err = $('#w-err');
  err.textContent = '';
  const amount = Number($('#w-amt').value.trim().replace(/,/g, ''));
  const reason = $('#w-reason').value.trim();
  if (!Number.isFinite(amount) || amount === 0) return (err.textContent = 'ใส่จำนวนเงิน เช่น 50 หรือ -20');
  if (reason.length < 3) return (err.textContent = 'กรุณาใส่เหตุผลการปรับยอด');
  await guarded(async () => {
    try {
      const r = await api(`/api/admin/wallets/${encodeURIComponent(walletUser.userId)}/adjust`, {
        method: 'POST', headers: auth(), body: { amount, reason },
      });
      flash(`${walletUser.email}: ปรับยอดแล้ว (คงเหลือ ${baht(r.balance)})`, true);
    } catch (e) {
      if (/เข้าสู่ระบบ/.test(e.message)) throw e;
      err.textContent = e.message;
      return;
    }
    await Promise.all([loadWallets(), loadWalletDetail()]);
  });
}

// ---------- เกมและราคา ----------
const flagSwitch = (g, flag, label, on) => `
  <button type="button" class="g-flag" role="switch" aria-checked="${on}" data-slug="${esc(g.slug)}" data-flag="${flag}"
    aria-label="${esc(g.name)}: ${label}"><span class="dr-switch" aria-hidden="true"></span><span>${label}</span></button>`;

function renderGameFlags(list) {
  $('#gflags').innerHTML = list.map((g) => `
    <li><span class="gf-name">${esc(g.name)}${g.active === false ? ' <small class="muted">ปิดขาย</small>' : ''}</span>
      ${flagSwitch(g, 'active', 'เปิดขาย', g.active !== false)}
      ${flagSwitch(g, 'comingSoon', 'เร็ว ๆ นี้', g.comingSoon === true)}</li>`).join('');
  document.querySelectorAll('.g-flag').forEach((b) => b.addEventListener('click', () => guarded(async () => {
    const on = b.getAttribute('aria-checked') !== 'true';
    const out = $('#gferr');
    out.className = 'error';
    out.textContent = '';
    b.disabled = true;
    try {
      await api(`/api/admin/games/${encodeURIComponent(b.dataset.slug)}/flags`, {
        method: 'POST', headers: auth(), body: { [b.dataset.flag]: on },
      });
    } catch (e) {
      b.disabled = false;
      if (/เข้าสู่ระบบ/.test(e.message)) throw e;
      out.textContent = e.message;
      return;
    }
    await loadGames();
    out.className = 'ok';
    out.textContent = 'บันทึกแล้ว';
  })));
}

async function loadGames() {
  const list = await api('/api/admin/games', { headers: auth() });
  gamesBySlug = Object.fromEntries(list.map((g) => [g.slug, g]));
  $('#json').value = JSON.stringify(list, null, 2);
  renderGameFlags(list);
  renderWarnings(list);
}

// เตือน (สีแดง): แพ็กที่เปิดขายแต่ราคาขาย ≤ ราคาทุน · ใช้ Lapakgaming แต่แพ็กยังไม่จับคู่สินค้า (= แอดมินเติมเอง)
function renderWarnings(list) {
  const box = $('#gwarn');
  if (!box) return;
  const lapak = supplierInfo && supplierInfo.provider === 'lapakgaming';
  const items = [];
  for (const g of list.filter((x) => x.active !== false)) {
    for (const p of (g.packages || []).filter((x) => x.active !== false)) {
      if (typeof p.cost === 'number' && p.price <= p.cost) items.push(`${g.name} · ${p.name}: ราคาขาย ${baht(p.price)} ไม่มากกว่าราคาทุน ${baht(p.cost)}`);
      if (lapak && !(p.supplier === 'lapakgaming' && p.sku)) items.push(`${g.name} · ${p.name}: ยังไม่ได้จับคู่สินค้า Lapakgaming (ออเดอร์จะรอแอดมินเติมเอง)`);
    }
  }
  box.innerHTML = items.map((t) => `<li>${esc(t)}</li>`).join('');
  box.hidden = !items.length;
}

function supplierPanelHtml() {
  if (!supplierInfo || supplierInfo.provider !== 'lapakgaming') return '';
  const i = supplierInfo;
  const games = Object.values(gamesBySlug).filter((g) => g.active !== false);
  return `
    <section class="panel sup-panel">
      <h2>สินค้าจาก supplier (Lapakgaming${i.isDev ? ' · dev' : ''})</h2>
      <p class="muted" style="font-size:13px">${i.autoFulfill ? 'เติมอัตโนมัติเปิดอยู่' : 'ยังไม่ได้ตั้ง LAPAK_SECRET_KEY — เติมอัตโนมัติปิดอยู่'} · ประเทศ ${esc(i.countryCode || '-')}
        ${i.callbackUrl ? `<br>callback URL (กรอกในโปรไฟล์ reseller): <code class="sup-cb">${esc(i.callbackUrl)}</code>` : '<br>ยังไม่ได้ตั้ง LAPAK_CALLBACK_TOKEN (ไม่มี callback ระบบเช็คสถานะเองอย่างเดียว)'}</p>
      <div class="sup-row">
        <button type="button" class="act" id="sup-ip">ดู IP ขาออก (สำหรับ whitelist)</button>
        <span id="sup-ip-out" class="muted"></span>
      </div>
      <div class="sup-row">
        <label for="sup-game" class="sr-only">เกม</label>
        <select id="sup-game">${games.map((g) => `<option value="${esc(g.slug)}">${esc(g.name)}</option>`).join('')}</select>
        <button type="button" class="act" id="sup-load" ${i.autoFulfill ? '' : 'disabled'}>ดึงรายการสินค้าจาก supplier</button>
      </div>
      <p class="error" id="sup-err" role="status"></p>
      <div id="sup-list"></div>
    </section>`;
}

function bindSupplierPanel() {
  const ipBtn = $('#sup-ip');
  if (!ipBtn) return;
  ipBtn.addEventListener('click', () => guarded(async () => {
    $('#sup-ip-out').textContent = 'กำลังดู…';
    try {
      const r = await api('/api/admin/outbound-ip?fresh=1', { headers: auth() });
      $('#sup-ip-out').textContent = `${r.ip}${r.viaProxy ? ' (ผ่าน proxy)' : ''} — IP นี้เปลี่ยนได้ถ้าโฮสต์ย้ายเครื่อง ดู docs/supplier-lapakgaming.md`;
    } catch (e) {
      if (/เข้าสู่ระบบ/.test(e.message)) throw e;
      $('#sup-ip-out').textContent = e.message;
    }
  }));
  $('#sup-load').addEventListener('click', () => guarded(loadSupplierProducts));
}

async function loadSupplierProducts() {
  const slug = $('#sup-game').value;
  const game = gamesBySlug[slug];
  const err = $('#sup-err');
  err.textContent = '';
  $('#sup-list').innerHTML = '<p class="muted">กำลังดึงรายการ…</p>';
  let r;
  try {
    r = await api(`/api/admin/supplier/products?game=${encodeURIComponent(slug)}`, { headers: auth() });
  } catch (e) {
    $('#sup-list').innerHTML = '';
    if (/เข้าสู่ระบบ/.test(e.message)) throw e;
    err.textContent = e.message;
    return;
  }
  if (!r.products.length) {
    $('#sup-list').innerHTML = '';
    err.textContent = `Lapakgaming ไม่มีสินค้า ${game.name} สำหรับประเทศ ${r.countryCode} — แพ็กของเกมนี้จะรอแอดมินเติมเองตามเดิม (ปิดแพ็กได้ที่ JSON ด้านล่าง ถ้าไม่ต้องการขาย)`;
    return;
  }
  const opts = (game.packages || []).map((p) => `<option value="${esc(p.id)}">${esc(p.name)} (${baht(p.price)})</option>`).join('');
  const mappedTo = (code) => (game.packages || []).filter((p) => p.supplier === 'lapakgaming' && p.sku === code).map((p) => p.name).join(', ');
  $('#sup-list').innerHTML = `
    <table class="sup-table">
      <thead><tr><th>code</th><th>ชื่อสินค้า</th><th class="r">ราคาทุน</th><th>จับคู่กับแพ็กของเรา</th></tr></thead>
      <tbody>${r.products.map((p, i) => `
        <tr><td><code>${esc(p.code)}</code>${p.active ? '' : ' <small class="error">ปิดอยู่</small>'}</td><td>${esc(p.name)}</td>
          <td class="r">${esc(Number.isFinite(p.price) ? p.price.toLocaleString('th-TH') : '-')} ${esc(p.currency)}</td>
          <td><label for="sup-pkg-${i}" class="sr-only">แพ็กของเราสำหรับ ${esc(p.code)}</label>
            <select id="sup-pkg-${i}">${opts}</select>
            <button type="button" class="act" data-map="${i}">จับคู่</button>
            ${mappedTo(p.code) ? `<small class="muted">ตอนนี้: ${esc(mappedTo(p.code))}</small>` : ''}</td></tr>`).join('')}
      </tbody>
    </table>`;
  document.querySelectorAll('[data-map]').forEach((b) => b.addEventListener('click', () => guarded(async () => {
    const p = r.products[Number(b.dataset.map)];
    const pkgId = $(`#sup-pkg-${b.dataset.map}`).value;
    try {
      await api(`/api/admin/games/${encodeURIComponent(slug)}/packages/${encodeURIComponent(pkgId)}/supplier`, {
        method: 'POST', headers: auth(),
        body: { code: p.code, price: p.price, currency: p.currency, groupProduct: p.groupProduct, countryCode: p.countryCode },
      });
    } catch (e) {
      if (/เข้าสู่ระบบ/.test(e.message)) throw e;
      err.textContent = e.message;
      return;
    }
    await loadGames();
    flash(`จับคู่ ${gamesBySlug[slug].packages.find((x) => x.id === pkgId).name} กับ ${p.code} แล้ว`, true);
    await loadSupplierProducts();
  })));
}

async function showGames() {
  openId = null;
  await guarded(async () => {
    if (!supplierInfo) supplierInfo = await api('/api/admin/supplier', { headers: auth() });
    if (!Object.keys(gamesBySlug).length) {
      gamesBySlug = Object.fromEntries((await api('/api/admin/games', { headers: auth() })).map((g) => [g.slug, g]));
    }
  });
  if (!$('#tab')) return;
  $('#tab').innerHTML = `
    <ul class="gwarn error" id="gwarn" role="status" hidden></ul>
    ${supplierPanelHtml()}
    <section class="panel game-covers" aria-labelledby="gc-title">
      <h2 id="gc-title">รูปเกม</h2>
      <p class="muted" style="font-size:13px">PNG, JPEG หรือ WebP ไม่เกิน 300 KB (แนะนำสี่เหลี่ยมจัตุรัส 256×256 ขึ้นไป) · ใช้เฉพาะรูปที่ร้านมีสิทธิ์ใช้ เช่น รูปที่ supplier ให้ตัวแทนใช้ หรือ press kit ทางการ · ไม่มีรูป = ตัวอักษรบนสีของเกม</p>
      <ul class="gcovers" id="gcovers"></ul>
      <p class="error" id="gcerr" role="status"></p>
    </section>
    <section class="panel game-flags">
      <h2>เปิด/ปิดขาย</h2>
      <p class="muted" style="font-size:13px">ปิดขาย = ลูกค้าไม่เห็นเกมและสั่งใหม่ไม่ได้ (ออเดอร์เก่ายังจัดการได้ตามเดิม) · เร็ว ๆ นี้ = เกมที่ปิดขายจะโชว์เป็นชิปสีจางที่หน้าแรก</p>
      <ul class="gflags" id="gflags"></ul>
      <p class="error" id="gferr" role="status"></p>
    </section>
    <section class="panel">
      <h2>เกมและราคา</h2>
      <p class="muted" style="font-size:13px">แก้เกม ช่องข้อมูลผู้เล่น (fields) แพ็กเกจ และราคาในรูปแบบ JSON แล้วกดบันทึก · ใส่ "active": false เพื่อซ่อนแพ็กเกจ (เปิด/ปิดทั้งเกมใช้สวิตช์ด้านบน) · sku และ cost ลูกค้าไม่เห็น</p>
      <label for="json" class="sr-only">ข้อมูลเกม (JSON)</label>
      <textarea id="json" spellcheck="false"></textarea>
      <p class="error" id="gerr" role="alert"></p>
      <button class="btn btn-red btn-sm" id="save" style="display:inline-flex">บันทึกเกมและราคา</button>
    </section>`;
  bindSupplierPanel();
  await guarded(loadGames);
  await guarded(renderCovers);
  $('#save').addEventListener('click', () => guarded(async () => {
    const out = $('#gerr');
    out.className = 'error';
    out.textContent = '';
    let data;
    try { data = JSON.parse($('#json').value); } catch { return (out.textContent = 'รูปแบบ JSON ไม่ถูกต้อง ตรวจเครื่องหมายจุลภาคและวงเล็บ'); }
    try {
      await api('/api/admin/games', { method: 'PUT', headers: auth(), body: data });
      gamesBySlug = Object.fromEntries(data.map((g) => [g.slug, g]));
      renderGameFlags(data);
      renderWarnings(data);
      out.className = 'ok';
      out.textContent = 'บันทึกเกมและราคาแล้ว';
    } catch (e) {
      if (/เข้าสู่ระบบ/.test(e.message)) throw e;
      out.textContent = e.message;
    }
  }));
}

// ---------- รูปเกม ----------
async function renderCovers() {
  const box = $('#gcovers');
  if (!box) return;
  const list = await loadCovers();
  const info = Object.fromEntries(list.map((c) => [c.slug, c]));
  box.innerHTML = Object.values(gamesBySlug).map((g) => {
    const c = info[g.slug];
    return `
      <li>
        ${adminIcon(g.slug, g.name, 56)}
        <span class="gc-text"><b>${esc(g.name)}</b><small>${c ? `${esc(c.mime.replace('image/', '').toUpperCase())} · ${Math.ceil(c.size / 1024)} KB · ${esc(thaiTime(c.updatedAt))}` : 'ยังไม่มีรูป'}</small></span>
        <label class="act gc-pick">อัปโหลดรูปเกม<input type="file" class="sr-only" accept="image/png,image/jpeg,image/webp" data-cover="${esc(g.slug)}"
          aria-label="อัปโหลดรูปเกม ${esc(g.name)}"></label>
        ${c ? `<button type="button" class="act" data-uncover="${esc(g.slug)}" data-danger aria-label="ลบรูปเกม ${esc(g.name)}">ลบรูป</button>` : ''}
      </li>`;
  }).join('');
  box.querySelectorAll('[data-cover]').forEach((input) => input.addEventListener('change', () => guarded(() => uploadCover(input))));
  box.querySelectorAll('[data-uncover]').forEach((b) => b.addEventListener('click', () => guarded(() => deleteCover(b))));
}

const coverMsg = (text, ok = false) => {
  const out = $('#gcerr');
  out.className = ok ? 'ok' : 'error';
  out.textContent = text;
};

// ส่งไบต์ของไฟล์ตรง ๆ — เซิร์ฟเวอร์ตรวจชนิดจากเนื้อไฟล์และขนาดเอง (ที่นี่เช็คขนาดก่อนเพื่อตอบเร็ว)
async function uploadCover(input) {
  const file = input.files && input.files[0];
  const slug = input.dataset.cover;
  input.value = '';
  if (!file) return;
  if (file.size > 300 * 1024) return coverMsg(`ไฟล์ ${file.name} ใหญ่ ${Math.ceil(file.size / 1024)} KB — รูปต้องไม่เกิน 300 KB`);
  coverMsg('กำลังอัปโหลด…', true);
  let res;
  try {
    res = await fetch(apiUrl(`/api/admin/games/${encodeURIComponent(slug)}/cover`), {
      method: 'PUT', headers: { ...auth(), 'Content-Type': 'application/octet-stream' }, body: file,
    });
  } catch {
    return coverMsg('เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ ลองใหม่อีกครั้ง');
  }
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) throw new Error(data.error || 'กรุณาเข้าสู่ระบบใหม่');
  if (!res.ok) return coverMsg(data.error || 'อัปโหลดไม่สำเร็จ');
  await renderCovers();
  coverMsg(`อัปโหลดรูป ${gamesBySlug[slug] ? gamesBySlug[slug].name : slug} แล้ว`, true);
}

async function deleteCover(btn) {
  if (!btn.dataset.armed) {
    btn.dataset.armed = '1';
    btn.textContent = 'กดอีกครั้งเพื่อลบรูป';
    setTimeout(() => { delete btn.dataset.armed; btn.textContent = 'ลบรูป'; }, 4000);
    return;
  }
  btn.disabled = true;
  try {
    await api(`/api/admin/games/${encodeURIComponent(btn.dataset.uncover)}/cover`, { method: 'DELETE', headers: auth() });
  } catch (e) {
    btn.disabled = false;
    if (/เข้าสู่ระบบ/.test(e.message)) throw e;
    return coverMsg(e.message);
  }
  await renderCovers();
  coverMsg('ลบรูปแล้ว กลับไปใช้ตัวอักษรบนสีของเกม', true);
}

$('#logout').addEventListener('click', async () => {
  await api('/api/admin/logout', { method: 'POST', headers: auth() }).catch(() => {});
  sessionStorage.removeItem('koinz_admin');
  token = '';
  showLogin();
});
token ? showDashboard() : showLogin();

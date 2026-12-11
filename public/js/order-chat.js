// แชทในออเดอร์ (ORDER_CHAT_SPEC.md Part A) — order.js สร้างด้วย createOrderChat() แล้ววางลงช่องในหน้า
// มือถือ: ปุ่ม "แชทกับแอดมิน" ใต้การ์ดสถานะ → แผงเต็มจอ · คอม: คอลัมน์ขวาของหน้าออเดอร์
// ทุกข้อความแสดงด้วย textContent เท่านั้น (ลิงก์ในข้อความไม่ทำเป็นลิงก์ — กันฟิชชิ่ง)
// โหลดหลัง common.js
function createOrderChat({ orderId, token }) {
  const MAX = 500;
  const base = `/api/orders/${encodeURIComponent(orderId)}/messages`;
  const query = token ? `?t=${encodeURIComponent(token)}` : '';
  const desk = window.matchMedia('(min-width: 900px)');
  const seen = new Set(); // id ของข้อความที่วาดแล้ว (SSE กับผลตอนส่งมาซ้ำกันได้)
  let state = { canSend: false, state: 'loading' };
  let unread = 0;
  let sheetOpen = false;
  let lastOpener = null;
  let cfg = {};

  const el = document.createElement('section');
  el.className = 'ochat';
  el.setAttribute('aria-labelledby', 'oc-title');
  el.innerHTML = `
    <header class="oc-head">
      <span class="oc-game"></span>
      <div class="oc-title"><h2 id="oc-title">แชทกับแอดมิน</h2><small>ออเดอร์ ${esc(orderId)}</small></div>
      <button type="button" class="oc-close" aria-label="ปิดแชท">${ICON.close}</button>
    </header>
    <div class="oc-body">
      <ol class="oc-list" aria-label="ข้อความในออเดอร์นี้" aria-live="polite"></ol>
      <button type="button" class="oc-new" hidden>มีข้อความใหม่</button>
    </div>
    <form class="oc-form" novalidate>
      <p class="oc-warn">อย่าส่งรหัสผ่านหรือข้อมูลบัตรในแชท</p>
      <div class="oc-box">
        <label class="sr-only" for="oc-input">ข้อความถึงแอดมิน</label>
        <textarea id="oc-input" rows="1" maxlength="${MAX}" placeholder="พิมพ์ข้อความถึงแอดมิน" aria-describedby="oc-count oc-err"></textarea>
        <button type="submit" class="oc-send" aria-label="ส่งข้อความ">${ICON.send}</button>
      </div>
      <div class="oc-meta"><span class="oc-err" id="oc-err" role="alert"></span><span class="oc-count" id="oc-count">0/${MAX}</span></div>
    </form>
    <div class="oc-closed" hidden>
      <p>แชทของออเดอร์นี้ปิดแล้ว ติดต่อทาง LINE/Discord</p>
      <div class="oc-links"></div>
    </div>`;

  const list = el.querySelector('.oc-list');
  const body = el.querySelector('.oc-body');
  const form = el.querySelector('.oc-form');
  const input = el.querySelector('#oc-input');
  const send = el.querySelector('.oc-send');
  const err = el.querySelector('.oc-err');
  const count = el.querySelector('.oc-count');
  const newPill = el.querySelector('.oc-new');
  const closedBox = el.querySelector('.oc-closed');

  // ปุ่มมือถือใต้การ์ดสถานะ (order.js วางลงช่อง .oc-open-slot ทุกครั้งที่วาดหน้าใหม่)
  const opener = document.createElement('button');
  opener.type = 'button';
  opener.className = 'btn btn-white oc-open';
  opener.innerHTML = `${ICON.chat(20)}<span>แชทกับแอดมิน</span><span class="oc-badge" hidden></span>`;
  const badge = opener.querySelector('.oc-badge');

  // ---------- วาดข้อความ ----------
  const nearBottom = () => body.scrollHeight - body.scrollTop - body.clientHeight < 80;
  const toBottom = () => {
    body.scrollTop = body.scrollHeight;
    newPill.hidden = true;
  };

  function bubble(m) {
    const li = document.createElement('li');
    li.className = `oc-msg ${m.sender === 'customer' ? 'me' : m.sender === 'admin' ? 'admin' : 'system'}`;
    if (m.sender === 'admin') {
      const who = document.createElement('span');
      who.className = 'oc-who';
      who.textContent = 'แอดมิน';
      li.append(who);
    }
    const text = document.createElement('p');
    text.className = 'oc-text';
    text.textContent = m.body; // ห้าม innerHTML
    const time = document.createElement('time');
    time.dateTime = m.createdAt;
    time.textContent = clockTime(m.createdAt);
    if (m.sender === 'customer') time.setAttribute('aria-label', `ส่งเมื่อ ${clockTime(m.createdAt)}`);
    li.append(text, time);
    return li;
  }

  function add(m, { fromOthers = true } = {}) {
    if (!m || seen.has(m.id)) return;
    seen.add(m.id);
    const stick = nearBottom();
    list.append(bubble(m));
    if (m.sender !== 'customer' && fromOthers) {
      if (visible()) markRead();
      else setUnread(unread + 1);
    }
    if (stick || m.sender === 'customer') toBottom();
    else newPill.hidden = false;
  }

  // ชื่อปุ่มมาจากตัวหนังสือที่เห็น (ไม่ใช้ aria-label) · ตัวเลขบนป้ายมีคำอธิบายสำหรับโปรแกรมอ่านจอ
  function setUnread(n) {
    unread = n;
    badge.hidden = !n;
    badge.innerHTML = n ? `${n > 99 ? '99+' : n}<span class="sr-only"> ข้อความใหม่</span>` : '';
  }

  // เห็นแชทอยู่จริง: คอม (คอลัมน์ขวา) หรือแผงมือถือเปิดอยู่ และแท็บนี้อยู่หน้าสุด
  const visible = () => el.isConnected && document.visibilityState === 'visible' && (desk.matches || sheetOpen);

  let reading = null;
  function markRead() {
    setUnread(0);
    if (reading) return;
    reading = api(`${base}/read`, { method: 'POST', body: token ? { t: token } : {} })
      .catch(() => {})
      .finally(() => { reading = null; });
  }

  function renderState() {
    const open = state.canSend;
    form.hidden = !open;
    closedBox.hidden = state.state !== 'closed';
    el.dataset.state = state.state;
    if (state.state === 'closed') {
      const links = [[httpsOnly(cfg.shopLineUrl), 'ติดต่อร้านทาง LINE', ''], [httpsOnly(cfg.shop && cfg.shop.discordUrl), 'Discord ร้าน', ICON.community(18)]]
        .filter(([href]) => href)
        .map(([href, label, icon]) => `<a class="btn btn-white" href="${esc(href)}" target="_blank" rel="noopener">${icon}${label}</a>`);
      closedBox.querySelector('.oc-links').innerHTML = links.join('');
    }
  }

  // ---------- ข้อมูล ----------
  // ดึงข้อความทั้งชุด (ครั้งแรก / หลัง SSE หลุดแล้วต่อใหม่ — ไม่ให้ข้อความหาย)
  async function load() {
    cfg = await shopConfig;
    const data = await api(base + query);
    state = { canSend: data.canSend, state: data.state };
    const stick = !list.children.length || nearBottom();
    list.textContent = '';
    seen.clear();
    for (const m of data.messages) add(m, { fromOthers: false });
    if (!data.messages.length) {
      const li = document.createElement('li');
      li.className = 'oc-msg system oc-empty';
      li.textContent = 'มีคำถามเรื่องออเดอร์นี้ พิมพ์ถามแอดมินได้เลย';
      list.append(li);
    }
    renderState();
    if (stick) toBottom();
    setUnread(data.unread || 0);
    if (data.unread && visible()) markRead();
    return state;
  }

  async function submit() {
    const text = input.value.trim();
    err.textContent = '';
    if (!text) return input.focus();
    send.disabled = true;
    try {
      const r = await api(base, { method: 'POST', body: { ...(token ? { t: token } : {}), body: input.value } });
      list.querySelector('.oc-empty')?.remove();
      add(r.message, { fromOthers: false });
      input.value = '';
      sync();
    } catch (e) {
      err.textContent = e.message;
      if (e.status === 403) load().catch(() => {}); // แชทเพิ่งปิด → วาดสถานะใหม่
    } finally {
      send.disabled = false;
      input.focus();
    }
  }

  // ช่องพิมพ์: นับตัวอักษร + สูงตามข้อความ (สูงสุด ~5 บรรทัด)
  function sync() {
    count.textContent = `${[...input.value].length}/${MAX}`;
    input.style.height = 'auto';
    input.style.height = `${Math.min(input.scrollHeight, 132)}px`;
  }

  // ---------- เปิด/ปิด (มือถือ) ----------
  function setSheet(on, { focus = true } = {}) {
    sheetOpen = on;
    el.classList.toggle('open', on);
    if (on) {
      el.setAttribute('role', 'dialog');
      el.setAttribute('aria-modal', 'true');
    } else {
      el.removeAttribute('role');
      el.removeAttribute('aria-modal');
    }
    document.body.classList.toggle('hd-locked', on && !desk.matches);
    if (on) {
      toBottom();
      if (unread) markRead();
      if (state.canSend) input.focus();
      else el.querySelector('.oc-close').focus();
    } else if (focus) {
      (lastOpener && lastOpener.isConnected && lastOpener.getClientRects().length ? lastOpener : opener).focus();
    }
  }

  // ปุ่มแชทลอยหรือปุ่มใต้การ์ดสถานะ → มือถือเปิดแผง · คอมเลื่อนไปที่ช่องพิมพ์
  function open() {
    lastOpener = document.activeElement;
    if (desk.matches) {
      el.scrollIntoView({ block: 'nearest' });
      if (state.canSend) input.focus();
      if (unread) markRead();
      return;
    }
    setSheet(true);
  }

  opener.addEventListener('click', open);
  el.querySelector('.oc-close').addEventListener('click', () => setSheet(false));
  newPill.addEventListener('click', toBottom);
  body.addEventListener('scroll', () => { if (nearBottom()) newPill.hidden = true; });
  input.addEventListener('input', sync);
  // Enter ส่ง · Shift+Enter ขึ้นบรรทัดใหม่ (ระหว่างพิมพ์แบบ IME ไม่ส่ง)
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      if (!send.disabled) submit();
    }
  });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    submit();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && sheetOpen) setSheet(false);
  });
  document.addEventListener('visibilitychange', () => { if (unread && visible()) markRead(); });
  desk.addEventListener('change', () => {
    if (desk.matches && sheetOpen) setSheet(false, { focus: false });
    if (unread && visible()) markRead();
  });

  return {
    el,
    opener,
    load,
    push: (m) => {
      list.querySelector('.oc-empty')?.remove();
      add(m);
    },
    setGame: (game) => { el.querySelector('.oc-game').innerHTML = gameIcon(game, 32); },
    get state() { return state; },
    open,
  };
}

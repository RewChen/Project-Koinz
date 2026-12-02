// หน้ายอดเงิน / เติมเงิน (wallet.html) — โหลดหลัง config.js, common.js
// ดีไซน์ canvas "Koinz — กระเป๋าเงิน": ยอดคงเหลือ + แท็บช่องทางเติมเงิน (พร้อมเพย์ / TrueMoney / คูปอง) + ประวัติ
// แสดงเฉพาะช่องทางที่ร้านเปิด (/api/config → topupMethods) · แท็บที่เลือกอยู่ใน ?method=
(function () {
  const app = $('#app');

  // cookie สมาชิกใช้ได้เฉพาะโดเมนเว็บหลัก (GitHub Pages → ไปเว็บหลัก)
  if (memberSite.remote) {
    location.replace(memberSite.url('wallet.html'));
    return;
  }

  const SOURCE = {
    order: 'จ่ายออเดอร์', refund: 'คืนเงินออเดอร์', admin: 'ร้านปรับยอดให้', truemoney: 'ซองอั่งเปา TrueMoney',
    promptpay: 'เติมผ่านพร้อมเพย์', coupon: 'คูปองเติมเงิน',
  };
  const METHODS = {
    promptpay: { tab: 'พร้อมเพย์', title: 'พร้อมเพย์อัตโนมัติ', sub: 'สแกน QR แล้วยอดเข้าเอง ไม่ต้องส่งสลิป', icon: () => ICON.qr },
    truemoney: { tab: 'TrueMoney', title: 'ซองอั่งเปา TrueMoney', sub: 'เติมด้วยลิงก์ซองของขวัญ', icon: () => ICON.gift },
    coupon: { tab: 'คูปองเติมเงิน', title: 'คูปองเติมเงิน', sub: 'ใช้รหัสคูปองจากร้าน เพิ่มยอดเข้ากระเป๋า', icon: () => ICON.ticket },
  };
  const ORDER = ['promptpay', 'truemoney', 'coupon'];
  const QUICK = [50, 100, 200, 500, 1000];
  const POLL_MS = 3000;

  const signed = (n) => `${n > 0 ? '+' : '−'}${baht(Math.abs(n))}`;
  const money2 = (n) => '฿' + Number(n).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  let cfg = {}, w = { balance: 0, entries: [] }, methods = [], method = null;
  let pp = null;             // พร้อมเพย์ที่กำลังรอโอน { id, amount, qr, expiresAt, status }
  let timers = [];
  const stopTimers = () => { timers.forEach(clearInterval); timers = []; };

  function entryHtml(e) {
    const what = SOURCE[e.source] || 'รายการ';
    const detail = [thaiTime(e.createdAt), e.orderId, e.source === 'admin' ? e.note : ''].filter(Boolean).join(' · ');
    const title = e.source === 'order' || e.source === 'refund' ? (e.note || what) : what;
    return `<li><span>${esc(title)}<small>${esc(detail)}</small></span><b class="${e.amount > 0 ? 'plus' : ''}">${signed(e.amount)}</b></li>`;
  }

  // ---------- แต่ละช่องทาง ----------
  function headHtml(m) {
    const M = METHODS[m];
    return `
      <div class="tp-head">
        <span class="tp-icon" aria-hidden="true">${M.icon()}</span>
        <span class="tp-name"><h2 id="tp-title">${M.title}</h2><small>${M.sub}</small></span>
        <span class="fee-badge">ค่าธรรมเนียม 0%</span>
      </div>`;
  }

  const msgHtml = () => '<p class="tm-msg" id="tp-msg" role="alert" hidden></p>';

  function promptPayFormHtml() {
    const { min = 1, max = 50000 } = cfg.topupLimits || {};
    return `
      <form class="tp-form" id="pp-form" novalidate>
        <label for="pp-amt" class="tm-label">จำนวนเงินที่ต้องการเติม (บาท)</label>
        <div class="capsule amt-capsule"><span aria-hidden="true">฿</span>
          <input id="pp-amt" name="amount" inputmode="numeric" autocomplete="off" placeholder="100" aria-describedby="pp-note tp-msg"></div>
        <div class="amt-chips" role="group" aria-label="จำนวนที่ใช้บ่อย">
          ${QUICK.filter((n) => n >= min && n <= max).map((n) => `<button type="button" class="chip-amt" data-amt="${n}" aria-pressed="false">${n.toLocaleString('th-TH')}</button>`).join('')}
        </div>
        <p class="w-note" id="pp-note">ขั้นต่ำ ${baht(min)} · สูงสุด ${baht(max)} ต่อครั้ง · QR จะมีสตางค์ต่อท้ายไว้ให้ระบบรู้ว่าเป็นยอดของคุณ ไม่ต้องส่งสลิป</p>
        <button class="btn btn-red btn-lg" type="submit" id="tp-go">สร้าง QR พร้อมเพย์</button>
        ${msgHtml()}
      </form>`;
  }

  function promptPayQrHtml(t) {
    const [whole, st] = Number(t.amount).toFixed(2).split('.');
    const expired = t.status === 'expired';
    return `
      <div class="pp-qr" aria-live="polite">
        <p class="pp-label">สแกนจ่ายผ่านพร้อมเพย์ · ${esc(cfg.promptPayName || '')}</p>
        <p class="pp-amount">฿${Number(whole).toLocaleString('th-TH')}<span>.${st}</span></p>
        <p class="tm-msg bad">โอนตามยอดนี้ทุกสตางค์ (${money2(t.amount)}) ระบบใช้เศษสตางค์จับคู่ว่าเงินเป็นของคุณ — สแกน QR แล้วยอดจะขึ้นให้เอง อย่าแก้ยอด</p>
        ${expired ? `
          <div class="pp-expired" role="alert">
            <b>QR หมดเวลาแล้ว</b>
            <p>ถ้ายังไม่ได้จ่าย สร้าง QR ใหม่ได้เลย · ถ้าจ่ายไปแล้ว ไม่ต้องจ่ายซ้ำ ยอดจะเข้าเมื่อร้านได้รับเงิน หรือแชทกับแอดมินพร้อมเลขรายการ ${esc(t.id)}</p>
          </div>` : `
          <img class="pp-img" src="${esc(t.qr)}" alt="QR พร้อมเพย์ ยอด ${money2(t.amount)}" width="220" height="220">
          <p class="pp-timer">${ICON.clock()}<span>QR ใช้ได้อีก <b id="pp-left">--:--</b></span></p>
          <a class="btn btn-lg" href="${esc(t.qr)}" download="koinz-topup-${esc(t.id)}.png">${ICON.download}บันทึก QR ลงเครื่อง</a>
          <p class="pp-wait"><span class="dot" aria-hidden="true"></span>รอเงินเข้า… หน้านี้จะเปลี่ยนเป็น "เติมเงินสำเร็จ" เอง</p>`}
        <p class="w-note">รายการ ${esc(t.id)} · ปิดหน้านี้ได้ ยอดจะเข้าเองเมื่อร้านได้รับเงิน</p>
        <button type="button" class="btn" id="pp-new">${expired ? 'สร้าง QR ใหม่' : 'ยกเลิก กลับไปใส่จำนวน'}</button>
      </div>`;
  }

  function trueMoneyHtml() {
    return `
      <form class="tp-form" id="tm-form" novalidate>
        <ol class="tm-steps">
          <li>เปิดแอป TrueMoney → <b>ส่งซองของขวัญ</b></li>
          <li>ใส่จำนวนเงิน เลือกแบ่งให้ <b>1 คน</b></li>
          <li>กดสร้างซอง แล้วคัดลอกลิงก์มาวางด้านล่าง</li>
        </ol>
        <label for="gift" class="tm-label">ลิงก์ซองอั่งเปา</label>
        <div class="capsule">${ICON.link}<input id="gift" name="gift" inputmode="url" autocomplete="off" spellcheck="false"
          placeholder="https://gift.truemoney.com/campaign/?v=…" aria-describedby="tm-note tp-msg"></div>
        <button class="btn btn-red btn-lg" type="submit" id="tp-go">รับซองเข้ายอดเงิน</button>
        <p class="w-note" id="tm-note">ยอดเข้าตามมูลค่าที่ร้านได้รับจริง · ถ้ารับไม่สำเร็จ ซองยังอยู่กับคุณ ไม่มีการหักเงิน</p>
        ${msgHtml()}
      </form>`;
  }

  function couponHtml() {
    return `
      <form class="tp-form" id="cp-form" novalidate>
        <label for="cp-code" class="tm-label">รหัสคูปอง</label>
        <div class="capsule">${ICON.ticket}<input id="cp-code" class="code-input" name="code" autocomplete="off" spellcheck="false"
          autocapitalize="characters" placeholder="ABCD-2345-EFGH" aria-describedby="cp-note tp-msg"></div>
        <button class="btn btn-red btn-lg" type="submit" id="tp-go">ใช้คูปอง</button>
        <p class="w-note" id="cp-note">รหัส 12 ตัว พิมพ์เล็ก/ใหญ่หรือไม่ใส่ขีดก็ได้ · 1 บัญชีใช้รหัสเดิมได้ครั้งเดียว</p>
        ${msgHtml()}
      </form>`;
  }

  function doneHtml(r) {
    return `
      <section class="topup-card topup-done" aria-labelledby="ok-title" tabindex="-1" id="tm-done">
        <span class="ok-ring" aria-hidden="true">${ICON.check(30, 2.6)}</span>
        <h2 id="ok-title">เติมเงินสำเร็จ</h2>
        <p class="ok-amount">+${money2(r.amount)}</p>
        <p class="w-note">ยอดเงินคงเหลือตอนนี้ <b>${baht(r.balance)}</b></p>
        <a class="btn btn-red btn-lg" href="./">ไปเติมเกม</a>
        <button type="button" class="btn btn-lg" id="tm-again">เติมเงินอีกครั้ง</button>
      </section>`;
  }

  function panelHtml() {
    if (!method) return '<p class="w-note">ร้านยังไม่เปิดช่องทางเติมเงินเข้าบัญชี ติดต่อร้านทางแชทเพื่อเติมเงิน</p>';
    const body = method === 'promptpay' ? (pp ? promptPayQrHtml(pp) : promptPayFormHtml())
      : method === 'truemoney' ? trueMoneyHtml() : couponHtml();
    return `
      <div class="w-tabs" role="tablist" aria-label="ช่องทางเติมเงิน">
        ${methods.map((m) => `<button type="button" role="tab" id="tab-${m}" aria-controls="tp-panel" aria-selected="${m === method}"
          tabindex="${m === method ? 0 : -1}" data-m="${m}">${METHODS[m].tab}</button>`).join('')}
      </div>
      <section class="topup-card" id="tp-panel" role="tabpanel" aria-labelledby="tab-${method} tp-title">
        ${headHtml(method)}
        ${body}
      </section>
      <nav class="tp-links" aria-label="ลิงก์เพิ่มเติม">
        <a href="#hist">${ICON.history}ประวัติเติมเงิน</a>
        <button type="button" class="linkish" id="tp-chat">${ICON.chat(16)}ติดต่อแอดมิน</button>
      </nav>`;
  }

  // ---------- วาดหน้า ----------
  function render(done = null) {
    stopTimers();
    document.title = `ยอดเงิน — ${cfg.shopName || 'Koinz'}`;
    app.innerHTML = `
      <main class="wallet-main">
        <div class="w-top">
          <h1>เติมเงิน</h1>
          <p class="w-sub">เลือกช่องทางที่สะดวก แล้วเติมยอดเข้ากระเป๋า</p>
        </div>
        <div class="wallet-grid">
          <div class="wallet-col">
            <section class="balance-card" aria-labelledby="bal">
              <p id="bal">ยอดเงินคงเหลือ</p>
              <b>${baht(w.balance)}</b>
              <small>ใช้จ่ายค่าเติมเกมได้ทันที ไม่ต้องสแกน QR</small>
            </section>
            ${done ? doneHtml(done) : panelHtml()}
          </div>
          <section aria-labelledby="hist-title" id="hist">
            <h2 id="hist-title">ประวัติรายการ</h2>
            ${w.entries.length ? `<ul class="w-history">${w.entries.map(entryHtml).join('')}</ul>`
              : '<p class="empty">ยังไม่มีรายการ</p>'}
          </section>
        </div>
      </main>`;
    siteHeader.setBalance(w.balance);
    if (done) {
      $('#tm-done').focus();
      $('#tm-again').addEventListener('click', () => render());
      return;
    }
    bindTabs();
    bindPanel();
  }

  async function reloadDone(r) {
    pp = null;
    w = await api('/api/me/wallet');
    render(r);
  }

  function bindTabs() {
    const tabs = [...document.querySelectorAll('.w-tabs [role="tab"]')];
    const pick = (m, focus) => {
      if (m === method) return;
      method = m;
      history.replaceState(null, '', `?method=${encodeURIComponent(m)}${location.hash}`);
      render();
      if (focus) $(`#tab-${m}`).focus();
    };
    tabs.forEach((t, i) => {
      t.addEventListener('click', () => pick(t.dataset.m));
      t.addEventListener('keydown', (e) => {
        const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
        if (!d) return;
        e.preventDefault();
        pick(tabs[(i + d + tabs.length) % tabs.length].dataset.m, true);
      });
    });
    const chat = $('#tp-chat');
    if (chat) chat.addEventListener('click', () => document.querySelector('.chat-launch')?.click());
  }

  // ข้อความผิดพลาด/แจ้งข้อมูลใต้ฟอร์ม
  function say(text, kind) {
    const msg = $('#tp-msg');
    msg.textContent = text;
    msg.className = `tm-msg ${kind}`;
    msg.hidden = false;
  }

  // ส่งฟอร์มแบบปุ่มเดียว: ปิดปุ่มระหว่างส่ง แล้วคืนข้อความเดิม
  function submitWith(form, busyText, fn) {
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const btn = $('#tp-go');
      const label = btn.textContent;
      $('#tp-msg').hidden = true;
      btn.disabled = true;
      btn.textContent = busyText;
      try {
        await fn();
      } catch (e) {
        if (e.status === 401) return location.replace(loginHref('login.html', '/wallet.html'));
        say(e.message, 'bad');
      }
      if (document.body.contains(btn)) {
        btn.disabled = false;
        btn.textContent = label;
      }
    });
  }

  function bindPanel() {
    if (method === 'promptpay') return pp ? bindQr() : bindPromptPayForm();
    if (method === 'truemoney') return bindTrueMoney();
    if (method === 'coupon') return bindCoupon();
  }

  function bindPromptPayForm() {
    const input = $('#pp-amt');
    const chips = [...document.querySelectorAll('.chip-amt')];
    const sync = () => chips.forEach((c) => c.setAttribute('aria-pressed', String(c.dataset.amt === input.value.trim())));
    chips.forEach((c) => c.addEventListener('click', () => {
      input.value = c.dataset.amt;
      sync();
    }));
    input.addEventListener('input', sync);
    submitWith($('#pp-form'), 'กำลังสร้าง QR…', async () => {
      const raw = input.value.replace(/[,\s฿]/g, '');
      if (!/^\d+$/.test(raw)) {
        say('ใส่จำนวนเงินเป็นบาทเต็ม เช่น 100', 'bad');
        return input.focus();
      }
      pp = await api('/api/me/topups/promptpay', { method: 'POST', body: { amount: Number(raw) } });
      render();
    });
  }

  function bindQr() {
    $('#pp-new').addEventListener('click', () => {
      pp = null;
      render();
    });
    if (pp.status !== 'pending') return;
    const left = $('#pp-left');
    const tick = () => {
      const ms = Date.parse(pp.expiresAt) - Date.now();
      if (ms <= 0) {
        pp.status = 'expired';
        return render();
      }
      const s = Math.ceil(ms / 1000);
      left.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
    };
    tick();
    timers.push(setInterval(tick, 1000));
    timers.push(setInterval(async () => {
      try {
        const t = await api(`/api/me/topups/${encodeURIComponent(pp.id)}`);
        if (t.status === 'credited') return reloadDone({ amount: t.amount, balance: t.balance });
        if (t.status === 'rejected') {
          pp = null;
          render();
          return say(t.reason || 'รายการนี้ถูกปฏิเสธ ติดต่อแอดมิน', 'bad');
        }
      } catch { /* เน็ตสะดุด: ถามใหม่รอบหน้า */ }
    }, POLL_MS));
  }

  function bindTrueMoney() {
    submitWith($('#tm-form'), 'กำลังรับซอง…', async () => {
      const link = $('#gift').value.trim();
      if (!link) {
        say('วางลิงก์ซองอั่งเปาก่อน', 'bad');
        return $('#gift').focus();
      }
      const r = await api('/api/me/topups/truemoney', { method: 'POST', body: { link } });
      if (r.status === 'credited') return reloadDone(r);
      // pending = ร้านตรวจต่อ (ไม่ใช่ความผิดของลูกค้า) ไม่ต้องส่งซองซ้ำ
      say(r.message, 'info');
      $('#gift').value = '';
    });
  }

  function bindCoupon() {
    submitWith($('#cp-form'), 'กำลังตรวจคูปอง…', async () => {
      const code = $('#cp-code').value.trim();
      if (!code) {
        say('กรอกรหัสคูปองก่อน', 'bad');
        return $('#cp-code').focus();
      }
      reloadDone(await api('/api/me/topups/coupon', { method: 'POST', body: { code } }));
    });
  }

  Promise.all([shopConfig, memberStatus()])
    .then(async ([c, member]) => {
      if (!member) {
        location.replace(loginHref('login.html', '/wallet.html' + location.search));
        return;
      }
      cfg = c || {};
      const open = Array.isArray(cfg.topupMethods) ? cfg.topupMethods : [];
      methods = ORDER.filter((m) => open.includes(m));
      const want = new URLSearchParams(location.search).get('method');
      method = methods.includes(want) ? want : methods[0] || null;
      w = await api('/api/me/wallet');
      render();
      if (location.hash === '#hist') $('#hist').scrollIntoView();
    })
    .catch((e) => {
      app.innerHTML = `<p class="error" role="alert">${esc(e.message)}</p>`;
    });
})();

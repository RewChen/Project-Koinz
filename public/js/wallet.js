// หน้ายอดเงิน (wallet.html) — โหลดหลัง config.js, common.js
// ยอดคงเหลือ + ประวัติ · ส่วน "เติมเงินเข้าบัญชี" ยังไม่แสดงจนกว่าจะเปิดช่องทางเติมเงิน
(function () {
  const app = $('#app');

  // cookie สมาชิกใช้ได้เฉพาะโดเมนเว็บหลัก (GitHub Pages → ไปเว็บหลัก)
  if (memberSite.remote) {
    location.replace(memberSite.url('wallet.html'));
    return;
  }

  const SOURCE = { order: 'จ่ายออเดอร์', refund: 'คืนเงินออเดอร์', admin: 'ร้านปรับยอดให้', truemoney: 'ซองอั่งเปา TrueMoney' };
  const signed = (n) => `${n > 0 ? '+' : '−'}${baht(Math.abs(n))}`;

  function headerHtml(shopName) {
    return `
      <header class="top">
        <a class="logo" href="./"><span data-shop>${esc(shopName || 'Koinz')}</span></a>
        <nav class="navlinks" aria-label="เมนูหลัก">
          <a class="first" href="./">เติมเกม</a>
          <a href="wallet.html" aria-current="page">ยอดเงิน</a>
          <a href="account.html">บัญชีของฉัน</a>
        </nav>
      </header>`;
  }

  function entryHtml(e) {
    const what = SOURCE[e.source] || 'รายการ';
    const detail = [thaiTime(e.createdAt), e.orderId, e.source === 'admin' ? e.note : ''].filter(Boolean).join(' · ');
    const title = e.source === 'order' || e.source === 'refund' ? (e.note || what) : what;
    return `<li><span>${esc(title)}<small>${esc(detail)}</small></span><b class="${e.amount > 0 ? 'plus' : ''}">${signed(e.amount)}</b></li>`;
  }

  // ช่องทางเติมเงิน: แสดงเฉพาะที่ร้านเปิด (/api/config → topupMethods)
  function trueMoneyHtml() {
    return `
      <form class="topup-card" id="tm-form" novalidate>
        <h2 id="tm-title">เติมด้วยซองอั่งเปา TrueMoney</h2>
        <ol class="tm-steps">
          <li>เปิดแอป TrueMoney → <b>ส่งซองของขวัญ</b></li>
          <li>ใส่จำนวนเงิน เลือกแบ่งให้ <b>1 คน</b></li>
          <li>กดสร้างซอง แล้วคัดลอกลิงก์มาวางด้านล่าง</li>
        </ol>
        <label for="gift" class="tm-label">ลิงก์ซองอั่งเปา</label>
        <div class="capsule">${ICON.link}<input id="gift" name="gift" inputmode="url" autocomplete="off" spellcheck="false"
          placeholder="https://gift.truemoney.com/campaign/?v=…" aria-describedby="tm-note tm-msg"></div>
        <button class="btn btn-red btn-lg" type="submit" id="tm-go">รับซองเข้ายอดเงิน</button>
        <p class="w-note" id="tm-note">ยอดเข้าตามมูลค่าที่ร้านได้รับจริง · ถ้ารับไม่สำเร็จ ซองยังอยู่กับคุณ ไม่มีการหักเงิน</p>
        <p class="tm-msg" id="tm-msg" role="alert" hidden></p>
      </form>`;
  }

  function doneHtml(r) {
    return `
      <section class="topup-card topup-done" aria-labelledby="ok-title" tabindex="-1" id="tm-done">
        <span class="ok-ring" aria-hidden="true">${ICON.check(30, 2.6)}</span>
        <h2 id="ok-title">เติมเงินสำเร็จ</h2>
        <p class="ok-amount">+${baht(r.amount)}</p>
        <p class="w-note">ยอดเงินคงเหลือตอนนี้ <b>${baht(r.balance)}</b></p>
        <a class="btn btn-red btn-lg" href="./">ไปเติมเกม</a>
        <button type="button" class="btn btn-lg" id="tm-again">เติมเงินอีกครั้ง</button>
      </section>`;
  }

  function topupHtml(methods) {
    if (!methods.includes('truemoney')) {
      return '<p class="w-note">ช่องทางเติมเงินเข้าบัญชีกำลังจะเปิด ตอนนี้ติดต่อร้านทางแชทเพื่อเติมเงิน</p>';
    }
    return `<section class="topup" aria-labelledby="tm-title" id="topup">${trueMoneyHtml()}</section>`;
  }

  function bindTopup(cfg) {
    const form = $('#tm-form');
    if (!form) return;
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const msg = $('#tm-msg');
      const btn = $('#tm-go');
      msg.hidden = true;
      const link = $('#gift').value.trim();
      if (!link) {
        msg.textContent = 'วางลิงก์ซองอั่งเปาก่อน';
        msg.className = 'tm-msg bad';
        msg.hidden = false;
        return $('#gift').focus();
      }
      btn.disabled = true;
      btn.textContent = 'กำลังรับซอง…';
      try {
        const r = await api('/api/me/topups/truemoney', { method: 'POST', body: { link } });
        if (r.status === 'credited') return void (await reload(cfg, r));
        // pending = ร้านตรวจต่อ (ไม่ใช่ความผิดของลูกค้า) ไม่ต้องส่งซองซ้ำ
        msg.textContent = r.message;
        msg.className = 'tm-msg info';
        $('#gift').value = '';
      } catch (e) {
        if (e.status === 401) return location.replace(loginHref('login.html', '/wallet.html'));
        msg.textContent = e.message; // ซองใช้ไม่ได้ / ลิงก์ผิด / ถี่เกิน
        msg.className = 'tm-msg bad';
      }
      msg.hidden = false;
      btn.disabled = false;
      btn.textContent = 'รับซองเข้ายอดเงิน';
    });
  }

  async function reload(cfg, done) {
    render(cfg, await api('/api/me/wallet'), done);
  }

  function render(cfg, w, done = null) {
    document.title = `ยอดเงิน — ${cfg.shopName || 'Koinz'}`;
    const methods = Array.isArray(cfg.topupMethods) ? cfg.topupMethods : [];
    app.innerHTML = headerHtml(cfg.shopName) + `
      <main class="wallet-main">
        <h1>ยอดเงิน</h1>
        <div class="wallet-grid">
          <div class="wallet-col">
            <section class="balance-card" aria-labelledby="bal">
              <p id="bal">ยอดเงินคงเหลือ</p>
              <b>${baht(w.balance)}</b>
              <small>ใช้จ่ายค่าเติมเกมได้ทันที ไม่ต้องสแกน QR</small>
            </section>
            ${done ? doneHtml(done) : topupHtml(methods)}
          </div>
          <section aria-labelledby="hist">
            <h2 id="hist">ประวัติรายการ</h2>
            ${w.entries.length ? `<ul class="w-history">${w.entries.map(entryHtml).join('')}</ul>`
              : '<p class="empty">ยังไม่มีรายการ</p>'}
          </section>
        </div>
      </main>`;
    if (done) {
      $('#tm-done').focus();
      $('#tm-again').addEventListener('click', () => render(cfg, w));
    }
    bindTopup(cfg);
  }

  Promise.all([shopConfig, memberStatus()])
    .then(async ([cfg, member]) => {
      if (!member) {
        location.replace(loginHref('login.html', '/wallet.html'));
        return;
      }
      render(cfg || {}, await api('/api/me/wallet'));
    })
    .catch((e) => {
      app.innerHTML = `<p class="error" role="alert">${esc(e.message)}</p>`;
    });
})();

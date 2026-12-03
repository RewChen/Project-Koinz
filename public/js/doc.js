// หน้าเอกสาร (บอร์ด DocDesktop): ชิปสลับเอกสาร + สารบัญจาก h2 ในหน้า + ลิงก์ LINE ของร้าน
(function () {
  const card = document.querySelector('[data-doc]');
  const make = (tag, className, html) => {
    const el = document.createElement(tag);
    el.className = className;
    el.innerHTML = html;
    return el;
  };

  // ---------- ชิปสลับเอกสาร (คอม) ----------
  const chips = make('nav', 'doc-chips d-only', [
    ['terms', 'เงื่อนไขการใช้งาน'],
    ['privacy', 'ความเป็นส่วนตัว'],
    ['refund', 'นโยบายคืนเงิน'],
    ['about', 'เกี่ยวกับร้าน'],
  ].map(([key, label]) => `<a href="${key}.html"${card.dataset.doc === key ? ' aria-current="page"' : ''}>${label}</a>`).join(''));
  chips.setAttribute('aria-label', 'เอกสารของร้าน');

  // ---------- สารบัญ ----------
  const heads = [...card.querySelectorAll('h2[id]')];
  const toc = `<ol class="doc-toc">${heads.map((h) => `<li><a href="#${esc(h.id)}">${esc(h.textContent)}</a></li>`).join('')}</ol>`;

  const layout = make('div', 'doc-layout', '');
  card.before(layout);
  const side = make('aside', 'doc-aside d-only', `<p class="doc-toc-title">ในหน้านี้</p>${toc}
    <div class="doc-ask">มีคำถาม? <a href="${card.dataset.doc === 'about' ? '#contact' : 'about.html'}">ติดต่อร้าน</a></div>`);
  side.setAttribute('aria-label', 'สารบัญ');
  layout.append(side, card);

  // ชิปอยู่ในหัวแบบเก่า (header.top) ถ้ามี · หน้าที่ใช้หัวใหม่ (site-top วาดโดย common.js) วางไว้เหนือเนื้อหา
  const top = document.querySelector('header.top');
  if (top) top.appendChild(chips);
  else layout.before(chips);

  // มือถือ: สารบัญพับได้ใต้หัวข้อ (เฉพาะหน้าที่ขอ — about / refund มือถือคงตามบอร์ดของตัวเอง)
  if (card.hasAttribute('data-toc-mobile')) {
    card.querySelector('.updated').after(make('details', 'doc-toc-m m-only', `<summary>สารบัญ</summary>${toc}`));
  }

  // หัวข้อที่กำลังอ่าน = หัวข้อสุดท้ายที่เลื่อนขึ้นมาถึงแถบบนของจอ
  // ใช้ scroll แทน IntersectionObserver: กดลิงก์แล้วกระโดดข้ามหัวข้อ observer จะไม่แจ้ง
  const links = [...side.querySelectorAll('.doc-toc a')];
  function mark() {
    let current = 0;
    heads.forEach((h, i) => {
      if (h.getBoundingClientRect().top <= 120) current = i;
    });
    const atEnd = window.scrollY > 0 && window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2;
    if (atEnd) current = heads.length - 1;
    links.forEach((a, i) => (i === current ? a.setAttribute('aria-current', 'location') : a.removeAttribute('aria-current')));
  }
  window.addEventListener('scroll', mark, { passive: true });
  window.addEventListener('resize', mark);
  mark();

  // ---------- ลิงก์ LINE ในเนื้อหา ----------
  shopConfig.then((c) => {
    const url = /^https?:\/\//.test((c && c.shopLineUrl) || '') ? c.shopLineUrl : '';
    if (!url) return;
    document.querySelectorAll('[data-line]').forEach((a) => {
      a.href = url;
      a.target = '_blank';
      a.rel = 'noopener';
      a.hidden = false;
    });
    document.querySelectorAll('[data-line-none]').forEach((el) => (el.hidden = true));
  });
})();

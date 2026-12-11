// footer ร่วมทุกหน้าลูกค้า — ต่อท้าย <body> (นอก #app ที่หน้าออเดอร์/สมาชิกวาดใหม่)
// ข้อมูลร้านเติมโดย fillShopInfo() ใน common.js เมื่อ /api/config ตอบ — ค่าที่ไม่ได้ตั้งจะซ่อนทั้งแถว
(function () {
  const current = location.pathname.split('/').pop();
  const doc = ([href, label]) => `<a href="${href}"${current === href ? ' aria-current="page"' : ''}>${label}</a>`;
  const external = (key, label) =>
    `<a data-shop-row="${key}" data-shop-href="${key}" target="_blank" rel="noopener" hidden>${label}</a>`;

  const footer = document.createElement('footer');
  footer.className = 'wrap site-links';
  footer.innerHTML = `
    <nav aria-label="ลิงก์ท้ายหน้า">${[
      ['refund.html', 'นโยบายคืนเงิน'],
      ['terms.html', 'เงื่อนไขการใช้งาน'],
      ['privacy.html', 'ความเป็นส่วนตัว'],
      ['about.html', 'เกี่ยวกับร้าน / ติดต่อ'],
    ].map(doc).join('')}</nav>
    <div class="site-contact">
      ${external('lineUrl', 'LINE')}
      ${external('facebookUrl', 'Facebook')}
      ${external('discordUrl', 'Discord ร้าน')}
      <span data-shop-row="hours" hidden><span>ตอบแชท <span data-shop-field="hours"></span></span></span>
    </div>
    <p>© ${new Date().getFullYear()} <span data-shop>Koinz</span></p>`;
  document.body.appendChild(footer);
})();

// ปุ่มแชทลอยสำหรับติดต่อแอดมินผ่านช่องทางที่ร้านตั้งค่าไว้
// ต้องโหลดหลัง common.js (ใช้ shopConfig, ICON, httpsOnly)
(function () {
  async function init() {
    // shopConfig = /api/config ที่ common.js ดึงไว้แล้ว (ติดต่อ API ไม่ได้ → {} แสดงข้อความตั้งค่าไม่ครบ)
    const config = await shopConfig;
    const shopLineUrl = httpsOnly(config.shopLineUrl);
    const discordUrl = httpsOnly(config.shop && config.shop.discordUrl);

    const params = new URLSearchParams(location.search);
    const orderId = params.get('id');
    const root = document.createElement('div');
    root.className = 'chat-widget';
    root.innerHTML = `
      <section class="chat-panel" id="chat-panel" role="dialog" aria-labelledby="chat-title" aria-modal="false" hidden>
        <header class="chat-head">
          <span class="chat-avatar" aria-hidden="true">K</span>
          <span class="chat-head-copy"><strong id="chat-title">แชทกับแอดมิน</strong><small>ทีมงาน <span class="chat-shop">Koinz</span> พร้อมช่วยเหลือ</small></span>
          <button class="chat-close" type="button" aria-label="ปิดหน้าต่างแชท">${ICON.close}</button>
        </header>
        <div class="chat-content" aria-live="polite">
          <p class="chat-bubble">สวัสดีครับ ต้องการความช่วยเหลือเรื่องเติมเกมหรือออเดอร์ ติดต่อทีมงานได้ทาง LINE</p>
          <p class="chat-order" hidden></p>
          <a class="chat-line" href="#" target="_blank" rel="noopener noreferrer" hidden>เริ่มแชทกับแอดมิน ${ICON.external()}</a>
          <a class="chat-discord" href="#" target="_blank" rel="noopener noreferrer" hidden>${ICON.community(18)}เข้า Discord ร้าน</a>
          <p class="chat-unavailable" hidden>ร้านยังไม่ได้ตั้งค่าช่องทางแชท กรุณาติดต่อผู้ดูแลร้าน</p>
        </div>
      </section>
      <button class="chat-launch" type="button" aria-label="แชทกับแอดมิน" aria-expanded="false" aria-controls="chat-panel">
        <span class="chat-launch-icon">${ICON.chat()}</span>
        <span>แชทกับแอดมิน</span>
      </button>`;
    document.body.appendChild(root);

    const panel = root.querySelector('.chat-panel');
    const launcher = root.querySelector('.chat-launch');
    const close = root.querySelector('.chat-close');
    const line = root.querySelector('.chat-line');
    const discord = root.querySelector('.chat-discord');
    const unavailable = root.querySelector('.chat-unavailable');
    const order = root.querySelector('.chat-order');
    // ชื่อร้านจาก SHOP_NAME (textContent จึงไม่ต้อง esc())
    if (config.shopName) root.querySelector('.chat-shop').textContent = config.shopName;
    if (shopLineUrl) {
      line.href = shopLineUrl;
      line.hidden = false;
    }
    if (discordUrl) {
      discord.href = discordUrl;
      discord.hidden = false;
    }
    if (!shopLineUrl && !discordUrl) unavailable.hidden = false;
    root.querySelector('.chat-bubble').textContent = discordUrl
      ? `สวัสดีครับ ต้องการความช่วยเหลือเรื่องเติมเกมหรือออเดอร์ ติดต่อทีมงานได้ทาง${shopLineUrl ? ' LINE หรือ' : ''} Discord`
      : 'สวัสดีครับ ต้องการความช่วยเหลือเรื่องเติมเกมหรือออเดอร์ ติดต่อทีมงานได้ทาง LINE';
    if (orderId) {
      order.textContent = `เลขออเดอร์ที่กำลังดู: ${orderId} (แจ้งเลขนี้กับแอดมินได้เลย)`;
      order.hidden = false;
    }

    // แถบหัวหน้าร้าน (header.site-top): ปุ่มอยู่ในหัวทุกขนาดจอ ตามดีไซน์ navbar
    // หน้าอื่น — จอแคบ: อยู่ในแถบหัว (ลอยทับจะบังข้อความเตือน/ปุ่มท้ายจอ) · จอคอมหรือยังไม่มีหัว: ลอยมุมขวาล่าง
    const narrow = window.matchMedia('(max-width: 899px)');
    function place() {
      const slot = document.querySelector('header.site-top .hd-chat');
      const header = !slot && narrow.matches
        && [...document.querySelectorAll('header.top, header.o-top')].find((h) => h.getClientRects().length);
      const target = slot || header || root;
      if (launcher.parentElement !== target) target.appendChild(launcher);
    }
    place();
    narrow.addEventListener('change', place);
    // หน้าออเดอร์วาด #app ใหม่ทุกครั้งที่สถานะเปลี่ยน → หัวเดิมหายไปพร้อมปุ่ม ต้องใส่กลับ
    const app = document.getElementById('app');
    if (app) new MutationObserver(place).observe(app, { childList: true, subtree: true });

    function setOpen(open) {
      panel.hidden = !open;
      launcher.setAttribute('aria-expanded', String(open));
      if (open) return close.focus();
      // มือถือ: ปุ่มแชทซ่อนอยู่ในเมนู ☰ ของแถบหัว → คืนโฟกัสให้ปุ่ม ☰ แทนปุ่มที่มองไม่เห็น
      const visible = launcher.getClientRects && launcher.getClientRects().length;
      (visible ? launcher : document.querySelector('.hd-burger') || launcher).focus();
    }
    // หน้าออเดอร์ที่เปิดแชทได้ (order.js ตั้ง window.koinzOrderChat) → เปิดแชทในออเดอร์แทนช่องทางภายนอก
    launcher.addEventListener('click', () => {
      const inOrder = window.koinzOrderChat;
      if (inOrder && inOrder.available()) {
        if (!panel.hidden) setOpen(false);
        return inOrder.open();
      }
      setOpen(panel.hidden);
    });
    close.addEventListener('click', () => setOpen(false));
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && !panel.hidden) setOpen(false);
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})();

// ธีมสว่าง/มืด — โหลดใน <head> ก่อนหน้าเว็บวาด (กันหน้ากระพริบ) · ไม่ใช้ค่าอื่นจากไฟล์อื่น
// ค่าเริ่มต้น = ธีมสว่างเสมอ (ไม่ตามธีมของเครื่อง) · ลูกค้ากดเปลี่ยนเอง → จำไว้ใน localStorage (koinz_theme)
(function () {
  var KEY = 'koinz_theme';
  var root = document.documentElement;

  function current() {
    try {
      return localStorage.getItem(KEY) === 'dark' ? 'dark' : 'light';
    } catch (e) {
      return 'light'; // โหมดส่วนตัว / ปิด storage
    }
  }
  function apply() {
    root.setAttribute('data-theme', current());
    document.dispatchEvent(new CustomEvent('koinz:theme', { detail: current() }));
  }

  apply();

  window.koinzTheme = {
    get: current,
    set: function (v) {
      try {
        localStorage.setItem(KEY, v === 'dark' ? 'dark' : 'light');
      } catch (e) { /* จำไม่ได้ก็ยังเปลี่ยนในหน้านี้ */ }
      root.setAttribute('data-theme', v === 'dark' ? 'dark' : 'light');
      document.dispatchEvent(new CustomEvent('koinz:theme', { detail: root.getAttribute('data-theme') }));
    },
    toggle: function () {
      this.set(root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark');
    },
  };
})();

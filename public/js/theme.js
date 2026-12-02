// ธีมสว่าง/มืด — โหลดใน <head> ก่อนหน้าเว็บวาด (กันหน้ากระพริบเป็นสีสว่าง) · ไม่ใช้ค่าอื่นจากไฟล์อื่น
// ลูกค้าเลือกเอง → เก็บใน localStorage (koinz_theme) · ยังไม่เลือก = ตามธีมของเครื่อง (prefers-color-scheme)
(function () {
  var KEY = 'koinz_theme';
  var root = document.documentElement;
  var media = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;

  function saved() {
    try {
      var v = localStorage.getItem(KEY);
      return v === 'dark' || v === 'light' ? v : null;
    } catch (e) {
      return null; // โหมดส่วนตัว / ปิด storage
    }
  }
  function current() {
    return saved() || (media && media.matches ? 'dark' : 'light');
  }
  function apply() {
    root.setAttribute('data-theme', current());
    document.dispatchEvent(new CustomEvent('koinz:theme', { detail: current() }));
  }

  apply();
  if (media && media.addEventListener) {
    media.addEventListener('change', function () {
      if (!saved()) apply();
    });
  }

  window.koinzTheme = {
    get: current,
    set: function (v) {
      try {
        localStorage.setItem(KEY, v === 'dark' ? 'dark' : 'light');
      } catch (e) { /* จำไม่ได้ก็ยังเปลี่ยนในหน้านี้ */ }
      apply();
    },
    toggle: function () {
      this.set(current() === 'dark' ? 'light' : 'dark');
    },
  };
})();

// footer ร่วม (SHOP_INFO_SPEC Phase 3): ทุกหน้าลูกค้าต้องโหลด js/footer.js
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { ROOT } = require('./helpers');

const PUBLIC = path.join(ROOT, 'public');
// หลังบ้าน และหน้าที่เป็นแค่ redirect
const WITHOUT_FOOTER = ['admin.html', 'game.html', 'register.html'];

test('ทุกหน้าลูกค้าโหลด js/footer.js หลัง common.js · หลังบ้านและหน้า redirect ไม่โหลด', () => {
  const pages = fs.readdirSync(PUBLIC).filter((f) => f.endsWith('.html'));
  assert.ok(pages.length > WITHOUT_FOOTER.length);
  for (const page of pages) {
    const html = fs.readFileSync(path.join(PUBLIC, page), 'utf8');
    const footer = html.indexOf('<script src="js/footer.js"></script>');
    if (WITHOUT_FOOTER.includes(page)) assert.equal(footer, -1, `${page} ไม่ควรมี footer`);
    else assert.ok(footer > html.indexOf('js/common.js') && footer !== -1, `${page} ต้องโหลด footer.js หลัง common.js`);
  }
});

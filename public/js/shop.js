// ย้ายมาจาก inline script ใน index.html (Content-Security-Policy: script-src 'self')
const params = new URLSearchParams(location.search);
const fullGames = new Map(); // slug -> เกมพร้อมแพ็กเกจและ fields
let games = [], soonGames = [], game = null, selected = null, cfg = {};
let idemKey = null;          // ใช้ซ้ำเมื่อกดจ่ายใหม่หลังเน็ตหลุด ล้างเมื่อแก้ข้อมูล
let nickname = null;         // ผลตรวจชื่อในเกม { nickname, mock }
let rememberedUsed = false;  // กรอก UID ล่าสุดให้อัตโนมัติ
let savedPlayers = new Map(); // ล็อกอินอยู่: UID ที่บันทึกในบัญชี (ใช้ก่อน localStorage)
let walletBalance = null;     // ล็อกอินอยู่: ยอดเงินในบัญชี (บาท) · null = ไม่แสดงตัวเลือกจ่ายด้วยยอดเงิน
let payWith = null;           // 'wallet' | 'qr'
let payChosen = false;        // ลูกค้ากดเลือกเองแล้ว (ยังไม่เลือก = ระบบเลือกให้ตามยอดทุกครั้งที่เปลี่ยนแพ็ก)

const fieldId = (f) => 'f-' + f.name;

// ---------- ชิปเลือกเกม ----------
// การ์ดเกม: รูปปก (games.json → cover) · ไม่มีรูปหรือโหลดไม่ได้ = ตัวอักษรบนสีของเกม
const coverHtml = (g) => `<span class="cover" style="--c:${esc(g.color)}" aria-hidden="true"><b>${esc(g.initial)}</b>${
  g.cover ? `<img src="${esc(g.cover)}" alt="" loading="lazy" decoding="async">` : ''}</span>`;

function renderChips() {
  $('#games').innerHTML = '<h2 class="games-title">เลือกเกม</h2><div class="game-row">' + games.map((g) => `
    <button type="button" class="chip" data-slug="${esc(g.slug)}" aria-pressed="${g.slug === (game && game.slug)}">
      ${coverHtml(g)}
      <span class="gname">${esc(g.name)}</span>
    </button>`).join('') + '</div>' + (soonGames.length ? `
    <h3 class="soon-title">เร็ว ๆ นี้</h3>
    <div class="game-row soon-row">${soonGames.map((g) => `
      <button type="button" class="chip soon" aria-disabled="true">
        ${coverHtml(g)}
        <span class="gname">${esc(g.name)}</span>
        <small class="soon-tag">เร็ว ๆ นี้</small>
      </button>`).join('')}</div>` : '');
  document.querySelectorAll('#games .cover img').forEach((img) => img.addEventListener('error', () => img.remove()));
  document.querySelectorAll('.chip[data-slug]').forEach((b) => b.addEventListener('click', () => selectGame(b.dataset.slug, true)));
}

// ลิงก์เก่า ?game=<เกมที่ปิด/ไม่มี> → เปิดเกมหลักให้ พร้อมแถบบอก (ไม่ขึ้น error)
function showClosedNotice() {
  const note = document.createElement('p');
  note.className = 'game-closed';
  note.setAttribute('role', 'status');
  note.textContent = 'เกมนี้ยังไม่เปิดให้บริการ เลือกเติมเกมที่เปิดอยู่ได้เลย';
  $('#games').before(note);
}

async function selectGame(slug, userAction) {
  try {
    if (!fullGames.has(slug)) fullGames.set(slug, await api('/api/games/' + encodeURIComponent(slug)));
  } catch (e) {
    $('#packs').innerHTML = `<p class="error" role="alert">${esc(e.message)}</p>`;
    return;
  }
  game = fullGames.get(slug);
  selected = game.packages.find((p) => p.tag) || game.packages[0] || null;
  idemKey = null;
  nickname = null;
  if (userAction) history.replaceState(null, '', '?game=' + encodeURIComponent(slug) + location.hash);
  document.querySelectorAll('.chip[data-slug]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.slug === slug));
  // มือถือ: เลื่อนแถวชิปให้เห็นเกมที่เลือก (เลื่อนเฉพาะแนวนอน ไม่เลื่อนทั้งหน้า)
  const chip = document.querySelector(`.chip[aria-pressed="true"]`);
  const row = $('#games .game-row');
  if (chip && row.scrollWidth > row.clientWidth) {
    const left = chip.offsetLeft - row.offsetLeft;
    if (left < row.scrollLeft || left + chip.offsetWidth > row.scrollLeft + row.clientWidth) {
      row.scrollTo({ left: left - 22, behavior: userAction ? 'smooth' : 'auto' });
    }
  }
  renderGame();
}

// ---------- เกมที่เลือก ----------
function renderGame() {
  document.title = `เติม ${game.name} — Koinz`;
  $('#title').textContent = `เติม ${game.name}`;
  // หน่วยภาษาอังกฤษ (เช่น Genesis Crystals) เว้นวรรคให้อ่านง่าย
  const unit = game.currency || 'แพ็กเกจ';
  $('#packs-title').textContent = `เลือกจำนวน${/^[A-Za-z0-9]/.test(unit) ? ' ' : ''}${unit}`;
  $('#packs').innerHTML = game.packages.map((p) => `
    <button type="button" class="pack" role="radio" aria-checked="${p === selected}" data-id="${esc(p.id)}">
      <span class="pk-name">${esc(p.name)}</span>
      <span class="pk-price">${baht(p.price)}</span>
      ${p.tag ? `<span class="pk-tag">${esc(p.tag)}</span>` : ''}
    </button>`).join('') || '<p class="empty">เกมนี้ยังไม่มีแพ็กเกจ</p>';
  document.querySelectorAll('.pack').forEach((b) => b.addEventListener('click', () => selectPack(b.dataset.id)));
  renderFields();
  updateSelection();
}

function selectPack(id) {
  selected = game.packages.find((p) => p.id === id);
  idemKey = null;
  document.querySelectorAll('.pack').forEach((b) => b.setAttribute('aria-checked', b.dataset.id === id));
  updateSelection();
}

function updateSelection() {
  const label = selected ? selected.name : '';
  renderPile($('#pile'), selected ? pileLevel(game.packages, selected.id) : 1, label);
  $('#summary').textContent = selected ? `${selected.name} · ${game.name}` : 'ยังไม่ได้เลือกแพ็กเกจ';
  $('#total').textContent = baht(selected ? selected.price : 0);
  renderPayWith();
}

// ---------- วิธีจ่าย (สมาชิก): ยอดเงินในบัญชี หรือ QR พร้อมเพย์ ----------
const walletEnough = () => walletBalance !== null && selected && walletBalance >= selected.price;
const usingWallet = () => payWith === 'wallet' && walletEnough();

function renderPayWith() {
  const box = $('#paywith');
  if (!box) return;
  if (walletBalance === null || !selected) {
    box.hidden = true;
    return renderPayLabel();
  }
  const price = selected.price;
  const enough = walletEnough();
  if (!payChosen) payWith = enough ? 'wallet' : 'qr';
  const walletNote = enough
    ? `<small>คงเหลือ ${baht(walletBalance)} · หลังจ่ายเหลือ ${baht(Math.round((walletBalance - price) * 100) / 100)}</small>`
    : `<small class="short">ยอดไม่พอ (เหลือ ${baht(walletBalance)} ขาดอีก ${baht(Math.round((price - walletBalance) * 100) / 100)})</small>`;
  box.innerHTML = `
    <legend>วิธีจ่าย</legend>
    <label class="pay-opt ${enough ? '' : 'disabled'}">
      <input type="radio" name="paywith" value="wallet" ${usingWallet() ? 'checked' : ''} ${enough ? '' : 'disabled'}>
      <span class="po-text"><span>จ่ายด้วยยอดเงิน</span>${walletNote}</span>
      ${enough ? '<span class="po-tag">ทันที</span>' : '<a class="btn-fill" href="wallet.html">เติมเงิน</a>'}
    </label>
    <label class="pay-opt">
      <input type="radio" name="paywith" value="qr" ${usingWallet() ? '' : 'checked'}>
      <span class="po-text"><span>สแกน QR พร้อมเพย์</span><small>โอนจากแอปธนาคาร แล้วกด "ฉันโอนเงินแล้ว"</small></span>
    </label>`;
  box.hidden = false;
  box.querySelectorAll('input[name=paywith]').forEach((r) => r.addEventListener('change', () => {
    payWith = r.value;
    payChosen = true;
    renderPayLabel();
  }));
  renderPayLabel();
}

// ปุ่มจ่ายบอกให้ชัดว่าจะตัดยอดเงิน (ปุ่มคอม: ข้อความ · ปุ่มกลมมือถือ: aria-label)
function renderPayLabel() {
  const label = usingWallet() ? `จ่าย ${baht(selected.price)} ด้วยยอดเงิน` : 'ไปชำระเงิน';
  const desk = $('.co-pay [type=submit]');
  if (desk && desk.firstChild && desk.firstChild.nodeType === Node.TEXT_NODE) desk.firstChild.textContent = label + ' ';
  const round = $('.go-round');
  if (round) round.setAttribute('aria-label', usingWallet() ? label : 'ไปหน้าชำระเงิน');
}

async function loadWallet() {
  try {
    walletBalance = (await api('/api/me/wallet')).balance;
  } catch {
    walletBalance = null; // ดึงยอดไม่ได้ → จ่ายด้วย QR แบบเดิม
  }
  siteHeader.setBalance(walletBalance);
  renderPayWith();
}

// ---------- ช่องข้อมูลผู้เล่น ----------
function controlHtml(f, value, withIcon) {
  const id = esc(fieldId(f));
  if (f.options) {
    return `<select id="${id}" name="${esc(f.name)}">
        <option value="">เลือก</option>
        ${f.options.map((o) => `<option ${o === value ? 'selected' : ''}>${esc(o)}</option>`).join('')}
      </select><span class="chev">${ICON.chevron}</span>`;
  }
  return `${withIcon ? ICON.user : ''}<input id="${id}" name="${esc(f.name)}" value="${esc(value || '')}" autocomplete="off"
      maxlength="64" inputmode="${esc(f.inputmode || 'text')}" placeholder="${esc(f.placeholder || f.label)}"
      ${f.required ? 'required' : ''} aria-describedby="co-err">`;
}

function renderFields() {
  const fromAccount = savedPlayers.get(game.slug);
  const saved = fromAccount ? { ...fromAccount.inputs } : remember.get(game.slug, game.fields);
  rememberedUsed = Object.keys(saved).length > 0;
  const multi = game.fields.length > 1;
  const box = $('#fields');
  box.className = 'co-fields' + (multi ? ' multi' : '') + (game.fields.length > 2 ? ' many' : '');
  box.innerHTML = game.fields.map((f) => multi || f.options
    ? `<div class="field"><div class="capsule stacked" data-field="${esc(f.name)}">
         <label class="mini" for="${esc(fieldId(f))}">${esc(f.label)}${f.required ? '' : ' (ไม่บังคับ)'}</label>
         ${controlHtml(f, saved[f.name], false)}
       </div></div>`
    : `<div class="field">
         <label class="field-label" for="${esc(fieldId(f))}">${esc(f.label)}</label>
         <div class="capsule" data-field="${esc(f.name)}">${controlHtml(f, saved[f.name], true)}</div>
       </div>`).join('') +
    `<button type="submit" class="go-round" aria-label="ไปหน้าชำระเงิน">${ICON.arrow()}</button>`;

  for (const f of game.fields) {
    const el = $('#' + fieldId(f));
    el.addEventListener(f.options ? 'change' : 'input', () => {
      idemKey = null;
      rememberedUsed = false;
      el.closest('.capsule').classList.remove('invalid');
      if (nickname) { nickname = null; renderHelp(); }
      else { $('#co-err').textContent = ''; renderHint(); }
    });
    if (f.pattern) el.addEventListener('blur', () => {
      const v = el.value.trim();
      const bad = v && !new RegExp(f.pattern).test(v);
      el.closest('.capsule').classList.toggle('invalid', !!bad);
      $('#co-err').textContent = bad ? (f.patternHint || `${f.label}ไม่ถูกต้อง`) : '';
    });
  }
  $('#checkout').hidden = false;
  renderHelp();
}

// แถวช่วยเหลือใต้ช่อง: ปุ่มตรวจชื่อ / ป้ายชื่อในเกม + คำใบ้ + ข้อความผิดพลาด
function renderHelp() {
  const help = $('#help');
  let lookup = '';
  if (cfg.lookupEnabled) {
    lookup = nickname
      ? `<span class="okbadge" role="status">${ICON.check(16, 2.4)}ชื่อในเกม: <span id="nick-text"></span></span>
         <button type="button" class="btn-link" id="not-me">ไม่ใช่บัญชีนี้</button>`
      : `<button type="button" class="btn-mini" id="lookup">${ICON.search()}ตรวจสอบชื่อในเกม</button>`;
  }
  help.innerHTML = `${lookup}<span id="hint"></span><p class="error" id="co-err" role="alert"></p>`;
  if (nickname) $('#nick-text').textContent = nickname.nickname + (nickname.mock ? ' (ชื่อจำลองสำหรับทดสอบ)' : '');
  renderHint();
  const lb = $('#lookup');
  if (lb) lb.addEventListener('click', doLookup);
  const nm = $('#not-me');
  if (nm) nm.addEventListener('click', () => {
    nickname = null;
    renderHelp();
    $('#' + fieldId(game.fields[0])).focus();
  });
}

function renderHint() {
  const hint = $('#hint');
  if (!hint) return;
  const first = game.fields[0] || {};
  const base = first.hint || first.patternHint || '';
  hint.textContent = nickname ? '' : (rememberedUsed ? `ใช้ UID ล่าสุดของเกมนี้ให้แล้ว${base ? ' · ' + base : ''}` : base);
}

// ตรวจฝั่ง client แบบเดียวกับเซิร์ฟเวอร์ → { inputs } หรือ { error, field }
function readInputs() {
  const inputs = {};
  for (const f of game.fields) {
    const v = $('#' + fieldId(f)).value.trim();
    if (!v) {
      if (f.required) return { error: `${f.options ? 'กรุณาเลือก' : 'กรุณากรอก'}${f.label}`, field: f };
      continue;
    }
    if (/[<>"'`]/.test(v)) return { error: `${f.label}มีอักขระที่ใช้ไม่ได้`, field: f };
    if (f.pattern && !new RegExp(f.pattern).test(v)) return { error: f.patternHint || `${f.label}ไม่ถูกต้อง`, field: f };
    inputs[f.name] = v;
  }
  return { inputs };
}

function showFieldError(error, field) {
  $('#co-err').textContent = error;
  if (field) {
    const el = $('#' + fieldId(field));
    el.closest('.capsule').classList.add('invalid');
    el.focus();
  }
}

async function doLookup() {
  const { inputs, error, field } = readInputs();
  if (error) return showFieldError(error, field);
  const btn = $('#lookup');
  btn.disabled = true;
  btn.lastChild.textContent = 'กำลังตรวจสอบ…';
  try {
    nickname = await api('/api/player/lookup', { method: 'POST', body: { gameSlug: game.slug, playerInputs: inputs } });
    renderHelp();
  } catch (ex) {
    btn.disabled = false;
    btn.lastChild.textContent = 'ตรวจสอบชื่อในเกม';
    $('#co-err').textContent = ex.message;
  }
}

// ---------- ต้องล็อกอินก่อนสั่งซื้อ ----------
// เก็บสิ่งที่เลือกไว้ใน sessionStorage → ไปหน้าเข้าสู่ระบบ → กลับมาที่เกมเดิมแล้วเติมให้ (ไม่กดจ่ายแทน)
const PENDING_KEY = 'koinz_pending_checkout';

function goLogin(inputs) {
  try {
    sessionStorage.setItem(PENDING_KEY, JSON.stringify({ gameSlug: game.slug, packageId: selected.id, inputs }));
  } catch { /* ไม่มี sessionStorage — กลับมาแล้วเลือกใหม่ */ }
  location.href = loginHref('login.html', location.pathname + '?game=' + encodeURIComponent(game.slug));
}

function restorePending() {
  let pending = null;
  try {
    pending = JSON.parse(sessionStorage.getItem(PENDING_KEY) || 'null');
    sessionStorage.removeItem(PENDING_KEY);
  } catch { return; }
  if (!pending || !game || pending.gameSlug !== game.slug) return;
  if (game.packages.some((p) => p.id === pending.packageId)) selectPack(pending.packageId);
  for (const f of game.fields) {
    const v = pending.inputs && pending.inputs[f.name];
    if (typeof v === 'string' && v) $('#' + fieldId(f)).value = v;
  }
  rememberedUsed = false;
  renderHint();
}

$('#checkout').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('#co-err').textContent = '';
  if (!selected) return ($('#co-err').textContent = 'เลือกแพ็กเกจก่อน');
  const { inputs, error, field } = readInputs();
  if (error) return showFieldError(error, field);
  if (!(await memberStatus())) return goLogin(inputs);

  idemKey = idemKey || uuid();
  const buttons = document.querySelectorAll('#checkout [type=submit]');
  buttons.forEach((b) => (b.disabled = true));
  try {
    const { id, token, owned } = await api('/api/orders', {
      method: 'POST',
      body: { gameSlug: game.slug, packageId: selected.id, playerInputs: inputs, idempotencyKey: idemKey },
    });
    // ออเดอร์ของสมาชิกอยู่ในบัญชี: ไม่เก็บลงเครื่อง (อาจใช้ร่วมกัน) และไม่ใส่ token ในลิงก์
    if (!owned) {
      remember.set(game.slug, game.fields, inputs);
      myOrders.add({ id, token, gameName: game.name, packageName: selected.name, gameSlug: game.slug });
    }
    // จ่ายด้วยยอดเงิน: ตัดยอดทันที แล้วไปหน้าสถานะ (ไม่ผ่าน = ออเดอร์ยังรอจ่าย กดใหม่ได้ออเดอร์เดิม เพราะใช้ idemKey เดิม)
    if (usingWallet()) {
      try {
        await api(`/api/orders/${encodeURIComponent(id)}/pay-wallet`, { method: 'POST', body: {} });
      } catch (payErr) {
        if (payErr.status === 401) return goLogin(inputs);
        await loadWallet();
        $('#co-err').textContent = payErr.message;
        buttons.forEach((b) => (b.disabled = false));
        return;
      }
    }
    location.href = orderPageHref(id, owned ? '' : token);
  } catch (ex) {
    if (ex.status === 401) return goLogin(inputs); // session หมดอายุระหว่างเลือก
    $('#co-err').textContent = ex.message;
    buttons.forEach((b) => (b.disabled = false));
  }
});

// ---------- เริ่ม ----------
$('#arrow-d').outerHTML = ICON.arrow(18);
// ยอดเงิน + UID ที่บันทึกในบัญชี · รายการออเดอร์อยู่ในหน้าบัญชี (account.html#orders)
const memberReady = memberStatus().then(async (member) => {
  if (!member) return;
  loadWallet();
  const list = await api('/api/me/players').catch(() => []);
  savedPlayers = new Map(list.map((p) => [p.gameSlug, p]));
});

Promise.all([api('/api/games'), shopConfig, memberReady, api('/api/games-coming-soon').catch(() => [])])
  .then(([list, c, , soon]) => {
    cfg = c || {};
    games = list;
    soonGames = Array.isArray(soon) ? soon : [];
    if (!games.length) {
      $('#games').innerHTML = '<p class="empty">ยังไม่มีเกมในร้าน เพิ่มได้ที่หลังบ้าน</p>';
      return;
    }
    const isOpen = (s) => games.some((g) => g.slug === s);
    const fromLink = params.get('game');
    const fallback = isOpen('rov') ? 'rov' : games[0].slug;
    let slug = fromLink || remember.lastGame();
    if (!isOpen(slug)) slug = fallback;
    if (fromLink && !isOpen(fromLink)) {
      showClosedNotice();
      history.replaceState(null, '', '?game=' + encodeURIComponent(slug) + location.hash);
    }
    game = { slug };
    renderChips();
    return selectGame(slug, false).then(restorePending);
  })
  .catch((e) => ($('#games').innerHTML = `<p class="error" role="alert">${esc(e.message)}</p>`));

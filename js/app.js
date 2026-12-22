'use strict';
/* Router dựa trên hash: #/orders/12, #/calendar?view=month ... */

const routes = [
  [/^$/, viewHome],
  [/^calendar$/, viewCalendar],
  [/^orders$/, viewOrders],
  [/^orders\/new$/, viewOrderForm],
  [/^orders\/([^/]+)$/, viewOrderDetail],
  [/^orders\/([^/]+)\/edit$/, viewOrderForm],
  [/^orders\/([^/]+)\/handover$/, viewHandover],
  [/^orders\/([^/]+)\/settle$/, viewSettle],
  [/^assets$/, viewAssets],
  [/^assets\/new$/, viewProductForm],
  [/^assets\/price-list$/, viewPriceList],
  [/^assets\/([^/]+)$/, viewProductDetail],
  [/^assets\/([^/]+)\/edit$/, viewProductForm],
  [/^customers$/, viewCustomers],
  [/^customers\/new$/, viewCustomerForm],
  [/^customers\/([^/]+)$/, viewCustomerForm],
  [/^reports$/, viewReports],
  [/^blacklist$/, viewBlacklist],
  [/^settings(?:\/(shop|payment|notifications|data))?$/, viewSettings],
];

async function route() {
  const raw = location.hash.replace(/^#\/?/, '');
  const [path, qs] = raw.split('?');
  const query = Object.fromEntries(new URLSearchParams(qs || ''));
  const section = path.split('/')[0];
  $$('.nav a[data-nav]').forEach(a => a.classList.toggle('active', a.dataset.nav === section && path !== 'orders/new'));
  const more = ['reports', 'assets', 'customers', 'blacklist', 'settings'].includes(section) && path !== 'orders/new';
  const np = $('.nav-plus'); if (np) np.classList.toggle('active', path === 'orders/new');
  const nm = $('#navMore'); if (nm) nm.classList.toggle('active', more);
  $$('.more-wrap').forEach(m => m.remove());
  $$('.modal-wrap').forEach(m => m.remove());
  // màn nhập liệu: ẩn nút "+" nổi trên điện thoại để không đè nút lưu
  document.body.classList.toggle('no-fab', /^(orders\/(new|[^/]+\/(edit|handover|settle))|assets\/(new|[^/]+\/edit)|customers\/(new|[^/]+)|settings\/.+)$/.test(path));
  for (const [re, fn] of routes) {
    const m = path.match(re);
    if (!m) continue;
    try { await fn(m[1] && decodeURIComponent(m[1]), query); }
    catch (err) {
      console.error(err);
      render(`<div class="card error">Có lỗi: ${esc(err.message)}</div>`);
    }
    return;
  }
  emptyPage('Không tìm thấy trang.');
}

// Nhớ trang vừa rời đi (phải đăng ký trước route) để nút quay lại về đúng chỗ
window.addEventListener('hashchange', e => { window.__prevHash = new URL(e.oldURL).hash || '#/'; });
window.addEventListener('hashchange', route);

/* ---------- Trạng thái đồng bộ (góc dưới sidebar) ---------- */
const SYNC_PHASE = {
  'in-sync': ['ok', 'Đã đồng bộ'],
  pushing: ['busy', 'Đang gửi lên…'],
  pulling: ['busy', 'Đang tải về…'],
  initial: ['busy', 'Đang kết nối…'],
  'not-in-sync': ['busy', 'Chờ đồng bộ…'],
  offline: ['off', 'Mất mạng – vẫn lưu trên máy'],
  error: ['err', 'Lỗi đồng bộ'],
};
function syncInfo() {
  if (!CLOUD_URL) return { cls: 'off', label: 'Chưa bật đồng bộ', who: 'Dữ liệu chỉ nằm trên máy này' };
  const u = db.cloud.currentUser.value || {};
  const st = db.cloud.syncState.value || {};
  const [cls, label] = SYNC_PHASE[st.phase] || ['busy', 'Đang kết nối…'];
  return { cls, label, who: u.isLoggedIn ? (u.email || u.userId) : 'Chưa đăng nhập', error: st.error && st.error.message };
}
function drawSyncFoot() {
  const el = $('#syncFoot'); if (!el) return;
  const i = syncInfo();
  el.innerHTML = `<div class="sync-line"><span class="sync-dot ${i.cls}"></span><b>${i.label}</b></div><div class="sync-who">${esc(i.who)}</div>`;
}

/* Khi máy khác đồng bộ dữ liệu về, vẽ lại các trang chỉ xem (không đụng trang đang nhập liệu) */
const LIVE_PAGES = /^(|calendar|orders|assets|customers|reports|blacklist|orders\/[^/]+|assets\/[^/]+)$/;
let liveTimer;
function onDataChanged() {
  clearTimeout(liveTimer);
  liveTimer = setTimeout(() => {
    const p = location.hash.replace(/^#\/?/, '').split('?')[0];
    if (/\/(new|edit|handover|settle)$|^orders\/new$|^assets\/new$/.test(p) || !LIVE_PAGES.test(p)) return;
    if (document.querySelector('.modal-wrap') || ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName)) return;
    route();
  }, 400);
}

(async function init() {
  if (!window.Dexie || !window.DexieCloud) {
    render('<div class="card error">Không tải được thư viện Dexie / Dexie Cloud. Lần đầu mở app cần có mạng, hãy kiểm tra kết nối rồi tải lại trang.</div>');
    return;
  }
  drawSyncFoot();
  if (CLOUD_URL) {
    db.cloud.currentUser.subscribe(drawSyncFoot);
    db.cloud.syncState.subscribe(drawSyncFoot);
  }
  try {
    await db.open();   // có CLOUD_URL thì sẽ hiện hộp đăng nhập bằng email ở bước này
  } catch (err) {
    render(`<div class="card error">Không mở được cơ sở dữ liệu: ${esc(err.message)}</div>`);
    return;
  }
  if (CLOUD_URL) { try { await db.cloud.sync({ wait: true, purpose: 'pull' }); } catch (e) { console.warn(e); } }
  try { await migrateOldDb(); } catch (err) { console.error(err); toast('Không chuyển được dữ liệu cũ: ' + err.message, 'err'); }
  route();
  Dexie.on('storagemutated', onDataChanged);
  startNotify();
  // Tự làm mới trang Tổng quan / Lịch mỗi phút để cập nhật "quá hạn", "hết hạn giữ"
  setInterval(() => {
    const p = location.hash.replace(/^#\/?/, '').split('?')[0];
    if ((p === '' || p === 'calendar' || p === 'orders') && !document.querySelector('.modal-wrap') && document.activeElement.tagName !== 'INPUT') route();
  }, 60e3);
})();

// Điện thoại: nút "Thêm" mở danh sách các trang phụ
document.addEventListener('click', e => {
  if (!e.target.closest('#navMore')) return;
  e.preventDefault();
  const cur = location.hash.replace(/^#\/?/, '').split(/[/?]/)[0];
  const items = $$('.nav a.m-more').map(a => `<a href="${a.getAttribute('href')}" class="${a.dataset.nav === cur ? 'active' : ''}">${a.querySelector('svg').outerHTML}<span>${a.querySelector('span').textContent}</span></a>`).join('');
  const wrap = document.createElement('div');
  wrap.className = 'more-wrap';
  wrap.innerHTML = `<div class="more-sheet">${items}</div>`;
  wrap.onclick = ev => { if (ev.target === wrap || ev.target.closest('a')) wrap.remove(); };
  document.body.appendChild(wrap);
});

// Điện thoại: khi bàn phím mở (đang gõ vào ô nhập) thì ẩn menu dưới, gõ xong hiện lại
(() => {
  const isText = el => el && (el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || (el.tagName === 'INPUT' && !['checkbox', 'radio', 'button', 'submit', 'file', 'range', 'color'].includes(el.type)));
  let t;
  document.addEventListener('focusin', e => { if (isText(e.target) && matchMedia('(max-width: 900px)').matches) { clearTimeout(t); document.body.classList.add('kb-open'); } });
  document.addEventListener('focusout', () => { t = setTimeout(() => { if (!isText(document.activeElement)) document.body.classList.remove('kb-open'); }, 120); });
})();

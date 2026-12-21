'use strict';
/* Router dựa trên hash: #/orders/12, #/calendar?view=month ... */

const routes = [
  [/^$/, viewHome],
  [/^calendar$/, viewCalendar],
  [/^orders$/, viewOrders],
  [/^orders\/new$/, viewOrderForm],
  [/^orders\/(\d+)$/, viewOrderDetail],
  [/^orders\/(\d+)\/edit$/, viewOrderForm],
  [/^orders\/(\d+)\/handover$/, viewHandover],
  [/^orders\/(\d+)\/settle$/, viewSettle],
  [/^assets$/, viewAssets],
  [/^assets\/new$/, viewProductForm],
  [/^assets\/(\d+)$/, viewProductDetail],
  [/^assets\/(\d+)\/edit$/, viewProductForm],
  [/^customers$/, viewCustomers],
  [/^customers\/new$/, viewCustomerForm],
  [/^customers\/(\d+)$/, viewCustomerForm],
  [/^settings$/, viewSettings],
];

async function route() {
  const raw = location.hash.replace(/^#\/?/, '');
  const [path, qs] = raw.split('?');
  const query = Object.fromEntries(new URLSearchParams(qs || ''));
  const section = path.split('/')[0];
  $$('.nav a[data-nav]').forEach(a => a.classList.toggle('active', a.dataset.nav === section));
  $$('.modal-wrap').forEach(m => m.remove());
  for (const [re, fn] of routes) {
    const m = path.match(re);
    if (!m) continue;
    try { await fn(m[1], query); }
    catch (err) {
      console.error(err);
      render(`<div class="card error">Có lỗi: ${esc(err.message)}</div>`);
    }
    return;
  }
  emptyPage('Không tìm thấy trang.');
}

window.addEventListener('hashchange', route);

(async function init() {
  if (!window.Dexie) {
    render('<div class="card error">Không tải được thư viện Dexie. Lần đầu mở app cần có mạng (hoặc tải dexie.min.js về thư mục js/vendor và sửa index.html).</div>');
    return;
  }
  try {
    await db.open();
  } catch (err) {
    render(`<div class="card error">Không mở được cơ sở dữ liệu: ${esc(err.message)}</div>`);
    return;
  }
  route();
  // Tự làm mới trang Tổng quan / Lịch mỗi phút để cập nhật "quá hạn", "hết hạn giữ"
  setInterval(() => {
    const p = location.hash.replace(/^#\/?/, '').split('?')[0];
    if ((p === '' || p === 'calendar' || p === 'orders') && !document.querySelector('.modal-wrap') && document.activeElement.tagName !== 'INPUT') route();
  }, 60e3);
})();

'use strict';
/* Trang Tổng quan: việc cần làm hôm nay */

function orderRow(o, field, label) {
  return `<a class="list-item" href="#/orders/${o.id}">
    <div><b>${esc(o.code)}</b> · ${esc(o.customerName || 'Khách lẻ')}
      <div class="muted">${esc(itemsText(o))}</div></div>
    <div class="right"><div>${label ? label + ' ' : ''}${fmtDT(o[field])}</div>${badge(effStatus(o))}</div>
  </a>`;
}

async function viewHome() {
  const s = await getSettings();
  const now = Date.now();
  const tomorrow = addDays(startOfDay(now), 1);
  const orders = await db.orders.toArray();
  const by = f => (a, b) => a[f] - b[f];

  const pickups = orders.filter(o => o.status === 'confirmed' && o.startAt < tomorrow).sort(by('startAt'));
  const returns = orders.filter(o => o.status === 'rented' && o.endAt < tomorrow).sort(by('endAt'));
  const holds = orders.filter(o => o.status === 'held').sort(by('holdUntil'));
  const unpaid = orders.filter(o => o.status === 'returned');
  const renting = orders.filter(o => o.status === 'rented').length;

  const monthStart = new Date(now); monthStart.setDate(1); monthStart.setHours(0, 0, 0, 0);
  const revenue = orders
    .filter(o => o.settlement && o.settlement.at >= monthStart.getTime() && ['completed', 'returned'].includes(o.status))
    .reduce((a, o) => a + (o.settlement.revenue || 0), 0);

  const productCount = await db.products.count();
  const needBackup = orders.length > 0 && (!s.lastBackupAt || now - s.lastBackupAt > 7 * DAY);

  const section = (title, list, field, label, emptyText) => `
    <section class="card"><h3>${title} <span class="count">${list.length}</span></h3>
      ${list.length ? list.map(o => orderRow(o, field, label)).join('') : `<div class="empty sm">${emptyText}</div>`}
    </section>`;

  render(`
    <div class="page-head"><h1>${esc(s.shopName)}</h1><a class="btn primary" href="#/orders/new">+ Tạo đơn</a></div>
    ${productCount === 0 ? `<div class="card notice">Bắt đầu bằng cách <a href="#/assets/new">thêm tài sản (máy ảnh, lens…)</a> hoặc vào <a href="#/settings">Cài đặt</a> để nạp dữ liệu mẫu.</div>` : ''}
    ${needBackup ? `<div class="card warn">${s.lastBackupAt ? 'Đã hơn 7 ngày chưa sao lưu.' : 'Bạn chưa sao lưu dữ liệu lần nào.'} <a href="#/settings">Xuất file sao lưu ngay</a>.</div>` : ''}
    <div class="stats">
      <div class="stat"><small>Cần giao hôm nay</small><b>${pickups.length}</b></div>
      <div class="stat"><small>Cần nhận lại hôm nay</small><b>${returns.length}</b></div>
      <div class="stat"><small>Đang cho thuê</small><b>${renting}</b></div>
      <div class="stat"><small>Doanh thu tháng này</small><b>${moneyShort(revenue)}</b></div>
    </div>
    <div class="grid2">
      <div class="col">
        ${section('Giao đồ (hôm nay & trễ hẹn)', pickups, 'startAt', 'Nhận', 'Không có đơn cần giao.')}
        ${section('Giữ chỗ chờ chốt', holds, 'holdUntil', 'Hết hạn', 'Không có đơn giữ chỗ.')}
      </div>
      <div class="col">
        ${section('Nhận lại (hôm nay & quá hạn)', returns, 'endAt', 'Trả', 'Không có đơn cần nhận lại.')}
        ${section('Đã trả đồ, chờ thanh toán', unpaid, 'endAt', 'Trả', 'Không có.')}
      </div>
    </div>`);
}

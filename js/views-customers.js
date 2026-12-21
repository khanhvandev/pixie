'use strict';
/* Khách hàng: danh sách, thêm/sửa, lịch sử thuê */

async function viewCustomers(_, q = {}) {
  const customers = await db.customers.toArray();
  const orders = await db.orders.toArray();
  const stats = {};
  orders.forEach(o => {
    if (!o.customerId) return;
    const s = stats[o.customerId] || (stats[o.customerId] = { count: 0, spent: 0, last: 0, late: 0 });
    if (o.status !== 'cancelled') s.count++;
    s.spent += orderRevenue(o);
    s.last = Math.max(s.last, o.startAt);
    if (o.ret && o.ret.at > o.endAt + 30 * MIN) s.late++;
  });
  customers.sort((a, b) => (stats[b.id] ? stats[b.id].last : b.createdAt) - (stats[a.id] ? stats[a.id].last : a.createdAt));

  render(`
    <div class="page-head"><h1>Khách hàng</h1><div class="row"><a class="btn show-m" href="#/blacklist">Blacklist</a><a class="btn primary" href="#/customers/new">+ Thêm khách</a></div></div>
    <div class="toolbar"><input class="search grow" id="q" placeholder="Tìm theo tên, số điện thoại"></div>
    <div class="card no-pad"><table class="table m-cards cust-table">
      <thead><tr><th>Khách</th><th>Nguồn</th><th class="num">Số đơn</th><th class="num">Đã chi</th><th class="num">Trả trễ</th><th>Thuê gần nhất</th></tr></thead>
      <tbody id="rows"></tbody></table></div>
    <div class="pager" id="pager"></div>`);

  let page = Math.max(1, +q.page || 1), size = pageSize('customers');
  const draw = (keepPage) => {
    if (!keepPage) page = 1;
    const kw = plain($('#q').value);
    const list = customers.filter(c => plain(c.name + ' ' + (c.phone || '')).includes(kw));
    page = Math.min(page, Math.max(1, Math.ceil(list.length / size)));
    rememberPage(page);
    drawPager($('#pager'), { total: list.length, page, size, key: 'customers' }, (p, n) => { page = p; size = n; draw(true); window.scrollTo(0, 0); });
    $('#rows').innerHTML = list.length ? list.slice((page - 1) * size, page * size).map(c => {
      const s = stats[c.id] || { count: 0, spent: 0, last: 0, late: 0 };
      return `<tr data-href="#/customers/${c.id}">
        <td><b>${esc(c.name)}</b><div class="muted">${esc(c.phone || '')}</div></td>
        <td>${esc(c.source || '—')}</td>
        <td class="num">${s.count}</td>
        <td class="num">${money(s.spent)}</td>
        <td class="num">${s.late ? `<span class="err-text">${s.late}</span>` : '—'}</td>
        <td>${s.last ? fmtDate(s.last) : '—'}</td></tr>`;
    }).join('') : `<tr><td colspan="6" class="empty">${customers.length ? 'Không tìm thấy.' : 'Chưa có khách. Khách tự được thêm khi bạn tạo đơn có tên/SĐT.'}</td></tr>`;
  };
  $('#q').addEventListener('input', () => draw());
  $('#rows').addEventListener('click', e => { const tr = e.target.closest('tr[data-href]'); if (tr) location.hash = tr.dataset.href; });
  draw(true);
}

async function viewCustomerForm(id) {
  let c = { name: '', phone: '', source: '', note: '' };
  let orders = [];
  if (id) {
    c = await db.customers.get(id);
    if (!c) return emptyPage('Không tìm thấy khách.', '#/customers');
    orders = (await db.orders.where('customerId').equals(c.id).toArray()).sort((a, b) => b.startAt - a.startAt);
  }
  const active = orders.filter(o => ['held', 'confirmed', 'rented', 'returned'].includes(o.status));

  render(`
    <div class="page-head"><div><a class="back" href="#/customers">‹ Khách hàng</a><h1>${id ? esc(c.name) : 'Thêm khách'}</h1></div>
      ${id ? `<div class="row"><a class="btn" href="#/orders/new?customer=${c.id}">+ Tạo đơn cho khách</a><button class="btn danger-outline" id="btnDel">Xoá khách</button></div>` : ''}</div>
    ${id ? blacklistWarn(await blacklistCheck(c.name, c.phone)) : ''}
    <div class="grid2">
      <form class="card col" id="f"><h3>Thông tin khách</h3>
        <label>Tên khách *<input id="name" required value="${esc(c.name)}"></label>
        <label>Số điện thoại<input id="phone" type="tel" value="${esc(c.phone)}"></label>
        <label>Khách biết shop qua đâu<select id="source"><option value="">— Chọn nguồn —</option>${SOURCES.map(s => `<option ${s === c.source ? 'selected' : ''}>${s}</option>`).join('')}</select></label>
        <label>Ghi chú riêng <small class="muted">(không in lên hoá đơn)</small><textarea id="note" rows="3" placeholder="VD: khách quen, hay trả trễ, cần cọc cao…">${esc(c.note)}</textarea></label>
        <div class="row end"><button class="btn primary" type="submit">${id ? 'Lưu thay đổi' : 'Thêm khách'}</button></div>
      </form>
      ${id ? `<section class="card col"><h3>Lịch sử thuê (${orders.length})</h3>
        ${orders.length ? orders.map(o => orderRow(o, 'startAt', 'Nhận')).join('') : '<div class="empty sm">Khách chưa có đơn nào.</div>'}</section>` : ''}
    </div>`);

  $('#f').onsubmit = async e => {
    e.preventDefault();
    const data = { ...c, name: $('#name').value.trim(), phone: normPhone($('#phone').value), source: $('#source').value, note: $('#note').value.trim() };
    if (!data.name) return toast('Nhập tên khách.', 'err');
    if (data.phone) {
      const dup = await db.customers.where('phone').equals(data.phone).first();
      if (dup && dup.id !== c.id) return toast(`Số này đã thuộc khách "${dup.name}".`, 'err');
    }
    if (c.id) {
      await db.customers.put(data);
      // Đồng bộ tên/SĐT sang các đơn chưa kết thúc
      await db.orders.where('customerId').equals(c.id).modify(o => {
        if (['draft', 'held', 'confirmed', 'rented'].includes(o.status)) { o.customerName = data.name; o.customerPhone = data.phone; }
      });
      toast('Đã lưu');
      viewCustomerForm(c.id);
    } else {
      data.createdAt = Date.now();
      const nid = await db.customers.add(data);
      toast('Đã thêm khách');
      location.hash = '#/customers/' + nid;
    }
  };
  if (!id) return;
  $('#btnDel').onclick = async () => {
    if (active.length) return toast('Khách còn đơn chưa kết thúc, chưa xoá được.', 'err');
    if (!(await confirmBox(`Xoá hồ sơ "${c.name}"? Các đơn cũ vẫn giữ tên và SĐT trong đơn.`, { okText: 'Xoá', danger: true }))) return;
    await db.customers.delete(c.id);
    toast('Đã xoá khách');
    location.hash = '#/customers';
  };
}

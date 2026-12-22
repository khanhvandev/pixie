'use strict';
/* Báo cáo tháng + hoà vốn từng máy (giống tab "Bao cao thang" và "Chi phi dau tu" trong sheet) & Blacklist */

async function viewReports(_, q) {
  const orders = await db.orders.toArray();
  const units = await db.units.toArray();
  const products = await db.products.toArray();
  const pname = Object.fromEntries(products.map(p => [p.id, p.name]));
  const years = [...new Set(orders.filter(o => o.startAt && o.status !== 'draft').map(o => new Date(rentDay(o)).getFullYear()))].sort();
  const thisYear = new Date().getFullYear();
  // luôn có năm nay và năm trước để chọn, kể cả khi chưa có đơn
  [thisYear, thisYear - 1].forEach(y => { if (!years.includes(y)) years.push(y); });
  years.sort((a, b) => a - b);
  const year = +q.y || thisYear;
  if (!years.includes(year)) { years.push(year); years.sort((a, b) => a - b); }
  const yi = years.indexOf(year);

  // Cột doanh thu: từng máy (theo thứ tự sản phẩm → tên máy) + đơn cũ chưa gán máy theo sản phẩm
  const cols = units.slice().sort((a, b) => (pname[a.productId] || '').localeCompare(pname[b.productId] || '', 'vi') || unitLabel(a).localeCompare(unitLabel(b), 'vi'))
    .map(u => ({ key: u.id, label: unitLabel(u) }));
  const extraKeys = new Set();

  const months = Array.from({ length: 12 }, (_, m) => ({ m, count: 0, done: 0, booked: 0, cancelled: 0, rev: {}, total: 0, expected: 0 }));
  const allTime = {};
  for (const o of orders) {
    if (o.status === 'draft' || !o.startAt) continue;
    const r = orderRevenue(o);
    if (r) Object.entries(revenueByUnit(o, r)).forEach(([k, v]) => { allTime[k] = (allTime[k] || 0) + v; });
    const d = new Date(rentDay(o));
    if (d.getFullYear() !== year) continue;
    const row = months[d.getMonth()];
    row.count++;
    if (['completed', 'returned'].includes(o.status)) row.done++;
    if (dispStatus(o) === 'booked') row.booked++;
    if (o.status === 'cancelled') row.cancelled++;
    row.expected += orderExpected(o);
    if (!r) continue;
    row.total += r;
    Object.entries(revenueByUnit(o, r)).forEach(([k, v]) => {
      row.rev[k] = (row.rev[k] || 0) + v;
      if (k.startsWith('p:')) extraKeys.add(k);
    });
  }
  extraKeys.forEach(k => cols.push({ key: k, label: (pname[k.slice(2)] || 'Khác') + ' (chưa gán máy)' }));
  const sum = f => months.reduce((a, r) => a + f(r), 0);

  // Hoà vốn từng máy
  const be = units.map(u => {
    const inv = unitInvest(u);
    const rev = allTime[u.id] || 0;
    const got = rev + (u.soldPrice || 0);
    return { u, inv, rev, sold: u.soldPrice || 0, got, gap: inv - got };
  }).sort((a, b) => unitLabel(a.u).localeCompare(unitLabel(b.u), 'vi'));
  const T = k => be.reduce((a, x) => a + x[k], 0);
  const beStatus = x => !x.inv ? '<span class="muted">Chưa nhập chi phí</span>'
    : x.sold ? (x.gap <= 0 ? '<span class="ok-text">Đã bán – lãi</span>' : '<span class="warn-text">Đã bán – lỗ</span>')
    : x.gap <= 0 ? '<span class="ok-text">Đã hoà vốn</span>' : '<span class="warn-text">Chưa hoà vốn</span>';

  render(`
    <div class="page-head"><h1>Báo cáo</h1>
      <div class="year-pick">
        <a class="btn icon ${yi > 0 ? '' : 'disabled'}" href="${yi > 0 ? '#/reports?y=' + years[yi - 1] : 'javascript:void 0'}" aria-label="Năm trước">‹</a>
        <select id="yearSel" aria-label="Chọn năm">${years.map(y => `<option value="${y}" ${y === year ? 'selected' : ''}>Năm ${y}</option>`).join('')}</select>
        <a class="btn icon ${yi < years.length - 1 ? '' : 'disabled'}" href="${yi < years.length - 1 ? '#/reports?y=' + years[yi + 1] : 'javascript:void 0'}" aria-label="Năm sau">›</a>
      </div></div>
    <div class="stats">
      <div class="stat"><small>Số ca thuê ${year}</small><b>${sum(r => r.count)}</b></div>
      <div class="stat"><small>Đã thuê (ca)</small><b>${sum(r => r.done)}</b></div>
      <div class="stat"><small>Doanh thu ${year}</small><b>${moneyShort(sum(r => r.total))}</b></div>
      <div class="stat"><small>Đơn đã đặt (dự kiến)</small><b>${moneyShort(sum(r => r.expected))}</b></div>
    </div>
    <section class="card no-pad"><div class="card-head"><h3>Báo cáo năm ${year}</h3></div>
      <div class="scroll-x"><table class="table report">
        <thead><tr><th>Tháng</th><th class="num">Số ca</th><th class="num">Đã thuê</th><th class="num">Cọc giữ lịch</th><th class="num">Huỷ</th>
          ${cols.map(c => `<th class="num">${esc(c.label)}</th>`).join('')}<th class="num">Tổng doanh thu</th><th class="num">Dự kiến</th></tr></thead>
        <tbody>${months.map(r => `<tr class="${r.count ? '' : 'dim'}"><td>${pad(r.m + 1)}/${year}</td>
          <td class="num">${r.count}</td><td class="num">${r.done}</td><td class="num">${r.booked}</td><td class="num">${r.cancelled}</td>
          ${cols.map(c => `<td class="num">${r.rev[c.key] ? money(r.rev[c.key]) : '–'}</td>`).join('')}
          <td class="num"><b>${money(r.total)}</b></td><td class="num muted">${r.expected ? money(r.expected) : '–'}</td></tr>`).join('')}
        </tbody>
        <tfoot><tr><td>Cả năm</td><td class="num">${sum(r => r.count)}</td><td class="num">${sum(r => r.done)}</td><td class="num">${sum(r => r.booked)}</td><td class="num">${sum(r => r.cancelled)}</td>
          ${cols.map(c => `<td class="num">${money(sum(r => r.rev[c.key] || 0))}</td>`).join('')}
          <td class="num"><b>${money(sum(r => r.total))}</b></td><td class="num">${money(sum(r => r.expected))}</td></tr></tfoot>
      </table></div>
      <div class="hint card-foot">Doanh thu = đơn đã thuê (tổng tiền + phụ phí) + tiền giữ lại của đơn huỷ, tính theo tháng lấy máy. "Dự kiến" = đơn đã đặt lịch / đang thuê chưa thu.</div>
    </section>
    <section class="card no-pad mt"><div class="card-head"><h3>Hoà vốn từng máy <small class="muted">(cộng dồn mọi năm + tiền bán lại)</small></h3></div>
      <div class="scroll-x"><table class="table">
        <thead><tr><th>Máy</th><th class="num">Tiền đầu tư</th><th class="num">Doanh thu</th><th class="num">Bán lại</th><th class="num">Tổng thu về</th><th class="num">Còn thiếu</th><th>Trạng thái</th></tr></thead>
        <tbody>${be.map(x => `<tr data-href="#/assets/${x.u.productId}"><td><b>${esc(unitLabel(x.u))}</b>${x.u.status === 'sold' ? ' <span class="muted">(đã bán)</span>' : ''}</td>
          <td class="num">${money(x.inv)}</td><td class="num">${money(x.rev)}</td><td class="num">${x.sold ? money(x.sold) : '–'}</td><td class="num">${money(x.got)}</td>
          <td class="num">${x.gap > 0 ? money(x.gap) : '<span class="ok-text">' + money(x.gap) + '</span>'}</td><td>${beStatus(x)}</td></tr>`).join('')}</tbody>
        <tfoot><tr><td>Tổng (${be.length} máy)</td><td class="num">${money(T('inv'))}</td><td class="num">${money(T('rev'))}</td><td class="num">${money(T('sold'))}</td><td class="num">${money(T('got'))}</td>
          <td class="num"><b>${money(Math.max(0, T('gap')))}</b></td><td>${T('gap') > 0 ? 'Cần cho thuê thêm ' + money(T('gap')) : '<span class="ok-text">Đã hoà vốn</span>'}</td></tr></tfoot>
      </table></div>
    </section>`);
  $$('tr[data-href]').forEach(tr => tr.onclick = () => { location.hash = tr.dataset.href; });
  $('#yearSel').onchange = e => { location.hash = '#/reports?y=' + e.target.value; };
}

/* ================= Blacklist ================= */
async function viewBlacklist(_, q) {
  // mới nhất lên đầu (dòng cũ không có createdAt: giữ thứ tự thêm, đảo ngược)
  const list = (await db.blacklist.toArray()).map((b, i) => ({ b, i })).sort((x, y) => (y.b.createdAt || 0) - (x.b.createdAt || 0) || y.i - x.i).map(x => x.b);
  render(`
    <div class="page-head"><h1>Blacklist</h1><button class="btn primary" id="addBl">+ Thêm</button></div>
    <div class="card notice">Khi tạo đơn, app tự cảnh báo nếu SĐT hoặc họ tên của khách trùng với danh sách này.</div>
    <div class="toolbar"><input class="search grow" id="q" placeholder="Tìm theo SĐT, tên, ghi chú" value="${esc(q.q || '')}"></div>
    <div class="card no-pad"><table class="table m-cards bl-table">
      <thead><tr><th>#</th><th>SĐT</th><th>Mức</th><th>Họ tên</th><th>Ghi chú</th><th>Bằng chứng</th></tr></thead>
      <tbody id="rows"></tbody></table></div>`);
  const draw = () => {
    const kw = plain($('#q').value.trim());
    const kwPhone = normPhone($('#q').value);
    const rows = list.filter(b => !kw || plain([b.name, b.note, b.phone].join(' ')).includes(kw) || (kwPhone.length >= 4 && (b.phone || '').includes(kwPhone)));
    $('#rows').innerHTML = rows.length ? rows.map((b, i) => `<tr data-id="${b.id}">
      <td class="muted">${i + 1}</td><td>${esc(b.phone || '—')}</td>
      <td><span class="badge ${b.level === 'scam' ? 'st-overdue' : 'st-held'}">${esc(BL_LEVEL[b.level] || 'Chú ý')}</span></td>
      <td><b>${esc(b.name || '')}</b></td><td>${esc(b.note || '')}</td>
      <td>${b.link ? `<a href="${esc(b.link)}" target="_blank" rel="noopener noreferrer">Xem</a>` : ''}</td></tr>`).join('')
      : `<tr><td colspan="6" class="empty">${list.length ? 'Không tìm thấy.' : 'Chưa có ai trong blacklist.'}</td></tr>`;
  };
  $('#q').addEventListener('input', draw);
  $('#rows').addEventListener('click', e => { const tr = e.target.closest('tr[data-id]'); if (tr && !e.target.closest('a')) editBl(list.find(b => b.id === tr.dataset.id)); });
  $('#addBl').onclick = () => editBl(null);
  draw();

  function editBl(b) {
    const x = b || { phone: '', name: '', level: 'scam', note: '', link: '' };
    const m = modal(`<h3>${b ? 'Sửa' : 'Thêm vào'} blacklist</h3>
      <div class="row2"><label>SĐT<input id="bPhone" value="${esc(x.phone)}" type="tel"></label>
        <label>Mức<select id="bLevel">${Object.entries(BL_LEVEL).map(([k, l]) => `<option value="${k}" ${k === x.level ? 'selected' : ''}>${l}</option>`).join('')}</select></label></div>
      <label>Họ tên<input id="bName" value="${esc(x.name)}"></label>
      <label>Ghi chú<textarea id="bNote" rows="2">${esc(x.note)}</textarea></label>
      <label>Link bằng chứng<input id="bLink" value="${esc(x.link)}" placeholder="https://…"></label>
      <div class="row between">${b ? '<button class="btn danger-outline" id="bDel">Xoá</button>' : '<span></span>'}
        <div class="row"><button class="btn" data-close>Huỷ</button><button class="btn primary" id="bSave">Lưu</button></div></div>`);
    $('#bSave', m.el).onclick = async () => {
      const data = { phone: normPhone($('#bPhone', m.el).value), level: $('#bLevel', m.el).value, name: $('#bName', m.el).value.trim(), note: $('#bNote', m.el).value.trim(), link: $('#bLink', m.el).value.trim() };
      if (!data.phone && !data.name) return toast('Nhập SĐT hoặc họ tên.', 'err');
      if (b) await db.blacklist.update(b.id, data); else await db.blacklist.add({ ...data, createdAt: Date.now() });
      m.close(); toast('Đã lưu'); route();
    };
    const del = $('#bDel', m.el);
    if (del) del.onclick = async () => {
      m.close();
      if (await confirmBox(`Xoá ${x.name || x.phone} khỏi blacklist?`, { okText: 'Xoá', danger: true })) { await db.blacklist.delete(b.id); toast('Đã xoá'); route(); }
    };
  }
}

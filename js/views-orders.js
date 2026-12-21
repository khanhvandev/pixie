'use strict';
/* Đơn thuê: danh sách, tạo/sửa, chi tiết */

/* ================= Danh sách ================= */
async function viewOrders(_, q) {
  const now = Date.now();
  const all = (await db.orders.toArray()).sort((a, b) => b.createdAt - a.createdAt);
  const filter = q.status || 'all';
  const filters = [['all', 'Mọi trạng thái'], ['todo', 'Cần xử lý'], ...Object.entries(STATUS).map(([k, v]) => [k, v.label])];

  render(`
    <div class="page-head"><h1>Đơn thuê</h1><a class="btn primary" href="#/orders/new">+ Tạo đơn</a></div>
    <div class="toolbar">
      <input class="search grow" id="q" placeholder="Tìm theo mã đơn, tên khách, số điện thoại, tên máy" value="${esc(q.q || '')}">
      <select id="st">${filters.map(([k, l]) => `<option value="${k}" ${k === filter ? 'selected' : ''}>${l}</option>`).join('')}</select>
    </div>
    <div class="card no-pad"><table class="table">
      <thead><tr><th>Mã đơn</th><th>Khách</th><th>Sản phẩm</th><th>Thời gian thuê</th><th class="num">Tiền thuê</th><th>Trạng thái</th></tr></thead>
      <tbody id="rows"></tbody></table></div>`);

  const draw = () => {
    const kw = plain($('#q').value.trim());
    const st = $('#st').value;
    const rows = all.filter(o => {
      const es = effStatus(o, now);
      if (st === 'todo') {
        const pickupDue = o.status === 'confirmed' && o.startAt < addDays(startOfDay(now), 1);
        if (!(['overdue', 'expired', 'returned'].includes(es) || pickupDue)) return false;
      } else if (st !== 'all' && es !== st) return false;
      if (!kw) return true;
      return plain([o.code, o.customerName, o.customerPhone, itemsText(o)].join(' ')).includes(kw);
    });
    $('#rows').innerHTML = rows.length ? rows.map(o => `
      <tr data-href="#/orders/${o.id}">
        <td><b>${esc(o.code)}</b></td>
        <td>${esc(o.customerName || 'Khách lẻ')}<div class="muted">${esc(o.customerPhone || '')}</div></td>
        <td>${esc(itemsText(o))}</td>
        <td>${fmtDT(o.startAt)} → ${fmtDT(o.endAt)}</td>
        <td class="num">${money(o.rentTotal)}</td>
        <td>${badge(effStatus(o, now))}</td>
      </tr>`).join('') : `<tr><td colspan="6" class="empty">${all.length ? 'Không có đơn phù hợp.' : 'Chưa có đơn thuê. <a href="#/orders/new">Tạo đơn đầu tiên</a>.'}</td></tr>`;
  };
  $('#q').addEventListener('input', draw);
  $('#st').addEventListener('change', draw);
  $('#rows').addEventListener('click', e => { const tr = e.target.closest('tr[data-href]'); if (tr && !e.target.closest('a')) location.hash = tr.dataset.href; });
  draw();
}

/* ================= Tạo / sửa đơn ================= */
async function viewOrderForm(id, q = {}) {
  const s = await getSettings();
  let o;
  if (id) {
    o = await db.orders.get(+id);
    if (!o) return emptyPage('Không tìm thấy đơn.', '#/orders');
    if (!['draft', 'held', 'confirmed'].includes(o.status)) {
      toast('Đơn đã giao đồ hoặc đã đóng, không sửa được.', 'err');
      location.hash = '#/orders/' + o.id;
      return;
    }
  } else {
    const start = Math.ceil(Date.now() / (30 * MIN)) * 30 * MIN;
    o = {
      status: 'new', customerName: '', customerPhone: '', startAt: start, endAt: start + DAY,
      items: [], deposit: { amount: 0, method: 'cash', received: false }, documents: [],
      otherCollateral: '', rules: s.rules, note: '', rentOverride: null,
    };
    if (q.customer) {
      const c = await db.customers.get(+q.customer);
      if (c) { o.customerName = c.name; o.customerPhone = c.phone || ''; }
    }
  }
  const products = await db.products.toArray();
  const pmap = Object.fromEntries(products.map(p => [p.id, p]));
  const customers = await db.customers.toArray();

  render(`
    <div class="page-head"><div>
      <a class="back" href="${id ? '#/orders/' + id : '#/orders'}">‹ ${id ? esc(o.code) : 'Đơn thuê'}</a>
      <h1>${id ? 'Sửa đơn ' + esc(o.code) : 'Tạo đơn thuê'}</h1></div>${id ? badge(effStatus(o)) : ''}</div>
    <div class="grid2">
      <div class="col">
        <section class="card"><h3>Khách thuê</h3>
          <div class="row2">
            <label>Tên khách<input id="cName" list="custList" value="${esc(o.customerName)}" autocomplete="off" placeholder="Gõ để tìm khách cũ"></label>
            <label>Số điện thoại<input id="cPhone" type="tel" value="${esc(o.customerPhone)}" placeholder="09xx xxx xxx"></label>
          </div>
          <datalist id="custList">${customers.map(c => `<option value="${esc(c.name)}">${esc(c.phone || '')}</option>`).join('')}</datalist>
        </section>
        <section class="card"><h3>Thời gian thuê</h3>
          <div class="row2">
            <label>Nhận đồ<input id="tStart" type="datetime-local" step="1800" value="${toInputDT(o.startAt)}"></label>
            <label>Trả đồ<input id="tEnd" type="datetime-local" step="1800" value="${toInputDT(o.endAt)}"></label>
          </div>
          <div class="chips">${[[0.5, '12 giờ'], [1, '1 ngày'], [2, '2 ngày'], [3, '3 ngày'], [7, '1 tuần']]
            .map(([d, l]) => `<button type="button" class="chip" data-days="${d}">${l}</button>`).join('')}</div>
          <div id="durInfo" class="hint"></div>
        </section>
        <section class="card"><h3>Quy định & ghi chú</h3>
          <label>Quy định thuê <small class="muted">(in lên hoá đơn gửi khách)</small><textarea id="rules" rows="3">${esc(o.rules)}</textarea></label>
          <label>Ghi chú nội bộ<textarea id="note" rows="2" placeholder="Chỉ shop thấy">${esc(o.note)}</textarea></label>
        </section>
      </div>
      <div class="col">
        <section class="card">
          <div class="row between"><h3>Sản phẩm</h3><button type="button" class="btn sm" id="addItem">+ Chọn sản phẩm</button></div>
          <div id="items"></div>
          <label class="mt">Tiền thuê sửa tay <small class="muted">(để trống = tự tính theo bảng giá)</small>
            <input id="rentOverride" data-money inputmode="numeric" value="${fmtMoneyInput(o.rentOverride)}" placeholder="Tự tính"></label>
        </section>
        <section class="card"><h3>Cọc & tài sản đảm bảo</h3>
          <div class="row2">
            <label>Tiền cọc<input id="depAmount" data-money inputmode="numeric" value="${fmtMoneyInput(o.deposit.amount)}" placeholder="0"></label>
            <label>Hình thức<select id="depMethod"><option value="cash">Tiền mặt</option><option value="transfer">Chuyển khoản</option></select></label>
          </div>
          <label class="check"><input type="checkbox" id="depReceived" ${o.deposit.received ? 'checked' : ''}> Đã nhận tiền cọc</label>
          <div id="docs"></div>
          <button type="button" class="btn sm" id="addDoc">+ Giấy tờ</button>
          <label class="mt">Tài sản đảm bảo khác<input id="otherCol" value="${esc(o.otherCollateral)}" placeholder="VD: giữ xe máy, laptop…"></label>
        </section>
      </div>
    </div>
    <div class="footer-bar">
      <div id="totals"></div>
      <div class="row">
        <button class="btn" id="btnDraft">Lưu nháp</button>
        <button class="btn" id="btnHold">Giữ chỗ</button>
        <button class="btn primary" id="btnConfirm">Xác nhận đơn</button>
      </div>
    </div>`);

  $('#depMethod').value = o.deposit.method || 'cash';

  /* ---- đọc dữ liệu từ form ---- */
  const readBasics = () => {
    o.customerName = $('#cName').value.trim();
    o.customerPhone = normPhone($('#cPhone').value);
    o.startAt = fromInputDT($('#tStart').value);
    o.endAt = fromInputDT($('#tEnd').value);
    o.rules = $('#rules').value;
    o.note = $('#note').value;
    o.deposit = { ...o.deposit, amount: parseMoney($('#depAmount').value), method: $('#depMethod').value, received: $('#depReceived').checked };
    o.otherCollateral = $('#otherCol').value.trim();
    o.rentOverride = parseMoney($('#rentOverride').value) || null;
  };
  const sumItems = () => o.items.reduce((a, it) => a + (it.price || 0), 0);
  const rentTotal = () => o.rentOverride || sumItems();
  const drawTotals = () => {
    $('#totals').innerHTML = `Tiền thuê <b>${money(rentTotal())}</b> · Cọc ${money(o.deposit.amount)}`;
    $('#rentOverride').placeholder = 'Tự tính: ' + money(sumItems());
  };

  /* ---- giấy tờ ---- */
  const drawDocs = () => {
    $('#docs').innerHTML = o.documents.map((d, i) => `
      <div class="row2 doc">
        <label>Loại giấy tờ<select data-doc-type="${i}">${DOC_TYPES.map(t => `<option ${t === d.type ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
        <label>Ghi chú<div class="row"><input data-doc-note="${i}" value="${esc(d.note)}" placeholder="VD: giữ bản gốc (không ghi số giấy tờ)">
          <button type="button" class="icon-btn" data-doc-rm="${i}" title="Bỏ">×</button></div></label>
      </div>`).join('');
  };
  $('#addDoc').onclick = () => { o.documents.push({ type: 'CCCD', note: 'Giữ bản gốc' }); drawDocs(); };
  $('#docs').addEventListener('input', e => {
    const t = e.target;
    if (t.dataset.docType) o.documents[+t.dataset.docType].type = t.value;
    if (t.dataset.docNote) o.documents[+t.dataset.docNote].note = t.value;
  });
  $('#docs').addEventListener('change', e => { if (e.target.dataset.docType) o.documents[+e.target.dataset.docType].type = e.target.value; });
  $('#docs').addEventListener('click', e => { const b = e.target.closest('[data-doc-rm]'); if (b) { o.documents.splice(+b.dataset.docRm, 1); drawDocs(); } });

  /* ---- sản phẩm + kiểm tra máy trống ---- */
  let avail = {};
  const drawItems = async () => {
    readBasics();
    const valid = o.startAt && o.endAt && o.endAt > o.startAt;
    $('#durInfo').innerHTML = valid ? `Thuê ${durText(o.endAt - o.startAt)}.` : '<span class="err-text">Giờ trả phải sau giờ nhận.</span>';
    avail = valid && o.items.length ? await availability(o.items.map(i => i.productId), o.startAt, o.endAt, o.id) : {};
    for (const it of o.items) {
      const p = pmap[it.productId];
      if (p) { it.pricing = p.pricing; it.name = p.name; it.sku = p.sku; it.compensation = p.compensation || p.buyPrice || 0; }
      it.price = valid ? calcPrice(it.pricing, o.endAt - o.startAt) * it.qty : 0;
    }
    $('#items').innerHTML = o.items.length ? o.items.map((it, i) => {
      const a = avail[it.productId];
      const over = a && it.qty > a.free;
      return `<div class="item">
        <div class="row between"><div><b>${esc(it.name)}</b>
          <div class="muted">${pricingText(it.pricing)}${a ? ` · <span class="${a.free ? 'ok-text' : 'err-text'}">Còn ${a.free}/${a.total} máy</span>` : ''}</div></div>
          <button type="button" class="icon-btn" data-rm="${i}" title="Bỏ">×</button></div>
        <div class="row between">
          <div class="qty"><button type="button" data-dec="${i}">−</button><input data-qty="${i}" value="${it.qty}" inputmode="numeric"><button type="button" data-inc="${i}">+</button></div>
          <b>${money(it.price)}</b></div>
        ${over ? `<div class="err-text">Chỉ còn ${a.free} máy trống trong khoảng thời gian này.</div>` : ''}
        ${(it.accessories || []).length ? `<div class="acc"><div class="muted">Phụ kiện kèm</div>${it.accessories.map((ac, j) => `
          <div class="row between acc-row"><label class="check"><input type="checkbox" data-acc="${i}:${j}" ${ac.checked ? 'checked' : ''}> ${esc(ac.name)}</label>
          <input class="mini" data-accqty="${i}:${j}" value="${ac.qty}" inputmode="numeric"></div>`).join('')}</div>` : ''}
      </div>`;
    }).join('') : '<div class="empty sm">Chưa chọn sản phẩm.</div>';
    drawTotals();
  };

  $('#items').addEventListener('click', e => {
    const t = e.target.closest('button');
    if (!t) return;
    if (t.dataset.rm) { o.items.splice(+t.dataset.rm, 1); drawItems(); }
    if (t.dataset.dec) { const it = o.items[+t.dataset.dec]; it.qty = Math.max(1, it.qty - 1); drawItems(); }
    if (t.dataset.inc) { o.items[+t.dataset.inc].qty++; drawItems(); }
  });
  $('#items').addEventListener('change', e => {
    const t = e.target;
    if (t.dataset.qty) { o.items[+t.dataset.qty].qty = Math.max(1, parseInt(t.value, 10) || 1); drawItems(); }
    if (t.dataset.acc) { const [i, j] = t.dataset.acc.split(':'); o.items[i].accessories[j].checked = t.checked; }
    if (t.dataset.accqty) { const [i, j] = t.dataset.accqty.split(':'); o.items[i].accessories[j].qty = Math.max(0, parseInt(t.value, 10) || 0); }
  });

  $('#addItem').onclick = async () => {
    readBasics();
    if (!products.length) { toast('Chưa có tài sản. Hãy thêm tài sản trước.', 'err'); return; }
    const valid = o.endAt > o.startAt;
    const a = valid ? await availability(products.map(p => p.id), o.startAt, o.endAt, o.id) : {};
    const m = modal(`<h3>Chọn sản phẩm</h3>
      <p class="hint">${valid ? `Số máy còn trống tính cho ${fmtDT(o.startAt)} → ${fmtDT(o.endAt)}.` : 'Chọn thời gian hợp lệ để xem máy còn trống.'}</p>
      <input class="search" id="pq" placeholder="Tìm theo tên">
      <div class="pick-list">${products.map(p => {
        const x = a[p.id];
        const inOrder = o.items.some(i => i.productId === p.id);
        const none = x && x.free === 0;
        return `<label class="pick" data-name="${esc(plain(p.name + ' ' + p.sku))}">
          <input type="checkbox" value="${p.id}" ${inOrder ? 'checked disabled' : ''} ${none && !inOrder ? 'disabled' : ''}>
          <div><b>${esc(p.name)}</b><div class="muted">${x ? `<span class="${x.free ? 'ok-text' : 'err-text'}">Còn ${x.free}/${x.total}</span> · ` : ''}${pricingText(p.pricing)}${inOrder ? ' · đã có trong đơn' : ''}</div></div>
        </label>`;
      }).join('')}</div>
      <div class="row end"><button class="btn" data-close>Đóng</button><button class="btn primary" id="pickOk">Thêm vào đơn</button></div>`);
    $('#pq', m.el).addEventListener('input', e => {
      const kw = plain(e.target.value);
      $$('.pick', m.el).forEach(el => { el.style.display = el.dataset.name.includes(kw) ? '' : 'none'; });
    });
    $('#pickOk', m.el).onclick = () => {
      $$('input[type=checkbox]:checked:not(:disabled)', m.el).forEach(cb => {
        const p = pmap[+cb.value];
        o.items.push({ productId: p.id, qty: 1, accessories: (p.accessories || []).map(ac => ({ ...ac, checked: true })) });
      });
      m.close();
      drawItems();
    };
  };

  /* ---- sự kiện thời gian / khách ---- */
  $('#tStart').addEventListener('change', drawItems);
  $('#tEnd').addEventListener('change', drawItems);
  $$('[data-days]').forEach(b => b.onclick = () => {
    const st = fromInputDT($('#tStart').value);
    if (!st) return;
    $('#tEnd').value = toInputDT(st + Number(b.dataset.days) * DAY);
    drawItems();
  });
  $('#cName').addEventListener('change', () => {
    const c = customers.find(c => c.name === $('#cName').value.trim());
    if (c && c.phone && !$('#cPhone').value) $('#cPhone').value = c.phone;
  });
  $('#cPhone').addEventListener('change', () => {
    const c = customers.find(c => c.phone && c.phone === normPhone($('#cPhone').value));
    if (c && !$('#cName').value.trim()) $('#cName').value = c.name;
  });
  ['#depAmount', '#rentOverride'].forEach(sel => $(sel).addEventListener('input', () => { readBasics(); drawTotals(); }));
  $('#depMethod').addEventListener('change', readBasics);

  /* ---- lưu ---- */
  const pickHold = () => new Promise(resolve => {
    let val = null;
    const m = modal(`<h3>Giữ chỗ cho khách</h3>
      <p>Máy được giữ trong khoảng thời gian dưới đây. Hết hạn mà chưa xác nhận thì đơn tự nhả máy.</p>
      <div class="row">${[[1, '1 giờ'], [24, '24 giờ'], [72, '3 ngày']].map(([h, l]) => `<button class="btn ${h === 24 ? 'primary' : ''}" data-h="${h}">${l}</button>`).join('')}</div>
      <div class="row end"><button class="btn" data-close>Quay lại</button></div>`, { onClose: () => resolve(val) });
    $$('[data-h]', m.el).forEach(b => b.onclick = () => { val = +b.dataset.h; m.close(); });
  });

  const previewConfirm = () => new Promise(resolve => {
    let ok = false;
    const tmp = { ...o, rentTotal: rentTotal() };
    const m = modal(`<h3>Xác nhận đơn</h3>
      <div class="split"><div>${buildInvoice(tmp, s, 'deposit').html}</div>
      <div><p>Sau khi xác nhận, máy được giữ cho khách. Có thể sao chép hoá đơn này gửi khách ở trang chi tiết đơn.</p>
      <div class="row"><button class="btn" data-close>Quay lại</button><button class="btn primary" id="okConfirm">Xác nhận đơn</button></div></div></div>`,
      { wide: true, onClose: () => resolve(ok) });
    $('#okConfirm', m.el).onclick = () => { ok = true; m.close(); };
  });

  const save = async action => {
    await drawItems();
    if (action !== 'draft') {
      if (!(o.endAt > o.startAt)) return toast('Giờ trả phải sau giờ nhận.', 'err');
      if (!o.items.length) return toast('Hãy chọn ít nhất 1 sản phẩm.', 'err');
      const bad = o.items.find(it => (avail[it.productId] ? avail[it.productId].free : 0) < it.qty);
      if (bad) return toast(`${bad.name}: không đủ máy trống trong thời gian này.`, 'err');
    } else if (!o.startAt || !o.endAt) {
      return toast('Hãy chọn thời gian nhận và trả.', 'err');
    }
    let holdUntil = null;
    if (action === 'held') {
      const h = await pickHold();
      if (!h) return;
      holdUntil = Date.now() + h * HOUR;
    }
    if (action === 'confirmed' && !(await previewConfirm())) return;

    o.customerId = await upsertCustomer(o.customerName, o.customerPhone);
    o.status = action;
    o.holdUntil = holdUntil;
    o.rentTotal = rentTotal();
    o.updatedAt = Date.now();
    if (!o.id) {
      o.code = await nextOrderCode();
      o.createdAt = Date.now();
      o.id = await db.orders.add(o);
    } else {
      await db.orders.put(o);
    }
    toast({ draft: 'Đã lưu nháp', held: 'Đã giữ chỗ', confirmed: 'Đã xác nhận đơn' }[action]);
    location.hash = '#/orders/' + o.id;
  };
  $('#btnDraft').onclick = () => save('draft');
  $('#btnHold').onclick = () => save('held');
  $('#btnConfirm').onclick = () => save('confirmed');

  drawDocs();
  drawItems();
}

/* ================= Chi tiết đơn ================= */
async function viewOrderDetail(id) {
  const o = await db.orders.get(+id);
  if (!o) return emptyPage('Không tìm thấy đơn.', '#/orders');
  const s = await getSettings();
  const st = effStatus(o);
  const photos = await db.photos.where('orderId').equals(o.id).toArray();
  const hasFinal = !!o.settlement;
  let invKind = hasFinal ? 'final' : 'deposit';

  const btn = (label, href, cls = '') => `<a class="btn ${cls}" href="${href}">${label}</a>`;
  const actions = [];
  if (['draft', 'held', 'expired'].includes(st)) actions.push(btn('Sửa / chốt đơn', `#/orders/${o.id}/edit`, 'primary'));
  if (st === 'confirmed') {
    actions.push(btn('Giao đồ cho khách', `#/orders/${o.id}/handover`, 'primary'));
    actions.push(btn('Sửa', `#/orders/${o.id}/edit`));
  }
  if (['rented', 'overdue'].includes(st)) actions.push(btn('Nhận lại & thanh toán', `#/orders/${o.id}/settle`, 'primary'));
  if (st === 'returned') actions.push(`<button class="btn primary" id="btnPaid">Đã thu đủ tiền → Hoàn tất</button>`);
  if (['draft', 'held', 'expired', 'confirmed'].includes(st)) actions.push(`<button class="btn danger-outline" id="btnCancel">Huỷ đơn</button>`);
  if (st === 'cancelled') actions.push(`<button class="btn danger-outline" id="btnDelete">Xoá đơn</button>`);
  if (st === 'confirmed' && o.deposit.amount && !o.deposit.received) actions.unshift(`<button class="btn" id="btnDep">Đã nhận cọc</button>`);

  const docs = (o.documents || []).map(d => esc(d.type) + (d.note ? ` (${esc(d.note)})` : '')).join(', ');
  const ho = o.handover, rt = o.ret, se = o.settlement;
  const photoBlock = kind => {
    const list = photos.filter(p => p.kind === kind);
    return list.length ? `<div class="photos">${list.map(p => `<a class="ph" href="${p.dataUrl}" target="_blank"><img src="${p.dataUrl}" alt=""></a>`).join('')}</div>` : '';
  };

  render(`
    <div class="page-head"><div><a class="back" href="#/orders">‹ Đơn thuê</a><h1>${esc(o.code)}</h1></div>${badge(st)}</div>
    <div class="grid2 wide-left">
      <div class="col">
        <section class="card"><h3>Khách & thời gian</h3>
          <dl class="kv">
            <dt>Khách</dt><dd>${o.customerId ? `<a href="#/customers/${o.customerId}">${esc(o.customerName || 'Khách lẻ')}</a>` : esc(o.customerName || 'Khách lẻ')}</dd>
            <dt>Điện thoại</dt><dd>${o.customerPhone ? `<a href="tel:${esc(o.customerPhone)}">${esc(o.customerPhone)}</a>` : '—'}</dd>
            <dt>Nhận đồ</dt><dd>${fmtDT(o.startAt)} ${new Date(o.startAt).getFullYear() !== new Date().getFullYear() ? new Date(o.startAt).getFullYear() : ''}</dd>
            <dt>Trả đồ</dt><dd>${fmtDT(o.endAt)}</dd>
            <dt>Thời gian</dt><dd>${durText(o.endAt - o.startAt)}</dd>
            ${o.status === 'held' ? `<dt>Giữ chỗ đến</dt><dd>${fmtDT(o.holdUntil)}</dd>` : ''}
          </dl>
        </section>
        <section class="card"><h3>Sản phẩm</h3>
          ${o.items.map(it => `<div class="row between line"><div>${esc(it.name)} ×${it.qty}
            <div class="muted">${pricingText(it.pricing)}${(it.accessories || []).filter(a => a.checked).length ? ' · Kèm: ' + it.accessories.filter(a => a.checked).map(a => `${esc(a.name)} ×${a.qty}`).join(', ') : ''}</div></div>
            <div>${money(it.price)}</div></div>`).join('')}
          <div class="row between total-line"><span>Tiền thuê${o.rentOverride ? ' (đã sửa tay)' : ''}</span><b>${money(o.rentTotal)}</b></div>
        </section>
        <section class="card"><h3>Cọc & quy định</h3>
          <dl class="kv">
            <dt>Tiền cọc</dt><dd>${o.deposit.amount ? `${money(o.deposit.amount)} · ${o.deposit.method === 'transfer' ? 'chuyển khoản' : 'tiền mặt'} · ${o.deposit.received ? '<span class="ok-text">đã nhận</span>' : '<span class="err-text">chưa nhận</span>'}` : 'Không cọc tiền'}</dd>
            <dt>Giấy tờ</dt><dd>${docs || '—'}</dd>
            ${o.otherCollateral ? `<dt>Đảm bảo khác</dt><dd>${esc(o.otherCollateral)}</dd>` : ''}
            ${o.note ? `<dt>Ghi chú</dt><dd>${esc(o.note)}</dd>` : ''}
          </dl>
        </section>
        ${ho ? `<section class="card"><h3>Giao đồ · ${fmtDT(ho.at)}</h3>
          ${ho.items.map((x, i) => `<div>${esc(o.items[i] ? o.items[i].name : '')}: ${x.damaged ? `<span class="warn-text">có vết/hỏng sẵn – ${esc(x.note)}</span>` : 'bình thường'}</div>`).join('')}
          ${ho.accessories && ho.accessories.length ? `<div class="muted">Phụ kiện: ${ho.accessories.map(a => `${esc(a.name)} ×${a.qty}`).join(', ')}</div>` : ''}
          ${ho.note ? `<div class="muted">Ghi chú: ${esc(ho.note)}</div>` : ''}
          ${photoBlock('out')}</section>` : ''}
        ${rt ? `<section class="card"><h3>Nhận lại · ${fmtDT(rt.at)}</h3>
          ${rt.items.map((x, i) => `<div>${esc(o.items[i] ? o.items[i].name : '')}: ${x.lost ? `<span class="err-text">mất ${x.lost}</span> ` : ''}${x.damaged ? `<span class="warn-text">hỏng ${x.damaged}</span> ` : ''}${x.newDamage ? `<span class="warn-text">có vết/hỏng mới${x.note ? ': ' + esc(x.note) : ''}</span>` : ''}${!x.lost && !x.damaged && !x.newDamage ? 'đủ, bình thường' : ''}</div>`).join('')}
          ${rt.accessories && rt.accessories.some(a => a.returned < a.given) ? `<div class="err-text">Thiếu phụ kiện: ${rt.accessories.filter(a => a.returned < a.given).map(a => `${esc(a.name)} ×${a.given - a.returned}`).join(', ')}</div>` : ''}
          ${rt.note ? `<div class="muted">Ghi chú: ${esc(rt.note)}</div>` : ''}
          ${photoBlock('in')}</section>` : ''}
        ${se ? `<section class="card"><h3>Thanh toán</h3>
          <dl class="kv">
            <dt>Tiền thuê</dt><dd>${money(o.rentTotal)}</dd>
            <dt>Phụ phí</dt><dd>${money(se.chargesTotal)}</dd>
            <dt>Trừ cọc</dt><dd>${money(se.depositUsed)}</dd>
            <dt>${se.due >= 0 ? 'Khách trả thêm' : 'Hoàn lại khách'}</dt><dd><b>${money(Math.abs(se.due))}</b></dd>
            ${se.tip ? `<dt>Tiền tip</dt><dd>${money(se.tip)}</dd>` : ''}
            <dt>Trạng thái</dt><dd>${se.paid ? '<span class="ok-text">Đã thanh toán xong</span>' : '<span class="err-text">Chưa thu/hoàn xong</span>'}</dd>
          </dl></section>` : ''}
        <div class="row actions">${actions.join('')}</div>
      </div>
      <div class="col">
        ${hasFinal ? `<div class="seg full"><a href="javascript:void 0" data-inv="deposit">Hoá đơn cọc</a><a href="javascript:void 0" class="on" data-inv="final">Hoá đơn thanh toán</a></div>` : ''}
        <div id="inv">${buildInvoice(o, s, invKind).html}</div>
        <div class="row"><button class="btn primary grow" id="btnCopy">Sao chép hoá đơn</button><button class="btn" id="btnPrint">In</button></div>
        ${s.bankAccount ? '' : '<div class="hint">Nhập tài khoản ngân hàng ở <a href="#/settings">Cài đặt</a> để hoá đơn có thông tin chuyển khoản.</div>'}
      </div>
    </div>`);

  $$('[data-inv]').forEach(a => a.onclick = () => {
    invKind = a.dataset.inv;
    $$('[data-inv]').forEach(x => x.classList.toggle('on', x === a));
    $('#inv').innerHTML = buildInvoice(o, s, invKind).html;
  });
  $('#btnCopy').onclick = () => copyText(buildInvoice(o, s, invKind).text);
  $('#btnPrint').onclick = () => window.print();

  const upd = async (patch, msg) => { await db.orders.update(o.id, { ...patch, updatedAt: Date.now() }); toast(msg); viewOrderDetail(o.id); };
  const c = $('#btnCancel');
  if (c) c.onclick = async () => { if (await confirmBox(`Huỷ đơn ${o.code}? Máy sẽ được nhả cho đơn khác.`, { okText: 'Huỷ đơn', danger: true })) upd({ status: 'cancelled', cancelledAt: Date.now() }, 'Đã huỷ đơn'); };
  const d = $('#btnDelete');
  if (d) d.onclick = async () => {
    if (!(await confirmBox(`Xoá hẳn đơn ${o.code} và ảnh của đơn? Không khôi phục được.`, { okText: 'Xoá hẳn', danger: true }))) return;
    await db.transaction('rw', db.orders, db.photos, async () => { await db.photos.where('orderId').equals(o.id).delete(); await db.orders.delete(o.id); });
    toast('Đã xoá đơn'); location.hash = '#/orders';
  };
  const dep = $('#btnDep');
  if (dep) dep.onclick = () => upd({ deposit: { ...o.deposit, received: true, receivedAt: Date.now() } }, 'Đã ghi nhận tiền cọc');
  const paid = $('#btnPaid');
  if (paid) paid.onclick = async () => {
    if (await confirmBox(`Xác nhận đã ${o.settlement.due >= 0 ? 'thu' : 'hoàn'} ${money(Math.abs(o.settlement.due))} và hoàn tất đơn?`, { okText: 'Hoàn tất' })) {
      upd({ status: 'completed', settlement: { ...o.settlement, paid: true, paidAt: Date.now() } }, 'Đơn đã hoàn tất');
    }
  };
}

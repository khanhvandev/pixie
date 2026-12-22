'use strict';
/* Đơn thuê: danh sách, tạo/sửa, chi tiết */

/* ================= Danh sách ================= */
async function viewOrders(_, q) {
  const now = Date.now();
  const all = (await db.orders.toArray()).sort((a, b) => b.startAt - a.startAt || b.createdAt - a.createdAt);
  const filter = q.status || 'all';
  const filters = [['all', 'Mọi trạng thái'], ['todo', 'Cần xử lý'], ...Object.entries(STATUS).filter(([k]) => !['confirmed', 'held', 'expired'].includes(k)).map(([k, v]) => [k, v.label])];

  render(`
    <div class="page-head"><h1>Đơn thuê</h1></div>
    <div class="toolbar">
      <input class="search grow" id="q" placeholder="Tìm theo mã đơn, tên khách, số điện thoại, tên máy" value="${esc(q.q || '')}">
      <select id="st">${filters.map(([k, l]) => `<option value="${k}" ${k === filter ? 'selected' : ''}>${l}</option>`).join('')}</select>
    </div>
    <div class="card no-pad scroll-x"><table class="table m-cards orders-table">
      <colgroup><col class="c-code"><col class="c-name"><col class="c-unit"><col class="c-time"><col class="c-days"><col class="c-money"><col class="c-st"><col class="c-note"></colgroup>
      <thead><tr><th>Mã đơn</th><th>Họ và tên</th><th>Máy</th><th>Lấy máy → Trả máy</th><th class="num">Ngày</th><th class="num">Tổng tiền</th><th>Trạng thái</th><th>Note</th></tr></thead>
      <tbody id="rows"></tbody></table></div>
    <div class="pager" id="pager"></div>`);

  let page = Math.max(1, +q.page || 1), size = pageSize('orders');
  const draw = (keepPage) => {
    if (!keepPage) page = 1;
    const kw = plain($('#q').value.trim());
    const st = $('#st').value;
    const rows = all.filter(o => {
      const es = dispStatus(o, now);
      if (st === 'todo') {
        const pickupDue = o.status === 'confirmed' && o.startAt < addDays(startOfDay(now), 1);
        if (!(['overdue', 'expired', 'returned'].includes(es) || pickupDue)) return false;
      } else if (st !== 'all' && es !== st) return false;
      if (!kw) return true;
      return plain([o.code, o.customerName, o.customerPhone, itemsText(o), o.note].join(' ')).includes(kw);
    });
    const pages = Math.max(1, Math.ceil(rows.length / size));
    page = Math.min(page, pages);
    rememberPage(page);
    drawPager($('#pager'), { total: rows.length, page, size, key: 'orders' }, (p, n) => { page = p; size = n; draw(true); window.scrollTo(0, 0); });
    $('#rows').innerHTML = rows.length ? rows.slice((page - 1) * size, page * size).map(o => `
      <tr data-href="#/orders/${o.id}">
        <td><b>${esc(o.code)}</b></td>
        <td class="ell" title="${esc(o.customerName || '')}">${esc(o.customerName || 'Khách lẻ')}<div class="muted">${esc(o.customerPhone || '')}</div></td>
        <td class="ell" title="${esc(itemsText(o))}">${esc(itemsText(o))}</td>
        <td class="nowrap">${rangeText(o.startAt, o.endAt, now)}</td>
        <td class="num">${o.days ? String(o.days).replace('.', ',') : '—'}</td>
        <td class="num">${money(o.status === 'cancelled' ? (o.cancelKeep || 0) : o.rentTotal)}</td>
        <td>${badge(dispStatus(o, now))}</td>
        <td class="note-cell">${esc(o.note || '')}</td>
      </tr>`).join('') : `<tr><td colspan="8" class="empty">${all.length ? 'Không có đơn phù hợp.' : 'Chưa có đơn thuê. <a href="#/orders/new">Tạo đơn đầu tiên</a>.'}</td></tr>`;
  };
  $('#q').addEventListener('input', () => draw());
  $('#st').addEventListener('change', () => draw());
  $('#rows').addEventListener('click', e => { const tr = e.target.closest('tr[data-href]'); if (tr && !e.target.closest('a')) location.hash = tr.dataset.href; });
  draw(true);
}

/** "24/12 09:00 → 21:00" nếu trong cùng ngày, "24/12 09:00 → 26/12 21:00" nếu khác ngày; thêm năm nếu khác năm nay */
function rangeText(s, e, now = Date.now()) {
  const y = new Date(s).getFullYear() !== new Date(now).getFullYear() ? `<small class="muted"> ${new Date(s).getFullYear()}</small>` : '';
  return startOfDay(s) === startOfDay(e)
    ? `${fmtDT(s)} → ${fmtTime(e)}${y}`
    : `${fmtDT(s)} → ${fmtDT(e)}${y}`;
}

/* ================= Tạo / sửa đơn ================= */
const COLLATERALS = ['Laptop', 'iPad', 'MacBook', 'Điện thoại', 'Xe máy', 'Vàng'];

async function viewOrderForm(id, q = {}) {
  const s = await getSettings();
  let o;
  if (id) {
    o = await db.orders.get(id);
    if (!o) return emptyPage('Không tìm thấy đơn.', '#/orders');
    o.bookingDeposit = o.bookingDeposit || { amount: 0, received: false };
    o.daysManual = o.daysManual ?? (o.days != null && o.days !== billingDays(o.endAt - o.startAt));
  } else {
    const w = rentWindow(startOfDay(Date.now()) + DAY, 1, s);
    o = {
      status: 'new', customerName: '', customerPhone: '', startAt: w.startAt, endAt: w.endAt, days: 1, daysManual: false,
      items: [], bookingDeposit: { amount: 0, received: false }, deposit: { amount: 0, method: 'cash', received: false }, documents: [],
      otherCollateral: '', rules: s.rules, note: '', rentOverride: null,
    };
    if (q.d && fromInputDate(q.d)) {
      const d0 = fromInputDate(q.d);
      if (d0 > Date.now() - DAY) { const w = rentWindow(d0, 1, s); o.startAt = w.startAt; o.endAt = w.endAt; }
    }
    if (q.unit) {
      const u = await db.units.get(q.unit);
      const p = u && await db.products.get(u.productId);
      if (u && p && u.status === 'available') o.items.push({ productId: p.id, unitId: u.id, qty: 1, accessories: (p.accessories || []).map(ac => ({ ...ac, checked: true })) });
    }
    if (q.customer) {
      const c = await db.customers.get(q.customer);
      if (c) { o.customerName = c.name; o.customerPhone = c.phone || ''; }
    }
  }
  // Đơn đã giao máy / đã xong / đã huỷ: sửa thông tin nhưng giữ nguyên trạng thái, không tự đổi máy
  const locked = !!id && !['draft', 'held', 'confirmed'].includes(o.status);
  const origStart = o.startAt, origEnd = o.endAt;
  const products = await db.products.toArray();
  const pmap = Object.fromEntries(products.map(p => [p.id, p]));
  const allUnits = await db.units.toArray();
  const rentable = pid => allUnits.filter(u => u.productId === pid && u.status === 'available').sort((a, b) => unitLabel(a).localeCompare(unitLabel(b), 'vi'));
  const customers = await db.customers.toArray();
  const rentableFor = it => {
    const list = locked ? allUnits.filter(u => u.productId === it.productId && (u.status === 'available' || u.id === it.unitId || u.status === 'sold')) : rentable(it.productId);
    return list.sort((a, b) => unitLabel(a).localeCompare(unitLabel(b), 'vi'));
  };

  render(`
    <div class="page-head"><div>
      ${id ? `<a class="back" href="#/orders/${id}">${esc(o.code)}</a>` : (b => `<a class="back" href="${b.href}">${esc(b.label)}</a>`)(backTarget('new', '#/orders/new', '#/orders'))}
      <h1>${id ? 'Sửa đơn ' + esc(o.code) : 'Tạo đơn thuê'}</h1></div>${id ? badge(dispStatus(o)) : ''}</div>
    <div class="grid2 of">
      <div class="col">
        <section class="card">
          <div class="row2">
            <input id="cName" list="custList" value="${esc(o.customerName)}" autocomplete="off" placeholder="Tên khách *" aria-label="Tên khách (bắt buộc)" required>
            <input id="cPhone" type="tel" value="${esc(o.customerPhone)}" placeholder="Số điện thoại" aria-label="Số điện thoại">
          </div>
          <datalist id="custList">${customers.map(c => `<option value="${esc(c.name)}">${esc(c.phone || '')}</option>`).join('')}</datalist>
          <div id="blWarn"></div>
        </section>
        <section class="card">
          <label class="fl rent-day"><span>Ngày thuê</span><input id="rentDay" type="date" value="${toInputDate(rentDayOf(o.startAt, s))}" aria-label="Ngày thuê"></label>
          <div class="hint rent-hint">${s.earlyPickup ? `Lấy từ ${esc(s.pickupAt)} tối hôm trước` : `Lấy ${esc(s.pickupAt)}`} · trả ${esc(s.returnAt)} ngày cuối · <a href="#/settings/shop">đổi giờ</a></div>
          <div class="row2">
            <label class="fl"><span>Lấy</span><input id="tStart" type="datetime-local" step="1800" value="${toInputDT(o.startAt)}"></label>
            <label class="fl"><span>Trả</span><input id="tEnd" type="datetime-local" step="1800" value="${toInputDT(o.endAt)}"></label>
          </div>
          <div class="row between of-days">
            <div class="chips">${(s.shifts || []).map((sh, i) => `<button type="button" class="chip chip-shift" data-shift="${i}" title="${esc(sh.from)}–${esc(sh.to)}">${esc(sh.name)} <small>${esc(shortHM(sh.from))}–${esc(shortHM(sh.to))}</small></button>`).join('')}
              ${[[1, '1 ngày'], [2, '2 ngày'], [3, '3 ngày'], [7, '1 tuần']]
              .map(([d, l]) => `<button type="button" class="chip" data-days="${d}">${l}</button>`).join('')}</div>
            <label class="fl sm" title="Số ngày tính tiền (bước 0,5)"><span>Tính</span><input id="days" type="number" min="0.5" step="0.5" value="${o.days ?? ''}"><span>ngày</span></label>
          </div>
          <div id="durInfo"></div>
        </section>
        <section class="card">
          <textarea id="note" rows="2" placeholder="Ghi chú (chỉ shop thấy)" aria-label="Ghi chú">${esc(o.note)}</textarea>
          <details class="of-more"><summary>Quy định thuê in trên hoá đơn</summary>
            <textarea id="rules" rows="3" aria-label="Quy định thuê">${esc(o.rules)}</textarea></details>
        </section>
      </div>
      <div class="col">
        <section class="card">
          <div id="items"></div>
          <div class="row between mt">
            <button type="button" class="btn sm" id="addItem">+ Thêm máy</button>
            <a href="javascript:void 0" class="small-link" id="toggleOverride">${o.rentOverride ? '' : 'Sửa giá'}</a>
          </div>
          <label class="fl mt ${o.rentOverride ? '' : 'hidden'}" id="overrideRow"><span>Giá riêng</span><input id="rentOverride" data-money inputmode="numeric" value="${fmtMoneyInput(o.rentOverride)}" placeholder="Tự tính"></label>
        </section>
        <section class="card of-dep">
          <div class="dep-row"><span class="dep-l">Cọc giữ lịch</span>
            <input id="bdAmount" data-money inputmode="numeric" value="${fmtMoneyInput(o.bookingDeposit.amount)}" placeholder="0">
            <label class="check"><input type="checkbox" id="bdReceived" ${o.bookingDeposit.received ? 'checked' : ''}> Đã nhận</label></div>
          <div class="dep-row"><span class="dep-l">Cọc lấy máy</span>
            <input id="depAmount" data-money inputmode="numeric" value="${fmtMoneyInput(o.deposit.amount)}" placeholder="0">
            <label class="check"><input type="checkbox" id="depReceived" ${o.deposit.received ? 'checked' : ''}> Đã nhận</label></div>
          <div class="dep-row"><span class="dep-l"></span>
            <div class="seg sm" id="depMethodSeg"><a href="javascript:void 0" data-m="cash">Tiền mặt</a><a href="javascript:void 0" data-m="transfer">Chuyển khoản</a></div>
            <input type="hidden" id="depMethod" value="${o.deposit.method || 'cash'}"></div>
          <div class="dep-sub">Giữ đồ / giấy tờ</div>
          <div class="chips" id="colChips"></div>
          <input id="otherCol" class="mt-s" value="" placeholder="Khác…" aria-label="Đồ cọc khác">
        </section>
      </div>
    </div>
    <div class="footer-bar">
      <div id="totals"></div>
      <div class="row">${locked ? `
        <a class="btn" href="#/orders/${encodeURIComponent(o.id)}">Huỷ bỏ</a>
        <button class="btn primary" id="btnSaveLocked">Lưu thay đổi</button>` : `
        <button class="btn" id="btnDraft">Lưu nháp</button>
        <button class="btn primary" id="btnConfirm">Đặt lịch</button>`}
      </div>
    </div>`);

  const drawMethod = () => $$('#depMethodSeg [data-m]').forEach(x => x.classList.toggle('on', x.dataset.m === $('#depMethod').value));
  $$('#depMethodSeg [data-m]').forEach(x => x.onclick = () => { $('#depMethod').value = x.dataset.m; drawMethod(); readBasics(); drawTotals(); });
  drawMethod();
  $('#toggleOverride').onclick = () => { $('#overrideRow').classList.remove('hidden'); $('#toggleOverride').textContent = ''; $('#rentOverride').focus(); };

  /* ---- đọc dữ liệu từ form ---- */
  const readBasics = () => {
    o.customerName = $('#cName').value.trim();
    o.customerPhone = normPhone($('#cPhone').value);
    o.startAt = fromInputDT($('#tStart').value);
    o.endAt = fromInputDT($('#tEnd').value);
    if (!o.daysManual && o.startAt && o.endAt > o.startAt) { o.days = billingDays(o.endAt - o.startAt); $('#days').value = o.days; }
    else o.days = Math.max(0.5, Math.round((parseFloat(String($('#days').value).replace(',', '.')) || 0) * 2) / 2);
    o.rules = $('#rules').value;
    o.note = $('#note').value;
    o.bookingDeposit = { ...o.bookingDeposit, amount: parseMoney($('#bdAmount').value), received: $('#bdReceived').checked };
    o.deposit = { ...o.deposit, amount: parseMoney($('#depAmount').value), method: $('#depMethod').value, received: $('#depReceived').checked };
    o.otherCollateral = [...(typeof cols !== 'undefined' ? cols : []), ...$('#otherCol').value.split(',').map(x => x.trim()).filter(Boolean)].join(', ');
    o.rentOverride = parseMoney($('#rentOverride').value) || null;
  };
  const sumItems = () => o.items.reduce((a, it) => a + (it.price || 0), 0);
  const rentTotal = () => o.rentOverride || sumItems();
  const drawTotals = () => {
    const bd = o.bookingDeposit.received ? o.bookingDeposit.amount : 0;
    $('#totals').innerHTML = `<span class="muted">${daysText(o.days)}</span> <b class="tot">${money(rentTotal())}</b>${bd ? ` <span class="muted">· đã cọc ${moneyShort(bd)}</span>` : ''}`;
    $('#rentOverride').placeholder = money(sumItems());
  };

  /* ---- blacklist ---- */
  let bl = { byPhone: [], byName: [] };
  const checkBl = async () => { readBasics(); bl = await blacklistCheck(o.customerName, o.customerPhone); $('#blWarn').innerHTML = blacklistWarn(bl); };

  /* ---- giữ đồ / giấy tờ: bấm để bật/tắt ---- */
  const DOC_CHIPS = ['CCCD', 'Bằng lái xe'];
  let cols = (o.otherCollateral || '').split(',').map(x => x.trim()).filter(Boolean);
  const extra = cols.filter(c => !COLLATERALS.includes(c));
  cols = cols.filter(c => COLLATERALS.includes(c));
  $('#otherCol').value = extra.join(', ');
  const drawCols = () => {
    const docOn = t => o.documents.some(d => d.type === t);
    $('#colChips').innerHTML = DOC_CHIPS.map(t => `<button type="button" class="chip ${docOn(t) ? 'on' : ''}" data-doc="${t}">${t}</button>`).join('')
      + COLLATERALS.map(c => `<button type="button" class="chip ${cols.includes(c) ? 'on' : ''}" data-col="${c}">${c}</button>`).join('');
  };
  $('#colChips').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.doc) {
      const i = o.documents.findIndex(d => d.type === b.dataset.doc);
      if (i >= 0) o.documents.splice(i, 1); else o.documents.push({ type: b.dataset.doc, note: 'Giữ bản gốc' });
    } else {
      cols = cols.includes(b.dataset.col) ? cols.filter(c => c !== b.dataset.col) : [...cols, b.dataset.col];
    }
    drawCols(); readBasics(); drawTotals();
  });
  const drawDocs = drawCols;

  /* ---- máy thuê + kiểm tra máy trống ---- */
  let busy = new Map();
  const drawItems = async () => {
    readBasics();
    const valid = o.startAt && o.endAt && o.endAt > o.startAt;
    $('#durInfo').innerHTML = !valid ? '<div class="err-text mt-s">Giờ trả phải sau giờ lấy.</div>'
      : o.daysManual && o.days !== billingDays(o.endAt - o.startAt) ? `<div class="hint mt-s">Giữ máy ${durText(o.endAt - o.startAt)}, tính ${daysText(o.days)} · <a href="javascript:void 0" id="daysAuto">tính tự động</a></div>` : '';
    if ($('#daysAuto')) $('#daysAuto').onclick = () => { o.daysManual = false; drawItems(); };
    busy = valid ? await busyUnits(o.startAt, o.endAt, o.id) : new Map();
    // tự gán máy trống cho dòng chưa có máy / máy đã bận
    const taken = new Set();
    for (const it of o.items) {
      const p = pmap[it.productId];
      if (p) { it.pricing = p.pricing; it.name = p.name; it.sku = p.sku; it.compensation = p.compensation || p.buyPrice || 0; }
      const units = rentableFor(it);
      if (units.length && (!it.unitId || (!locked && busy.has(it.unitId)) || taken.has(it.unitId) || !units.some(u => u.id === it.unitId))) {
        const free = units.find(u => !busy.has(u.id) && !taken.has(u.id));
        if (free) it.unitId = free.id;
      }
      if (it.unitId) { taken.add(it.unitId); it.unitLabel = unitLabel(allUnits.find(u => u.id === it.unitId)); }
      it.qty = it.qty || 1;
      it.unitPrice = it.pricing && it.pricing.mode === 'days' ? tierPerDay(it.pricing, Math.max(1, Math.ceil(o.days))) : 0;
      it.price = valid ? (it.pricing && it.pricing.mode === 'days' ? calcPriceDays(it.pricing, o.days) : calcPrice(it.pricing, o.endAt - o.startAt)) * it.qty : 0;
    }
    $('#items').innerHTML = o.items.length ? o.items.map((it, i) => {
      const units = rentableFor(it);
      const conflict = !locked && it.unitId && busy.get(it.unitId);
      const used = new Set(o.items.filter((x, k) => k !== i).map(x => x.unitId));
      return `<div class="item-row">
        ${units.length ? `<select class="unit-sel" data-unit-of="${i}" title="${esc(pricingText(it.pricing))}">${units.map(u => {
          const b = busy.get(u.id);
          return `<option value="${u.id}" ${u.id === it.unitId ? 'selected' : ''} ${(!locked && b || used.has(u.id)) && u.id !== it.unitId ? 'disabled' : ''}>${esc(unitLabel(u))}${b ? ` – bận (${esc(b.code)})` : used.has(u.id) ? ' – đã chọn' : ''}</option>`;
        }).join('')}</select>` : `<span class="err-text">${esc(it.name)}: không còn máy</span>`}
        <span class="item-price">${money(it.price)}</span>
        <button type="button" class="icon-btn" data-rm="${i}" title="Bỏ máy này">×</button>
      </div>
      ${conflict ? `<div class="err-text">${esc(it.unitLabel)} đã có đơn ${esc(conflict.code)}. Chọn máy khác.</div>` : ''}`;
    }).join('') : '';
    drawTotals();
  };

  $('#items').addEventListener('click', e => {
    const t = e.target.closest('button');
    if (t && t.dataset.rm) { o.items.splice(+t.dataset.rm, 1); drawItems(); }
  });
  $('#items').addEventListener('change', e => {
    const t = e.target;
    if (t.dataset.unitOf) { o.items[+t.dataset.unitOf].unitId = t.value; drawItems(); }
    if (t.dataset.acc) { const [i, j] = t.dataset.acc.split(':'); o.items[i].accessories[j].checked = t.checked; }
    if (t.dataset.accqty) { const [i, j] = t.dataset.accqty.split(':'); o.items[i].accessories[j].qty = Math.max(0, parseInt(t.value, 10) || 0); }
  });

  $('#addItem').onclick = async () => {
    readBasics();
    if (!products.length) { toast('Chưa có tài sản. Hãy thêm tài sản trước.', 'err'); return; }
    const valid = o.endAt > o.startAt;
    const b = valid ? await busyUnits(o.startAt, o.endAt, o.id) : new Map();
    const chosen = new Set(o.items.map(i => i.unitId));
    const list = products.filter(p => rentable(p.id).length);
    const m = modal(`<h3>Chọn máy</h3>
      <p class="hint">${valid ? `Máy trống cho ${fmtDT(o.startAt)} → ${fmtDT(o.endAt)}.` : 'Chọn thời gian hợp lệ để xem máy trống.'}</p>
      <div class="pick-list">${list.map(p => rentable(p.id).map(u => {
        const bz = b.get(u.id), dis = bz || chosen.has(u.id);
        return `<label class="pick"><input type="checkbox" value="${u.id}" data-pid="${p.id}" ${dis ? 'disabled' : ''}>
          <div><b>${esc(unitLabel(u))}</b><div class="muted">${esc(p.name)} · ${dis ? `<span class="err-text">${bz ? 'bận – ' + esc(bz.code) + ' ' + esc(bz.customerName || '') : 'đã có trong đơn'}</span>` : '<span class="ok-text">trống</span>'} · ${pricingText(p.pricing)}</div></div></label>`;
      }).join('')).join('')}</div>
      <div class="row end"><button class="btn" data-close>Đóng</button><button class="btn primary" id="pickOk">Thêm vào đơn</button></div>`);
    $('#pickOk', m.el).onclick = () => {
      $$('input[type=checkbox]:checked:not(:disabled)', m.el).forEach(cb => {
        const p = pmap[cb.dataset.pid];
        o.items.push({ productId: p.id, unitId: cb.value, qty: 1, accessories: (p.accessories || []).map(ac => ({ ...ac, checked: true })) });
      });
      m.close();
      drawItems();
    };
  };

  /* ---- sự kiện thời gian / khách ---- */
  $('#tStart').addEventListener('change', drawItems);
  $('#tEnd').addEventListener('change', drawItems);
  $('#days').addEventListener('change', () => { o.daysManual = true; drawItems(); });
  // Ngày thuê + số ngày → tự điền giờ lấy/trả theo giờ mặc định của shop
  let chosenDays = billingDays(o.endAt - o.startAt) || 1;
  const applyRentDay = () => {
    const day = fromInputDate($('#rentDay').value);
    if (!day) return;
    const w = rentWindow(day, Math.max(1, chosenDays), s);
    $('#tStart').value = toInputDT(w.startAt);
    $('#tEnd').value = toInputDT(w.endAt);
    o.daysManual = false;
    drawItems();
  };
  $('#rentDay').addEventListener('change', applyRentDay);
  $('#tStart').addEventListener('change', () => { const st = fromInputDT($('#tStart').value); if (st) $('#rentDay').value = toInputDate(rentDayOf(st, s)); });
  // Ca thuê: lấy/trả trong ngày thuê, tính 0,5 ngày
  $$('[data-shift]').forEach(b => b.onclick = () => {
    const sh = s.shifts[+b.dataset.shift];
    const rd = fromInputDate($('#rentDay').value) || startOfDay(fromInputDT($('#tStart').value) || Date.now());
    const st = rd + hm(sh.from, '06:00');
    $('#tStart').value = toInputDT(st); $('#tEnd').value = toInputDT(rd + hm(sh.to, '12:00'));
    $('#rentDay').value = toInputDate(rd);
    o.daysManual = true; $('#days').value = 0.5;
    drawItems();
  });
  $$('[data-days]').forEach(b => b.onclick = () => {
    const d = Number(b.dataset.days);
    const rd = fromInputDate($('#rentDay').value);
    if (d === 0.5 && rd) {   // 6 tiếng: trong ngày thuê, trả đúng giờ trả mặc định
      const end = rd + hm(s.returnAt, '22:00');
      $('#tStart').value = toInputDT(end - HALF_DAY_HOURS * HOUR); $('#tEnd').value = toInputDT(end);
      o.daysManual = true; $('#days').value = d; drawItems();
      return;
    }
    if (d >= 1 && $('#rentDay').value) {
      chosenDays = d; applyRentDay();
      o.daysManual = true; $('#days').value = d; drawItems();
      return;
    }
    const st = fromInputDT($('#tStart').value);
    if (!st) return;
    $('#tEnd').value = toInputDT(st + (d === 0.5 ? HALF_DAY_HOURS * HOUR : d * DAY));
    o.daysManual = true; $('#days').value = d;
    drawItems();
  });
  $('#cName').addEventListener('change', () => {
    const c = customers.find(c => c.name === $('#cName').value.trim());
    if (c && c.phone && !$('#cPhone').value) $('#cPhone').value = c.phone;
    checkBl();
  });
  $('#cPhone').addEventListener('change', () => {
    const c = customers.find(c => c.phone && c.phone === normPhone($('#cPhone').value));
    if (c && !$('#cName').value.trim()) $('#cName').value = c.name;
    checkBl();
  });
  ['#depAmount', '#rentOverride', '#bdAmount'].forEach(sel => $(sel).addEventListener('input', () => { readBasics(); drawTotals(); }));
  ['#bdReceived', '#depReceived'].forEach(sel => $(sel).addEventListener('change', () => { readBasics(); drawTotals(); }));

  /* ---- lưu ---- */
  const previewConfirm = () => new Promise(resolve => {
    let ok = false;
    const tmp = { ...o, rentTotal: rentTotal() };
    const m = modal(`<h3>Đặt lịch cho khách</h3>
      <div class="split"><div>${buildInvoice(tmp, s, 'deposit').html}</div>
      <div><p>Sau khi đặt lịch, máy được giữ cho khách. Có thể sao chép hoá đơn này gửi khách ở trang chi tiết đơn.</p>
      <div class="row"><button class="btn" data-close>Quay lại</button><button class="btn primary" id="okConfirm">Đặt lịch</button></div></div></div>`,
      { wide: true, onClose: () => resolve(ok) });
    $('#okConfirm', m.el).onclick = () => { ok = true; m.close(); };
  });

  $('#cName').addEventListener('input', e => e.target.classList.remove('invalid'));
  const save = async action => {
    await drawItems();
    const nameEl = $('#cName');
    if (!nameEl.value.trim()) { nameEl.classList.add('invalid'); nameEl.focus(); return toast('Chưa nhập tên khách.', 'err'); }
    if (action !== 'draft') {
      if (!(o.endAt > o.startAt)) return toast('Giờ trả phải sau giờ lấy.', 'err');
      if (!o.items.length) return toast('Chưa chọn máy.', 'err');
      const bad = o.items.find(it => !it.unitId || busy.has(it.unitId));
      if (bad) return toast(`${bad.name} đã kín lịch.`, 'err');
    } else if (!o.startAt || !o.endAt) {
      return toast('Hãy chọn thời gian lấy và trả.', 'err');
    }
    await checkBl();
    if (bl.byPhone.length && !(await confirmBox(`SĐT này nằm trong Blacklist (${BL_LEVEL[bl.byPhone[0].level] || 'Chú ý'}: ${bl.byPhone[0].name || ''}). Vẫn lưu đơn?`, { okText: 'Vẫn lưu', danger: true }))) return;
    if (action === 'confirmed' && !(await previewConfirm())) return;

    o.customerId = await upsertCustomer(o.customerName, o.customerPhone);
    o.status = action;
    o.holdUntil = null;
    o.rentTotal = rentTotal();
    o.rentDate = null; o.rentDate = rentDay(o);
    if (o.bookingDeposit.received && !o.bookingDeposit.at) o.bookingDeposit.at = Date.now();
    o.updatedAt = Date.now();
    if (!o.id) {
      o.code = await nextOrderCode();
      o.createdAt = Date.now();
      o.id = await db.orders.add(o);
    } else {
      await db.orders.put(o);
    }
    toast({ draft: 'Đã lưu nháp', confirmed: 'Đã đặt lịch' }[action]);
    location.hash = '#/orders/' + o.id + (action === 'confirmed' ? '?created=1' : '');
  };
  if (locked) {
    $('#btnSaveLocked').onclick = async () => {
      await drawItems();
      if (!(o.endAt > o.startAt)) return toast('Giờ trả phải sau giờ lấy.', 'err');
      if (!o.items.length) return toast('Đơn phải có ít nhất 1 máy.', 'err');
      if (o.status === 'rented' || o.status === 'overdue') {
        const clash = o.items.find(it => it.unitId && busy.has(it.unitId));
        if (clash && !(await confirmBox(`${clash.unitLabel || clash.name} trùng lịch với đơn ${busy.get(clash.unitId).code}. Vẫn lưu?`, { okText: 'Vẫn lưu' }))) return;
      }
      o.customerId = await upsertCustomer(o.customerName, o.customerPhone);
      o.rentTotal = rentTotal();
      o.rentDate = null; o.rentDate = rentDay(o);
      // giờ thực tế giao / nhận lại đi theo giờ vừa sửa
      if (o.handover && o.startAt !== origStart) o.handover.at = o.startAt;
      if (o.ret && o.endAt !== origEnd) o.ret.at = o.endAt;
      // tính lại thanh toán theo tiền thuê mới
      if (o.settlement) {
        const st = o.settlement;
        st.bookingUsed = o.bookingDeposit && o.bookingDeposit.received ? (o.bookingDeposit.amount || 0) : 0;
        st.due = o.rentTotal + (st.chargesTotal || 0) - st.bookingUsed - (st.depositUsed || 0);
        st.revenue = o.rentTotal + (st.chargesTotal || 0) + (st.tip || 0);
      }
      o.updatedAt = Date.now();
      await db.orders.put(o);
      toast('Đã lưu thay đổi');
      location.hash = '#/orders/' + encodeURIComponent(o.id);
    };
  } else {
    $('#btnDraft').onclick = () => save('draft');
    $('#btnConfirm').onclick = () => save('confirmed');
  }

  drawDocs();
  drawItems();
  checkBl();
}

/* ================= Chi tiết đơn ================= */
async function viewOrderDetail(id, q = {}) {
  const o = await db.orders.get(id);
  if (!o) return emptyPage('Không tìm thấy đơn.', '#/orders');
  const back = backTarget('order:' + id, '#/orders/' + id, '#/orders');
  const s = await getSettings();
  const st = effStatus(o);
  const photos = await db.photos.where('orderId').equals(o.id).toArray();
  const hasFinal = !!o.settlement;
  let invKind = hasFinal ? 'final' : 'deposit';

  const btn = (label, href, cls = '') => `<a class="btn ${cls}" href="${href}">${label}</a>`;
  const actions = [];
  if (['draft', 'held', 'expired'].includes(st)) actions.push(btn(st === 'draft' ? 'Sửa / đặt lịch' : 'Sửa / chốt đơn', `#/orders/${o.id}/edit`, 'primary'));
  if (st === 'confirmed') {
    actions.push(btn('Giao đồ cho khách', `#/orders/${o.id}/handover`, 'primary'));
    actions.push(btn('Sửa', `#/orders/${o.id}/edit`));
  }
  if (['rented', 'overdue'].includes(st)) actions.push(btn('Nhận lại & thanh toán', `#/orders/${o.id}/settle`, 'primary'));
  if (['rented', 'overdue', 'returned', 'completed', 'cancelled'].includes(st)) actions.push(btn('Sửa đơn', `#/orders/${encodeURIComponent(o.id)}/edit`));
  if (st === 'returned') actions.push(`<button class="btn primary" id="btnPaid">Đã thu đủ tiền → Hoàn tất</button>`);
  if (['draft', 'held', 'expired', 'confirmed'].includes(st)) actions.push(`<button class="btn danger-outline" id="btnCancel">Huỷ đơn</button>`);
  if (st === 'cancelled') actions.push(`<button class="btn danger-outline" id="btnDelete">Xoá đơn</button>`);
  // Chỉ hiện khi đơn có hẹn cọc giữ lịch mà chưa nhận
  if (['draft', 'held', 'expired', 'confirmed'].includes(st) && o.bookingDeposit && o.bookingDeposit.amount && !o.bookingDeposit.received) actions.unshift(`<button class="btn" id="btnBd">Nhận cọc giữ lịch</button>`);
  if (st === 'cancelled') actions.unshift(`<button class="btn" id="btnKeep">Sửa tiền giữ lại</button>`);

  // Thứ tự: Huỷ/Xoá → nút phụ → nút chính (bên phải)
  const sortActions = list => [...list].sort((x, y) => rank(x) - rank(y));
  const rank = h => /danger/.test(h) ? 0 : /primary/.test(h) ? 2 : 1;
  const docs = (o.documents || []).map(d => esc(d.type) + (d.note ? ` (${esc(d.note)})` : '')).join(', ');
  const ho = o.handover, rt = o.ret, se = o.settlement;
  const photoBlock = kind => {
    const list = photos.filter(p => p.kind === kind);
    return list.length ? `<div class="photos">${list.map(p => `<a class="ph" href="${p.dataUrl}" target="_blank"><img src="${p.dataUrl}" alt=""></a>`).join('')}</div>` : '';
  };

  render(`
    <div class="page-head"><div><a class="back" href="${back.href}">${esc(back.label)}</a><h1>${esc(o.code)}</h1></div>${badge(dispStatus(o))}</div>
    <div id="blWarn"></div>
    ${q.created ? `<div class="created-bar"><div><b>Đã tạo đơn ${esc(o.code)}</b><div class="muted">Sao chép ảnh đơn để gửi khách qua Zalo / Messenger.</div></div><button class="btn primary" id="btnImgCopyTop">Sao chép ảnh đơn</button></div>` : ''}
    <div class="grid2 wide-left">
      <div class="col">
        <section class="card"><h3>Khách & thời gian</h3>
          <dl class="kv">
            <dt>Khách</dt><dd>${o.customerId ? `<a href="#/customers/${o.customerId}">${esc(o.customerName || 'Khách lẻ')}</a>` : esc(o.customerName || 'Khách lẻ')}</dd>
            <dt>Điện thoại</dt><dd>${o.customerPhone ? `<a href="tel:${esc(o.customerPhone)}">${esc(o.customerPhone)}</a>` : '—'}</dd>
            <dt>Lấy máy</dt><dd>${fmtDT(o.startAt)} ${new Date(o.startAt).getFullYear()}</dd>
            <dt>Trả máy</dt><dd>${fmtDT(o.endAt)}</dd>
            <dt>Số ngày thuê</dt><dd>${o.days ? daysText(o.days) : durText(o.endAt - o.startAt)}</dd>
            ${o.status === 'held' ? `<dt>Giữ chỗ đến</dt><dd>${fmtDT(o.holdUntil)}</dd>` : ''}
          </dl>
        </section>
        <section class="card"><h3>Sản phẩm</h3>
          ${o.items.map(it => `<div class="row between line"><div>${it.unitId ? `<a href="#/assets/${it.productId}">${esc(it.unitLabel || it.name)}</a>` : esc(it.name)}${it.qty > 1 ? ' ×' + it.qty : ''}
            <div class="muted">${it.unitPrice ? `Giá/ngày ${moneyShort(it.unitPrice)}` : ''}<span class="hide-m">${it.unitPrice ? ' · ' : ''}${pricingText(it.pricing)}</span>${(it.accessories || []).filter(a => a.checked).length ? ' · Kèm: ' + it.accessories.filter(a => a.checked).map(a => `${esc(a.name)} ×${a.qty}`).join(', ') : ''}</div></div>
            <div class="num">${money(it.price)}</div></div>`).join('')}
          <div class="row between total-line"><span>Tổng tiền${o.rentOverride ? ' (giá riêng)' : ''}</span><b>${money(o.rentTotal)}</b></div>
          ${o.status === 'cancelled' ? `<div class="row between"><span>Tiền giữ lại khi huỷ</span><b>${money(o.cancelKeep || 0)}</b></div>` : ''}
        </section>
        <section class="card"><h3>Cọc & note</h3>
          <dl class="kv">
            ${o.bookingDeposit && (o.bookingDeposit.amount || o.bookingDeposit.received) ? `<dt>Cọc giữ lịch</dt><dd>${o.bookingDeposit.amount ? `${money(o.bookingDeposit.amount)} · ${o.bookingDeposit.received ? '<span class="ok-text">đã nhận</span>' : '<span class="err-text">chưa nhận</span>'}` : '<span class="ok-text">đã cọc</span>'}</dd>` : ''}
            <dt>Cọc lấy máy</dt><dd>${o.deposit.amount ? `${money(o.deposit.amount)} · ${o.deposit.method === 'transfer' ? 'chuyển khoản' : 'tiền mặt'} · ${o.deposit.received ? '<span class="ok-text">đã nhận</span>' : '<span class="err-text">chưa nhận</span>'}` : 'Không cọc tiền'}</dd>
            <dt>Giấy tờ</dt><dd>${docs || '—'}</dd>
            ${o.otherCollateral ? `<dt>Đảm bảo khác</dt><dd>${esc(o.otherCollateral)}</dd>` : ''}
            ${o.note ? `<dt>Note</dt><dd>${esc(o.note)}</dd>` : ''}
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
        <div class="row actions">${sortActions(actions).join('')}</div>
      </div>
      <div class="col">
        ${hasFinal ? `<div class="seg full"><a href="javascript:void 0" data-inv="deposit">Hoá đơn cọc</a><a href="javascript:void 0" class="on" data-inv="final">Hoá đơn thanh toán</a></div>` : ''}
        <div id="inv">${buildInvoice(o, s, invKind).html}</div>
        <div class="row iv-actions"><button class="btn primary grow" id="btnImgCopy">Sao chép ảnh</button><button class="btn" id="btnImg">Lưu ảnh</button><button class="btn" id="btnCopy">Sao chép chữ</button></div>
        ${s.bankAccount && s.bankBin ? '' : `<div class="qr-missing"><div><b>Hoá đơn chưa có mã QR</b><div class="muted">Thêm tài khoản ngân hàng nhận tiền một lần, mọi hoá đơn sẽ tự có mã VietQR kèm đúng số tiền.</div></div><a class="btn primary sm" href="#/settings?focus=bank">Thêm tài khoản</a></div>`}
      </div>
    </div>`);

  $$('[data-inv]').forEach(a => a.onclick = () => {
    invKind = a.dataset.inv;
    $$('[data-inv]').forEach(x => x.classList.toggle('on', x === a));
    $('#inv').innerHTML = buildInvoice(o, s, invKind).html;
  });
  $('#btnCopy').onclick = () => copyText(buildInvoice(o, s, invKind).text);
  const ivName = () => `${o.code}-${invKind === 'final' ? 'thanh-toan' : 'coc'}`;
  $('#btnImg').onclick = () => saveInvoiceImage($('#inv .invoice'), ivName());
  $('#btnImgCopy').onclick = () => copyInvoiceImage($('#inv .invoice'), ivName());
  if ($('#btnImgCopyTop')) {
    $('#btnImgCopyTop').onclick = () => copyInvoiceImage($('#inv .invoice'), ivName());
    history.replaceState(null, '', '#/orders/' + encodeURIComponent(o.id));   // tải lại trang thì không hiện thanh này nữa
  }

  const upd = async (patch, msg) => { await db.orders.update(o.id, { ...patch, updatedAt: Date.now() }); toast(msg); viewOrderDetail(o.id); };
  const c = $('#btnCancel');
  const askKeep = (title, def) => new Promise(resolve => {
    let val = null;
    const m = modal(`<h3>${title}</h3>
      <p>Tiền shop giữ lại (VD khách huỷ, mất cọc giữ lịch). Số này được tính vào doanh thu.</p>
      <label>Tiền giữ lại<input id="keep" data-money inputmode="numeric" value="${fmtMoneyInput(def)}" placeholder="0"></label>
      <div class="row end"><button class="btn" data-close>Quay lại</button><button class="btn danger" id="okKeep">Lưu</button></div>`, { onClose: () => resolve(val) });
    $('#okKeep', m.el).onclick = () => { val = parseMoney($('#keep', m.el).value); m.close(); };
  });
  if (c) c.onclick = async () => {
    const keep = await askKeep(`Huỷ đơn ${o.code}? Máy sẽ được nhả cho đơn khác.`, o.bookingDeposit && o.bookingDeposit.received ? o.bookingDeposit.amount : 0);
    if (keep !== null) upd({ status: 'cancelled', cancelledAt: Date.now(), cancelKeep: keep }, 'Đã huỷ đơn');
  };
  const kp = $('#btnKeep');
  if (kp) kp.onclick = async () => { const keep = await askKeep('Tiền giữ lại khi huỷ', o.cancelKeep || 0); if (keep !== null) upd({ cancelKeep: keep }, 'Đã cập nhật'); };
  const bdb = $('#btnBd');
  if (bdb) bdb.onclick = async () => {
    const m = modal(`<h3>Nhận cọc giữ lịch</h3>
      <label>Số tiền<input id="bdA" data-money inputmode="numeric" value="${fmtMoneyInput((o.bookingDeposit && o.bookingDeposit.amount) || 50000)}"></label>
      <div class="row end"><button class="btn" data-close>Quay lại</button><button class="btn primary" id="okBd">Đã nhận</button></div>`);
    $('#okBd', m.el).onclick = () => { const a = parseMoney($('#bdA', m.el).value); m.close(); upd({ bookingDeposit: { amount: a, received: true, at: Date.now() } }, 'Đã ghi nhận cọc giữ lịch'); };
  };
  blacklistCheck(o.customerName, o.customerPhone).then(r => { const el = $('#blWarn'); if (el) el.innerHTML = blacklistWarn(r); });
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

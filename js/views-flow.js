'use strict';
/* Luồng giao đồ và nhận lại + thanh toán */

async function savePhotos(orderId, kind, list) {
  if (list.length) await db.photos.bulkAdd(list.map(dataUrl => ({ orderId, kind, dataUrl, createdAt: Date.now() })));
}

/* ================= Giao đồ ================= */
async function viewHandover(id) {
  const o = await db.orders.get(id);
  if (!o) return emptyPage('Không tìm thấy đơn.', '#/orders');
  if (o.status !== 'confirmed') {
    toast(o.status === 'held' || o.status === 'draft' ? 'Hãy xác nhận đơn trước khi giao.' : 'Đơn này không ở bước giao đồ.', 'err');
    location.hash = '#/orders/' + o.id;
    return;
  }
  const needDep = o.deposit.amount && !o.deposit.received;
  const docs = (o.documents || []).map(d => d.type + (d.note ? ` (${d.note})` : ''));
  const accs = [];
  o.items.forEach((it, i) => (it.accessories || []).forEach((ac, j) => { if (ac.checked) accs.push({ i, j, name: ac.name, qty: ac.qty, compensation: ac.compensation || 0 }); }));

  render(`
    <div class="page-head"><div><a class="back" href="#/orders/${o.id}">${esc(o.code)}</a><h1>Giao đồ</h1></div></div>
    <div class="grid2">
      <div class="col">
        ${needDep || docs.length ? `<div class="card warn"><b>Nhận từ khách trước khi giao</b>
          ${needDep ? `<div>Tiền cọc ${money(o.deposit.amount)} (${o.deposit.method === 'transfer' ? 'chuyển khoản' : 'tiền mặt'})</div>` : ''}
          ${docs.map(d => `<div>${esc(d)}</div>`).join('')}
          ${o.otherCollateral ? `<div>${esc(o.otherCollateral)}</div>` : ''}</div>` : ''}
        <section class="card"><h3>Kiểm tra máy khi giao</h3>
          ${o.items.map((it, i) => `<div class="item">
            <div class="row between"><b>${esc(it.unitLabel || it.name)}</b><span>×${it.qty}</span></div>
            <label class="check"><input type="checkbox" data-dmg="${i}"> Có vết xước / hỏng sẵn</label>
            <input class="dmg-note hidden" data-note="${i}" placeholder="VD: xước nhẹ góc trái, LCD có dán cường lực">
          </div>`).join('')}
          ${accs.length ? `<div class="acc"><div class="muted">Phụ kiện giao kèm</div>${accs.map((a, k) => `
            <div class="row between acc-row"><span>${esc(a.name)}</span><input class="mini" data-accqty="${k}" value="${a.qty}" inputmode="numeric"></div>`).join('')}</div>` : ''}
        </section>
        <section class="card"><h3>Xác nhận đã nhận</h3>
          ${o.deposit.amount ? `<label class="check"><input type="checkbox" id="depOk" ${o.deposit.received ? 'checked disabled' : ''}> Đã nhận tiền cọc ${money(o.deposit.amount)}</label>` : ''}
          ${docs.length ? `<label class="check"><input type="checkbox" id="docOk"> Đã nhận giấy tờ: ${esc(docs.join(', '))}</label>` : ''}
          ${!o.deposit.amount && !docs.length ? '<div class="muted">Đơn này không có cọc hay giấy tờ.</div>' : ''}
        </section>
      </div>
      <div class="col">
        <section class="card"><h3>Ảnh tình trạng lúc giao</h3><div id="photos"></div>
          <label class="mt">Ghi chú<textarea id="hNote" rows="2"></textarea></label></section>
        <div class="row end"><a class="btn" href="#/orders/${o.id}">Huỷ</a><button class="btn primary" id="btnGo">Xác nhận giao</button></div>
      </div>
    </div>`);

  const photos = photoPicker($('#photos'));
  $$('[data-dmg]').forEach(cb => cb.onchange = () => $(`[data-note="${cb.dataset.dmg}"]`).classList.toggle('hidden', !cb.checked));

  $('#btnGo').onclick = async () => {
    const depOk = $('#depOk') ? $('#depOk').checked : true;
    const docOk = $('#docOk') ? $('#docOk').checked : true;
    if ((!depOk || !docOk) && !(await confirmBox('Chưa đánh dấu đã nhận đủ cọc / giấy tờ. Vẫn giao đồ?', { okText: 'Vẫn giao' }))) return;

    const now = Date.now();
    // Kiểm tra máy có thực sự trống từ bây giờ (trường hợp giao sớm)
    const a = await availability(o.items.map(i => i.productId), Math.min(now, o.startAt), o.endAt, o.id);
    const bad = o.items.find(it => a[it.productId].free < it.qty);
    if (bad) return toast(`${bad.name}: máy chưa sẵn sàng (đang có đơn khác/bảo trì).`, 'err');

    const accList = accs.map((ac, k) => ({ name: ac.name, qty: Math.max(0, parseInt($(`[data-accqty="${k}"]`).value, 10) || 0), compensation: ac.compensation }));
    o.handover = {
      at: now,
      items: o.items.map((_, i) => ({ damaged: $(`[data-dmg="${i}"]`).checked, note: $(`[data-note="${i}"]`).value.trim() })),
      accessories: accList,
      docsReceived: docOk,
      note: $('#hNote').value.trim(),
    };
    if (o.deposit.amount && depOk && !o.deposit.received) o.deposit = { ...o.deposit, received: true, receivedAt: now };
    o.status = 'rented';
    o.updatedAt = now;
    await db.orders.put(o);
    await savePhotos(o.id, 'out', photos);
    toast('Đã ghi nhận giao đồ');
    location.hash = '#/orders/' + o.id;
  };
}

/* ================= Nhận lại & thanh toán ================= */
async function viewSettle(id) {
  const o = await db.orders.get(id);
  if (!o) return emptyPage('Không tìm thấy đơn.', '#/orders');
  if (o.status !== 'rented') { toast('Đơn này không ở bước nhận lại.', 'err'); location.hash = '#/orders/' + o.id; return; }
  const s = await getSettings();
  const now = Date.now();
  const ho = o.handover || { items: [], accessories: [] };
  const accs = (ho.accessories || []).map(a => ({ ...a, given: a.qty }));
  const lateMs = now - o.endAt;
  const isLate = lateMs > (Number(s.lateGraceMin) || 0) * MIN;
  const depositUsed = o.deposit.received ? (o.deposit.amount || 0) : 0;
  const bookingUsed = o.bookingDeposit && o.bookingDeposit.received ? (o.bookingDeposit.amount || 0) : 0;
  const charges = [];

  render(`
    <div class="page-head"><div><a class="back" href="#/orders/${o.id}">${esc(o.code)}</a><h1>Nhận lại & thanh toán</h1></div>
      ${isLate ? `<span class="badge st-overdue">Trễ ${durText(lateMs)}</span>` : ''}</div>
    <div class="grid2 wide-left">
      <div class="col">
        <section class="card"><h3>Đồ nhận lại</h3>
          ${o.items.map((it, i) => {
            const atGive = ho.items[i] && ho.items[i].damaged ? 'lúc giao: ' + (ho.items[i].note || 'có vết') : 'lúc giao bình thường';
            return `<div class="ret-item">
            <div class="row between"><b>${esc(it.unitLabel || it.name)}${it.qty > 1 ? ' ×' + it.qty : ''}</b><small class="muted">${esc(atGive)}</small></div>
            ${it.qty === 1 ? `<div class="seg ret-seg" data-rs="${i}">
                <a href="javascript:void 0" data-v="ok" class="on">Bình thường</a><a href="javascript:void 0" data-v="mark">Có vết</a><a href="javascript:void 0" data-v="broken">Hỏng</a><a href="javascript:void 0" data-v="lost">Mất</a></div>
              <input type="hidden" data-damaged="${i}" value="0"><input type="hidden" data-lost="${i}" value="0"><input type="checkbox" class="hidden" data-new="${i}">`
            : `<div class="row nowrap ret-num"><label class="fl"><span>Hỏng</span><input data-damaged="${i}" type="number" min="0" max="${it.qty}" value="0"></label>
                <label class="fl"><span>Mất</span><input data-lost="${i}" type="number" min="0" max="${it.qty}" value="0"></label>
                <label class="check"><input type="checkbox" data-new="${i}"> Có vết mới</label></div>`}
            <input class="dmg-note hidden" data-rnote="${i}" placeholder="Mô tả vết / hỏng">
          </div>`; }).join('')}
          ${accs.length ? `<div class="acc"><div class="muted">Phụ kiện (đã giao → nhận lại)</div>${accs.map((a, k) => `
            <div class="row between acc-row"><span>${esc(a.name)} <small class="muted">giao ${a.given}</small></span>
            <input class="mini" data-ret="${k}" value="${a.given}" inputmode="numeric"></div>`).join('')}</div>` : ''}
        </section>
        <section class="card"><div class="card-title-row"><h3>Phụ phí</h3>
          <div class="row"><button class="btn sm" id="suggest">Gợi ý</button><button class="btn sm" id="addCharge">+ Thêm</button></div></div>
          <div id="charges"></div></section>
        <section class="card"><h3>Ảnh & ghi chú</h3><div id="photos"></div>
          <textarea id="rNote" rows="2" class="mt" placeholder="Ghi chú lúc nhận lại" aria-label="Ghi chú"></textarea></section>
        <section class="card"><h3>Tính tiền</h3><div id="calc"></div></section>
        <section class="card"><h3>Trước khi hoàn tất</h3>
          <label class="check"><input type="checkbox" id="ckItems"> Đã kiểm và nhận lại đồ</label>
          <label class="check"><input type="checkbox" id="ckMoney"> <span id="ckMoneyText"></span></label>
          ${(o.documents || []).length || o.otherCollateral ? `<label class="check"><input type="checkbox" id="ckDocs"> Đã trả lại giấy tờ / tài sản đảm bảo cho khách</label>` : ''}
        </section>
        <div class="row end"><a class="btn" href="#/orders/${o.id}">Quay lại</a><button class="btn primary" id="btnDone" disabled>Hoàn tất nhận lại</button></div>
      </div>
      <div class="col"><div id="inv"></div><div class="row iv-actions"><button class="btn primary grow" id="btnImgCopy">Sao chép ảnh</button><button class="btn" id="btnImg">Lưu ảnh</button></div></div>
    </div>`);

  const photos = photoPicker($('#photos'));
  $$('[data-new]').forEach(cb => cb.onchange = () => $(`[data-rnote="${cb.dataset.new}"]`).classList.toggle('hidden', !cb.checked));
  // máy 1 chiếc: chọn nhanh tình trạng
  $$('.ret-seg').forEach(seg => seg.addEventListener('click', e => {
    const a = e.target.closest('[data-v]'); if (!a) return;
    const i = seg.dataset.rs, v = a.dataset.v;
    $$('[data-v]', seg).forEach(x => x.classList.toggle('on', x === a));
    $(`[data-damaged="${i}"]`).value = v === 'broken' ? 1 : 0;
    $(`[data-lost="${i}"]`).value = v === 'lost' ? 1 : 0;
    $(`[data-new="${i}"]`).checked = v === 'mark' || v === 'broken';
    const note = $(`[data-rnote="${i}"]`);
    note.classList.toggle('hidden', v === 'ok');
    note.placeholder = v === 'lost' ? 'Ghi chú (mất ở đâu, khi nào…)' : 'Mô tả vết / hỏng';
  }));

  const readNum = (sel, max) => Math.min(max, Math.max(0, parseInt($(sel).value, 10) || 0));
  const readState = () => ({
    items: o.items.map((it, i) => ({
      damaged: readNum(`[data-damaged="${i}"]`, it.qty),
      lost: readNum(`[data-lost="${i}"]`, it.qty),
      newDamage: $(`[data-new="${i}"]`).checked,
      note: $(`[data-rnote="${i}"]`).value.trim(),
    })),
    accessories: accs.map((a, k) => ({ name: a.name, given: a.given, returned: readNum(`[data-ret="${k}"]`, a.given), compensation: a.compensation || 0 })),
  });

  const settlement = () => {
    const chargesTotal = charges.reduce((a, c) => a + (c.amount || 0), 0);
    const tip = 0;
    const due = o.rentTotal + chargesTotal - bookingUsed - depositUsed;
    return { charges: charges.map(c => ({ ...c })), chargesTotal, tip, bookingUsed, depositUsed, due, revenue: o.rentTotal + chargesTotal + tip };
  };

  const drawCalc = () => {
    const st = settlement();
    $('#calc').innerHTML = `
      <div class="row between line"><span>Tiền thuê</span><span>${money(o.rentTotal)}</span></div>
      <div class="row between line"><span>Phụ phí</span><span>${money(st.chargesTotal)}</span></div>
      ${bookingUsed ? `<div class="row between line"><span>Trừ cọc giữ lịch</span><span>−${money(bookingUsed)}</span></div>` : ''}
      <div class="row between line"><span>Trừ tiền cọc lấy máy ${o.deposit.amount && !o.deposit.received ? '<small class="err-text">(chưa nhận cọc)</small>' : ''}</span><span>−${money(st.depositUsed)}</span></div>
      <div class="row between total-line"><span>${st.due >= 0 ? 'Khách còn phải trả' : 'Shop hoàn lại khách'}</span><b>${money(Math.abs(st.due))}</b></div>`;
    $('#ckMoneyText').textContent = st.due >= 0 ? `Đã thu ${money(st.due)}` : `Đã hoàn lại khách ${money(-st.due)}`;
    $('#inv').innerHTML = buildInvoice({ ...o, settlement: st }, s, 'final').html;
  };

  const drawCharges = () => {
    $('#charges').innerHTML = charges.length ? charges.map((c, i) => `
      <div class="charge row">
        <select data-ctype="${i}">${Object.entries(CHARGE_TYPES).map(([k, l]) => `<option value="${k}" ${k === c.type ? 'selected' : ''}>${l}</option>`).join('')}</select>
        <input data-camount="${i}" data-money inputmode="numeric" value="${fmtMoneyInput(c.amount)}" placeholder="Số tiền">
        <input class="grow" data-cnote="${i}" value="${esc(c.note)}" placeholder="Ghi chú">
        <button type="button" class="icon-btn" data-crm="${i}">×</button>
      </div>`).join('') : '<div class="empty sm">Chưa có phụ phí.</div>';
    drawCalc();
  };
  $('#charges').addEventListener('input', e => {
    const t = e.target;
    if (t.dataset.camount) { charges[+t.dataset.camount].amount = parseMoney(t.value); drawCalc(); }
    if (t.dataset.cnote) charges[+t.dataset.cnote].note = t.value;
  });
  $('#charges').addEventListener('change', e => { if (e.target.dataset.ctype) charges[+e.target.dataset.ctype].type = e.target.value; });
  $('#charges').addEventListener('click', e => { const b = e.target.closest('[data-crm]'); if (b) { charges.splice(+b.dataset.crm, 1); drawCharges(); } });
  $('#addCharge').onclick = () => { charges.push({ type: 'other', amount: 0, note: '' }); drawCharges(); };

  $('#suggest').onclick = () => {
    for (let i = charges.length - 1; i >= 0; i--) if (charges[i].auto) charges.splice(i, 1);
    const st = readState();
    if (isLate) {
      const extra = o.items.reduce((a, it) => a + (it.pricing && it.pricing.mode === 'days'
        ? calcPriceDays(it.pricing, billingDays(now - o.startAt)) - calcPriceDays(it.pricing, billingDays(o.endAt - o.startAt))
        : calcPrice(it.pricing, now - o.startAt) - calcPrice(it.pricing, o.endAt - o.startAt)) * it.qty, 0);
      if (extra > 0) charges.push({ type: 'late', amount: extra, note: `Trễ ${durText(lateMs)}`, auto: true });
    }
    st.items.forEach((x, i) => {
      const it = o.items[i];
      if (x.lost) charges.push({ type: 'lost', amount: (it.compensation || 0) * x.lost, note: `${it.name} ×${x.lost}`, auto: true });
      if (x.damaged || x.newDamage) charges.push({ type: 'damage', amount: 0, note: `${it.name}: nhập chi phí sửa`, auto: true });
    });
    st.accessories.forEach(a => {
      const miss = a.given - a.returned;
      if (miss > 0) charges.push({ type: 'lost', amount: (a.compensation || 0) * miss, note: `Thiếu ${a.name} ×${miss}`, auto: true });
    });
    drawCharges();
    toast('Đã gợi ý phụ phí, bạn có thể sửa lại.');
  };
  $('#btnImg').onclick = () => saveInvoiceImage($('#inv .invoice'), `${o.code}-thanh-toan`);
  $('#btnImgCopy').onclick = () => copyInvoiceImage($('#inv .invoice'), `${o.code}-thanh-toan`);

  // Chỉ cho bấm Hoàn tất khi đã tick đủ các mục kiểm tra
  const checks = () => ['#ckItems', '#ckMoney', '#ckDocs'].map(sel => $(sel)).filter(Boolean);
  const allChecked = () => checks().every(c => c.checked);
  const syncDone = () => { $('#btnDone').disabled = !allChecked(); };
  checks().forEach(c => c.addEventListener('change', syncDone));
  syncDone();

  $('#btnDone').onclick = async () => {
    if (!allChecked()) return toast('Tick đủ các mục trước khi hoàn tất.', 'err');
    const state = readState();
    const st = settlement();
    st.paid = $('#ckMoney').checked;
    st.at = Date.now();
    o.ret = { at: st.at, ...state, docsReturned: $('#ckDocs') ? $('#ckDocs').checked : true, note: $('#rNote').value.trim() };
    o.settlement = st;
    o.status = st.paid ? 'completed' : 'returned';
    o.updatedAt = st.at;

    await db.transaction('rw', db.orders, db.units, db.photos, async () => {
      await db.orders.put(o);
      // Cập nhật tình trạng máy: mất → lost, hỏng → maintenance
      for (let i = 0; i < o.items.length; i++) {
        const it = o.items[i], x = state.items[i];
        const avail = it.unitId ? [await db.units.get(it.unitId)].filter(Boolean)
          : await db.units.where('productId').equals(it.productId).filter(u => u.status === 'available').toArray();
        let k = 0;
        for (let n = 0; n < x.lost && k < avail.length; n++, k++) await db.units.update(avail[k].id, { status: 'lost', note: `Mất trong đơn ${o.code}` });
        for (let n = 0; n < x.damaged && k < avail.length; n++, k++) await db.units.update(avail[k].id, { status: 'maintenance', note: `Hỏng trong đơn ${o.code}` });
      }
      await savePhotos(o.id, 'in', photos);
    });
    toast(st.paid ? 'Đơn đã hoàn tất' : 'Đã nhận lại đồ, chờ thanh toán');
    location.hash = '#/orders/' + o.id;
  };

  drawCharges();
}

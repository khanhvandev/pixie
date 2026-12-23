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
  const s = await getSettings();
  const bank = bankByBin(s.bankBin);
  // Cọc chưa nhận: hiện mã VietQR để khách chuyển khoản ngay lúc lấy máy
  const depNote = transferNote(o, 'deposit');
  const depQr = needDep && bank && s.bankAccount ? `<section class="dep-qr" id="depQrCard">
      <div class="invoice iv-wide iv-dep">
        <div class="iv-w-head">
          <div class="iv-shop"><span class="iv-logo"><svg viewBox="0 0 24 24"><path d="M5 19c0-8 6-14 15-14 0 9-6 15-14 15M5 19l7-7"/></svg></span>${esc(s.shopName)}</div>
          <div class="iv-code">${esc(o.code)}</div>
          <div class="iv-title">Chuyển tiền cọc lấy máy</div>
          <div class="iv-greet">Chào ${esc(o.customerName || 'bạn')}, bạn quét mã bên cạnh để chuyển tiền cọc nhé.</div>
        </div>
        <div class="iv-w-body"><div class="iv-w-left">
          <div class="iv-time">
            <div><small>Nhận</small><b>${fmtDT(o.startAt)}</b></div>
            <div><small>Thời gian</small><b>${o.days ? daysText(o.days) : durText(o.endAt - o.startAt)}</b></div>
            <div><small>Trả</small><b>${fmtDT(o.endAt)}</b></div>
          </div>
          ${o.items.map(it => `<div class="iv-item"><div>${esc(it.unitLabel || it.name)}${it.qty > 1 ? ` ×${it.qty}` : ''}</div></div>`).join('')}
          ${docs.length ? `<hr><div class="iv-line"><span>Giữ giấy tờ</span><span>${esc(docs.join(', '))}</span></div>` : ''}
        </div><div class="iv-w-right">
        <div class="iv-due"><span>Tiền cọc cần chuyển</span><b>${money(o.deposit.amount)}</b></div>
        <div class="iv-qr">
          <div class="iv-qr-brand"><b>Viet</b>QR</div>
          <div class="iv-qr-box">${qrSvg(vietqrPayload({ bin: bank.bin, account: s.bankAccount, amount: o.deposit.amount, content: depNote }))}</div>
          <div class="muted">Nội dung: <b>${esc(depNote)}</b></div>
          <div class="iv-bank-info">${s.bankOwner ? `<div><b>${esc(s.bankOwner.toUpperCase())}</b></div>` : ''}<div><b>${esc(s.bankAccount)}</b> · ${esc(bank.short)}</div></div>
        </div>
        </div></div>
      </div>
      <div class="row iv-actions"><button class="btn primary grow" id="btnDepQrCopy">Sao chép ảnh QR</button><button class="btn" id="btnDepQrSave">Lưu ảnh</button></div>
    </section>` : (needDep ? `<div class="hint">Muốn có mã QR cho khách chuyển cọc, hãy nhập tài khoản ngân hàng ở <a href="#/settings/payment">Cài đặt → Thanh toán</a>.</div>` : '');
  const accs = [];
  o.items.forEach((it, i) => (it.accessories || []).forEach((ac, j) => { if (ac.checked) accs.push({ i, j, name: ac.name, qty: ac.qty, compensation: ac.compensation || 0 }); }));

  render(`
    <div class="page-head"><div><a class="back" href="#/orders/${o.id}">${esc(o.code)}</a><h1>Giao đồ</h1></div></div>
    <div class="ho ${depQr ? 'has-qr' : ''}">
      <section class="card ho-main">
        ${needDep || docs.length || o.otherCollateral ? `<div class="ho-need">
          <h3>Nhận từ khách trước khi giao</h3>
          ${needDep ? `<div class="ho-need-row"><span>Tiền cọc · ${o.deposit.method === 'transfer' ? 'chuyển khoản' : 'tiền mặt'}</span><b>${money(o.deposit.amount)}</b></div>` : ''}
          ${docs.map(d => `<div class="ho-need-row"><span>Giấy tờ</span><b>${esc(d)}</b></div>`).join('')}
          ${o.otherCollateral ? `<div class="ho-need-row"><span>Khác</span><b>${esc(o.otherCollateral)}</b></div>` : ''}
        </div>` : ''}
        <div class="ho-sec"><h3>Ảnh tình trạng lúc giao</h3><div id="photos"></div>
          <label class="mt">Ghi chú<textarea id="hNote" rows="2" placeholder="VD: xước nhẹ góc trái, đủ pin + thẻ nhớ"></textarea></label></div>
        <div class="ho-foot"><a class="btn" href="#/orders/${o.id}">Huỷ</a><button class="btn primary" id="btnGo">Xác nhận giao</button></div>
      </section>
      ${depQr ? `<aside class="ho-qr">${depQr}</aside>` : ''}
    </div>`);

  if ($('#btnDepQrCopy')) {
    $('#btnDepQrCopy').onclick = () => copyInvoiceImage($('#depQrCard .invoice'), `${o.code}-coc`, 'mã QR cọc');
    $('#btnDepQrSave').onclick = () => saveInvoiceImage($('#depQrCard .invoice'), `${o.code}-coc`);
  }
  const photos = photoPicker($('#photos'));

  $('#btnGo').onclick = async () => {
    const depOk = $('#depOk') ? $('#depOk').checked : true;
    const docOk = $('#docOk') ? $('#docOk').checked : true;
    // Bấm "Xác nhận giao" = đã nhận đủ cọc và giấy tờ ghi trong khung "Nhận từ khách trước khi giao"

    const now = Date.now();
    // Giao sớm: chỉ cần xem khoảng [bây giờ, giờ hẹn) — phần còn lại đã kiểm tra lúc đặt.
    // Không chặn: người giao đang cầm máy, chỉ hỏi lại nếu máy còn dính đơn khác.
    if (now < o.startAt) {
      let clash = null;
      const busy = await busyUnits(now, o.startAt, o.id);
      const it1 = o.items.find(it => it.unitId && busy.has(it.unitId));
      if (it1) clash = `${it1.unitLabel || it1.name} còn trùng đơn ${busy.get(it1.unitId).code}`;
      else {
        const loose = o.items.filter(it => !it.unitId);
        if (loose.length) {
          const a = await availability(loose.map(i => i.productId), now, o.startAt, o.id);
          const bad = loose.find(it => a[it.productId].free < it.qty);
          if (bad) clash = `${bad.name} đang có đơn khác`;
        }
      }
      if (clash && !(await confirmBox(`${clash} trước giờ hẹn (có thể đơn đó chưa bấm nhận lại, hoặc đang trong thời gian đệm). Vẫn giao sớm?`, { okText: 'Vẫn giao' }))) return;
    }

    // Phụ kiện giao đúng như trong đơn; tình trạng máy ghi ở ảnh + ghi chú
    const accList = accs.map(ac => ({ name: ac.name, qty: ac.qty, compensation: ac.compensation }));
    o.handover = {
      at: now,
      items: o.items.map(() => ({ damaged: false, note: '' })),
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
  const bookingUsed = bdAmt(o);
  const charges = [];

  render(`
    <div class="page-head"><div><a class="back" href="#/orders/${o.id}">${esc(o.code)}</a><h1>Nhận lại & thanh toán</h1></div>
      ${isLate ? `<span class="badge st-overdue">Trễ ${durText(lateMs)}</span>` : ''}</div>
    <div class="grid2 wide-left iv-page">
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
          <div class="row"><button class="btn sm" id="addCharge">+ Thêm</button></div></div>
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
    warmInvoiceShots();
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

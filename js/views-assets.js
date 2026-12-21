'use strict';
/* Tài sản: danh sách, tạo/sửa, chi tiết (từng máy, bảo trì, hiệu quả) */

async function viewAssets() {
  const products = (await db.products.toArray()).sort((a, b) => a.name.localeCompare(b.name, 'vi'));
  const now = Date.now();
  const av = products.length ? await availability(products.map(p => p.id), now, now + MIN) : {};
  const units = await db.units.toArray();

  render(`
    <div class="page-head"><h1>Tài sản</h1><div class="row"><a class="btn" href="#/assets/price-list">Bảng giá</a><a class="btn primary" href="#/assets/new">+ Thêm tài sản</a></div></div>
    <div class="toolbar"><input class="search grow" id="q" placeholder="Tìm theo tên, SKU, danh mục"></div>
    <div class="card no-pad"><table class="table m-cards asset-table">
      <thead><tr><th>Sản phẩm</th><th>Danh mục</th><th>Giá thuê</th><th class="num">Tổng máy</th><th class="num">Trống lúc này</th><th class="num">Bảo trì</th></tr></thead>
      <tbody id="rows"></tbody></table></div>`);

  const draw = () => {
    const kw = plain($('#q').value);
    const list = products.filter(p => plain([p.name, p.sku, p.category].join(' ')).includes(kw))
      .sort((a, b) => productGone(a, units) - productGone(b, units));
    $('#rows').innerHTML = list.length ? list.map(p => {
      const us = units.filter(u => u.productId === p.id);
      const maint = us.filter(u => u.status === 'maintenance').length;
      const a = av[p.id] || { free: 0, total: 0 };
      const gone = productGone(p, units);
      return `<tr data-href="#/assets/${p.id}" class="${gone ? 'gone' : ''}">
        <td><b>${esc(p.name)}</b>${gone ? ' <span class="badge st-cancelled">Đã bán</span>' : ''}<div class="muted">${esc(p.sku)}</div></td>
        <td>${esc(p.category || '—')}</td>
        <td>${pricingText(p.pricing)}${depositText(p) ? `<div class="dep-line">Cọc ${esc(depositText(p, true))}</div>` : ''}</td>
        <td class="num">${us.filter(u => !['retired', 'lost', 'sold'].includes(u.status)).length}</td>
        <td class="num"><span class="${a.free ? 'ok-text' : 'err-text'}">${a.free}</span></td>
        <td class="num">${maint || '—'}</td></tr>`;
    }).join('') : `<tr><td colspan="6" class="empty">${products.length ? 'Không tìm thấy.' : 'Chưa có tài sản. <a href="#/assets/new">Thêm máy đầu tiên</a>.'}</td></tr>`;
  };
  $('#q').addEventListener('input', draw);
  $('#rows').addEventListener('click', e => { const tr = e.target.closest('tr[data-href]'); if (tr && !e.target.closest('a')) location.hash = tr.dataset.href; });
  draw();
}

/* ================= Tạo / sửa ================= */
async function viewProductForm(id) {
  let p;
  if (id) {
    p = await db.products.get(id);
    if (!p) return emptyPage('Không tìm thấy tài sản.', '#/assets');
  } else {
    p = { name: '', sku: '', category: '', description: '', pricing: { mode: 'days', halfDay: 0, tiers: [{ minDays: 1, perDay: 0 }, { minDays: 2, perDay: 0 }, { minDays: 3, perDay: 0 }] }, buyPrice: 0, compensation: 0, buyDate: null, accessories: [] };
  }
  // Giá kiểu cũ → chuyển sang bảng giá theo ngày để sửa
  const pr0 = p.pricing && p.pricing.mode === 'days' ? p.pricing
    : { mode: 'days', halfDay: (p.pricing && p.pricing.basePrice) || 0, tiers: [{ minDays: 1, perDay: (p.pricing && p.pricing.stepPrice) || 0 }] };
  const tiers = (pr0.tiers || []).map(t => ({ ...t }));
  const cats = [...new Set((await db.products.toArray()).map(x => x.category).filter(Boolean))];
  const accs = (p.accessories || []).map(a => ({ ...a }));
  let skuTouched = !!id;

  render(`
    <div class="page-head"><div><a class="back" href="${id ? '#/assets/' + id : '#/assets'}">Tài sản</a><h1>${id ? 'Sửa tài sản' : 'Thêm tài sản'}</h1></div></div>
    <form id="f" class="grid2">
      <div class="col">
        <section class="card"><h3>Thông tin</h3>
          <label>Tên sản phẩm *<input id="name" required value="${esc(p.name)}" placeholder="VD: Sony A7 IV + Kit 28-70mm"></label>
          <label>Mã SKU <small class="muted">(tự tạo từ tên, sửa được)</small><input id="sku" value="${esc(p.sku)}"></label>
          <label>Danh mục<input id="cat" list="cats" value="${esc(p.category)}" placeholder="VD: Máy ảnh, Lens, Gimbal, Đèn"></label>
          <datalist id="cats">${['Máy ảnh', 'Lens', 'Gimbal', 'Đèn', 'Flycam', 'Action cam', ...cats].filter((v, i, a) => a.indexOf(v) === i).map(c => `<option value="${esc(c)}">`).join('')}</datalist>
          <label>Mô tả<textarea id="desc" rows="3" placeholder="Cấu hình, đồ đi kèm…">${esc(p.description)}</textarea></label>
        </section>
        <section class="card"><div class="row between"><h3>Phụ kiện đi kèm</h3><button type="button" class="btn sm" id="addAcc">+ Phụ kiện</button></div>
          <div id="accs"></div></section>
      </div>
      <div class="col">
        <section class="card"><h3>Bảng giá</h3>
          <label>Giá ${HALF_DAY_HOURS} tiếng (nửa ngày)<input id="halfDay" data-money inputmode="numeric" value="${fmtMoneyInput(pr0.halfDay)}" placeholder="VD: 100.000"></label>
          <div class="sub">Giá mỗi ngày theo số ngày thuê</div>
          <div id="tiers"></div>
          <button type="button" class="btn sm" id="addTier">+ Thêm bậc</button>
          <div class="hint" id="priceHint"></div>
        </section>
        <section class="card"><h3>Quy định cọc</h3>
          <div class="row2">
            <label>Tiền cọc<input id="depAmount" data-money inputmode="numeric" value="${fmtMoneyInput(p.depositAmount)}" placeholder="VD: 1.000.000"></label>
            <label>Kèm theo<input id="depNote" value="${esc(p.depositNote || '')}" placeholder="VD: CCCD hoặc cọc tài sản"></label>
          </div>
          <div class="hint">Hiện ở trang tài sản và trên bảng giá gửi khách.</div>
        </section>
        <section class="card"><h3>Giá trị tài sản</h3>
          <div class="row2">
            <label>Giá mua mỗi máy<input id="buyPrice" data-money inputmode="numeric" value="${fmtMoneyInput(p.buyPrice)}"></label>
            <label>Giá đền bù<input id="comp" data-money inputmode="numeric" value="${fmtMoneyInput(p.compensation)}" placeholder="Trống = theo giá mua"></label>
          </div>
          <div class="row2">
            <label>Ngày mua<input id="buyDate" type="date" value="${toInputDate(p.buyDate)}"></label>
            ${id ? '<div></div>' : `<label>Số lượng máy<input id="qty" type="number" min="1" value="1"></label>`}
          </div>
          ${id ? '<div class="hint">Thêm/bớt từng máy ở trang chi tiết tài sản.</div>' : '<div class="hint">Mỗi máy có mã riêng, tự đánh số theo SKU (VD: SKU-001).</div>'}
        </section>
        <div class="row end"><a class="btn" href="${id ? '#/assets/' + id : '#/assets'}">Huỷ</a><button class="btn primary" type="submit">Lưu tài sản</button></div>
      </div>
    </form>`);

  const drawTiers = () => {
    $('#tiers').innerHTML = tiers.map((t, i) => `
      <div class="charge row tier">
        <span class="muted">Từ</span><input class="mini" data-tmin="${i}" type="number" min="1" value="${t.minDays}">
        <span class="muted">ngày</span><input class="grow" data-tday="${i}" data-money inputmode="numeric" value="${fmtMoneyInput(t.perDay)}" placeholder="Giá/ngày">
        <button type="button" class="icon-btn" data-trm="${i}">×</button>
      </div>`).join('');
    hint();
  };
  $('#addTier').onclick = () => { tiers.push({ minDays: (tiers.length ? tiers[tiers.length - 1].minDays : 0) + 1, perDay: 0 }); drawTiers(); };
  $('#tiers').addEventListener('input', e => {
    const t = e.target;
    if (t.dataset.tmin) tiers[+t.dataset.tmin].minDays = Math.max(1, parseInt(t.value, 10) || 1);
    if (t.dataset.tday) tiers[+t.dataset.tday].perDay = parseMoney(t.value);
    hint();
  });
  $('#tiers').addEventListener('click', e => { const b = e.target.closest('[data-trm]'); if (b) { tiers.splice(+b.dataset.trm, 1); drawTiers(); } });
  const drawAccs = () => {
    $('#accs').innerHTML = accs.length ? accs.map((a, i) => `
      <div class="charge row">
        <input class="grow" data-an="${i}" value="${esc(a.name)}" placeholder="Tên phụ kiện (VD: Pin NP-FZ100)">
        <input class="mini" data-aq="${i}" value="${a.qty}" inputmode="numeric" title="Số lượng">
        <input data-ac="${i}" data-money inputmode="numeric" value="${fmtMoneyInput(a.compensation)}" placeholder="Đền bù/cái">
        <button type="button" class="icon-btn" data-arm="${i}">×</button>
      </div>`).join('') : '<div class="empty sm">Không có phụ kiện.</div>';
  };
  $('#addAcc').onclick = () => { accs.push({ name: '', qty: 1, compensation: 0 }); drawAccs(); };
  $('#accs').addEventListener('input', e => {
    const t = e.target;
    if (t.dataset.an) accs[+t.dataset.an].name = t.value;
    if (t.dataset.aq) accs[+t.dataset.aq].qty = Math.max(1, parseInt(t.value, 10) || 1);
    if (t.dataset.ac) accs[+t.dataset.ac].compensation = parseMoney(t.value);
  });
  $('#accs').addEventListener('click', e => { const b = e.target.closest('[data-arm]'); if (b) { accs.splice(+b.dataset.arm, 1); drawAccs(); } });
  drawAccs();

  const readPricing = () => ({
    mode: 'days',
    halfDay: parseMoney($('#halfDay').value),
    tiers: tiers.filter(t => t.perDay > 0).map(t => ({ minDays: t.minDays, perDay: t.perDay })).sort((a, b) => a.minDays - b.minDays),
  });
  function hint() {
    const pr = readPricing();
    if (!pr.tiers.length) { $('#priceHint').textContent = 'Nhập giá để xem ví dụ.'; return; }
    $('#priceHint').innerHTML = 'Ví dụ: ' + [0.5, 1, 1.5, 2, 3, 4].map(d => `${daysText(d)} = <b>${money(calcPriceDays(pr, d))}</b>`).join(' · ');
  }
  $('#halfDay').addEventListener('input', hint);
  drawTiers();
  $('#sku').addEventListener('input', () => { skuTouched = true; });
  $('#name').addEventListener('input', () => { if (!skuTouched) $('#sku').value = slugSku($('#name').value); });

  $('#f').onsubmit = async e => {
    e.preventDefault();
    const name = $('#name').value.trim();
    const sku = slugSku($('#sku').value || name);
    if (!name) return toast('Nhập tên sản phẩm.', 'err');
    const pricing = readPricing();
    if (!pricing.tiers.length) return toast('Nhập giá thuê mỗi ngày.', 'err');
    const dup = await db.products.where('sku').equals(sku).first();
    if (dup && dup.id !== p.id) return toast('SKU đã tồn tại, hãy đổi mã khác.', 'err');

    const data = {
      ...p, name, sku, pricing,
      category: $('#cat').value.trim(),
      description: $('#desc').value.trim(),
      buyPrice: parseMoney($('#buyPrice').value),
      compensation: parseMoney($('#comp').value),
      depositAmount: parseMoney($('#depAmount').value),
      depositNote: $('#depNote').value.trim(),
      buyDate: fromInputDate($('#buyDate').value),
      accessories: accs.filter(a => a.name.trim()).map(a => ({ name: a.name.trim(), qty: a.qty, compensation: a.compensation })),
      updatedAt: Date.now(),
    };
    let pid = p.id;
    if (pid) {
      await db.products.put(data);
    } else {
      const qty = Math.max(1, Math.min(200, parseInt($('#qty').value, 10) || 1));
      data.createdAt = Date.now();
      await db.transaction('rw', db.products, db.units, async () => {
        pid = await db.products.add(data);
        await db.units.bulkAdd(Array.from({ length: qty }, (_, i) => ({ productId: pid, code: `${sku}-${String(i + 1).padStart(3, '0')}`, label: qty > 1 ? `${name} (${i + 1})` : name, status: 'available', note: '', costs: data.buyPrice ? [{ name: 'Máy', amount: data.buyPrice }] : [] })));
      });
    }
    toast('Đã lưu tài sản');
    location.hash = '#/assets/' + pid;
  };
}

/* ================= Chi tiết ================= */
async function viewProductDetail(id) {
  const p = await db.products.get(id);
  if (!p) return emptyPage('Không tìm thấy tài sản.', '#/assets');
  const units = await db.units.where('productId').equals(p.id).toArray();
  const now = Date.now();
  const orders = (await db.orders.toArray()).filter(o => o.items.some(i => i.productId === p.id));
  const active = orders.filter(o => isBlocking(o, now)).sort((a, b) => a.startAt - b.startAt);
  const av = (await availability([p.id], now, now + MIN))[p.id];

  // Doanh thu theo từng máy (gồm cả tiền giữ lại khi huỷ) & tỷ lệ khai thác 90 ngày
  const unitRev = {};
  let revenue = 0;
  orders.forEach(o => {
    const r = orderRevenue(o);
    if (!r) return;
    Object.entries(revenueByUnit(o, r)).forEach(([k, v]) => {
      const it = o.items.find(i => (i.unitId || 'p:' + i.productId) === k);
      if (!it || it.productId !== p.id) return;
      unitRev[k] = (unitRev[k] || 0) + v;
      revenue += v;
    });
  });
  const from90 = now - 90 * DAY;
  let busy = 0;
  orders.filter(o => ['rented', 'returned', 'completed'].includes(o.status)).forEach(o => {
    const s = Math.max(from90, o.handover ? o.handover.at : o.startAt);
    const e = Math.min(now, o.ret ? o.ret.at : o.status === 'rented' ? Math.max(o.endAt, now) : o.endAt);
    const qty = o.items.filter(i => i.productId === p.id).reduce((a, i) => a + i.qty, 0);
    if (e > s) busy += (e - s) * qty;
  });
  const activeUnits = units.filter(u => !['lost', 'retired', 'sold'].includes(u.status)).length || 1;
  const util = Math.min(100, Math.round(busy / (activeUnits * 90 * DAY) * 100));
  const invest = units.reduce((a, u) => a + (unitInvest(u) || p.buyPrice || 0), 0);
  const sold = units.reduce((a, u) => a + (u.soldPrice || 0), 0);
  const roi = invest ? Math.round((revenue + sold) / invest * 100) : null;
  units.sort((a, b) => unitLabel(a).localeCompare(unitLabel(b), 'vi'));

  render(`
    <div class="page-head"><div><a class="back" href="#/assets">Tài sản</a><h1>${esc(p.name)}</h1></div>
      <div class="row"><a class="btn" href="#/assets/${p.id}/edit">Sửa</a><button class="btn danger-outline" id="btnDel">Xoá</button></div></div>
    <div class="stats">
      <div class="stat"><small>Trống lúc này</small><b>${av.free}/${av.total}</b></div>
      <div class="stat"><small>Khai thác 90 ngày</small><b>${util}%</b></div>
      <div class="stat"><small>Doanh thu</small><b>${moneyShort(revenue)}</b></div>
      <div class="stat"><small>Đã thu về / vốn</small><b>${roi === null ? '—' : roi + '%'}</b></div>
    </div>
    <div class="grid2">
      <div class="col">
        <section class="card"><h3>Thông tin</h3>
          <dl class="kv">
            <dt>SKU</dt><dd>${esc(p.sku)}</dd>
            <dt>Danh mục</dt><dd>${esc(p.category || '—')}</dd>
            <dt>Giá thuê</dt><dd>${pricingText(p.pricing)}</dd>
            <dt>Cọc</dt><dd>${esc(depositText(p)) || '<span class="muted">Chưa đặt</span>'}</dd>
            <dt>Giá mua</dt><dd>${p.buyPrice ? money(p.buyPrice) + ' / máy' : '—'}</dd>
            <dt>Giá đền bù</dt><dd>${p.compensation ? money(p.compensation) : (p.buyPrice ? 'Theo giá mua' : '—')}</dd>
            <dt>Ngày mua</dt><dd>${p.buyDate ? fmtDate(p.buyDate) : '—'}</dd>
            ${p.description ? `<dt>Mô tả</dt><dd>${esc(p.description)}</dd>` : ''}
            ${(p.accessories || []).length ? `<dt>Phụ kiện</dt><dd>${p.accessories.map(a => `${esc(a.name)} ×${a.qty}`).join(', ')}</dd>` : ''}
          </dl></section>
        <section class="card"><h3>Đơn sắp tới / đang thuê</h3>
          ${active.length ? active.map(o => orderRow(o, 'startAt', 'Nhận')).join('') : '<div class="empty sm">Không có.</div>'}</section>
      </div>
      <div class="col">
        <section class="card no-pad"><div class="row between card-head"><h3>Từng máy (${units.length})</h3><button class="btn sm" id="addUnit">+ Thêm 1 máy</button></div>
          <table class="table compact units-table"><thead><tr><th>Máy</th><th class="num">Đầu tư</th><th class="num">Thu về</th><th class="num">Còn thiếu</th><th>Tình trạng</th></tr></thead><tbody>
          ${units.map(u => {
            const inv = unitInvest(u) || p.buyPrice || 0;
            const got = (unitRev[u.id] || 0) + (u.soldPrice || 0);
            const gap = inv - got;
            return `<tr><td><a href="javascript:void 0" data-edit-unit="${u.id}"><b>${esc(unitLabel(u))}</b></a>${u.note ? `<div class="muted">${esc(u.note)}</div>` : ''}
              ${u.soldPrice ? `<div class="muted">Đã bán ${money(u.soldPrice)}</div>` : ''}</td>
              <td class="num">${inv ? money(inv) : '—'}</td>
              <td class="num">${money(got)}</td>
              <td class="num">${inv ? (gap <= 0 ? '<span class="ok-text">Đã hoà vốn</span>' : money(gap)) : '—'}</td>
              <td><select data-unit="${u.id}">${Object.entries(UNIT_STATUS).map(([k, l]) => `<option value="${k}" ${k === u.status ? 'selected' : ''}>${l}</option>`).join('')}</select></td></tr>`;
          }).join('')}
          </tbody></table>
          <div class="hint card-foot">Bấm tên máy để sửa chi phí đầu tư, giá bán lại. Máy "Bảo trì", "Đã mất", "Ngừng cho thuê", "Đã bán" không được xếp vào đơn mới.</div>
        </section>
      </div>
    </div>`);

  $$('[data-edit-unit]').forEach(a => a.onclick = () => editUnit(units.find(u => u.id === a.dataset.editUnit), () => viewProductDetail(p.id)));
  $$('[data-unit]').forEach(sel => sel.onchange = async () => {
    await db.units.update(sel.dataset.unit, { status: sel.value, note: sel.value === 'available' ? '' : `${UNIT_STATUS[sel.value]} từ ${fmtDate(Date.now())}` });
    toast('Đã cập nhật tình trạng máy');
    viewProductDetail(p.id);
  });
  $('#addUnit').onclick = async () => {
    const max = units.reduce((m, u) => Math.max(m, parseInt((u.code.match(/(\d+)$/) || [])[1], 10) || 0), 0);
    await db.units.add({ productId: p.id, code: `${p.sku}-${String(max + 1).padStart(3, '0')}`, label: `${p.name} (${units.length + 1})`, status: 'available', note: '', costs: [] });
    toast('Đã thêm máy');
    viewProductDetail(p.id);
  };
  $('#btnDel').onclick = async () => {
    if (active.length) return toast('Còn đơn chưa kết thúc dùng sản phẩm này, chưa xoá được.', 'err');
    if (!(await confirmBox(`Xoá "${p.name}" và ${units.length} máy? Các đơn cũ vẫn giữ tên sản phẩm.`, { okText: 'Xoá', danger: true }))) return;
    await db.transaction('rw', db.products, db.units, async () => { await db.units.where('productId').equals(p.id).delete(); await db.products.delete(p.id); });
    toast('Đã xoá tài sản');
    location.hash = '#/assets';
  };
}

/* ---- Sửa 1 máy: tên, chi phí đầu tư (từng món), giá bán lại ---- */
function editUnit(u, done) {
  const costs = (u.costs || []).map(c => ({ ...c }));
  const m = modal(`<h3>${esc(unitLabel(u))}</h3>
    <label>Tên máy<input id="uLabel" value="${esc(unitLabel(u))}"></label>
    <div class="sub">Chi phí đầu tư</div>
    <div id="costs"></div>
    <button type="button" class="btn sm" id="addCost">+ Thêm món</button>
    <div class="row between total-line"><span>Tổng đầu tư</span><b id="costSum"></b></div>
    <div class="row2 mt">
      <label>Giá bán lại<input id="uSold" placeholder="Nếu đã bán" data-money inputmode="numeric" value="${fmtMoneyInput(u.soldPrice)}"></label>
      <label>Ngày bán<input id="uSoldAt" type="date" value="${toInputDate(u.soldAt)}"></label>
    </div>
    <label>Ghi chú<input id="uNote" value="${esc(u.note || '')}"></label>
    <div class="row end"><button class="btn" data-close>Huỷ</button><button class="btn primary" id="uSave">Lưu</button></div>`, { wide: true });
  const draw = () => {
    $('#costs', m.el).innerHTML = costs.map((c, i) => `<div class="charge row">
      <input class="grow" data-cn="${i}" value="${esc(c.name)}" placeholder="VD: Body + lens, Thẻ nhớ, Pin…">
      <input data-ca="${i}" data-money inputmode="numeric" value="${fmtMoneyInput(c.amount)}" placeholder="Giá tiền">
      <button type="button" class="icon-btn" data-cr="${i}">×</button></div>`).join('') || '<div class="empty sm">Chưa có chi phí.</div>';
    sum();
  };
  const sum = () => { $('#costSum', m.el).textContent = money(costs.reduce((a, c) => a + (c.amount || 0), 0)); };
  $('#costs', m.el).addEventListener('input', e => {
    const t = e.target;
    if (t.dataset.cn) costs[+t.dataset.cn].name = t.value;
    if (t.dataset.ca) { costs[+t.dataset.ca].amount = parseMoney(t.value); sum(); }
  });
  $('#costs', m.el).addEventListener('click', e => { const b = e.target.closest('[data-cr]'); if (b) { costs.splice(+b.dataset.cr, 1); draw(); } });
  $('#addCost', m.el).onclick = () => { costs.push({ name: '', amount: 0 }); draw(); };
  $('#uSave', m.el).onclick = async () => {
    const soldPrice = parseMoney($('#uSold', m.el).value) || 0;
    const patch = {
      label: $('#uLabel', m.el).value.trim() || u.code,
      costs: costs.filter(c => c.name.trim() || c.amount).map(c => ({ name: c.name.trim(), amount: c.amount || 0 })),
      soldPrice, soldAt: fromInputDate($('#uSoldAt', m.el).value) || (soldPrice ? Date.now() : null),
      note: $('#uNote', m.el).value.trim(),
    };
    if (soldPrice && u.status !== 'sold') patch.status = 'sold';
    await db.units.update(u.id, patch);
    m.close();
    toast('Đã lưu máy');
    done();
  };
  draw();
}

/** Sản phẩm không còn máy nào cho thuê (đã bán / mất / ngừng hết) */
function productGone(p, units) {
  const us = units.filter(u => u.productId === p.id);
  return us.length > 0 && us.every(u => ['sold', 'lost', 'retired'].includes(u.status));
}

/* ---------- Bảng giá gửi khách ---------- */
/** Các ô giá của một sản phẩm: [{ label, value, hot }] */
function priceTiles(p) {
  const pr = p.pricing;
  if (!pr) return [];
  if (pr.mode === 'days') {
    const tiers = (pr.tiers || []).filter(t => t.perDay > 0).sort((a, b) => a.minDays - b.minDays);
    const out = [];
    if (pr.halfDay) out.push({ label: `${HALF_DAY_HOURS} tiếng`, value: moneyShort(pr.halfDay) });
    tiers.forEach((t, i) => {
      const last = i === tiers.length - 1;
      out.push({ label: `${t.minDays}${last && tiers.length > 1 ? '+' : ''} ngày`, value: moneyShort(t.perDay), unit: t.minDays === 1 && tiers.length > 1 ? '' : '/ngày', hot: last && tiers.length > 1 });
    });
    return out;
  }
  if (!pr.stepPrice) return [];
  const unit = pr.stepUnit === 'hour' ? 'giờ' : 'ngày';
  return pr.baseHours > 0 && pr.basePrice > 0
    ? [{ label: `${pr.baseHours} giờ`, value: moneyShort(pr.basePrice) }, { label: 'Kỳ tiếp theo', value: `+${moneyShort(pr.stepPrice)}`, unit: `/${unit}`, hot: true }]
    : [{ label: `1 ${unit}`, value: moneyShort(pr.stepPrice), hot: true }];
}

async function viewPriceList() {
  const s = await getSettings();
  const allUnits = await db.units.toArray();
  const products = (await db.products.toArray()).filter(p => priceTiles(p).length && !productGone(p, allUnits)).sort((a, b) => a.name.localeCompare(b.name, 'vi'));
  const KEY = 'pixie-pricelist';
  let saved; try { saved = JSON.parse(localStorage.getItem(KEY)); } catch { saved = null; }
  const sel = new Set(Array.isArray(saved) ? saved.filter(id => products.some(p => p.id === id)) : products.map(p => p.id));
  const cat = p => p.category || 'Chưa phân loại';
  const groups = [...new Set(products.map(cat))].sort((a, b) => a.localeCompare(b, 'vi'));

  render(`
    <div class="page-head"><div><a class="back" href="#/assets">Tài sản</a><h1>Bảng giá gửi khách</h1></div></div>
    <div class="pl-grid">
      <section class="card">
        <div class="row between"><h3 style="margin:0">Chọn máy</h3><button class="btn sm" id="plAll"></button></div>
        <div id="plPick"></div>
      </section>
      <div>
        <div id="plCard" class="pl-card"></div>
        ${s.shopPhone ? '' : '<div class="hint mt">Chưa có số điện thoại shop. <a href="#/settings/shop">Thêm</a> để khách liên hệ.</div>'}
        <div class="row end mt"><button class="btn" id="plDown">Tải ảnh</button><button class="btn primary" id="plCopy">Sao chép ảnh</button></div>
      </div>
    </div>`);

  const draw = () => {
    localStorage.setItem(KEY, JSON.stringify([...sel]));
    $('#plAll').textContent = sel.size === products.length ? 'Bỏ chọn hết' : 'Chọn hết';
    $('#plPick').innerHTML = products.length ? groups.map(g => `<div class="sub">${esc(g)}</div><div class="pl-pick">
      ${products.filter(p => cat(p) === g).map(p => `<label class="pl-opt ${sel.has(p.id) ? 'on' : ''}"><div><b>${esc(p.name)}</b><div class="muted">${esc(priceTiles(p).map(t => t.label + ' ' + t.value).join(' · '))}</div>${p.depositAmount ? `<div class="dep-line">Cọc ${esc(moneyShort(p.depositAmount))}</div>` : ''}</div>
        <input type="checkbox" data-pl="${p.id}" ${sel.has(p.id) ? 'checked' : ''}></label>`).join('')}</div>`).join('')
      : '<p class="muted">Chưa có tài sản nào có giá thuê.</p>';
    const chosen = products.filter(p => sel.has(p.id));
    const contact = [s.shopPhone, s.shopAddress].filter(Boolean).join(' · ');
    $('#plCard').innerHTML = `
      <div class="iv-shop"><span class="iv-logo"><svg viewBox="0 0 24 24"><path d="M5 19c0-8 6-14 15-14 0 9-6 15-14 15M5 19l7-7"/></svg></span>${esc(s.shopName)}</div>
      <div class="pl-badge">BẢNG GIÁ THUÊ</div>
      <div class="pl-date">Ngày ${fmtDate(Date.now())}</div>
      ${chosen.length ? groups.filter(g => chosen.some(p => cat(p) === g)).map(g => `
        <div class="pl-cat">${esc(g)}</div>
        ${chosen.filter(p => cat(p) === g).map(p => `<div class="pl-item"><b>${esc(p.name)}</b>
          <div class="pl-tiles">${priceTiles(p).map(t => `<div class="pl-tile ${t.hot ? 'hot' : ''}"><small>${esc(t.label)}</small><b>${esc(t.value)}</b>${t.unit ? `<i>${esc(t.unit)}</i>` : ''}</div>`).join('')}</div>
          ${depositText(p) ? `<div class="pl-dep">Cọc: <b>${esc(depositText(p))}</b></div>` : ''}</div>`).join('')}`).join('')
        : '<p class="muted center">Chọn máy ở bên trái để đưa vào bảng giá.</p>'}
      ${contact ? `<div class="pl-foot">${esc(contact)}</div>` : ''}`;
  };
  draw();
  $('#plPick').addEventListener('change', e => { const id = e.target.dataset.pl; if (!id) return; e.target.checked ? sel.add(id) : sel.delete(id); draw(); });
  $('#plAll').onclick = () => { if (sel.size === products.length) sel.clear(); else products.forEach(p => sel.add(p.id)); draw(); };
  const name = () => `Bang-gia-${toInputDate(Date.now())}`;
  $('#plDown').onclick = () => saveInvoiceImage($('#plCard'), name(), 'download');
  $('#plCopy').onclick = () => copyInvoiceImage($('#plCard'), name(), 'bảng giá');
}

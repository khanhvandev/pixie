'use strict';
/* Tài sản: danh sách, tạo/sửa, chi tiết (từng máy, bảo trì, hiệu quả) */

async function viewAssets() {
  const products = (await db.products.toArray()).sort((a, b) => a.name.localeCompare(b.name, 'vi'));
  const now = Date.now();
  const av = products.length ? await availability(products.map(p => p.id), now, now + MIN) : {};
  const units = await db.units.toArray();

  render(`
    <div class="page-head"><h1>Tài sản</h1><a class="btn primary" href="#/assets/new">+ Thêm tài sản</a></div>
    <div class="toolbar"><input class="search grow" id="q" placeholder="Tìm theo tên, SKU, danh mục"></div>
    <div class="card no-pad"><table class="table">
      <thead><tr><th>Sản phẩm</th><th>Danh mục</th><th>Giá thuê</th><th class="num">Tổng máy</th><th class="num">Trống lúc này</th><th class="num">Bảo trì</th></tr></thead>
      <tbody id="rows"></tbody></table></div>`);

  const draw = () => {
    const kw = plain($('#q').value);
    const list = products.filter(p => plain([p.name, p.sku, p.category].join(' ')).includes(kw));
    $('#rows').innerHTML = list.length ? list.map(p => {
      const us = units.filter(u => u.productId === p.id);
      const maint = us.filter(u => u.status === 'maintenance').length;
      const a = av[p.id] || { free: 0, total: 0 };
      return `<tr data-href="#/assets/${p.id}">
        <td><b>${esc(p.name)}</b><div class="muted">${esc(p.sku)}</div></td>
        <td>${esc(p.category || '—')}</td>
        <td>${pricingText(p.pricing)}</td>
        <td class="num">${us.filter(u => u.status !== 'retired' && u.status !== 'lost').length}</td>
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
    p = await db.products.get(+id);
    if (!p) return emptyPage('Không tìm thấy tài sản.', '#/assets');
  } else {
    p = { name: '', sku: '', category: '', description: '', pricing: { stepPrice: 0, stepUnit: 'day', baseHours: null, basePrice: 0 }, buyPrice: 0, compensation: 0, buyDate: null, accessories: [] };
  }
  const cats = [...new Set((await db.products.toArray()).map(x => x.category).filter(Boolean))];
  const accs = (p.accessories || []).map(a => ({ ...a }));
  let skuTouched = !!id;

  render(`
    <div class="page-head"><div><a class="back" href="${id ? '#/assets/' + id : '#/assets'}">‹ Tài sản</a><h1>${id ? 'Sửa tài sản' : 'Thêm tài sản'}</h1></div></div>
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
        <section class="card"><h3>Giá thuê</h3>
          <div class="row2">
            <label>Giá mỗi kỳ *<input id="stepPrice" data-money inputmode="numeric" value="${fmtMoneyInput(p.pricing.stepPrice)}" placeholder="VD: 450.000"></label>
            <label>Kỳ tính<select id="stepUnit"><option value="day">Ngày (24 giờ)</option><option value="hour">Giờ</option></select></label>
          </div>
          <div class="sub">Mốc giá đầu <small class="muted">(tuỳ chọn – VD thuê nửa ngày)</small></div>
          <div class="row2">
            <label>Số giờ đầu<input id="baseHours" type="number" min="0" value="${p.pricing.baseHours || ''}" placeholder="VD: 12"></label>
            <label>Giá mốc đầu<input id="basePrice" data-money inputmode="numeric" value="${fmtMoneyInput(p.pricing.basePrice)}" placeholder="VD: 300.000"></label>
          </div>
          <div class="hint" id="priceHint"></div>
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

  $('#stepUnit').value = p.pricing.stepUnit || 'day';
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
    stepPrice: parseMoney($('#stepPrice').value),
    stepUnit: $('#stepUnit').value,
    baseHours: parseInt($('#baseHours').value, 10) || null,
    basePrice: parseMoney($('#basePrice').value),
  });
  const hint = () => {
    const pr = readPricing();
    if (!pr.stepPrice) { $('#priceHint').textContent = 'Nhập giá để xem ví dụ.'; return; }
    $('#priceHint').innerHTML = `Ví dụ: thuê 12 giờ = <b>${money(calcPrice(pr, 12 * HOUR))}</b> · 1 ngày = <b>${money(calcPrice(pr, DAY))}</b> · 2 ngày = <b>${money(calcPrice(pr, 2 * DAY))}</b> · 3 ngày = <b>${money(calcPrice(pr, 3 * DAY))}</b>`;
  };
  ['#stepPrice', '#basePrice', '#baseHours'].forEach(s => $(s).addEventListener('input', hint));
  $('#stepUnit').addEventListener('change', hint);
  hint();
  $('#sku').addEventListener('input', () => { skuTouched = true; });
  $('#name').addEventListener('input', () => { if (!skuTouched) $('#sku').value = slugSku($('#name').value); });

  $('#f').onsubmit = async e => {
    e.preventDefault();
    const name = $('#name').value.trim();
    const sku = slugSku($('#sku').value || name);
    if (!name) return toast('Nhập tên sản phẩm.', 'err');
    const pricing = readPricing();
    if (!pricing.stepPrice) return toast('Nhập giá thuê mỗi kỳ.', 'err');
    const dup = await db.products.where('sku').equals(sku).first();
    if (dup && dup.id !== p.id) return toast('SKU đã tồn tại, hãy đổi mã khác.', 'err');

    const data = {
      ...p, name, sku, pricing,
      category: $('#cat').value.trim(),
      description: $('#desc').value.trim(),
      buyPrice: parseMoney($('#buyPrice').value),
      compensation: parseMoney($('#comp').value),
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
        await db.units.bulkAdd(Array.from({ length: qty }, (_, i) => ({ productId: pid, code: `${sku}-${String(i + 1).padStart(3, '0')}`, status: 'available', note: '' })));
      });
    }
    toast('Đã lưu tài sản');
    location.hash = '#/assets/' + pid;
  };
}

/* ================= Chi tiết ================= */
async function viewProductDetail(id) {
  const p = await db.products.get(+id);
  if (!p) return emptyPage('Không tìm thấy tài sản.', '#/assets');
  const units = await db.units.where('productId').equals(p.id).toArray();
  const now = Date.now();
  const orders = (await db.orders.toArray()).filter(o => o.items.some(i => i.productId === p.id));
  const active = orders.filter(o => isBlocking(o, now)).sort((a, b) => a.startAt - b.startAt);
  const av = (await availability([p.id], now, now + MIN))[p.id];

  // Doanh thu & tỷ lệ khai thác 90 ngày
  const revenue = orders.filter(o => ['completed', 'returned'].includes(o.status))
    .reduce((a, o) => a + o.items.filter(i => i.productId === p.id).reduce((x, i) => x + (i.price || 0), 0), 0);
  const from90 = now - 90 * DAY;
  let busy = 0;
  orders.filter(o => ['rented', 'returned', 'completed'].includes(o.status)).forEach(o => {
    const s = Math.max(from90, o.handover ? o.handover.at : o.startAt);
    const e = Math.min(now, o.ret ? o.ret.at : Math.max(o.endAt, now));
    const qty = o.items.filter(i => i.productId === p.id).reduce((a, i) => a + i.qty, 0);
    if (e > s) busy += (e - s) * qty;
  });
  const activeUnits = units.filter(u => !['lost', 'retired'].includes(u.status)).length || 1;
  const util = Math.min(100, Math.round(busy / (activeUnits * 90 * DAY) * 100));
  const invest = (p.buyPrice || 0) * units.length;
  const roi = invest ? Math.round(revenue / invest * 100) : null;

  render(`
    <div class="page-head"><div><a class="back" href="#/assets">‹ Tài sản</a><h1>${esc(p.name)}</h1></div>
      <div class="row"><a class="btn" href="#/assets/${p.id}/edit">Sửa</a><button class="btn danger-outline" id="btnDel">Xoá</button></div></div>
    <div class="stats">
      <div class="stat"><small>Trống lúc này</small><b>${av.free}/${av.total}</b></div>
      <div class="stat"><small>Khai thác 90 ngày</small><b>${util}%</b></div>
      <div class="stat"><small>Doanh thu đã thu</small><b>${moneyShort(revenue)}</b></div>
      <div class="stat"><small>Hoàn vốn</small><b>${roi === null ? '—' : roi + '%'}</b></div>
    </div>
    <div class="grid2">
      <div class="col">
        <section class="card"><h3>Thông tin</h3>
          <dl class="kv">
            <dt>SKU</dt><dd>${esc(p.sku)}</dd>
            <dt>Danh mục</dt><dd>${esc(p.category || '—')}</dd>
            <dt>Giá thuê</dt><dd>${pricingText(p.pricing)}</dd>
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
        <section class="card"><div class="row between"><h3>Từng máy (${units.length})</h3><button class="btn sm" id="addUnit">+ Thêm 1 máy</button></div>
          <table class="table compact"><tbody>
          ${units.map(u => `<tr><td><b>${esc(u.code)}</b>${u.note ? `<div class="muted">${esc(u.note)}</div>` : ''}</td>
            <td><select data-unit="${u.id}">${Object.entries(UNIT_STATUS).map(([k, l]) => `<option value="${k}" ${k === u.status ? 'selected' : ''}>${l}</option>`).join('')}</select></td></tr>`).join('')}
          </tbody></table>
          <div class="hint">Máy "Đang bảo trì", "Đã mất", "Ngừng cho thuê" không được tính vào số máy trống.</div>
        </section>
      </div>
    </div>`);

  $$('[data-unit]').forEach(sel => sel.onchange = async () => {
    await db.units.update(+sel.dataset.unit, { status: sel.value, note: sel.value === 'available' ? '' : `${UNIT_STATUS[sel.value]} từ ${fmtDate(Date.now())}` });
    toast('Đã cập nhật tình trạng máy');
    viewProductDetail(p.id);
  });
  $('#addUnit').onclick = async () => {
    const max = units.reduce((m, u) => Math.max(m, parseInt((u.code.match(/(\d+)$/) || [])[1], 10) || 0), 0);
    await db.units.add({ productId: p.id, code: `${p.sku}-${String(max + 1).padStart(3, '0')}`, status: 'available', note: '' });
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

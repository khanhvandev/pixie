'use strict';
/* Cài đặt cửa hàng + sao lưu / khôi phục + dữ liệu mẫu */

async function exportBackup() {
  const data = { app: 'pixie', version: 1, exportedAt: Date.now(), tables: {} };
  for (const name of APP_TABLES) data.tables[name] = (await db.table(name).toArray()).map(({ owner, realmId, $ts, ...r }) => r);
  const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
  const d = new Date();
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `pixie-backup-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  await setSettings({ lastBackupAt: Date.now() });
  toast('Đã xuất file sao lưu');
}

async function importBackup(file) {
  let data;
  try { data = JSON.parse(await file.text()); } catch { return toast('File không đọc được (không phải JSON).', 'err'); }
  if (!data || !['pixie', 'rentcam'].includes(data.app) || !data.tables) return toast('Đây không phải file sao lưu Pixie.', 'err');
  const counts = ['products', 'customers', 'orders'].map(k => `${(data.tables[k] || []).length} ${{ products: 'tài sản', customers: 'khách', orders: 'đơn' }[k]}`).join(', ');
  const ok = await confirmBox(`Khôi phục file sao lưu ngày ${fmtDT(data.exportedAt)} (${counts})? TOÀN BỘ dữ liệu hiện tại trên máy này sẽ bị thay thế, không gộp.`, { okText: 'Khôi phục', danger: true });
  if (!ok) return;
  await replaceAllData(data.tables);
  toast('Đã khôi phục dữ liệu');
  route();
}

/** Thay toàn bộ dữ liệu app bằng bảng cho trước. Cấp ID mới cho mọi bản ghi rồi nối lại các liên kết,
 *  nên đọc được cả file sao lưu cũ (ID số) lẫn file mới. */
async function replaceAllData(tables) {
  const T = n => (Array.isArray(tables[n]) ? tables[n] : []);
  const strip = ({ id, owner, realmId, $ts, ...r }) => r;
  const appTables = APP_TABLES.map(n => db.table(n));
  await db.transaction('rw', appTables, async () => {
    for (const t of appTables) await t.clear();
    const pmap = {}, cmap = {}, omap = {};
    for (const p of T('products')) pmap[p.id] = await db.products.add(strip(p));
    const umap = {};
    for (const u of T('units')) umap[u.id] = await db.units.add({ ...strip(u), productId: pmap[u.productId] ?? u.productId });
    for (const c of T('customers')) cmap[c.id] = await db.customers.add(strip(c));
    for (const o of T('orders')) {
      omap[o.id] = await db.orders.add({
        ...strip(o),
        customerId: o.customerId != null ? (cmap[o.customerId] ?? null) : null,
        items: (o.items || []).map(i => ({ ...i, productId: pmap[i.productId] ?? i.productId, ...(i.unitId != null ? { unitId: umap[i.unitId] ?? null } : {}) })),
      });
    }
    for (const ph of T('photos')) if (omap[ph.orderId] != null) await db.photos.add({ ...strip(ph), orderId: omap[ph.orderId] });
    for (const b of T('blacklist')) await db.blacklist.add(strip(b));
    const rows = T('settings').map(r => ({ key: '#' + String(r.key).replace(/^#/, ''), value: r.value }));
    if (rows.length) await db.settings.bulkPut(rows);
  });
}

/** Lần đầu mở bản mới: nếu máy này còn kho cũ "rentcam" mà kho mới trống thì hỏi chuyển sang. */
async function migrateOldDb() {
  const FLAG = 'pixie-migrated-rentcam:' + (CLOUD_URL || 'local'); // mỗi database cloud là một kho riêng trên máy
  if (localStorage.getItem(FLAG) || !(await Dexie.exists('rentcam'))) return;
  const empty = (await db.products.count()) + (await db.orders.count()) + (await db.customers.count()) === 0;
  if (!empty) { localStorage.setItem(FLAG, 'skip'); return; }
  const old = new Dexie('rentcam');
  await old.open();
  const tables = {};
  for (const t of old.tables) tables[t.name] = await t.toArray();
  old.close();
  const n = (tables.orders || []).length, p = (tables.products || []).length;
  if (!n && !p) { localStorage.setItem(FLAG, 'empty'); return; }
  const ok = await confirmBox(`Máy này còn dữ liệu của bản cũ (${p} tài sản, ${n} đơn). Chuyển sang kho mới${CLOUD_URL ? ' để đồng bộ với các máy khác' : ''}? Kho cũ vẫn được giữ nguyên.`, { okText: 'Chuyển dữ liệu' });
  localStorage.setItem(FLAG, ok ? 'done' : 'skip');
  if (ok) { await replaceAllData(tables); toast('Đã chuyển dữ liệu cũ sang'); }
}

async function seedDemo() {
  const now = Date.now();
  const day0 = startOfDay(now);
  const mk = (name, sku, category, step, base, buy, qty, accessories, description) => ({
    p: { name, sku, category, description, pricing: { stepPrice: step, stepUnit: 'day', baseHours: base ? 12 : null, basePrice: base || 0 }, buyPrice: buy, compensation: 0, buyDate: addDays(day0, -200), accessories, createdAt: now },
    qty,
  });
  const items = [
    mk('Sony A7 IV + Kit 28-70mm', 'SONY-A7IV-KIT', 'Máy ảnh', 450000, 300000, 52000000, 2, [{ name: 'Pin NP-FZ100', qty: 2, compensation: 1200000 }, { name: 'Thẻ nhớ 128GB', qty: 1, compensation: 600000 }], 'Fullframe 33MP, quay 4K60. Kèm sạc, túi.'),
    mk('Canon EOS R6 Mark II + RF 24-105mm f/4', 'CANON-R6II-24105', 'Máy ảnh', 550000, 350000, 68000000, 1, [{ name: 'Pin LP-E6NH', qty: 2, compensation: 1500000 }], 'Fullframe 24MP, chống rung IBIS.'),
    mk('Fujifilm X-T5 + XF 18-55mm', 'FUJI-XT5-1855', 'Máy ảnh', 400000, 250000, 45000000, 1, [{ name: 'Pin NP-W235', qty: 2, compensation: 1100000 }], 'APS-C 40MP, giả lập phim Fuji.'),
    mk('Sony FE 85mm f/1.8', 'SONY-85-18', 'Lens', 150000, 100000, 13000000, 2, [], 'Lens chân dung.'),
    mk('DJI RS 3 Mini', 'DJI-RS3-MINI', 'Gimbal', 200000, 0, 8500000, 1, [{ name: 'Chân tripod', qty: 1, compensation: 300000 }], 'Gimbal cho máy mirrorless.'),
  ];
  await db.transaction('rw', db.products, db.units, db.customers, db.orders, db.settings, async () => {
    const ids = [];
    for (const { p, qty } of items) {
      const id = await db.products.add(p);
      ids.push(id);
      await db.units.bulkAdd(Array.from({ length: qty }, (_, i) => ({ productId: id, code: `${p.sku}-${String(i + 1).padStart(3, '0')}`, status: 'available', note: '' })));
    }
    const cust = [
      ['Trần Minh Quân', '0900000123', 'Facebook', 'Thợ chụp cưới freelance, thuê cuối tuần.'],
      ['Lê Thu Hà', '0900000456', 'Instagram', ''],
      ['Phạm Đức Long', '0900000789', 'Được giới thiệu', 'Sinh viên, giữ thẻ SV.'],
    ];
    const cids = [];
    for (const [name, phone, source, note] of cust) cids.push(await db.customers.add({ name, phone, source, note, createdAt: now }));

    let seq = 0;
    const order = (ci, pi, startOffsetH, hours, status, extra = {}) => {
      const p = items[pi].p;
      const startAt = day0 + startOffsetH * HOUR;
      const endAt = startAt + hours * HOUR;
      const price = calcPrice(p.pricing, endAt - startAt);
      seq++;
      return {
        code: 'DH-' + String(seq).padStart(4, '0'), status, customerId: cids[ci], customerName: cust[ci][0], customerPhone: cust[ci][1],
        startAt, endAt, holdUntil: status === 'held' ? now + 24 * HOUR : null,
        items: [{ productId: ids[pi], name: p.name, sku: p.sku, qty: 1, pricing: p.pricing, price, compensation: p.buyPrice, accessories: p.accessories.map(a => ({ ...a, checked: true })) }],
        rentOverride: null, rentTotal: price,
        deposit: { amount: 3000000, method: 'cash', received: status === 'rented' }, documents: [{ type: 'CCCD', note: 'Giữ bản gốc' }], otherCollateral: '',
        rules: DEFAULT_SETTINGS.rules, note: '', createdAt: now, updatedAt: now, ...extra,
      };
    };
    await db.orders.bulkAdd([
      order(0, 0, -24 + 9, 72, 'rented', { handover: { at: day0 - 15 * HOUR, items: [{ damaged: true, note: 'Xước nhẹ góc trái body' }], accessories: items[0].p.accessories.map(a => ({ ...a })), docsReceived: true, note: '' } }),
      order(1, 1, 24 + 8, 48, 'confirmed'),
      order(2, 2, 48 + 14, 24, 'draft'),
      order(1, 3, 24 * 4 + 9, 48, 'confirmed'),
    ]);
    await setSettings({ orderSeq: seq });
  });
  toast('Đã nạp dữ liệu mẫu');
  location.hash = '#/calendar';
}

/* ================= Cài đặt: trang mục lục + 4 trang con ================= */
const SETTINGS_MENU = [
  ['shop', 'Cửa hàng', 'Tên, liên hệ, quy định thuê, trả trễ'],
  ['payment', 'Thanh toán & hoá đơn', 'Tài khoản nhận tiền VietQR, lời nhắn trên hoá đơn'],
  ['notifications', 'Thông báo', 'Nhắc giờ giao, nhận trả, quá hạn, tóm tắt ngày'],
  ['data', 'Dữ liệu & sao lưu', 'Đồng bộ giữa các máy, xuất / khôi phục file'],
];
const settingsHead = title => `<div class="page-head"><div><a class="back" href="#/settings">Cài đặt</a><h1>${title}</h1></div></div>`;

async function viewSettings(sub, q = {}) {
  if (sub === 'shop') return viewSettingsShop(q);
  if (sub === 'payment') return viewSettingsPayment(q);
  if (sub === 'notifications') return viewSettingsNotify(q);
  if (sub === 'data') return viewSettingsData(q);
  if (q.focus === 'bank') return viewSettingsPayment(q);   // link cũ
  const s = await getSettings();
  const bankOk = s.bankBin && s.bankAccount;
  const status = {
    shop: esc(s.shopName),
    payment: bankOk ? `${esc(bankByBin(s.bankBin)?.short || s.bankName)} · ${esc(s.bankAccount)}` : '<span class="err-text">Chưa có tài khoản nhận tiền</span>',
    notifications: notifyEnabledHere() ? '<span class="ok-text">Đang bật trên máy này</span>' : 'Đang tắt trên máy này',
    data: s.lastBackupAt ? `Sao lưu gần nhất ${fmtDate(s.lastBackupAt)}` : 'Chưa tải file sao lưu',
  };
  render(`
    <div class="page-head"><h1>Cài đặt</h1></div>
    <div class="card no-pad settings-menu">
      ${SETTINGS_MENU.map(([k, t, d]) => `<a href="#/settings/${k}"><div><b>${t}</b><div class="muted">${d}</div><small>${status[k]}</small></div><span>›</span></a>`).join('')}
    </div>
    <a class="btn show-m mt" href="#/blacklist">Blacklist</a>`);
}

/* ---------- Cửa hàng ---------- */
async function viewSettingsShop() {
  const s = await getSettings();
  render(settingsHead('Cửa hàng') + `
    <form id="f" class="settings-page">
      <section class="card"><h3>Thông tin cửa hàng</h3>
        <label>Tên cửa hàng<input id="shopName" value="${esc(s.shopName)}"></label>
        <div class="row2"><label>Số điện thoại trên hoá đơn<input id="shopPhone" type="tel" value="${esc(s.shopPhone)}"></label>
          <label>Địa chỉ trên hoá đơn<input id="shopAddress" value="${esc(s.shopAddress)}"></label></div>
      </section>
      <section class="card"><h3>Quy định thuê mặc định</h3>
        <textarea id="rules" rows="4" aria-label="Quy định thuê">${esc(s.rules)}</textarea>
        <div class="hint">Chép vào mỗi đơn mới, sửa riêng cho từng đơn được.</div>
      </section>
      <section class="card"><h3>Giờ lấy & trả máy</h3>
        <label class="check"><input type="checkbox" id="earlyPickup" ${s.earlyPickup ? 'checked' : ''}> Cho lấy máy từ tối hôm trước</label>
        <div class="row2 mt">
          <label><span id="pickLbl">${s.earlyPickup ? 'Giờ lấy (tối hôm trước)' : 'Giờ lấy (ngày thuê)'}</span><input id="pickupAt" type="time" step="1800" value="${esc(s.pickupAt)}"></label>
          <label>Giờ trả (ngày cuối)<input id="returnAt" type="time" step="1800" value="${esc(s.returnAt)}"></label>
        </div>
        <div class="hint">Khi tạo đơn, chọn "Ngày thuê" là tự điền giờ lấy/trả. Ví dụ thuê 1 ngày 24/12: lấy 22:00 ngày 23/12, trả 22:00 ngày 24/12.</div>
      </section>
      <section class="card"><h3>Trả trễ & thời gian đệm</h3>
        <label>Ân hạn trả trễ
          <div class="row nowrap"><input id="lateGrace" type="number" min="0" value="${s.lateGraceUnit === 'hour' ? Math.round(s.lateGraceMin / 60 * 10) / 10 : s.lateGraceMin}">
            <div class="seg"><a href="javascript:void 0" data-gu="min" class="${s.lateGraceUnit === 'hour' ? '' : 'on'}">Phút</a><a href="javascript:void 0" data-gu="hour" class="${s.lateGraceUnit === 'hour' ? 'on' : ''}">Giờ</a></div></div></label>
        <div class="hint">Trả trễ không quá thời gian này thì không tính phí. Nhập 0 nếu không cho ân hạn, tối đa 24 giờ.</div>
        <label class="mt">Thời gian đệm giữa 2 đơn (phút)<input id="bufferMin" type="number" min="0" value="${s.bufferMin}"></label>
        <div class="hint">Máy được coi là bận thêm khoảng này trước và sau mỗi đơn (vệ sinh, sạc pin).</div>
      </section>
      <div class="row end"><button class="btn primary" type="submit">Lưu</button></div>
    </form>`);
  let graceUnit = s.lateGraceUnit === 'hour' ? 'hour' : 'min';
  $('#earlyPickup').onchange = e => { $('#pickLbl').textContent = e.target.checked ? 'Giờ lấy (tối hôm trước)' : 'Giờ lấy (ngày thuê)'; };
  $$('[data-gu]').forEach(a => a.onclick = () => { graceUnit = a.dataset.gu; $$('[data-gu]').forEach(x => x.classList.toggle('on', x === a)); });
  $('#f').onsubmit = async e => {
    e.preventDefault();
    const g = Math.max(0, parseFloat($('#lateGrace').value) || 0);
    await setSettings({
      shopName: $('#shopName').value.trim() || DEFAULT_SETTINGS.shopName,
      shopPhone: $('#shopPhone').value.trim(),
      shopAddress: $('#shopAddress').value.trim(),
      rules: $('#rules').value,
      bufferMin: Math.max(0, parseInt($('#bufferMin').value, 10) || 0),
      lateGraceMin: Math.min(24 * 60, Math.round(graceUnit === 'hour' ? g * 60 : g)),
      lateGraceUnit: graceUnit,
      earlyPickup: $('#earlyPickup').checked,
      pickupAt: $('#pickupAt').value || '22:00',
      returnAt: $('#returnAt').value || '22:00',
    });
    toast('Đã lưu');
  };
}

/* ---------- Thanh toán & hoá đơn ---------- */
async function viewSettingsPayment(q = {}) {
  const s = await getSettings();
  render(settingsHead('Thanh toán & hoá đơn') + `
    <form id="f" class="settings-page">
      <section class="card"><h3>Tài khoản nhận tiền</h3>
        <p class="muted">Dùng để tạo mã VietQR thu cọc và thu tiền trả đồ trên hoá đơn. App không giữ tiền; mã QR được tạo ngay trên máy.</p>
        <label>Ngân hàng<select id="bankBin"><option value="">Chọn ngân hàng</option>${BANKS.map(b => `<option value="${b[0]}" ${b[0] === s.bankBin ? 'selected' : ''}>${esc(b[1])} – ${esc(b[2])}</option>`).join('')}</select></label>
        <label>Số tài khoản<input id="bankAccount" inputmode="numeric" autocomplete="off" value="${esc(s.bankAccount)}"></label>
        <label>Tên chủ tài khoản<input id="bankOwner" autocomplete="off" value="${esc(s.bankOwner)}" placeholder="VD: NGUYEN VAN A"></label>
        <div id="qrPreview"></div>
      </section>
      <section class="card"><h3>Lời nhắn trên hoá đơn</h3>
        <p class="muted">Để trống thì dùng câu mặc định. Gõ <code>{khach}</code> để chèn tên khách.</p>
        <label>Hoá đơn xác nhận và thu cọc<textarea id="msgConfirm" rows="2" placeholder="${esc(MSG_CONFIRM)}">${esc(s.msgConfirm)}</textarea></label>
        <label>Hoá đơn thanh toán<textarea id="msgFinal" rows="2" placeholder="${esc(MSG_FINAL)}">${esc(s.msgFinal)}</textarea></label>
      </section>
      <div class="row end"><button class="btn primary" type="submit">Lưu</button></div>
    </form>`);
  const drawQr = () => {
    const bank = bankByBin($('#bankBin').value), acc = $('#bankAccount').value.replace(/\s/g, '');
    $('#qrPreview').innerHTML = bank && acc ? `<div class="qr-preview"><div class="iv-qr-box sm">${qrSvg(vietqrPayload({ bin: bank.bin, account: acc, amount: 0, content: '' }))}</div>
      <div class="muted">Mã QR thử (không kèm số tiền). Quét bằng app ngân hàng để kiểm tra đúng tên chủ tài khoản.</div></div>` : '';
  };
  $('#bankBin').addEventListener('change', drawQr);
  $('#bankAccount').addEventListener('input', drawQr);
  drawQr();
  if (q.focus === 'bank') { const b = $('#bankBin'); b.focus(); b.closest('.card').classList.add('flash'); }
  $('#f').onsubmit = async e => {
    e.preventDefault();
    const bank = bankByBin($('#bankBin').value);
    await setSettings({
      bankBin: bank ? bank.bin : '',
      bankName: bank ? bank.short : '',
      bankAccount: $('#bankAccount').value.replace(/\s/g, ''),
      bankOwner: $('#bankOwner').value.trim(),
      msgConfirm: $('#msgConfirm').value.trim(),
      msgFinal: $('#msgFinal').value.trim(),
    });
    toast('Đã lưu');
  };
}

/* ---------- Thông báo ---------- */
async function viewSettingsNotify() {
  const s = await getSettings();
  const on = notifyEnabledHere();
  const timeSel = (id, v) => `<select id="${id}" class="sm-select">${Array.from({ length: 48 }, (_, i) => `${String(Math.floor(i / 2)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`)
    .map(t => `<option ${t === v ? 'selected' : ''}>${t}</option>`).join('')}</select>`;
  const lead = s.notifyLeadMin || 30;
  const rows = [
    ['notifyPickup', 'Sắp đến giờ giao', `Báo trước ${lead} phút khi đơn chưa giao.`],
    ['notifyReturn', 'Sắp đến giờ nhận trả', `Báo trước ${lead} phút khi khách còn giữ máy.`],
    ['notifyOverdue', 'Quá hạn trả', `Báo sau giờ hẹn ${lead} phút nếu chưa nhận lại máy.`],
    ['notifyMorning', 'Tóm tắt buổi sáng', 'Lịch giao, nhận trả và đơn quá hạn hôm nay.', timeSel('morningAt', s.morningAt)],
    ['notifyEvening', 'Tổng kết cuối ngày', 'Việc đã xong, việc còn dở và lịch ngày mai.', timeSel('eveningAt', s.eveningAt)],
  ];
  render(settingsHead('Thông báo') + `
    <div class="settings-page">
      <section class="card no-pad">
        <h3 class="pad-h">Loại thông báo</h3>
        ${rows.map(([k, t, d, extra]) => `<div class="ntf-row">
          <label class="check"><input type="checkbox" data-ntf="${k}" ${s[k] ? 'checked' : ''}><div><b>${t}</b><div class="muted">${d}</div></div></label>${extra || ''}</div>`).join('')}
        <div class="ntf-row"><div><b>Báo trước / báo sau</b><div class="muted">Áp dụng cho giờ giao, nhận trả và quá hạn.</div></div>
          <select id="notifyLeadMin" class="sm-select">${[10, 15, 30, 60, 120].map(m => `<option value="${m}" ${m === lead ? 'selected' : ''}>${m < 60 ? m + ' phút' : m / 60 + ' giờ'}</option>`).join('')}</select></div>
      </section>
      <section class="card">
        <h3>Trên máy này <span class="${on ? 'ok-text' : 'muted'}">· ${on ? 'Đang bật' : 'Đang tắt'}</span></h3>
        <div class="row">
          ${on ? '<button class="btn" id="ntfTest">Gửi thử</button><button class="btn" id="ntfOff">Tắt</button>' : '<button class="btn primary" id="ntfOn">Bật thông báo</button>'}
        </div>
        <div class="hint mt">Thông báo tạo ngay trên máy, không gửi dữ liệu khách đi đâu.</div>
        <div class="hint">Chỉ nhắc khi app đang mở. iPhone: Safari → Chia sẻ → <b>Thêm vào MH chính</b>, mở Pixie từ đó rồi bật.</div>
      </section>
    </div>`);
  const save = async patch => { await setSettings(patch); toast('Đã lưu'); };
  $$('[data-ntf]').forEach(cb => cb.onchange = () => save({ [cb.dataset.ntf]: cb.checked }));
  ['morningAt', 'eveningAt'].forEach(id => $('#' + id).onchange = e => save({ [id]: e.target.value }));
  $('#notifyLeadMin').onchange = e => save({ notifyLeadMin: +e.target.value });
  if ($('#ntfOn')) $('#ntfOn').onclick = async () => { if (await enableNotify()) { toast('Đã bật thông báo trên máy này'); notifyTick(); viewSettingsNotify(); } };
  if ($('#ntfOff')) $('#ntfOff').onclick = () => { disableNotify(); toast('Đã tắt thông báo trên máy này'); viewSettingsNotify(); };
  if ($('#ntfTest')) $('#ntfTest').onclick = () => showNotify('Pixie: thông báo thử', 'Thông báo đã hoạt động trên máy này.', '#/settings/notifications', 'test');
}

/* ---------- Dữ liệu & sao lưu ---------- */
async function viewSettingsData() {
  const s = await getSettings();
  const empty = (await db.products.count()) === 0 && (await db.orders.count()) === 0;
  let usage = '';
  if (navigator.storage && navigator.storage.estimate) {
    const est = await navigator.storage.estimate();
    usage = `Đã dùng khoảng ${(est.usage / 1048576).toFixed(1)} MB.`;
  }
  const persisted = navigator.storage && navigator.storage.persisted ? await navigator.storage.persisted() : false;
  render(settingsHead('Dữ liệu & sao lưu') + `
    <div class="settings-page">
      <section class="card" id="syncCard"><h3>Đồng bộ giữa các máy</h3>
        ${CLOUD_URL ? (() => { const i = syncInfo(); return `
          <p><span class="sync-dot ${i.cls}"></span> <b>${i.label}</b> · ${esc(i.who)}</p>
          ${i.error ? `<p class="err-text">${esc(i.error)}</p>` : ''}
          <p class="muted">Đăng nhập cùng một email trên điện thoại và máy tính để thấy chung dữ liệu. Mất mạng vẫn dùng bình thường, có mạng lại sẽ tự đồng bộ. Ảnh giao/nhận chỉ lưu trên máy chụp.</p>
          <div class="row"><button class="btn" id="btnSync">Đồng bộ ngay</button><button class="btn danger-outline" id="btnLogout">Đăng xuất</button></div>`; })()
        : `<p>Chưa bật. Dữ liệu chỉ nằm trên máy này.</p><p class="muted">Điền địa chỉ database Dexie Cloud vào <code>js/config.js</code> để bật đồng bộ.</p>`}
      </section>
      <section class="card"><h3>Sao lưu</h3>
        <p>${CLOUD_URL ? 'Dữ liệu đã có bản trên cloud, nhưng vẫn nên xuất file định kỳ để phòng khi xoá nhầm.' : 'Toàn bộ dữ liệu nằm trong trình duyệt này. Xoá dữ liệu trình duyệt hoặc đổi máy mà chưa sao lưu thì <b>mất hết</b>.'}</p>
        <p class="muted">Lần xuất gần nhất: ${s.lastBackupAt ? fmtDT(s.lastBackupAt) + ' ' + new Date(s.lastBackupAt).getFullYear() : 'chưa có'}</p>
        <div class="row"><button class="btn primary" id="btnExport">Xuất file sao lưu</button>
          <label class="btn">Khôi phục từ file<input type="file" id="fileImport" accept="application/json,.json" hidden></label></div>
        <div class="hint">File sao lưu có thông tin khách và số tiền, không mã hoá. Cất ở nơi chỉ bạn mở được.</div>
      </section>
      <section class="card"><h3>Máy này</h3>
        <p>${usage} ${persisted ? '<span class="ok-text">Trình duyệt đã đồng ý giữ dữ liệu lâu dài.</span>' : 'Trình duyệt có thể tự xoá dữ liệu khi máy thiếu dung lượng.'}</p>
        ${persisted ? '' : '<button class="btn" id="btnPersist">Yêu cầu giữ dữ liệu</button>'}
      </section>
      ${empty ? `<section class="card"><h3>Dữ liệu mẫu</h3><p>Nạp vài máy ảnh, khách và đơn mẫu để thử app.</p><button class="btn" id="btnSeed">Nạp dữ liệu mẫu</button></section>` : ''}
    </div>`);
  if ($('#btnSync')) $('#btnSync').onclick = async () => {
    try { await db.cloud.sync({ wait: true, purpose: 'pull' }); toast('Đã đồng bộ'); } catch (err) { toast('Không đồng bộ được: ' + err.message, 'err'); }
    viewSettingsData();
  };
  if ($('#btnLogout')) $('#btnLogout').onclick = async () => {
    const ok = await confirmBox('Đăng xuất khỏi máy này? Dữ liệu đã đồng bộ vẫn nằm trên cloud, đăng nhập lại sẽ tải về.', { okText: 'Đăng xuất', danger: true });
    if (!ok) return;
    try { await db.cloud.logout(); } catch (err) { return toast('Chưa đăng xuất được: ' + err.message + '. Hãy đồng bộ xong rồi thử lại.', 'err'); }
    location.reload();
  };
  $('#btnExport').onclick = async () => { await exportBackup(); viewSettingsData(); };
  $('#fileImport').onchange = e => { const f = e.target.files[0]; if (f) importBackup(f); e.target.value = ''; };
  const bp = $('#btnPersist');
  if (bp) bp.onclick = async () => {
    const ok = navigator.storage && navigator.storage.persist ? await navigator.storage.persist() : false;
    toast(ok ? 'Trình duyệt đã đồng ý giữ dữ liệu' : 'Trình duyệt chưa đồng ý (thử cài app ra màn hình chính)', ok ? 'ok' : 'err');
    viewSettingsData();
  };
  const bs = $('#btnSeed');
  if (bs) bs.onclick = seedDemo;
}

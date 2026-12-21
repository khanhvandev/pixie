'use strict';
/* Cài đặt cửa hàng + sao lưu / khôi phục + dữ liệu mẫu */

async function exportBackup() {
  const data = { app: 'pixie', version: 1, exportedAt: Date.now(), tables: {} };
  for (const t of db.tables) data.tables[t.name] = await t.toArray();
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
  await db.transaction('rw', db.tables, async () => {
    for (const t of db.tables) {
      await t.clear();
      const rows = data.tables[t.name];
      if (Array.isArray(rows) && rows.length) await t.bulkAdd(rows);
    }
  });
  toast('Đã khôi phục dữ liệu');
  route();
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
      order(2, 2, 48 + 14, 24, 'held'),
      order(1, 3, 24 * 4 + 9, 48, 'confirmed'),
    ]);
    await db.settings.put({ key: 'orderSeq', value: seq });
  });
  toast('Đã nạp dữ liệu mẫu');
  location.hash = '#/calendar';
}

async function viewSettings() {
  const s = await getSettings();
  const empty = (await db.products.count()) === 0 && (await db.orders.count()) === 0;
  let usage = '';
  if (navigator.storage && navigator.storage.estimate) {
    const est = await navigator.storage.estimate();
    usage = `Đã dùng khoảng ${(est.usage / 1048576).toFixed(1)} MB.`;
  }
  const persisted = navigator.storage && navigator.storage.persisted ? await navigator.storage.persisted() : false;

  render(`
    <div class="page-head"><h1>Cài đặt & sao lưu</h1></div>
    <div class="grid2">
      <form class="card col" id="f"><h3>Cửa hàng</h3>
        <label>Tên cửa hàng<input id="shopName" value="${esc(s.shopName)}"></label>
        <div class="row2"><label>Điện thoại<input id="shopPhone" value="${esc(s.shopPhone)}"></label>
          <label>Địa chỉ<input id="shopAddress" value="${esc(s.shopAddress)}"></label></div>
        <label>Quy định thuê mặc định<textarea id="rules" rows="4">${esc(s.rules)}</textarea></label>
        <div class="row2">
          <label>Thời gian đệm giữa 2 đơn (phút)<input id="bufferMin" type="number" min="0" value="${s.bufferMin}"></label>
          <label>Cho phép trả trễ không tính phí (phút)<input id="lateGraceMin" type="number" min="0" value="${s.lateGraceMin}"></label>
        </div>
        <div class="hint">Thời gian đệm dùng để vệ sinh, sạc pin, kiểm máy giữa hai lần thuê. Máy được coi là bận thêm khoảng này trước và sau mỗi đơn.</div>
        <h3 class="mt">Tài khoản nhận tiền</h3>
        <div class="row2"><label>Ngân hàng<input id="bankName" value="${esc(s.bankName)}" placeholder="VD: Vietcombank"></label>
          <label>Số tài khoản<input id="bankAccount" value="${esc(s.bankAccount)}"></label></div>
        <label>Chủ tài khoản<input id="bankOwner" value="${esc(s.bankOwner)}"></label>
        <div class="row end"><button class="btn primary" type="submit">Lưu cài đặt</button></div>
      </form>
      <div class="col">
        <section class="card"><h3>Sao lưu</h3>
          <p>Toàn bộ dữ liệu nằm trong trình duyệt này (IndexedDB). Xoá dữ liệu trình duyệt hoặc đổi máy mà chưa sao lưu thì <b>mất hết</b>.</p>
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
      </div>
    </div>`);

  $('#f').onsubmit = async e => {
    e.preventDefault();
    await setSettings({
      shopName: $('#shopName').value.trim() || DEFAULT_SETTINGS.shopName,
      shopPhone: $('#shopPhone').value.trim(),
      shopAddress: $('#shopAddress').value.trim(),
      rules: $('#rules').value,
      bufferMin: Math.max(0, parseInt($('#bufferMin').value, 10) || 0),
      lateGraceMin: Math.max(0, parseInt($('#lateGraceMin').value, 10) || 0),
      bankName: $('#bankName').value.trim(),
      bankAccount: $('#bankAccount').value.trim(),
      bankOwner: $('#bankOwner').value.trim(),
    });
    toast('Đã lưu cài đặt');
  };
  $('#btnExport').onclick = async () => { await exportBackup(); viewSettings(); };
  $('#fileImport').onchange = e => { const f = e.target.files[0]; if (f) importBackup(f); e.target.value = ''; };
  const bp = $('#btnPersist');
  if (bp) bp.onclick = async () => {
    const ok = navigator.storage && navigator.storage.persist ? await navigator.storage.persist() : false;
    toast(ok ? 'Trình duyệt đã đồng ý giữ dữ liệu' : 'Trình duyệt chưa đồng ý (thử cài app ra màn hình chính)', ok ? 'ok' : 'err');
    viewSettings();
  };
  const bs = $('#btnSeed');
  if (bs) bs.onclick = seedDemo;
}

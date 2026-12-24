'use strict';
/* Trang Tổng quan: doanh thu tháng, việc hôm nay, doanh thu 6 tháng, máy được thuê, tài sản */

/** Một dòng đơn (dùng ở trang tài sản, khách hàng) */
function orderRow(o, field, label) {
  return `<a class="list-item" href="#/orders/${o.id}">
    <div><b>${esc(o.code)}</b> · ${esc(o.customerName || 'Khách lẻ')}
      <div class="muted">${esc(itemsText(o))}</div></div>
    <div class="right"><div>${label ? label + ' ' : ''}${fmtDT(o[field])}</div>${badge(dispStatus(o))}</div>
  </a>`;
}

let homeRange = 30;   // số ngày cho khối "Máy được thuê"
let freeWeek = 0;    // khối "Lịch trống": 0 = 7 ngày từ hôm nay, 1 = 7 ngày sau đó…

function monthStartOf(ts, add = 0) { const d = new Date(ts); d.setDate(1); d.setHours(0, 0, 0, 0); d.setMonth(d.getMonth() + add); return d.getTime(); }

async function viewHome() {
  const s = await getSettings();
  const now = Date.now();
  const tomorrow = addDays(startOfDay(now), 1);
  const orders = await db.orders.toArray();
  const units = (await db.units.toArray()).filter(u => u.status !== 'sold');
  const by = f => (a, b) => a[f] - b[f];

  /* ---- doanh thu tháng này, so với cùng kỳ tháng trước ---- */
  const revIn = (from, to) => orders.filter(o => { const d = rentDay(o); return d >= from && d < to; });
  const sumRev = list => list.reduce((a, o) => a + orderRevenue(o), 0);
  const m0 = monthStartOf(now), m1 = monthStartOf(now, 1), mPrev = monthStartOf(now, -1);
  const thisMonth = revIn(m0, m1);
  const revenue = sumRev(thisMonth);
  const expected = thisMonth.reduce((a, o) => a + orderExpected(o), 0);
  const prevSame = sumRev(revIn(mPrev, Math.min(m0, addDays(mPrev, new Date(now).getDate()))));
  const cmp = prevSame
    ? (() => { const p = Math.round((revenue - prevSame) / prevSame * 100); return `<span class="${p >= 0 ? 'up' : 'down'}">${p >= 0 ? '▲' : '▼'} ${Math.abs(p)}%</span> so với cùng kỳ tháng trước`; })()
    : 'Chưa có tháng trước để so sánh';

  const renting = orders.filter(o => o.status === 'rented');
  const overdue = renting.filter(o => o.endAt < now);
  const depositHeld = orders.reduce((a, o) => {
    if (['completed', 'cancelled', 'draft'].includes(o.status)) return a;
    const dep = o.deposit && o.deposit.received ? o.deposit.amount || 0 : 0;
    const bd = bdAmt(o);
    return a + dep + bd;
  }, 0);

  /* ---- việc hôm nay ---- */
  const tasks = [
    ...orders.filter(o => o.status === 'confirmed' && o.startAt < tomorrow).map(o => ({ o, t: o.startAt, kind: o.startAt < now - HOUR ? 'Trễ giao' : 'Giao máy', cls: o.startAt < now - HOUR ? 'late' : 'out' })),
    ...renting.filter(o => o.endAt < tomorrow).map(o => ({ o, t: o.endAt, kind: o.endAt < now ? 'Quá hạn trả' : 'Nhận lại', cls: o.endAt < now ? 'late' : 'in' })),
    ...orders.filter(o => o.status === 'returned').map(o => ({ o, t: o.ret ? o.ret.at : o.endAt, kind: 'Chờ thanh toán', cls: 'pay' })),
  ].sort(by('t'));

  /* ---- việc ngày mai ---- */
  const dayAfter = addDays(tomorrow, 1);
  const tasksTmr = [
    ...orders.filter(o => o.status === 'confirmed' && o.startAt >= tomorrow && o.startAt < dayAfter).map(o => ({ o, t: o.startAt, kind: 'Giao máy', cls: 'out' })),
    ...renting.filter(o => o.endAt >= tomorrow && o.endAt < dayAfter).map(o => ({ o, t: o.endAt, kind: 'Nhận lại', cls: 'in' })),
  ].sort(by('t'));
  const taskRow = ({ o, t, kind, cls }) => `
            <a class="task" href="#/orders/${encodeURIComponent(o.id)}">
              <span class="task-kind ${cls}">${kind}</span>
              <div class="task-main"><b>${esc(o.customerName || 'Khách lẻ')}</b> <span class="muted">· ${esc(o.code)} · ${esc(itemsText(o))}</span></div>
              <span class="task-time">${t >= startOfDay(now) && t < dayAfter ? fmtTime(t) : fmtDT(t)}</span>
            </a>`;

  /* ---- doanh thu 6 tháng ---- */
  const months = Array.from({ length: 6 }, (_, i) => {
    const from = monthStartOf(now, i - 5), to = monthStartOf(now, i - 4);
    return { label: 'T' + (new Date(from).getMonth() + 1), v: sumRev(revIn(from, to)), cur: i === 5 };
  });
  const maxV = Math.max(1, ...months.map(m => m.v));

  /* ---- tài sản ---- */
  const rentedUnits = new Set(renting.flatMap(o => o.items.map(i => i.unitId)).filter(Boolean));
  const unitsActive = units.filter(u => !['lost', 'retired'].includes(u.status));
  const nRented = unitsActive.filter(u => rentedUnits.has(u.id)).length;
  const nMaint = unitsActive.filter(u => u.status === 'maintenance').length;
  const nFree = unitsActive.filter(u => u.status === 'available' && !rentedUnits.has(u.id)).length;

  const needBackup = orders.length > 0 && (!s.lastBackupAt || now - s.lastBackupAt > 30 * DAY);

  render(`
    <div class="page-head"><h1>Xin chào, ${esc(s.shopName)}!</h1></div>
    ${units.length === 0 ? `<div class="card notice">Bắt đầu bằng cách <a href="#/assets/new">thêm tài sản (máy ảnh, lens…)</a>.</div>` : ''}
    <div class="home">
      <div class="col">
        <section class="hero">
          <div class="hero-top">
            <small>Doanh thu tháng ${new Date(now).getMonth() + 1} (tính theo ngày lấy máy)</small>
            <div class="hero-amt">${money(revenue)}</div>
            <div class="hero-sub">${cmp}${expected ? ` · dự kiến thêm ${money(expected)} từ đơn đã đặt / đang thuê` : ''}</div>
          </div>
          <div class="hero-stats">
            <a href="#/orders?status=rented"><b>${renting.length}</b><small>đang thuê</small></a>
            <a href="#/orders?status=overdue" class="${overdue.length ? 'warn' : ''}"><b>${overdue.length}</b><small>quá hạn</small></a>
            <div><b>${money(depositHeld)}</b><small>cọc đang giữ</small></div>
          </div>
        </section>
        <section class="card">
          <h3>Việc hôm nay (${tasks.length})</h3>
          ${tasks.length ? tasks.map(taskRow).join('') : '<div class="muted">Hôm nay không có việc nào cần xử lý.</div>'}
        </section>
        <section class="card">
          <h3>Việc ngày mai · ${fmtDate(tomorrow).slice(0, 5)} (${tasksTmr.length})</h3>
          ${tasksTmr.length ? tasksTmr.map(taskRow).join('') : '<div class="muted">Ngày mai chưa có lịch giao / nhận.</div>'}
        </section>
        <section class="card">
          <div class="row between"><h3>Lịch trống</h3>
            <div class="fw-nav"><button class="btn sm" id="fwPrev" aria-label="Tuần trước">‹</button><span id="fwLabel"></span><button class="btn sm" id="fwNext" aria-label="Tuần sau">›</button></div></div>
          <div id="freeWeek"></div>
        </section>
        ${needBackup ? `<div class="hint">${s.lastBackupAt ? 'Đã hơn 30 ngày chưa tải file sao lưu.' : 'Bạn chưa tải file sao lưu lần nào.'} <a href="#/settings">Sao lưu ngay</a></div>` : ''}
      </div>
      <div class="col">
        <section class="card">
          <h3>Doanh thu 6 tháng</h3>
          <a class="bars" href="#/reports">${months.map(m => `
            <div class="bar-col ${m.cur ? 'cur' : ''}" title="${m.label}: ${money(m.v)}">
              <small>${m.v ? moneyShort(m.v) : '0'}</small>
              <div class="bar-track"><i style="height:${Math.round(m.v / maxV * 100)}%"></i></div>
              <span>${m.label}</span>
            </div>`).join('')}</a>
        </section>
        <section class="card">
          <div class="row between"><h3>Máy được thuê</h3>
            <select id="homeRange" class="sm-select">${[[7, '7 ngày qua'], [30, '30 ngày qua'], [90, '90 ngày qua']].map(([d, l]) => `<option value="${d}" ${d === homeRange ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
          <div id="topUnits"></div>
        </section>
        <section class="card">
          <div class="row between"><h3>Tài sản</h3><a href="#/assets">Xem tất cả →</a></div>
          <div class="asset-grid">
            <div><b>${unitsActive.length}</b><small>Tổng tài sản</small></div>
            <div class="on"><b>${nRented}</b><small>Đang thuê</small></div>
            <div><b>${nFree}</b><small>Còn trống</small></div>
            <div><b>${nMaint}</b><small>Đang bảo trì</small></div>
          </div>
        </section>
      </div>
    </div>`);

  const drawTop = () => {
    const from = startOfDay(now) - homeRange * DAY;
    const counted = orders.filter(o => !['draft', 'cancelled'].includes(o.status) && rentDay(o) >= from && rentDay(o) <= now);
    const stat = new Map(units.map(u => [u.id, { u, n: 0, rev: 0 }]));
    counted.forEach(o => {
      const rev = revenueByUnit(o, orderRevenue(o) || orderExpected(o));
      (o.items || []).forEach(it => { const x = stat.get(it.unitId); if (x) { x.n++; x.rev += rev[it.unitId] || 0; } });
    });
    const list = [...stat.values()].sort((a, b) => b.n - a.n || b.rev - a.rev);
    const used = list.filter(x => x.n), idle = list.filter(x => !x.n);
    const maxN = Math.max(1, ...used.map(x => x.n));
    $('#topUnits').innerHTML = `
      ${used.length ? used.map(x => `
        <a class="top-row" href="#/assets/${encodeURIComponent(x.u.productId)}">
          <div class="row between"><span>${esc(unitLabel(x.u))}</span><span class="muted">${x.n} lượt · ${moneyShort(x.rev)}</span></div>
          <div class="top-bar"><i style="width:${Math.round(x.n / maxN * 100)}%"></i></div></a>`).join('') : '<div class="muted">Chưa có lượt thuê nào trong kỳ này.</div>'}
      ${idle.length ? `<div class="sub mt">Chưa có lượt thuê</div>${idle.map(x => `<div class="row between idle-row"><span>${esc(unitLabel(x.u))}</span><span class="muted">${esc(UNIT_STATUS[x.u.status] || '')}</span></div>`).join('')}` : ''}`;
  };
  /* ---- lịch trống 7 ngày ---- */
  const buf = (Number(s.bufferMin) || 0) * MIN;
  const WD = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
  const freeUnits = units.filter(u => !['lost', 'retired'].includes(u.status));
  const drawFree = () => {
    const d0 = addDays(startOfDay(now), freeWeek * 7);
    const days = Array.from({ length: 7 }, (_, i) => addDays(d0, i));
    $('#fwLabel').textContent = freeWeek === 0 ? '7 ngày tới' : `${fmtDate(days[0]).slice(0, 5)} – ${fmtDate(days[6]).slice(0, 5)}`;
    $('#fwPrev').disabled = freeWeek === 0;
    if (!freeUnits.length) { $('#freeWeek').innerHTML = '<div class="muted">Chưa có máy nào.</div>'; return; }
    // khoảng bận của từng máy (kể cả thời gian đệm)
    const busy = new Map(freeUnits.map(u => [u.id, []]));
    const eveOut = new Map();   // "unitId|ngày" → đơn lấy máy tối ngày đó (để nhắc)
    orders.forEach(o => {
      if (!isBlocking(o, now)) return;
      const [os, oe] = occupiedRange(o, now);
      // Tính theo ngày thuê: lấy trước 12h → cả ngày lấy là ngày thuê; trả từ 12h → cả ngày trả là ngày thuê
      // (VD trả 20h ngày 26 = thuê hết ngày 26). Lấy chiều/tối (kể cả tối hôm trước) → phần trước giờ lấy vẫn trống.
      const sd = startOfDay(os), ed = startOfDay(oe);
      // lấy tối hôm trước (từ 18h, thuê sang ngày sau) → ngày lấy vẫn tính là ngày trống
      const eve = os - sd >= 18 * HOUR && oe > sd + DAY + 2 * HOUR;
      const a = eve ? sd + DAY : os - sd < 12 * HOUR ? sd : os - buf;
      const b = oe - ed >= 12 * HOUR ? ed + DAY : oe + buf;
      (o.items || []).forEach(it => {
        const l = busy.get(it.unitId); if (!l) return;
        l.push([a, b, o]);
        if (eve) eveOut.set(it.unitId + '|' + sd, [os, o]);
      });
    });
    const freeCount = days.map(() => 0);
    const cell = (u, d, i) => {
      const from = Math.max(d, i === 0 && freeWeek === 0 ? now : d), to = addDays(d, 1);
      const ev = eveOut.get(u.id + '|' + d);
      const evNote = ev ? ` · tối ${fmtTime(ev[0])} khách ${ev[1].code} lấy máy` : '';
      const title = `${unitLabel(u)} · ${WD[new Date(d).getDay()]} ${fmtDate(d).slice(0, 5)}`;
      if (u.status === 'maintenance') return `<button class="fw-c off" data-t="${esc(title)}: đang bảo trì">–</button>`;
      const hit = busy.get(u.id).filter(([a, b]) => a < to && b > from).map(([a, b, o]) => [Math.max(a, from), Math.min(b, to), o]).sort((x, y) => x[0] - y[0]);
      if (!hit.length) {
        freeCount[i]++;
        return `<button class="fw-c free${ev ? ' eve' : ''}" data-t="${esc(title)}: trống cả ngày${esc(evNote)}"${ev ? ` data-order="#/orders/${encodeURIComponent(ev[1].id)}"` : ''} data-new="#/orders/new?d=${toInputDate(d)}&unit=${encodeURIComponent(u.id)}">✓</button>`;
      }
      // khoảng trống còn lại trong ngày (bỏ khúc < 2 tiếng)
      const gaps = []; let cur = from;
      hit.forEach(([a, b]) => { if (a - cur >= 2 * HOUR) gaps.push([cur, a]); cur = Math.max(cur, b); });
      if (to - cur >= 2 * HOUR) gaps.push([cur, to]);
      const codes = [...new Set(hit.map(h => h[2].code))].join(', ');
      if (!gaps.length) return `<button class="fw-c busy" data-t="${esc(title)}: bận cả ngày (${esc(codes)})" data-order="#/orders/${encodeURIComponent(hit[0][2].id)}"></button>`;
      const gt = gaps.map(([a, b]) => `${fmtTime(a)}–${b >= to ? '24:00' : fmtTime(b)}`).join(', ');
      return `<button class="fw-c part" data-t="${esc(title)}: trống ${gt} · bận ${esc(codes)}" data-new="#/orders/new?d=${toInputDate(d)}&unit=${encodeURIComponent(u.id)}" data-order="#/orders/${encodeURIComponent(hit[0][2].id)}">½</button>`;
    };
    const rows = freeUnits.map(u => `<div class="fw-row"><span class="fw-u">${esc(unitLabel(u))}</span>${days.map((d, i) => cell(u, d, i)).join('')}</div>`).join('');
    const head = `<div class="fw-row fw-head"><span class="fw-u"></span>${days.map((d, i) => `<span class="${new Date(d).getDay() % 6 === 0 ? 'we' : ''}"><small>${i === 0 && freeWeek === 0 ? 'Nay' : WD[new Date(d).getDay()]}</small>${new Date(d).getDate()}</span>`).join('')}</div>`;
    const foot = `<div class="fw-row fw-foot"><span class="fw-u">Máy trống</span>${freeCount.map(n => `<span class="${n ? 'ok' : 'none'}">${n}</span>`).join('')}</div>`;
    $('#freeWeek').innerHTML = `<div class="fw">${head}${rows}${foot}</div>
      <div class="fw-info muted" id="fwInfo">Bấm vào một ô để xem giờ trống.</div>
      <div class="fw-legend"><span><i class="fw-c free">✓</i> trống cả ngày</span><span><i class="fw-c free eve">✓</i> trống, tối có khách lấy máy</span><span><i class="fw-c part">½</i> trống một phần</span><span><i class="fw-c busy"></i> bận</span></div>`;
  };
  $('#freeWeek').onclick = e => {
    const c = e.target.closest('button.fw-c'); if (!c) return;
    const old = $('#freeWeek .fw-c.sel'); if (old) old.classList.toggle('sel', false);
    c.classList.add('sel');
    const info = $('#fwInfo'); info.classList.toggle('muted', false);
    info.innerHTML = `<span>${esc(c.dataset.t)}</span>${c.dataset.order ? `<a href="${c.dataset.order}">Xem đơn</a>` : ''}${c.dataset.new ? `<a class="btn sm primary" href="${c.dataset.new}">+ Tạo đơn</a>` : ''}`;
  };
  $('#fwPrev').onclick = () => { if (freeWeek > 0) { freeWeek--; drawFree(); } };
  $('#fwNext').onclick = () => { freeWeek++; drawFree(); };
  drawFree();

  $('#homeRange').onchange = e => { homeRange = +e.target.value; drawTop(); };
  drawTop();
}

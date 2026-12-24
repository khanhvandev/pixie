'use strict';
/* Lịch thuê: xem theo Tuần / Tháng */

let calUnit = '';   // lọc theo máy (giống lịch riêng từng máy trong sheet)
function calLink(view, ts) { return `#/calendar?view=${view || 'units'}&d=${toInputDate(ts)}${calUnit ? '&u=' + encodeURIComponent(calUnit) : ''}`; }

document.addEventListener('change', e => {
  if (e.target.id !== 'calUnit') return;
  const q = Object.fromEntries(new URLSearchParams(location.hash.split('?')[1] || ''));
  calUnit = e.target.value;
  location.hash = calLink(q.view || 'units', q.d ? fromInputDate(q.d) : startOfDay(Date.now()));
});

async function viewCalendar(_, q) {
  const view = ['week', 'month'].includes(q.view) ? q.view : 'units';
  calUnit = q.u || '';
  const units = (await db.units.toArray()).sort((a, b) => (a.status === 'sold') - (b.status === 'sold') || unitLabel(a).localeCompare(unitLabel(b), 'vi'));
  const base = q.d ? (fromInputDate(q.d) || startOfDay(Date.now())) : startOfDay(Date.now());
  const now = Date.now();
  let from, to, title, prev, next, month;

  if (view === 'week') {
    const dow = (new Date(base).getDay() + 6) % 7;
    from = addDays(base, -dow);
    to = addDays(from, 7);
    title = `${fmtDate(from).slice(0, 5)} – ${fmtDate(addDays(to, -1))}`;
    prev = addDays(from, -7); next = addDays(from, 7);
  } else {
    const d = new Date(base); d.setDate(1);
    month = d.getMonth();
    const first = d.getTime();
    if (view === 'units') {
      from = first;
      const e = new Date(first); e.setMonth(e.getMonth() + 1); to = startOfDay(e.getTime());
    } else {
      from = addDays(first, -((d.getDay() + 6) % 7));
      to = addDays(from, 42);
    }
    title = `Tháng ${month + 1}/${d.getFullYear()}`;
    const p = new Date(first); p.setMonth(p.getMonth() - 1); prev = p.getTime();
    const n = new Date(first); n.setMonth(n.getMonth() + 1); next = n.getTime();
  }

  const all = await db.orders.toArray();
  const orders = all
    .filter(o => !['draft', 'cancelled'].includes(o.status) && effStatus(o, now) !== 'expired')
    .filter(o => view === 'units' || !calUnit || o.items.some(i => i.unitId === calUnit))
    .map(o => {
      // Đang thuê: từ lúc giao tới giờ trả (hoặc bây giờ nếu quá hạn).
      // Đã nhận lại: theo giờ giao và giờ nhận lại thực tế. Còn lại: theo lịch hẹn.
      let s = o.startAt, e = o.endAt;
      if (o.status === 'rented') [s, e] = occupiedRange(o, now);
      else if (o.ret) { s = o.handover ? o.handover.at : o.startAt; e = Math.max(o.ret.at, s + MIN); }
      const st = dispStatus(o, now);
      // Lấy máy tối hôm trước (từ 18h, thuê qua hết ngày sau): ô lịch chỉ tô từ ngày thuê thật
      const sod = startOfDay(s);
      const eve = s - sod >= 18 * HOUR && e > sod + DAY + 2 * HOUR;
      const ds = eve ? sod + DAY : s;
      return { o, s, e, ds, eve, st, past: st === 'completed' || st === 'returned' };
    })
    .filter(x => x.s < to && x.e > from)
    .sort((a, b) => a.s - b.s);

  const head = `
    <div class="page-head"><h1>Lịch thuê</h1></div>
    <div class="toolbar">
      <div class="row">
        <a class="btn" href="${calLink(view, prev)}">‹</a>
        <a class="btn" href="${calLink(view, startOfDay(now))}">Hôm nay</a>
        <a class="btn" href="${calLink(view, next)}">›</a>
        <b class="cal-title">${title}</b>
      </div>
      <div class="row">${view === 'units' ? '' : `<select id="calUnit"><option value="">Tất cả máy</option>${units.map(u => `<option value="${u.id}" ${u.id === calUnit ? 'selected' : ''}>${esc(unitLabel(u))}${u.status === 'sold' ? ' (đã bán)' : ''}</option>`).join('')}</select>`}
      <div class="seg">
        <a class="${view === 'units' ? 'on' : ''}" href="${calLink('units', base)}">Theo máy</a>
        <a class="${view === 'week' ? 'on' : ''}" href="${calLink('week', base)}">Tuần</a>
        <a class="${view === 'month' ? 'on' : ''}" href="${calLink('month', base)}">Tháng</a>
      </div></div>
    </div>
    <div class="legend cal-legend">${['booked', 'nodep', 'rented', 'overdue', 'returned', 'completed']
      .map(k => `<span class="lg ${STATUS[k].cls}">${STATUS[k].label}</span>`).join('')}</div>`;

  const today = startOfDay(now);
  const evCls = x => `${STATUS[x.st].cls}${x.past ? ' past' : ''}`;
  const evTip = ({ o, st }) => `${o.code} · ${o.customerName || 'Khách lẻ'}\n${fmtDT(o.startAt)} → ${fmtDT(o.endAt)}${o.days ? ' (' + daysText(o.days) + ')' : ''}\n${itemsText(o)}\n${STATUS[st].label}`;

  if (view === 'units') { renderUnitTimeline(head, orders, units, from, to, today, now, evCls, evTip); return; }

  if (view === 'week') {
    const days = Array.from({ length: 7 }, (_, i) => addDays(from, i));
    const bars = orders.filter(x => x.e > from && x.ds < to).map(({ o, ds, e, st, eve }) => {
      const s = ds;
      const c0 = Math.max(0, Math.floor((s - from) / DAY));
      const c1 = Math.min(7, Math.max(c0 + 1, Math.ceil((e - from) / DAY)));
      return `<a class="bar ${STATUS[st].cls}" style="grid-column:${c0 + 1} / ${c1 + 1}" href="#/orders/${o.id}"
        title="${esc(o.code)} · ${fmtDT(o.startAt)} → ${fmtDT(o.endAt)}">${eve && s >= from ? eveMark(o) : ''}${esc(o.code)} · ${esc(o.customerName || 'Khách lẻ')} <span class="bar-items">${esc(itemsText(o))}</span></a>`;
    }).join('');

    const events = days.map(d => {
      const d1 = addDays(d, 1);
      const ev = [];
      orders.forEach(({ o, st }) => {
        if (o.startAt >= d && o.startAt < d1 && !o.handover) ev.push({ t: o.startAt, html: `<a class="ev ${STATUS[st].cls}" href="#/orders/${o.id}"><b>${fmtTime(o.startAt)}</b> Giao · ${esc(o.code)}</a>` });
        if (o.endAt >= d && o.endAt < d1 && !o.ret) ev.push({ t: o.endAt, html: `<a class="ev ${STATUS[st].cls}" href="#/orders/${o.id}"><b>${fmtTime(o.endAt)}</b> Nhận lại · ${esc(o.code)}</a>` });
      });
      return `<div class="day-col ${d === today ? 'today' : ''}">${ev.sort((a, b) => a.t - b.t).map(x => x.html).join('') || '<span class="muted">—</span>'}</div>`;
    }).join('');

    // Điện thoại: danh sách theo ngày thay cho lưới 7 cột
    const agenda = days.map((d, i) => {
      const d1 = addDays(d, 1);
      const list = orders.filter(x => x.s < d1 && x.e > d).map(x => {
        const { o } = x;
        const tags = [];
        if (o.startAt >= d && o.startAt < d1) tags.push(`Giao ${fmtTime(o.startAt)}`);
        if (o.endAt >= d && o.endAt < d1) tags.push(`Nhận lại ${fmtTime(o.endAt)}`);
        return `<a class="ag-item" href="#/orders/${encodeURIComponent(o.id)}">
          <i class="ag-dot ${evCls(x)}"></i>
          <div class="ag-main"><b>${esc(o.customerName || 'Khách lẻ')}</b><div class="muted">${esc(shortUnits(o))} · ${esc(o.code)}</div></div>
          <span class="ag-tag">${tags.join(' · ') || 'Đang giữ máy'}</span></a>`;
      }).join('');
      return `<div class="ag-day ${d === today ? 'today' : ''}"><div class="ag-head">${WEEKDAYS[i]} · ${fmtDate(d).slice(0, 5)}${d === today ? ' · Hôm nay' : ''}</div>${list || '<div class="muted ag-empty">Trống lịch</div>'}</div>`;
    }).join('');

    render(head + `
      <div class="card cal-agenda">${agenda}</div>
      <div class="card cal-week">
        <div class="week-grid head">${days.map((d, i) => `<div class="${d === today ? 'today' : ''}"><small>${WEEKDAYS[i]}</small><b>${new Date(d).getDate()}</b></div>`).join('')}</div>
        <div class="week-grid bars">${bars || '<div class="muted" style="grid-column:1/8;padding:8px">Không có đơn trong tuần này.</div>'}</div>
        <div class="week-sub">Lịch giao / nhận trong ngày</div>
        <div class="week-grid events">${events}</div>
      </div>`);
    return;
  }

  // Xem theo tháng: mỗi tuần 1 hàng, đơn nhiều ngày là 1 thanh liền
  const MAX_LANES = 4;
  const weeks = Array.from({ length: 6 }, (_, w) => {
    const w0 = addDays(from, w * 7), w1 = addDays(w0, 7);
    const lanes = [];   // lanes[i] = cột cuối đã dùng
    const segs = [], hidden = Array(7).fill(0);
    orders.filter(x => x.ds < w1 && x.e > w0).forEach(x => {
      const c0 = Math.max(0, Math.floor((x.ds - w0) / DAY));
      const c1 = Math.min(7, Math.max(c0 + 1, Math.ceil((x.e - w0) / DAY)));
      let lane = lanes.findIndex(end => end <= c0);
      if (lane < 0) { lane = lanes.length; lanes.push(0); }
      lanes[lane] = c1;
      if (lane >= MAX_LANES) { for (let c = c0; c < c1; c++) hidden[c]++; return; }
      segs.push({ x, c0, c1, lane, cutL: x.ds < w0, cutR: x.e > w1 });
    });
    const days = Array.from({ length: 7 }, (_, i) => addDays(w0, i));
    return `<div class="mw" style="--lanes:${Math.min(MAX_LANES, Math.max(lanes.length, 1))}">
      ${days.map((d, i) => `<a class="mw-day ${new Date(d).getMonth() !== month ? 'other' : ''} ${d === today ? 'today' : ''} ${i > 4 ? 'wkend' : ''}" style="grid-column:${i + 1}" href="${calLink('week', d)}"><span>${new Date(d).getDate()}</span></a>`).join('')}
      ${segs.map(({ x, c0, c1, lane, cutL, cutR }) => `<a class="mw-bar ${evCls(x)} ${cutL ? 'cut-l' : ''} ${cutR ? 'cut-r' : ''}" style="grid-column:${c0 + 1} / ${c1 + 1};grid-row:${lane + 2}" href="#/orders/${encodeURIComponent(x.o.id)}" title="${esc(evTip(x))}">
        ${x.eve && !cutL ? eveMark(x.o) : ''}<b>${esc(x.o.customerName || 'Khách lẻ')}</b>${calUnit ? '' : ` <span class="bar-items">${esc(shortUnits(x.o))}</span>`}</a>`).join('')}
      ${hidden.map((n, i) => n ? `<a class="mw-more" style="grid-column:${i + 1};grid-row:${MAX_LANES + 2}" href="${calLink('week', days[i])}">+${n} đơn</a>` : '').join('')}
    </div>`;
  }).join('');

  render(head + `
    <div class="card cal-month">
      <div class="month-grid head">${WEEKDAYS.map(w => `<div>${w}</div>`).join('')}</div>
      ${weeks}
    </div>`);
}

/** Lịch theo máy: mỗi máy 1 hàng, mỗi ngày 1 cột (giống bảng lịch trong sheet) */
function renderUnitTimeline(head, orders, units, from, to, today, now, evCls, evTip) {
  const n = Math.round((to - from) / DAY);
  const days = Array.from({ length: n }, (_, i) => addDays(from, i));
  const pct = t => ((Math.min(Math.max(t, from), to) - from) / (to - from) * 100).toFixed(3);
  const rows = units.map(u => ({ id: u.id, label: unitLabel(u), sold: u.status === 'sold', off: u.status !== 'available' && u.status !== 'sold' ? UNIT_STATUS[u.status] : '', list: [] }));
  const byId = Object.fromEntries(rows.map(r => [r.id, r]));
  const loose = { id: '', label: 'Chưa gán máy', list: [] };
  orders.filter(x => x.ds < to).forEach(x => {
    const ids = [...new Set((x.o.items || []).map(i => i.unitId).filter(id => byId[id]))];
    if (!ids.length) loose.list.push(x); else ids.forEach(id => byId[id].list.push(x));
  });
  const shown = rows.filter(r => !r.sold || r.list.length).concat(loose.list.length ? [loose] : []);

  const dayCells = days.map(d => {
    const dw = new Date(d).getDay();
    return `<div class="tl-dh ${dw === 0 || dw === 6 ? 'wkend' : ''} ${d === today ? 'today' : ''}"><small>${WEEKDAYS[(dw + 6) % 7]}</small><b>${new Date(d).getDate()}</b></div>`;
  }).join('');

  const rowHtml = shown.map(r => {
    // xếp làn nếu có đơn chồng nhau (hiếm, VD đơn chưa gán máy)
    const lanes = [];
    const bars = r.list.map(x => {
      // trọn ngày: từ ngày lấy tới ngày trả (giống ô tô màu trong sheet)
      const c0 = Math.max(0, Math.floor((startOfDay(x.ds) - from) / DAY));
      const c1 = Math.min(n, Math.max(c0 + 1, Math.floor((startOfDay(x.e - 1) - from) / DAY) + 1));
      let lane = lanes.findIndex(end => end <= c0);
      if (lane < 0) { lane = lanes.length; lanes.push(0); }
      lanes[lane] = c1;
      const cutL = x.ds < from, cutR = x.e > to;
      return `<a class="tl-bar ${evCls(x)} ${cutL ? 'cut-l' : ''} ${cutR ? 'cut-r' : ''}" style="left:calc(${c0} * var(--cw) + 3px);width:calc(${c1 - c0} * var(--cw) - 6px);top:${6 + lane * 44}px" href="#/orders/${encodeURIComponent(x.o.id)}" title="${esc(evTip(x))}"><span>${x.eve && !cutL ? eveMark(x.o) : ''}${esc(x.o.customerName || 'Khách lẻ')}</span>${c1 - c0 > 1 ? `<small>${dmH(x.o.startAt)} → ${dmH(x.o.endAt)}</small>` : ''}</a>`;
    }).join('');
    const busyDays = days.filter(d => r.list.some(x => x.ds < addDays(d, 1) && x.e > d)).length;
    return `<div class="tl-row">
      <div class="tl-unit"><b>${esc(r.label)}</b><small>${r.sold ? 'Đã bán' : r.off || `${busyDays}/${n} ngày có lịch`}</small></div>
      <div class="tl-track" data-unit="${esc(r.id)}" style="min-height:${Math.max(1, lanes.length) * 44 + 10}px">${bars}</div>
    </div>`;
  }).join('');

  render(head + `
    <div class="card cal-tl" style="--n:${n};--today:${today >= from && today < to ? (today - from) / DAY : -1}"><div class="tl-inner">
      <div class="tl-row tl-head"><div class="tl-unit"><small>Máy</small></div><div class="tl-days">${dayCells}</div></div>
      ${rowHtml || '<div class="muted" style="padding:16px">Chưa có máy nào.</div>'}
    </div></div>
    <div class="hint">Bấm vào ô trống của một máy để tạo đơn cho máy đó, đúng ngày đó. Màu thanh: xanh lá = đang thuê, xanh dương = đã đặt lịch, vàng = đã cọc giữ lịch, xám xanh = đã thuê xong. <b>☾ tối 25</b> = khách lấy máy tối ngày 25, thanh tô từ ngày thuê thật (26).</div>`);

  $$('.tl-track').forEach(t => t.addEventListener('click', e => {
    if (e.target.closest('a')) return;
    const r = t.getBoundingClientRect();
    const i = Math.min(n - 1, Math.max(0, Math.floor((e.clientX - r.left) / (r.width / n))));
    location.hash = `#/orders/new?d=${toInputDate(days[i])}${t.dataset.unit ? '&unit=' + encodeURIComponent(t.dataset.unit) : ''}`;
  }));
  // cuộn tới hôm nay
  const sc = $('.cal-tl'), ti = (today - from) / DAY, dh = $('.tl-dh');
  if (sc && dh && ti >= 3 && ti < n) sc.scrollLeft = (ti - 3) * dh.getBoundingClientRect().width;
}

/** Tên máy rút gọn cho ô lịch: "Canon R50 (1)" → "R50(1)" */
/** "25/12 19h", "29/12 10h30" */
function dmH(ts) { const d = new Date(ts); return `${d.getDate()}/${d.getMonth() + 1} ${d.getHours()}h${d.getMinutes() ? pad(d.getMinutes()) : ''}`; }
/** Dấu "lấy tối hôm trước": ☾ tối 25 */
function eveMark(o) {
  const d = new Date(o.startAt);
  return `<i class="eve-mark" title="Lấy máy ${fmtTime(o.startAt)} tối ${fmtDate(o.startAt).slice(0, 5)} (tối hôm trước)">☾ tối ${d.getDate()}</i> `;
}
function shortUnits(o) {
  return (o.items || []).map(i => (i.unitLabel || i.name || '').replace(/^(canon|fujifilm|fuji|sony|nikon|panasonic|dji)\s+/i, '').replace(/\s+\(/, '(')).join(', ');
}

'use strict';
/* Lịch thuê: xem theo Tuần / Tháng */

function calLink(view, ts) { return `#/calendar?view=${view}&d=${toInputDate(ts)}`; }

async function viewCalendar(_, q) {
  const view = q.view === 'month' ? 'month' : 'week';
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
    from = addDays(first, -((d.getDay() + 6) % 7));
    to = addDays(from, 42);
    title = `Tháng ${month + 1}/${d.getFullYear()}`;
    const p = new Date(first); p.setMonth(p.getMonth() - 1); prev = p.getTime();
    const n = new Date(first); n.setMonth(n.getMonth() + 1); next = n.getTime();
  }

  const all = await db.orders.toArray();
  const orders = all
    .filter(o => !['draft', 'cancelled'].includes(o.status) && effStatus(o, now) !== 'expired')
    .map(o => {
      // Đang thuê: từ lúc giao tới giờ trả (hoặc bây giờ nếu quá hạn).
      // Đã nhận lại: theo giờ giao và giờ nhận lại thực tế. Còn lại: theo lịch hẹn.
      let s = o.startAt, e = o.endAt;
      if (o.status === 'rented') [s, e] = occupiedRange(o, now);
      else if (o.ret) { s = o.handover ? o.handover.at : o.startAt; e = Math.max(o.ret.at, s + MIN); }
      return { o, s, e, st: effStatus(o, now) };
    })
    .filter(x => x.s < to && x.e > from)
    .sort((a, b) => a.s - b.s);

  const head = `
    <div class="page-head"><h1>Lịch thuê</h1><a class="btn primary" href="#/orders/new">+ Tạo đơn</a></div>
    <div class="toolbar">
      <div class="row">
        <a class="btn" href="${calLink(view, prev)}">‹</a>
        <a class="btn" href="${calLink(view, startOfDay(now))}">Hôm nay</a>
        <a class="btn" href="${calLink(view, next)}">›</a>
        <b class="cal-title">${title}</b>
      </div>
      <div class="seg">
        <a class="${view === 'week' ? 'on' : ''}" href="${calLink('week', base)}">Tuần</a>
        <a class="${view === 'month' ? 'on' : ''}" href="${calLink('month', base)}">Tháng</a>
      </div>
    </div>
    <div class="legend">${['held', 'confirmed', 'rented', 'overdue', 'returned', 'completed']
      .map(k => `<span class="lg ${STATUS[k].cls}">${STATUS[k].label}</span>`).join('')}</div>`;

  const today = startOfDay(now);

  if (view === 'week') {
    const days = Array.from({ length: 7 }, (_, i) => addDays(from, i));
    const bars = orders.map(({ o, s, e, st }) => {
      const c0 = Math.max(0, Math.floor((s - from) / DAY));
      const c1 = Math.min(7, Math.max(c0 + 1, Math.ceil((e - from) / DAY)));
      return `<a class="bar ${STATUS[st].cls}" style="grid-column:${c0 + 1} / ${c1 + 1}" href="#/orders/${o.id}"
        title="${esc(o.code)} · ${fmtDT(o.startAt)} → ${fmtDT(o.endAt)}">${esc(o.code)} · ${esc(o.customerName || 'Khách lẻ')} <span class="bar-items">${esc(itemsText(o))}</span></a>`;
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

    render(head + `
      <div class="card cal-week">
        <div class="week-grid head">${days.map((d, i) => `<div class="${d === today ? 'today' : ''}"><small>${WEEKDAYS[i]}</small><b>${new Date(d).getDate()}</b></div>`).join('')}</div>
        <div class="week-grid bars">${bars || '<div class="muted" style="grid-column:1/8;padding:8px">Không có đơn trong tuần này.</div>'}</div>
        <div class="week-sub">Lịch giao / nhận trong ngày</div>
        <div class="week-grid events">${events}</div>
      </div>`);
    return;
  }

  // Xem theo tháng
  const cells = Array.from({ length: 42 }, (_, i) => {
    const d = addDays(from, i), d1 = addDays(d, 1);
    const inDay = orders.filter(x => x.s < d1 && x.e > d);
    const shown = inDay.slice(0, 3).map(({ o, st }) =>
      `<a class="chip-ev ${STATUS[st].cls}" href="#/orders/${o.id}">${esc(o.code)} · ${esc(o.customerName || 'Khách lẻ')}</a>`).join('');
    const more = inDay.length > 3 ? `<a class="more" href="${calLink('week', d)}">+${inDay.length - 3} đơn</a>` : '';
    return `<div class="m-cell ${new Date(d).getMonth() !== month ? 'other' : ''} ${d === today ? 'today' : ''}">
      <a class="m-day" href="${calLink('week', d)}">${new Date(d).getDate()}</a>${shown}${more}</div>`;
  }).join('');

  render(head + `
    <div class="card cal-month">
      <div class="month-grid head">${WEEKDAYS.map(w => `<div>${w}</div>`).join('')}</div>
      <div class="month-grid">${cells}</div>
    </div>`);
}

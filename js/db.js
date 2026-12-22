'use strict';
/* global Dexie */
/* Cơ sở dữ liệu IndexedDB qua Dexie + logic nghiệp vụ (giá, lịch trống, trạng thái) */

/* Kho mới "pixie" dùng ID dạng chuỗi (@id) để đồng bộ được qua Dexie Cloud.
   Kho cũ "rentcam" (ID số) vẫn giữ nguyên trên máy, app sẽ hỏi chuyển dữ liệu sang lần đầu. */
const APP_TABLES = ['settings', 'products', 'units', 'customers', 'orders', 'photos', 'blacklist'];
const db = new Dexie('pixie', { addons: [DexieCloud.dexieCloud] });
db.version(1).stores({
  settings: 'key',                                   // {key: '#tên', value} – '#' = ID riêng của từng tài khoản
  products: '@id, sku, name, category, createdAt',   // sản phẩm (mẫu máy)
  units: '@id, productId, code, status',             // từng máy: available | maintenance | lost | retired
  customers: '@id, phone, name, createdAt',
  orders: '@id, code, customerId, status, startAt, endAt, createdAt',
  photos: '@id, orderId, kind',                      // ảnh tình trạng: kind = out (giao) | in (nhận lại). Chỉ lưu trên máy, không đồng bộ
});
db.version(2).stores({
  blacklist: '@id, phone, name',                     // khách cần cảnh giác: {phone, name, level: 'scam'|'watch', note, link}
});
if (CLOUD_URL) {
  db.cloud.configure({ databaseUrl: CLOUD_URL, requireAuth: true, unsyncedTables: ['photos'] });
}

/* ---------- Trạng thái ---------- */
const STATUS = {
  draft:     { label: 'Nháp',           cls: 'st-draft' },
  held:      { label: 'Giữ chỗ',        cls: 'st-held' },
  expired:   { label: 'Hết hạn giữ',    cls: 'st-expired' },
  confirmed: { label: 'Đã đặt lịch',    cls: 'st-confirmed' },
  booked:    { label: 'Đã cọc giữ lịch', cls: 'st-booked' },      // = confirmed + đã nhận cọc giữ lịch (chỉ để hiển thị)
  nodep:     { label: 'Đặt lịch không cọc', cls: 'st-confirmed' }, // = confirmed, chưa cọc giữ lịch (chỉ để hiển thị)
  rented:    { label: 'Đang thuê',      cls: 'st-rented' },
  overdue:   { label: 'Quá hạn trả',    cls: 'st-overdue' },
  returned:  { label: 'Chờ thanh toán', cls: 'st-returned' },
  completed: { label: 'Đã thuê',        cls: 'st-completed' },
  cancelled: { label: 'Đã huỷ',         cls: 'st-cancelled' },
};
const UNIT_STATUS = {
  available:   'Sẵn sàng',
  maintenance: 'Đang bảo trì',
  lost:        'Đã mất',
  retired:     'Ngừng cho thuê',
  sold:        'Đã bán',
};
const BL_LEVEL = { scam: 'Lừa đảo', watch: 'Chú ý' };
const CHARGE_TYPES = {
  late: 'Trả trễ', damage: 'Hư hỏng', lost: 'Mất đồ', cleaning: 'Vệ sinh', shipping: 'Vận chuyển', other: 'Khác',
};
const DOC_TYPES = ['CCCD', 'Bằng lái xe', 'Hộ chiếu', 'Thẻ sinh viên', 'Khác'];
const SOURCES = ['Facebook', 'Instagram', 'Zalo', 'TikTok', 'Google', 'Được giới thiệu', 'Khách quen', 'Vãng lai', 'Khác'];

/** Trạng thái hiển thị: tính thêm "quá hạn" và "hết hạn giữ" theo thời gian thực */
function effStatus(o, now = Date.now()) {
  if (o.status === 'rented' && now > o.endAt) return 'overdue';
  if (o.status === 'held' && (o.holdUntil || 0) <= now) return 'expired';
  return o.status;
}
/** Cọc giữ lịch: nhập số tiền là coi như đã nhận (không còn trạng thái chưa nhận) */
function bdPaid(o) { const b = o.bookingDeposit; return !!(b && (b.amount > 0 || b.received)); }
function bdAmt(o) { const b = o.bookingDeposit; return b && b.amount > 0 ? b.amount : 0; }
/** Trạng thái để hiển thị giống sheet: đơn đã đặt tách thành "Đã cọc giữ lịch" / "Đặt lịch không cọc" */
function dispStatus(o, now = Date.now()) {
  const st = effStatus(o, now);
  if (st !== 'confirmed') return st;
  return bdPaid(o) ? 'booked' : 'nodep';
}
function badge(st) {
  const m = STATUS[st] || { label: st, cls: '' };
  return `<span class="badge ${m.cls}">${m.label}</span>`;
}

/* ---------- Cài đặt ---------- */
const DEFAULT_SETTINGS = {
  shopName: 'Cho thuê máy ảnh',
  shopPhone: '',
  shopAddress: '',
  rules: '- Khách kiểm tra máy và phụ kiện khi nhận.\n- Trả trễ tính thêm theo giá thuê.\n- Làm hỏng/mất đền theo giá đền bù của shop.',
  bufferMin: 60,
  lateGraceMin: 30,
  bankBin: '',
  bankName: '',
  bankAccount: '',
  msgConfirm: '',
  msgFinal: '',
  lateGraceUnit: 'min',
  bankOwner: '',
  orderSeq: 0,
  lastBackupAt: null,
  // Thông báo (bật/tắt từng loại; quyền thông báo thì bật riêng trên từng máy)
  notifyPickup: true,
  notifyReturn: true,
  notifyOverdue: true,
  notifyMorning: true,
  morningAt: '08:00',
  notifyEvening: true,
  eveningAt: '22:00',
  notifyLeadMin: 30,
  // Giờ lấy/trả mặc định khi chọn "Ngày thuê"
  earlyPickup: true,      // cho lấy máy từ tối hôm trước
  pickupAt: '22:00',      // giờ lấy máy tối hôm trước (hoặc sáng ngày thuê nếu tắt)
  returnAt: '22:00',      // giờ trả máy ngày cuối
  // Ca thuê trong ngày (tính 0,5 ngày)
  shifts: [
    { name: 'Ca sáng', from: '06:00', to: '12:00' },
    { name: 'Ca chiều', from: '13:00', to: '19:00' },
    { name: 'Ca tối', from: '19:10', to: '22:00' },
  ],
};
/** Ngày thuê → giờ lấy/trả. day = 0h ngày thuê đầu tiên, days = số ngày (>=1) */
/** '06:00' → '6h', '19:10' → '19h10' */
function shortHM(t) { return String(t).replace(/^0?(\d+):(\d\d)$/, (m, h, mm) => h + 'h' + (mm === '00' ? '' : mm)); }
function hm(v, def) { const m = /^(\d{1,2}):(\d{2})$/.exec(v || def); return (+m[1]) * HOUR + (+m[2]) * MIN; }
function rentWindow(day, days, s) {
  const n = Math.max(1, Math.ceil(days));
  const startAt = s.earlyPickup ? day - DAY + hm(s.pickupAt, '22:00') : day + hm(s.pickupAt, '09:00');
  const endAt = day + (n - 1) * DAY + hm(s.returnAt, '22:00');
  return { startAt, endAt };
}
/** Ngược lại: từ giờ lấy máy suy ra ngày thuê */
function rentDayOf(startAt, s) {
  const d0 = startOfDay(startAt);
  return s.earlyPickup && startAt - d0 >= 18 * HOUR ? d0 + DAY : d0;
}
async function getSettings() {
  const s = { ...DEFAULT_SETTINGS };
  (await db.settings.toArray()).forEach(r => { s[String(r.key).replace(/^#/, '')] = r.value; });
  return s;
}
async function setSettings(obj) {
  await db.settings.bulkPut(Object.entries(obj).map(([key, value]) => ({ key: '#' + key, value })));
}
async function nextOrderCode() {
  // Lấy số lớn nhất giữa bộ đếm và mã đơn đã có, để 2 máy đồng bộ ít bị trùng mã
  return db.transaction('rw', db.settings, db.orders, async () => {
    const r = await db.settings.get('#orderSeq');
    let n = r ? r.value : 0;
    await db.orders.each(o => { const m = /(\d+)$/.exec(o.code || ''); if (m) n = Math.max(n, +m[1]); });
    n++;
    await db.settings.put({ key: '#orderSeq', value: n });
    return 'DH-' + String(n).padStart(4, '0');
  });
}

/* ---------- Giá thuê ----------
 * Kiểu mới (theo sheet "Bang gia"): pricing = { mode: 'days', halfDay, tiers: [{ minDays, perDay }] }
 *   Thuê ≤ nửa ngày (6 tiếng) = halfDay. Từ 1 ngày: giá/ngày lấy theo bậc của tổng số ngày,
 *   phần lẻ 0,5 ngày tính bằng giá nửa ngày. VD Canon R50: 1 ngày 170k, 2 ngày 160k/ngày, từ 3 ngày 150k/ngày.
 * Kiểu cũ: pricing = { stepPrice, stepUnit: 'day'|'hour', baseHours?, basePrice? } (tính theo giờ thực tế)
 */
const HALF_DAY_HOURS = 6;
/** Số ngày tính tiền (bước 0,5) từ giờ nhận/trả: ≤ 8 giờ = 0,5 ngày; phần lẻ ít thì bỏ, vừa thì 0,5, nhiều thì tròn 1 */
function billingDays(ms) {
  if (!(ms > 0)) return 0;
  const h = ms / HOUR;
  if (h <= HALF_DAY_HOURS + 2) return 0.5;
  const d = h / 24, full = Math.floor(d), frac = d - full;
  const days = full + (frac <= 0.25 ? 0 : frac <= 0.6 ? 0.5 : 1);
  return Math.max(1, days);
}
function tierPerDay(pricing, days) {
  const tiers = (pricing.tiers || []).filter(t => t.perDay > 0).sort((a, b) => a.minDays - b.minDays);
  let rate = tiers.length ? tiers[0].perDay : 0;
  for (const t of tiers) if (days >= t.minDays) rate = t.perDay;
  return rate;
}
/** Giá theo số ngày (kiểu mới) */
function calcPriceDays(pricing, days) {
  if (!pricing || !(days > 0)) return 0;
  if (pricing.mode !== 'days') return calcPrice(pricing, days * DAY);
  const half = Number(pricing.halfDay) || 0;
  if (days <= 0.5) return half || Math.round(tierPerDay(pricing, 1) / 2);
  const full = Math.floor(days), rest = days - full;
  const rate = tierPerDay(pricing, Math.ceil(days));
  return full * rate + (rest > 0 ? (half || Math.round(rate / 2)) : 0);
}
/** Giá kiểu cũ theo giờ thực tế */
function calcPrice(pricing, ms) {
  if (!pricing || !(ms > 0)) return 0;
  if (pricing.mode === 'days') return calcPriceDays(pricing, billingDays(ms));
  const hours = ms / HOUR;
  const stepH = pricing.stepUnit === 'hour' ? 1 : 24;
  const step = Number(pricing.stepPrice) || 0;
  const eps = 1e-9;
  if (pricing.baseHours > 0 && pricing.basePrice > 0) {
    if (hours <= pricing.baseHours + eps) return pricing.basePrice;
    return pricing.basePrice + Math.ceil((hours - pricing.baseHours) / stepH - eps) * step;
  }
  return Math.max(1, Math.ceil(hours / stepH - eps)) * step;
}
function pricingText(p) {
  if (!p) return 'Chưa có giá';
  if (p.mode === 'days') {
    const tiers = (p.tiers || []).filter(t => t.perDay > 0).sort((a, b) => a.minDays - b.minDays);
    if (!tiers.length && !p.halfDay) return 'Chưa có giá';
    const parts = [];
    if (p.halfDay) parts.push(`${HALF_DAY_HOURS}h ${moneyShort(p.halfDay)}`);
    tiers.forEach((t, i) => parts.push(`${t.minDays}${i === tiers.length - 1 ? '+' : ''} ngày ${moneyShort(t.perDay)}/ngày`));
    return parts.join(' · ');
  }
  if (!p.stepPrice) return 'Chưa có giá';
  const unit = p.stepUnit === 'hour' ? 'giờ' : 'ngày';
  if (p.baseHours > 0 && p.basePrice > 0) return `${p.baseHours} giờ đầu ${moneyShort(p.basePrice)} · +${moneyShort(p.stepPrice)}/${unit}`;
  return `${moneyShort(p.stepPrice)}/${unit}`;
}
/** Quy định cọc của sản phẩm, VD "1.000.000 ₫ + CCCD hoặc cọc tài sản" */
function depositText(p, short = false) {
  if (!p) return '';
  const amt = p.depositAmount ? (short ? moneyShort(p.depositAmount) : money(p.depositAmount)) : '';
  const note = (p.depositNote || '').trim();
  return amt && note ? `${amt} + ${note}` : amt || note;
}
function daysText(d) { return d ? String(d).replace('.', ',') + ' ngày' : '—'; }

/* ---------- Doanh thu ----------
 * Đơn đã thuê / chờ thanh toán: tiền thuê + phụ phí + tip. Đơn huỷ: tiền giữ lại (VD mất cọc giữ lịch 50k).
 * Đơn đã đặt chưa thuê: tính vào "dự kiến". Gán vào tháng của ngày nhận máy (giống sheet).
 */
/** Ngày thuê (cột "Ngày lấy máy" trong sheet): lấy máy từ 17h tối hôm trước để thuê ≥ 1 ngày thì tính sang hôm sau */
function rentDay(o) {
  if (o.rentDate) return o.rentDate;
  if (!o.startAt) return 0;
  const d = startOfDay(o.startAt);
  return new Date(o.startAt).getHours() >= 17 && (o.days || 0) >= 1 ? addDays(d, 1) : d;
}
function orderRevenue(o) {
  if (o.status === 'completed' || o.status === 'returned') return o.settlement ? (o.settlement.revenue || 0) : (o.rentTotal || 0);
  if (o.status === 'cancelled') return o.cancelKeep || 0;
  return 0;
}
function orderExpected(o) {
  return ['confirmed', 'rented'].includes(o.status) || (o.status === 'held' && (o.holdUntil || 0) > Date.now()) ? (o.rentTotal || 0) : 0;
}
/** Chia doanh thu một đơn cho từng máy (theo tiền từng dòng sản phẩm) */
function revenueByUnit(o, amount) {
  const items = o.items || [];
  const base = items.reduce((a, i) => a + (i.price || 0), 0);
  const out = {};
  items.forEach(i => {
    const key = i.unitId || ('p:' + i.productId);
    const share = base ? (i.price || 0) / base : 1 / items.length;
    out[key] = (out[key] || 0) + Math.round(amount * share);
  });
  return out;
}
function unitLabel(u) { return u ? (u.label || u.code) : ''; }
function unitInvest(u) { return (u.costs || []).reduce((a, c) => a + (c.amount || 0), 0); }

/* ---------- Lịch trống ---------- */
function isBlocking(o, now = Date.now()) {
  return o.status === 'confirmed' || o.status === 'rented' || (o.status === 'held' && (o.holdUntil || 0) > now);
}
/** Khoảng thời gian một đơn thực sự chiếm máy */
function occupiedRange(o, now = Date.now()) {
  const s = o.handover && o.handover.at ? Math.min(o.handover.at, o.startAt) : o.startAt;
  const e = o.status === 'rented' ? Math.max(o.endAt, now) : o.endAt;
  return [s, e];
}
/**
 * Số máy còn trống cho từng sản phẩm trong khoảng [s, e).
 * Tính cả thời gian đệm trước/sau, đơn giữ chỗ còn hạn, đơn đã xác nhận, đơn đang thuê
 * (kể cả giao sớm / trả trễ). Máy đang bảo trì / mất không được tính vào tổng.
 */
async function availability(productIds, s, e, excludeOrderId) {
  const settings = await getSettings();
  const buf = (Number(settings.bufferMin) || 0) * MIN;
  const now = Date.now();
  const orders = await db.orders.where('status').anyOf('held', 'confirmed', 'rented').toArray();
  const res = {};
  for (const pid of new Set(productIds)) {
    const total = await db.units.where('productId').equals(pid).filter(u => u.status === 'available').count();
    let used = 0;
    for (const o of orders) {
      if (o.id === excludeOrderId || !isBlocking(o, now)) continue;
      const [os, oe] = occupiedRange(o, now);
      if (os - buf < e && oe + buf > s) {
        for (const it of o.items) if (it.productId === pid) used += it.qty;
      }
    }
    res[pid] = { total, used, free: Math.max(0, total - used) };
  }
  return res;
}

/** Máy cụ thể nào đang bận trong [s, e) (theo các đơn đã gán máy) → Set unitId */
async function busyUnits(s, e, excludeOrderId) {
  const settings = await getSettings();
  const buf = (Number(settings.bufferMin) || 0) * MIN;
  const now = Date.now();
  const orders = await db.orders.where('status').anyOf('held', 'confirmed', 'rented').toArray();
  const busy = new Map();
  for (const o of orders) {
    if (o.id === excludeOrderId || !isBlocking(o, now)) continue;
    const [os, oe] = occupiedRange(o, now);
    if (os - buf < e && oe + buf > s) for (const it of o.items) if (it.unitId) busy.set(it.unitId, o);
  }
  return busy;
}

/* ---------- Blacklist ---------- */
/** Tìm khách trong blacklist: trùng số điện thoại (chắc chắn) hoặc trùng họ tên (cần xem lại) */
async function blacklistCheck(name, phone) {
  phone = normPhone(phone);
  const list = await db.blacklist.toArray();
  const byPhone = phone ? list.filter(b => b.phone && normPhone(b.phone) === phone) : [];
  const n = plain((name || '').trim());
  const byName = n ? list.filter(b => !byPhone.includes(b) && plain((b.name || '').split(/[-–(,]/)[0].trim()) === n) : [];
  return { byPhone, byName };
}
function blacklistWarn(r) {
  if (!r.byPhone.length && !r.byName.length) return '';
  const row = (b, why) => `<li><b>${esc(BL_LEVEL[b.level] || 'Chú ý')}</b> · ${esc(b.name || '')}${b.phone ? ' · ' + esc(b.phone) : ''} <span class="muted">(${why})</span>${b.note ? ` – ${esc(b.note)}` : ''}</li>`;
  return `<div class="card error bl-warn"><b>Khách này có trong Blacklist!</b><ul>${r.byPhone.map(b => row(b, 'trùng SĐT')).join('')}${r.byName.map(b => row(b, 'trùng tên, kiểm tra lại')).join('')}</ul></div>`;
}

/* ---------- Khách ---------- */
async function upsertCustomer(name, phone) {
  name = (name || '').trim();
  phone = normPhone(phone);
  if (!name && !phone) return null;
  let c = null;
  if (phone) c = await db.customers.where('phone').equals(phone).first();
  if (!c && name && !phone) c = await db.customers.where('name').equals(name).first();
  if (c) {
    if (name && !c.name) await db.customers.update(c.id, { name });
    return c.id;
  }
  return db.customers.add({ name: name || phone, phone, source: '', note: '', createdAt: Date.now() });
}

/* ---------- Hoá đơn (HTML để xem / lưu ảnh + text để copy gửi Zalo/Messenger) ---------- */
const MSG_CONFIRM = 'Chào {khach}, shop xác nhận đơn thuê của bạn. Bạn chuyển cọc giúp shop nhé.';
const MSG_FINAL = 'Chào {khach}, cảm ơn bạn đã thuê đồ. Bạn thanh toán số còn lại giúp shop nhé.';
function fillMsg(tpl, o) { return String(tpl || '').replace(/\{khach\}/gi, o.customerName || 'bạn'); }

/** Số tiền khách cần chuyển: hoá đơn cọc = cọc giữ lịch chưa nhận + cọc lấy máy (chuyển khoản) chưa nhận; hoá đơn cuối = còn phải trả */
function invoiceDue(o, kind) {
  if (kind === 'final' && o.settlement) return o.settlement.due;
  // Hoá đơn đặt lịch luôn kèm QR cọc giữ lịch (nếu có) để gửi khách chuyển; khách chuyển xong không cần xác nhận trong app.
  return bdAmt(o);
}

function buildInvoice(o, s, kind) {
  const isFinal = kind === 'final' && !!o.settlement;
  // Có tiền cọc (cọc lấy máy hoặc cọc giữ lịch) mới ghi "và thu cọc"
  const hasDeposit = !!((o.deposit && o.deposit.amount) || (o.bookingDeposit && (o.bookingDeposit.amount || o.bookingDeposit.received)));
  const title = isFinal ? 'Thanh toán khi trả đồ' : hasDeposit ? 'Xác nhận đặt lịch và thu cọc' : 'Xác nhận đã đặt lịch';
  let greet = fillMsg(isFinal ? (s.msgFinal || MSG_FINAL) : (s.msgConfirm || MSG_CONFIRM), o);
  const dur = o.days ? daysText(o.days) : durText(o.endAt - o.startAt);
  const items = (o.items || []).map(it => ({
    name: `${it.unitLabel && it.unitLabel.startsWith(it.name) ? it.unitLabel : it.name + (it.unitLabel && it.unitLabel !== it.name ? ` – ${it.unitLabel}` : '')}${it.qty > 1 ? ` ×${it.qty}` : ''}`,
    sub: it.unitPrice && o.days ? `Thuê ${daysText(o.days)}, ${o.days <= 0.5 ? 'giá nửa ngày' : `giá ${moneyShort(it.unitPrice)}/ngày`}` : (o.days ? `Thuê ${daysText(o.days)}` : ''),
    price: money(it.price),
  }));
  const rows = [];   // [nhãn, giá trị, đậm?]
  rows.push(['Tiền thuê', money(o.rentTotal), true]);
  const bd = bdAmt(o);
  const docs = (o.documents || []).map(d => d.type).join(', ');
  let dueLabel = '', due = invoiceDue(o, isFinal ? 'final' : 'deposit'), payRent = false;
  if (!isFinal) {
    if (o.deposit && o.deposit.amount) rows.push(['Tiền cọc' + (o.deposit.method === 'transfer' ? '' : ' (tiền mặt)'), money(o.deposit.amount) + (o.deposit.received ? ' – đã nhận' : '')]);
    if (docs) rows.push(['Giữ giấy tờ', docs]);
    if (o.otherCollateral) rows.push(['Cọc đồ', o.otherCollateral]);
    dueLabel = 'Cọc giữ lịch cần chuyển';
    if (!due && !s.msgConfirm) greet = fillMsg('Chào {khach}, shop xác nhận lịch thuê của bạn. Hẹn gặp bạn lúc nhận máy nhé.', o);
  } else {
    const st = o.settlement;
    st.charges.forEach(c => rows.push([(CHARGE_TYPES[c.type] || 'Phụ phí') + (c.note ? ` – ${c.note}` : ''), money(c.amount)]));
    if (st.bookingUsed) rows.push(['Trừ cọc giữ lịch', '−' + money(st.bookingUsed)]);
    if (st.depositUsed) rows.push(['Trừ tiền cọc lấy máy', '−' + money(st.depositUsed)]);
    if (st.tip) rows.push(['Tiền tip (cảm ơn!)', money(st.tip)]);
    dueLabel = due >= 0 ? 'Còn lại cần thanh toán' : 'Shop hoàn lại bạn';
  }
  const bank = bankByBin(s.bankBin);
  const canQr = bank && s.bankAccount && due > 0;
  const note = transferNote(o, isFinal || payRent ? 'final' : 'deposit');
  const contact = [s.shopName, s.shopPhone, s.shopAddress].filter(Boolean).join(' · ');
  const bankLine = s.bankAccount ? `${bank ? bank.short : s.bankName} ${s.bankAccount}${s.bankOwner ? ' – ' + s.bankOwner : ''}` : '';

  const text = [
    `${s.shopName} – ${title} · Mã đơn ${o.code || '(mới)'}`,
    greet,
    '------------------',
    `Nhận ${fmtDT(o.startAt)} → Trả ${fmtDT(o.endAt)} (${dur})`,
    ...items.map(i => `${i.name}: ${i.price}`),
    ...rows.map(r => `${r[0]}: ${r[1]}`),
    ...(dueLabel && (due || isFinal) ? [`${dueLabel}: ${money(Math.abs(due))}`] : []),
    ...(o.rules ? ['------------------', 'Quy định:', o.rules] : []),
    ...(bankLine && due > 0 ? ['------------------', `Chuyển khoản: ${bankLine}`, `Số tiền: ${money(due)} · Nội dung: ${note}`] : []),
    ...(s.shopPhone || s.shopAddress ? ['------------------', contact] : []),
  ].join('\n');

  let html = `<div class="invoice">
    <div class="iv-shop"><span class="iv-logo"><svg viewBox="0 0 24 24"><path d="M5 19c0-8 6-14 15-14 0 9-6 15-14 15M5 19l7-7"/></svg></span>${esc(s.shopName)}</div>
    <div class="iv-code">${esc(o.code || 'ĐƠN MỚI')}</div>
    <div class="iv-title">${title}</div>
    <div class="iv-greet">${esc(greet)}</div>
    <hr>
    <div class="iv-time">
      <div><small>Nhận</small><b>${fmtDT(o.startAt)}</b></div>
      <div><small>Thời gian</small><b>${dur}</b></div>
      <div><small>Trả</small><b>${fmtDT(o.endAt)}</b></div>
    </div>
    ${items.map(i => `<div class="iv-item"><div>${esc(i.name)}</div><span>${i.price}</span></div>`).join('')}
    <hr>
    ${rows.map(r => `<div class="iv-line ${r[2] ? 'strong' : ''}"><span>${esc(r[0])}</span><span>${esc(r[1])}</span></div>`).join('')}
    ${dueLabel && (due || isFinal) ? `<div class="iv-due ${due < 0 ? 'refund' : ''}"><span>${dueLabel}</span><b>${money(Math.abs(due))}</b></div>` : ''}
    ${canQr ? `<hr><div class="iv-qr">
        <div class="iv-qr-brand"><b>Viet</b>QR</div>
        <div class="iv-qr-box">${qrSvg(vietqrPayload({ bin: bank.bin, account: s.bankAccount, amount: due, content: note }))}</div>
        <div class="muted">Nội dung: <b>${esc(note)}</b></div>
        <div class="iv-bank-info">${s.bankOwner ? `<div><b>${esc(s.bankOwner.toUpperCase())}</b></div>` : ''}<div><b>${esc(s.bankAccount)}</b> · ${esc(bank.short)}</div></div>
      </div>` : (bankLine && due > 0 ? `<hr><div class="iv-bank">Chuyển khoản: ${esc(bankLine)} · Nội dung: ${esc(note)}</div>` : '')}
    ${o.rules ? `<hr><div class="iv-rules">${esc(o.rules)}</div>` : ''}
    ${s.shopPhone || s.shopAddress ? `<hr><div class="iv-foot">${esc(contact)}</div>` : ''}
  </div>`;
  // Dạng ngang (đầu ở trên, chi tiết trái, số tiền + QR phải) dùng chung cho mọi màn
  if (typeof wideLayout === 'function' && typeof document !== 'undefined') {
    const t = document.createElement('template'); t.innerHTML = html.trim();
    wideLayout(t.content.firstElementChild); html = t.innerHTML;
  }
  return { html, text };
}

function itemsText(o) { return (o.items || []).map(i => (i.unitLabel || i.name) + (i.qty > 1 ? ` ×${i.qty}` : '')).join(', ') || '—'; }

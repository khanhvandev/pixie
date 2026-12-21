'use strict';
/* global Dexie */
/* Cơ sở dữ liệu IndexedDB qua Dexie + logic nghiệp vụ (giá, lịch trống, trạng thái) */

const db = new Dexie('rentcam'); // giữ tên kho cũ để không mất dữ liệu đã có
db.version(1).stores({
  settings: 'key',                                   // {key, value}
  products: '++id, sku, name, category, createdAt',  // sản phẩm (mẫu máy)
  units: '++id, productId, code, status',            // từng máy: available | maintenance | lost | retired
  customers: '++id, phone, name, createdAt',
  orders: '++id, code, customerId, status, startAt, endAt, createdAt',
  photos: '++id, orderId, kind',                     // ảnh tình trạng: kind = out (giao) | in (nhận lại)
});

/* ---------- Trạng thái ---------- */
const STATUS = {
  draft:     { label: 'Nháp',           cls: 'st-draft' },
  held:      { label: 'Giữ chỗ',        cls: 'st-held' },
  expired:   { label: 'Hết hạn giữ',    cls: 'st-expired' },
  confirmed: { label: 'Đã xác nhận',    cls: 'st-confirmed' },
  rented:    { label: 'Đang thuê',      cls: 'st-rented' },
  overdue:   { label: 'Quá hạn trả',    cls: 'st-overdue' },
  returned:  { label: 'Chờ thanh toán', cls: 'st-returned' },
  completed: { label: 'Hoàn tất',       cls: 'st-completed' },
  cancelled: { label: 'Đã huỷ',         cls: 'st-cancelled' },
};
const UNIT_STATUS = {
  available:   'Sẵn sàng',
  maintenance: 'Đang bảo trì',
  lost:        'Đã mất',
  retired:     'Ngừng cho thuê',
};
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
  bankName: '',
  bankAccount: '',
  bankOwner: '',
  orderSeq: 0,
  lastBackupAt: null,
};
async function getSettings() {
  const s = { ...DEFAULT_SETTINGS };
  (await db.settings.toArray()).forEach(r => { s[r.key] = r.value; });
  return s;
}
async function setSettings(obj) {
  await db.settings.bulkPut(Object.entries(obj).map(([key, value]) => ({ key, value })));
}
async function nextOrderCode() {
  return db.transaction('rw', db.settings, async () => {
    const r = await db.settings.get('orderSeq');
    const n = (r ? r.value : 0) + 1;
    await db.settings.put({ key: 'orderSeq', value: n });
    return 'DH-' + String(n).padStart(4, '0');
  });
}

/* ---------- Giá thuê ----------
 * pricing = { stepPrice, stepUnit: 'day'|'hour', baseHours?, basePrice? }
 * Ví dụ: 12 giờ đầu 300k, sau đó mỗi ngày +450k → thuê 48h = 300k + ceil(36/24)*450k = 1.2tr
 */
function calcPrice(pricing, ms) {
  if (!pricing || !(ms > 0)) return 0;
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
  if (!p || !p.stepPrice) return 'Chưa có giá';
  const unit = p.stepUnit === 'hour' ? 'giờ' : 'ngày';
  if (p.baseHours > 0 && p.basePrice > 0) return `${p.baseHours} giờ đầu ${moneyShort(p.basePrice)} · +${moneyShort(p.stepPrice)}/${unit}`;
  return `${moneyShort(p.stepPrice)}/${unit}`;
}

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

/* ---------- Hoá đơn (dạng HTML để xem + dạng text để copy gửi Zalo/Messenger) ---------- */
function buildInvoice(o, s, kind) {
  const isFinal = kind === 'final' && o.settlement;
  const title = isFinal ? 'Thanh toán khi trả đồ' : 'Xác nhận thuê & đặt cọc';
  const rows = [];
  o.items.forEach(it => rows.push([`${it.name} ×${it.qty}`, money(it.price)]));
  rows.push([o.rentOverride ? 'Tiền thuê (đã điều chỉnh)' : 'Tiền thuê', money(o.rentTotal), true]);
  const docs = (o.documents || []).map(d => d.type + (d.note ? ` (${d.note})` : '')).join(', ');
  if (!isFinal) {
    if (o.deposit && o.deposit.amount) {
      rows.push([`Tiền cọc (${o.deposit.method === 'transfer' ? 'chuyển khoản' : 'tiền mặt'})`, money(o.deposit.amount) + (o.deposit.received ? ' – đã nhận' : '')]);
    }
    if (docs) rows.push(['Giữ giấy tờ', docs]);
    if (o.otherCollateral) rows.push(['Tài sản đảm bảo', o.otherCollateral]);
  } else {
    const st = o.settlement;
    st.charges.forEach(c => rows.push([(CHARGE_TYPES[c.type] || 'Phụ phí') + (c.note ? ` – ${c.note}` : ''), money(c.amount)]));
    if (st.depositUsed) rows.push(['Trừ tiền cọc', '−' + money(st.depositUsed)]);
    rows.push([st.due >= 0 ? 'Khách còn phải trả' : 'Shop hoàn lại khách', money(Math.abs(st.due)), true]);
    if (st.tip) rows.push(['Tiền tip (cảm ơn!)', money(st.tip)]);
  }
  const bank = s.bankAccount ? `${s.bankName} ${s.bankAccount}${s.bankOwner ? ' – ' + s.bankOwner : ''}` : '';
  const dur = durText(o.endAt - o.startAt);

  const text = [
    s.shopName + (s.shopPhone ? ` – ${s.shopPhone}` : ''),
    `${title} · Mã đơn ${o.code || '(mới)'}`,
    `Khách: ${o.customerName || 'Khách lẻ'}${o.customerPhone ? ' – ' + o.customerPhone : ''}`,
    `Nhận ${fmtDT(o.startAt)} → Trả ${fmtDT(o.endAt)} (${dur})`,
    '------------------',
    ...rows.map(r => `${r[0]}: ${r[1]}`),
    ...(o.rules ? ['------------------', 'Quy định:', o.rules] : []),
    ...(bank ? ['------------------', 'Chuyển khoản: ' + bank] : []),
  ].join('\n');

  const html = `<div class="invoice">
    <div class="iv-shop">${esc(s.shopName)}</div>
    <div class="iv-code">${esc(o.code || 'ĐƠN MỚI')}</div>
    <div class="iv-title">${title}</div>
    <div class="iv-sub">${esc(o.customerName || 'Khách lẻ')}${o.customerPhone ? ' · ' + esc(o.customerPhone) : ''}</div>
    <div class="iv-time">
      <div><small>Nhận</small><b>${fmtDT(o.startAt)}</b></div>
      <div><small>Thời gian</small><b>${dur}</b></div>
      <div><small>Trả</small><b>${fmtDT(o.endAt)}</b></div>
    </div>
    <hr>
    ${rows.map(r => `<div class="iv-line ${r[2] ? 'strong' : ''}"><span>${esc(r[0])}</span><span>${esc(r[1])}</span></div>`).join('')}
    ${o.rules ? `<hr><div class="iv-rules">${esc(o.rules)}</div>` : ''}
    ${bank ? `<hr><div class="iv-bank">Chuyển khoản: ${esc(bank)}</div>` : ''}
  </div>`;
  return { html, text };
}

function itemsText(o) { return (o.items || []).map(i => `${i.name} ×${i.qty}`).join(', ') || '—'; }

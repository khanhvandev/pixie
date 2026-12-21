'use strict';
/* Thông báo nhắc việc (chạy ngay trên máy, không gửi dữ liệu khách lên máy chủ nào).
   Giới hạn: không có máy chủ push, nên chỉ báo được khi app đang mở hoặc vừa chạy nền.
   Trên iPhone cần "Thêm vào Màn hình chính" (iOS 16.4+) mới có thông báo. */

const NOTIFY_KEY = 'pixie-notify-on';
const NOTIFY_LOG = 'pixie-notify-log';
let swReg = null;

function notifySupported() { return 'Notification' in window; }
function notifyEnabledHere() { return notifySupported() && Notification.permission === 'granted' && localStorage.getItem(NOTIFY_KEY) === '1'; }

async function registerSW() {
  if (!('serviceWorker' in navigator) || !/^https:|^http:\/\/(localhost|127\.0\.0\.1)/.test(location.href)) return null;
  try { swReg = await navigator.serviceWorker.register('sw.js', { scope: './' }); } catch (err) { console.warn('SW', err); }
  navigator.serviceWorker.addEventListener('message', e => { if (e.data && e.data.goto) location.href = e.data.goto; });
  return swReg;
}

async function enableNotify() {
  if (!notifySupported()) { toast('Trình duyệt này không hỗ trợ thông báo. Trên iPhone: mở bằng Safari → Chia sẻ → Thêm vào MH chính, rồi mở app từ màn hình chính.', 'err'); return false; }
  const p = await Notification.requestPermission();
  if (p !== 'granted') { toast('Bạn chưa cho phép thông báo. Mở cài đặt trình duyệt để cho phép.', 'err'); return false; }
  localStorage.setItem(NOTIFY_KEY, '1');
  await registerSW();
  return true;
}
function disableNotify() { localStorage.removeItem(NOTIFY_KEY); }

async function showNotify(title, body, url, tag) {
  const opts = { body, tag, icon: 'icons/icon-192.png', badge: 'icons/icon-192.png', data: { url: url || './' } };
  try {
    const reg = swReg || (navigator.serviceWorker && await navigator.serviceWorker.getRegistration());
    if (reg) { await reg.showNotification(title, opts); return; }
    new Notification(title, opts);
  } catch (err) {
    toast(`${title}: ${body}`);
  }
}

function notifyLog() { try { return JSON.parse(localStorage.getItem(NOTIFY_LOG) || '{}'); } catch { return {}; } }
function markSent(log, key) {
  log[key] = Date.now();
  const cut = Date.now() - 3 * DAY;
  for (const k of Object.keys(log)) if (log[k] < cut) delete log[k];
  localStorage.setItem(NOTIFY_LOG, JSON.stringify(log));
}
function atToday(hhmm, now) { const [h, m] = String(hhmm || '08:00').split(':').map(Number); const d = new Date(now); d.setHours(h || 0, m || 0, 0, 0); return d.getTime(); }

/** Chạy mỗi phút: kiểm tra và gửi các thông báo đến hạn (mỗi việc chỉ báo 1 lần) */
async function notifyTick() {
  if (!notifyEnabledHere()) return;
  const s = await getSettings();
  const now = Date.now(), lead = (s.notifyLeadMin || 30) * MIN;
  const log = notifyLog();
  const orders = await db.orders.toArray();
  const link = o => '#/orders/' + encodeURIComponent(o.id);
  const who = o => `${o.customerName || 'Khách lẻ'} · ${itemsText(o)}`;
  const send = async (key, title, body, url) => { if (log[key]) return; markSent(log, key); await showNotify(title, body, url, key); };

  for (const o of orders) {
    if (s.notifyPickup && o.status === 'confirmed' && now >= o.startAt - lead && now < o.startAt + HOUR)
      await send(`p:${o.id}:${o.startAt}`, `Sắp đến giờ giao ${fmtTime(o.startAt)}`, `${o.code} · ${who(o)}`, link(o));
    if (s.notifyReturn && o.status === 'rented' && now >= o.endAt - lead && now < o.endAt)
      await send(`r:${o.id}:${o.endAt}`, `Sắp đến giờ nhận trả ${fmtTime(o.endAt)}`, `${o.code} · ${who(o)}`, link(o));
    if (s.notifyOverdue && o.status === 'rented' && now >= o.endAt + lead && now < o.endAt + DAY)
      await send(`o:${o.id}:${o.endAt}`, `Quá hạn trả: ${o.customerName || 'Khách lẻ'}`, `${o.code} · hẹn trả ${fmtDT(o.endAt)} · ${itemsText(o)}`, link(o));
  }

  const today = startOfDay(now), tomorrow = addDays(today, 1), dayKey = toInputDate(now);
  const inDay = (t, d0) => t >= d0 && t < addDays(d0, 1);
  const morning = atToday(s.morningAt, now), evening = atToday(s.eveningAt, now);
  if (s.notifyMorning && now >= morning && now < morning + 3 * HOUR) {
    const give = orders.filter(o => o.status === 'confirmed' && inDay(o.startAt, today)).length;
    const back = orders.filter(o => o.status === 'rented' && inDay(o.endAt, today)).length;
    const late = orders.filter(o => o.status === 'rented' && o.endAt < now).length;
    await send(`m:${dayKey}`, 'Chào buổi sáng! Việc hôm nay', `${give} đơn giao · ${back} đơn nhận trả${late ? ` · ${late} đơn quá hạn` : ''}`, '#/');
  }
  if (s.notifyEvening && now >= evening && now < evening + 3 * HOUR) {
    const done = orders.filter(o => (o.handover && inDay(o.handover.at, today)) || (o.ret && inDay(o.ret.at, today))).length;
    const pending = orders.filter(o => (o.status === 'confirmed' && o.startAt < tomorrow) || (o.status === 'rented' && o.endAt < tomorrow) || o.status === 'returned').length;
    const tmr = orders.filter(o => (o.status === 'confirmed' && inDay(o.startAt, tomorrow)) || (o.status === 'rented' && inDay(o.endAt, tomorrow))).length;
    await send(`e:${dayKey}`, 'Tổng kết cuối ngày', `${done} việc đã xong · ${pending} việc còn dở · ngày mai có ${tmr} lịch giao/nhận`, '#/calendar?view=week');
  }
}

function startNotify() {
  if (notifyEnabledHere()) registerSW();
  notifyTick();
  setInterval(notifyTick, 60 * 1000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) notifyTick(); });
}

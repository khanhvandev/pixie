'use strict';
/* Tiện ích giao diện dùng chung */

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const MIN = 60e3, HOUR = 36e5, DAY = 864e5;

function esc(v) {
  return String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/* ---------- Tiền ---------- */
function money(n) { return Math.round(Number(n) || 0).toLocaleString('vi-VN') + ' ₫'; }
function moneyShort(n) {
  n = Number(n) || 0;
  if (n >= 1e6) return (Math.round(n / 1e5) / 10).toLocaleString('vi-VN') + 'tr';
  if (n >= 1e3) return Math.round(n / 1e3) + 'k';
  return String(n);
}
function parseMoney(v) { return Number(String(v ?? '').replace(/[^\d]/g, '')) || 0; }
function fmtMoneyInput(n) { n = Number(n) || 0; return n ? n.toLocaleString('vi-VN') : ''; }

// Tự định dạng mọi ô nhập tiền có thuộc tính data-money
document.addEventListener('input', e => {
  const el = e.target;
  if (el.matches && el.matches('input[data-money]')) {
    const n = parseMoney(el.value);
    el.value = n ? n.toLocaleString('vi-VN') : '';
  }
});

/* ---------- Ngày giờ ---------- */
const pad = n => String(n).padStart(2, '0');
function fmtDate(ts) { const d = new Date(ts); return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`; }
function fmtDT(ts) { const d = new Date(ts); return `${pad(d.getDate())}/${pad(d.getMonth() + 1)} ${pad(d.getHours())}:${pad(d.getMinutes())}`; }
function fmtTime(ts) { const d = new Date(ts); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; }
function toInputDT(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
function fromInputDT(v) { if (!v) return null; const t = new Date(v).getTime(); return isNaN(t) ? null : t; }
function toInputDate(ts) { if (!ts) return ''; const d = new Date(ts); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
function fromInputDate(v) { if (!v) return null; const t = new Date(v + 'T00:00').getTime(); return isNaN(t) ? null : t; }
function startOfDay(ts) { const d = new Date(ts); d.setHours(0, 0, 0, 0); return d.getTime(); }
function addDays(ts, n) { const d = new Date(ts); d.setDate(d.getDate() + n); return d.getTime(); }
function durText(ms) {
  if (!(ms > 0)) return '—';
  const totalH = Math.round(ms / HOUR * 2) / 2;
  const d = Math.floor(totalH / 24), h = totalH - d * 24;
  if (d && h) return `${d} ngày ${h} giờ`;
  if (d) return `${d} ngày`;
  return `${h} giờ`;
}
const WEEKDAYS = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'];

/* ---------- Chuỗi ---------- */
function slugSku(s) {
  return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd').replace(/Đ/g, 'D').toUpperCase()
    .replace(/[^A-Z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
}
function normPhone(p) {
  p = String(p || '').replace(/[^\d+]/g, '');
  if (p.startsWith('+84')) p = '0' + p.slice(3);
  return p;
}
function plain(s) { return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').toLowerCase(); }

/* ---------- Render / thông báo / hộp thoại ---------- */
function render(html) { $('#main').innerHTML = html; window.scrollTo(0, 0); if (html.includes('invoice') || html.includes('pl-card')) warmInvoiceShots(); }

function toast(msg, type = 'ok') {
  let box = $('#toasts');
  if (!box) { box = document.createElement('div'); box.id = 'toasts'; document.body.appendChild(box); }
  const t = document.createElement('div');
  t.className = 'toast ' + type;
  t.textContent = msg;
  box.appendChild(t);
  setTimeout(() => t.remove(), 3200);
}

function modal(html, { wide = false, onClose } = {}) {
  const wrap = document.createElement('div');
  wrap.className = 'modal-wrap';
  wrap.innerHTML = `<div class="modal ${wide ? 'wide' : ''}">${html}</div>`;
  document.body.appendChild(wrap);
  let closed = false;
  const close = () => { if (closed) return; closed = true; wrap.remove(); onClose && onClose(); };
  wrap.addEventListener('click', e => { if (e.target === wrap || e.target.closest('[data-close]')) close(); });
  return { el: wrap.querySelector('.modal'), close };
}

function confirmBox(message, { title = 'Xác nhận', okText = 'Đồng ý', danger = false } = {}) {
  return new Promise(resolve => {
    let ok = false;
    const m = modal(`<h3>${esc(title)}</h3><p>${esc(message)}</p>
      <div class="row end"><button class="btn" data-close>Quay lại</button>
      <button class="btn ${danger ? 'danger' : 'primary'}" id="cbOk">${esc(okText)}</button></div>`,
      { onClose: () => resolve(ok) });
    m.el.querySelector('#cbOk').onclick = () => { ok = true; m.close(); };
  });
}

async function copyText(text) {
  try { await navigator.clipboard.writeText(text); toast('Đã sao chép'); }
  catch { toast('Không sao chép được, hãy bôi đen và copy tay', 'err'); }
}

/* ---------- Ảnh: thu nhỏ trước khi lưu ---------- */
function resizeImage(file, max = 1280, quality = 0.75) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const s = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * s);
      c.height = Math.round(img.height * s);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL('image/jpeg', quality));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Không đọc được ảnh')); };
    img.src = url;
  });
}

/** Ô chọn ảnh (tối đa max ảnh). Trả về mảng dataURL, cập nhật trực tiếp. */
function photoPicker(container, max = 5) {
  const photos = [];
  const draw = () => {
    container.innerHTML = `<div class="photos">
      ${photos.map((p, i) => `<div class="ph"><img src="${p}" alt=""><button type="button" data-rm="${i}" title="Bỏ ảnh">×</button></div>`).join('')}
      ${photos.length < max ? `<label class="ph add">+ Thêm ảnh<input type="file" accept="image/*" multiple hidden></label>` : ''}
    </div><div class="hint">${photos.length}/${max} ảnh. Chụp tình trạng máy, không chụp mặt khách hay giấy tờ.</div>`;
  };
  container.addEventListener('change', async e => {
    if (e.target.type !== 'file') return;
    for (const f of Array.from(e.target.files).slice(0, max - photos.length)) {
      try { photos.push(await resizeImage(f)); } catch (err) { toast(err.message, 'err'); }
    }
    draw();
  });
  container.addEventListener('click', e => {
    const b = e.target.closest('[data-rm]');
    if (b) { photos.splice(+b.dataset.rm, 1); draw(); }
  });
  draw();
  return photos;
}

function emptyPage(msg, back = '#/') {
  render(`<div class="card empty">${esc(msg)}<br><a href="${back}">‹ Quay lại</a></div>`);
}

/* ---------- Lưu ảnh hoá đơn (gửi khách qua Zalo/Messenger) ---------- */
let _h2c;
// html2canvas vẽ bóng đổ thành lớp xám phủ cả ảnh: tắt bóng trong bản chụp
// Safari (iPhone) báo "The operation is insecure" khi canvas vẽ ảnh SVG (dải lá, logo, mã QR).
// Trước khi chụp: vẽ lại mọi SVG bằng canvas (Path2D) thành PNG, nên html2canvas không phải vẽ SVG nào.
function pathCanvas(doc, w, h, scale, draw) {
  const c = doc.createElement('canvas'); c.width = Math.round(w * scale); c.height = Math.round(h * scale);
  const g = c.getContext('2d'); g.scale(scale, scale); draw(g);
  return c;
}
const pathPng = (w, h, scale, draw) => pathCanvas(document, w, h, scale, draw).toDataURL('image/png');
let _decoPng = null;
function decoPng() {
  if (_decoPng) return _decoPng;
  const band = pathPng(30, 14, 4, g => {
    g.lineCap = 'round'; g.lineWidth = .9; g.strokeStyle = '#fffdf6';
    g.globalAlpha = .55; g.fillStyle = '#6f8f3f'; g.fill(new Path2D('M3 12C3 6.5 7 2.5 13 2.5c0 5.5-4 9.5-10 9.5z'));
    g.globalAlpha = 1; g.stroke(new Path2D('M3 12l6-5'));
    g.globalAlpha = .6; g.fillStyle = '#a6c46a'; g.fill(new Path2D('M27 2.5c0 5.5-4 9.5-10 9.5 0-5.5 4-9.5 10-9.5z'));
    g.globalAlpha = 1; g.stroke(new Path2D('M27 2.5l-6 5'));
  });
  const leaf = pathPng(100, 100, 4, g => {
    g.fillStyle = '#6f8f3f'; g.fill(new Path2D('M10 90C10 45 40 12 92 10c-2 50-34 80-82 80z'));
    g.strokeStyle = '#fffdf6'; g.lineWidth = 3; g.lineCap = 'round'; g.stroke(new Path2D('M10 90L62 40M34 66l-2-18M48 52l14 2M24 78l-12-4'));
  });
  return (_decoPng = { band, leaf });
}
/** Vẽ một <svg> (chỉ path/rect) lên context g, theo màu tính từ CSS, kích thước = khung svg trên trang */
function svgDraw(svg, g) {
  const r = svg.getBoundingClientRect();
  const vb = (svg.getAttribute('viewBox') || `0 0 ${r.width} ${r.height}`).split(/[\s,]+/).map(Number);
  if (!r.width || !r.height || vb.length < 4) return;
  g.scale(r.width / vb[2], r.height / vb[3]); g.translate(-vb[0], -vb[1]);
  const len = (v, full) => /%$/.test(v || '') ? parseFloat(v) / 100 * full : parseFloat(v) || 0;
  svg.querySelectorAll('path, rect').forEach(el => {
    const cs = getComputedStyle(el);
    let p;
    if (el.tagName.toLowerCase() === 'rect') {
      p = new Path2D();
      p.rect(len(el.getAttribute('x'), vb[2]), len(el.getAttribute('y'), vb[3]), len(el.getAttribute('width'), vb[2]), len(el.getAttribute('height'), vb[3]));
    } else p = new Path2D(el.getAttribute('d') || '');
    const fill = el.getAttribute('fill') || cs.fill, stroke = el.getAttribute('stroke') || cs.stroke;
    if (fill && fill !== 'none') { g.fillStyle = fill; g.fill(p); }
    if (stroke && stroke !== 'none') {
      g.strokeStyle = stroke; g.lineWidth = parseFloat(cs.strokeWidth) || 1;
      g.lineCap = cs.strokeLinecap || 'butt'; g.lineJoin = cs.strokeLinejoin || 'miter'; g.stroke(p);
    }
  });
}
let _decoCss = '';
const H2C_OPTS = { backgroundColor: '#fffefa', scale: 2, onclone: doc => {
  const win = doc.defaultView;
  doc.querySelectorAll('.invoice, .pl-card').forEach(e => { e.style.boxShadow = 'none'; });
  doc.querySelectorAll('.invoice').forEach(e => { e.style.backgroundImage = 'none'; });
  doc.querySelectorAll('svg').forEach(e => { e.style.visibility = 'hidden'; });   // logo, mã QR: vẽ thẳng lên ảnh sau khi chụp   // vết khuyết vé (radial-gradient) bị vẽ thành chấm tròn ở góc
  // html2canvas đã chép ::before/::after thành thẻ thật (style inline, còn ảnh nền SVG): đổi sang PNG hoặc bỏ
  let png = null;
  if (_decoCss === '') { try { png = decoPng(); } catch (e) { console.warn('deco', e); } }
  doc.querySelectorAll('[style]').forEach(e => {
    if ((e.getAttribute('style') || '').includes('mask')) { e.style.mask = 'none'; e.style.webkitMask = 'none'; }
    const bg = e.style.backgroundImage || '';
    if (!bg.includes('image/svg')) return;
    if (!png) { e.style.backgroundImage = 'none'; return; }
    const n = (bg.match(/url\(/g) || []).length;
    e.style.backgroundImage = n > 1 ? `url("${png.band}"), url("${png.band}")` : `url("${png.leaf}")`;
  });
} };
/** Chụp el thành PNG; nếu Safari vẫn chặn (SecurityError) thì chụp lại không có hoạ tiết lá */
/** Hoá đơn dạng ngang: đầu hoá đơn ở trên, chi tiết bên trái, số tiền + mã QR bên phải.
 *  Đổi cấu trúc ngay trên phần tử (dùng cả khi hiển thị lẫn khi chụp ảnh gửi khách). */
function wideLayout(c) {
  if (!c || c.classList.contains('iv-wide') || !c.classList.contains('invoice') || c.classList.contains('iv-mini')) return c;
  c.classList.add('iv-wide');
  const pick = sel => { const n = c.querySelector(':scope > ' + sel); if (n) n.remove(); return n; };
  const head = document.createElement('div'); head.className = 'iv-w-head';
  ['.iv-shop', '.iv-code', '.iv-title', '.iv-greet'].forEach(sel => { const n = pick(sel); if (n) head.appendChild(n); });
  const qr = c.querySelector(':scope > .iv-qr');
  if (qr && qr.previousElementSibling && qr.previousElementSibling.tagName === 'HR') qr.previousElementSibling.remove();
  const right = document.createElement('div'); right.className = 'iv-w-right';
  if (qr) { const due = pick('.iv-due'); if (due) right.appendChild(due); right.appendChild(pick('.iv-qr')); }
  const left = document.createElement('div'); left.className = 'iv-w-left';
  [...c.children].forEach(n => left.appendChild(n));
  const body = document.createElement('div'); body.className = 'iv-w-body' + (qr ? '' : ' noqr');
  body.append(left); if (qr) body.append(right);
  c.append(head, body);
  return c;
}
/** Bản sao ngoài màn hình, khổ cố định gần vuông, chỉ dùng để chụp ảnh gửi khách */
function wideCopy(el) {
  if (!el.classList.contains('invoice') || el.classList.contains('iv-mini')) return null;
  const c = wideLayout(el.cloneNode(true));
  c.classList.add('iv-shot');
  c.style.cssText = 'position:fixed;left:-10000px;top:0;margin:0;';
  document.body.appendChild(c);
  return c;
}
async function captureBlob(el) {
  const h2c = await loadHtml2canvas();
  const wide = wideCopy(el);
  const target = wide || el;
  // Safari vẽ SVG / ảnh / canvas trong bản chụp thành ô trắng: ẩn chúng khi chụp,
  // rồi tự vẽ logo + mã QR thẳng lên ảnh kết quả, đúng vị trí trên trang.
  const shot = async () => {
    const er = target.getBoundingClientRect();
    const c = await h2c(target, H2C_OPTS);
    const k = c.width / er.width, g = c.getContext('2d');
    target.querySelectorAll('svg').forEach(svg => {
      const r = svg.getBoundingClientRect();
      // html2canvas để lại phép co giãn/dời trên context: đặt lại về gốc trước khi vẽ
      try { g.save(); g.setTransform(1, 0, 0, 1, 0, 0); g.translate((r.left - er.left) * k, (r.top - er.top) * k); g.scale(k, k); svgDraw(svg, g); }
      catch (e) { console.warn('svg', e); } finally { g.restore(); }
    });
    return await new Promise((res, rej) => { try { c.toBlob(b => b ? res(b) : rej(new Error('Không tạo được ảnh')), 'image/png'); } catch (e) { rej(e); } });
  };
  try {
    try { return await shot(); } catch (e) {
      if (!(e && e.name === 'SecurityError')) throw e;
      _decoCss = '.invoice::before, .invoice::after { display: none !important; }';
      return await shot();
    }
  } finally { if (wide) wide.remove(); }
}
function loadHtml2canvas() {
  if (window.html2canvas) return Promise.resolve(window.html2canvas);
  return _h2c || (_h2c = new Promise((res, rej) => {
    const sc = document.createElement('script');
    sc.src = 'https://unpkg.com/html2canvas@1.4.1/dist/html2canvas.min.js';
    sc.onload = () => res(window.html2canvas);
    sc.onerror = () => { _h2c = null; rej(new Error('Không tải được thư viện chụp ảnh (cần mạng).')); };
    document.head.appendChild(sc);
  }));
}
function downloadBlob(blob, filename) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
/* Ảnh chụp sẵn: iPhone chỉ cho sao chép / chia sẻ ngay trong lúc bấm, nên chụp trước khi hoá đơn hiện ra */
const _shotCache = new WeakMap();
function cachedBlob(el) {
  const c = _shotCache.get(el);
  if (c && c.html === el.innerHTML) return c.p;
  const p = captureBlob(el);
  _shotCache.set(el, { html: el.innerHTML, p });
  p.catch(() => _shotCache.delete(el));
  return p;
}
let _warmT;
function warmInvoiceShots() {
  document.querySelectorAll('#main #inv > .invoice').forEach(wideLayout);
  clearTimeout(_warmT);
  _warmT = setTimeout(() => document.querySelectorAll('#main .invoice, #main .pl-card').forEach(el => { if (el.offsetParent) cachedBlob(el).catch(() => {}); }), 700);
}
const isPhone = () => /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

/** Không sao chép/chia sẻ tự động được: hiện ảnh để nhấn giữ → Sao chép / Lưu vào Ảnh, kèm nút Chia sẻ */
function showImageSheet(blob, name) {
  const url = URL.createObjectURL(blob);
  const file = new File([blob], name + '.png', { type: 'image/png' });
  const canShare = navigator.canShare && navigator.canShare({ files: [file] });
  const m = modal(`<h3>Ảnh để gửi khách</h3>
    <div class="muted">Nhấn giữ vào ảnh → <b>Sao chép</b> hoặc <b>Lưu vào Ảnh</b>.</div>
    <img class="shot-preview" src="${url}" alt="${esc(name)}">
    <div class="row end">${canShare ? '<button class="btn primary" id="shShare">Chia sẻ…</button>' : '<button class="btn primary" id="shDown">Tải ảnh</button>'}<button class="btn" data-close>Đóng</button></div>`,
    { onClose: () => setTimeout(() => URL.revokeObjectURL(url), 1000) });
  const sh = $('#shShare', m.el), dn = $('#shDown', m.el);
  if (sh) sh.onclick = () => navigator.share({ files: [file], title: name }).catch(e => { if (e && e.name !== 'AbortError') toast(e.message, 'err'); });
  if (dn) dn.onclick = () => downloadBlob(blob, file.name);
}

async function saveInvoiceImage(el, name, mode = 'auto') {
  if (!el) return;
  let blob;
  try { blob = await cachedBlob(el); }
  catch (err) { console.warn(err); return toast(`Không tạo được ảnh: ${err.message || err.name}`, 'err'); }
  const file = new File([blob], name + '.png', { type: 'image/png' });
  const canShare = navigator.canShare && navigator.canShare({ files: [file] });
  if (mode === 'download' || !isPhone()) { downloadBlob(blob, file.name); return toast('Đã lưu ảnh'); }
  if (!canShare) return showImageSheet(blob, name);
  try { await navigator.share({ files: [file], title: name }); }
  catch (e) { if (e && e.name === 'AbortError') return; showImageSheet(blob, name); }
}

/** Sao chép ảnh hoá đơn vào bộ nhớ tạm để dán vào Zalo / Messenger.
 *  clipboard.write phải gọi ngay trong lúc bấm (Safari), nên truyền Promise ảnh (đã chụp sẵn) vào ClipboardItem. */
function copyInvoiceImage(el, name, what = 'ảnh đơn') {
  if (!el) return;
  const blobP = cachedBlob(el);
  const fallback = err => {
    console.warn(err);
    blobP.then(b => showImageSheet(b, name), e => toast(`Không tạo được ảnh: ${e.message || e.name}`, 'err'));
  };
  if (!(navigator.clipboard && window.ClipboardItem)) return fallback(new Error('no clipboard'));
  try {
    navigator.clipboard.write([new ClipboardItem({ 'image/png': blobP })])
      .then(() => toast(`Đã sao chép ${what}, dán vào Zalo / Messenger.`, 'ok'))
      .catch(fallback);
  } catch (err) { fallback(err); }
}

/** Nút quay lại của trang chi tiết: về trang đã mở nó (Lịch, Tổng quan, Khách…), giữ qua các trang con của chính nó */
const BACK_LABELS = { '': 'Tổng quan', calendar: 'Lịch thuê', orders: 'Đơn thuê', customers: 'Khách hàng', assets: 'Tài sản', reports: 'Báo cáo', blacklist: 'Blacklist', settings: 'Cài đặt' };
function backTarget(key, selfPrefix, fallback) {
  let prev = window.__prevHash;
  try { prev = prev && decodeURIComponent(prev); } catch { /* giữ nguyên */ }
  const sk = 'pixie-back:' + key;
  if (prev && !prev.startsWith(selfPrefix)) {
    const path = prev.replace(/^#\/?/, '').split('?')[0];
    // từ trang danh sách / lịch / tổng quan thì nhớ; từ trang tạo/sửa khác thì về mặc định
    const ok = !path.includes('/') || /^customers\/[^/]+$|^assets\/[^/]+$/.test(path);
    // vừa tạo đơn xong: quay về nơi đã mở màn tạo đơn (VD lịch thuê)
    const fromNew = path === 'orders/new' && key !== 'new' && sessionStorage.getItem('pixie-back:new');
    sessionStorage.setItem(sk, fromNew || (ok ? prev : fallback));
  }
  const href = sessionStorage.getItem(sk) || fallback;
  const path = href.replace(/^#\/?/, '').split('?')[0];
  const sec = path.split('/')[0];
  const label = path.includes('/') ? ({ customers: 'Khách hàng', assets: 'Tài sản' }[sec] || 'Quay lại') : (BACK_LABELS[sec] || 'Quay lại');
  return { href, label };
}

/* ---------- Phân trang dùng chung ---------- */
const PAGE_SIZES = [20, 50, 100];
function pageSize(key) { const n = +localStorage.getItem('pixie-pagesize:' + key); return PAGE_SIZES.includes(n) ? n : 20; }
/** Ghi trang hiện tại lên địa chỉ (không render lại) để bấm Back quay về đúng trang */
function rememberPage(page) {
  const [path, qs] = location.hash.split('?');
  const p = new URLSearchParams(qs || '');
  if (page > 1) p.set('page', page); else p.delete('page');
  const s = p.toString();
  history.replaceState(null, '', path + (s ? '?' + s : ''));
}
/** Vẽ thanh phân trang vào el; onGo(page, size) được gọi khi người dùng đổi trang / số dòng */
function drawPager(el, { total, page, size, key }, onGo) {
  const pages = Math.max(1, Math.ceil(total / size));
  if (total <= PAGE_SIZES[0]) { el.innerHTML = total ? `<span class="muted">${total} mục</span>` : ''; return; }
  const nums = [];
  for (let i = 1; i <= pages; i++) {
    if (i === 1 || i === pages || Math.abs(i - page) <= 1) nums.push(i);
    else if (nums[nums.length - 1] !== '…') nums.push('…');
  }
  const from = (page - 1) * size + 1, to = Math.min(total, page * size);
  el.innerHTML = `
    <span class="muted">${from}–${to} / ${total}</span>
    <div class="pager-nums">
      <button class="pg" data-pg="${page - 1}" ${page <= 1 ? 'disabled' : ''} aria-label="Trang trước">‹</button>
      ${nums.map(n => n === '…' ? '<span class="pg-gap">…</span>' : `<button class="pg ${n === page ? 'on' : ''}" data-pg="${n}">${n}</button>`).join('')}
      <button class="pg" data-pg="${page + 1}" ${page >= pages ? 'disabled' : ''} aria-label="Trang sau">›</button>
    </div>
    <select class="pg-size" aria-label="Số dòng mỗi trang">${PAGE_SIZES.map(n => `<option value="${n}" ${n === size ? 'selected' : ''}>${n} / trang</option>`).join('')}</select>`;
  el.onclick = e => { const b = e.target.closest('[data-pg]'); if (b && !b.disabled) onGo(+b.dataset.pg, size); };
  el.querySelector('.pg-size').onchange = e => { const n = +e.target.value; localStorage.setItem('pixie-pagesize:' + key, n); onGo(1, n); };
}

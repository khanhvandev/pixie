'use strict';
/* global qrcode, BANKS */
/* Tạo mã VietQR (chuẩn EMVCo / NAPAS 247) ngay trên máy – không gọi API ngoài.
   Ngân hàng nào trong app của khách cũng quét được, tự điền số tài khoản, số tiền, nội dung. */

function bankByBin(bin) {
  const b = (typeof BANKS !== 'undefined' ? BANKS : []).find(x => x[0] === String(bin));
  return b ? { bin: b[0], short: b[1], name: b[2], code: b[3] } : null;
}

function crc16ccitt(str) {
  let crc = 0xFFFF;
  for (let i = 0; i < str.length; i++) {
    crc ^= str.charCodeAt(i) << 8;
    for (let j = 0; j < 8; j++) crc = (crc & 0x8000) ? ((crc << 1) ^ 0x1021) & 0xFFFF : (crc << 1) & 0xFFFF;
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}
const tlv = (id, v) => id + String(v.length).padStart(2, '0') + v;

/** Bỏ dấu, chỉ giữ chữ/số/khoảng trắng (nội dung chuyển khoản an toàn cho mọi ngân hàng) */
function qrText(s, max = 25) {
  return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D')
    .replace(/[^A-Za-z0-9 ]/g, '').replace(/\s+/g, ' ').trim().slice(0, max);
}

/** Chuỗi dữ liệu VietQR. amount = 0 → QR tĩnh (khách tự nhập tiền) */
function vietqrPayload({ bin, account, amount, content }) {
  const acc = tlv('00', 'A000000727') + tlv('01', tlv('00', String(bin)) + tlv('01', String(account).replace(/\s/g, ''))) + tlv('02', 'QRIBFTTA');
  let p = tlv('00', '01') + tlv('01', amount > 0 ? '12' : '11') + tlv('38', acc) + tlv('53', '704');
  if (amount > 0) p += tlv('54', String(Math.round(amount)));
  p += tlv('58', 'VN');
  const c = qrText(content);
  if (c) p += tlv('62', tlv('08', c));
  p += '6304';
  return p + crc16ccitt(p);
}

/** Ảnh QR dạng SVG (sắc nét khi in / lưu ảnh) */
function qrSvg(text) {
  if (typeof qrcode === 'undefined') return '<div class="muted">Chưa tải được thư viện QR (cần mạng).</div>';
  const q = qrcode(0, 'M');
  q.addData(text);
  q.make();
  return q.createSvgTag({ cellSize: 4, margin: 0, scalable: true });
}

/** Nội dung chuyển khoản: "PX DH0012 COC" / "PX DH0012 TT" */
function transferNote(o, kind) {
  return `PX ${String(o.code || '').replace(/[^A-Za-z0-9]/g, '')} ${kind === 'final' ? 'TT' : 'COC'}`.trim();
}

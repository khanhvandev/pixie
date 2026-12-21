# Pixie – Quản lý cho thuê máy ảnh (MVP)

Web app chạy hoàn toàn trên trình duyệt: HTML/CSS/JS thuần + IndexedDB (Dexie.js). Không cần server, không cần build.

## Chạy
```bash
cd camera-rental-web
python3 -m http.server 8765      # rồi mở http://localhost:8765
```
Lần đầu cần mạng để tải Dexie từ unpkg. Muốn dùng offline hoàn toàn: tải `dexie.min.js` về `js/vendor/` và sửa thẻ `<script>` trong `index.html`.

Vào **Cài đặt & sao lưu → Nạp dữ liệu mẫu** để có sẵn máy, khách và đơn để thử.

## Cấu trúc
| File | Nội dung |
|---|---|
| `js/db.js` | Schema Dexie, trạng thái đơn, tính giá, kiểm tra máy trống, hoá đơn |
| `js/ui.js` | Hàm tiện ích: định dạng tiền/ngày, modal, toast, chọn ảnh |
| `js/app.js` | Router theo hash (`#/orders/5`, `#/calendar?view=month`) |
| `js/views-*.js` | Từng màn hình: tổng quan, lịch, đơn, giao/nhận, tài sản, khách, cài đặt |

## Dữ liệu (IndexedDB `rentcam` – giữ tên cũ để không mất dữ liệu)
- `products`: mẫu máy, bảng giá `{stepPrice, stepUnit, baseHours, basePrice}`, phụ kiện
- `units`: từng máy (`available | maintenance | lost | retired`)
- `customers`: khách
- `orders`: đơn, gồm luôn items, cọc, giấy tờ, phiếu giao (`handover`), phiếu nhận (`ret`), thanh toán (`settlement`)
- `photos`: ảnh tình trạng lúc giao/nhận (dataURL đã thu nhỏ)
- `settings`: thông tin shop, thời gian đệm, tài khoản ngân hàng, bộ đếm mã đơn

## Luồng đơn
`Nháp` → `Giữ chỗ` (1h/24h/3 ngày, hết hạn tự nhả máy) → `Đã xác nhận` → **Giao đồ** → `Đang thuê` (quá giờ trả → `Quá hạn`) → **Nhận lại & thanh toán** → `Hoàn tất` (hoặc `Chờ thanh toán` nếu chưa thu/hoàn tiền xong). Có thể `Huỷ` trước khi giao.

Máy trống = số máy "Sẵn sàng" − số máy bị đơn giữ chỗ còn hạn / đã xác nhận / đang thuê chiếm trong khoảng đó (cộng thời gian đệm trước/sau; đơn giao sớm hoặc trả trễ tính theo thời gian thực tế).

## Lưu ý
Dữ liệu chỉ nằm trong trình duyệt và theo từng địa chỉ (origin): mở bằng `localhost:8765` và `127.0.0.1:8765` là hai kho dữ liệu khác nhau. Hãy xuất file sao lưu thường xuyên.

## Theo thiết kế Google Sheet của shop
- **Bảng giá theo số ngày**: giá 6 tiếng (nửa ngày) + giá/ngày theo bậc (1 ngày, 2 ngày, từ 3 ngày). Mỗi đơn có "Số ngày tính tiền" (bước 0,5) và có thể sửa tay tổng tiền cho từng khách.
- **Từng máy cụ thể** (VD Canon R50 (1), (2), (3)): đơn gán vào 1 máy, lịch lọc theo máy, mỗi máy có chi phí đầu tư, giá bán lại → tính hoà vốn.
- **Trạng thái như sheet**: Đã cọc giữ lịch / Đặt lịch không cọc / Đang thuê / Đã thuê / Đã huỷ (có "tiền giữ lại" tính vào doanh thu).
- **Cọc**: cọc giữ lịch (trừ vào tiền thuê) và cọc khi lấy máy (tiền / đồ: laptop, iPad… / CCCD).
- **Báo cáo** theo tháng lấy máy (cột "Ngày lấy máy"): số ca, doanh thu từng máy, dự kiến; bảng hoà vốn từng máy.
- **Blacklist**: cảnh báo khi tạo đơn nếu trùng SĐT / họ tên.

## Đồng bộ (Dexie Cloud)
- `js/config.js` chứa địa chỉ database. Đăng nhập bằng email + mã OTP. Ảnh giao/nhận chỉ lưu trên máy chụp.
- File khoá `dexie-cloud.key` để ngoài repo (`~/.pixie-cloud`). Không commit dữ liệu thật (`*-private.json` đã bị bỏ qua).

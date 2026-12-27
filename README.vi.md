# dsh-message-tools

[![npm](https://img.shields.io/npm/v/dsh-message-tools)](https://www.npmjs.com/package/dsh-message-tools)

[English](README.md) | Tiếng Việt

Plugin cho [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (DSH), thêm bốn công cụ vào khung chat:

- Chạy lại một tin nhắn đã gửi.
- Quay về thời điểm trước khi một tin nhắn được gửi.
- Sửa tin nhắn đã gửi, có hoặc không chạy lại.
- Sửa câu trả lời và phần suy nghĩ (thinking) của model bằng trình soạn Markdown.

![Sửa tin nhắn đã gửi ngay tại bong bóng chat](docs/edit-message.png)

## Yêu cầu

DSH 0.4 có giao diện web. Đã thử trên 0.4.0-alpha.1 với câu trả lời giả lập; chưa thử với model thật.

## Cài đặt

Trong DSH, mở **Plugins**, chọn **Add plugin**, nhập `dsh-message-tools`, chọn **Install** rồi **Enable now**. Khởi động lại DSH nếu được yêu cầu.

Bạn cũng có thể cài từ terminal rồi tải lại trang:

```sh
dsh plugin --profile web add dsh-message-tools
```

## Cách dùng

Các nút nằm dưới mỗi tin nhắn. Với câu trả lời cũ, rê chuột vào câu trả lời để hiện nút.

| Nút | Tác dụng |
| --- | --- |
| **Run again from here** | Tiếp tục trong một cuộc trò chuyện mới từ điểm đó và gửi lại đúng tin nhắn |
| **Rewind to before this message** | Tiếp tục trong một cuộc trò chuyện mới, dừng ngay trước tin nhắn. Không chạy gì |
| **Edit message** | Mở phần chữ để sửa tại chỗ. **Save** chỉ sửa; **Save and run again** còn chạy lại từ đó trong một cuộc trò chuyện mới |
| **Edit reply and thinking** | Mở mọi phần trả lời và suy nghĩ của lượt đó trong trình soạn Markdown có xem trước |

![Sửa câu trả lời](docs/edit-reply.png)

- **Chạy lại và quay về sẽ lưu trữ (archive) cuộc trò chuyện cũ** và dừng việc đang chạy trong đó. Bạn có thể khôi phục nó từ danh sách đã lưu trữ.
- **Chỉ cuộc trò chuyện được quay về.** Những file model đã sửa vẫn giữ nguyên.
- **Save thay đổi nội dung model thấy từ lần gọi kế tiếp.** Các tin nhắn phía sau giữ nguyên, và bản sửa vẫn còn sau khi khởi động lại. Nội dung gốc cũng vẫn nằm trong file log của cuộc trò chuyện.
- Ảnh và file đính kèm được giữ lại khi chạy lại tin nhắn.
- Cuộc trò chuyện mới giữ model, quyền truy cập và plan mode đang được chọn, không lấy lại các lựa chọn lúc gửi tin nhắn.

## Giới hạn

- **Khởi động lại DSH sau khi tắt hoặc gỡ plugin.** Trước đó, các cuộc trò chuyện đang mở có bản sửa sẽ báo lỗi. Sau khi khởi động lại, chúng mở ra với nội dung gốc.
- Model có ký phần suy nghĩ, như Claude, có thể bỏ qua phần suy nghĩ đã sửa.
- Tìm kiếm và xuất dữ liệu dùng nội dung gốc.
- Nút **Branch** có sẵn của DSH bỏ mất những bản sửa được lưu sau điểm tách nhánh.
- Không sửa được tin nhắn đã bị nén (compact), vì model không còn thấy chúng.
- Sau khi sửa, prompt cache của model phải tính lại từ tin nhắn được sửa.
- DSH không có cách chính thức để đổi phần hiển thị của tin nhắn đã gửi, nên bản DSH sau này có thể hiện lại nội dung gốc cho tới khi plugin được cập nhật.

## Phát triển

```sh
pnpm install
pnpm test
pnpm build
```

`pnpm build` đóng gói `client/` thành `lib/client.js`. Các file khác chạy trực tiếp.

## Giấy phép

MIT. Các gói đóng kèm trong `lib/client.js` được liệt kê ở [THIRD-PARTY-LICENSES.txt](THIRD-PARTY-LICENSES.txt).

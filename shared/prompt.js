export function buildAiParserPrompt(rawText, existingBanks = []) {
  const existingList =
    existingBanks.length > 0
      ? existingBanks.map((b) => `- ${b.bank_code} (${b.bank_name})`).join('\n')
      : '- (chưa có ngân hàng nào)';

  return `Hãy phân tích nội dung thông báo giao dịch ngân hàng (raw text) bên dưới để tạo JSON config theo schema TingTing giúp tôi dán trực tiếp vào mục Settings -> Import Bank Regex (tôi không rành kỹ thuật để tự sửa tay JSON).

=== RAW TEXT MẪU ===
${rawText}
=== HẾT RAW TEXT ===

Các bank_code hiện có trong hệ thống:
${existingList}

QUY TẮC BẮT BUỘC (ĐỌC KỸ TRƯỚC KHI TRẢ LỜI):
1. KIỂM TRA TÊN NGÂN HÀNG TRƯỚC TIÊN:
   - Nếu trong RAW TEXT MẪU KHÔNG có dấu hiệu rõ ràng để xác định chắc chắn tên ngân hàng (ví dụ không thấy tên ngân hàng, mã/app đặc trưng như VietinBank/iPay, Vietcombank/VCB, Techcombank/TCB, MB Bank, ACB, TPBank, BIDV, VPBank, Agribank, Sacombank, VIB, SHB, HDBank, MSB, OCB, Timo, Cake...), thì:
     * TUYỆT ĐỐI KHÔNG xuất JSON vội!
     * TUYỆT ĐỐI KHÔNG tự điền các giá trị chung chung/mơ hồ như "Unknown", "Không xác định", "Ngân hàng", "N/A", "unknown_bank" vào \`bank_name\` hoặc \`bank_code\`.
     * Thay vào đó, hãy HỎI LẠI TÔI NGAY bằng 1 câu ngắn gọn, dễ hiểu (ví dụ: "Tin nhắn này là của ngân hàng nào ạ? VD: VietinBank, Vietcombank, Techcombank, MB Bank...") và chờ tôi trả lời tên ngân hàng rồi mới xuất JSON hoàn chỉnh.
   - Nếu tên ngân hàng đã rõ ràng từ raw text (hoặc ngay sau khi tôi trả lời tên ngân hàng), mới trả về DUY NHẤT 1 khối JSON hợp lệ, đầy đủ \`bank_name\` và \`bank_code\` chuẩn để tôi copy-paste dùng luôn mà không cần chỉnh sửa gì thêm.
2. Regex phải tương thích cả JavaScript RegExp (ES2018+) lẫn PHP PCRE: dùng named capture groups \`(?<name>...)\` và flags chỉ trong tập \`imsu\` (mặc định \`"isu"\`).
3. Các named group hỗ trợ trong \`extract_pattern\`:
   - \`time\`: thời gian giao dịch
   - \`account\` (hoặc \`account_number\`): số tài khoản (nullable)
   - \`sign\` (hoặc \`direction\`): dấu \`+\` / \`-\` hoặc từ khóa vào/ra
   - \`amount\`: số tiền (bắt buộc)
   - \`currency\`: đơn vị tiền tệ (VD: VND, USD)
   - \`balance\`: số dư hiện tại — lưu ý nếu số dư bị che dạng \`....\` hoặc \`***\`, vẫn capture \`[^|]*?\` để hệ thống tự chuyển thành \`null\`
   - \`content\`: nội dung giao dịch
   - \`bank_txid\`, \`bank_sender\`, \`code\`: có thể capture trực tiếp hoặc tách bằng \`field_patterns\` chạy trên \`content\`
4. \`field_patterns\` (chạy bổ sung trên \`content\` hoặc \`raw\` theo \`field_sources\`):
   - \`bank_txid\`: tách mã giao dịch ngân hàng nếu có (nullable)
   - \`bank_sender\`: tách tên người gửi / đối tác nếu có (nullable)
   - \`code\`: regex tách mã đặc thù trong nội dung nếu nhận diện được, ngược lại để \`null\`
5. \`amount_options\`:
   - \`normalize_to_integer\`: \`true\` nếu tiền VND / muốn làm tròn số nguyên, \`false\` nếu giữ số thập phân.
   - \`thousand_separator\` & \`decimal_separator\`: dùng \`"auto"\` hoặc chỉ định rõ \`","\` / \`"."\`.
6. \`ignore_unmatched_events\`: để mặc định \`false\` (nếu người dùng bật sau trong Settings, các thông báo không phải giao dịch khớp \`match_pattern\` như OTP/quảng cáo sẽ bị bỏ qua).
7. Hãy tự kiểm tra lại regex khớp 100% với RAW TEXT MẪU ở trên và nhớ escape dấu \`\\\` đúng chuẩn JSON.

=== SCHEMA JSON BẮT BUỘC (CHỈ XUẤT KHI ĐÃ BIẾT CHẮC TÊN NGÂN HÀNG) ===
{
  "bank_name": "Tên Ngân Hàng (VD: VietinBank)",
  "bank_code": "slug_chu_thuong (VD: vietinbank)",
  "priority": 100,
  "enabled": true,
  "ignore_unmatched_events": false,
  "sample_raw": "<copy nguyên raw text mẫu>",
  "regex_settings": {
    "match_pattern": "<regex ngắn nhận diện đúng ngân hàng này>",
    "flags": "isu",
    "extract_pattern": "<regex chính với (?<time>...), (?<sign>...), (?<amount>...), (?<balance>...), (?<content>...)>",
    "field_patterns": {
      "bank_txid": "<regex dùng (?<value>...) hoặc null>",
      "bank_sender": "<regex dùng (?<value>...) hoặc null>",
      "code": null
    },
    "field_sources": {
      "bank_txid": "content",
      "bank_sender": "content",
      "code": "content"
    },
    "time_format": "DD/MM/YYYY HH:mm",
    "timezone_offset": "+07:00",
    "direction_rules": {
      "in_values": ["+", "in", "credit", "cr", "nhan", "cong"],
      "out_values": ["-", "out", "debit", "dr", "tru", "chi"],
      "default": "out"
    },
    "amount_options": {
      "thousand_separator": "auto",
      "decimal_separator": "auto",
      "normalize_to_integer": true,
      "integer_mode": "round"
    }
  }
}`;
}

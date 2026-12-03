import type { OlympiaQuestionSet, QA } from "./types";
import { autoTagOlympiaSet } from "./ai-classifier";
import { MRC_EXTRA_KD } from "./preset-extra-questions";

function withExtraKhoiDong(
  set: OlympiaQuestionSet,
  extra: { solo: Record<string, QA[]>; shared: QA[] }
): OlympiaQuestionSet {
  const solo: Record<string, QA[]> = {};
  for (const key of Object.keys(set.khoiDong.solo)) {
    solo[key] = [...(set.khoiDong.solo[key] ?? []), ...(extra.solo[key] ?? [])];
  }
  return {
    ...set,
    khoiDong: {
      solo,
      shared: [...set.khoiDong.shared, ...extra.shared],
    },
  };
}

const RAW_MRC_FTU_SET: OlympiaQuestionSet = {
  id: "olympia_preset_mrc_ftu",
  name: "Nghiên cứu Thị trường · MRC FTU (Đề Olympia chuyên đề)",
  description:
    "Bộ đề Olympia chuyên đề Nghiên cứu Thị trường & CLB Nhà nghiên cứu Thị trường ĐH Ngoại thương (MRC FTU), tổng hợp từ báo chí, fanpage mrc.ftu và nền tảng số: Khởi động, VCNV (INSIGHT), Tăng tốc 4 câu kèm ảnh & video 30s/40s, Về đích 10/20/30đ và Câu hỏi phụ.",
  balancedRandom: true,
  khoiDong: {
    solo: {
      "1": [
        { subject: "MRC FTU", kdZone: "SOCIAL_SCI", vdZone: "HBC", q: "CLB Nhà nghiên cứu Thị trường ĐH Ngoại thương (MRC FTU) được thành lập vào năm nào?", a: "2012" },
        { subject: "Nghiên cứu TT", kdZone: "MATH_IT", vdZone: "KHTN", q: "Phương pháp nghiên cứu thu thập số liệu thống kê với cỡ mẫu lớn được gọi là nghiên cứu gì?", a: "Nghiên cứu định lượng" },
        { subject: "Marketing", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Trong mô hình 4P truyền thống, chữ P thứ tư (Promotion) tương ứng với hoạt động nào bằng tiếng Việt?", a: "Xúc tiến thương mại" },
        { subject: "Dữ liệu", kdZone: "MATH_IT", vdZone: "KHTN", q: "Dữ liệu do chính nhà nghiên cứu trực tiếp thu thập lần đầu cho mục tiêu hiện tại gọi là dữ liệu gì?", a: "Dữ liệu sơ cấp" },
        { subject: "Thương hiệu", kdZone: "ARTS_SPORTS", vdZone: "HBC", q: "Chỉ số đo lường mức độ sẵn sàng giới thiệu thương hiệu của khách hàng viết tắt là gì?", a: "NPS" },
        { subject: "Kinh tế số", kdZone: "SOCIAL_SCI", vdZone: "HBC", q: "Toàn bộ các điểm chạm trải nghiệm của khách hàng từ lúc biết tới sản phẩm đến khi mua lại gọi là gì?", a: "Hành trình khách hàng" }
      ],
      "2": [
        { subject: "MRC FTU", kdZone: "SOCIAL_SCI", vdZone: "HBC", q: "Fanpage chính thức trên Facebook của CLB Nhà nghiên cứu Thị trường ĐH Ngoại thương có địa chỉ tên người dùng là gì?", a: "mrc.ftu" },
        { subject: "Nghiên cứu TT", kdZone: "NATURAL_SCI", vdZone: "KHTN", q: "Phương pháp phỏng vấn sâu và thảo luận nhóm thuộc loại hình nghiên cứu nào?", a: "Nghiên cứu định tính" },
        { subject: "Thống kê", kdZone: "MATH_IT", vdZone: "KHTN", q: "Thang đo 5 mức độ từ 'Rất không đồng ý' đến 'Rất đồng ý' mang tên nhà tâm lý học nào?", a: "Likert" },
        { subject: "Xu hướng", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Nhóm người tiêu dùng thông thường nhưng có sức ảnh hưởng nhờ review chân thực trên TikTok/Facebook được viết tắt là gì?", a: "KOC" },
        { subject: "Dữ liệu", kdZone: "MATH_IT", vdZone: "KHTN", q: "Dữ liệu có sẵn từ báo cáo chính phủ, tạp chí ngành hoặc nội bộ doanh nghiệp gọi là dữ liệu gì?", a: "Dữ liệu thứ cấp" },
        { subject: "Truyền thông", kdZone: "ARTS_SPORTS", vdZone: "HBC", q: "Tỷ lệ người dùng nhấp vào liên kết trên tổng số lượt hiển thị quảng cáo viết tắt là gì?", a: "CTR" }
      ],
      "3": [
        { subject: "Thị trường", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Công ty nghiên cứu thị trường toàn cầu nổi tiếng với báo cáo đo lường bán lẻ FMCG tại Việt Nam có tên viết tắt mới là NIQ, tiền thân là gì?", a: "Nielsen" },
        { subject: "Thống kê", kdZone: "MATH_IT", vdZone: "KHTN", q: "Kỹ thuật chạy song song hai phiên bản tiêu đề hoặc hình ảnh cho hai nhóm ngẫu nhiên để chọn bản hiệu quả hơn gọi là thử nghiệm gì?", a: "Thử nghiệm A/B" },
        { subject: "MRC FTU", kdZone: "SOCIAL_SCI", vdZone: "HBC", q: "CLB Nhà nghiên cứu Thị trường MRC trực thuộc trường đại học nào tại Hà Nội?", a: "Đại học Ngoại thương" },
        { subject: "Marketing", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Tổng quy mô thị trường khả dụng tối đa nếu đạt 100% thị phần được viết tắt là gì?", a: "TAM" },
        { subject: "Dữ liệu", kdZone: "MATH_IT", vdZone: "KHTN", q: "Công cụ bảng tính phổ biến nhất trong doanh nghiệp để lập Pivot Table và làm sạch dữ liệu là gì?", a: "Excel" },
        { subject: "Hành vi", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Trong tháp nhu cầu Maslow, nhu cầu ăn uống, nghỉ ngơi nằm ở bậc thứ mấy từ dưới lên?", a: "Bậc 1" }
      ],
      "4": [
        { subject: "Nghiên cứu TT", kdZone: "SOCIAL_SCI", vdZone: "HBC", q: "Sự thật ngầm hiểu ẩn sau hành vi và cảm xúc của người tiêu dùng thường được gọi ngắn gọn là gì?", a: "Insight" },
        { subject: "Thống kê", kdZone: "MATH_IT", vdZone: "KHTN", q: "Phương pháp chọn mẫu trong đó mọi phần tử của tổng thể đều có xác suất được chọn khác 0 và biết trước gọi là gì?", a: "Chọn mẫu xác suất" },
        { subject: "Kinh doanh", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Nhóm hàng tiêu dùng nhanh như nước giải khát, mì gói, dầu gội thường được viết tắt bằng 4 chữ cái nào?", a: "FMCG" },
        { subject: "Dữ liệu", kdZone: "MATH_IT", vdZone: "KHTN", q: "Nếu khảo sát 400 người và có 120 người chọn sản phẩm X thì tỷ lệ lựa chọn sản phẩm X là bao nhiêu phần trăm?", a: "30%" },
        { subject: "Xu hướng", kdZone: "ARTS_SPORTS", vdZone: "HBC", q: "Trào lưu mua các hộp đồ chơi hoặc mô hình không biết trước nhân vật bên trong (như Baby Three, Labubu) gọi là gì?", a: "Hộp mù" },
        { subject: "Thị trường", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Chiến dịch Tết nổi tiếng nhiều năm liền của thương hiệu giày Biti's Hunter gắn liền với thông điệp 'Đi để...' gì?", a: "Trở về" }
      ],
      "5": [
        { subject: "Thống kê", kdZone: "MATH_IT", vdZone: "KHTN", q: "Giá trị nằm chính giữa một dãy số liệu đã được sắp xếp theo thứ tự tăng dần gọi là gì?", a: "Trung vị" },
        { subject: "Nghiên cứu TT", kdZone: "SOCIAL_SCI", vdZone: "HBC", q: "Người trực tiếp dẫn dắt và điều phối buổi thảo luận nhóm tập trung gọi là gì?", a: "Điều phối viên" },
        { subject: "Kinh tế số", kdZone: "MATH_IT", vdZone: "KHTN", q: "Trong phân tích dữ liệu, việc gán mã số cho các câu trả lời mở của bảng hỏi gọi là bước gì?", a: "Mã hóa dữ liệu" },
        { subject: "Marketing", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Bản phác thảo chân dung đại diện cho nhóm khách hàng mục tiêu dựa trên dữ liệu nghiên cứu gọi là gì?", a: "Chân dung khách hàng" },
        { subject: "Thị trường", kdZone: "SOCIAL_SCI", vdZone: "HBC", q: "Nền tảng thương mại điện tử kết hợp giải trí phát triển bùng nổ tại Việt Nam từ năm 2022 đến nay là nền tảng nào?", a: "TikTok Shop" },
        { subject: "Thống kê", kdZone: "MATH_IT", vdZone: "KHTN", q: "Hệ số tương quan Pearson (r) nhận giá trị nằm trong đoạn nào?", a: "Từ -1 đến 1" }
      ],
      "6": [
        { subject: "Nghiên cứu TT", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Phương pháp thu thập dữ liệu bằng cách ghi nhận hành vi thực tế tại điểm bán mà không hỏi trực tiếp gọi là gì?", a: "Quan sát" },
        { subject: "Marketing", kdZone: "SOCIAL_SCI", vdZone: "HBC", q: "Khách hàng trung gian mua sản phẩm để phân phối lại hoặc doanh nghiệp mua để sản xuất thuộc mô hình nào?", a: "B2B" },
        { subject: "Dữ liệu", kdZone: "MATH_IT", vdZone: "KHTN", q: "Ngôn ngữ truy vấn cơ sở dữ liệu quan hệ chuẩn dùng để trích xuất dữ liệu khách hàng viết tắt là gì?", a: "SQL" },
        { subject: "Thương hiệu", kdZone: "ARTS_SPORTS", vdZone: "KHXH", q: "Việc lắng nghe, thu thập và phân tích thảo luận của cộng đồng mạng về thương hiệu trên Facebook, TikTok, diễn đàn gọi là gì?", a: "Lắng nghe mạng xã hội" },
        { subject: "Thống kê", kdZone: "MATH_IT", vdZone: "KHTN", q: "Sai số do chọn mẫu sẽ tăng hay giảm khi ta tăng kích thước mẫu nghiên cứu?", a: "Giảm" },
        { subject: "Xu hướng", kdZone: "SOCIAL_SCI", vdZone: "HBC", q: "Hình thức nội dung do chính người dùng tự sáng tạo để chia sẻ trải nghiệm thật về sản phẩm được viết tắt bằng 3 chữ cái nào?", a: "UGC" }
      ],
      "7": [
        { subject: "Marketing", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Trong mô hình STP, ba chữ cái S - T - P tương ứng với Phân khúc, Lựa chọn mục tiêu và yếu tố nào?", a: "Định vị" },
        { subject: "Dữ liệu", kdZone: "MATH_IT", vdZone: "KHTN", q: "Biểu đồ hình tròn thể hiện cơ cấu tỷ trọng phần trăm từng thành phần trong tổng thể gọi là biểu đồ gì?", a: "Biểu đồ tròn" },
        { subject: "Nghiên cứu TT", kdZone: "SOCIAL_SCI", vdZone: "HBC", q: "Phương pháp nghiên cứu mà người đánh giá đóng vai khách hàng bình thường đến trải nghiệm dịch vụ thực tế gọi là gì?", a: "Khách hàng bí mật" },
        { subject: "Thống kê", kdZone: "MATH_IT", vdZone: "KHTN", q: "Số xuất hiện với tần suất nhiều nhất trong một tập dữ liệu khảo sát gọi là gì?", a: "Mốt" },
        { subject: "Thị trường", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Thế hệ người tiêu dùng sinh từ khoảng năm 1997 đến 2012 hiện là nhóm khách hàng trẻ trọng tâm trên nền tảng số gọi là thế hệ nào?", a: "Gen Z" },
        { subject: "Kinh tế số", kdZone: "MATH_IT", vdZone: "KHTN", q: "Công cụ trực quan hóa dữ liệu doanh nghiệp phổ biến của Microsoft bên cạnh Tableau là gì?", a: "Power BI" }
      ],
      "8": [
        { subject: "Nghiên cứu TT", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Giai đoạn đầu tiên bắt buộc phải thực hiện trước khi thiết kế bảng hỏi là xác định điều gì?", a: "Vấn đề nghiên cứu" },
        { subject: "Thống kê", kdZone: "MATH_IT", vdZone: "KHTN", q: "Mức độ tin cậy phổ biến nhất thường dùng trong khảo sát thị trường học thuật và doanh nghiệp là bao nhiêu phần trăm?", a: "95%" },
        { subject: "Marketing", kdZone: "SOCIAL_SCI", vdZone: "HBC", q: "Chỉ số đo lường tỷ suất lợi nhuận trên chi phí đầu tư viết tắt là gì?", a: "ROI" },
        { subject: "Dữ liệu", kdZone: "MATH_IT", vdZone: "KHTN", q: "Những điểm dữ liệu có giá trị bất thường, tách biệt hẳn so với phần còn lại của mẫu gọi là gì?", a: "Giá trị ngoại lai" },
        { subject: "Hành vi", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Hành vi khách hàng đến xem và thử sản phẩm trực tiếp tại cửa hàng nhưng sau đó lên sàn thương mại điện tử đặt mua giá rẻ hơn gọi là gì?", a: "Xem trực tiếp mua trực tuyến" },
        { subject: "Xu hướng", kdZone: "ARTS_SPORTS", vdZone: "HBC", q: "Hình thức quảng bá sản phẩm qua đường dẫn giới thiệu để nhận hoa hồng trên mỗi đơn hàng thành công gọi là gì?", a: "Tiếp thị liên kết" }
      ]
    },
    shared: [
      { subject: "Xu hướng", kdZone: "SOCIAL_SCI", vdZone: "HBC", q: "Trải nghiệm bán hàng kết nối liền mạch giữa cửa hàng vật lý, website, ứng dụng và mạng xã hội gọi là bán hàng gì?", a: "Bán hàng đa kênh" },
      { subject: "Nghiên cứu TT", kdZone: "MATH_IT", vdZone: "KHTN", q: "Trong công thức tính cỡ mẫu Cochran cho tổng thể lớn, mức sai số cho phép phổ biến nhất thường chọn là bao nhiêu?", a: "5%" },
      { subject: "Marketing", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Trong mô hình phễu AIDA (Chú ý - Thích thú - Mong muốn - Hành động), chữ cái cuối cùng đại diện cho bước nào bằng tiếng Việt?", a: "Hành động" },
      { subject: "Dữ liệu", kdZone: "MATH_IT", vdZone: "KHTN", q: "Thư viện Python nổi tiếng dùng để thao tác bảng dữ liệu DataFrame trong phân tích thị trường là gì?", a: "Pandas" },
      { subject: "Thương hiệu", kdZone: "SOCIAL_SCI", vdZone: "HBC", q: "Tập đoàn nghiên cứu thị trường toàn cầu nổi tiếng tại Việt Nam với báo cáo hành vi hộ gia đình Worldpanel và BrandZ là tập đoàn nào?", a: "Kantar" },
      { subject: "Thị trường", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Việc khảo sát thử nghiệm bảng hỏi trên một nhóm nhỏ 15 đến 30 người trước khi phát rộng rãi gọi là bước gì?", a: "Khảo sát thử nghiệm" },
      { subject: "Kinh tế số", kdZone: "MATH_IT", vdZone: "KHTN", q: "Chỉ số chi phí bỏ ra để có được một khách hàng mới viết tắt là gì?", a: "CAC" },
      { subject: "Hành vi", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Khoảnh khắc người tiêu dùng chủ động lên Google, TikTok hoặc hội nhóm đọc review trước khi quyết định mua gọi tắt là gì?", a: "ZMOT" },
      { subject: "Thống kê", kdZone: "MATH_IT", vdZone: "KHTN", q: "Khi kiểm định giả thuyết thống kê với mức ý nghĩa alpha = 0,05, ta bác bỏ giả thuyết H0 khi giá trị p-value như thế nào?", a: "Nhỏ hơn 0,05" },
      { subject: "Marketing", kdZone: "SOCIAL_SCI", vdZone: "HBC", q: "Giá trị vòng đời của một khách hàng mang lại cho doanh nghiệp viết tắt là gì?", a: "CLV" },
      { subject: "Nghiên cứu TT", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Kỹ thuật phỏng vấn liên tục đặt câu hỏi 'Tại sao?' (thường 5 lần) để chạm tới động cơ gốc rễ gọi là kỹ thuật gì?", a: "5 tại sao" },
      { subject: "Dữ liệu", kdZone: "MATH_IT", vdZone: "KHTN", q: "Trong chọn mẫu phi xác suất, kỹ thuật nhờ đáp viên ban đầu giới thiệu thêm người quen phù hợp gọi là chọn mẫu gì?", a: "Chọn mẫu quả cầu tuyết" }
    ]
  },
  vcnv: {
    mysteryImage: "/olympia/presets/mrc_ftu/vcnv_mystery.png",
    answer: "THỊ TRƯỜNG",
    rows: [
      {
        hint: "Phương pháp thu thập dữ liệu phổ biến bằng bảng hỏi có cấu trúc gửi tới nhóm đáp viên được gọi là gì?",
        answer: "KHẢO SÁT",
        letterCount: 7,
        explanation: "Khảo sát (Survey) giúp thu thập dữ liệu trên diện rộng một cách hệ thống."
      },
      {
        hint: "Nhánh nghiên cứu tập trung vào số liệu thống kê, cỡ mẫu lớn và đo lường tỷ lệ phần trăm được gọi là gì?",
        answer: "ĐỊNH LƯỢNG",
        letterCount: 9,
        explanation: "Nghiên cứu định lượng trả lời câu hỏi 'Bao nhiêu?' và kiểm định giả thuyết."
      },
      {
        hint: "Nhánh nghiên cứu khai thác sâu động cơ, thái độ và cảm xúc thông qua phỏng vấn sâu hoặc thảo luận nhóm được gọi là gì?",
        answer: "ĐỊNH TÍNH",
        letterCount: 8,
        explanation: "Nghiên cứu định tính trả lời câu hỏi 'Tại sao?' và 'Như thế nào?'."
      },
      {
        hint: "Yếu tố hàng hóa hoặc dịch vụ mà doanh nghiệp cung cấp nhằm thỏa mãn nhu cầu của khách hàng được gọi là gì?",
        answer: "SẢN PHẨM",
        letterCount: 7,
        explanation: "Sản phẩm (Product) là một trong bốn trụ cột của mô hình Marketing Mix."
      }
    ],
    centerQuestion: {
      subject: "Nghiên cứu TT",
      q: "Cảm giác thiếu hụt một điều gì đó mà con người mong muốn được thỏa mãn khi mua sắm được gọi là gì?",
      a: "NHU CẦU"
    }
  },
  tangToc: [
    {
      type: "image",
      category: "iq",
      duration: 20,
      media: "/olympia/presets/mrc_ftu/tt_q1.png",
      answerImage: "/olympia/presets/mrc_ftu/tt_q1_ans.png",
      q: "Quan sát bảng số liệu hiệu suất chuyển đổi của bốn khu vực khảo sát và hãy cho biết giá trị còn thiếu ở dấu '?' là bao nhiêu?",
      answer: "22.5",
      acceptedAnswers: ["22.5", "22,5"],
      explanation: "Quy luật: Điểm hiệu suất = (Mua hàng / Tiếp cận) × 50. Với Khu vực D: (180 / 400) × 50 = 22.5."
    },
    {
      type: "image",
      category: "arrange",
      duration: 30,
      media: "/olympia/presets/mrc_ftu/tt_q2.png",
      answerImage: "/olympia/presets/mrc_ftu/tt_q2_ans.png",
      q: "Hãy sắp xếp sáu bước của quy trình Nghiên cứu thị trường chuẩn theo đúng thứ tự bằng cách nhập dãy sáu chữ số từ 1 đến 6?",
      answer: "241653",
      acceptedAnswers: ["241653", "2-4-1-6-5-3", "2 4 1 6 5 3"],
      explanation: "Thứ tự đúng: (2) Xác định vấn đề -> (4) Thiết kế bảng hỏi/mẫu -> (1) Thu thập dữ liệu -> (6) Làm sạch & mã hóa -> (5) Phân tích dữ liệu -> (3) Báo cáo & đề xuất."
    },
    {
      type: "image",
      category: "data",
      duration: 30,
      media: "/olympia/presets/mrc_ftu/tt_q3.png",
      answerImage: "/olympia/presets/mrc_ftu/tt_q3_ans.png",
      q: "Dựa vào bốn dữ kiện suy luận trên màn hình, hãy cho biết tên của học giả kinh điển ngành Marketing này là ai?",
      answer: "PHILIP KOTLER",
      acceptedAnswers: ["PHILIP KOTLER", "KOTLER"],
      explanation: "Philip Kotler (sinh năm 1931) là tác giả cuốn 'Marketing Management' và được mệnh danh là Cha đẻ của Marketing hiện đại."
    },
    {
      type: "video",
      category: "data",
      duration: 40,
      media: "/olympia/presets/mrc_ftu/tt_q4_40s.mp4",
      q: "Xem video dữ kiện mở dần trong 40 giây và hãy cho biết đây là phương pháp nghiên cứu thị trường nào?",
      answer: "FOCUS GROUP",
      acceptedAnswers: ["FOCUS GROUP", "THAO LUAN NHOM TAP TRUNG", "THAO LUAN NHOM"],
      explanation: "Focus Group (Thảo luận nhóm tập trung) gồm 6-10 người tham gia dưới sự dẫn dắt của Moderator."
    }
  ],
  tangTocBackup: [
    {
      type: "video",
      category: "data",
      duration: 30,
      media: "/olympia/presets/mrc_ftu/tt_q4_30s.mp4",
      q: "Xem video dữ kiện mở dần (bản 30s) và cho biết đây là phương pháp nghiên cứu thị trường nào?",
      answer: "FOCUS GROUP",
      acceptedAnswers: ["FOCUS GROUP", "THAO LUAN NHOM TAP TRUNG", "THAO LUAN NHOM"],
      explanation: "Bản 30s cho luật O13–O21: Focus Group (Thảo luận nhóm tập trung)."
    }
  ],
  veDich: {
    "10": [
      { subject: "Nghiên cứu TT", vdZone: "KHXH", q: "Trong nghiên cứu thị trường, cụm từ tiếng Anh 'Desk Research' dùng để chỉ hoạt động tìm kiếm và tổng hợp dữ liệu theo hình thức nào?", a: "Nghiên cứu tại bàn" },
      { subject: "Thống kê", vdZone: "KHTN", q: "Một khảo sát có 200 đáp viên, trong đó 45% hài lòng. Hỏi có bao nhiêu đáp viên hài lòng?", a: "90" },
      { subject: "Marketing", vdZone: "HBC", q: "Trong ma trận Ansoff, chiến lược bán sản phẩm hiện tại vào thị trường hiện tại gọi là chiến lược gì?", a: "Thâm nhập thị trường" },
      { subject: "MRC FTU", vdZone: "HBC", q: "Ba mảng chuyên môn gắn liền với fanpage mrc.ftu là Nghiên cứu thị trường, Phân tích dữ liệu và định hướng nào?", a: "Marketing" },
      { subject: "Dữ liệu", vdZone: "KHTN", q: "Thang đo chỉ dùng để phân loại tên gọi như Giới tính, Tỉnh thành (không có thứ tự lớn bé) gọi là thang đo gì?", a: "Thang đo định danh" },
      { subject: "Thị trường", vdZone: "KHXH", q: "Khách hàng mua hàng lần đầu và quay lại mua định kỳ hàng tháng mang lại dòng doanh thu nào cho doanh nghiệp?", a: "Doanh thu định kỳ" },
      { subject: "Nghiên cứu TT", vdZone: "KHXH", q: "Loại nghiên cứu ban đầu giúp làm rõ bản chất vấn đề khi thông tin còn mơ hồ gọi là nghiên cứu gì?", a: "Nghiên cứu khám phá" },
      { subject: "Thống kê", vdZone: "KHTN", q: "Nếu tỷ lệ thoát trang (Bounce Rate) là 35% trên 1.000 lượt truy cập thì có bao nhiêu lượt rời đi ngay?", a: "350" },
      { subject: "Marketing", vdZone: "HBC", q: "Chữ C trong mô hình 4C (Customer, Cost, Convenience, Communication) tương ứng với yếu tố nào trong 4P thay cho Price?", a: "Cost" },
      { subject: "Dữ liệu", vdZone: "KHTN", q: "Biểu đồ cột hay biểu đồ đường phù hợp hơn để thể hiện xu hướng doanh số theo từng tháng trong 3 năm?", a: "Biểu đồ đường" },
      { subject: "Hành vi", vdZone: "KHXH", q: "Người tiêu dùng mua sản phẩm vì sợ bỏ lỡ cơ hội khuyến mãi giới hạn thường chịu tác động của hội chứng tâm lý viết tắt nào?", a: "FOMO" },
      { subject: "Kinh tế số", vdZone: "HBC", q: "Chỉ số đo lường tổng số tiền trung bình thu được trên mỗi lượt hiển thị hoặc nhấp chuột quảng cáo trên mỗi 1.000 lượt hiển thị gọi là gì?", a: "CPM" },
      { subject: "Nghiên cứu TT", vdZone: "KHXH", q: "Câu hỏi khảo sát cho phép đáp viên tự do viết câu trả lời bằng ngôn từ của mình gọi là câu hỏi gì?", a: "Câu hỏi mở" },
      { subject: "Thống kê", vdZone: "KHTN", q: "Khoảng biến thiên (Range) của tập dữ liệu {12, 18, 25, 30, 37} bằng bao nhiêu?", a: "25" },
      { subject: "Marketing", vdZone: "HBC", q: "Trong mô hình marketing truyền miệng hiện đại, người có sức ảnh hưởng lớn tới cộng đồng mạng gọi tắt là gì?", a: "KOL" },
      { subject: "Dữ liệu", vdZone: "KHTN", q: "Định dạng tệp văn bản phân tách các cột dữ liệu bằng dấu phẩy rất phổ biến khi xuất từ bảng khảo sát viết tắt là gì?", a: "CSV" },
      { subject: "Thị trường", vdZone: "KHXH", q: "Kênh bán hàng truyền thống gồm tạp hóa, chợ dân sinh tại Việt Nam thường được gọi tắt là kênh gì?", a: "GT" },
      { subject: "MRC FTU", vdZone: "HBC", q: "CLB Nhà nghiên cứu Thị trường ĐH Ngoại thương (MRC) thuộc phân hiệu Hà Nội hay TP.HCM?", a: "Hà Nội" },
      { subject: "Nghiên cứu TT", vdZone: "KHXH", q: "Câu hỏi đóng có hai lựa chọn đối lập nhau như 'Có / Không' hoặc 'Nam / Nữ' gọi là câu hỏi gì?", a: "Câu hỏi nhị phân" },
      { subject: "Thống kê", vdZone: "KHTN", q: "Trong một mẫu 500 khách hàng có 100 khách hàng trung thành, tỷ lệ giữ chân khách hàng là bao nhiêu phần trăm?", a: "20%" },
      { subject: "Marketing", vdZone: "HBC", q: "Điểm bán hàng hiện đại như siêu thị, cửa hàng tiện lợi, trung tâm thương mại thường được viết tắt là kênh gì?", a: "MT" },
      { subject: "Dữ liệu", vdZone: "KHTN", q: "Bước loại bỏ các phiếu khảo sát trả lời qua loa, thiếu thông tin hoặc trùng lặp trước khi chạy thống kê gọi là gì?", a: "Làm sạch dữ liệu" },
      { subject: "Hành vi", vdZone: "KHXH", q: "Sự hài lòng hay thất vọng của khách hàng sau khi sử dụng sản phẩm là kết quả so sánh giữa kỳ vọng và yếu tố nào?", a: "Cảm nhận thực tế" },
      { subject: "Kinh tế số", vdZone: "HBC", q: "Nền tảng phân tích hành vi người dùng miễn phí phổ biến nhất của Google dành cho website viết tắt là gì?", a: "GA4" },
      { subject: "Nghiên cứu TT", vdZone: "KHXH", q: "Tài liệu tóm tắt mục tiêu, đối tượng, phạm vi và ngân sách trước khi triển khai dự án nghiên cứu thị trường gọi là gì?", a: "Research Brief" },
      { subject: "Thống kê", vdZone: "KHTN", q: "Nếu 60% trong tổng số 150 đáp viên là nữ thì số đáp viên nam trong mẫu là bao nhiêu người?", a: "60" },
      { subject: "Marketing", vdZone: "HBC", q: "Trong mô hình truyền thông, chữ viết tắt UGC dùng để chỉ nội dung do đối tượng nào tạo ra?", a: "Người dùng" },
      { subject: "Dữ liệu", vdZone: "KHTN", q: "Loại biểu đồ dùng các điểm tọa độ (X, Y) để quan sát mối quan hệ tương quan giữa hai biến định lượng gọi là biểu đồ gì?", a: "Biểu đồ phân tán" },
      { subject: "Thị trường", vdZone: "KHXH", q: "Hoạt động thu thập ý kiến khách hàng ngay sau khi họ hoàn tất giao dịch hoặc gọi tổng đài hỗ trợ thường đo chỉ số hài lòng viết tắt là gì?", a: "CSAT" },
      { subject: "MRC FTU", vdZone: "HBC", q: "Khi trình bày kết quả nghiên cứu thị trường cho ban lãnh đạo, phần tóm tắt súc tích nhất ở đầu báo cáo gọi là gì?", a: "Executive Summary" },
      { subject: "Hành vi", vdZone: "KHXH", q: "Nhóm khách hàng thường xuyên mua sắm theo thói quen mà ít tốn thời gian cân nhắc thuộc loại hành vi mua hàng gì?", a: "Mua hàng theo thói quen" },
      { subject: "Kinh tế số", vdZone: "KHTN", q: "Tỷ lệ khách hàng hủy đăng ký nhận bản tin hoặc rời bỏ dịch vụ trong kỳ gọi là tỷ lệ gì?", a: "Tỷ lệ rời bỏ" }
    ],
    "20": [
      { subject: "Thống kê", vdZone: "KHTN", q: "Trong thang đo Likert 5 mức độ, điểm trung bình cộng của 5 mức (1, 2, 3, 4, 5) là bao nhiêu?", a: "3" },
      { subject: "Nghiên cứu TT", vdZone: "KHXH", q: "Khi người trả lời khảo sát cố tình chọn đáp án sao cho đẹp lòng người hỏi thay vì suy nghĩ thật, hiện tượng sai lệch này gọi là gì?", a: "Thiên kiến mong muốn xã hội" },
      { subject: "Marketing", vdZone: "HBC", q: "Trong mô hình 3 vòng tròn quy mô thị trường TAM - SAM - SOM, chữ SOM đại diện cho phần thị trường nào?", a: "Thị trường có thể chiếm lĩnh thực tế" },
      { subject: "Kinh tế số", vdZone: "KHTN", q: "Nếu một chiến dịch quảng cáo số có 50.000 lượt hiển thị và 2.000 lượt nhấp chuột, chỉ số CTR bằng bao nhiêu phần trăm?", a: "4%" },
      { subject: "Hành vi", vdZone: "KHXH", q: "Hiệu ứng tâm lý khi người tiêu dùng đánh giá cao một sản phẩm đắt tiền chỉ vì mức giá cao tạo cảm giác chất lượng tốt gọi là hiệu ứng gì?", a: "Hiệu ứng giá - chất lượng" },
      { subject: "Dữ liệu", vdZone: "KHTN", q: "Để kiểm tra sự khác biệt có ý nghĩa thống kê giữa giá trị trung bình của 3 nhóm khách hàng trở lên, ta dùng phép kiểm định nào?", a: "ANOVA" },
      { subject: "Nghiên cứu TT", vdZone: "KHXH", q: "Phương pháp nghiên cứu theo dõi cùng một nhóm người tiêu dùng lặp đi lặp lại qua nhiều thời điểm khác nhau gọi là nghiên cứu gì?", a: "Nghiên cứu dọc" },
      { subject: "Thống kê", vdZone: "KHTN", q: "Nếu độ lệch chuẩn của tập điểm đánh giá bằng 0 thì tất cả các giá trị trong tập dữ liệu đó có đặc điểm gì?", a: "Bằng nhau hoàn toàn" },
      { subject: "Marketing", vdZone: "HBC", q: "Trong ma trận BCG, sản phẩm có thị phần thấp nhưng tốc độ tăng trưởng thị trường cao được đặt tên là gì?", a: "Dấu hỏi" },
      { subject: "Dữ liệu", vdZone: "KHTN", q: "Loại thang đo vừa có thứ tự, vừa có khoảng cách bằng nhau nhưng không có điểm 0 tuyệt đối (như thang Likert) gọi là thang đo gì?", a: "Thang đo khoảng" },
      { subject: "Hành vi", vdZone: "KHXH", q: "Trong quá trình ra quyết định mua hàng 5 bước của Philip Kotler, bước diễn ra ngay sau bước 'Tìm kiếm thông tin' là gì?", a: "Đánh giá các phương án" },
      { subject: "MRC FTU", vdZone: "HBC", q: "Bên cạnh hoạt động nghiên cứu và đào tạo nội bộ, MRC FTU còn kết nối doanh nghiệp qua việc thực hiện các dự án thuộc mảng nào?", a: "Nghiên cứu thị trường thực tế" },
      { subject: "Nghiên cứu TT", vdZone: "KHXH", q: "Khi chia tổng thể thành các nhóm đồng nhất theo độ tuổi hoặc thu nhập rồi chọn ngẫu nhiên trong từng nhóm, ta gọi đó là kỹ thuật chọn mẫu gì?", a: "Chọn mẫu phân tầng" },
      { subject: "Thống kê", vdZone: "KHTN", q: "Trong kiểm định Chi-square (Khi bình phương), ta thường kiểm tra mối liên hệ giữa hai biến thuộc loại thang đo nào?", a: "Định danh hoặc thứ bậc" },
      { subject: "Kinh tế số", vdZone: "HBC", q: "Thuật ngữ chỉ những người tiêu dùng có quy mô ảnh hưởng nhỏ nhưng gắn kết cao với cộng đồng ngách viết tắt là gì?", a: "KOC" },
      { subject: "Dữ liệu", vdZone: "KHTN", q: "Trong phân tích hồi quy tuyến tính, hệ số xác định R-squared phản ánh tỷ lệ phần trăm biến thiên của biến nào được giải thích bởi mô hình?", a: "Biến phụ thuộc" },
      { subject: "Marketing", vdZone: "KHXH", q: "Chiến lược định vị sản phẩm bằng cách nhấn mạnh một lợi ích khác biệt độc nhất không đối thủ nào có gọi tắt là gì?", a: "USP" },
      { subject: "Thị trường", vdZone: "HBC", q: "Hiện tượng một thương hiệu ra mắt dòng sản phẩm mới nhưng lại hút mất doanh số của chính sản phẩm cũ cùng hãng gọi là gì?", a: "Ăn thịt thương hiệu" },
      { subject: "Nghiên cứu TT", vdZone: "KHXH", q: "Câu hỏi sàng lọc đặt ngay ở phần đầu bảng hỏi để loại bỏ những người không thuộc đối tượng mục tiêu gọi là câu hỏi gì?", a: "Câu hỏi lọc" },
      { subject: "Thống kê", vdZone: "KHTN", q: "Một cửa hàng có chi phí quảng cáo 10 triệu đồng và mang về 200 đơn hàng mới. Chi phí trên mỗi đơn hàng (CPO) là bao nhiêu?", a: "50.000 đồng" },
      { subject: "Hành vi", vdZone: "KHXH", q: "Nghiên cứu về lối sống, sở thích và quan điểm của khách hàng thuộc nhóm tiêu chí phân khúc thị trường nào?", a: "Tâm lý học" },
      { subject: "Dữ liệu", vdZone: "KHTN", q: "Trong bảng tổng hợp chéo (Cross-tabulation), hai chiều của bảng dùng để đối chiếu mối quan hệ giữa ít nhất bao nhiêu biến?", a: "2 biến" },
      { subject: "Kinh tế số", vdZone: "HBC", q: "Khái niệm chỉ khả năng giữ chân khách hàng quay lại sử dụng ứng dụng sau ngày thứ 7 hoặc ngày thứ 30 gọi là gì?", a: "Retention Rate" },
      { subject: "Thị trường", vdZone: "KHXH", q: "Báo cáo khảo sát đo lường sức khỏe thương hiệu định kỳ hàng năm của doanh nghiệp thường được gọi là gì?", a: "Brand Health Check" }
    ],
    "30": [
      { subject: "Thống kê", vdZone: "KHTN", q: "Một cửa hàng có 100 khách truy cập, 20 người thêm vào giỏ, 5 người thanh toán thành công với tổng doanh thu 2.500.000 đồng. Giá trị đơn hàng trung bình (AOV) là bao nhiêu?", a: "500.000 đồng" },
      { subject: "Nghiên cứu TT", vdZone: "KHXH", q: "Kỹ thuật nghiên cứu trong đó đáp viên tự ghi lại nhật ký tiêu dùng hàng ngày qua ứng dụng di động hoặc sổ tay trong nhiều tuần gọi là gì?", a: "Nghiên cứu nhật ký" },
      { subject: "Chiến lược", vdZone: "HBC", q: "Trong mô hình 5 áp lực cạnh tranh của Michael Porter, bên cạnh đối thủ hiện tại, đối thủ tiềm ẩn, nhà cung cấp và khách hàng, áp lực thứ năm là gì?", a: "Sản phẩm thay thế" },
      { subject: "Dữ liệu", vdZone: "KHTN", q: "Chỉ số Cronbach's Alpha trong phân tích SPSS thường yêu cầu đạt ngưỡng tối thiểu là bao nhiêu để thang đo được coi là có độ tin cậy chấp nhận được?", a: "0,6" },
      { subject: "Hành vi", vdZone: "KHXH", q: "Theo mô hình 3 yếu tố tạo nên một Consumer Insight tốt, Insight cần kết hợp Sự thật (Truth), Động cơ (Motivation) và yếu tố thứ ba là gì?", a: "Điểm căng thẳng" },
      { subject: "Kinh tế số", vdZone: "HBC", q: "Phương pháp phân nhóm khách hàng theo 3 biến Recency (Gần đây), Frequency (Tần suất) và Monetary (Chi tiêu) viết tắt là gì?", a: "RFM" },
      { subject: "Thống kê", vdZone: "KHTN", q: "Trong kiểm định chỉ số NPS, nếu một khảo sát có 60% người ủng hộ (Promoters), 25% trung lập và 15% không hài lòng (Detractors), điểm NPS bằng bao nhiêu?", a: "45" },
      { subject: "Nghiên cứu TT", vdZone: "KHXH", q: "Phương pháp thử nghiệm định lượng đặt người tiêu dùng đứng trước các gói thuộc tính khác nhau (giá, dung tích, thương hiệu) để đo mức độ đánh đổi gọi là phân tích gì?", a: "Phân tích kết hợp" },
      { subject: "Dữ liệu", vdZone: "KHTN", q: "Trong phân tích nhân tố khám phá (EFA), chỉ số KMO phải đạt tối thiểu bao nhiêu để dữ liệu được xem là thích hợp phân tích nhân tố?", a: "0,5" },
      { subject: "Marketing", vdZone: "HBC", q: "Mô hình đánh giá tài sản thương hiệu nổi tiếng của Kevin Lane Keller gồm 4 tầng từ Nhận diện đến Cộng hưởng thương hiệu gọi tắt là mô hình gì?", a: "CBBE" },
      { subject: "Hành vi", vdZone: "KHXH", q: "Kỹ thuật phỏng vấn định tính đưa cho đáp viên xem hình ảnh hoặc câu chuyện chưa hoàn chỉnh để họ tự suy diễn tâm lý ẩn giấu gọi là kỹ thuật gì?", a: "Kỹ thuật phóng chiếu" },
      { subject: "Thống kê", vdZone: "KHTN", q: "Nếu một mẫu có kích thước n = 100 với độ lệch chuẩn s = 20, sai số chuẩn của giá trị trung bình (SE) bằng bao nhiêu?", a: "2" },
      { subject: "Kinh tế số", vdZone: "HBC", q: "Mô hình phân bổ công trạng chuyển đổi chia đều giá trị cho mọi điểm chạm khách hàng đã đi qua trước khi mua gọi là mô hình gì?", a: "Linear Attribution" },
      { subject: "Nghiên cứu TT", vdZone: "KHXH", q: "Trong nghiên cứu quan sát số, công nghệ theo dõi chuyển động mắt của người tiêu dùng khi nhìn vào bao bì hoặc giao diện web gọi là gì?", a: "Eye Tracking" },
      { subject: "Dữ liệu", vdZone: "KHTN", q: "Hiện tượng các biến độc lập trong mô hình hồi quy tuyến tính có mối tương quan quá chặt chẽ với nhau làm sai lệch ước lượng gọi là gì?", a: "Đa cộng tuyến" },
      { subject: "Thị trường", vdZone: "HBC", q: "Trong nghiên cứu định giá sản phẩm, phương pháp hỏi khách hàng 4 câu hỏi về mức giá quá rẻ, rẻ, đắt và quá đắt mang tên nhà nghiên cứu nào?", a: "Van Westendorp" },
      { subject: "Hành vi", vdZone: "KHXH", q: "Lý thuyết mô tả hai lộ trình thuyết phục khách hàng (trung tâm và ngoại vi) do Petty và Cacioppo đề xuất viết tắt là mô hình nào?", a: "ELM" },
      { subject: "Thống kê", vdZone: "KHTN", q: "Một thương hiệu có doanh số 20 tỷ đồng trong ngành hàng có tổng quy mô 160 tỷ đồng. Thị phần theo doanh thu của thương hiệu đó là bao nhiêu phần trăm?", a: "12,5%" },
      { subject: "Marketing", vdZone: "HBC", q: "Trong khung lý thuyết Jobs To Be Done (JTBD), khách hàng không mua sản phẩm mà thực chất đang làm hành động gì đối với sản phẩm đó?", a: "Thuê sản phẩm" },
      { subject: "Dữ liệu", vdZone: "KHTN", q: "Thuật toán học máy không giám sát phổ biến nhất dùng để phân cụm khách hàng dựa trên khoảng cách tới K tâm cụm gọi là gì?", a: "K-Means" },
      { subject: "Nghiên cứu TT", vdZone: "KHXH", q: "Khi thực hiện phỏng vấn sâu (In-depth Interview), kỹ thuật hỏi leo thang từ thuộc tính sản phẩm lên lợi ích rồi tới giá trị cá nhân gọi là gì?", a: "Laddering" },
      { subject: "Kinh tế số", vdZone: "HBC", q: "Chỉ số đo lường mức độ chồng lấn hoặc tỷ lệ chuyển đổi từ nhận biết sang cân nhắc rồi mua hàng trên nền tảng số gọi là phân tích gì?", a: "Funnel Analysis" },
      { subject: "Thị trường", vdZone: "KHXH", q: "Nghiên cứu quy mô thị trường bằng cách đi từ dữ liệu vĩ mô toàn ngành rồi thu hẹp dần xuống phân khúc mục tiêu gọi là phương pháp tiếp cận nào?", a: "Top-down" },
      { subject: "Thống kê", vdZone: "KHTN", q: "Trong phân tích dữ liệu, giá trị phân vị thứ 25 (Q1) và thứ 75 (Q3) tạo nên khoảng cách nào để phát hiện ngoại lai trên biểu đồ hộp?", a: "IQR" }
    ],
    "40": [
      { subject: "Thống kê", vdZone: "KHTN", q: "Một chiến dịch có 100.000 lượt hiển thị, CTR là 2%, tỷ lệ chuyển đổi từ nhấp chuột sang đơn hàng là 5%, giá trị đơn trung bình 400.000 đồng. Tổng doanh thu chiến dịch là bao nhiêu triệu đồng?", a: "40 triệu đồng" },
      { subject: "Nghiên cứu TT", vdZone: "KHXH", q: "Khi thiết kế nghiên cứu nhân quả (Causal Research), để chứng minh biến X thực sự gây ra biến Y, nhà nghiên cứu phải đảm bảo đồng biến thiên, thứ tự thời gian và điều kiện thứ ba là gì?", a: "Loại trừ các yếu tố gây nhiễu" },
      { subject: "Dữ liệu", vdZone: "KHTN", q: "Trong ma trận nhầm lẫn (Confusion Matrix) của mô hình dự đoán rời bỏ khách hàng, nếu True Positive = 80 và False Negative = 20 thì chỉ số Recall bằng bao nhiêu phần trăm?", a: "80%" },
      { subject: "Hành vi", vdZone: "KHXH", q: "Trong kinh tế học hành vi, hiện tượng người tiêu dùng đánh giá cao một lựa chọn ở giữa khi có thêm lựa chọn thứ ba ít hấp dẫn hơn làm mồi nhử gọi là hiệu ứng gì?", a: "Hiệu ứng chim mồi" },
      { subject: "Thị trường", vdZone: "HBC", q: "Ước tính quy mô thị trường bằng cách lấy số khách hàng mục tiêu tiềm năng nhân với tần suất mua trung bình và giá bán trung bình gọi là phương pháp gì?", a: "Bottom-up" },
      { subject: "Thống kê", vdZone: "KHTN", q: "Một công ty SaaS có chi phí thu hút một khách hàng (CAC) là 1.200.000 đồng, doanh thu ròng mỗi tháng từ khách hàng là 300.000 đồng. Thời gian hoàn vốn CAC (CAC Payback) là bao nhiêu tháng?", a: "4 tháng" },
      { subject: "Nghiên cứu TT", vdZone: "KHXH", q: "Trong nghiên cứu định tính cộng đồng trực tuyến, phương pháp nghiên cứu văn hóa và hành vi người tiêu dùng ngay trên các diễn đàn, mạng xã hội gọi là gì?", a: "Netnography" },
      { subject: "Dữ liệu", vdZone: "KHTN", q: "Khi so sánh hiệu quả hai mẫu quảng cáo A và B bằng A/B Testing, sai lầm loại I (Type I Error) xảy ra khi ta kết luận có sự khác biệt trong khi thực tế như thế nào?", a: "Không có sự khác biệt" },
      { subject: "Chiến lược", vdZone: "HBC", q: "Trong nghiên cứu định vị thương hiệu, biểu đồ hai trục tọa độ thể hiện vị trí cảm nhận của khách hàng về các thương hiệu cạnh tranh gọi là bản đồ gì?", a: "Bản đồ nhận thức" },
      { subject: "Thống kê", vdZone: "KHTN", q: "Một khảo sát thu được 250 phiếu hợp lệ trong tổng số 400 phiếu phát ra, trong đó có 50 phiếu từ chối ngay từ đầu và 100 phiếu bỏ dở giữa chừng. Tỷ lệ hoàn thành hợp lệ là bao nhiêu phần trăm?", a: "62,5%" },
      { subject: "Hành vi", vdZone: "KHXH", q: "Theo thuyết Khuếch tán Đổi mới (Diffusion of Innovations) của Everett Rogers, nhóm người tiêu dùng chấp nhận sản phẩm mới đầu tiên (chiếm khoảng 2,5%) gọi là nhóm nào?", a: "Người tiên phong" },
      { subject: "Kinh tế số", vdZone: "HBC", q: "Trong phân tích giữ chân người dùng theo nhóm gia nhập cùng thời điểm (ví dụ cùng đăng ký tháng 1/2026), kỹ thuật phân tích này gọi là gì?", a: "Cohort Analysis" },
      { subject: "Dữ liệu", vdZone: "KHTN", q: "Nếu chỉ số độ co giãn của cầu theo giá (Price Elasticity of Demand) có giá trị tuyệt đối bằng 2, khi giá tăng 12% thì lượng cầu dự kiến giảm bao nhiêu phần trăm?", a: "24%" },
      { subject: "Nghiên cứu TT", vdZone: "KHXH", q: "Để kiểm soát chất lượng phỏng vấn thực địa tránh tình trạng phỏng vấn viên tự điền phiếu giả, công ty nghiên cứu thị trường thường thực hiện bước hậu kiểm nào tối thiểu 10–15% số phiếu?", a: "Gọi điện hoặc kiểm tra lại đáp viên" },
      { subject: "Marketing", vdZone: "HBC", q: "Trong nghiên cứu phát triển sản phẩm mới, phương pháp đo lường mức độ chênh lệch giữa hiệu năng mong muốn và mức độ hài lòng hiện tại trong khung ODI viết tắt là mô hình gì?", a: "Opportunity Score" },
      { subject: "Nghiên cứu TT", vdZone: "HBC", q: "Khi hoàn thiện một báo cáo nghiên cứu thị trường chuyên nghiệp cho doanh nghiệp, phần cuối cùng chuyển hóa các phát hiện dữ liệu thành giải pháp kinh doanh cụ thể gọi là gì?", a: "Khuyến nghị hành động" }
    ]
  },
  cauHoiPhu: [
    { subject: "MRC FTU", q: "CLB Nhà nghiên cứu Thị trường ĐH Ngoại thương viết tắt là 3 chữ cái nào?", a: "MRC" },
    { subject: "Nghiên cứu TT", q: "Khảo sát bằng bảng hỏi trực tuyến qua Google Forms hoặc SurveyMonkey thuộc phương pháp thu thập dữ liệu sơ cấp hay thứ cấp?", a: "Sơ cấp" },
    { subject: "Thống kê", q: "Phần mềm thống kê kinh điển của IBM rất phổ biến trong nghiên cứu thị trường sinh viên đại học viết tắt là gì?", a: "SPSS" },
    { subject: "Marketing", q: "Trong 4P (Product, Price, Place, Promotion), kênh phân phối tương ứng với chữ P nào?", a: "Place" },
    { subject: "Dữ liệu", q: "Chỉ số đo lường tỷ lệ phần trăm khách hàng rời bỏ dịch vụ trong một giai đoạn gọi là gì?", a: "Churn Rate" },
    { subject: "Thị trường", q: "Nền tảng đọc báo cáo xu hướng tiêu dùng Việt Nam phổ biến của Decision Lab hoặc NielsenIQ đều tập trung phân tích nhóm dữ liệu nào?", a: "Hành vi người tiêu dùng" }
  ]
};

export const MRC_FTU_QUESTION_SET: OlympiaQuestionSet = autoTagOlympiaSet(
  withExtraKhoiDong(RAW_MRC_FTU_SET, MRC_EXTRA_KD),
  true
);

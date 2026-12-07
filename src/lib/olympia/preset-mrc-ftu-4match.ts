import type { OlympiaQuestionSet, QA, TangTocQuestion, VcnvSetDef, VeDichQuestion } from "./types";
import { TANG_TOC_VIDEO_POOL, videoPoolEntryToTangTocQuestion } from "./tangtoc-video-pool";

/**
 * 4-Match Expansion Pack (3 Weekly + 1 Monthly) for MRC FTU Olympia Preset Bank.
 * Guarantees 0% question repetition across 4 consecutive full Olympia matches when
 * paired with `syncMatchUsedQuestionsToBank` / `markQuestionsUsedInSet`.
 *
 * Totals when merged into `MRC_FTU_QUESTION_SET`:
 * - Khởi Động : >= 360 questions (288 solo + 96 shared = 384)
 * - VCNV      : 4 complete sets (THỊ TRƯỜNG · KHÁCH HÀNG · THƯƠNG HIỆU · CHUYỂN ĐỔI SỐ)
 * - Tăng Tốc  : 16 questions (4 matches × 4 questions, including 4 distinct VTV smooth MP4 videos)
 * - Về Đích   : 120 questions (32×10đ + 36×20đ + 36×30đ + 16×40đ)
 * - Câu Hỏi Phụ: 18 questions
 */

const EXTRA_KD_POOL: QA[] = [
  // --- Nghiên cứu Thị trường & Khảo sát (1..48) ---
  { subject: "Nghiên cứu TT", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Nghiên cứu thị trường chia làm hai nhóm phương pháp chính là định tính và gì?", a: "Định lượng" },
  { subject: "Nghiên cứu TT", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Buổi thảo luận nhóm tập trung thường có bao nhiêu đáp viên tiêu chuẩn (từ 6 đến 10 người) được gọi bằng tên tiếng Anh là gì?", a: "Focus Group" },
  { subject: "Nghiên cứu TT", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Kỹ thuật phỏng vấn trực tiếp 1-1 kéo dài 45–60 phút để khai thác tâm lý sâu sắc gọi tắt là gì?", a: "IDI", acceptedAnswers: ["IDI", "Phỏng vấn sâu", "In-depth Interview"] },
  { subject: "Nghiên cứu TT", kdZone: "SOCIAL_SCI", vdZone: "HBC", q: "Bản hướng dẫn các chủ đề và câu hỏi gợi mở dùng trong phỏng vấn định tính gọi là gì?", a: "Discussion Guide", acceptedAnswers: ["Discussion Guide", "Dàn bài thảo luận", "Hướng dẫn thảo luận"] },
  { subject: "Nghiên cứu TT", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Khảo sát thực hiện tại một thời điểm duy nhất để chụp lát cắt thị trường gọi là nghiên cứu gì?", a: "Nghiên cứu cắt ngang", acceptedAnswers: ["Nghiên cứu cắt ngang", "Cross-sectional"] },
  { subject: "Nghiên cứu TT", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Nhóm đáp viên cố định đồng ý tham gia khảo sát định kỳ trong thời gian dài gọi là gì?", a: "Panel", acceptedAnswers: ["Panel", "Nhóm đáp viên cố định", "Consumer Panel"] },
  { subject: "Nghiên cứu TT", kdZone: "MATH_IT", vdZone: "KHTN", q: "Phương pháp phỏng vấn qua điện thoại có sự hỗ trợ của máy tính viết tắt là gì?", a: "CATI" },
  { subject: "Nghiên cứu TT", kdZone: "MATH_IT", vdZone: "KHTN", q: "Phương pháp phỏng vấn trực tiếp có sự hỗ trợ của máy tính bảng hoặc laptop viết tắt là gì?", a: "CAPI" },
  { subject: "Nghiên cứu TT", kdZone: "MATH_IT", vdZone: "KHTN", q: "Phương pháp khảo sát trực tuyến qua đường dẫn web tự điền viết tắt là gì?", a: "CAWI" },
  { subject: "Nghiên cứu TT", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Phương pháp nghiên cứu dân tộc học quan sát người tiêu dùng ngay trong môi trường sống thật của họ gọi là gì?", a: "Ethnography", acceptedAnswers: ["Ethnography", "Dân tộc học"] },
  { subject: "Nghiên cứu TT", kdZone: "SOCIAL_SCI", vdZone: "HBC", q: "Thử nghiệm mù sản phẩm trong đó người dùng không biết tên thương hiệu khi dùng thử gọi là gì?", a: "Blind Test", acceptedAnswers: ["Blind Test", "Thử nghiệm mù"] },
  { subject: "Nghiên cứu TT", kdZone: "SOCIAL_SCI", vdZone: "HBC", q: "Nghiên cứu thử nghiệm sản phẩm trực tiếp tại nhà của người tiêu dùng trong vài ngày hoặc vài tuần viết tắt là gì?", a: "HUT", acceptedAnswers: ["HUT", "Home Use Test"] },
  { subject: "Nghiên cứu TT", kdZone: "SOCIAL_SCI", vdZone: "HBC", q: "Nghiên cứu mời đáp viên đến một địa điểm tập trung như trung tâm thương mại để dùng thử sản phẩm viết tắt là gì?", a: "CLT", acceptedAnswers: ["CLT", "Central Location Test"] },
  { subject: "Nghiên cứu TT", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Nghiên cứu đo lường mức độ nhận biết, sử dụng và thái độ của khách hàng với thương hiệu viết tắt là gì?", a: "U&A", acceptedAnswers: ["U&A", "Usage and Attitude"] },
  { subject: "Nghiên cứu TT", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Trong thiết kế bảng hỏi, câu hỏi gộp hai ý khác nhau vào cùng một câu gây khó trả lời gọi là lỗi câu hỏi gì?", a: "Câu hỏi hai nòng", acceptedAnswers: ["Câu hỏi hai nòng", "Double-barreled", "Câu hỏi kép"] },
  { subject: "Nghiên cứu TT", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Câu hỏi có cách diễn đạt định hướng khiến đáp viên nghiêng về một đáp án sẵn có gọi là câu hỏi gì?", a: "Câu hỏi dẫn dắt", acceptedAnswers: ["Câu hỏi dẫn dắt", "Leading question"] },
  { subject: "Nghiên cứu TT", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Thứ tự câu hỏi trong bảng hỏi nên đi từ tổng quát đến cụ thể, cách sắp xếp này gọi là kỹ thuật gì?", a: "Kỹ thuật hình phễu", acceptedAnswers: ["Kỹ thuật hình phễu", "Funnel technique"] },
  { subject: "Nghiên cứu TT", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Trong khảo sát, hiện tượng đáp viên chọn cùng một cột điểm cho tất cả các dòng câu hỏi ma trận gọi là gì?", a: "Straight-lining", acceptedAnswers: ["Straight-lining", "Trả lời một đường thẳng"] },
  { subject: "Nghiên cứu TT", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Câu hỏi kiểm tra xem đáp viên có đang đọc kỹ bảng hỏi hay chỉ tích bừa gọi là câu hỏi gì?", a: "Câu hỏi bẫy", acceptedAnswers: ["Câu hỏi bẫy", "Attention check", "Trap question"] },
  { subject: "Nghiên cứu TT", kdZone: "MATH_IT", vdZone: "KHTN", q: "Tỷ lệ phần trăm số người hoàn thành khảo sát trên tổng số người được mời tham gia gọi là gì?", a: "Tỷ lệ phản hồi", acceptedAnswers: ["Tỷ lệ phản hồi", "Response rate"] },
  { subject: "Nghiên cứu TT", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Kỹ thuật chọn mẫu thuận tiện thuộc nhóm chọn mẫu xác suất hay phi xác suất?", a: "Phi xác suất" },
  { subject: "Nghiên cứu TT", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Kỹ thuật chọn mẫu hạn ngạch đảm bảo đủ tỷ lệ nam/nữ hoặc nhóm tuổi thuộc nhóm chọn mẫu nào?", a: "Phi xác suất" },
  { subject: "Nghiên cứu TT", kdZone: "MATH_IT", vdZone: "KHTN", q: "Kỹ thuật chọn mẫu chọn cứ mỗi phần tử thứ k trong danh sách tổng thể gọi là chọn mẫu gì?", a: "Chọn mẫu hệ thống", acceptedAnswers: ["Chọn mẫu hệ thống", "Systematic sampling"] },
  { subject: "Nghiên cứu TT", kdZone: "MATH_IT", vdZone: "KHTN", q: "Kỹ thuật chia tổng thể theo khu vực địa lý thành các cụm rồi chọn ngẫu nhiên một số cụm để khảo sát gọi là gì?", a: "Chọn mẫu theo cụm", acceptedAnswers: ["Chọn mẫu theo cụm", "Cluster sampling"] },
  { subject: "Nghiên cứu TT", kdZone: "SOCIAL_SCI", vdZone: "HBC", q: "Công ty nghiên cứu thị trường của Pháp có mặt rộng rãi tại Việt Nam nổi tiếng với các khảo sát xã hội và thương hiệu là ai?", a: "Ipsos" },
  { subject: "Nghiên cứu TT", kdZone: "SOCIAL_SCI", vdZone: "HBC", q: "Tổ chức hiệp hội toàn cầu lớn nhất của ngành nghiên cứu thị trường và dữ liệu ban hành bộ quy tắc đạo đức nghề nghiệp viết tắt là gì?", a: "ESOMAR" },
  { subject: "Nghiên cứu TT", kdZone: "SOCIAL_SCI", vdZone: "HBC", q: "Đơn vị nghiên cứu thị trường có trụ sở tại TP.HCM nổi tiếng với báo cáo The Connected Consumer hàng quý tại Việt Nam là ai?", a: "Decision Lab" },
  { subject: "Nghiên cứu TT", kdZone: "SOCIAL_SCI", vdZone: "HBC", q: "Công ty dữ liệu thương mại điện tử tại Việt Nam thường công bố báo cáo tổng quan sàn Shopee, Lazada, TikTok Shop là ai?", a: "Metric" },
  { subject: "Nghiên cứu TT", kdZone: "SOCIAL_SCI", vdZone: "HBC", q: "Nền tảng lắng nghe mạng xã hội phổ biến tại Việt Nam nổi tiếng với bảng xếp hạng BSI Top 10 chiến dịch hàng tháng là gì?", a: "Buzzmetrics" },
  { subject: "Nghiên cứu TT", kdZone: "SOCIAL_SCI", vdZone: "HBC", q: "Hệ sinh thái dữ liệu và phân tích mạng xã hội Việt Nam sở hữu công cụ SocialHeat có tên là gì?", a: "YouNet Media", acceptedAnswers: ["YouNet Media", "YouNet"] },
  { subject: "Nghiên cứu TT", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Trong nghiên cứu thử nghiệm ý tưởng sản phẩm mới trước khi sản xuất hàng loạt, giai đoạn này gọi là gì?", a: "Concept Testing", acceptedAnswers: ["Concept Testing", "Kiểm thử ý tưởng"] },
  { subject: "Nghiên cứu TT", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Hoạt động kiểm thử mẫu quảng cáo (TVC, KV) trước khi phát sóng rộng rãi gọi là gì?", a: "Pre-testing", acceptedAnswers: ["Pre-testing", "Copy Testing", "Kiểm thử quảng cáo"] },
  { subject: "Nghiên cứu TT", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Trong nghiên cứu định giá, mô hình đo mức độ sẵn sàng chi trả tại các mức giá cố định do Gabor và Granger phát triển gọi là gì?", a: "Gabor-Granger" },
  { subject: "Nghiên cứu TT", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Thang đo đối nghĩa sử dụng hai tính từ trái ngược ở hai đầu (ví dụ: Hiện đại – Cổ điển) gọi là thang đo gì?", a: "Semantic Differential", acceptedAnswers: ["Semantic Differential", "Thang đo đối nghĩa", "Khác biệt ngữ nghĩa"] },
  { subject: "Nghiên cứu TT", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Chỉ số đo lường mức độ dễ dàng khi khách hàng giải quyết vấn đề với dịch vụ hỗ trợ viết tắt là gì?", a: "CES", acceptedAnswers: ["CES", "Customer Effort Score"] },
  { subject: "Nghiên cứu TT", kdZone: "SOCIAL_SCI", vdZone: "HBC", q: "Trong khảo sát NPS, khách hàng chấm điểm 9 hoặc 10 trên thang 0–10 được xếp vào nhóm nào?", a: "Promoters", acceptedAnswers: ["Promoters", "Người ủng hộ"] },
  { subject: "Nghiên cứu TT", kdZone: "SOCIAL_SCI", vdZone: "HBC", q: "Trong khảo sát NPS, khách hàng chấm điểm từ 0 đến 6 trên thang 0–10 được xếp vào nhóm nào?", a: "Detractors", acceptedAnswers: ["Detractors", "Người không hài lòng", "Người phản đối"] },
  { subject: "Nghiên cứu TT", kdZone: "SOCIAL_SCI", vdZone: "HBC", q: "Trong khảo sát NPS, khách hàng chấm điểm 7 hoặc 8 trên thang 0–10 được xếp vào nhóm nào?", a: "Passives", acceptedAnswers: ["Passives", "Nhóm trung lập", "Thụ động"] },
  { subject: "Nghiên cứu TT", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Khái niệm chỉ tỷ lệ người tiêu dùng nghĩ ngay đến tên một thương hiệu đầu tiên khi nhắc tới ngành hàng viết tắt là gì?", a: "TOMA", acceptedAnswers: ["TOMA", "Top of Mind", "Top of Mind Awareness"] },
  { subject: "Nghiên cứu TT", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Mức độ nhận biết thương hiệu khi đáp viên tự nhớ ra tên thương hiệu mà không cần gợi ý gọi là nhận biết gì?", a: "Nhận biết tự phát", acceptedAnswers: ["Nhận biết tự phát", "Spontaneous Awareness", "Unaided Awareness"] },
  { subject: "Nghiên cứu TT", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Mức độ nhận biết thương hiệu khi đáp viên nhận ra tên thương hiệu từ một danh sách cho sẵn gọi là nhận biết gì?", a: "Nhận biết có trợ giúp", acceptedAnswers: ["Nhận biết có trợ giúp", "Aided Awareness"] },
  { subject: "Nghiên cứu TT", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Nghiên cứu kiểm tra thực tế trưng bày, giá bán và tình trạng hết hàng trên kệ siêu thị gọi là kiểm toán gì?", a: "Retail Audit", acceptedAnswers: ["Retail Audit", "Kiểm toán bán lẻ"] },
  { subject: "Nghiên cứu TT", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Tình trạng sản phẩm hết hàng trên kệ tại điểm bán lẻ thường được viết tắt bằng 3 chữ cái nào?", a: "OOS", acceptedAnswers: ["OOS", "Out of Stock"] },
  { subject: "Nghiên cứu TT", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Mã định danh đơn vị lưu kho riêng biệt cho từng phiên bản dung tích hoặc hương vị sản phẩm viết tắt là gì?", a: "SKU" },
  { subject: "Nghiên cứu TT", kdZone: "SOCIAL_SCI", vdZone: "HBC", q: "Tỷ lệ cửa hàng có bày bán sản phẩm của doanh nghiệp trên tổng số cửa hàng trong khu vực khảo sát gọi là độ phủ gì?", a: "Độ phủ số học", acceptedAnswers: ["Độ phủ số học", "Numeric Distribution"] },
  { subject: "Nghiên cứu TT", kdZone: "SOCIAL_SCI", vdZone: "HBC", q: "Độ phủ có trọng số tính theo tỷ trọng doanh số ngành hàng của các cửa hàng có bán sản phẩm gọi là gì?", a: "Weighted Distribution", acceptedAnswers: ["Weighted Distribution", "Độ phủ trọng số"] },
  { subject: "Nghiên cứu TT", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Giai đoạn tiền xử lý khi phỏng vấn viên ghi chép nguyên văn lời nói của đáp viên trong phỏng vấn định tính gọi là gì?", a: "Verbatim", acceptedAnswers: ["Verbatim", "Gỡ băng nguyên văn"] },
  { subject: "Nghiên cứu TT", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Nguyên tắc đạo đức bảo vệ danh tính người trả lời khảo sát không bị tiết lộ cho bên thứ ba gọi là gì?", a: "Bảo mật ẩn danh", acceptedAnswers: ["Bảo mật ẩn danh", "Anonymity", "Confidentiality"] },

  // --- Thống kê & Phân tích Dữ liệu (49..104) ---
  { subject: "Thống kê", kdZone: "MATH_IT", vdZone: "KHTN", q: "Căn bậc hai của phương sai trong thống kê mô tả là đại lượng nào?", a: "Độ lệch chuẩn", acceptedAnswers: ["Độ lệch chuẩn", "Standard Deviation"] },
  { subject: "Thống kê", kdZone: "MATH_IT", vdZone: "KHTN", q: "Phân phối xác suất có dạng hình chuông đối xứng hoàn hảo quanh giá trị trung bình gọi là phân phối gì?", a: "Phân phối chuẩn", acceptedAnswers: ["Phân phối chuẩn", "Normal Distribution", "Phân phối Gauss"] },
  { subject: "Thống kê", kdZone: "MATH_IT", vdZone: "KHTN", q: "Trong phân phối chuẩn, khoảng trung bình cộng trừ 1 độ lệch chuẩn chứa xấp xỉ bao nhiêu phần trăm dữ liệu?", a: "68%", acceptedAnswers: ["68%", "68,2%"] },
  { subject: "Thống kê", kdZone: "MATH_IT", vdZone: "KHTN", q: "Trong phân phối chuẩn, khoảng trung bình cộng trừ 2 độ lệch chuẩn chứa xấp xỉ bao nhiêu phần trăm dữ liệu?", a: "95%", acceptedAnswers: ["95%", "95,4%"] },
  { subject: "Thống kê", kdZone: "MATH_IT", vdZone: "KHTN", q: "Phép kiểm định so sánh giá trị trung bình giữa đúng hai nhóm độc lập gọi là kiểm định gì?", a: "T-test", acceptedAnswers: ["T-test", "Kiểm định t", "Independent T-test"] },
  { subject: "Thống kê", kdZone: "MATH_IT", vdZone: "KHTN", q: "Nếu hai biến có hệ số tương quan r = -0,85 thì chúng có mối tương quan thuận hay nghịch?", a: "Tương quan nghịch", acceptedAnswers: ["Tương quan nghịch", "Nghịch"] },
  { subject: "Thống kê", kdZone: "MATH_IT", vdZone: "KHTN", q: "Giá trị trung bình cộng của dãy số {10, 20, 30, 40, 50} bằng bao nhiêu?", a: "30" },
  { subject: "Thống kê", kdZone: "MATH_IT", vdZone: "KHTN", q: "Trung vị của tập dữ liệu {4, 7, 9, 15, 22, 30} bằng bao nhiêu?", a: "12" },
  { subject: "Thống kê", kdZone: "MATH_IT", vdZone: "KHTN", q: "Loại thang đo cao nhất có điểm 0 tuyệt đối như doanh thu, tuổi tác, số lượng mua gọi là thang đo gì?", a: "Thang đo tỷ lệ", acceptedAnswers: ["Thang đo tỷ lệ", "Ratio scale"] },
  { subject: "Thống kê", kdZone: "MATH_IT", vdZone: "KHTN", q: "Thang đo sắp xếp thứ hạng 1, 2, 3 nhưng không biết khoảng cách chính xác giữa các bậc gọi là thang đo gì?", a: "Thang đo thứ bậc", acceptedAnswers: ["Thang đo thứ bậc", "Ordinal scale"] },
  { subject: "Thống kê", kdZone: "MATH_IT", vdZone: "KHTN", q: "Ký hiệu thống kê cho giả thuyết không (giả thuyết không có sự khác biệt) là gì?", a: "H0" },
  { subject: "Thống kê", kdZone: "MATH_IT", vdZone: "KHTN", q: "Ký hiệu thống kê cho giả thuyết đối (giả thuyết nghiên cứu kỳ vọng chứng minh) là gì?", a: "H1", acceptedAnswers: ["H1", "Ha"] },
  { subject: "Thống kê", kdZone: "MATH_IT", vdZone: "KHTN", q: "Sai lầm loại II (Type II Error) xảy ra khi ta không bác bỏ H0 trong khi thực tế H0 đúng hay sai?", a: "Sai" },
  { subject: "Thống kê", kdZone: "MATH_IT", vdZone: "KHTN", q: "Độ lệch của phân phối dữ liệu về bên trái hoặc bên phải được gọi bằng thuật ngữ tiếng Anh là gì?", a: "Skewness", acceptedAnswers: ["Skewness", "Độ lệch"] },
  { subject: "Thống kê", kdZone: "MATH_IT", vdZone: "KHTN", q: "Độ nhọn của đỉnh phân phối dữ liệu so với phân phối chuẩn gọi là gì?", a: "Kurtosis", acceptedAnswers: ["Kurtosis", "Độ nhọn"] },
  { subject: "Thống kê", kdZone: "MATH_IT", vdZone: "KHTN", q: "Phương pháp giảm chiều dữ liệu phổ biến biến nhiều biến tương quan thành các thành phần chính trực giao viết tắt là gì?", a: "PCA" },
  { subject: "Thống kê", kdZone: "MATH_IT", vdZone: "KHTN", q: "Mô hình phương trình cấu trúc kiểm định đồng thời nhiều mối quan hệ nhân quả trong nghiên cứu thị trường viết tắt là gì?", a: "SEM" },
  { subject: "Thống kê", kdZone: "MATH_IT", vdZone: "KHTN", q: "Chỉ số phóng đại phương sai dùng để chẩn đoán đa cộng tuyến trong hồi quy tuyến tính viết tắt là gì?", a: "VIF" },
  { subject: "Thống kê", kdZone: "MATH_IT", vdZone: "KHTN", q: "Phân tích hồi quy dùng khi biến phụ thuộc chỉ có hai giá trị nhị phân 0 và 1 (ví dụ Mua / Không mua) gọi là hồi quy gì?", a: "Hồi quy Logistic", acceptedAnswers: ["Hồi quy Logistic", "Logistic Regression"] },
  { subject: "Thống kê", kdZone: "MATH_IT", vdZone: "KHTN", q: "Định lý phát biểu rằng trung bình mẫu của các biến độc lập sẽ tiệm cận phân phối chuẩn khi cỡ mẫu đủ lớn gọi là gì?", a: "Định lý giới hạn trung tâm", acceptedAnswers: ["Định lý giới hạn trung tâm", "Central Limit Theorem", "CLT"] },
  { subject: "Dữ liệu", kdZone: "MATH_IT", vdZone: "KHTN", q: "Quy trình trích xuất, chuyển đổi và nạp dữ liệu vào kho dữ liệu viết tắt bằng 3 chữ cái nào?", a: "ETL" },
  { subject: "Dữ liệu", kdZone: "MATH_IT", vdZone: "KHTN", q: "Trong SQL, câu lệnh nào dùng để gộp nhóm các bản ghi theo một cột nhằm tính tổng hoặc trung bình?", a: "GROUP BY" },
  { subject: "Dữ liệu", kdZone: "MATH_IT", vdZone: "KHTN", q: "Trong SQL, câu lệnh nào dùng để lọc điều kiện trên dữ liệu trước khi thực hiện gộp nhóm?", a: "WHERE" },
  { subject: "Dữ liệu", kdZone: "MATH_IT", vdZone: "KHTN", q: "Trong SQL, mệnh đề nào dùng để sắp xếp kết quả truy vấn theo thứ tự tăng dần hoặc giảm dần?", a: "ORDER BY" },
  { subject: "Dữ liệu", kdZone: "MATH_IT", vdZone: "KHTN", q: "Trong Excel, hàm tra cứu hiện đại thay thế cho cả VLOOKUP và HLOOKUP là hàm nào?", a: "XLOOKUP" },
  { subject: "Dữ liệu", kdZone: "MATH_IT", vdZone: "KHTN", q: "Trong Excel, hàm đếm số ô thỏa mãn đồng thời nhiều điều kiện khác nhau là hàm nào?", a: "COUNTIFS" },
  { subject: "Dữ liệu", kdZone: "MATH_IT", vdZone: "KHTN", q: "Trong Excel, hàm tính tổng các giá trị thỏa mãn nhiều tiêu chí cùng lúc là hàm nào?", a: "SUMIFS" },
  { subject: "Dữ liệu", kdZone: "MATH_IT", vdZone: "KHTN", q: "Ngôn ngữ lập trình thống kê mã nguồn mở có tên là một chữ cái duy nhất rất phổ biến trong nghiên cứu học thuật là gì?", a: "R" },
  { subject: "Dữ liệu", kdZone: "MATH_IT", vdZone: "KHTN", q: "Thư viện trực quan hóa dữ liệu nền tảng của Python thường dùng vẽ biểu đồ cột, đường, phân tán là gì?", a: "Matplotlib" },
  { subject: "Dữ liệu", kdZone: "MATH_IT", vdZone: "KHTN", q: "Biểu đồ thể hiện phân phối tần suất của một biến định lượng liên tục bằng các cột liền kề gọi là biểu đồ gì?", a: "Histogram", acceptedAnswers: ["Histogram", "Biểu đồ tần suất"] },
  { subject: "Dữ liệu", kdZone: "MATH_IT", vdZone: "KHTN", q: "Biểu đồ hộp thể hiện trung vị, tứ phân vị và các điểm ngoại lai gọi bằng tiếng Anh là gì?", a: "Box Plot", acceptedAnswers: ["Box Plot", "Boxplot", "Biểu đồ hộp"] },
  { subject: "Dữ liệu", kdZone: "MATH_IT", vdZone: "KHTN", q: "Biểu đồ sử dụng dải màu đậm nhạt để biểu diễn mật độ hoặc ma trận tương quan gọi là gì?", a: "Heatmap", acceptedAnswers: ["Heatmap", "Bản đồ nhiệt"] },
  { subject: "Dữ liệu", kdZone: "MATH_IT", vdZone: "KHTN", q: "Khái niệm 3V kinh điển mô tả Dữ liệu lớn (Big Data) gồm Volume, Velocity và chữ V thứ ba là gì?", a: "Variety" },
  { subject: "Dữ liệu", kdZone: "MATH_IT", vdZone: "KHTN", q: "Bảng điều khiển trực quan tổng hợp các chỉ số KPI theo thời gian thực cho ban lãnh đạo gọi là gì?", a: "Dashboard" },
  { subject: "Dữ liệu", kdZone: "MATH_IT", vdZone: "KHTN", q: "Dữ liệu thiếu trong tập khảo sát cần xử lý trước khi chạy mô hình thường được gọi bằng thuật ngữ tiếng Anh nào?", a: "Missing Values", acceptedAnswers: ["Missing Values", "Missing Data", "Dữ liệu khuyết"] },
  { subject: "Dữ liệu", kdZone: "MATH_IT", vdZone: "KHTN", q: "Hiện tượng mô hình học máy học quá sát dữ liệu huấn luyện nhưng dự đoán kém trên dữ liệu mới gọi là gì?", a: "Overfitting", acceptedAnswers: ["Overfitting", "Quá khớp"] },
  { subject: "Dữ liệu", kdZone: "MATH_IT", vdZone: "KHTN", q: "Kỹ thuật kiểm tra chéo chia dữ liệu thành K phần để đánh giá độ ổn định của mô hình dự báo gọi là gì?", a: "Cross-validation", acceptedAnswers: ["Cross-validation", "K-fold"] },
  { subject: "Dữ liệu", kdZone: "MATH_IT", vdZone: "KHTN", q: "Trong Power BI, ngôn ngữ công thức dùng để tạo các thước đo (Measures) và cột tính toán viết tắt là gì?", a: "DAX" },
  { subject: "Dữ liệu", kdZone: "MATH_IT", vdZone: "KHTN", q: "Nếu doanh thu tháng 1 là 200 triệu và tháng 2 là 250 triệu, tốc độ tăng trưởng MoM là bao nhiêu phần trăm?", a: "25%" },
  { subject: "Dữ liệu", kdZone: "MATH_IT", vdZone: "KHTN", q: "Chỉ số viết tắt YoY trong báo cáo thị trường dùng để so sánh kết quả giữa hai mốc thời gian nào?", a: "Cùng kỳ năm trước", acceptedAnswers: ["Cùng kỳ năm trước", "Year over Year", "So với năm trước"] },
  { subject: "Dữ liệu", kdZone: "MATH_IT", vdZone: "KHTN", q: "Tốc độ tăng trưởng kép hàng năm trong phân tích thị trường dài hạn viết tắt bằng 4 chữ cái nào?", a: "CAGR" },
  { subject: "Dữ liệu", kdZone: "MATH_IT", vdZone: "KHTN", q: "Nếu một cửa hàng bán được 1.500 sản phẩm với giá 40.000 đồng mỗi sản phẩm, tổng doanh thu là bao nhiêu triệu đồng?", a: "60 triệu đồng", acceptedAnswers: ["60 triệu đồng", "60"] },
  { subject: "Dữ liệu", kdZone: "MATH_IT", vdZone: "KHTN", q: "Biên lợi nhuận gộp bằng Lợi nhuận gộp chia cho đại lượng nào?", a: "Doanh thu thuần", acceptedAnswers: ["Doanh thu thuần", "Doanh thu"] },
  { subject: "Dữ liệu", kdZone: "MATH_IT", vdZone: "KHTN", q: "Tỷ số giữa Giá trị vòng đời khách hàng (CLV) và Chi phí thu hút khách hàng (CAC) trong SaaS lý tưởng nên lớn hơn bao nhiêu?", a: "3", acceptedAnswers: ["3", "3:1"] },
  { subject: "Dữ liệu", kdZone: "MATH_IT", vdZone: "KHTN", q: "Chỉ số đo số lượng người dùng hoạt động hàng ngày của một ứng dụng di động viết tắt là gì?", a: "DAU" },
  { subject: "Dữ liệu", kdZone: "MATH_IT", vdZone: "KHTN", q: "Chỉ số đo số lượng người dùng hoạt động hàng tháng của một nền tảng số viết tắt là gì?", a: "MAU" },
  { subject: "Dữ liệu", kdZone: "MATH_IT", vdZone: "KHTN", q: "Tỷ số DAU chia cho MAU đo lường mức độ gắn bó thường xuyên của người dùng được gọi bằng thuật ngữ nào?", a: "Stickiness", acceptedAnswers: ["Stickiness", "Độ gắn bó"] },
  { subject: "Dữ liệu", kdZone: "MATH_IT", vdZone: "KHTN", q: "Doanh thu trung bình trên mỗi người dùng trong một kỳ kinh doanh viết tắt bằng 4 chữ cái nào?", a: "ARPU" },
  { subject: "Dữ liệu", kdZone: "MATH_IT", vdZone: "KHTN", q: "Tổng giá trị hàng hóa giao dịch qua một sàn thương mại điện tử viết tắt bằng 3 chữ cái nào?", a: "GMV" },
  { subject: "Dữ liệu", kdZone: "MATH_IT", vdZone: "KHTN", q: "Chỉ số lợi tức trên chi tiêu quảng cáo (Doanh thu quảng cáo chia Chi phí quảng cáo) viết tắt là gì?", a: "ROAS" },
  { subject: "Dữ liệu", kdZone: "MATH_IT", vdZone: "KHTN", q: "Chi phí trung bình phải trả cho mỗi lượt nhấp chuột quảng cáo viết tắt là gì?", a: "CPC" },
  { subject: "Dữ liệu", kdZone: "MATH_IT", vdZone: "KHTN", q: "Chi phí trung bình để có được một hành động chuyển đổi mục tiêu như đăng ký hoặc mua hàng viết tắt là gì?", a: "CPA" },
  { subject: "Dữ liệu", kdZone: "MATH_IT", vdZone: "KHTN", q: "Tỷ lệ chuyển đổi từ khách truy cập thành người mua hàng viết tắt là gì?", a: "CR", acceptedAnswers: ["CR", "CVR", "Conversion Rate"] },
  { subject: "Dữ liệu", kdZone: "MATH_IT", vdZone: "KHTN", q: "Công cụ trực quan hóa dữ liệu hàng đầu hiện thuộc sở hữu của tập đoàn Salesforce có tên là gì?", a: "Tableau" },
  { subject: "Dữ liệu", kdZone: "MATH_IT", vdZone: "KHTN", q: "Trong phân tích dữ liệu bán lẻ, thuật toán tìm các mặt hàng hay được mua kèm nhau (như tã và bia) gọi là phân tích gì?", a: "Market Basket Analysis", acceptedAnswers: ["Market Basket Analysis", "Phân tích giỏ hàng"] },
  { subject: "Dữ liệu", kdZone: "MATH_IT", vdZone: "KHTN", q: "Định dạng dữ liệu nhẹ dạng cặp khóa-giá trị rất phổ biến khi trao đổi qua API web viết tắt là gì?", a: "JSON" },

  // --- Marketing, Chiến lược & Thương hiệu (105..168) ---
  { subject: "Marketing", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Trong mô hình 7P của Marketing dịch vụ, ba chữ P mở rộng thêm so với 4P gồm People, Physical Evidence và yếu tố nào?", a: "Process", acceptedAnswers: ["Process", "Quy trình"] },
  { subject: "Marketing", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Học giả được mệnh danh là 'Cha đẻ của Marketing hiện đại' và là tác giả cuốn Marketing Management là ai?", a: "Philip Kotler" },
  { subject: "Marketing", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Mô hình phân tích môi trường vĩ mô gồm Chính trị, Kinh tế, Xã hội, Công nghệ, Môi trường và Pháp lý viết tắt là gì?", a: "PESTEL", acceptedAnswers: ["PESTEL", "PESTLE"] },
  { subject: "Marketing", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Ma trận phân tích Điểm mạnh, Điểm yếu, Cơ hội và Thách thức của doanh nghiệp viết tắt là gì?", a: "SWOT" },
  { subject: "Marketing", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Trong ma trận BCG, sản phẩm có thị phần cao nhưng tốc độ tăng trưởng ngành thấp tạo dòng tiền ổn định gọi là gì?", a: "Bò sữa", acceptedAnswers: ["Bò sữa", "Cash Cow"] },
  { subject: "Marketing", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Trong ma trận BCG, sản phẩm có cả thị phần cao và tốc độ tăng trưởng thị trường cao được gọi là gì?", a: "Ngôi sao", acceptedAnswers: ["Ngôi sao", "Star"] },
  { subject: "Marketing", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Trong ma trận BCG, sản phẩm có cả thị phần thấp và tốc độ tăng trưởng thấp được gọi là gì?", a: "Chó mực", acceptedAnswers: ["Chó mực", "Dog"] },
  { subject: "Marketing", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Chiến lược đặt giá cao ngay khi ra mắt sản phẩm công nghệ mới rồi giảm dần theo thời gian gọi là định giá gì?", a: "Định giá hớt váng", acceptedAnswers: ["Định giá hớt váng", "Price Skimming"] },
  { subject: "Marketing", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Chiến lược đặt giá ban đầu thấp để nhanh chóng giành thị phần lớn gọi là định giá gì?", a: "Định giá thâm nhập", acceptedAnswers: ["Định giá thâm nhập", "Penetration Pricing"] },
  { subject: "Marketing", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Việc đặt giá 99.000 đồng thay vì 100.000 đồng để tạo cảm giác rẻ hơn thuộc chiến thuật định giá nào?", a: "Định giá tâm lý", acceptedAnswers: ["Định giá tâm lý", "Psychological Pricing"] },
  { subject: "Marketing", kdZone: "SOCIAL_SCI", vdZone: "HBC", q: "Mô hình định giá tặng miễn phí phiên bản cơ bản và thu phí các tính năng nâng cao gọi là gì?", a: "Freemium" },
  { subject: "Marketing", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Trong chu kỳ sống của sản phẩm (PLC), giai đoạn ngay sau 'Giới thiệu' là giai đoạn nào?", a: "Tăng trưởng", acceptedAnswers: ["Tăng trưởng", "Growth"] },
  { subject: "Marketing", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Trong chu kỳ sống của sản phẩm, giai đoạn doanh số đạt đỉnh và cạnh tranh gay gắt nhất là giai đoạn nào?", a: "Bão hòa", acceptedAnswers: ["Bão hòa", "Trưởng thành", "Maturity"] },
  { subject: "Marketing", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Trong ma trận Ansoff, việc đưa sản phẩm mới hoàn toàn vào thị trường mới hoàn toàn gọi là chiến lược gì?", a: "Đa dạng hóa", acceptedAnswers: ["Đa dạng hóa", "Diversification"] },
  { subject: "Marketing", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Chiến lược tạo ra không gian thị trường mới không có đối thủ cạnh tranh trực diện do Chan Kim và Renée Mauborgne đề xuất gọi là gì?", a: "Đại dương xanh", acceptedAnswers: ["Đại dương xanh", "Blue Ocean Strategy"] },
  { subject: "Marketing", kdZone: "SOCIAL_SCI", vdZone: "HBC", q: "Hoạt động truyền thông tích hợp đồng bộ thông điệp trên mọi kênh quảng cáo, PR, digital viết tắt là gì?", a: "IMC" },
  { subject: "Marketing", kdZone: "SOCIAL_SCI", vdZone: "HBC", q: "Trong mô hình truyền thông PESO (Paid, Earned, Shared, Owned), website và fanpage chính thức của hãng thuộc nhóm nào?", a: "Owned Media", acceptedAnswers: ["Owned Media", "Owned"] },
  { subject: "Marketing", kdZone: "SOCIAL_SCI", vdZone: "HBC", q: "Trong mô hình PESO, bài báo tự nhiên viết về thương hiệu không trả tiền quảng cáo thuộc nhóm nào?", a: "Earned Media", acceptedAnswers: ["Earned Media", "Earned"] },
  { subject: "Marketing", kdZone: "SOCIAL_SCI", vdZone: "HBC", q: "Tối ưu hóa công cụ tìm kiếm giúp website lên top Google tự nhiên không trả phí viết tắt là gì?", a: "SEO" },
  { subject: "Marketing", kdZone: "SOCIAL_SCI", vdZone: "HBC", q: "Quảng cáo tìm kiếm trả phí trên Google và các công cụ tìm kiếm viết tắt là gì?", a: "SEM", acceptedAnswers: ["SEM", "PPC"] },
  { subject: "Marketing", kdZone: "SOCIAL_SCI", vdZone: "HBC", q: "Hệ thống quản trị quan hệ khách hàng lưu trữ lịch sử tương tác và bán hàng viết tắt là gì?", a: "CRM" },
  { subject: "Marketing", kdZone: "SOCIAL_SCI", vdZone: "HBC", q: "Nền tảng dữ liệu khách hàng hợp nhất dữ liệu từ nhiều kênh khác nhau về một hồ sơ duy nhất viết tắt là gì?", a: "CDP" },
  { subject: "Marketing", kdZone: "SOCIAL_SCI", vdZone: "HBC", q: "Tài liệu tóm tắt yêu cầu sáng tạo mà phòng Marketing gửi cho Agency quảng cáo gọi là gì?", a: "Creative Brief" },
  { subject: "Marketing", kdZone: "SOCIAL_SCI", vdZone: "HBC", q: "Hình ảnh chủ đạo xuyên suốt một chiến dịch truyền thông thường được viết tắt là gì?", a: "KV", acceptedAnswers: ["KV", "Key Visual"] },
  { subject: "Marketing", kdZone: "SOCIAL_SCI", vdZone: "HBC", q: "Phim quảng cáo truyền hình ngắn 15–30 giây thường được viết tắt là gì?", a: "TVC" },
  { subject: "Marketing", kdZone: "SOCIAL_SCI", vdZone: "HBC", q: "Các vật phẩm trưng bày hỗ trợ bán hàng tại điểm bán như standee, wobbler, kệ trưng bày viết tắt là gì?", a: "POSM" },
  { subject: "Marketing", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Hoạt động tiếp thị trực tiếp tại điểm bán để kích thích người mua ngay tại quầy kệ gọi là gì?", a: "Trade Marketing" },
  { subject: "Marketing", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Hoạt động tiếp thị tập trung vào người đi mua hàng thực tế tại siêu thị hay sàn TMĐT gọi là gì?", a: "Shopper Marketing" },
  { subject: "Marketing", kdZone: "SOCIAL_SCI", vdZone: "HBC", q: "Thuật ngữ chỉ tổng giá trị kinh tế và nhận thức mà tên tuổi một thương hiệu mang lại cho sản phẩm gọi là gì?", a: "Tài sản thương hiệu", acceptedAnswers: ["Tài sản thương hiệu", "Brand Equity"] },
  { subject: "Marketing", kdZone: "SOCIAL_SCI", vdZone: "HBC", q: "Việc dùng tên thương hiệu nổi tiếng hiện có để tung ra dòng sản phẩm thuộc ngành hàng mới gọi là gì?", a: "Mở rộng thương hiệu", acceptedAnswers: ["Mở rộng thương hiệu", "Brand Extension"] },
  { subject: "Marketing", kdZone: "SOCIAL_SCI", vdZone: "HBC", q: "Bộ quy chuẩn sử dụng logo, màu sắc, phông chữ và giọng điệu của một thương hiệu gọi là gì?", a: "Brand Guidelines", acceptedAnswers: ["Brand Guidelines", "Bộ nhận diện thương hiệu"] },
  { subject: "Marketing", kdZone: "SOCIAL_SCI", vdZone: "HBC", q: "Chiến lược hợp tác giữa hai thương hiệu độc lập cùng ra mắt một sản phẩm chung gọi là gì?", a: "Co-branding", acceptedAnswers: ["Co-branding", "Đồng thương hiệu"] },
  { subject: "Marketing", kdZone: "SOCIAL_SCI", vdZone: "HBC", q: "Chiến lược làm mới toàn diện hình ảnh, định vị hoặc tên gọi của một thương hiệu đã có gọi là gì?", a: "Rebranding", acceptedAnswers: ["Rebranding", "Tái định vị thương hiệu"] },
  { subject: "Marketing", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Trong marketing tăng trưởng (Growth Hacking), phễu 5 bước AARRR còn có biệt danh là chỉ số gì?", a: "Chỉ số Cướp biển", acceptedAnswers: ["Chỉ số Cướp biển", "Pirate Metrics"] },
  { subject: "Marketing", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Trong phễu AARRR, chữ cái đầu tiên A (Acquisition) có nghĩa là gì?", a: "Thu hút người dùng", acceptedAnswers: ["Thu hút người dùng", "Thu hút khách hàng"] },
  { subject: "Marketing", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Trong phễu AARRR, chữ R cuối cùng (Referral) thể hiện hành động nào của khách hàng?", a: "Giới thiệu bạn bè", acceptedAnswers: ["Giới thiệu bạn bè", "Giới thiệu"] },
  { subject: "Marketing", kdZone: "SOCIAL_SCI", vdZone: "HBC", q: "Kỹ thuật hiển thị lại quảng cáo sản phẩm tới những người từng vào xem website nhưng chưa mua gọi là gì?", a: "Retargeting", acceptedAnswers: ["Retargeting", "Remarketing"] },
  { subject: "Marketing", kdZone: "SOCIAL_SCI", vdZone: "HBC", q: "Món quà miễn phí (như ebook, mẫu báo cáo) doanh nghiệp tặng để đổi lấy email khách hàng tiềm năng gọi là gì?", a: "Lead Magnet" },
  { subject: "Marketing", kdZone: "SOCIAL_SCI", vdZone: "HBC", q: "Trang web đơn lẻ được thiết kế riêng cho một chiến dịch nhằm tối ưu tỷ lệ đăng ký hoặc mua hàng gọi là gì?", a: "Landing Page" },
  { subject: "Marketing", kdZone: "SOCIAL_SCI", vdZone: "HBC", q: "Nút hoặc câu chữ kêu gọi người xem thực hiện hành động ngay (ví dụ 'Đăng ký ngay') viết tắt là gì?", a: "CTA" },
  { subject: "Marketing", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Chiến thuật bán thêm phiên bản cao cấp hơn với giá cao hơn cho khách hàng đang định mua gọi là gì?", a: "Upselling", acceptedAnswers: ["Upselling", "Bán nâng cấp"] },
  { subject: "Marketing", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Chiến thuật gợi ý mua thêm sản phẩm bổ trợ (như mua điện thoại gợi ý thêm ốp lưng) gọi là gì?", a: "Cross-selling", acceptedAnswers: ["Cross-selling", "Bán chéo"] },
  { subject: "Marketing", kdZone: "SOCIAL_SCI", vdZone: "HBC", q: "Hình thức tiếp thị sử dụng tin tức nóng hổi hoặc trào lưu mạng xã hội đang lan truyền nhanh gọi là gì?", a: "Trendjacking", acceptedAnswers: ["Trendjacking", "Bắt trend", "Newsjacking"] },
  { subject: "Marketing", kdZone: "SOCIAL_SCI", vdZone: "HBC", q: "Hình thức marketing tạo ra các chiến dịch gây bất ngờ với chi phí thấp tại không gian công cộng gọi là marketing gì?", a: "Marketing du kích", acceptedAnswers: ["Marketing du kích", "Guerrilla Marketing"] },
  { subject: "Marketing", kdZone: "SOCIAL_SCI", vdZone: "HBC", q: "Chiến dịch 'Share a Coke' in tên riêng người tiêu dùng lên vỏ lon nổi tiếng toàn cầu là của thương hiệu nào?", a: "Coca-Cola" },
  { subject: "Marketing", kdZone: "SOCIAL_SCI", vdZone: "HBC", q: "Khẩu hiệu kinh điển 'Just Do It' gắn liền với thương hiệu thể thao nào?", a: "Nike" },
  { subject: "Marketing", kdZone: "SOCIAL_SCI", vdZone: "HBC", q: "Khẩu hiệu 'Think Different' nổi tiếng cuối thập niên 1990 thuộc về tập đoàn công nghệ nào?", a: "Apple" },
  { subject: "Marketing", kdZone: "SOCIAL_SCI", vdZone: "HBC", q: "Thông điệp 'Vươn cao Việt Nam' gắn liền với thương hiệu sữa lớn nào trong nước?", a: "Vinamilk" },
  { subject: "Marketing", kdZone: "SOCIAL_SCI", vdZone: "HBC", q: "Khẩu hiệu 'Nâng niu bàn chân Việt' là tài sản thương hiệu lâu đời của hãng giày dép nào?", a: "Biti's" },
  { subject: "Marketing", kdZone: "SOCIAL_SCI", vdZone: "HBC", q: "Thương hiệu cà phê Việt Nam nổi tiếng với chiến dịch 'Đánh thức đam mê' là ai?", a: "Trung Nguyên" },
  { subject: "Marketing", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Trong mô hình kinh doanh, việc bán hàng trực tiếp từ nhà sản xuất đến tay người tiêu dùng không qua trung gian viết tắt là gì?", a: "D2C", acceptedAnswers: ["D2C", "DTC"] },
  { subject: "Marketing", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Mô hình thương mại trong đó cá nhân bán hàng trực tiếp cho cá nhân khác trên nền tảng trung gian viết tắt là gì?", a: "C2C" },
  { subject: "Marketing", kdZone: "SOCIAL_SCI", vdZone: "HBC", q: "Cụm từ 'Tệp khách hàng mục tiêu' trong tài liệu Marketing tiếng Anh viết tắt là gì?", a: "TA", acceptedAnswers: ["TA", "Target Audience"] },
  { subject: "Marketing", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Chỉ số đo lường tỷ trọng thảo luận hoặc xuất hiện quảng cáo của thương hiệu so với toàn ngành viết tắt là gì?", a: "SOV", acceptedAnswers: ["SOV", "Share of Voice"] },
  { subject: "Marketing", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Chỉ số đo lường tỷ lệ phần trăm chi tiêu của một khách hàng trong một ngành hàng dành cho thương hiệu của ta gọi là gì?", a: "Share of Wallet", acceptedAnswers: ["Share of Wallet", "Thị phần ví tiền"] },
  { subject: "Marketing", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Hoạt động tiếp thị có trách nhiệm hướng tới môi trường và phát triển bền vững thường gọi là marketing gì?", a: "Marketing xanh", acceptedAnswers: ["Marketing xanh", "Green Marketing"] },
  { subject: "Marketing", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Hành vi doanh nghiệp thổi phồng hoặc giả tạo thông điệp thân thiện môi trường để đánh lừa người tiêu dùng gọi là gì?", a: "Greenwashing", acceptedAnswers: ["Greenwashing", "Tẩy xanh"] },
  { subject: "Marketing", kdZone: "SOCIAL_SCI", vdZone: "HBC", q: "Chỉ số đo lường tổng số người duy nhất nhìn thấy một bài đăng hoặc quảng cáo ít nhất một lần gọi là gì?", a: "Reach", acceptedAnswers: ["Reach", "Lượt tiếp cận"] },
  { subject: "Marketing", kdZone: "SOCIAL_SCI", vdZone: "HBC", q: "Tổng số lần quảng cáo được hiển thị trên màn hình (kể cả lặp lại trên cùng một người) gọi là gì?", a: "Impressions", acceptedAnswers: ["Impressions", "Lượt hiển thị"] },
  { subject: "Marketing", kdZone: "SOCIAL_SCI", vdZone: "HBC", q: "Tỷ số giữa tổng lượt hiển thị (Impressions) và số người tiếp cận duy nhất (Reach) cho biết chỉ số nào?", a: "Tần suất hiển thị", acceptedAnswers: ["Tần suất hiển thị", "Frequency"] },
  { subject: "Marketing", kdZone: "SOCIAL_SCI", vdZone: "HBC", q: "Chương trình tích điểm đổi quà nhằm khuyến khích khách hàng quay lại mua nhiều lần gọi là chương trình gì?", a: "Loyalty Program", acceptedAnswers: ["Loyalty Program", "Khách hàng thân thiết"] },
  { subject: "Marketing", kdZone: "SOCIAL_SCI", vdZone: "HBC", q: "Trong ngành bán lẻ, siêu thị và đại siêu thị là kênh MT, còn các tiệm tạp hóa nhỏ lẻ là kênh nào?", a: "GT" },
  { subject: "Marketing", kdZone: "SOCIAL_SCI", vdZone: "HBC", q: "Kênh bán hàng phục vụ khách sạn, nhà hàng và quán cà phê thường được viết tắt bằng 6 chữ cái nào?", a: "HORECA" },
  { subject: "Marketing", kdZone: "SOCIAL_SCI", vdZone: "HBC", q: "Sự kiện bán hàng trực tuyến kết hợp phát sóng trực tiếp tương tác thời gian thực gọi là gì?", a: "Livestream Commerce", acceptedAnswers: ["Livestream Commerce", "Shoppertainment", "Livestream bán hàng"] },

  // --- Hành vi Người tiêu dùng, Kinh tế học & Ngoại thương / MRC FTU (169..240) ---
  { subject: "Hành vi", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Thiên kiến nhận thức khiến người tiêu dùng dựa quá nhiều vào mức giá đầu tiên họ nhìn thấy để đánh giá đắt rẻ gọi là hiệu ứng gì?", a: "Hiệu ứng mỏ neo", acceptedAnswers: ["Hiệu ứng mỏ neo", "Anchoring Effect"] },
  { subject: "Hành vi", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Thiên kiến tâm lý khiến con người có xu hướng chọn theo số đông khi chưa chắc chắn về sản phẩm gọi là gì?", a: "Hiệu ứng đám đông", acceptedAnswers: ["Hiệu ứng đám đông", "Bandwagon Effect", "Bằng chứng xã hội"] },
  { subject: "Hành vi", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Cảm giác băn khoăn, hối tiếc xuất hiện sau khi khách hàng vừa mua một món đồ giá trị cao gọi là gì?", a: "Bất hòa nhận thức", acceptedAnswers: ["Bất hòa nhận thức", "Cognitive Dissonance", "Buyer's Remorse"] },
  { subject: "Hành vi", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Thuyết Triển vọng (Prospect Theory) chứng minh con người sợ mất mát mạnh hơn thích được lợi do Daniel Kahneman và ai đề xuất?", a: "Amos Tversky" },
  { subject: "Hành vi", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Trong cuốn 'Tư duy nhanh và chậm' của Daniel Kahneman, hệ thống tư duy tự động, bản năng và nhanh chóng gọi là Hệ thống mấy?", a: "Hệ thống 1" },
  { subject: "Hành vi", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Hiệu ứng tâm lý khi một ưu điểm nổi bật của thương hiệu làm khách hàng tự động đánh giá tốt các khía cạnh khác gọi là hiệu ứng gì?", a: "Hiệu ứng hào quang", acceptedAnswers: ["Hiệu ứng hào quang", "Halo Effect"] },
  { subject: "Hành vi", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Hiệu ứng tâm lý khiến khách hàng định giá cao hơn cho sản phẩm mà họ tự tay lắp ráp (như nội thất IKEA) gọi là hiệu ứng gì?", a: "Hiệu ứng IKEA", acceptedAnswers: ["Hiệu ứng IKEA", "IKEA Effect"] },
  { subject: "Hành vi", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Tâm lý khách hàng bị choáng ngợp và bỏ mua khi có quá nhiều lựa chọn sản phẩm cùng lúc gọi là nghịch lý gì?", a: "Nghịch lý của sự lựa chọn", acceptedAnswers: ["Nghịch lý của sự lựa chọn", "Paradox of Choice", "Quá tải lựa chọn"] },
  { subject: "Hành vi", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Khái niệm 'Cú hích' thiết kế lựa chọn tinh tế giúp người dùng đưa ra quyết định tốt hơn do Richard Thaler phổ biến gọi là gì?", a: "Nudge", acceptedAnswers: ["Nudge", "Cú hích"] },
  { subject: "Hành vi", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Hành vi khách hàng tra cứu thông tin kỹ trên mạng trước rồi mới ra cửa hàng vật lý mua gọi là gì?", a: "Webrooming", acceptedAnswers: ["Webrooming", "ROPO"] },
  { subject: "Hành vi", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Trong tháp nhu cầu Maslow, bậc nhu cầu cao nhất ở đỉnh tháp là nhu cầu gì?", a: "Tự khẳng định bản thân", acceptedAnswers: ["Tự khẳng định bản thân", "Self-actualization", "Thể hiện bản thân"] },
  { subject: "Hành vi", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Hành vi mua hàng bộc phát ngay tại quầy thu ngân mà không có kế hoạch từ trước gọi là mua hàng gì?", a: "Mua hàng ngẫu hứng", acceptedAnswers: ["Mua hàng ngẫu hứng", "Impulse Buying"] },
  { subject: "Hành vi", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Thế hệ trẻ sinh từ khoảng năm 2010 đến 2024 kế tiếp ngay sau Gen Z được gọi là thế hệ nào?", a: "Gen Alpha", acceptedAnswers: ["Gen Alpha", "Alpha"] },
  { subject: "Hành vi", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Thế hệ sinh từ khoảng năm 1981 đến 1996, đứng ngay trước Gen Z, được gọi là thế hệ nào?", a: "Gen Y", acceptedAnswers: ["Gen Y", "Millennials"] },
  { subject: "Hành vi", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Xu hướng người tiêu dùng sẵn sàng mua hàng xa xỉ hoặc thương hiệu nhỏ để tự thưởng bản thân trong giai đoạn kinh tế khó khăn gọi là hiệu ứng gì?", a: "Hiệu ứng son môi", acceptedAnswers: ["Hiệu ứng son môi", "Lipstick Effect"] },
  { subject: "Hành vi", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Nguyên tắc thuyết phục sử dụng giới hạn số lượng hoặc thời gian khuyến mãi (ví dụ 'Chỉ còn 3 sản phẩm') là nguyên tắc gì?", a: "Sự khan hiếm", acceptedAnswers: ["Sự khan hiếm", "Scarcity"] },
  { subject: "Hành vi", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Trong 6 nguyên tắc thuyết phục của Robert Cialdini, việc tặng mẫu dùng thử miễn phí khiến khách ngại từ chối dựa trên nguyên tắc nào?", a: "Có đi có lại", acceptedAnswers: ["Có đi có lại", "Reciprocity"] },
  { subject: "Hành vi", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Xu hướng khách hàng tiếp tục bỏ thêm tiền vào một dự án hoặc gói dịch vụ kém hiệu quả chỉ vì đã lỡ đầu tư trước đó gọi là ngụy biện gì?", a: "Chi phí chìm", acceptedAnswers: ["Chi phí chìm", "Sunk Cost Fallacy"] },
  { subject: "Kinh tế", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Chỉ số giá tiêu dùng dùng để đo lường mức độ lạm phát trong nền kinh tế viết tắt là gì?", a: "CPI" },
  { subject: "Kinh tế", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Trong kinh tế vi mô, khi giá hàng hóa tăng lên thì lượng cầu thông thường sẽ tăng hay giảm?", a: "Giảm" },
  { subject: "Kinh tế", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Điểm mà tại đó tổng doanh thu vừa bằng tổng chi phí (lợi nhuận bằng 0) gọi là điểm gì?", a: "Điểm hòa vốn", acceptedAnswers: ["Điểm hòa vốn", "Break-even Point"] },
  { subject: "Kinh tế", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Chi phí không thay đổi theo sản lượng trong ngắn hạn như tiền thuê mặt bằng gọi là chi phí gì?", a: "Chi phí cố định", acceptedAnswers: ["Chi phí cố định", "Fixed Cost"] },
  { subject: "Kinh tế", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Chi phí thay đổi tỷ lệ thuận theo số lượng sản phẩm sản xuất ra như nguyên vật liệu gọi là chi phí gì?", a: "Chi phí biến đổi", acceptedAnswers: ["Chi phí biến đổi", "Variable Cost"] },
  { subject: "Kinh tế", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Chi phí phát sinh thêm khi sản xuất thêm đúng một đơn vị sản phẩm gọi là chi phí gì?", a: "Chi phí cận biên", acceptedAnswers: ["Chi phí cận biên", "Marginal Cost"] },
  { subject: "Kinh tế", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Lợi thế giảm chi phí đơn vị khi doanh nghiệp mở rộng quy mô sản xuất lớn hơn gọi là tính kinh tế theo gì?", a: "Theo quy mô", acceptedAnswers: ["Theo quy mô", "Economies of Scale"] },
  { subject: "Kinh tế", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Giá trị của phương án tốt nhất bị bỏ qua khi ta đưa ra một quyết định kinh tế gọi là chi phí gì?", a: "Chi phí cơ hội", acceptedAnswers: ["Chi phí cơ hội", "Opportunity Cost"] },
  { subject: "Kinh tế", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Cấu trúc thị trường chỉ có duy nhất một nhà cung cấp chi phối hoàn toàn gọi là gì?", a: "Độc quyền", acceptedAnswers: ["Độc quyền", "Monopoly"] },
  { subject: "Kinh tế", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Cấu trúc thị trường bị chi phối bởi một vài doanh nghiệp lớn (như ngành viễn thông hoặc hàng không) gọi là gì?", a: "Độc quyền nhóm", acceptedAnswers: ["Độc quyền nhóm", "Oligopoly"] },
  { subject: "Kinh tế", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Quy tắc 80/20 phát biểu rằng khoảng 80% doanh thu thường đến từ 20% khách hàng cốt lõi mang tên nhà kinh tế nào?", a: "Vilfredo Pareto", acceptedAnswers: ["Vilfredo Pareto", "Pareto"] },
  { subject: "Kinh tế", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Chỉ số nhà quản trị mua hàng đo lường sức khỏe ngành sản xuất hàng tháng viết tắt là gì?", a: "PMI" },
  { subject: "Kinh tế", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Nguồn vốn đầu tư trực tiếp nước ngoài vào một quốc gia viết tắt bằng 3 chữ cái nào?", a: "FDI" },
  { subject: "Kinh tế", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Hiệp định thương mại tự do giữa các quốc gia thường được viết tắt bằng 3 chữ cái nào?", a: "FTA" },
  { subject: "Kinh tế", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Bộ tiêu chuẩn đánh giá phát triển bền vững của doanh nghiệp gồm Môi trường, Xã hội và Quản trị viết tắt là gì?", a: "ESG" },
  { subject: "Kinh tế", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Các doanh nghiệp vừa và nhỏ — lực lượng chiếm hơn 95% số doanh nghiệp tại Việt Nam — viết tắt là gì?", a: "SME", acceptedAnswers: ["SME", "SMEs"] },
  { subject: "Kinh tế", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Mô hình kinh doanh cung cấp phần mềm dưới dạng dịch vụ thuê bao đám mây viết tắt là gì?", a: "SaaS" },
  { subject: "Kinh tế", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Phiên bản sản phẩm khả dụng tối thiểu dùng để thử nghiệm nhanh phản ứng thị trường của startup viết tắt là gì?", a: "MVP" },
  { subject: "Kinh tế", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Trạng thái khi sản phẩm của một startup thực sự đáp ứng tốt nhu cầu của một thị trường đủ lớn gọi tắt là gì?", a: "PMF", acceptedAnswers: ["PMF", "Product-Market Fit"] },
  { subject: "Kinh tế", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Công ty khởi nghiệp công nghệ tư nhân đạt mức định giá từ 1 tỷ USD trở lên được gọi bằng hình ảnh linh vật nào?", a: "Kỳ lân", acceptedAnswers: ["Kỳ lân", "Unicorn"] },
  { subject: "MRC FTU", kdZone: "SOCIAL_SCI", vdZone: "HBC", q: "Trường Đại học Ngoại thương (FTU) có trụ sở chính nằm trên con phố nào của quận Đống Đa, Hà Nội?", a: "Chùa Láng", acceptedAnswers: ["Chùa Láng", "91 Chùa Láng"] },
  { subject: "MRC FTU", kdZone: "SOCIAL_SCI", vdZone: "HBC", q: "Trường Đại học Ngoại thương được thành lập vào năm nào?", a: "1960" },
  { subject: "MRC FTU", kdZone: "SOCIAL_SCI", vdZone: "HBC", q: "Tên tiếng Anh đầy đủ của CLB Nhà nghiên cứu Thị trường ĐH Ngoại thương (MRC) là gì?", a: "Marketing Research Club" },
  { subject: "MRC FTU", kdZone: "SOCIAL_SCI", vdZone: "HBC", q: "Cuộc thi chuyên môn giải case study nghiên cứu thị trường thường niên nổi bật do MRC FTU tổ chức mang tên gì?", a: "The Researchist", acceptedAnswers: ["The Researchist", "Researchist"] },
  { subject: "MRC FTU", kdZone: "SOCIAL_SCI", vdZone: "HBC", q: "Phương châm cốt lõi của nghiên cứu thị trường là ra quyết định dựa trên dữ liệu, trong tiếng Anh gọi là gì?", a: "Data-driven", acceptedAnswers: ["Data-driven", "Data-driven decision making"] },
  { subject: "MRC FTU", kdZone: "SOCIAL_SCI", vdZone: "HBC", q: "Trong một dự án nghiên cứu thị trường sinh viên, bước đi phát phiếu hoặc phỏng vấn ngoài thực tế gọi là giai đoạn gì?", a: "Fieldwork", acceptedAnswers: ["Fieldwork", "Thực địa"] },
  { subject: "Tiếng Anh", kdZone: "FOREIGN_LANG", vdZone: "HBC", q: "Trong tiếng Anh chuyên ngành Marketing, thuật ngữ 'Word of Mouth' (WOM) có nghĩa là tiếp thị gì?", a: "Tiếp thị truyền miệng" },
  { subject: "Tiếng Anh", kdZone: "FOREIGN_LANG", vdZone: "HBC", q: "Trong nghiên cứu thị trường, cụm từ 'Sample Size' có nghĩa tiếng Việt là gì?", a: "Cỡ mẫu", acceptedAnswers: ["Cỡ mẫu", "Kích thước mẫu"] },
  { subject: "Tiếng Anh", kdZone: "FOREIGN_LANG", vdZone: "HBC", q: "Trong kinh doanh, cụm từ 'Market Share' có nghĩa tiếng Việt là gì?", a: "Thị phần" },
  { subject: "Tiếng Anh", kdZone: "FOREIGN_LANG", vdZone: "HBC", q: "Trong phân tích tài chính, cụm từ 'Gross Margin' có nghĩa tiếng Việt là gì?", a: "Biên lợi nhuận gộp" },
  { subject: "Tiếng Anh", kdZone: "FOREIGN_LANG", vdZone: "HBC", q: "Trong khảo sát, cụm từ 'Margin of Error' có nghĩa tiếng Việt là gì?", a: "Biên độ sai số", acceptedAnswers: ["Biên độ sai số", "Sai số chọn mẫu"] },
  { subject: "Tiếng Anh", kdZone: "FOREIGN_LANG", vdZone: "HBC", q: "Trong thương mại điện tử, thuật ngữ 'Cart Abandonment' mô tả hành động nào của khách hàng?", a: "Bỏ giỏ hàng", acceptedAnswers: ["Bỏ giỏ hàng", "Bỏ quên giỏ hàng"] },
  { subject: "Tiếng Anh", kdZone: "FOREIGN_LANG", vdZone: "HBC", q: "Trong nghiên cứu trải nghiệm người dùng, hai chữ cái UX là viết tắt của cụm từ tiếng Anh nào?", a: "User Experience" },
  { subject: "Tiếng Anh", kdZone: "FOREIGN_LANG", vdZone: "HBC", q: "Trong thiết kế sản phẩm số, hai chữ cái UI là viết tắt của cụm từ tiếng Anh nào?", a: "User Interface" },
  { subject: "Tiếng Anh", kdZone: "FOREIGN_LANG", vdZone: "HBC", q: "Ba chữ cái KPI trong quản trị hiệu suất là viết tắt của cụm từ tiếng Anh nào?", a: "Key Performance Indicator" },
  { subject: "Tiếng Anh", kdZone: "FOREIGN_LANG", vdZone: "HBC", q: "Phương pháp quản trị mục tiêu và kết quả then chốt phổ biến tại Google viết tắt là gì?", a: "OKR" },
  { subject: "Tiếng Anh", kdZone: "FOREIGN_LANG", vdZone: "HBC", q: "Trong thuyết trình kết quả nghiên cứu, thuật ngữ 'Storytelling with Data' nhấn mạnh kỹ năng gì?", a: "Kể chuyện bằng dữ liệu" },
  { subject: "Tiếng Anh", kdZone: "FOREIGN_LANG", vdZone: "HBC", q: "Trong phân tích cạnh tranh, cụm từ 'Benchmarking' có nghĩa là hoạt động gì?", a: "So sánh đối chuẩn", acceptedAnswers: ["So sánh đối chuẩn", "Đối chuẩn"] },
  { subject: "Nghệ thuật", kdZone: "ARTS_SPORTS", vdZone: "HBC", q: "Màu sắc nào thường được các thương hiệu đồ ăn nhanh như McDonald's, KFC sử dụng để kích thích vị giác và cảm giác năng động?", a: "Màu đỏ", acceptedAnswers: ["Màu đỏ", "Đỏ và vàng", "Đỏ"] },
  { subject: "Nghệ thuật", kdZone: "ARTS_SPORTS", vdZone: "HBC", q: "Màu sắc nào được các ngân hàng và hãng công nghệ ưu tiên nhất vì gợi cảm giác tin cậy, chuyên nghiệp?", a: "Màu xanh dương", acceptedAnswers: ["Màu xanh dương", "Xanh dương"] },
  { subject: "Nghệ thuật", kdZone: "ARTS_SPORTS", vdZone: "HBC", q: "Tỷ lệ vàng thẩm mỹ thường được áp dụng trong thiết kế logo và bố cục quảng cáo có giá trị xấp xỉ bao nhiêu?", a: "1,618" },
  { subject: "Nghệ thuật", kdZone: "ARTS_SPORTS", vdZone: "HBC", q: "Giải thưởng sáng tạo quảng cáo danh giá nhất thế giới tổ chức hàng năm tại Pháp mang tên gì?", a: "Cannes Lions" },
  { subject: "Thể thao", kdZone: "ARTS_SPORTS", vdZone: "HBC", q: "Trận chung kết bóng bầu dục Mỹ nổi tiếng có mức giá quảng cáo TV 30 giây đắt nhất hành tinh mang tên gì?", a: "Super Bowl" },
  { subject: "Khoa học", kdZone: "NATURAL_SCI", vdZone: "KHTN", q: "Trong tiếp thị thần kinh (Neuromarketing), kỹ thuật đo điện não đồ để ghi nhận phản ứng cảm xúc với quảng cáo viết tắt là gì?", a: "EEG" },
  { subject: "Khoa học", kdZone: "NATURAL_SCI", vdZone: "KHTN", q: "Kỹ thuật chụp cộng hưởng từ chức năng dùng nghiên cứu vùng não kích hoạt khi khách hàng nhìn thấy thương hiệu viết tắt là gì?", a: "fMRI" },
  { subject: "Khoa học", kdZone: "NATURAL_SCI", vdZone: "KHTN", q: "Chất dẫn truyền thần kinh tạo cảm giác hưng phấn khi người dùng nhận được thông báo hoặc ưu đãi bất ngờ là gì?", a: "Dopamine" },
  { subject: "Khoa học", kdZone: "NATURAL_SCI", vdZone: "KHTN", q: "Trí tuệ nhân tạo tạo sinh có khả năng tạo văn bản, hình ảnh, kịch bản khảo sát viết tắt bằng tiếng Anh là gì?", a: "GenAI", acceptedAnswers: ["GenAI", "Generative AI"] },
  { subject: "Khoa học", kdZone: "NATURAL_SCI", vdZone: "KHTN", q: "Mô hình ngôn ngữ lớn dùng để phân tích hàng triệu bình luận khách hàng tự động viết tắt là gì?", a: "LLM" },
  { subject: "Khoa học", kdZone: "NATURAL_SCI", vdZone: "KHTN", q: "Kỹ thuật xử lý ngôn ngữ tự nhiên phân loại bình luận khách hàng thành Tích cực, Trung tính hay Tiêu cực gọi là gì?", a: "Sentiment Analysis", acceptedAnswers: ["Sentiment Analysis", "Phân tích cảm xúc"] },
  { subject: "Khoa học", kdZone: "NATURAL_SCI", vdZone: "KHTN", q: "Nhánh trí tuệ nhân tạo cho phép máy tính hiểu và trích xuất ý nghĩa từ văn bản tiếng người viết tắt là gì?", a: "NLP" },
  { subject: "Hiểu biết chung", kdZone: "GENERAL", vdZone: "HBC", q: "Bộ luật bảo vệ quyền riêng tư dữ liệu nổi tiếng nghiêm ngặt nhất của Liên minh châu Âu có hiệu lực năm 2018 viết tắt là gì?", a: "GDPR" },
  { subject: "Hiểu biết chung", kdZone: "GENERAL", vdZone: "HBC", q: "Tại Việt Nam, cơ quan nhà nước chính thức công bố số liệu tổng điều tra dân số, GDP và CPI hàng quý là cơ quan nào?", a: "Tổng cục Thống kê", acceptedAnswers: ["Tổng cục Thống kê", "GSO"] },
  { subject: "Hiểu biết chung", kdZone: "GENERAL", vdZone: "HBC", q: "Ngày Lễ Độc thân 11/11 trở thành siêu sự kiện mua sắm thương mại điện tử lớn nhất thế giới do tập đoàn nào khởi xướng?", a: "Alibaba" },
  { subject: "Hiểu biết chung", kdZone: "GENERAL", vdZone: "HBC", q: "Thứ Sáu ngay sau Lễ Tạ ơn tại Mỹ nổi tiếng toàn cầu với làn sóng giảm giá mua sắm lớn nhất năm gọi là gì?", a: "Black Friday" },

  // --- Mở rộng thêm 48 câu Khởi Động phủ đủ >= 360 câu (241..288) ---
  { subject: "Thương mại điện tử", kdZone: "SOCIAL_SCI", vdZone: "HBC", q: "Phí người bán trả cho sàn thương mại điện tử khi đơn hàng giao thành công gọi là phí gì?", a: "Phí hoa hồng", acceptedAnswers: ["Phí hoa hồng", "Commission Fee"] },
  { subject: "Thương mại điện tử", kdZone: "SOCIAL_SCI", vdZone: "HBC", q: "Hình thức thanh toán tiền mặt ngay khi nhận hàng rất phổ biến tại Việt Nam viết tắt là gì?", a: "COD" },
  { subject: "Thương mại điện tử", kdZone: "SOCIAL_SCI", vdZone: "HBC", q: "Chương trình giảm giá chớp nhoáng trong khung giờ giới hạn trên sàn TMĐT gọi là gì?", a: "Flash Sale" },
  { subject: "Thương mại điện tử", kdZone: "SOCIAL_SCI", vdZone: "HBC", q: "Mô hình kinh doanh không cần giữ hàng tồn kho mà chuyển thẳng đơn hàng từ nhà cung cấp đến khách gọi là gì?", a: "Dropshipping" },
  { subject: "Thương mại điện tử", kdZone: "SOCIAL_SCI", vdZone: "HBC", q: "Gian hàng chính hãng được xác thực trực tiếp bởi thương hiệu trên Shopee gọi là gì?", a: "Shopee Mall" },
  { subject: "Thương mại điện tử", kdZone: "SOCIAL_SCI", vdZone: "HBC", q: "Mạng lưới giao hàng chặng cuối đưa đơn hàng từ kho khu vực tới tận tay người mua gọi là gì?", a: "Last-mile Delivery", acceptedAnswers: ["Last-mile Delivery", "Giao hàng chặng cuối"] },
  { subject: "Nghiên cứu TT", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Phương pháp thu thập ý kiến chuyên gia qua nhiều vòng ẩn danh để đạt đồng thuận dự báo xu hướng gọi là phương pháp gì?", a: "Phương pháp Delphi", acceptedAnswers: ["Phương pháp Delphi", "Delphi"] },
  { subject: "Nghiên cứu TT", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Trong nghiên cứu hành trình khách hàng, sơ đồ trực quan hóa từng bước tương tác và cảm xúc khách hàng gọi là gì?", a: "Customer Journey Map", acceptedAnswers: ["Customer Journey Map", "Bản đồ hành trình khách hàng"] },
  { subject: "Nghiên cứu TT", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Khoảng trống trên thị trường nơi nhu cầu khách hàng chưa được bất kỳ sản phẩm nào đáp ứng tốt gọi là gì?", a: "Market Gap", acceptedAnswers: ["Market Gap", "Khoảng trống thị trường"] },
  { subject: "Nghiên cứu TT", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Phân khúc thị trường nhỏ nhưng có nhu cầu chuyên biệt rõ rệt và ít đối thủ lớn cạnh tranh gọi là thị trường gì?", a: "Thị trường ngách", acceptedAnswers: ["Thị trường ngách", "Niche Market"] },
  { subject: "Nghiên cứu TT", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Tình trạng các doanh nghiệp liên tục giảm giá để tranh giành khách trong một ngành hàng bão hòa gọi là gì?", a: "Cuộc chiến giá", acceptedAnswers: ["Cuộc chiến giá", "Price War"] },
  { subject: "Nghiên cứu TT", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Nhóm khách hàng tiên phong trải nghiệm sản phẩm công nghệ mới ngay sau nhóm Người tiên phong (chiếm ~13,5%) gọi là gì?", a: "Early Adopters", acceptedAnswers: ["Early Adopters", "Người chấp nhận sớm"] },
  { subject: "Thống kê", kdZone: "MATH_IT", vdZone: "KHTN", q: "Nếu phương sai của một tập dữ liệu là 49 thì độ lệch chuẩn của tập dữ liệu đó bằng bao nhiêu?", a: "7" },
  { subject: "Thống kê", kdZone: "MATH_IT", vdZone: "KHTN", q: "Trong một cuộc khảo sát 250 người, có 50 người chọn thương hiệu A. Tỷ lệ chọn thương hiệu A là bao nhiêu phần trăm?", a: "20%" },
  { subject: "Thống kê", kdZone: "MATH_IT", vdZone: "KHTN", q: "Giá trị kỳ vọng của một lần tung xúc xắc cân đối 6 mặt là bao nhiêu?", a: "3,5" },
  { subject: "Thống kê", kdZone: "MATH_IT", vdZone: "KHTN", q: "Xác suất để hai lần tung đồng xu cân đối liên tiếp đều ra mặt ngửa là bao nhiêu phần trăm?", a: "25%" },
  { subject: "Thống kê", kdZone: "MATH_IT", vdZone: "KHTN", q: "Nếu doanh số năm ngoái là 80 tỷ và năm nay tăng 15%, doanh số năm nay là bao nhiêu tỷ đồng?", a: "92 tỷ đồng", acceptedAnswers: ["92 tỷ đồng", "92"] },
  { subject: "Thống kê", kdZone: "MATH_IT", vdZone: "KHTN", q: "Giá trị nằm giữa phân vị 50% (Q2) của một tập dữ liệu trùng với đại lượng thống kê nào?", a: "Trung vị", acceptedAnswers: ["Trung vị", "Median"] },
  { subject: "Thống kê", kdZone: "MATH_IT", vdZone: "KHTN", q: "Chỉ số đo mức độ chính xác của các dự đoán dương tính trong ma trận nhầm lẫn (TP / (TP + FP)) gọi là gì?", a: "Precision" },
  { subject: "Thống kê", kdZone: "MATH_IT", vdZone: "KHTN", q: "Trung bình điều hòa giữa Precision và Recall trong đánh giá mô hình phân loại gọi là điểm gì?", a: "F1-score", acceptedAnswers: ["F1-score", "F1"] },
  { subject: "Dữ liệu", kdZone: "MATH_IT", vdZone: "KHTN", q: "Loại cơ sở dữ liệu phi quan hệ lưu trữ dữ liệu linh hoạt dạng tài liệu như MongoDB gọi chung là gì?", a: "NoSQL" },
  { subject: "Dữ liệu", kdZone: "MATH_IT", vdZone: "KHTN", q: "Trong SQL, loại phép nối giữ lại toàn bộ bản ghi của bảng bên trái dù bảng bên phải không có dữ liệu khớp gọi là gì?", a: "LEFT JOIN" },
  { subject: "Dữ liệu", kdZone: "MATH_IT", vdZone: "KHTN", q: "Trong phân tích dữ liệu, việc kết hợp nhiều bảng dựa trên khóa chung (ID khách hàng) gọi là thao tác gì?", a: "Join", acceptedAnswers: ["Join", "Nối bảng", "Merge"] },
  { subject: "Dữ liệu", kdZone: "MATH_IT", vdZone: "KHTN", q: "Kỹ thuật chuẩn hóa dữ liệu đưa mọi giá trị về đoạn từ 0 đến 1 gọi là chuẩn hóa gì?", a: "Min-Max Scaling", acceptedAnswers: ["Min-Max Scaling", "Normalization"] },
  { subject: "Dữ liệu", kdZone: "MATH_IT", vdZone: "KHTN", q: "Điểm số chuẩn hóa thể hiện một giá trị cách trung bình bao nhiêu lần độ lệch chuẩn gọi là gì?", a: "Z-score" },
  { subject: "Dữ liệu", kdZone: "MATH_IT", vdZone: "KHTN", q: "Trong chuỗi thời gian (Time Series), sự biến động lặp lại đều đặn theo mùa vụ lễ Tết hàng năm gọi là yếu tố gì?", a: "Tính mùa vụ", acceptedAnswers: ["Tính mùa vụ", "Seasonality"] },
  { subject: "Marketing", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Trong mô hình 4E thay thế 4P thời đại số, yếu tố thay cho Product là gì?", a: "Experience", acceptedAnswers: ["Experience", "Trải nghiệm"] },
  { subject: "Marketing", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Mô hình phân tích chuỗi giá trị doanh nghiệp chia thành hoạt động chính và hoạt động hỗ trợ do ai đề xuất?", a: "Michael Porter" },
  { subject: "Marketing", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Định vị giá trị cốt lõi mà sản phẩm hứa hẹn mang lại cho khách hàng mục tiêu gọi là gì?", a: "Value Proposition", acceptedAnswers: ["Value Proposition", "Tuyên ngôn giá trị"] },
  { subject: "Marketing", kdZone: "SOCIAL_SCI", vdZone: "HBC", q: "Công cụ thiết kế mô hình kinh doanh trên một trang giấy gồm 9 khối của Osterwalder gọi là gì?", a: "Business Model Canvas" },
  { subject: "Marketing", kdZone: "SOCIAL_SCI", vdZone: "HBC", q: "Thước đo tỷ lệ người mở email trên tổng số email gửi thành công trong Email Marketing gọi là gì?", a: "Open Rate", acceptedAnswers: ["Open Rate", "Tỷ lệ mở"] },
  { subject: "Marketing", kdZone: "SOCIAL_SCI", vdZone: "HBC", q: "Hình thức quảng cáo tự nhiên hòa quyện theo định dạng nội dung của trang báo hoặc mạng xã hội gọi là gì?", a: "Native Advertising", acceptedAnswers: ["Native Advertising", "Quảng cáo tự nhiên"] },
  { subject: "Marketing", kdZone: "SOCIAL_SCI", vdZone: "HBC", q: "Việc đưa sản phẩm xuất hiện khéo léo trong phim ảnh hoặc MV ca nhạc gọi là kỹ thuật gì?", a: "Product Placement" },
  { subject: "Marketing", kdZone: "SOCIAL_SCI", vdZone: "HBC", q: "Chiến dịch quảng cáo gây tranh cãi hoặc bất ngờ lan truyền tự nhiên mạnh mẽ trên mạng xã hội gọi là gì?", a: "Viral Marketing" },
  { subject: "Marketing", kdZone: "SOCIAL_SCI", vdZone: "HBC", q: "Người nổi tiếng hoặc nhân vật có sức ảnh hưởng được thuê đại diện hình ảnh chính thức cho thương hiệu gọi là gì?", a: "Đại sứ thương hiệu", acceptedAnswers: ["Đại sứ thương hiệu", "Brand Ambassador"] },
  { subject: "Marketing", kdZone: "SOCIAL_SCI", vdZone: "HBC", q: "Tập hợp các dấu hiệu nhận biết phi ngôn ngữ như nhạc hiệu, linh vật, màu sắc đặc trưng của thương hiệu gọi là gì?", a: "Tài sản thương hiệu đặc trưng", acceptedAnswers: ["Tài sản thương hiệu đặc trưng", "Distinctive Brand Assets"] },
  { subject: "Kinh tế", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Tỷ lệ khách hàng quay lại mua hàng lần thứ hai trở lên trên tổng số khách hàng gọi là gì?", a: "Repeat Purchase Rate", acceptedAnswers: ["Repeat Purchase Rate", "Tỷ lệ mua lại"] },
  { subject: "Kinh tế", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Trong kinh doanh bán lẻ, số vòng quay hàng tồn kho trong một năm phản ánh điều gì?", a: "Tốc độ tiêu thụ hàng hóa", acceptedAnswers: ["Tốc độ tiêu thụ hàng hóa", "Hiệu quả quản trị tồn kho"] },
  { subject: "Kinh tế", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Thuật ngữ chỉ tập khách hàng mang lại lợi nhuận cao nhất và gắn bó lâu dài nhất cho thương hiệu là gì?", a: "Khách hàng cốt lõi", acceptedAnswers: ["Khách hàng cốt lõi", "Core Customers"] },
  { subject: "Kinh tế", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Mô hình doanh thu thu phí định kỳ hàng tháng hoặc hàng năm như Netflix, Spotify gọi là mô hình gì?", a: "Subscription", acceptedAnswers: ["Subscription", "Thuê bao định kỳ"] },
  { subject: "Kinh tế", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Chỉ số đo lường tổng doanh thu định kỳ hàng tháng của doanh nghiệp SaaS viết tắt là gì?", a: "MRR" },
  { subject: "Kinh tế", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Chỉ số đo lường tổng doanh thu định kỳ hàng năm của doanh nghiệp SaaS viết tắt là gì?", a: "ARR" },
  { subject: "Hiểu biết chung", kdZone: "GENERAL", vdZone: "HBC", q: "Mạng xã hội nghề nghiệp lớn nhất thế giới phục vụ tuyển dụng và marketing B2B hiện thuộc Microsoft là gì?", a: "LinkedIn" },
  { subject: "Hiểu biết chung", kdZone: "GENERAL", vdZone: "HBC", q: "Nền tảng nhắn tin phổ biến nhất tại Việt Nam với hơn 75 triệu người dùng thường xuyên là gì?", a: "Zalo" },
  { subject: "Hiểu biết chung", kdZone: "GENERAL", vdZone: "HBC", q: "Siêu ứng dụng gọi xe và giao đồ ăn hàng đầu Đông Nam Á có trụ sở tại Singapore là gì?", a: "Grab" },
  { subject: "Hiểu biết chung", kdZone: "GENERAL", vdZone: "HBC", q: "Tập đoàn bán lẻ Hàn Quốc sở hữu chuỗi siêu thị lớn tại Việt Nam trùng tên với tòa nhà 65 tầng ở Hà Nội là gì?", a: "Lotte" },
  { subject: "Hiểu biết chung", kdZone: "GENERAL", vdZone: "HBC", q: "Chuỗi cửa hàng tiện lợi Nhật Bản nổi tiếng với khẩu hiệu mở cửa 24/7 và món cơm nắm Onigiri là gì?", a: "7-Eleven", acceptedAnswers: ["7-Eleven", "FamilyMart"] },
  { subject: "Hiểu biết chung", kdZone: "GENERAL", vdZone: "HBC", q: "Thành phố nào của Việt Nam là trung tâm kinh tế và tiêu dùng lớn nhất cả nước xét theo tổng mức bán lẻ?", a: "Thành phố Hồ Chí Minh", acceptedAnswers: ["Thành phố Hồ Chí Minh", "TP.HCM", "Sài Gòn"] },
  // --- Thí điểm câu hỏi kèm Ảnh & Âm thanh (xác suất nhẹ ~2–4% trong kho Khởi Động, có câu điền ô trống âm thanh) ---
  {
    subject: "Âm thanh",
    kdZone: "ARTS_SPORTS",
    vdZone: "HBC",
    q: "Nghe đoạn tín hiệu Morse sau và cho biết đây là mã cấp cứu quốc tế gồm 3 chữ cái nào?",
    a: "SOS",
    acceptedAnswers: ["SOS", "S O S"],
    media: "/olympia/presets/mrc_ftu/audio/kd_audio_morse_sos.mp3",
    mediaType: "audio",
  },
  {
    subject: "Âm thanh",
    kdZone: "ARTS_SPORTS",
    vdZone: "HBC",
    q: "Nghe đoạn nhạc hiệu đã cắt một nhịp thay bằng tiếng bíp ô trống: âm hiệu quen thuộc này thuộc vòng thi ... của Đường lên đỉnh Olympia?",
    a: "Khởi động",
    acceptedAnswers: ["Khởi động", "Khởi Động"],
    media: "/olympia/presets/mrc_ftu/audio/kd_audio_olympia_blank.mp3",
    mediaType: "audio",
  },
  {
    subject: "Thương hiệu",
    kdZone: "ARTS_SPORTS",
    vdZone: "HBC",
    q: "Nghe đoạn âm hiệu 4 nốt đặc trưng sau: kỹ thuật dùng giai điệu ngắn để nhận diện thương hiệu trong Marketing gọi là nhận diện bằng gì?",
    a: "Âm thanh",
    acceptedAnswers: ["Âm thanh", "Sonic Branding", "Nhận diện âm thanh", "Audio Branding"],
    media: "/olympia/presets/mrc_ftu/audio/kd_audio_sonic_jingle.mp3",
    mediaType: "audio",
  },
  {
    subject: "Dữ liệu",
    kdZone: "MATH_IT",
    vdZone: "KHTN",
    q: "Quan sát hình dãy số sau và cho biết số thích hợp điền vào dấu '?' là bao nhiêu?",
    a: "191",
    acceptedAnswers: ["191"],
    media: "/olympia/tangtoc_v2/mrc_m1.png",
    mediaType: "image",
  },
  {
    subject: "Thị trường",
    kdZone: "SOCIAL_SCI",
    vdZone: "HBC",
    q: "Quan sát hình minh họa các biểu tượng tăng trưởng, quả địa cầu và xe đẩy siêu thị: bức ảnh đại diện cho hoạt động kinh tế cốt lõi nào?",
    a: "Thương mại",
    acceptedAnswers: ["Thương mại", "Thị trường", "Mua sắm", "Bán lẻ"],
    media: "/olympia/presets/mrc_ftu/vcnv_mystery.png",
    mediaType: "image",
  },
];

/** 3 additional full VCNV sets (Tuần 2, Tuần 3, Tháng 1) — đa dạng hàng ngang số, tính toán, chữ cái/viết tắt và KHÔNG gợi nhắc trực tiếp từ khóa CNV. */
export const MRC_EXTRA_VCNV_SETS: VcnvSetDef[] = [
  {
    id: "mrc_vcnv_w2_khach_hang",
    title: "Tuần 2 · KHÁCH HÀNG",
    mysteryImage: "/olympia/presets/mrc_ftu/vcnv_mystery.png",
    pieceDescriptions: [
      "phần trên khung xanh với biểu đồ đường tăng trưởng nối các điểm chạm dữ liệu",
      "biểu tượng địa cầu kết nối mạng lưới người tiêu dùng toàn cầu",
      "biểu tượng chiếc xe đẩy siêu thị đại diện cho hành động mua sắm",
      "nhóm cột thống kê hành vi tăng dần từ trái sang phải",
      "vùng trung tâm giao thoa giữa biểu đồ dữ liệu và hành động mua sắm tiêu dùng",
    ],
    answer: "KHÁCH HÀNG",
    rows: [
      {
        hint: "Trong một mẫu khảo sát 400 người có đúng 25% thuộc nhóm ủng hộ tuyệt đối. Hỏi có bao nhiêu người thuộc nhóm này?",
        answer: "100",
        letterCount: 3,
        explanation: "25% của 400 người bằng 100 người.",
      },
      {
        hint: "Chỉ số do Fred Reichheld (Bain & Company) đề xuất năm 2003 để đo mức độ sẵn sàng giới thiệu trên thang 0–10 viết tắt bằng 3 chữ cái nào?",
        answer: "NPS",
        letterCount: 3,
        explanation: "NPS (Net Promoter Score) nhận giá trị từ −100 đến +100.",
      },
      {
        hint: "Hoạt động chia một tổng thể lớn thành các nhóm nhỏ có nhu cầu và đặc điểm tương đồng gọi là gì?",
        answer: "PHÂN KHÚC",
        letterCount: 8,
        explanation: "Phân khúc (Segmentation) là chữ S đầu tiên trong mô hình STP.",
      },
      {
        hint: "Tổng hòa mọi cảm nhận xuyên suốt trước, trong và sau khi sử dụng dịch vụ gọi là gì?",
        answer: "TRẢI NGHIỆM",
        letterCount: 10,
        explanation: "Trải nghiệm (Experience / CX) quyết định tỷ lệ quay lại lâu dài.",
      },
    ],
    centerQuestion: {
      subject: "Hành vi",
      q: "Trạng thái cảm xúc tích cực khi chất lượng thực tế đạt hoặc vượt quá kỳ vọng ban đầu gọi là sự gì?",
      a: "HÀI LÒNG",
    },
  },
  {
    id: "mrc_vcnv_w3_thuong_hieu",
    title: "Tuần 3 · THƯƠNG HIỆU",
    mysteryImage: "/olympia/presets/mrc_ftu/vcnv_mystery.png",
    pieceDescriptions: [
      "đường gấp khúc tăng trưởng màu vàng vươn lên biểu trưng cho giá trị tăng trưởng",
      "biểu tượng địa cầu xanh sáng thể hiện độ phủ nhận diện rộng khắp",
      "chiếc xe đẩy mua hàng viền vàng thể hiện quyết định chọn mua tại điểm bán",
      "dãy cột biểu đồ tăng dần thể hiện mức độ nhận biết và thị phần",
      "trung tâm liên kết dữ liệu nhận diện toàn cầu với hành vi chọn mua của người dùng",
    ],
    answer: "THƯƠNG HIỆU",
    rows: [
      {
        hint: "Mô hình kinh điển do Jerome McCarthy đề xuất năm 1960 gồm Sản phẩm, Giá, Kênh phân phối và Xúc tiến viết tắt bằng 2 ký tự nào?",
        answer: "4P",
        letterCount: 2,
        explanation: "4P (Product, Price, Place, Promotion) là nền tảng của Marketing Mix.",
      },
      {
        hint: "Cụm 3 chữ cái viết tắt của 'Unique Selling Proposition' — điểm bán hàng khác biệt độc nhất là gì?",
        answer: "USP",
        letterCount: 3,
        explanation: "USP trả lời lý do độc nhất khiến người mua chọn sản phẩm thay vì đối thủ.",
      },
      {
        hint: "Trường Đại học Ngoại thương (FTU) được thành lập vào năm nào?",
        answer: "1960",
        letterCount: 4,
        explanation: "Trường Đại học Ngoại thương thành lập năm 1960.",
      },
      {
        hint: "Chiến lược khắc họa hình ảnh và giá trị khác biệt rõ nét vào tâm trí công chúng gọi là gì?",
        answer: "ĐỊNH VỊ",
        letterCount: 6,
        explanation: "Định vị (Positioning) là chữ P cuối trong mô hình STP.",
      },
    ],
    centerQuestion: {
      subject: "Thương hiệu",
      q: "Quả táo cắn dở của Apple hay dấu ngoặc Swoosh của Nike là ví dụ kinh điển của yếu tố trực quan nào?",
      a: "BIỂU TƯỢNG",
    },
  },
  {
    id: "mrc_vcnv_m1_chuyen_doi_so",
    title: "Tháng 1 · CHUYỂN ĐỔI SỐ",
    mysteryImage: "/olympia/presets/mrc_ftu/vcnv_mystery.png",
    pieceDescriptions: [
      "đường biểu đồ tăng trưởng số hóa vươn cao trên nền khung xanh công nghệ",
      "quả địa cầu kết nối số thể hiện không gian internet toàn cầu",
      "biểu tượng giỏ hàng thương mại điện tử đại diện cho giao dịch số",
      "các cột phân tích dữ liệu tăng dần tượng trưng cho năng lực khai thác Big Data",
      "tâm điểm giao thoa giữa hạ tầng dữ liệu toàn cầu và thương mại số hiện đại",
    ],
    answer: "CHUYỂN ĐỔI SỐ",
    rows: [
      {
        hint: "Ngôn ngữ truy vấn cơ sở dữ liệu quan hệ chuẩn dùng để trích xuất bảng dữ liệu viết tắt là gì?",
        answer: "SQL",
        letterCount: 3,
        explanation: "SQL (Structured Query Language) là công cụ nền tảng của mọi nhà phân tích dữ liệu.",
      },
      {
        hint: "Một chiến dịch quảng cáo đạt 200.000 lượt hiển thị và 5.000 lượt nhấp chuột, với tỷ lệ chuyển đổi mua là 4%. Hỏi chiến dịch thu được bao nhiêu đơn hàng?",
        answer: "200",
        letterCount: 3,
        explanation: "5.000 lượt nhấp × 4% = 200 đơn hàng.",
      },
      {
        hint: "OpenAI chính thức ra mắt công cụ ChatGPT tới công chúng toàn cầu vào tháng 11 năm nào?",
        answer: "2022",
        letterCount: 4,
        explanation: "ChatGPT ra mắt ngày 30/11/2022, tạo cú hích mạnh mẽ cho kỷ nguyên GenAI.",
      },
      {
        hint: "Chiến lược kết nối đồng bộ cửa hàng vật lý, website, ứng dụng di động và mạng xã hội gọi là bán hàng gì?",
        answer: "ĐA KÊNH",
        letterCount: 6,
        explanation: "Bán hàng đa kênh (Omnichannel) mang lại trải nghiệm liền mạch xuyên suốt.",
      },
    ],
    centerQuestion: {
      subject: "Kinh tế số",
      q: "Yếu tố nền tảng thúc đẩy làn sóng AI, điện toán đám mây và thương mại điện tử hiện đại là gì?",
      a: "CÔNG NGHỆ",
    },
  },
];

function buildVideoQ(poolId: string, rulesetId: "O14" | "O24" | "O26", qIdx: number): TangTocQuestion {
  const entry = TANG_TOC_VIDEO_POOL.find((e) => e.id === poolId);
  if (!entry) {
    throw new Error(`Missing Tang Toc video pool entry: ${poolId}`);
  }
  return videoPoolEntryToTangTocQuestion(entry, rulesetId, qIdx);
}

/**
 * 12 dedicated MRC FTU VTV-smooth video topics across 4 consecutive matches (3 Weekly + 1 Monthly):
 * - 8 distinct 30s video topics (2 per match)
 * - 4 distinct 40s video topics (1 per match, dedicated to O22–O25 Q4)
 */
export const MRC_4MATCH_VIDEO_SCHEDULE = [
  {
    match: "Tuần 1",
    video30sA: "ttv_mrc_brand_positioning",
    video30sB: "ttv_mrc_w1_consumer_insight",
    video40s: "ttv_mrc_w1_40s_marketing_funnel",
  },
  {
    match: "Tuần 2",
    video30sA: "ttv_mrc_w2_ab_testing",
    video30sB: "ttv_mrc_w2_omnichannel",
    video40s: "ttv_mrc_w2_40s_blue_ocean",
  },
  {
    match: "Tuần 3",
    video30sA: "ttv_mrc_w3_nps_loyalty",
    video30sB: "ttv_mrc_w3_social_listening",
    video40s: "ttv_mrc_w3_40s_maslow_pyramid",
  },
  {
    match: "Tháng 1",
    video30sA: "ttv_mrc_m1_big_data_rfm",
    video30sB: "ttv_mrc_m1_livestream_commerce",
    video40s: "ttv_mrc_m1_40s_behavioral_economics",
  },
] as const;

/**
 * Builds the 16-question (4 matches × 4 questions) Tăng Tốc decks for:
 * - `tangToc`    (O26–O27: 10s/20s/30s/30s → Q3 = Video 30s #1, Q4 = Video 30s #2 → 8 distinct 30s videos)
 * - `tangTocO22` (O22–O25: 10s/20s/30s/40s → Q3 = Video 30s #1, Q4 = Dedicated Video 40s → 4×30s + 4×40s)
 * - `tangTocO13` (O13–O21: 30s×4 → Q2 = Video 30s #1, Q4 = Video 30s #2 → 8 distinct 30s videos)
 */
export function buildMrc4MatchTangTocDecks(baseTangToc: TangTocQuestion[], baseTangTocO13: TangTocQuestion[]): {
  tangToc: TangTocQuestion[];
  tangTocO22: TangTocQuestion[];
  tangTocO13: TangTocQuestion[];
} {
  const matchNonVideoQ: Array<{ q1: TangTocQuestion; q2: TangTocQuestion; q3O13: TangTocQuestion }> = [
    // Match 1 (Tuần 1)
    {
      q1: baseTangToc[0] ?? {
        category: "iq",
        type: "image",
        media: "/olympia/tangtoc_v2/mrc_m1.png",
        q: "Tuần 1 · Câu 1 (IQ): Tìm số còn thiếu ở dấu '?' trong dãy số sau.",
        answer: "191",
        acceptedAnswers: ["191"],
        explanation: "Mỗi số bằng số liền trước nhân 2 cộng 1: 5→11→23→47→95→191.",
        duration: 10,
      },
      q2: baseTangToc[1] ?? {
        category: "arrange",
        type: "image",
        media: "/olympia/tangtoc_v2/mrc_m2.png",
        q: "Tuần 1 · Câu 2 (Cột mốc): Sắp xếp năm cột mốc của ngành Marketing theo thứ tự thời gian từ sớm đến muộn.",
        answer: "CEBAD",
        acceptedAnswers: ["CEBAD", "C E B A D", "C-E-B-A-D"],
        explanation: "C 4P (1960) → E Kotler (1967) → B Positioning (1969) → A Facebook (2004) → D Google Analytics (2005).",
        duration: 20,
      },
      q3O13: baseTangTocO13[2] ?? {
        category: "arrange",
        type: "image",
        media: "/olympia/tangtoc_v2/mrc_o3.png",
        q: "Tuần 1 · Câu 3 (Lọc thẻ): Chọn các phương pháp nghiên cứu định tính trong 6 thẻ A–F.",
        answer: "ACE",
        acceptedAnswers: ["ACE", "A C E", "A-C-E"],
        explanation: "Phỏng vấn sâu, thảo luận nhóm và dân tộc học là nghiên cứu định tính.",
        duration: 30,
      },
    },
    // Match 2 (Tuần 2)
    {
      q1: {
        category: "iq",
        type: "image",
        media: "/olympia/tangtoc_v2/mrc_b1.png",
        q: "Tuần 2 · Câu 1 (IQ): Một khảo sát ghi nhận số lượng đáp viên tăng theo quy luật: 4, 9, 19, 39, 79, ?. Tìm số thích hợp điền vào dấu '?'.",
        answer: "159",
        acceptedAnswers: ["159"],
        explanation: "Mỗi số bằng số liền trước nhân 2 cộng 1: 4×2+1=9, 9×2+1=19, 19×2+1=39, 39×2+1=79, nên 79×2+1=159.",
        duration: 10,
      },
      q2: {
        category: "arrange",
        type: "image",
        media: "/olympia/tangtoc_v2/mrc_b2.png",
        q: "Tuần 2 · Câu 2 (Sắp xếp): Sắp xếp 5 bước trong quy trình Nghiên cứu thị trường chuẩn từ đầu đến cuối: A. Thu thập dữ liệu (Fieldwork) · B. Xác định vấn đề nghiên cứu · C. Trình bày báo cáo & khuyến nghị · D. Thiết kế nghiên cứu & bảng hỏi · E. Làm sạch & phân tích dữ liệu.",
        answer: "BDAEC",
        acceptedAnswers: ["BDAEC", "B D A E C", "B-D-A-E-C"],
        explanation: "Quy trình chuẩn: B Xác định vấn đề → D Thiết kế nghiên cứu → A Thu thập dữ liệu → E Làm sạch & phân tích → C Trình bày báo cáo.",
        duration: 20,
      },
      q3O13: {
        category: "iq",
        type: "image",
        media: "/olympia/tangtoc_v2/mrc_b3.png",
        q: "Tuần 2 · Câu 3 (Logic số liệu): Một chiến dịch có 40.000 lượt hiển thị, CTR = 2,5%, tỷ lệ chuyển đổi từ nhấp chuột sang mua hàng = 4%. Hỏi chiến dịch mang về bao nhiêu đơn hàng?",
        answer: "40",
        acceptedAnswers: ["40", "40 đơn hàng", "40 đơn"],
        explanation: "Số lượt nhấp = 40.000 × 2,5% = 1.000 lượt; số đơn hàng = 1.000 × 4% = 40 đơn.",
        duration: 30,
      },
    },
    // Match 3 (Tuần 3)
    {
      q1: {
        category: "iq",
        type: "image",
        media: "/olympia/tangtoc_v2/mrc_o1.png",
        q: "Tuần 3 · Câu 1 (IQ): Tìm thuật ngữ khác biệt nhất trong nhóm sau: A. Likert · B. Nominal · C. Ordinal · D. Ratio · E. Focus Group.",
        answer: "Focus Group",
        acceptedAnswers: ["Focus Group", "E", "E. Focus Group"],
        explanation: "Likert, Nominal, Ordinal, Ratio đều là các loại thang đo định lượng; Focus Group là phương pháp thu thập dữ liệu định tính.",
        duration: 10,
      },
      q2: {
        category: "arrange",
        type: "image",
        media: "/olympia/tangtoc_v2/mrc_o3.png",
        q: "Tuần 3 · Câu 2 (Sắp xếp): Sắp xếp 5 bước trong hành trình ra quyết định mua hàng của Philip Kotler theo đúng thứ tự: A. Quyết định mua · B. Đánh giá các phương án · C. Nhận diện nhu cầu · D. Hành vi sau khi mua · E. Tìm kiếm thông tin.",
        answer: "CEBAD",
        acceptedAnswers: ["CEBAD", "C E B A D", "C-E-B-A-D"],
        explanation: "5 bước của Kotler: C Nhận diện nhu cầu → E Tìm kiếm thông tin → B Đánh giá phương án → A Quyết định mua → D Hành vi sau mua.",
        duration: 20,
      },
      q3O13: {
        category: "iq",
        type: "image",
        media: "/olympia/tangtoc_v2/mrc_m3.png",
        q: "Tuần 3 · Câu 3 (Logic NPS): Một khảo sát có 500 đáp viên, trong đó 280 người chấm điểm 9–10, 120 người chấm điểm 7–8, số còn lại chấm từ 0–6. Chỉ số NPS của thương hiệu này bằng bao nhiêu?",
        answer: "36",
        acceptedAnswers: ["36", "+36"],
        explanation: "Promoters = 280/500 = 56%; Detractors = (500 - 280 - 120)/500 = 100/500 = 20%; NPS = 56 - 20 = 36.",
        duration: 30,
      },
    },
    // Match 4 (Tháng 1)
    {
      q1: {
        category: "iq",
        type: "image",
        media: "/olympia/tangtoc_v2/std_m1.png",
        q: "Tháng 1 · Câu 1 (IQ): Trong phễu chuyển đổi AARRR, 5 chữ cái đại diện cho 5 giai đoạn tăng trưởng. Chữ cái đứng ở vị trí thứ tư (R thứ hai) đại diện cho từ tiếng Anh nào?",
        answer: "Revenue",
        acceptedAnswers: ["Revenue", "Doanh thu"],
        explanation: "AARRR gồm: 1. Acquisition, 2. Activation, 3. Retention, 4. Revenue, 5. Referral.",
        duration: 10,
      },
      q2: {
        category: "arrange",
        type: "image",
        media: "/olympia/tangtoc_v2/std_m2.png",
        q: "Tháng 1 · Câu 2 (Sắp xếp): Sắp xếp 5 nền tảng số theo năm ra mắt từ sớm đến muộn: A. TikTok · B. Google Search · C. Facebook · D. YouTube · E. ChatGPT.",
        answer: "BCDAE",
        acceptedAnswers: ["BCDAE", "B C D A E", "B-C-D-A-E"],
        explanation: "B Google (1998) → C Facebook (2004) → D YouTube (2005) → A TikTok/Douyin (2016) → E ChatGPT (2022).",
        duration: 20,
      },
      q3O13: {
        category: "iq",
        type: "image",
        media: "/olympia/tangtoc_v2/std_m3.png",
        q: "Tháng 1 · Câu 3 (Logic doanh thu): Doanh nghiệp chi 20 triệu quảng cáo đạt ROAS = 4,5. Biết giá trị đơn hàng trung bình (AOV) là 300.000 đồng. Hỏi doanh nghiệp đã bán được bao nhiêu đơn hàng?",
        answer: "300",
        acceptedAnswers: ["300", "300 đơn hàng", "300 đơn"],
        explanation: "Tổng doanh thu = 20 triệu × 4,5 = 90 triệu đồng; Số đơn = 90.000.000 / 300.000 = 300 đơn.",
        duration: 30,
      },
    },
  ];

  const tangToc: TangTocQuestion[] = [];
  const tangTocO22: TangTocQuestion[] = [];
  const tangTocO13: TangTocQuestion[] = [];

  for (let i = 0; i < 4; i++) {
    const nv = matchNonVideoQ[i];
    const sched = MRC_4MATCH_VIDEO_SCHEDULE[i];

    // O26–O27 (10/20/30/30): Q1 IQ · Q2 Arrange · Q3 Video 30s #1 · Q4 Video 30s #2
    tangToc.push(
      nv.q1,
      nv.q2,
      buildVideoQ(sched.video30sA, "O26", 2),
      buildVideoQ(sched.video30sB, "O26", 3)
    );

    // O22–O25 (10/20/30/40): Q1 IQ · Q2 Arrange · Q3 Video 30s #1 · Q4 Dedicated Video 40s
    tangTocO22.push(
      nv.q1,
      nv.q2,
      buildVideoQ(sched.video30sA, "O24", 2),
      buildVideoQ(sched.video40s, "O24", 3)
    );

    // O13–O21 (30/30/30/30): Q1 IQ · Q2 Video 30s #1 · Q3 Logic/Filter · Q4 Video 30s #2
    tangTocO13.push(
      { ...nv.q1, duration: 30 },
      buildVideoQ(sched.video30sA, "O14", 1),
      nv.q3O13,
      buildVideoQ(sched.video30sB, "O14", 3)
    );
  }

  return { tangToc, tangTocO22, tangTocO13 };
}

/** 24 extra Về Đích questions (+12 for 20đ, +12 for 30đ) with explanations & acceptedAnswers. */
export const MRC_EXTRA_VEDICH: Record<"20" | "30", VeDichQuestion[]> = {
  "20": [
    {
      subject: "Nghiên cứu TT",
      vdZone: "KHXH",
      q: "Trong nghiên cứu định tính, hiện tượng người điều phối vô tình gật đầu khen ngợi một ý kiến làm các đáp viên khác hùa theo gọi là thiên kiến gì?",
      a: "Thiên kiến điều phối viên",
      acceptedAnswers: ["Thiên kiến điều phối viên", "Moderator Bias", "Interviewer Bias"],
      explanation: "Moderator Bias làm sai lệch tính khách quan của dữ liệu thảo luận nhóm.",
    },
    {
      subject: "Thống kê",
      vdZone: "KHTN",
      q: "Một ứng dụng có 80.000 người dùng hoạt động hàng tháng (MAU) và 20.000 người dùng hoạt động hàng ngày (DAU). Tỷ số gắn bó Stickiness bằng bao nhiêu phần trăm?",
      a: "25%",
      acceptedAnswers: ["25%", "25"],
      explanation: "Stickiness = DAU / MAU = 20.000 / 80.000 = 25%.",
    },
    {
      subject: "Marketing",
      vdZone: "HBC",
      q: "Trong mô hình 4P của Marketing, hoạt động chiết khấu thương mại, cho dùng thử miễn phí và bốc thăm trúng thưởng thuộc công cụ nào của chữ P Promotion?",
      a: "Khuyến mại",
      acceptedAnswers: ["Khuyến mại", "Sales Promotion", "Xúc tiến bán"],
      explanation: "Khuyến mại (Sales Promotion) tạo động lực kích cầu ngắn hạn tại điểm bán.",
    },
    {
      subject: "Dữ liệu",
      vdZone: "KHTN",
      q: "Trong phân tích dữ liệu khảo sát, kỹ thuật gán trọng số cho các nhóm đáp viên bị thiếu hụt tỷ lệ so với tổng thể dân số gọi là gì?",
      a: "Gán trọng số dữ liệu",
      acceptedAnswers: ["Gán trọng số dữ liệu", "Weighting", "Data Weighting"],
      explanation: "Weighting hiệu chỉnh cấu trúc mẫu để phản ánh đúng phân bố tổng thể mục tiêu.",
    },
    {
      subject: "Hành vi",
      vdZone: "KHXH",
      q: "Mô hình thấu hiểu hành vi Fogg (B = MAP) khẳng định một hành vi chỉ xảy ra khi hội tụ đủ Động cơ (Motivation), Khả năng (Ability) và yếu tố P nào?",
      a: "Lời nhắc kích hoạt",
      acceptedAnswers: ["Lời nhắc kích hoạt", "Prompt", "Trigger", "Tác nhân kích hoạt"],
      explanation: "Theo BJ Fogg, Prompt (Lời nhắc/Tác nhân kích hoạt) là cú chạm cuối cùng kích hoạt hành vi.",
    },
    {
      subject: "Kinh tế số",
      vdZone: "HBC",
      q: "Tệp dữ liệu thu thập trực tiếp từ website, ứng dụng và CRM của chính doanh nghiệp (không qua bên thứ ba) gọi là dữ liệu bên thứ mấy?",
      a: "Bên thứ nhất",
      acceptedAnswers: ["Bên thứ nhất", "First-party data", "1st-party data"],
      explanation: "First-party data có độ chính xác cao nhất và tuân thủ tốt quy định bảo mật dữ liệu.",
    },
    {
      subject: "Thương hiệu",
      vdZone: "HBC",
      q: "Trong mô hình kiến trúc thương hiệu, chiến lược như Procter & Gamble (Tide, Pampers, Gillette mang tên riêng biệt) gọi là mô hình gì?",
      a: "House of Brands",
      acceptedAnswers: ["House of Brands", "Ngôi nhà các thương hiệu"],
      explanation: "House of Brands giúp mỗi nhãn hàng phục vụ phân khúc riêng mà không ảnh hưởng chéo khi gặp khủng hoảng.",
    },
    {
      subject: "Thương hiệu",
      vdZone: "HBC",
      q: "Ngược lại với P&G, chiến lược như Apple hay FedEx dùng chung một tên thương hiệu mẹ cho hầu hết sản phẩm gọi là mô hình gì?",
      a: "Branded House",
      acceptedAnswers: ["Branded House", "Thương hiệu gia đình"],
      explanation: "Branded House tối ưu chi phí xây dựng nhận diện nhưng đòi hỏi kiểm soát chất lượng đồng nhất.",
    },
    {
      subject: "Thống kê",
      vdZone: "KHTN",
      q: "Nếu một doanh nghiệp có tổng chi phí cố định 120 triệu đồng/tháng, giá bán 200.000 đồng và chi phí biến đổi 120.000 đồng/sản phẩm, sản lượng hòa vốn là bao nhiêu sản phẩm?",
      a: "1.500 sản phẩm",
      acceptedAnswers: ["1.500 sản phẩm", "1500", "1.500"],
      explanation: "Số dư đảm phí = 200.000 - 120.000 = 80.000đ; Hòa vốn = 120.000.000 / 80.000 = 1.500 sản phẩm.",
    },
    {
      subject: "Nghiên cứu TT",
      vdZone: "KHXH",
      q: "Trong nghiên cứu thử nghiệm sản phẩm mới, sai lệch do đáp viên cố gắng trở nên tích cực hơn bình thường khi biết mình đang tham gia nghiên cứu gọi là hiệu ứng gì?",
      a: "Hiệu ứng Hawthorne",
      acceptedAnswers: ["Hiệu ứng Hawthorne", "Hawthorne Effect"],
      explanation: "Hiệu ứng Hawthorne xảy ra khi đối tượng thay đổi hành vi vì biết mình đang bị quan sát.",
    },
    {
      subject: "Marketing",
      vdZone: "HBC",
      q: "Trong mô hình Marketing 5A của Philip Kotler thời đại số (Aware, Appeal, Ask, Act, Advocate), chữ A cuối cùng thể hiện hành vi gì của khách hàng?",
      a: "Ủng hộ và giới thiệu",
      acceptedAnswers: ["Ủng hộ và giới thiệu", "Advocate", "Ủng hộ thương hiệu"],
      explanation: "Advocate là đích đến cao nhất khi khách hàng chủ động bảo vệ và giới thiệu thương hiệu.",
    },
    {
      subject: "Dữ liệu",
      vdZone: "KHTN",
      q: "Trong SQL, mệnh đề nào dùng để lọc kết quả SAU KHI đã thực hiện gộp nhóm bằng GROUP BY?",
      a: "HAVING",
      acceptedAnswers: ["HAVING"],
      explanation: "WHERE lọc trên từng dòng trước khi gộp, còn HAVING lọc trên kết quả hàm tổng hợp sau GROUP BY.",
    },
    {
      subject: "Âm thanh",
      vdZone: "HBC",
      q: "Nghe đoạn giai điệu 5 nốt có một âm cao nổi bật ở giữa: trong tiếp thị đa giác quan, việc lồng ghép nhạc hiệu đặc trưng tại điểm bán và TVC thuộc loại hình marketing giác quan nào?",
      a: "Marketing âm thanh",
      acceptedAnswers: ["Marketing âm thanh", "Audio Marketing", "Sonic Branding", "Thính giác"],
      explanation: "Audio Marketing / Sonic Branding kích thích trí nhớ cảm xúc qua thính giác nhanh hơn văn bản thuần.",
      media: "/olympia/presets/mrc_ftu/audio/vd_audio_melody_blank.mp3",
      mediaType: "audio",
    },
    {
      subject: "Thống kê",
      vdZone: "KHTN",
      q: "Quan sát bảng ma trận số sau và cho biết quy luật tính giá trị còn thiếu ở dấu '?' là bao nhiêu?",
      a: "42",
      acceptedAnswers: ["42"],
      explanation: "Mỗi hàng có số thứ ba bằng tích hai số đầu tiên: 2×3=6, 4×5=20, nên 6×7=42.",
      media: "/olympia/tangtoc_v2/std_m3.png",
      mediaType: "image",
    },
  ],
  "30": [
    {
      subject: "Thống kê",
      vdZone: "KHTN",
      q: "Một công ty thương mại điện tử có giá trị đơn trung bình 400.000đ, khách mua trung bình 3 lần/năm, vòng đời khách hàng 2 năm và biên lợi nhuận gộp 25%. Giá trị vòng đời khách hàng (CLV) theo lợi nhuận gộp là bao nhiêu?",
      a: "600.000 đồng",
      acceptedAnswers: ["600.000 đồng", "600000", "600 nghìn"],
      explanation: "Doanh thu vòng đời = 400.000 × 3 × 2 = 2.400.000đ; CLV lợi nhuận gộp = 2.400.000 × 25% = 600.000đ.",
    },
    {
      subject: "Nghiên cứu TT",
      vdZone: "KHXH",
      q: "Trong phân tích lựa chọn rời rạc (Discrete Choice / MaxDiff), đáp viên buộc phải chọn đồng thời phương án nào và phương án nào trong mỗi bộ thuộc tính?",
      a: "Tốt nhất và tệ nhất",
      acceptedAnswers: ["Tốt nhất và tệ nhất", "Best and Worst", "Quan trọng nhất và ít quan trọng nhất"],
      explanation: "MaxDiff (Best-Worst Scaling) khắc phục tình trạng đáp viên chấm điểm cao đều trên thang Likert.",
    },
    {
      subject: "Dữ liệu",
      vdZone: "KHTN",
      q: "Trong đánh giá mô hình phân loại nhị phân dự báo khách hàng rời bỏ, diện tích dưới đường cong ROC viết tắt là chỉ số nào?",
      a: "AUC",
      acceptedAnswers: ["AUC", "ROC-AUC", "AUC-ROC"],
      explanation: "AUC càng gần 1,0 chứng tỏ mô hình phân biệt giữa khách rời bỏ và khách ở lại càng chính xác.",
    },
    {
      subject: "Chiến lược",
      vdZone: "HBC",
      q: "Trong phân tích thị phần, công thức phân rã thị phần của Parfitt-Collins tính thị phần dài hạn bằng tích của 3 yếu tố: Độ thâm nhập (Penetration), Tỷ lệ mua lại (Repeat) và yếu tố thứ ba là gì?",
      a: "Cường độ mua",
      acceptedAnswers: ["Cường độ mua", "Buying Rate", "Mức tiêu thụ tương đối"],
      explanation: "Mô hình Parfitt-Collins dự báo thị phần ổn định của sản phẩm mới từ dữ liệu Consumer Panel.",
    },
    {
      subject: "Hành vi",
      vdZone: "KHXH",
      q: "Trong phân tích trải nghiệm khách hàng, mô hình chia thuộc tính sản phẩm thành 3 nhóm: Cơ bản (Must-be), Hiệu năng (One-dimensional) và Gây bất ngờ (Attractive) mang tên giáo sư Nhật Bản nào?",
      a: "Noriaki Kano",
      acceptedAnswers: ["Noriaki Kano", "Kano", "Mô hình Kano"],
      explanation: "Mô hình Kano giúp ưu tiên tính năng tạo đột phá hài lòng thay vì đầu tư dàn trải.",
    },
    {
      subject: "Thống kê",
      vdZone: "KHTN",
      q: "Khi thực hiện hồi quy bội, nếu thêm nhiều biến độc lập không liên quan vào mô hình, chỉ số R-squared luôn tăng, vì vậy ta phải dùng chỉ số hiệu chỉnh nào để đánh giá công bằng hơn?",
      a: "Adjusted R-squared",
      acceptedAnswers: ["Adjusted R-squared", "R bình phương hiệu chỉnh", "R2 hiệu chỉnh"],
      explanation: "Adjusted R-squared phạt việc thêm biến thừa không giúp cải thiện sức mạnh giải thích của mô hình.",
    },
    {
      subject: "Marketing",
      vdZone: "HBC",
      q: "Trong nghiên cứu hiệu quả truyền thông đa kênh, mô hình thống kê hồi quy dùng dữ liệu lịch sử vĩ mô để đo đóng góp của TV, Digital, Khuyến mãi vào doanh số viết tắt là gì?",
      a: "MMM",
      acceptedAnswers: ["MMM", "Marketing Mix Modeling"],
      explanation: "MMM (Marketing Mix Modeling) không phụ thuộc cookie và rất quan trọng trong kỷ nguyên bảo mật dữ liệu.",
    },
    {
      subject: "Nghiên cứu TT",
      vdZone: "KHXH",
      q: "Trong đo lường độ tin cậy và giá trị thang đo bằng phân tích nhân tố khẳng định (CFA), chỉ số phương sai trích trung bình yêu cầu từ 0,5 trở lên viết tắt là gì?",
      a: "AVE",
      acceptedAnswers: ["AVE", "Average Variance Extracted"],
      explanation: "AVE >= 0,5 chứng minh thang đo đạt giá trị hội tụ (Convergent Validity).",
    },
    {
      subject: "Kinh tế số",
      vdZone: "HBC",
      q: "Trong phân bổ công trạng quảng cáo (Attribution Modeling), mô hình gán 100% công trạng chuyển đổi cho điểm chạm cuối cùng ngay trước khi khách mua gọi là gì?",
      a: "Last-Click Attribution",
      acceptedAnswers: ["Last-Click Attribution", "Last-Touch Attribution", "Last-click"],
      explanation: "Last-Click đơn giản nhưng dễ đánh giá thấp vai trò tạo nhận biết của các kênh đầu phễu.",
    },
    {
      subject: "Thống kê",
      vdZone: "KHTN",
      q: "Một chiến dịch thử nghiệm A/B có nhóm A (1.000 người, 50 chuyển đổi) và nhóm B (1.000 người, 65 chuyển đổi). Mức tăng tương đối (Relative Lift) của nhóm B so với nhóm A là bao nhiêu phần trăm?",
      a: "30%",
      acceptedAnswers: ["30%", "30"],
      explanation: "CR_A = 5%, CR_B = 6,5%; Relative Lift = (6,5% - 5%) / 5% = 30%.",
    },
    {
      subject: "Dữ liệu",
      vdZone: "KHTN",
      q: "Khi phân cụm khách hàng bằng thuật toán K-Means, phương pháp vẽ đồ thị tổng bình phương khoảng cách trong cụm theo K để chọn điểm gấp khúc tối ưu gọi là phương pháp gì?",
      a: "Phương pháp khuỷu tay",
      acceptedAnswers: ["Phương pháp khuỷu tay", "Elbow Method"],
      explanation: "Elbow Method xác định số cụm K hợp lý mà tại đó việc tăng thêm K không còn giảm lỗi đáng kể.",
    },
    {
      subject: "Chiến lược",
      vdZone: "KHXH",
      q: "Khái niệm do Byron Sharp phổ biến trong cuốn 'How Brands Grow' khẳng định tăng trưởng thương hiệu phụ thuộc vào hai trụ cột: Sẵn có về tâm trí (Mental Availability) và sẵn có về gì?",
      a: "Sẵn có về vật lý",
      acceptedAnswers: ["Sẵn có về vật lý", "Physical Availability", "Sẵn có tại điểm bán"],
      explanation: "Mental & Physical Availability giúp thương hiệu dễ nghĩ tới và dễ mua nhất tại mọi tình huống tiêu dùng.",
    },
  ],
};

/** 12 extra Câu Hỏi Phụ (combined with 6 existing = 18 total across 4 matches). */
export const MRC_EXTRA_CHP: QA[] = [
  { subject: "Nghiên cứu TT", q: "Trong mô hình 4P, yếu tố Giá cả tương ứng với chữ P tiếng Anh nào?", a: "Price" },
  { subject: "Thống kê", q: "Giá trị trung bình cộng của 3 số 15, 25 và 50 là bao nhiêu?", a: "30" },
  { subject: "Dữ liệu", q: "Trong Excel, phím tắt tiêu chuẩn trên Windows dùng để tạo nhanh bảng lọc Filter là Ctrl + Shift + phím chữ cái nào?", a: "L" },
  { subject: "Marketing", q: "Ba chữ cái SEO trong Digital Marketing viết tắt cho cụm từ tiếng Anh nào?", a: "Search Engine Optimization" },
  { subject: "Kinh tế số", q: "Mô hình kinh doanh bán hàng trực tiếp từ doanh nghiệp đến người tiêu dùng cá nhân viết tắt là gì?", a: "B2C" },
  { subject: "Thương hiệu", q: "Cụm từ tiếng Anh 'Logo' dùng để chỉ yếu tố nhận diện trực quan nào của doanh nghiệp?", a: "Biểu trưng" },
  { subject: "Hành vi", q: "Trong khảo sát Likert 5 mức độ, mức điểm số 3 đại diện cho thái độ nào?", a: "Trung lập", acceptedAnswers: ["Trung lập", "Bình thường"] },
  { subject: "Thống kê", q: "Nếu 25% của một mẫu khảo sát là 40 người thì tổng cỡ mẫu đó là bao nhiêu người?", a: "160" },
  { subject: "MRC FTU", q: "Ba chữ cái FTU là tên viết tắt tiếng Anh của trường đại học nào tại Việt Nam?", a: "Đại học Ngoại thương", acceptedAnswers: ["Đại học Ngoại thương", "Foreign Trade University"] },
  { subject: "Thị trường", q: "Tỷ lệ khách hàng nhấp vào quảng cáo trên tổng số lượt hiển thị viết tắt là 3 chữ cái nào?", a: "CTR" },
  { subject: "Dữ liệu", q: "Trong ngôn ngữ truy vấn SQL, từ khóa nào dùng để chọn các cột dữ liệu cần lấy ra?", a: "SELECT" },
  { subject: "Marketing", q: "Chiến lược phân tích Điểm mạnh, Điểm yếu, Cơ hội, Thách thức viết tắt bằng 4 chữ cái nào?", a: "SWOT" },
];

export function applyMrc4MatchExpansion(base: OlympiaQuestionSet): OlympiaQuestionSet {
  // Distribute 288 extra KD questions cleanly: 216 solo (27 per seat "1".."8") + 72 shared
  const solo: Record<string, QA[]> = {};
  for (let seat = 1; seat <= 8; seat++) {
    const key = String(seat);
    solo[key] = [...(base.khoiDong.solo[key] ?? [])];
  }
  const soloExtra = EXTRA_KD_POOL.slice(0, 216);
  const sharedExtra = EXTRA_KD_POOL.slice(216);
  soloExtra.forEach((q, idx) => {
    const seatKey = String((idx % 8) + 1);
    solo[seatKey].push(q);
  });

  const decks = buildMrc4MatchTangTocDecks(base.tangToc ?? [], base.tangTocO13 ?? base.tangToc ?? []);

  return {
    ...base,
    description:
      "Bộ đề Olympia chuyên đề Nghiên cứu Thị trường & MRC FTU mở rộng phủ đủ 4 cuộc thi liên tiếp (3 cuộc Tuần + 1 cuộc Tháng, không lặp câu): 384 câu Khởi động, 4 bộ VCNV hoàn chỉnh, 16 câu Tăng tốc kèm 12 chủ đề video VTV mượt (8 câu 30s + 4 câu 40s linh hoạt O13–O27), 120 câu Về đích 10/20/30/40đ và 18 Câu hỏi phụ.",
    khoiDong: {
      solo,
      shared: [...base.khoiDong.shared, ...sharedExtra],
    },
    vcnvSets: [
      { id: "mrc_vcnv_w1_thi_truong", title: "Tuần 1 · THỊ TRƯỜNG", ...base.vcnv },
      ...MRC_EXTRA_VCNV_SETS,
    ],
    tangToc: decks.tangToc,
    tangTocO22: decks.tangTocO22,
    tangTocO13: decks.tangTocO13,
    veDich: {
      ...base.veDich,
      "20": [...(base.veDich["20"] ?? []), ...MRC_EXTRA_VEDICH["20"]],
      "30": [...(base.veDich["30"] ?? []), ...MRC_EXTRA_VEDICH["30"]],
    },
    cauHoiPhu: [...base.cauHoiPhu, ...MRC_EXTRA_CHP],
  };
}

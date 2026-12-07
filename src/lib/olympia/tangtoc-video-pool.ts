import { RULESETS } from "./rulesets";
import type { QuestionSet, RulesetId, TangTocQuestion } from "./types";

export interface TangTocVideoBeat {
  step: number;
  keyword: string;
  detail: string;
  visual: "road" | "orbit" | "chart" | "gear" | "dna" | "map" | "wave" | "mirror" | "spark" | "network";
}

export interface TangTocVideoPoolEntry {
  id: string;
  title: string;
  topicTag: string;
  domain: "toan_tin" | "ly_hoa" | "sinh_dia" | "van_su" | "anh_nghe_thuat" | "hieu_biet_chung";
  presetOwner?: "standard" | "bac_ai" | "mrc_ftu" | "qlh" | "pool";
  q: string;
  answer: string;
  acceptedAnswers: string[];
  explanation: string;
  media30s: string;
  media40s: string;
  clues: Array<{
    step: number;
    label: string;
    detail: string;
  }>;
  /** 14-15 rich progressive beats (renderer picks 11 beats for 30s and 14 beats for 40s) */
  beats: TangTocVideoBeat[];
  /** Accent hex colors for video card preview badges */
  accentColor: string;
}

/**
 * Computes the dynamic VTV3 answer-reveal window (strictly 1.0s – 3.0s at the end of a 30s/40s video)
 * scaled by question duration (30s vs 40s) and answer length so viewers can read it comfortably without dragging.
 */
export function computeTangTocAnswerTailSec(durationSec: number, answer: string): number {
  const len = String(answer ?? "").trim().length;
  const isLongDuration = durationSec >= 38;
  let tail = isLongDuration ? 2.1 : 1.5;
  if (len > 26) tail += 0.85;
  else if (len > 15) tail += 0.45;
  return Number(Math.max(1.2, Math.min(3.0, tail)).toFixed(2));
}

export const TANG_TOC_VIDEO_POOL: TangTocVideoPoolEntry[] = [
  {
    id: "ttv_sample_alan_turing",
    title: "Cha đẻ Khoa học Máy tính & Giải mã Enigma",
    topicTag: "Toán – Tin học & AI",
    domain: "toan_tin",
    presetOwner: "standard",
    q: "Đây là ai? Quan sát chuỗi hành trình dữ kiện trong video để xác định nhà khoa học đặt nền móng cho khoa học máy tính hiện đại.",
    answer: "Alan Turing",
    acceptedAnswers: ["Alan Mathison Turing", "Turing"],
    explanation:
      "Alan Turing (1912–1954) công bố mô hình Máy Turing năm 1936, đóng vai trò then chốt tại Bletchley Park giải mã máy Enigma giúp rút ngắn Thế chiến II, và đề xuất Phép thử Turing năm 1950 đặt nền móng cho Trí tuệ nhân tạo.",
    media30s: "/olympia/video_pool/ttv_sample_alan_turing_30s.mp4",
    media40s: "/olympia/video_pool/ttv_sample_alan_turing_40s.mp4",
    accentColor: "#22d3ee",
    clues: [
      { step: 1, label: "Bài báo 1936", detail: "Đề xuất cỗ máy lý thuyết đọc–ghi trên băng vô hạn (Entscheidungsproblem)" },
      { step: 2, label: "Bletchley Park", detail: "Thiết kế cỗ máy Bombe phá vỡ mật mã xoay 3–4 rô-to của Đức Quốc xã" },
      { step: 3, label: "Phép thử 1950", detail: "Đặt câu hỏi kinh điển: 'Máy móc có thể tư duy không?' bằng trò chơi bắt chước" },
      { step: 4, label: "Giải thưởng danh giá", detail: "Tên ông được đặt cho giải thưởng được ví như 'Nobel của ngành Tin học'" },
    ],
    beats: [
      { step: 1, keyword: "Luân Đôn 1912", detail: "Sinh ngày 23/6 tại Maida Vale, bộc lộ năng khiếu toán học từ nhỏ", visual: "road" },
      { step: 2, keyword: "King's College", detail: "Hoàn thành xuất sắc luận án về Định lý Giới hạn Trung tâm ở Cambridge", visual: "orbit" },
      { step: 3, keyword: "Băng giấy vô hạn", detail: "Hình dung dải băng gồm vô số ô ký hiệu 0 và 1 chuyển động từng bước", visual: "gear" },
      { step: 4, keyword: "Đầu đọc – ghi (1936)", detail: "Chuyển trạng thái hữu hạn để giải bài toán Entscheidungsproblem", visual: "network" },
      { step: 5, keyword: "Số tính được", detail: "Định nghĩa nền tảng lý thuyết cho mọi bộ xử lý phần mềm hiện đại", visual: "chart" },
      { step: 6, keyword: "Bletchley Park", detail: "Gia nhập Trạm X mật mã của Anh năm 1939 trong Thế chiến II", visual: "map" },
      { step: 7, keyword: "Cỗ máy Enigma", detail: "Đối đầu 159 tỷ tỷ cấu hình khóa đổi mới mỗi nửa đêm", visual: "gear" },
      { step: 8, keyword: "Thiết kế Bombe", detail: "Chế tạo hệ thống rô-to quay song song loại trừ giả thuyết sai", visual: "gear" },
      { step: 9, keyword: "Mật mã Hải quân", detail: "Phá vỡ liên lạc tàu ngầm U-boat cứu sống hàng triệu người", visual: "wave" },
      { step: 10, keyword: "ACE & Manchester", detail: "Tham gia thiết kế máy tính điện tử lưu trữ chương trình đầu tiên", visual: "spark" },
      { step: 11, keyword: "Tạp chí Mind 1950", detail: "Đặt câu hỏi nổi tiếng: 'Liệu máy móc có thể tư duy không?'", visual: "network" },
      { step: 12, keyword: "Trò chơi bắt chước", detail: "Người thẩm vấn phân biệt đối thoại giữa người thật và máy", visual: "orbit" },
      { step: 13, keyword: "Sinh học toán học", detail: "Giải thích quy luật tạo vằn ngựa vằn bằng phương trình phản ứng–khuếch tán", visual: "dna" },
      { step: 14, keyword: "'Nobel ngành Tin học'", detail: "Tên ông được ACM chọn đặt cho giải thưởng danh giá nhất từ năm 1966", visual: "spark" },
    ],
  },
  {
    id: "ttv_mrc_brand_positioning",
    title: "Chiến lược Định vị Thương hiệu (Brand Positioning)",
    topicTag: "Nghiên cứu Thị trường",
    domain: "hieu_biet_chung",
    presetOwner: "mrc_ftu",
    q: "Đây là khái niệm chiến lược marketing nào? Theo dõi chuỗi dữ kiện và mô hình minh họa để đưa ra tên gọi chính xác.",
    answer: "Định vị thương hiệu",
    acceptedAnswers: ["Brand Positioning", "Định vị", "Positioning"],
    explanation:
      "Định vị thương hiệu (Brand Positioning) do Al Ries và Jack Trout hệ thống hóa năm 1969/1981, là nghệ thuật khắc họa hình ảnh và giá trị khác biệt của sản phẩm chiếm giữ một vị trí riêng biệt trong tâm trí khách hàng mục tiêu.",
    media30s: "/olympia/video_pool/ttv_mrc_brand_positioning_30s.mp4",
    media40s: "/olympia/video_pool/ttv_mrc_brand_positioning_40s.mp4",
    accentColor: "#38bdf8",
    clues: [
      { step: 1, label: "Chiến trường nhận thức", detail: "Cuộc cạnh tranh không diễn ra trên kệ hàng mà nằm trong tâm trí khách hàng" },
      { step: 2, label: "Bản đồ 2 trục", detail: "Dùng Perceptual Map tìm khoảng trống giữa Giá trị cảm nhận và Điểm khác biệt" },
      { step: 3, label: "Chữ P thứ ba trong STP", detail: "Nối tiếp Phân khúc (Segmentation) và Nhắm mục tiêu (Targeting)" },
      { step: 4, label: "Al Ries & Jack Trout", detail: "Khái niệm gắn liền với tuyên ngôn 'Chiếm giữ một vị trí độc tôn trong tâm trí'" },
    ],
    beats: [
      { step: 1, keyword: "Kệ hàng quá tải", detail: "Hàng nghìn sản phẩm tương đồng cạnh tranh sự chú ý mỗi ngày", visual: "road" },
      { step: 2, keyword: "Bội thực thông điệp", detail: "Người tiêu dùng chỉ nhớ tối đa 1–3 cái tên nổi bật trong một ngành", visual: "wave" },
      { step: 3, keyword: "Cuộc chiến tâm trí", detail: "Trận địa thật sự nằm trong nhận thức chứ không chỉ ở nhà máy", visual: "orbit" },
      { step: 4, keyword: "Bậc thang trí nhớ", detail: "Ai đứng bậc đầu tiên gần như nắm lợi thế bền vững lâu dài", visual: "chart" },
      { step: 5, keyword: "Phân khúc (S)", detail: "Chia nhỏ thị trường theo nhu cầu, hành vi và nhân khẩu học", visual: "network" },
      { step: 6, keyword: "Nhắm mục tiêu (T)", detail: "Chọn ra nhóm khách hàng tiềm năng phù hợp nhất để phục vụ", visual: "orbit" },
      { step: 7, keyword: "Chữ P thứ 3 (STP)", detail: "Bước hoàn tất chiến lược trước khi triển khai 4P cụ thể", visual: "road" },
      { step: 8, keyword: "Perceptual Map", detail: "Vẽ bản đồ nhận thức hai trục Giá cả – Chất lượng hoặc Lợi ích", visual: "chart" },
      { step: 9, keyword: "Khoảng trống cạnh tranh", detail: "Tìm tọa độ riêng nơi đối thủ lớn chưa kịp chiếm lĩnh", visual: "map" },
      { step: 10, keyword: "Điểm tương đồng (POP)", detail: "Đáp ứng tiêu chuẩn tối thiểu mà ngành hàng bắt buộc phải có", visual: "gear" },
      { step: 11, keyword: "Điểm khác biệt (POD)", detail: "Lý do thuyết phục nhất khiến khách hàng chọn ta thay vì đối thủ", visual: "spark" },
      { step: 12, keyword: "Al Ries & Jack Trout", detail: "Hệ thống hóa từ bài báo 1969 và cuốn sách kinh điển năm 1981", visual: "orbit" },
      { step: 13, keyword: "Tuyên ngôn nhất quán", detail: "Biến một thuộc tính sắc bén thành dấu ấn không thể nhầm lẫn", visual: "mirror" },
      { step: 14, keyword: "Vị trí độc tôn", detail: "Khắc sâu hình ảnh giá trị khác biệt trong tâm trí khách hàng mục tiêu", visual: "spark" },
    ],
  },
  {
    id: "ttv_qlh_kaizen",
    title: "Triết lý Cải tiến Liên tục Kaizen",
    topicTag: "Quản lý học",
    domain: "hieu_biet_chung",
    presetOwner: "qlh",
    q: "Đây là triết lý quản trị nào? Quan sát chuỗi quy trình cải tiến trong video để gọi tên chính xác.",
    answer: "Kaizen",
    acceptedAnswers: ["Cải tiến liên tục", "Triết lý Kaizen"],
    explanation:
      "Kaizen (tiếng Nhật: 'Cải' + 'Thiện' = đổi mới theo hướng tốt hơn) là triết lý quản trị tập trung vào các cải tiến nhỏ nhưng liên tục mỗi ngày từ hiện trường Gemba, kết hợp chu trình PDCA và loại bỏ lãng phí Muda do Masaaki Imai phổ biến toàn cầu.",
    media30s: "/olympia/video_pool/ttv_qlh_kaizen_30s.mp4",
    media40s: "/olympia/video_pool/ttv_qlh_kaizen_40s.mp4",
    accentColor: "#f59e0b",
    clues: [
      { step: 1, label: "Tích tiểu thành đại", detail: "Ưu tiên hàng nghìn cải tiến 1% mỗi ngày thay vì chờ đột phá đơn lẻ" },
      { step: 2, label: "Hiện trường Gemba", detail: "Xuất phát từ chính người lao động trực tiếp quan sát và triệt tiêu 3M (Muda, Mura, Muri)" },
      { step: 3, label: "Vòng quay PDCA", detail: "Chuẩn hóa xong lại tiếp tục Plan – Do – Check – Act không có điểm dừng" },
      { step: 4, label: "Hai Hán tự Nhật Bản", detail: "Kết hợp 'Kai' (Thay đổi) và 'Zen' (Tốt đẹp hơn), gắn với Hệ thống Sản xuất Toyota" },
    ],
    beats: [
      { step: 1, keyword: "Sau Thế chiến II", detail: "Ngành công nghiệp Nhật Bản tìm cách phục hồi năng suất với nguồn lực hạn chế", visual: "road" },
      { step: 2, keyword: "Học từ Deming", detail: "Áp dụng kiểm soát chất lượng thống kê vào từng phân xưởng nhỏ", visual: "chart" },
      { step: 3, keyword: "Cải tiến 1% mỗi ngày", detail: "Đặt niềm tin vào sức mạnh cộng hưởng của vô số bước tiến nhỏ", visual: "chart" },
      { step: 4, keyword: "Hiện trường Gemba", detail: "Mọi ý tưởng hay nhất sinh ra ngay tại nơi công việc thực sự diễn ra", visual: "map" },
      { step: 5, keyword: "Diệt lãng phí Muda", detail: "Cắt bỏ thao tác thừa, chờ đợi, tồn kho và sản phẩm lỗi", visual: "gear" },
      { step: 6, keyword: "Mura & Muri", detail: "Loại bỏ sự mất cân đối nhịp độ và tình trạng quá tải dây chuyền", visual: "wave" },
      { step: 7, keyword: "Chu trình PDCA", detail: "Quay tròn liên tục: Lập kế hoạch – Thực hiện – Kiểm tra – Điều chỉnh", visual: "orbit" },
      { step: 8, keyword: "Nền tảng 5S", detail: "Sàng lọc, Sắp xếp, Sạch sẽ, Săn sóc, Sẵn sàng giữ nơi làm việc chuẩn mực", visual: "network" },
      { step: 9, keyword: "Dây kéo Andon", detail: "Trao quyền cho từng công nhân dừng chuyền ngay khi phát hiện lỗi nhỏ", visual: "spark" },
      { step: 10, keyword: "Hỏi 5 lần 'Tại sao'", detail: "Truy tìm tận gốc nguyên nhân sự cố thay vì chỉ sửa phần ngọn", visual: "mirror" },
      { step: 11, keyword: "Chuẩn hóa rồi đổi mới", detail: "Không có chuẩn mực thì không thể đo lường bước tiến tiếp theo", visual: "gear" },
      { step: 12, keyword: "Toyota (TPS)", detail: "Trụ cột tạo nên danh tiếng bền bỉ và tinh gọn toàn cầu của hãng xe Nhật", visual: "road" },
      { step: 13, keyword: "Masaaki Imai (1986)", detail: "Tác giả đưa khái niệm quản trị này lan rộng sang phương Tây", visual: "orbit" },
      { step: 14, keyword: "Kai (Thay đổi) + Zen (Tốt)", detail: "Hai chữ Hán ghép lại mang nghĩa đổi mới liên tục hướng tới hoàn thiện", visual: "spark" },
    ],
  },
  {
    id: "ttv_bacai_pumped_storage",
    title: "Nhà máy Thủy điện Tích năng (Pumped-Storage)",
    topicTag: "Năng lượng & Dự án Bác Ái",
    domain: "ly_hoa",
    presetOwner: "bac_ai",
    q: "Đây là loại hình công trình kỹ thuật nào? Quan sát nguyên lý vận hành hai hồ chứa và tuabin thuận nghịch trong video.",
    answer: "Thủy điện tích năng",
    acceptedAnswers: ["Nhà máy thủy điện tích năng", "Pumped storage hydropower", "Thủy điện tích năng Bác Ái"],
    explanation:
      "Thủy điện tích năng hoạt động như một 'siêu ắc quy nước' cân bằng lưới điện: giờ thấp điểm dùng điện dư bơm nước từ hồ dưới lên hồ trên tích trữ thế năng; giờ cao điểm xả nước qua tuabin thuận nghịch để phát điện.",
    media30s: "/olympia/video_pool/ttv_bacai_pumped_storage_30s.mp4",
    media40s: "/olympia/video_pool/ttv_bacai_pumped_storage_40s.mp4",
    accentColor: "#34d399",
    clues: [
      { step: 1, label: "Bài toán lệch phụ tải", detail: "Điện mặt trời & gió dư thừa ban trưa nhưng thiếu hụt đỉnh điểm buổi tối" },
      { step: 2, label: "Hai hồ chênh cao độ", detail: "Cần một hồ chứa trên núi cao và một hồ điều tiết ở thung lũng phía dưới" },
      { step: 3, label: "Tuabin thuận nghịch", detail: "Đảo chiều quay: ban ngày làm máy bơm nước lên núi, cao điểm hóa máy phát điện" },
      { step: 4, label: "Siêu ắc quy khổng lồ", detail: "Công trình trọng điểm 1.200 MW tại Bác Ái (Khánh Hòa/Ninh Thuận cũ) tiên phong ở Việt Nam" },
    ],
    beats: [
      { step: 1, keyword: "Đỉnh nắng dư thừa", detail: "Ban trưa công suất điện mặt trời tăng vọt vượt nhu cầu sử dụng", visual: "wave" },
      { step: 2, keyword: "Giờ cao điểm tối", detail: "Phụ tải vọt tăng lúc 18h–21h khi bức xạ mặt trời bằng không", visual: "chart" },
      { step: 3, keyword: "Bẫy cắt giảm lưới", detail: "Thiếu lưu trữ khiến lưới điện khó hấp thụ nguồn tái tạo biến động", visual: "network" },
      { step: 4, keyword: "Hồ trên núi cao", detail: "Hồ chứa đặt ở cao trình lớn để tối ưu hóa cột áp thế năng trọng trường", visual: "map" },
      { step: 5, keyword: "Hồ dưới thung lũng", detail: "Đóng vai trò bể dự phòng tuần hoàn lượng nước khép kín", visual: "map" },
      { step: 6, keyword: "Đường hầm áp lực", detail: "Giếng đứng và đường ống thép dẫn dòng chảy chênh cao hàng trăm mét", visual: "road" },
      { step: 7, keyword: "Chế độ bơm (Nạp)", detail: "Giờ thấp điểm lấy điện dư bơm ngược nước từ hồ dưới lên hồ trên", visual: "gear" },
      { step: 8, keyword: "Tích trữ thế năng", detail: "Biến điện năng dư thành thế năng dòng nước bền bỉ hàng chục năm", visual: "orbit" },
      { step: 9, keyword: "Đảo chiều quay", detail: "Tổ máy chuyển trạng thái sang phát điện chỉ trong vài chục giây", visual: "gear" },
      { step: 10, keyword: "Tuabin thuận nghịch", detail: "Vừa là máy bơm vừa là tuabin phát điện nằm sâu trong nhà máy ngầm", visual: "gear" },
      { step: 11, keyword: "Cân bằng tần số 50Hz", detail: "Phản ứng siêu nhanh giúp lưới điện quốc gia ổn định tức thì", visual: "wave" },
      { step: 12, keyword: "Hiệu suất 75–80%", detail: "Vòng nạp–xả thu hồi phần lớn điện năng với tuổi thọ trên nửa thế kỷ", visual: "chart" },
      { step: 13, keyword: "Siêu ắc quy nước", detail: "Dự án tiên phong Bác Ái quy mô 4×300 MW = 1.200 MW tại Việt Nam", visual: "spark" },
      { step: 14, keyword: "Chu trình khép kín", detail: "Hoạt động tuần hoàn giữa hai hồ cao – thấp ổn định hệ thống điện", visual: "orbit" },
    ],
  },
  {
    id: "ttv_extra_james_webb",
    title: "Kính thiên văn Không gian James Webb (JWST)",
    topicTag: "Vật lý Thiên văn",
    domain: "ly_hoa",
    presetOwner: "pool",
    q: "Đây là thiết bị khoa học vũ trụ nào? Theo dõi quỹ đạo và cấu trúc phản xạ đặc biệt trong video để trả lời.",
    answer: "Kính thiên văn James Webb",
    acceptedAnswers: ["James Webb", "JWST", "Kính thiên văn không gian James Webb"],
    explanation:
      "Kính thiên văn không gian James Webb (phóng ngày 25/12/2021) quay quanh điểm Lagrange L2 cách Trái Đất 1,5 triệu km, sử dụng gương chính gồm 18 mảnh lục giác Beryllium mạ vàng đường kính 6,5m và tấm chắn nắng 5 lớp để quan sát phổ hồng ngoại sâu của vũ trụ sơ khai.",
    media30s: "/olympia/video_pool/ttv_extra_james_webb_30s.mp4",
    media40s: "/olympia/video_pool/ttv_extra_james_webb_40s.mp4",
    accentColor: "#eab308",
    clues: [
      { step: 1, label: "Điểm Lagrange L2", detail: "Hoạt động cách Trái Đất 1,5 triệu km ở phía tối so với Mặt Trời để tránh nhiễu nhiệt" },
      { step: 2, label: "Tấm chắn nhiệt 5 lớp", detail: "Căng lớp màng Kapton giữ phía cảm biến lạnh dưới -220°C trong khi phía đón nắng >100°C" },
      { step: 3, label: "18 gương lục giác vàng", detail: "Cấu trúc tổ ong đường kính 6,5m từ Beryllium phủ lớp vàng siêu mỏng phản xạ hồng ngoại" },
      { step: 4, label: "Người kế nhiệm Hubble", detail: "Phóng cuối năm 2021, mang tên vị cựu Giám đốc NASA thời kỳ chương trình Apollo" },
    ],
    beats: [
      { step: 1, keyword: "Giáng sinh 2021", detail: "Tên lửa Ariane 5 rời bệ phóng Kourou đưa đài quan sát lên không gian", visual: "road" },
      { step: 2, keyword: "Gấp gọn như origami", detail: "Phải xếp gọn trong khoang mũi tên lửa rồi tự bung mở ngoài quỹ đạo", visual: "gear" },
      { step: 3, keyword: "1,5 triệu km", detail: "Bay xa gấp gần 4 lần khoảng cách từ Trái Đất tới Mặt Trăng", visual: "road" },
      { step: 4, keyword: "Điểm Lagrange L2", detail: "Quay đồng bộ theo Trái Đất tại vùng cân bằng hấp dẫn ở phía tối", visual: "orbit" },
      { step: 5, keyword: "Tấm chắn 5 lớp Kapton", detail: "Kích thước bằng sân tennis cản bức xạ nhiệt từ Mặt Trời & Trái Đất", visual: "mirror" },
      { step: 6, keyword: "Chênh nhiệt 300°C", detail: "Mặt nóng trên 100°C còn cụm cảm biến sau tấm chắn lạnh dưới -220°C", visual: "wave" },
      { step: 7, keyword: "18 mảnh lục giác", detail: "Khớp ghép hình tổ ong đường kính 6,5m lớn hơn gương Hubble nhiều lần", visual: "mirror" },
      { step: 8, keyword: "Hợp kim Beryllium", detail: "Kim loại siêu nhẹ không biến dạng ở nhiệt độ gần không tuyệt đối", visual: "gear" },
      { step: 9, keyword: "Phủ vàng nguyên chất", detail: "Lớp vàng mỏng 100 nm giúp phản xạ tối đa bức xạ hồng ngoại", visual: "mirror" },
      { step: 10, keyword: "Dịch chuyển đỏ vũ trụ", detail: "Nhìn xuyên qua lớp bụi dày đặc để thu ánh sáng từ các thiên hà cổ nhất", visual: "wave" },
      { step: 11, keyword: "Phổ khí quyển ngoại hành tinh", detail: "Phát hiện dấu vết hơi nước, CO₂ và mêtan cách hàng trăm năm ánh sáng", visual: "chart" },
      { step: 12, keyword: "3 cơ quan vũ trụ", detail: "Sản phẩm hợp tác giữa NASA, ESA và Cơ quan Vũ trụ Canada (CSA)", visual: "network" },
      { step: 13, keyword: "Hậu duệ Hubble", detail: "Chuyên săn phổ hồng ngoại sâu thay cho dải ánh sáng khả kiến cũ", visual: "orbit" },
      { step: 14, keyword: "Tên cựu Giám đốc NASA", detail: "Vinh danh nhà lãnh đạo điều hành cơ quan hàng không vũ trụ thập niên 1960", visual: "spark" },
    ],
  },
  {
    id: "ttv_extra_suez_canal",
    title: "Kênh đào Suez — Yết hầu Hàng hải Á–Âu",
    topicTag: "Địa lý & Lịch sử Kinh tế",
    domain: "sinh_dia",
    presetOwner: "pool",
    q: "Đây là công trình hàng hải nào trên thế giới? Theo dõi dữ kiện địa lý và lịch sử trong video để xác định.",
    answer: "Kênh đào Suez",
    acceptedAnswers: ["Suez", "Suez Canal"],
    explanation:
      "Kênh đào Suez dài khoảng 193 km cắt qua eo đất Suez (Ai Cập), khánh thành năm 1869 dưới sự chỉ đạo kỹ thuật của Ferdinand de Lesseps, nối Địa Trung Hải với Biển Đỏ không cần hệ thống âu tàu, rút ngắn hành trình biển Âu–Á khoảng 7.000 km.",
    media30s: "/olympia/video_pool/ttv_extra_suez_canal_30s.mp4",
    media40s: "/olympia/video_pool/ttv_extra_suez_canal_40s.mp4",
    accentColor: "#06b6d4",
    clues: [
      { step: 1, label: "Rút ngắn 7.000 km", detail: "Giúp tàu buôn tránh phải vòng qua Mũi Hảo Vọng khắc nghiệt ở cực Nam châu Phi" },
      { step: 2, label: "Không có âu tàu", detail: "Hai đầu thông trực tiếp cùng mực nước biển, đào xuyên sa mạc qua các hồ Đắng" },
      { step: 3, label: "Ferdinand de Lesseps 1869", detail: "Công trình hoàn thành sau 10 năm đào đắp nối liền Địa Trung Hải và Biển Đỏ" },
      { step: 4, label: "Tuyến 12% thương mại cầu", detail: "Đi qua eo đất Ai Cập ngăn cách hai lục địa Á – Phi, từng tắc nghẽn chấn động năm 2021" },
    ],
    beats: [
      { step: 1, keyword: "Đường vòng Nam Phi", detail: "Tàu buôn xưa phải vượt Mũi Hảo Vọng bão tố kéo dài hành trình hàng tuần", visual: "map" },
      { step: 2, keyword: "Eo đất hẹp 120–193 km", detail: "Dải cát nối châu Á và châu Phi ngăn cách hai đại dương lớn", visual: "map" },
      { step: 3, keyword: "Khởi công 1859", detail: "Hàng trăm nghìn nhân công đào xuyên sa mạc suốt đúng một thập kỷ", visual: "road" },
      { step: 4, keyword: "Ferdinand de Lesseps", detail: "Nhà ngoại giao Pháp thúc đẩy dự án xuyên eo biển thành hiện thực", visual: "orbit" },
      { step: 5, keyword: "Thông biển năm 1869", detail: "Lễ khánh thành rầm rộ đón đoàn tàu quốc tế đi qua lần đầu", visual: "spark" },
      { step: 6, keyword: "Địa Trung Hải ↔ Biển Đỏ", detail: "Nối Port Said ở phía bắc tới vịnh ở đầu phía nam Ấn Độ Dương", visual: "map" },
      { step: 7, keyword: "Không cần âu tàu", detail: "Nước biển chảy thông suốt vì hai đầu có mực nước ngang bằng nhau", visual: "wave" },
      { step: 8, keyword: "Chuỗi Hồ Đắng", detail: "Tận dụng lòng hồ muối tự nhiên dọc hành lang giảm khối lượng đào", visual: "map" },
      { step: 9, keyword: "Tiết kiệm 7.000 km", detail: "Cắt giảm gần nửa quãng đường vận tải biển từ châu Âu sang châu Á", visual: "road" },
      { step: 10, keyword: "12% thương mại toàn cầu", detail: "Hơn một phần mười hàng hóa container quốc tế đi qua nút cổ chai này", visual: "chart" },
      { step: 11, keyword: "Quốc hữu hóa 1956", detail: "Tổng thống Nasser tiếp quản quyền kiểm soát chủ quyền tại Ai Cập", visual: "network" },
      { step: 12, keyword: "Mở rộng làn kép 2015", detail: "Đào thêm luồng song song giúp tàu hai chiều lưu thông nhanh hơn", visual: "road" },
      { step: 13, keyword: "Sự cố Ever Given 2021", detail: "Siêu tàu mắc cạn xoay ngang làm tê liệt chuỗi cung ứng suốt 6 ngày", visual: "gear" },
      { step: 14, keyword: "Yết hầu hàng hải Ai Cập", detail: "Tuyến thủy nhân tạo huyết mạch bậc nhất nối liền hai lục địa Á–Âu", visual: "spark" },
    ],
  },
  {
    id: "ttv_extra_crispr_cas9",
    title: "Công nghệ Chỉnh sửa Gen CRISPR-Cas9",
    topicTag: "Sinh học Phân tử",
    domain: "sinh_dia",
    presetOwner: "pool",
    q: "Đây là công nghệ sinh học đột phá nào? Quan sát cơ chế phân tử trong video để gọi tên chính xác.",
    answer: "CRISPR-Cas9",
    acceptedAnswers: ["CRISPR", "CRISPR Cas9", "Công nghệ CRISPR-Cas9"],
    explanation:
      "CRISPR-Cas9 bắt nguồn từ hệ miễn dịch thích nghi chống virus của vi khuẩn, sử dụng RNA dẫn đường (sgRNA) đưa enzyme Cas9 cắt chính xác chuỗi DNA tại vị trí mong muốn. Emmanuelle Charpentier và Jennifer Doudna nhận giải Nobel Hóa học 2020 nhờ phát minh này.",
    media30s: "/olympia/video_pool/ttv_extra_crispr_cas9_30s.mp4",
    media40s: "/olympia/video_pool/ttv_extra_crispr_cas9_40s.mp4",
    accentColor: "#a855f7",
    clues: [
      { step: 1, label: "Ký ức miễn dịch vi khuẩn", detail: "Vi khuẩn lưu giữ đoạn mã virus cũ thành các cụm trình tự lặp ngắn để tự vệ" },
      { step: 2, label: "RNA dẫn đường (sgRNA)", detail: "Chuỗi đơn 20 nucleotit đóng vai trò 'GPS phân tử' dò tìm đúng địa chỉ DNA mục tiêu" },
      { step: 3, label: "Kéo cắt phân tử Cas9", detail: "Cắt đứt mạch kép DNA ngay cạnh trình tự PAM để xóa, sửa hoặc chèn đoạn gen mới" },
      { step: 4, label: "Nobel Hóa học 2020", detail: "Thành tựu của hai nữ khoa học gia Emmanuelle Charpentier và Jennifer Doudna" },
    ],
    beats: [
      { step: 1, keyword: "Vi khuẩn chống thực khuẩn thể", detail: "Sinh vật đơn bào phải tự vệ liên tục trước các đợt tấn công của virus", visual: "dna" },
      { step: 2, keyword: "Cụm lặp lại ngắn (1987)", detail: "Phát hiện các đoạn DNA lặp cách đều kỳ lạ trong bộ gen vi khuẩn E. coli", visual: "dna" },
      { step: 3, keyword: "Kho lưu trữ ký ức", detail: "Chèn đoạn mã kẻ thù cũ vào bộ gen như bộ sưu tập dấu vân tay", visual: "network" },
      { step: 4, keyword: "Bản sao RNA dẫn đường", detail: "Tạo mảnh ngắn khớp bổ sung 20 nucleotit làm kim chỉ nam dò tìm", visual: "dna" },
      { step: 5, keyword: "Tín hiệu nhận diện PAM", detail: "Quét dọc chuỗi xoắn kép đến khi gặp bộ ba chữ cái định vị đặc trưng", visual: "mirror" },
      { step: 6, keyword: "Phân tử Cas9 vào vị trí", detail: "Enzyme mở khóa xoắn kép tại đúng tọa độ đã lập trình sẵn", visual: "gear" },
      { step: 7, keyword: "Lưỡi kéo cắt mạch kép", detail: "Hai miền cắt HNH và RuvC cắt đứt đồng thời cả hai sợi DNA", visual: "spark" },
      { step: 8, keyword: "Sửa lỗi hay chèn mã mới", detail: "Tế bào tự vá mạch đứt để vô hiệu hóa hoặc thay thế đoạn gen bệnh", visual: "dna" },
      { step: 9, keyword: "Bước ngoặt sgRNA (2012)", detail: "Gộp tracrRNA và crRNA thành một sợi dẫn duy nhất dễ lập trình", visual: "network" },
      { step: 10, keyword: "Emmanuelle Charpentier", detail: "Nhà vi sinh học Pháp giải mã cơ chế tracrRNA ở liên cầu khuẩn", visual: "orbit" },
      { step: 11, keyword: "Jennifer Doudna", detail: "Nhà hóa sinh Mỹ cùng hợp tác biến cơ chế tự nhiên thành công cụ chỉnh sửa", visual: "orbit" },
      { step: 12, keyword: "Ứng dụng y học & nông nghiệp", detail: "Điều trị thiếu máu hồng cầu hình liềm và tạo cây trồng kháng sâu bệnh", visual: "chart" },
      { step: 13, keyword: "Nobel Hóa học 2020", detail: "Cột mốc lịch sử khi hai nữ khoa học gia cùng chia sẻ giải thưởng cao quý", visual: "spark" },
      { step: 14, keyword: "'Cây kéo cắt sửa gen'", detail: "Tên viết tắt ghép giữa cụm lặp DNA và protein liên kết số 9", visual: "dna" },
    ],
  },
  {
    id: "ttv_extra_silk_road",
    title: "Con đường Tơ lụa (Silk Road)",
    topicTag: "Lịch sử Văn minh Thế giới",
    domain: "van_su",
    presetOwner: "pool",
    q: "Đây là tuyến giao thương lịch sử nào? Quan sát hành trình qua các ốc đảo và dòng trao đổi văn hóa trong video.",
    answer: "Con đường Tơ lụa",
    acceptedAnswers: ["Silk Road", "Đường Tơ lụa"],
    explanation:
      "Con đường Tơ lụa hình thành từ thời nhà Hán (nhờ chuyến đi sứ của Trương Khiên thế kỷ II TCN), nối Trường An qua sa mạc Taklamakan, Samarkand, Ba Tư tới Địa Trung Hải; tên gọi 'Seidenstraße' do nhà địa lý Đức Ferdinand von Richthofen đặt năm 1877.",
    media30s: "/olympia/video_pool/ttv_extra_silk_road_30s.mp4",
    media40s: "/olympia/video_pool/ttv_extra_silk_road_40s.mp4",
    accentColor: "#f97316",
    clues: [
      { step: 1, label: "Chuỗi ốc đảo Trung Á", detail: "Những đoàn lạc đà hai bướu men theo rìa sa mạc Taklamakan tới Samarkand và Bukhara" },
      { step: 2, label: "Giao thoa văn minh", detail: "Không chỉ trao đổi hàng hóa xa xỉ mà còn truyền bá giấy, thuốc súng, la bàn và tôn giáo" },
      { step: 3, label: "Trường An → Địa Trung Hải", detail: "Mạng lưới bộ lộ nối kinh đô phương Đông thời Hán–Đường với đế chế La Mã & Ba Tư" },
      { step: 4, label: "Thuật ngữ năm 1877", detail: "Nhà địa lý Đức Richthofen đặt tên theo loại vải dệt quý giá nhất từng đi qua tuyến đường này" },
    ],
    beats: [
      { step: 1, keyword: "Chuyến sứ Trương Khiên", detail: "Thế kỷ II TCN triều Hán cử sứ giả tiến về Tây Vực mở lối liên thông", visual: "road" },
      { step: 2, keyword: "Kinh đô Trường An", detail: "Điểm xuất phát của hàng vạn đoàn thương buôn hướng về phương Tây", visual: "map" },
      { step: 3, keyword: "Lạc đà hai bướu", detail: "Chở nặng hàng hóa băng qua cái lạnh đêm và cát nóng ban ngày", visual: "road" },
      { step: 4, keyword: "Sa mạc Taklamakan", detail: "Các trạm dừng men theo rìa bắc–nam 'biển cát không lối về'", visual: "map" },
      { step: 5, keyword: "Chuỗi ốc đảo Đôn Hoàng", detail: "Phố chợ, hang đá và kho dự trữ nước quý giá giữa thảo nguyên khô cằn", visual: "orbit" },
      { step: 6, keyword: "Đỉnh Pamir hùng vĩ", detail: "Đoàn thồ vượt những đèo cao trên bốn nghìn mét sang Trung Á", visual: "road" },
      { step: 7, keyword: "Samarkand & Bukhara", detail: "Những đô thị ngã ba rực rỡ giao dịch ngọc, hương liệu và gốm sứ", visual: "network" },
      { step: 8, keyword: "Đế chế Ba Tư – La Mã", detail: "Vải quý phương Đông trở thành món xa xỉ phẩm tại thành Rome cổ đại", visual: "map" },
      { step: 9, keyword: "Tuyến hàng hải song hành", detail: "Mở rộng thêm nhánh đường biển qua Ấn Độ Dương & Đông Nam Á", visual: "wave" },
      { step: 10, keyword: "Tứ đại phát minh", detail: "Kỹ thuật làm giấy, thuốc súng, in ấn và la bàn theo thương nhân lan tỏa", visual: "spark" },
      { step: 11, keyword: "Giao lưu tôn giáo", detail: "Phật giáo, Hồi giáo và văn hóa Ba Tư hòa quyện dọc hành lang", visual: "orbit" },
      { step: 12, keyword: "Hơn 1.500 năm hưng thịnh", detail: "Nối liền Đông – Tây qua nhiều triều đại trước kỷ nguyên Đại phát kiến địa lý", visual: "chart" },
      { step: 13, keyword: "Ferdinand von Richthofen", detail: "Nhà địa lý Đức lần đầu đặt tên 'Seidenstraße' vào năm 1877", visual: "mirror" },
      { step: 14, keyword: "Mặt hàng dệt quý hiếm", detail: "Gắn với chất liệu sợi óng ánh mềm nhẹ làm nên tên gọi tuyến đường", visual: "spark" },
    ],
  },
  {
    id: "ttv_extra_fourier_transform",
    title: "Biến đổi Fourier (Fourier Transform)",
    topicTag: "Toán học & Tín hiệu số",
    domain: "toan_tin",
    presetOwner: "pool",
    q: "Đây là phép toán / công cụ toán học nào? Theo dõi quá trình phân tách sóng trong video để đưa ra đáp án.",
    answer: "Biến đổi Fourier",
    acceptedAnswers: ["Fourier Transform", "Phép biến đổi Fourier", "Chuỗi Fourier"],
    explanation:
      "Biến đổi Fourier phân rã một tín hiệu phức hợp phụ thuộc thời gian thành tổ hợp các sóng sin và cosin ở các tần số thành phần (miền tần số). Khởi nguồn từ nghiên cứu truyền nhiệt năm 1822 của nhà toán học Pháp Joseph Fourier, phiên bản nhanh FFT là trái tim của MP3, JPEG, MRI và 5G.",
    media30s: "/olympia/video_pool/ttv_extra_fourier_transform_30s.mp4",
    media40s: "/olympia/video_pool/ttv_extra_fourier_transform_40s.mp4",
    accentColor: "#818cf8",
    clues: [
      { step: 1, label: "Tách hợp âm thành nốt đơn", detail: "Giống như lăng kính tách ánh sáng trắng, phép toán tách tín hiệu hỗn hợp thành các phổ tần số" },
      { step: 2, label: "Miền thời gian → Tần số", detail: "Chuyển hàm f(t) thành tổng tích phân của các hàm điều hòa e^{-iωt}" },
      { step: 3, label: "Phương trình truyền nhiệt 1822", detail: "Được đề xuất bởi một nhà toán học–vật lý người Pháp từng theo Napoléon sang Ai Cập" },
      { step: 4, label: "Nền tảng nén FFT hiện đại", detail: "Thuật toán Cooley–Tukey (FFT) vận hành mọi định dạng JPEG, MP3, máy chụp MRI và mạng Wi-Fi" },
    ],
    beats: [
      { step: 1, keyword: "Hợp âm rối rắm", detail: "Một dao động thực tế là chồng chất của hàng chục sóng đơn cùng lúc", visual: "wave" },
      { step: 2, keyword: "Lăng kính quang học", detail: "Ví như ánh sáng trắng tách ra bảy sắc cầu vồng khi đi qua lăng kính", visual: "mirror" },
      { step: 3, keyword: "Tổng sóng Sin & Cosin", detail: "Mọi hàm tuần hoàn phức tạp đều ghép lại được từ các sóng hình sin thuần", visual: "wave" },
      { step: 4, keyword: "Vòng tròn xoay đơn vị", detail: "Quấn tín hiệu quanh gốc tọa độ với tốc độ góc thay đổi e^{-iωt}", visual: "orbit" },
      { step: 5, keyword: "Tìm trọng tâm cộng hưởng", detail: "Khi tần số quấn trùng tần số ẩn, tâm hình vọt lệch ra thành đỉnh phổ", visual: "orbit" },
      { step: 6, keyword: "Thời gian → Tần số", detail: "Đổi góc nhìn từ biến số t sang trục biên độ theo từng tần số f", visual: "chart" },
      { step: 7, keyword: "Phép biến đổi ngược", detail: "Tổng hợp từ phổ tần số để khôi phục nguyên vẹn tín hiệu ban đầu", visual: "gear" },
      { step: 8, keyword: "Truyền nhiệt năm 1822", detail: "Ra đời từ công trình Théorie analytique de la chaleur ở Pháp", visual: "road" },
      { step: 9, keyword: "Nhà toán học theo Napoléon", detail: "Tác giả từng làm Thống đốc Hạ Ai Cập trước khi viết kiệt tác giải tích", visual: "map" },
      { step: 10, keyword: "Thuật toán FFT (1965)", detail: "Cooley và Tukey giảm độ phức tạp từ N² xuống N·log₂N siêu nhanh", visual: "network" },
      { step: 11, keyword: "Âm thanh MP3 & lọc nhiễu", detail: "Cắt bỏ tần số tai người không nghe thấy giúp giảm dung lượng gấp 10 lần", visual: "wave" },
      { step: 12, keyword: "Ảnh JPEG & y tế MRI", detail: "Biến đổi không gian sóng từ trường thành lát cắt cơ thể sắc nét", visual: "chart" },
      { step: 13, keyword: "Mạng Wi-Fi & 5G (OFDM)", detail: "Chia phổ vô tuyến thành hàng trăm sóng mang con trực giao chống nhiễu", visual: "network" },
      { step: 14, keyword: "Công cụ phân tích phổ", detail: "Mang họ vị bác học Joseph người Pháp, đặt nền móng xử lý tín hiệu số", visual: "spark" },
    ],
  },
  {
    id: "ttv_extra_circular_economy",
    title: "Kinh tế Tuần hoàn (Circular Economy)",
    topicTag: "Kinh tế & Phát triển Bền vững",
    domain: "hieu_biet_chung",
    presetOwner: "pool",
    q: "Đây là mô hình kinh tế nào? Quan sát sự chuyển dịch chu trình vật liệu từ đường thẳng sang vòng khép kín trong video.",
    answer: "Kinh tế tuần hoàn",
    acceptedAnswers: ["Circular Economy", "Mô hình kinh tế tuần hoàn"],
    explanation:
      "Kinh tế tuần hoàn thay thế mô hình tuyến tính 'Khai thác – Sản xuất – Thải bỏ' bằng hệ thống khép kín: thiết kế ngay từ đầu để sửa chữa, tái sử dụng, tái sản xuất và tái chế (Sơ đồ Cánh bướm của Ellen MacArthur Foundation), giữ vật liệu lưu thông tối đa.",
    media30s: "/olympia/video_pool/ttv_extra_circular_economy_30s.mp4",
    media40s: "/olympia/video_pool/ttv_extra_circular_economy_40s.mp4",
    accentColor: "#10b981",
    clues: [
      { step: 1, label: "Phá vỡ đường thẳng", detail: "Chống lại chu trình tuyến tính 'Take – Make – Dispose' gây cạn kiệt tài nguyên" },
      { step: 2, label: "Rác thải là tài nguyên", detail: "Phụ phẩm của ngành công nghiệp này trở thành đầu vào nguyên liệu của chu trình khác" },
      { step: 3, label: "Hai chu trình Sinh–Kỹ thuật", detail: "Minh họa nổi tiếng qua 'Sơ đồ Cánh bướm' của Quỹ Ellen MacArthur" },
      { step: 4, label: "Thiết kế lại – Tái sử dụng", detail: "Mở rộng 3R truyền thống thành mô hình tăng trưởng khép kín vòng đời sản phẩm" },
    ],
    beats: [
      { step: 1, keyword: "Lối mòn một chiều", detail: "Khai thác tài nguyên → Sản xuất dùng ngắn → Vứt bỏ thành rác thải", visual: "road" },
      { step: 2, keyword: "Cạn kiệt nguyên liệu thô", detail: "Núi rác thải và khí thải tăng vọt vượt sức chịu tải của hệ sinh thái", visual: "chart" },
      { step: 3, keyword: "Bẻ cong thành vòng tròn", detail: "Xóa bỏ điểm cuối 'rác thải' để nối quay trở lại điểm đầu sản xuất", visual: "orbit" },
      { step: 4, keyword: "Thiết kế cho độ bền", detail: "Module tháo rời dễ dàng ngay từ bản vẽ thay vì gắn keo bỏ đi", visual: "gear" },
      { step: 5, keyword: "Chia sẻ & Thuê dịch vụ", detail: "Tối ưu tần suất sử dụng thay vì mỗi người sở hữu thiết bị nằm không", visual: "network" },
      { step: 6, keyword: "Sửa chữa & Tân trang", detail: "Thay linh kiện hao mòn giúp kéo dài vòng đời sản phẩm gấp nhiều lần", visual: "gear" },
      { step: 7, keyword: "Tái sản xuất chuẩn gốc", detail: "Phục hồi máy móc cũ đạt tiêu chuẩn chất lượng tương đương mới", visual: "orbit" },
      { step: 8, keyword: "Phụ phẩm thành đầu vào", detail: "Chất thải của nhà máy này trở thành nguyên liệu cho dây chuyền khác", visual: "network" },
      { step: 9, keyword: "Chu trình Sinh học", detail: "Vật chất hữu cơ tự phân hủy hoàn lại dưỡng chất tái tạo cho đất", visual: "dna" },
      { step: 10, keyword: "Chu trình Kỹ thuật", detail: "Kim loại, nhựa, linh kiện được thu hồi quay vòng liên tục không mất chất", visual: "gear" },
      { step: 11, keyword: "Sơ đồ Cánh bướm", detail: "Biểu đồ hai cánh nổi tiếng hệ thống hóa hai luồng vật chất song song", visual: "mirror" },
      { step: 12, keyword: "Quỹ Ellen MacArthur", detail: "Tổ chức thúc đẩy khung lý thuyết và chuẩn mực đo lường toàn cầu", visual: "orbit" },
      { step: 13, keyword: "Năng lượng tái tạo", detail: "Toàn bộ chuỗi vận hành chuyển sang điện sạch giảm dấu chân carbon", visual: "wave" },
      { step: 14, keyword: "Tăng trưởng khép kín", detail: "Hệ thống phát triển kinh tế giữ tài nguyên lưu thông tối đa không bỏ phí", visual: "spark" },
    ],
  },
  // ── 11 MRC FTU 4-Match Expansion Video Topics (7 × 30s + 4 × 40s; paired with ttv_mrc_brand_positioning = 8×30s + 4×40s) ──
  {
    id: "ttv_mrc_w1_consumer_insight",
    title: "Consumer Insight (Sự thật ngầm hiểu)",
    topicTag: "Nghiên cứu Thị trường · MRC FTU",
    domain: "hieu_biet_chung",
    presetOwner: "mrc_ftu",
    q: "Đây là khái niệm cốt lõi nào trong Nghiên cứu thị trường & Marketing? Quan sát hành trình đào sâu tâm lý người tiêu dùng trong video.",
    answer: "Consumer Insight",
    acceptedAnswers: ["Consumer Insight", "Insight", "Sự thật ngầm hiểu"],
    explanation:
      "Consumer Insight (Sự thật ngầm hiểu) là động cơ, nỗi trăn trở hoặc mâu thuẫn tâm lý ẩn sâu bên dưới hành vi bề mặt của người tiêu dùng, hội tụ 3 yếu tố: Truth (Sự thật), Motivation (Động cơ) và Tension (Điểm căng thẳng).",
    media30s: "/olympia/video_pool/ttv_mrc_w1_consumer_insight_30s.mp4",
    media40s: "/olympia/video_pool/ttv_mrc_w1_consumer_insight_40s.mp4",
    accentColor: "#f59e0b",
    clues: [
      { step: 1, label: "Dưới bề mặt hành vi", detail: "Không phải điều khách hàng nói miệng, mà là lý do thực sự ẩn sau quyết định mua" },
      { step: 2, label: "Bộ ba Truth – Motivation – Tension", detail: "Kết hợp sự thật đời sống, khao khát nội tâm và rào cản căng thẳng" },
      { step: 3, label: "Khai thác qua phỏng vấn sâu", detail: "Thường tìm ra bằng kỹ thuật '5 Tại sao' (5 Whys), IDI và quan sát thực địa" },
      { step: 4, label: "Đòn bẩy chiến dịch triệu view", detail: "Nền tảng cảm xúc tạo nên những chiến dịch kinh điển như 'Đi để trở về' của Biti's" },
    ],
    beats: [
      { step: 1, keyword: "Tảng băng trôi hành vi", detail: "Phần nổi là số liệu mua hàng, phần chìm là cảm xúc chưa nói thành lời", visual: "mirror" },
      { step: 2, keyword: "Câu hỏi 'Tại sao?'", detail: "Đào sâu qua 5 tầng nguyên nhân để chạm tới động cơ gốc rễ", visual: "orbit" },
      { step: 3, keyword: "Điểm căng thẳng (Tension)", detail: "Mâu thuẫn giữa điều người dùng mong muốn và rào cản thực tế hàng ngày", visual: "wave" },
      { step: 4, keyword: "Phỏng vấn sâu & Quan sát", detail: "Lắng nghe câu chuyện thật thay vì chỉ nhìn bảng thống kê khô cứng", visual: "network" },
      { step: 5, keyword: "Sự thật ngầm hiểu", detail: "Khoảnh khắc 'À há!' khiến khách hàng cảm thấy thương hiệu hiểu mình nhất", visual: "spark" },
    ],
  },
  {
    id: "ttv_mrc_w2_ab_testing",
    title: "Thử nghiệm A/B (A/B Testing)",
    topicTag: "Phân tích Dữ liệu · MRC FTU",
    domain: "toan_tin",
    presetOwner: "mrc_ftu",
    q: "Đây là phương pháp thử nghiệm tối ưu hóa dữ liệu nào? Quan sát cách chia đôi lưu lượng người dùng và so sánh chuyển đổi trong video.",
    answer: "Thử nghiệm A/B",
    acceptedAnswers: ["Thử nghiệm A/B", "A/B Testing", "Split Testing", "AB Testing"],
    explanation:
      "Thử nghiệm A/B (A/B Testing / Split Testing) chia ngẫu nhiên người dùng thành hai nhóm độc lập để trải nghiệm đồng thời phiên bản A (đối chứng) và phiên bản B (biến thể), sau đó kiểm định thống kê p-value nhằm chọn phương án tối ưu.",
    media30s: "/olympia/video_pool/ttv_mrc_w2_ab_testing_30s.mp4",
    media40s: "/olympia/video_pool/ttv_mrc_w2_ab_testing_40s.mp4",
    accentColor: "#38bdf8",
    clues: [
      { step: 1, label: "Chia đôi ngẫu nhiên 50/50", detail: "Phân bổ đồng thời lưu lượng truy cập vào hai nhánh độc lập để tránh thiên lệch" },
      { step: 2, label: "Đổi đúng 1 biến số", detail: "So sánh nhóm đối chứng (Control) với nhóm biến thể (Variant) về nút CTA hoặc tiêu đề" },
      { step: 3, label: "Kiểm định p-value < 0,05", detail: "Đảm bảo chênh lệch tỷ lệ chuyển đổi (CR) có ý nghĩa thống kê chứ không do may rủi" },
      { step: 4, label: "Vũ khí tối ưu tăng trưởng số", detail: "Được Google, Netflix, Shopee chạy hàng nghìn thử nghiệm song song mỗi ngày" },
    ],
    beats: [
      { step: 1, keyword: "Tách luồng 50 / 50", detail: "Chia ngẫu nhiên người truy cập vào hai phiên bản giao diện song song", visual: "network" },
      { step: 2, keyword: "Nhóm A (Đối chứng)", detail: "Giữ nguyên thiết kế gốc làm mốc so sánh chuẩn mực ban đầu", visual: "chart" },
      { step: 3, keyword: "Nhóm B (Biến thể)", detail: "Thay đổi duy nhất một yếu tố như màu nút, tiêu đề hoặc mức giá", visual: "mirror" },
      { step: 4, keyword: "Đo lường CTR & CR", detail: "Thu thập dữ liệu thực tế và kiểm định giả thuyết với mức ý nghĩa 5%", visual: "wave" },
      { step: 5, keyword: "Chọn bản thắng cuộc", detail: "Triển khai phiên bản đạt hiệu quả vượt trội cho 100% người dùng", visual: "spark" },
    ],
  },
  {
    id: "ttv_mrc_w2_omnichannel",
    title: "Bán hàng Đa kênh (Omnichannel)",
    topicTag: "Thương mại & Bán lẻ · MRC FTU",
    domain: "hieu_biet_chung",
    presetOwner: "mrc_ftu",
    q: "Đây là mô hình trải nghiệm bán lẻ tích hợp nào? Quan sát cách dữ liệu khách hàng đồng bộ xuyên suốt các điểm chạm trong video.",
    answer: "Bán hàng đa kênh",
    acceptedAnswers: ["Bán hàng đa kênh", "Omnichannel", "Tiếp thị đa kênh", "Omnichannel Retail"],
    explanation:
      "Bán hàng đa kênh hợp nhất (Omnichannel) kết nối liền mạch cửa hàng vật lý, website, ứng dụng di động, mạng xã hội và tổng đài trên một hồ sơ dữ liệu khách hàng duy nhất (CDP), đặt khách hàng làm trung tâm.",
    media30s: "/olympia/video_pool/ttv_mrc_w2_omnichannel_30s.mp4",
    media40s: "/olympia/video_pool/ttv_mrc_w2_omnichannel_40s.mp4",
    accentColor: "#22d3ee",
    clues: [
      { step: 1, label: "Khách hàng ở tâm điểm", detail: "Vượt xa Multichannel rời rạc bằng cách liên thông toàn bộ kênh bán" },
      { step: 2, label: "Online ↔ Offline liền mạch", detail: "Xem trên app, đặt trên web, nhận hàng tại cửa hàng (BOPIS) không đứt gãy" },
      { step: 3, label: "Một hồ sơ dữ liệu duy nhất", detail: "Đồng bộ giỏ hàng, lịch sử mua và điểm thưởng thời gian thực qua CDP" },
      { step: 4, label: "Chuẩn mực bán lẻ hiện đại", detail: "Tối ưu hành trình khách hàng xuyên suốt từ nhận biết tới hậu mãi" },
    ],
    beats: [
      { step: 1, keyword: "Nhiều kênh rời rạc", detail: "Cửa hàng, website, ứng dụng hoạt động tách biệt khiến trải nghiệm đứt đoạn", visual: "network" },
      { step: 2, keyword: "Hợp nhất dữ liệu CDP", detail: "Kết nối mọi điểm chạm về chung một hồ sơ khách hàng duy nhất", visual: "orbit" },
      { step: 3, keyword: "Mua trực tuyến – Nhận tại quầy", detail: "Chuyển đổi mượt mà giữa điện thoại, máy tính và cửa hàng vật lý", visual: "road" },
      { step: 4, keyword: "Trải nghiệm đồng nhất", detail: "Ưu đãi, giỏ hàng và hỗ trợ cá nhân hóa khớp nhau ở mọi nơi", visual: "gear" },
      { step: 5, keyword: "Liên thông toàn kênh", detail: "Mô hình bán lẻ hiện đại đặt trải nghiệm khách hàng ở vị trí trung tâm", visual: "spark" },
    ],
  },
  {
    id: "ttv_mrc_w3_nps_loyalty",
    title: "Chỉ số Đo lường Sự trung thành NPS",
    topicTag: "Đo lường Khách hàng · MRC FTU",
    domain: "toan_tin",
    presetOwner: "mrc_ftu",
    q: "Đây là chỉ số đo lường mức độ trung thành khách hàng nổi tiếng nào? Quan sát thang điểm 0–10 và cách tính hiệu số trong video.",
    answer: "NPS",
    acceptedAnswers: ["NPS", "Net Promoter Score", "Chỉ số NPS", "Chỉ số đo lường sự hài lòng NPS"],
    explanation:
      "NPS (Net Promoter Score) do Fred Reichheld (Bain & Company) đề xuất năm 2003, dựa trên một câu hỏi duy nhất trên thang 0–10 về mức độ sẵn sàng giới thiệu thương hiệu; công thức: NPS = % Promoters (9–10) − % Detractors (0–6), nhận giá trị từ −100 đến +100.",
    media30s: "/olympia/video_pool/ttv_mrc_w3_nps_loyalty_30s.mp4",
    media40s: "/olympia/video_pool/ttv_mrc_w3_nps_loyalty_40s.mp4",
    accentColor: "#a855f7",
    clues: [
      { step: 1, label: "Một câu hỏi duy nhất", detail: "'Bạn có sẵn sàng giới thiệu thương hiệu này cho bạn bè không?' trên thang 0–10" },
      { step: 2, label: "Chia 3 nhóm đáp viên", detail: "Detractors (0–6), Passives (7–8) và Promoters (9–10)" },
      { step: 3, label: "Thang kết quả −100 đến +100", detail: "Tính bằng tỷ lệ % Người ủng hộ trừ đi tỷ lệ % Người không hài lòng" },
      { step: 4, label: "Ra đời năm 2003 (Bain & Co)", detail: "Được hơn 2/3 doanh nghiệp Fortune 1000 dùng theo dõi sức khỏe khách hàng" },
    ],
    beats: [
      { step: 1, keyword: "Thang điểm 0 đến 10", detail: "Đo mức độ sẵn sàng giới thiệu sản phẩm cho người thân, đồng nghiệp", visual: "chart" },
      { step: 2, keyword: "Nhóm 0–6: Detractors", detail: "Khách hàng chưa hài lòng, có nguy cơ rời bỏ hoặc phản hồi tiêu cực", visual: "wave" },
      { step: 3, keyword: "Nhóm 7–8: Passives", detail: "Khách hàng trung lập, dễ chuyển sang đối thủ nếu có ưu đãi tốt hơn", visual: "mirror" },
      { step: 4, keyword: "Nhóm 9–10: Promoters", detail: "Khách hàng trung thành nhiệt thành, chủ động lan tỏa thương hiệu", visual: "orbit" },
      { step: 5, keyword: "% Promoters − % Detractors", detail: "Chỉ số 3 chữ cái kinh điển đo lường sức mạnh truyền miệng thương hiệu", visual: "spark" },
    ],
  },
  {
    id: "ttv_mrc_w3_social_listening",
    title: "Lắng nghe Mạng xã hội (Social Listening)",
    topicTag: "Dữ liệu Số · MRC FTU",
    domain: "hieu_biet_chung",
    presetOwner: "mrc_ftu",
    q: "Đây là phương pháp thu thập và phân tích dữ liệu mạng xã hội nào? Quan sát quy trình quét thảo luận và phân loại cảm xúc trong video.",
    answer: "Lắng nghe mạng xã hội",
    acceptedAnswers: ["Lắng nghe mạng xã hội", "Social Listening", "Social Media Listening"],
    explanation:
      "Lắng nghe mạng xã hội (Social Listening) là quá trình thu thập, theo dõi và phân tích hàng triệu thảo luận tự nhiên về thương hiệu, đối thủ và xu hướng ngành hàng trên Facebook, TikTok, YouTube, diễn đàn để đo Share of Voice và Sentiment.",
    media30s: "/olympia/video_pool/ttv_mrc_w3_social_listening_30s.mp4",
    media40s: "/olympia/video_pool/ttv_mrc_w3_social_listening_40s.mp4",
    accentColor: "#ec4899",
    clues: [
      { step: 1, label: "Thu thập thảo luận tự nhiên", detail: "Quét từ khóa, hashtag, bình luận trên Facebook, TikTok, YouTube, diễn đàn" },
      { step: 2, label: "Phân tích cảm xúc (Sentiment)", detail: "Phân loại luồng dư luận thành Tích cực, Trung tính và Tiêu cực theo thời gian thực" },
      { step: 3, label: "Cảnh báo khủng hoảng sớm", detail: "Phát hiện làn sóng phàn nàn bất thường và đo thị phần thảo luận (SOV)" },
      { step: 4, label: "Nền tảng phổ biến tại VN", detail: "Gắn liền với các công cụ như Buzzmetrics, YouNet Media, Kompa" },
    ],
    beats: [
      { step: 1, keyword: "Hàng triệu bình luận số", detail: "Dữ liệu phi cấu trúc sinh ra từng giây trên TikTok, Facebook, diễn đàn", visual: "network" },
      { step: 2, keyword: "Bộ lọc từ khóa & AI NLP", detail: "Thu gom toàn bộ đề cập về thương hiệu, sản phẩm và đối thủ cạnh tranh", visual: "gear" },
      { step: 3, keyword: "Phân loại Sentiment", detail: "Tách sắc thái Tích cực – Trung tính – Tiêu cực để chấm điểm chỉ số cảm xúc", visual: "chart" },
      { step: 4, keyword: "Đo Share of Voice", detail: "So sánh độ phủ thảo luận chiến dịch và phát hiện sớm nguy cơ khủng hoảng", visual: "wave" },
      { step: 5, keyword: "Thấu hiểu tiếng nói cộng đồng", detail: "Biến dữ liệu hội thoại trực tuyến thành insight hành động tức thì", visual: "spark" },
    ],
  },
  {
    id: "ttv_mrc_m1_big_data_rfm",
    title: "Mô hình Phân khúc Khách hàng RFM",
    topicTag: "Phân tích CRM · MRC FTU",
    domain: "toan_tin",
    presetOwner: "mrc_ftu",
    q: "Đây là mô hình phân nhóm khách hàng kinh điển nào trong CRM & phân tích dữ liệu bán lẻ? Quan sát 3 trục dữ liệu giao dịch trong video.",
    answer: "RFM",
    acceptedAnswers: ["RFM", "Mô hình RFM", "Phân khúc RFM", "RFM Analysis"],
    explanation:
      "Mô hình RFM phân khúc khách hàng dựa trên 3 biến số hành vi giao dịch thực tế: Recency (Thời gian mua gần nhất), Frequency (Tần suất mua hàng) và Monetary (Tổng giá trị chi tiêu), giúp nhận diện nhóm Champions hay nhóm có nguy cơ rời bỏ.",
    media30s: "/olympia/video_pool/ttv_mrc_m1_big_data_rfm_30s.mp4",
    media40s: "/olympia/video_pool/ttv_mrc_m1_big_data_rfm_40s.mp4",
    accentColor: "#6366f1",
    clues: [
      { step: 1, label: "Trục R — Recency", detail: "Đo khoảng thời gian kể từ lần mua hàng gần đây nhất của khách" },
      { step: 2, label: "Trục F — Frequency", detail: "Đo tần suất lặp lại số đơn hàng trong một chu kỳ phân tích" },
      { step: 3, label: "Trục M — Monetary", detail: "Đo tổng số tiền khách hàng đã chi tiêu mang lại cho doanh nghiệp" },
      { step: 4, label: "Chấm điểm 1–5 phân nhóm VIP", detail: "Tách rõ nhóm Champions, Loyal, At Risk để cá nhân hóa ưu đãi CRM" },
    ],
    beats: [
      { step: 1, keyword: "Lịch sử giao dịch CRM", detail: "Khai thác dữ liệu mua hàng thực tế thay vì chỉ dựa vào nhân khẩu học", visual: "chart" },
      { step: 2, keyword: "Recency (Gần đây)", detail: "Khách vừa mua hôm qua có xác suất quay lại cao hơn khách bỏ bẵng 6 tháng", visual: "orbit" },
      { step: 3, keyword: "Frequency (Tần suất)", detail: "Số lần mua lặp lại phản ánh thói quen và mức độ gắn kết thương hiệu", visual: "wave" },
      { step: 4, keyword: "Monetary (Chi tiêu)", detail: "Tổng giá trị đơn hàng xác định đóng góp doanh thu của từng tệp khách", visual: "gear" },
      { step: 5, keyword: "Bộ ba chữ cái R – F – M", detail: "Khung phân khúc chuẩn vàng tối ưu giữ chân và chăm sóc khách hàng VIP", visual: "spark" },
    ],
  },
  {
    id: "ttv_mrc_m1_livestream_commerce",
    title: "Thương mại Giải trí (Shoppertainment)",
    topicTag: "Kinh tế Số · MRC FTU",
    domain: "hieu_biet_chung",
    presetOwner: "mrc_ftu",
    q: "Đây là xu hướng thương mại điện tử bùng nổ kết hợp nội dung giải trí và mua sắm trực tiếp nào? Quan sát mô hình tăng trưởng trong video.",
    answer: "Shoppertainment",
    acceptedAnswers: ["Shoppertainment", "Livestream Commerce", "Thương mại giải trí", "Mua sắm kết hợp giải trí"],
    explanation:
      "Shoppertainment (Shopping + Entertainment) kết hợp video ngắn, phát sóng trực tiếp (livestream) và tương tác KOC/KOL theo thời gian thực để khơi gợi cảm xúc trước khi dẫn dắt quyết định mua hàng ngay trong phiên phát sóng.",
    media30s: "/olympia/video_pool/ttv_mrc_m1_livestream_commerce_30s.mp4",
    media40s: "/olympia/video_pool/ttv_mrc_m1_livestream_commerce_40s.mp4",
    accentColor: "#f43f5e",
    clues: [
      { step: 1, label: "Nội dung dẫn dắt mua sắm", detail: "Chuyển từ 'tìm kiếm để mua' sang 'xem giải trí rồi chốt đơn tức thì'" },
      { step: 2, label: "Sức mạnh phiên Livestream", detail: "Tương tác hỏi đáp trực tiếp, tung voucher giới hạn tạo hiệu ứng FOMO" },
      { step: 3, label: "Hệ sinh thái KOC & Affiliate", detail: "Hàng nghìn nhà sáng tạo nội dung đánh giá chân thực gắn giỏ hàng" },
      { step: 4, label: "Ghép từ Shopping + Entertainment", detail: "Báo cáo BCG dự báo đạt quy mô hàng trăm tỷ USD tại khu vực châu Á – TBD" },
    ],
    beats: [
      { step: 1, keyword: "Video ngắn & Giải trí", detail: "Giữ chân người xem bằng câu chuyện cuốn hút thay vì banner khô khan", visual: "wave" },
      { step: 2, keyword: "Phát sóng trực tiếp tương tác", detail: "Thử sản phẩm thật, giải đáp bình luận ngay trong tích tắc", visual: "network" },
      { step: 3, keyword: "Giỏ hàng gắn liền màn hình", detail: "Rút ngắn phễu mua hàng từ nhận biết tới thanh toán chỉ còn vài giây", visual: "road" },
      { step: 4, keyword: "KOC & Tiếp thị liên kết", detail: "Lan tỏa niềm tin cộng đồng qua trải nghiệm đánh giá chân thực", visual: "orbit" },
      { step: 5, keyword: "Shopping + Entertainment", detail: "Làn sóng thương mại giải trí tái định hình bản đồ TMĐT Việt Nam", visual: "spark" },
    ],
  },
  // ── 4 Dedicated 40s Video Topics (O22–O25 Q4 — 1 per match across 4 matches) ──
  {
    id: "ttv_mrc_w1_40s_marketing_funnel",
    title: "Mô hình Phễu AIDA (40s)",
    topicTag: "Marketing Căn bản · MRC FTU",
    domain: "hieu_biet_chung",
    presetOwner: "mrc_ftu",
    q: "Đây là mô hình phễu truyền thông – bán hàng kinh điển gồm 4 tầng nào? Quan sát hành trình thu hẹp từ nhận biết tới chốt đơn trong video 40s.",
    answer: "AIDA",
    acceptedAnswers: ["AIDA", "Mô hình AIDA", "Phễu AIDA"],
    explanation:
      "Mô hình AIDA (Attention – Interest – Desire – Action) do Elias St. Elmo Lewis đề xuất năm 1898, mô tả 4 giai đoạn tâm lý dẫn dắt khách hàng từ lúc chú ý tới thông điệp, nảy sinh hứng thú, hình thành khao khát đến khi thực hiện hành động mua.",
    media30s: "/olympia/video_pool/ttv_mrc_w1_40s_marketing_funnel_30s.mp4",
    media40s: "/olympia/video_pool/ttv_mrc_w1_40s_marketing_funnel_40s.mp4",
    accentColor: "#0ea5e9",
    clues: [
      { step: 1, label: "Ra đời năm 1898", detail: "Do chuyên gia quảng cáo Mỹ Elias St. Elmo Lewis đặt nền móng" },
      { step: 2, label: "Hình dáng chiếc phễu 4 tầng", detail: "Số lượng khách hàng thu hẹp dần qua từng bước chuyển đổi tâm lý" },
      { step: 3, label: "Chú ý → Hứng thú → Mong muốn", detail: "Ba tầng đầu khơi gợi nhận thức và cảm xúc trước khi chốt đơn" },
      { step: 4, label: "Tầng đáy: Hành động (Action)", detail: "Viết tắt bằng 4 chữ cái đầu tiếng Anh kinh điển trong mọi giáo trình Marketing" },
    ],
    beats: [
      { step: 1, keyword: "Khởi nguồn năm 1898", detail: "Elias St. Elmo Lewis hệ thống hóa tâm lý người mua hàng qua quảng cáo", visual: "road" },
      { step: 2, keyword: "Tầng 1: Attention (Chú ý)", detail: "Thu hút ánh nhìn giữa hàng nghìn thông điệp cạnh tranh mỗi ngày", visual: "wave" },
      { step: 3, keyword: "Tầng 2: Interest (Hứng thú)", detail: "Khơi gợi sự tò mò bằng lợi ích liên quan trực tiếp vấn đề khách gặp", visual: "network" },
      { step: 4, keyword: "Tầng 3: Desire (Mong muốn)", detail: "Chuyển hóa 'thích' thành 'khao khát sở hữu' nhờ bằng chứng thuyết phục", visual: "orbit" },
      { step: 5, keyword: "Tầng 4: Action (Hành động)", detail: "Lời kêu gọi CTA rõ ràng dẫn tới bước mua hàng hoặc đăng ký", visual: "chart" },
      { step: 6, keyword: "Phễu chuyển đổi 4 chữ cái", detail: "Nền tảng kinh điển cho mọi chiến dịch truyền thông và bán hàng hiện đại", visual: "spark" },
    ],
  },
  {
    id: "ttv_mrc_w2_40s_blue_ocean",
    title: "Chiến lược Đại dương xanh (40s)",
    topicTag: "Chiến lược Kinh doanh · MRC FTU",
    domain: "hieu_biet_chung",
    presetOwner: "mrc_ftu",
    q: "Đây là học thuyết chiến lược kinh doanh nổi tiếng nào? Quan sát sự đối lập giữa hai vùng biển cạnh tranh và khung 4 hành động trong video 40s.",
    answer: "Chiến lược Đại dương xanh",
    acceptedAnswers: ["Chiến lược Đại dương xanh", "Đại dương xanh", "Blue Ocean Strategy", "Blue Ocean"],
    explanation:
      "Chiến lược Đại dương xanh (Blue Ocean Strategy) do W. Chan Kim và Renée Mauborgne công bố năm 2005, kêu gọi doanh nghiệp thoát khỏi 'đại dương đỏ' cạnh tranh khốc liệt để kiến tạo không gian thị trường mới qua khung ERRC (Loại bỏ – Cắt giảm – Gia tăng – Kiến tạo).",
    media30s: "/olympia/video_pool/ttv_mrc_w2_40s_blue_ocean_30s.mp4",
    media40s: "/olympia/video_pool/ttv_mrc_w2_40s_blue_ocean_40s.mp4",
    accentColor: "#06b6d4",
    clues: [
      { step: 1, label: "Thoát khỏi 'Đại dương đỏ'", detail: "Tránh cuộc chiến giảm giá khốc liệt tranh giành thị phần cũ đã bão hòa" },
      { step: 2, label: "Đổi mới giá trị (Value Innovation)", detail: "Đồng thời theo đuổi cả khác biệt hóa lẫn chi phí thấp" },
      { step: 3, label: "Khung 4 hành động ERRC", detail: "Loại bỏ – Cắt giảm – Gia tăng – Kiến tạo yếu tố mới cho ngành" },
      { step: 4, label: "W. Chan Kim & Renée Mauborgne", detail: "Ví dụ kinh điển: gánh xiếc Cirque du Soleil bỏ thú dữ để kết hợp nghệ thuật Broadway" },
    ],
    beats: [
      { step: 1, keyword: "Đại dương đỏ chật chội", detail: "Các đối thủ tranh giành khốc liệt trong ranh giới ngành hàng cũ", visual: "wave" },
      { step: 2, keyword: "Phá vỡ sự đánh đổi", detail: "Không chọn giữa Giá rẻ hay Khác biệt — đạt cả hai qua Đổi mới giá trị", visual: "mirror" },
      { step: 3, keyword: "Khung ERRC 4 bước", detail: "Loại bỏ chi phí thừa, Cắt giảm rườm rà, Gia tăng giá trị cốt lõi, Kiến tạo mới", visual: "gear" },
      { step: 4, keyword: "Hình mẫu Cirque du Soleil", detail: "Bỏ biểu diễn thú đắt đỏ, nâng tầm xiếc thành nghệ thuật sân khấu đỉnh cao", visual: "orbit" },
      { step: 5, keyword: "Biến cạnh tranh thành vô nghĩa", detail: "Mở ra khoảng trống thị trường hoàn toàn mới với cầu mới tự tạo", visual: "map" },
      { step: 6, keyword: "Vùng biển xanh rộng mở", detail: "Học thuyết chiến lược kinh điển xuất bản năm 2005 của hai giáo sư INSEAD", visual: "spark" },
    ],
  },
  {
    id: "ttv_mrc_w3_40s_maslow_pyramid",
    title: "Tháp nhu cầu Maslow (40s)",
    topicTag: "Tâm lý Hành vi · MRC FTU",
    domain: "hieu_biet_chung",
    presetOwner: "mrc_ftu",
    q: "Đây là mô hình tâm lý học nền tảng nào được ứng dụng rộng rãi trong nghiên cứu hành vi người tiêu dùng? Quan sát 5 bậc phát triển trong video 40s.",
    answer: "Tháp nhu cầu Maslow",
    acceptedAnswers: ["Tháp nhu cầu Maslow", "Maslow", "Tháp Maslow", "Maslow's Hierarchy of Needs"],
    explanation:
      "Tháp nhu cầu Maslow do nhà tâm lý học Abraham Maslow đề xuất năm 1943, sắp xếp động cơ con người theo 5 bậc từ đáy lên đỉnh: Sinh lý → An toàn → Xã hội (Gắn kết) → Được tôn trọng → Tự khẳng định bản thân.",
    media30s: "/olympia/video_pool/ttv_mrc_w3_40s_maslow_pyramid_30s.mp4",
    media40s: "/olympia/video_pool/ttv_mrc_w3_40s_maslow_pyramid_40s.mp4",
    accentColor: "#f97316",
    clues: [
      { step: 1, label: "Công bố năm 1943", detail: "Trong bài báo 'A Theory of Human Motivation' của nhà tâm lý học người Mỹ" },
      { step: 2, label: "Đáy tháp: Sinh lý & An toàn", detail: "Đáp ứng ăn uống, nghỉ ngơi, sức khỏe, bảo hiểm trước khi tiến lên bậc cao" },
      { step: 3, label: "Tầng giữa: Xã hội & Tôn trọng", detail: "Động lực cho mạng xã hội, thời trang, thương hiệu xa xỉ thể hiện đẳng cấp" },
      { step: 4, label: "Đỉnh tháp: Tự khẳng định", detail: "Mô hình kim tự tháp 5 bậc mang tên học giả Abraham Maslow" },
    ],
    beats: [
      { step: 1, keyword: "Bậc 1: Nhu cầu Sinh lý", detail: "Thực phẩm, nước uống, giấc ngủ — nền móng sống còn ở đáy tháp", visual: "chart" },
      { step: 2, keyword: "Bậc 2: Nhu cầu An toàn", detail: "Sức khỏe, tài chính ổn định, bảo mật và nơi ở vững chắc", visual: "gear" },
      { step: 3, keyword: "Bậc 3: Gắn kết Xã hội", detail: "Tình cảm gia đình, bạn bè và cảm giác thuộc về một cộng đồng", visual: "network" },
      { step: 4, keyword: "Bậc 4: Được Tôn trọng", detail: "Địa vị, sự công nhận và tự hào khi sở hữu thương hiệu uy tín", visual: "orbit" },
      { step: 5, keyword: "Bậc 5: Tự khẳng định", detail: "Sáng tạo, cống hiến và chạm tới phiên bản tốt nhất của chính mình", visual: "road" },
      { step: 6, keyword: "Kim tự tháp 5 bậc (1943)", detail: "Khung lý thuyết kinh điển giải mã mọi tầng động cơ tiêu dùng", visual: "spark" },
    ],
  },
  {
    id: "ttv_mrc_m1_40s_behavioral_economics",
    title: "Kinh tế học Hành vi (40s)",
    topicTag: "Kinh tế & Tâm lý · MRC FTU",
    domain: "hieu_biet_chung",
    presetOwner: "mrc_ftu",
    q: "Đây là lĩnh vực khoa học liên ngành nào đã đoạt nhiều giải Nobel Kinh tế và cách mạng hóa nghiên cứu hành vi khách hàng? Quan sát các hiệu ứng trong video 40s.",
    answer: "Kinh tế học hành vi",
    acceptedAnswers: ["Kinh tế học hành vi", "Behavioral Economics", "Kinh tế hành vi"],
    explanation:
      "Kinh tế học hành vi (Behavioral Economics) kết hợp tâm lý học nhận thức với kinh tế học để chứng minh con người không hoàn toàn lý trí, chịu ảnh hưởng bởi thiên kiến mỏ neo, sợ mất mát (Kahneman – Nobel 2002) và 'Cú hích' (Thaler – Nobel 2017).",
    media30s: "/olympia/video_pool/ttv_mrc_m1_40s_behavioral_economics_30s.mp4",
    media40s: "/olympia/video_pool/ttv_mrc_m1_40s_behavioral_economics_40s.mp4",
    accentColor: "#8b5cf6",
    clues: [
      { step: 1, label: "Phản biện 'Con người lý trí'", detail: "Chứng minh người tiêu dùng thường quyết định theo cảm xúc và lối tắt tư duy" },
      { step: 2, label: "Thuyết Triển vọng & Sợ mất mát", detail: "Daniel Kahneman nhận Nobel 2002: nỗi đau mất 100k mạnh gấp đôi niềm vui được 100k" },
      { step: 3, label: "Hiệu ứng Mỏ neo & Chim mồi", detail: "Giải thích vì sao mức giá niêm yết đầu tiên và gói cỡ vừa điều hướng lựa chọn" },
      { step: 4, label: "Cú hích (Nudge) — Nobel 2017", detail: "Richard Thaler ứng dụng kiến trúc lựa chọn giúp thiết kế chính sách và sản phẩm tốt hơn" },
    ],
    beats: [
      { step: 1, keyword: "Giả định lý trí bị lung lay", detail: "Khách hàng ngoài đời thực không tính toán tối ưu như máy tính", visual: "mirror" },
      { step: 2, keyword: "Hệ thống 1 & Hệ thống 2", detail: "Tư duy nhanh bản năng thường lấn át tư duy chậm phân tích", visual: "wave" },
      { step: 3, keyword: "Sợ mất mát (Loss Aversion)", detail: "Thuyết Triển vọng của Kahneman & Tversky đặt nền móng Nobel 2002", visual: "chart" },
      { step: 4, keyword: "Mỏ neo & Chim mồi", detail: "Giá gạch bỏ và lựa chọn thứ ba tinh tế dẫn dắt quyết định mua", visual: "gear" },
      { step: 5, keyword: "Lý thuyết Cú hích (Nudge)", detail: "Richard Thaler (Nobel 2017) thiết kế mặc định thông minh không ép buộc", visual: "orbit" },
      { step: 6, keyword: "Giao thoa Tâm lý & Kinh tế", detail: "Ngành khoa học giải mã những quyết định 'phi lý trí có quy luật'", visual: "spark" },
    ],
  },
];

export function isO13To21Ruleset(rulesetId?: RulesetId | string | null): boolean {
  return Boolean(rulesetId && /^O(1[3-9]|2[01])$/.test(rulesetId));
}

export function uses40sTangTocQ4(rulesetId?: RulesetId | string | null): boolean {
  return Boolean(rulesetId && /^O2[2-5]$/.test(rulesetId));
}

export function getVideoPoolEntryById(id?: string | null): TangTocVideoPoolEntry | undefined {
  if (!id) return undefined;
  return TANG_TOC_VIDEO_POOL.find((e) => e.id === id);
}

/**
 * Resolves a single Tăng Tốc question for a given ruleset (auto-switching 30s vs 40s Q4 video assets
 * and duration without mutating the source template).
 */
export function resolveTangTocQuestionForRuleset(
  q: TangTocQuestion,
  qIdx: number,
  rulesetId: RulesetId
): TangTocQuestion {
  const rsTimers = RULESETS[rulesetId]?.tangToc?.timers ?? [20000, 20000, 30000, 30000];
  const timerMs = rsTimers[Math.min(Math.max(0, qIdx), rsTimers.length - 1)] ?? 30000;
  const durationSec = Math.round(timerMs / 1000);
  const poolEntry = getVideoPoolEntryById(q.videoPoolId);

  const media30 = q.media30s ?? poolEntry?.media30s;
  const media40 = q.media40s ?? poolEntry?.media40s;
  const isVideoQ =
    q.type === "video" ||
    Boolean(media30 || media40) ||
    Boolean(q.media && /\.(mp4|webm|mov|m4v|ogv|mpeg)(\?|$)/i.test(q.media));

  let resolvedMedia = q.media;
  let clueEndSec = q.videoClueEndSec;
  if (isVideoQ && (media30 || media40)) {
    const prefer40 = durationSec >= 35 || (qIdx === 3 && uses40sTangTocQ4(rulesetId));
    resolvedMedia = prefer40 ? (media40 || media30 || q.media) : (media30 || media40 || q.media);
    if (clueEndSec == null && q.hasVideoAnswerTail !== false) {
      clueEndSec = prefer40 ? 40 : 30;
    }
  }

  return {
    ...q,
    ...(media30 ? { media30s: media30 } : {}),
    ...(media40 ? { media40s: media40 } : {}),
    media: resolvedMedia,
    duration: durationSec,
    ...(isVideoQ && (media30 || media40 || q.hasVideoAnswerTail)
      ? {
          hasVideoAnswerTail: q.hasVideoAnswerTail ?? true,
          videoClueEndSec: clueEndSec ?? durationSec,
        }
      : {}),
  };
}

/**
 * Resolves the 4 Tăng Tốc questions for a room's ruleset:
 * - O13–O21 picks `qs.tangTocO13` (if defined) -> 30s×4 (Q1 IQ, Q2 Dữ kiện mở dần, Q3 Ảnh A-F, Q4 Video 30s)
 * - O22–O27 picks `qs.tangToc` -> Q1 IQ, Q2 Cột mốc/Ảnh, Q3 Logic, Q4 Video 40s (O22-O25) or 30s (O26-O27)
 */
export function resolveTangTocDeckForRuleset(
  qs: Pick<QuestionSet, "tangToc" | "tangTocO13" | "tangTocO22">,
  rulesetId: RulesetId
): TangTocQuestion[] {
  const source =
    isO13To21Ruleset(rulesetId) && qs.tangTocO13 && qs.tangTocO13.length > 0
      ? qs.tangTocO13
      : uses40sTangTocQ4(rulesetId) && qs.tangTocO22 && qs.tangTocO22.length > 0
      ? qs.tangTocO22
      : qs.tangToc ?? [];
  const unused = source.filter((q) => !q.used);
  const picked =
    unused.length >= 4
      ? unused.slice(0, 4)
      : [...unused, ...source.filter((q) => q.used)].slice(0, 4);
  return picked.map((q, idx) => resolveTangTocQuestionForRuleset(q, idx, rulesetId));
}

export function videoPoolEntryToTangTocQuestion(
  entry: TangTocVideoPoolEntry,
  rulesetId: RulesetId = "O26",
  qIdx: number = 3
): TangTocQuestion {
  return resolveTangTocQuestionForRuleset(
    {
      category: "data",
      type: "video",
      q: entry.q,
      answer: entry.answer,
      acceptedAnswers: [...entry.acceptedAnswers],
      explanation: entry.explanation,
      media: uses40sTangTocQ4(rulesetId) ? entry.media40s : entry.media30s,
      media30s: entry.media30s,
      media40s: entry.media40s,
      hasVideoAnswerTail: true,
      videoPoolId: entry.id,
    },
    qIdx,
    rulesetId
  );
}

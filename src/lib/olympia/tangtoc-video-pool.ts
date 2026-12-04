import { RULESETS } from "./rulesets";
import type { QuestionSet, RulesetId, TangTocQuestion } from "./types";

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
  /** Accent hex colors for video card preview badges */
  accentColor: string;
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
    const prefer40 = durationSec >= 35 || uses40sTangTocQ4(rulesetId);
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
  qs: Pick<QuestionSet, "tangToc" | "tangTocO13">,
  rulesetId: RulesetId
): TangTocQuestion[] {
  const source =
    isO13To21Ruleset(rulesetId) && qs.tangTocO13 && qs.tangTocO13.length > 0
      ? qs.tangTocO13
      : qs.tangToc ?? [];
  return source.slice(0, 4).map((q, idx) => resolveTangTocQuestionForRuleset(q, idx, rulesetId));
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

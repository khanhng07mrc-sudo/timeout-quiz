import { TANG_TOC_VIDEO_POOL, videoPoolEntryToTangTocQuestion } from "./tangtoc-video-pool";
import type { TangTocQuestion } from "./types";

/**
 * Tăng Tốc redesign bank (v2).
 *  - tangToc      : O22–O27  → Q1 IQ · Q2 Cột mốc · Q3 Logic · Q4 Video (40s / 30s theo luật)
 *  - tangTocO13   : O13–O21  → Q1 IQ · Q2 Dữ kiện mở dần · Q3 Lọc/sắp xếp ảnh A–F · Q4 Video 30s
 *  - tangTocBackup: dự phòng 4 câu
 * Visual specs are rendered to PNG by scripts/generate-tangtoc-v2-images.mjs.
 */
export type TangTocV2Owner = "standard" | "bac_ai" | "mrc_ftu" | "qlh";

export interface TangTocV2Visual {
  tag: string;
  head: string;
  tokens?: string[];
  matrix?: string[][];
  tiles?: Array<{ k: string; t: string }>;
  foot?: string;
}

export interface TangTocV2Spec {
  id: string;
  owner: TangTocV2Owner;
  deck: "main" | "o13" | "bak";
  slot: 0 | 1 | 2;
  category: "iq" | "data" | "arrange";
  q: string;
  answer: string;
  accepted: string[];
  explanation: string;
  visual?: TangTocV2Visual;
  clues?: Array<{ label: string; text: string }>;
}

const T = (k: string, t: string) => ({ k, t });

export const TANG_TOC_V2_SPECS: TangTocV2Spec[] = [
  // ───────────── STANDARD ─────────────
  { id: "std_m1", owner: "standard", deck: "main", slot: 0, category: "iq",
    q: "Tìm số còn thiếu ở dấu '?' trong dãy số sau.", answer: "48", accepted: ["48"],
    explanation: "Mỗi số bằng bình phương thứ tự trừ 1: 2²−1=3, 3²−1=8, 4²−1=15, 5²−1=24, 6²−1=35, nên số tiếp theo là 7²−1=48.",
    visual: { tag: "CÂU 1 • IQ", head: "Tìm số còn thiếu", tokens: ["3", "8", "15", "24", "35", "?"] } },
  { id: "std_m2", owner: "standard", deck: "main", slot: 1, category: "arrange",
    q: "Sắp xếp năm cột mốc chinh phục không gian theo thứ tự thời gian từ sớm đến muộn bằng cách nhập chuỗi 5 chữ cái.", answer: "BDAEC", accepted: ["BDAEC", "B D A E C", "B-D-A-E-C"],
    explanation: "B Sputnik 1 (1957) → D Gagarin bay vào vũ trụ (1961) → A Apollo 11 đáp xuống Mặt Trăng (1969) → E Kính Hubble phóng lên quỹ đạo (1990) → C ISS có người ở thường trực (2000).",
    visual: { tag: "CÂU 2 • CỘT MỐC", head: "Sắp xếp theo thời gian", tiles: [T("A", "Apollo 11 đặt chân lên Mặt Trăng"), T("B", "Vệ tinh Sputnik 1 được phóng"), T("C", "Trạm ISS có người ở thường trực"), T("D", "Yuri Gagarin bay vào vũ trụ"), T("E", "Kính viễn vọng Hubble lên quỹ đạo")] } },
  { id: "std_m3", owner: "standard", deck: "main", slot: 2, category: "iq",
    q: "Quan sát ma trận 3×3, tìm quy luật theo từng hàng và điền số vào dấu '?'.", answer: "42", accepted: ["42"],
    explanation: "Ở mỗi hàng, số thứ ba bằng tích hai số đầu: 2×3=6, 4×5=20, nên 6×7=42.",
    visual: { tag: "CÂU 3 • LOGIC", head: "Ma trận số", matrix: [["2", "3", "6"], ["4", "5", "20"], ["6", "7", "?"]] } },
  { id: "std_o1", owner: "standard", deck: "o13", slot: 0, category: "iq",
    q: "Giải mật mã: mỗi chữ cái đã bị dịch chuyển trong bảng chữ cái. Hãy giải mã từ sau.", answer: "COMPUTER", accepted: ["COMPUTER", "MAY TINH"],
    explanation: "Đây là mật mã Caesar dịch +3. Lùi mỗi chữ 3 vị trí: F→C, R→O, P→M, S→P, X→U, W→T, H→E, U→R, được COMPUTER.",
    visual: { tag: "CÂU 1 • IQ", head: "Giải mật mã Caesar (dịch +3)", tokens: ["F", "R", "P", "S", "X", "W", "H", "U"], foot: "Mỗi chữ đã được dịch tiến 3 vị trí trong bảng chữ cái" } },
  { id: "std_o2", owner: "standard", deck: "o13", slot: 1, category: "data", q: "Đây là địa danh nào?", answer: "Angkor Wat", accepted: ["Angkor Wat", "Angkor", "Ăng-co Vát"],
    explanation: "Angkor Wat ở Siem Reap, Campuchia, xây đầu thế kỷ 12 dưới thời vua Suryavarman II, là quần thể đền thờ tôn giáo lớn nhất thế giới và có hình ảnh năm tháp sen trên quốc kỳ Campuchia.",
    clues: [{ label: "Dữ kiện 1", text: "Quần thể đền thờ tôn giáo có diện tích lớn nhất thế giới" }, { label: "Dữ kiện 2", text: "Xây dựng đầu thế kỷ 12 dưới thời vua Suryavarman II" }, { label: "Dữ kiện 3", text: "Hình ảnh năm tòa tháp hình búp sen xuất hiện trên quốc kỳ" }, { label: "Dữ kiện 4", text: "Nằm gần thành phố Siem Reap, Campuchia" }] },
  { id: "std_o3", owner: "standard", deck: "o13", slot: 2, category: "arrange",
    q: "Chọn tất cả các nguyên tố thuộc nhóm kim loại kiềm. Nhập các chữ cái theo thứ tự bảng chữ cái.", answer: "ACE", accepted: ["ACE", "A C E", "A-C-E"],
    explanation: "Kim loại kiềm gồm Liti, Natri, Kali, Rubidi, Xesi, Franxi. Trong sáu thẻ, A Natri, C Kali, E Liti là kim loại kiềm; Clo, Neon, Oxy không phải.",
    visual: { tag: "CÂU 3 • LỌC THẺ", head: "Chọn các kim loại kiềm", tiles: [T("A", "Natri (Na)"), T("B", "Clo (Cl)"), T("C", "Kali (K)"), T("D", "Neon (Ne)"), T("E", "Liti (Li)"), T("F", "Oxy (O)")] } },
  { id: "std_b1", owner: "standard", deck: "bak", slot: 0, category: "iq",
    q: "Tìm số khác biệt nhất so với các số còn lại.", answer: "32", accepted: ["32"],
    explanation: "9, 16, 25, 36, 49 đều là số chính phương; 32 không phải số chính phương.",
    visual: { tag: "CÂU 1 • IQ (DỰ PHÒNG)", head: "Tìm số khác biệt", tokens: ["9", "16", "25", "32", "36", "49"] } },
  { id: "std_b2", owner: "standard", deck: "bak", slot: 1, category: "arrange",
    q: "Sắp xếp năm cột mốc công nghệ thông tin theo thứ tự thời gian bằng chuỗi 5 chữ cái.", answer: "BEACD", accepted: ["BEACD", "B E A C D", "B-E-A-C-D"],
    explanation: "B ENIAC (1946) → E ARPANET (1969) → A World Wide Web (1989) → C iPhone đầu tiên (2007) → D ChatGPT ra mắt (2022).",
    visual: { tag: "CÂU 2 • CỘT MỐC (DỰ PHÒNG)", head: "Sắp xếp theo thời gian", tiles: [T("A", "World Wide Web ra đời"), T("B", "Máy tính ENIAC hoàn thành"), T("C", "iPhone đầu tiên ra mắt"), T("D", "ChatGPT ra mắt công chúng"), T("E", "ARPANET kết nối đầu tiên")] } },
  { id: "std_b3", owner: "standard", deck: "bak", slot: 2, category: "iq",
    q: "Tìm quy luật của ma trận và điền số vào dấu '?'.", answer: "34", accepted: ["34"],
    explanation: "Các số tạo thành dãy Fibonacci đọc từng hàng: 1,1,2 · 3,5,8 · 13,21,34.",
    visual: { tag: "CÂU 3 • LOGIC (DỰ PHÒNG)", head: "Ma trận số", matrix: [["1", "1", "2"], ["3", "5", "8"], ["13", "21", "?"]] } },

  // ───────────── BÁC ÁI ─────────────
  { id: "bai_m1", owner: "bac_ai", deck: "main", slot: 0, category: "iq",
    q: "Tìm số còn thiếu ở dấu '?' trong dãy số sau.", answer: "37", accepted: ["37"],
    explanation: "Mỗi số bằng bình phương thứ tự cộng 1: 1²+1=2, 2²+1=5, 3²+1=10, 4²+1=17, 5²+1=26, nên số tiếp theo là 6²+1=37.",
    visual: { tag: "CÂU 1 • IQ", head: "Tìm số còn thiếu", tokens: ["2", "5", "10", "17", "26", "?"] } },
  { id: "bai_m2", owner: "bac_ai", deck: "main", slot: 1, category: "arrange",
    q: "Sắp xếp năm cột mốc ngành điện theo thứ tự thời gian từ sớm đến muộn bằng chuỗi 5 chữ cái.", answer: "BDECA", accepted: ["BDECA", "B D E C A", "B-D-E-C-A"],
    explanation: "B Pearl Street (1882) → D Obninsk, nhà máy điện hạt nhân đầu tiên (1954) → E thủy điện Hòa Bình (1988) → C đường dây 500kV Bắc–Nam mạch 1 (1994) → A thủy điện Sơn La (2012).",
    visual: { tag: "CÂU 2 • CỘT MỐC", head: "Sắp xếp theo thời gian", tiles: [T("A", "Tổ máy 1 thủy điện Sơn La phát điện"), T("B", "Nhà máy điện Pearl Street (Edison)"), T("C", "Đường dây 500kV Bắc–Nam mạch 1"), T("D", "Nhà máy điện hạt nhân Obninsk"), T("E", "Tổ máy 1 thủy điện Hòa Bình")] } },
  { id: "bai_m3", owner: "bac_ai", deck: "main", slot: 2, category: "iq",
    q: "Ở mỗi hàng, các số là hiệu điện thế U (V), cường độ I (A) và điện trở R (Ω). Tìm giá trị ở dấu '?'.", answer: "7", accepted: ["7"],
    explanation: "Theo định luật Ôm U = I × R: 12=3×4, 20=4×5, nên 42=6×R suy ra R=7.",
    visual: { tag: "CÂU 3 • LOGIC VẬT LÝ", head: "Ma trận U – I – R", matrix: [["12", "3", "4"], ["20", "4", "5"], ["42", "6", "?"]], foot: "Cột 1: U (V) · Cột 2: I (A) · Cột 3: R (Ω)" } },
  { id: "bai_o1", owner: "bac_ai", deck: "o13", slot: 0, category: "iq",
    q: "Tìm nguồn năng lượng khác biệt nhất so với các nguồn còn lại.", answer: "Gió", accepted: ["Gió", "Năng lượng gió", "Điện gió"],
    explanation: "Than đá, dầu mỏ, khí tự nhiên và than bùn là nhiên liệu hóa thạch; gió là nguồn năng lượng tái tạo.",
    visual: { tag: "CÂU 1 • IQ", head: "Tìm nguồn năng lượng khác biệt", tokens: ["Than đá", "Dầu mỏ", "Khí tự nhiên", "Gió", "Than bùn"] } },
  { id: "bai_o2", owner: "bac_ai", deck: "o13", slot: 1, category: "data", q: "Đây là công trình nào?", answer: "Đập Tam Hiệp", accepted: ["Đập Tam Hiệp", "Tam Hiệp", "Thủy điện Tam Hiệp", "Three Gorges Dam"],
    explanation: "Đập Tam Hiệp trên sông Dương Tử (Hồ Bắc, Trung Quốc) có công suất lắp đặt khoảng 22.500 MW, là nhà máy thủy điện lớn nhất thế giới.",
    clues: [{ label: "Dữ kiện 1", text: "Công trình thủy điện có công suất lắp đặt lớn nhất thế giới" }, { label: "Dữ kiện 2", text: "Xây dựng chắn ngang dòng sông dài nhất châu Á" }, { label: "Dữ kiện 3", text: "Tổng công suất khoảng 22.500 MW" }, { label: "Dữ kiện 4", text: "Thuộc tỉnh Hồ Bắc, Trung Quốc" }] },
  { id: "bai_o3", owner: "bac_ai", deck: "o13", slot: 2, category: "arrange",
    q: "Chọn tất cả các nguồn năng lượng tái tạo. Nhập các chữ cái theo thứ tự bảng chữ cái.", answer: "BDF", accepted: ["BDF", "B D F", "B-D-F"],
    explanation: "Mặt trời, gió và sinh khối là nguồn tái tạo; than đá, dầu diesel và uranium là nhiên liệu hữu hạn.",
    visual: { tag: "CÂU 3 • LỌC THẺ", head: "Chọn nguồn năng lượng tái tạo", tiles: [T("A", "Than đá"), T("B", "Năng lượng Mặt trời"), T("C", "Dầu diesel"), T("D", "Năng lượng gió"), T("E", "Uranium"), T("F", "Sinh khối")] } },
  { id: "bai_b1", owner: "bac_ai", deck: "bak", slot: 0, category: "iq",
    q: "Giải mật mã: mỗi số là thứ tự một chữ cái trong bảng chữ cái tiếng Anh (A=1, B=2…).", answer: "ENERGY", accepted: ["ENERGY", "NANG LUONG"],
    explanation: "5=E, 14=N, 5=E, 18=R, 7=G, 25=Y nên từ cần tìm là ENERGY (năng lượng).",
    visual: { tag: "CÂU 1 • IQ (DỰ PHÒNG)", head: "Giải mật mã A1Z26", tokens: ["5", "14", "5", "18", "7", "25"], foot: "A=1 · B=2 · C=3 … Z=26" } },
  { id: "bai_b2", owner: "bac_ai", deck: "bak", slot: 1, category: "arrange",
    q: "Sắp xếp năm phát minh về điện – từ theo thứ tự thời gian bằng chuỗi 5 chữ cái.", answer: "BDACE", accepted: ["BDACE", "B D A C E", "B-D-A-C-E"],
    explanation: "B Volta chế tạo pin (1800) → D Faraday phát hiện cảm ứng điện từ (1831) → A Maxwell công bố phương trình điện từ (1865) → C Hertz phát hiện sóng điện từ (1887) → E Einstein giải thích hiệu ứng quang điện (1905).",
    visual: { tag: "CÂU 2 • CỘT MỐC (DỰ PHÒNG)", head: "Sắp xếp theo thời gian", tiles: [T("A", "Maxwell công bố phương trình điện từ"), T("B", "Volta chế tạo pin điện đầu tiên"), T("C", "Hertz phát hiện sóng điện từ"), T("D", "Faraday phát hiện cảm ứng điện từ"), T("E", "Einstein giải thích hiệu ứng quang điện")] } },
  { id: "bai_b3", owner: "bac_ai", deck: "bak", slot: 2, category: "iq",
    q: "Tìm quy luật theo từng hàng và điền số vào dấu '?'.", answer: "125", accepted: ["125"],
    explanation: "Mỗi hàng gồm x, x², x³: 3,9,27 · 2,4,8 · 5,25,125.",
    visual: { tag: "CÂU 3 • LOGIC (DỰ PHÒNG)", head: "Ma trận lũy thừa", matrix: [["3", "9", "27"], ["2", "4", "8"], ["5", "25", "?"]] } },

  // ───────────── MRC FTU ─────────────
  { id: "mrc_m1", owner: "mrc_ftu", deck: "main", slot: 0, category: "iq",
    q: "Tìm số còn thiếu ở dấu '?' trong dãy số sau.", answer: "191", accepted: ["191"],
    explanation: "Mỗi số bằng số liền trước nhân 2 rồi cộng 1: 5→11→23→47→95→191.",
    visual: { tag: "CÂU 1 • IQ", head: "Tìm số còn thiếu", tokens: ["5", "11", "23", "47", "95", "?"] } },
  { id: "mrc_m2", owner: "mrc_ftu", deck: "main", slot: 1, category: "arrange",
    q: "Sắp xếp năm cột mốc của ngành Marketing theo thứ tự thời gian từ sớm đến muộn bằng chuỗi 5 chữ cái.", answer: "CEBAD", accepted: ["CEBAD", "C E B A D", "C-E-B-A-D"],
    explanation: "C McCarthy đề xuất 4P (1960) → E Kotler xuất bản Marketing Management (1967) → B Ries & Trout về Positioning (1969) → A Facebook ra mắt (2004) → D Google Analytics (2005).",
    visual: { tag: "CÂU 2 • CỘT MỐC", head: "Sắp xếp theo thời gian", tiles: [T("A", "Facebook ra mắt tại Harvard"), T("B", "Ries & Trout giới thiệu Positioning"), T("C", "McCarthy đề xuất mô hình 4P"), T("D", "Google Analytics ra mắt"), T("E", "Kotler xuất bản Marketing Management")] } },
  { id: "mrc_m3", owner: "mrc_ftu", deck: "main", slot: 2, category: "iq",
    q: "Ở mỗi hàng, số thứ nhất chia số thứ hai bằng số thứ ba. Tìm giá trị ở dấu '?'.", answer: "7", accepted: ["7"],
    explanation: "45÷9=5, 56÷7=8, nên 63÷9=7.",
    visual: { tag: "CÂU 3 • LOGIC", head: "Ma trận phép chia", matrix: [["45", "9", "5"], ["56", "7", "8"], ["63", "9", "?"]] } },
  { id: "mrc_o1", owner: "mrc_ftu", deck: "o13", slot: 0, category: "iq",
    q: "Giải mật mã: mỗi chữ cái đã bị dịch chuyển trong bảng chữ cái. Hãy giải mã từ sau.", answer: "MARKETING", accepted: ["MARKETING"],
    explanation: "Mật mã Caesar dịch +1: lùi mỗi chữ một vị trí, N→M, B→A, S→R, L→K, F→E, U→T, J→I, O→N, H→G, được MARKETING.",
    visual: { tag: "CÂU 1 • IQ", head: "Giải mật mã Caesar (dịch +1)", tokens: ["N", "B", "S", "L", "F", "U", "J", "O", "H"], foot: "Mỗi chữ đã được dịch tiến 1 vị trí trong bảng chữ cái" } },
  { id: "mrc_o2", owner: "mrc_ftu", deck: "o13", slot: 1, category: "data", q: "Đây là thương hiệu nào?", answer: "Spotify", accepted: ["Spotify"],
    explanation: "Spotify thành lập năm 2006 tại Thụy Điển, nổi tiếng với mô hình freemium, playlist Discover Weekly và logo ba vạch sóng trên nền xanh lá.",
    clues: [{ label: "Dữ kiện 1", text: "Nền tảng có trụ sở tại Stockholm, Thụy Điển, thành lập năm 2006" }, { label: "Dữ kiện 2", text: "Áp dụng mô hình freemium: miễn phí có quảng cáo, trả phí không quảng cáo" }, { label: "Dữ kiện 3", text: "Nổi tiếng với danh sách phát cá nhân hóa Discover Weekly" }, { label: "Dữ kiện 4", text: "Biểu tượng ba vạch sóng cong trên nền xanh lá" }] },
  { id: "mrc_o3", owner: "mrc_ftu", deck: "o13", slot: 2, category: "arrange",
    q: "Chọn tất cả các phương pháp nghiên cứu định tính. Nhập các chữ cái theo thứ tự bảng chữ cái.", answer: "BCE", accepted: ["BCE", "B C E", "B-C-E"],
    explanation: "Phỏng vấn sâu, thảo luận nhóm tập trung và quan sát dân tộc học là định tính; khảo sát 1.000 người, A/B testing và hồi quy là định lượng.",
    visual: { tag: "CÂU 3 • LỌC THẺ", head: "Chọn phương pháp định tính", tiles: [T("A", "Khảo sát bảng hỏi 1.000 người"), T("B", "Phỏng vấn sâu"), T("C", "Thảo luận nhóm tập trung"), T("D", "Thí nghiệm A/B testing"), T("E", "Quan sát dân tộc học"), T("F", "Phân tích hồi quy")] } },
  { id: "mrc_b1", owner: "mrc_ftu", deck: "bak", slot: 0, category: "iq",
    q: "Ba trong bốn thuật ngữ thuộc mô hình STP. Tìm thuật ngữ khác biệt.", answer: "Promotion", accepted: ["Promotion", "Xúc tiến"],
    explanation: "STP gồm Segmentation, Targeting, Positioning. Promotion thuộc 4P.",
    visual: { tag: "CÂU 1 • IQ (DỰ PHÒNG)", head: "Tìm thuật ngữ khác biệt", tokens: ["Segmentation", "Targeting", "Promotion", "Positioning"] } },
  { id: "mrc_b2", owner: "mrc_ftu", deck: "bak", slot: 1, category: "arrange",
    q: "Sắp xếp năm giai đoạn hành trình khách hàng theo đúng thứ tự bằng chuỗi 5 chữ cái.", answer: "BECAD", accepted: ["BECAD", "B E C A D", "B-E-C-A-D"],
    explanation: "B Nhận biết → E Quan tâm → C Cân nhắc → A Mua hàng → D Giới thiệu bạn bè.",
    visual: { tag: "CÂU 2 • CỘT MỐC (DỰ PHÒNG)", head: "Sắp xếp theo hành trình", tiles: [T("A", "Mua hàng"), T("B", "Nhận biết thương hiệu"), T("C", "Cân nhắc, so sánh"), T("D", "Giới thiệu cho bạn bè"), T("E", "Quan tâm tìm hiểu")] } },
  { id: "mrc_b3", owner: "mrc_ftu", deck: "bak", slot: 2, category: "iq",
    q: "Tìm quy luật theo từng hàng và điền số vào dấu '?'.", answer: "36", accepted: ["36"],
    explanation: "Mỗi hàng là cấp số nhân công bội 3: 2,6,18 · 3,9,27 · 4,12,36.",
    visual: { tag: "CÂU 3 • LOGIC (DỰ PHÒNG)", head: "Ma trận cấp số nhân", matrix: [["2", "6", "18"], ["3", "9", "27"], ["4", "12", "?"]] } },

  // ───────────── QLH ─────────────
  { id: "qlh_m1", owner: "qlh", deck: "main", slot: 0, category: "iq",
    q: "Tìm số còn thiếu ở dấu '?' trong dãy số sau.", answer: "720", accepted: ["720"],
    explanation: "Các số là giai thừa: 1!, 2!, 3!, 4!, 5! nên số tiếp theo là 6! = 720.",
    visual: { tag: "CÂU 1 • IQ", head: "Tìm số còn thiếu", tokens: ["1", "2", "6", "24", "120", "?"] } },
  { id: "qlh_m2", owner: "qlh", deck: "main", slot: 1, category: "arrange",
    q: "Sắp xếp năm cột mốc của khoa học quản lý theo thứ tự thời gian bằng chuỗi 5 chữ cái.", answer: "CEDAB", accepted: ["CEDAB", "C E D A B", "C-E-D-A-B"],
    explanation: "C Taylor về quản trị khoa học (1911) → E Fayol 14 nguyên tắc (1916) → D Deming giới thiệu PDCA tại Nhật (1950) → A Drucker về MBO (1954) → B Kaplan & Norton Balanced Scorecard (1992).",
    visual: { tag: "CÂU 2 • CỘT MỐC", head: "Sắp xếp theo thời gian", tiles: [T("A", "Drucker đề xuất quản trị theo mục tiêu"), T("B", "Kaplan & Norton: Balanced Scorecard"), T("C", "Taylor: Quản trị khoa học"), T("D", "Deming giới thiệu PDCA tại Nhật"), T("E", "Fayol: 14 nguyên tắc quản trị")] } },
  { id: "qlh_m3", owner: "qlh", deck: "main", slot: 2, category: "iq",
    q: "Tìm quy luật theo từng hàng và điền số vào dấu '?'.", answer: "41", accepted: ["41"],
    explanation: "Số thứ ba bằng tổng bình phương hai số đầu: 2²+3²=13, 3²+4²=25, nên 4²+5²=41.",
    visual: { tag: "CÂU 3 • LOGIC", head: "Ma trận bình phương", matrix: [["2", "3", "13"], ["3", "4", "25"], ["4", "5", "?"]] } },
  { id: "qlh_o1", owner: "qlh", deck: "o13", slot: 0, category: "iq",
    q: "Bốn trong năm khái niệm là chức năng cơ bản của quản trị. Tìm khái niệm khác biệt.", answer: "Quảng cáo", accepted: ["Quảng cáo", "Quang cao"],
    explanation: "Hoạch định, tổ chức, lãnh đạo, kiểm soát là bốn chức năng cơ bản; quảng cáo là hoạt động marketing.",
    visual: { tag: "CÂU 1 • IQ", head: "Tìm khái niệm khác biệt", tokens: ["Hoạch định", "Tổ chức", "Lãnh đạo", "Quảng cáo", "Kiểm soát"] } },
  { id: "qlh_o2", owner: "qlh", deck: "o13", slot: 1, category: "data", q: "Đây là doanh nghiệp nào?", answer: "Toyota", accepted: ["Toyota", "Toyota Motor"],
    explanation: "Toyota thành lập năm 1937 tại Nhật Bản, nổi tiếng với Hệ thống Sản xuất Toyota (TPS) gồm Just-in-Time, Kanban và Lean, dòng xe Corolla bán chạy nhất lịch sử.",
    clues: [{ label: "Dữ kiện 1", text: "Tập đoàn thành lập năm 1937 tại Nhật Bản" }, { label: "Dữ kiện 2", text: "Tiên phong hệ thống Just-in-Time và thẻ Kanban" }, { label: "Dữ kiện 3", text: "Cái nôi của mô hình sản xuất tinh gọn Lean" }, { label: "Dữ kiện 4", text: "Sở hữu dòng xe Corolla bán chạy nhất lịch sử" }] },
  { id: "qlh_o3", owner: "qlh", deck: "o13", slot: 2, category: "arrange",
    q: "Chọn tất cả các chức năng thuộc bốn chức năng cơ bản của quản trị. Nhập các chữ cái theo thứ tự bảng chữ cái.", answer: "BCF", accepted: ["BCF", "B C F", "B-C-F"],
    explanation: "Hoạch định, Lãnh đạo, Kiểm soát nằm trong bốn chức năng cơ bản; Bán hàng, Kế toán, Pha chế thì không.",
    visual: { tag: "CÂU 3 • LỌC THẺ", head: "Chọn chức năng quản trị", tiles: [T("A", "Bán hàng"), T("B", "Hoạch định"), T("C", "Lãnh đạo"), T("D", "Kế toán"), T("E", "Pha chế"), T("F", "Kiểm soát")] } },
  { id: "qlh_b1", owner: "qlh", deck: "bak", slot: 0, category: "iq",
    q: "Giải mật mã: từ sau được viết ngược từ phải sang trái. Hãy đọc lại từ gốc.", answer: "MANAGEMENT", accepted: ["MANAGEMENT", "QUAN LY"],
    explanation: "Đọc ngược TNEMEGANAM ta được MANAGEMENT (quản lý).",
    visual: { tag: "CÂU 1 • IQ (DỰ PHÒNG)", head: "Giải mật mã đảo ngược", tokens: ["T", "N", "E", "M", "E", "G", "A", "N", "A", "M"], foot: "Đọc từ phải sang trái" } },
  { id: "qlh_b2", owner: "qlh", deck: "bak", slot: 1, category: "arrange",
    q: "Sắp xếp năm giai đoạn vòng đời dự án theo đúng thứ tự bằng chuỗi 5 chữ cái.", answer: "CEBDA", accepted: ["CEBDA", "C E B D A", "C-E-B-D-A"],
    explanation: "C Khởi động → E Lập kế hoạch → B Thực hiện → D Giám sát & kiểm soát → A Đóng dự án.",
    visual: { tag: "CÂU 2 • CỘT MỐC (DỰ PHÒNG)", head: "Sắp xếp vòng đời dự án", tiles: [T("A", "Đóng dự án"), T("B", "Thực hiện"), T("C", "Khởi động"), T("D", "Giám sát & kiểm soát"), T("E", "Lập kế hoạch")] } },
  { id: "qlh_b3", owner: "qlh", deck: "bak", slot: 2, category: "iq",
    q: "Tìm quy luật theo từng hàng và điền số vào dấu '?'.", answer: "15", accepted: ["15"],
    explanation: "Số thứ ba bằng hai lần số thứ hai cộng 1: 2×3+1=7, 2×5+1=11, nên 2×7+1=15.",
    visual: { tag: "CÂU 3 • LOGIC (DỰ PHÒNG)", head: "Ma trận quy luật", matrix: [["1", "3", "7"], ["2", "5", "11"], ["3", "7", "?"]] } },
];

const IMG_BASE = "/olympia/tangtoc_v2";

export const TANG_TOC_V2_VIDEO_IDS: Record<TangTocV2Owner, { main: string; o13: string; bak: string }> = {
  standard: { main: "ttv_extra_james_webb", o13: "ttv_extra_james_webb", bak: "ttv_extra_suez_canal" },
  bac_ai: { main: "ttv_bacai_pumped_storage", o13: "ttv_bacai_pumped_storage", bak: "ttv_extra_crispr_cas9" },
  mrc_ftu: { main: "ttv_mrc_brand_positioning", o13: "ttv_mrc_brand_positioning", bak: "ttv_extra_circular_economy" },
  qlh: { main: "ttv_qlh_kaizen", o13: "ttv_qlh_kaizen", bak: "ttv_extra_fourier_transform" },
};

const MAIN_DURATIONS = [20, 20, 30, 30];
const O13_DURATIONS = [30, 30, 30, 30];

function specToQuestion(s: TangTocV2Spec, duration: number): TangTocQuestion {
  const base: TangTocQuestion = {
    type: "image",
    category: s.category,
    duration,
    q: s.q,
    answer: s.answer,
    acceptedAnswers: s.accepted,
    explanation: s.explanation,
    media: `${IMG_BASE}/${s.id}.png`,
    answerImage: `${IMG_BASE}/${s.id}_ans.png`,
  };
  if (s.clues) {
    base.clueMode = "progressive";
    base.media = `${IMG_BASE}/${s.id}_c1.png`;
    base.clueImages = s.clues.map((c, i) => ({
      url: `${IMG_BASE}/${s.id}_c${i + 1}.png`,
      atSecond: i * 7,
      label: c.label,
    }));
  } else if (s.category === "arrange" && s.visual?.tiles && s.deck === "o13") {
    base.clueMode = "grid";
  }
  return base;
}

function videoQuestion(videoId: string, rulesetId: "O22" | "O13" | "O26", idx: number): TangTocQuestion {
  const entry = TANG_TOC_VIDEO_POOL.find((e) => e.id === videoId) ?? TANG_TOC_VIDEO_POOL[0];
  return videoPoolEntryToTangTocQuestion(entry, rulesetId, idx);
}

export function buildTangTocV2Decks(owner: TangTocV2Owner): {
  tangToc: TangTocQuestion[];
  tangTocO13: TangTocQuestion[];
  tangTocBackup: TangTocQuestion[];
} {
  const pick = (deck: "main" | "o13" | "bak", slot: number) =>
    TANG_TOC_V2_SPECS.find((s) => s.owner === owner && s.deck === deck && s.slot === slot)!;
  const vids = TANG_TOC_V2_VIDEO_IDS[owner];
  return {
    tangToc: [
      ...[0, 1, 2].map((i) => specToQuestion(pick("main", i), MAIN_DURATIONS[i])),
      videoQuestion(vids.main, "O22", 3),
    ],
    tangTocO13: [
      ...[0, 1, 2].map((i) => specToQuestion(pick("o13", i), O13_DURATIONS[i])),
      videoQuestion(vids.o13, "O13", 3),
    ],
    tangTocBackup: [
      ...[0, 1, 2].map((i) => specToQuestion(pick("bak", i), MAIN_DURATIONS[i])),
      videoQuestion(vids.bak, "O26", 3),
    ],
  };
}

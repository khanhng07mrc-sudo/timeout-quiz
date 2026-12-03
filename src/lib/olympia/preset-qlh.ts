import type { OlympiaQuestionSet, QA } from "./types";
import { autoTagOlympiaSet } from "./ai-classifier";
import { QLH_EXTRA_KD } from "./preset-extra-questions";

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

const RAW_QLH_SET: OlympiaQuestionSet = {
  id: "olympia_preset_quan_ly_hoc",
  name: "Quản lý học · NEU (Qlh-250 & Bổ sung)",
  description:
    "Bộ đề Olympia môn Quản lý học (ĐH Kinh tế Quốc dân), tổng hợp từ ngân hàng 8 chương Qlh-250 kết hợp câu hỏi thực tiễn quản trị: Khởi động, VCNV (QUẢN TRỊ), Tăng tốc 4 câu kèm ảnh & video 30s/40s, Về đích 10/20/30đ và Câu hỏi phụ.",
  balancedRandom: true,
  khoiDong: {
    solo: {
      "1": [
        { subject: "Chương 1", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Theo giáo trình Quản lý học NEU, quản lý có mấy chức năng cơ bản trong chu trình quản lý?", a: "4 chức năng" },
        { subject: "Chương 2", kdZone: "SOCIAL_SCI", vdZone: "HBC", q: "Nhà nghiên cứu phân loại 10 vai trò của nhà quản lý thành 3 nhóm (Liên kết con người, Thông tin, Quyết định) là ai?", a: "Henry Mintzberg" },
        { subject: "Chương 3", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Nhà quản lý chuyên môn hóa thao tác lao động và định mức công việc bằng đồng hồ bấm giờ thuộc trường phái nào?", a: "Quản trị cổ điển" },
        { subject: "Chương 4", kdZone: "MATH_IT", vdZone: "KHTN", q: "Quy trình ra quyết định quản lý chuẩn gồm bao nhiêu bước?", a: "6 bước" },
        { subject: "Chương 5", kdZone: "FOREIGN_LANG", vdZone: "HBC", q: "Trong tiêu chuẩn đặt mục tiêu SMART, chữ cái M đại diện cho yếu tố nào?", a: "Measurable" },
        { subject: "Chương 6", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Số lượng nhân viên cấp dưới mà một nhà quản lý có thể điều hành trực tiếp một cách hiệu quả gọi là gì?", a: "Tầm hạn quản trị" }
      ],
      "2": [
        { subject: "Chương 7", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Theo thuyết hai yếu tố của Frederick Herzberg, tiền lương và điều kiện làm việc thuộc nhóm yếu tố nào?", a: "Yếu tố duy trì" },
        { subject: "Chương 8", kdZone: "SOCIAL_SCI", vdZone: "HBC", q: "Hình thức kiểm soát được thực hiện trước khi hoạt động diễn ra nhằm ngăn ngừa sai sót từ đầu gọi là gì?", a: "Kiểm soát lường trước" },
        { subject: "Chương 1", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Trong quản lý, hiệu quả (Efficiency) được hiểu là mối quan hệ so sánh giữa kết quả đầu ra và yếu tố nào?", a: "Chi phí đầu vào" },
        { subject: "Chương 2", kdZone: "MATH_IT", vdZone: "KHTN", q: "Theo Robert Katz, nhóm kỹ năng nào quan trọng nhất đối với nhà quản lý cấp cơ sở?", a: "Kỹ năng kỹ thuật" },
        { subject: "Chương 3", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Nhà quản trị người Pháp Henri Fayol đã đề xuất bao nhiêu nguyên tắc quản trị chung?", a: "14 nguyên tắc" },
        { subject: "Chương 5", kdZone: "FOREIGN_LANG", vdZone: "HBC", q: "Trong ma trận BCG, ô có thị phần tương đối cao và tốc độ tăng trưởng thị trường cao được gọi là gì?", a: "Ngôi sao" }
      ],
      "3": [
        { subject: "Chương 7", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Theo tháp nhu cầu Maslow, nhu cầu cao nhất ở đỉnh tháp là nhu cầu gì?", a: "Tự thể hiện" },
        { subject: "Chương 4", kdZone: "ARTS_SPORTS", vdZone: "HBC", q: "Phương pháp kích thích tập thể phát huy tối đa ý tưởng sáng tạo và không chỉ trích trong khi phát biểu gọi là gì?", a: "Não công" },
        { subject: "Chương 6", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Loại cơ cấu tổ chức kết hợp giữa tuyến chức năng và các dự án hoặc sản phẩm theo chiều ngang gọi là cơ cấu gì?", a: "Cơ cấu ma trận" },
        { subject: "Chương 3", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Tác giả của thuyết X và thuyết Y về bản chất con người trong lao động là ai?", a: "Douglas McGregor" },
        { subject: "Chương 8", kdZone: "MATH_IT", vdZone: "KHTN", q: "Kiểm soát được thực hiện ngay trong quá trình hoạt động đang diễn ra gọi là kiểm soát gì?", a: "Kiểm soát đồng thời" },
        { subject: "Chương 5", kdZone: "SOCIAL_SCI", vdZone: "HBC", q: "Quá trình xác định sứ mệnh, tầm nhìn và lộ trình dài hạn cho doanh nghiệp thuộc hoạt động nào?", a: "Xây dựng chiến lược" }
      ],
      "4": [
        { subject: "Chương 2", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Nhóm kỹ năng đòi hỏi nhà quản lý phải nhìn nhận tổ chức như một chỉnh thể thống nhất gọi là kỹ năng gì?", a: "Kỹ năng tư duy" },
        { subject: "Chương 3", kdZone: "SOCIAL_SCI", vdZone: "HBC", q: "Thí nghiệm Hawthorne nổi tiếng mở đầu cho trường phái Tâm lý xã hội gắn liền với tên tuổi nhà nghiên cứu nào?", a: "Elton Mayo" },
        { subject: "Chương 4", kdZone: "MATH_IT", vdZone: "KHTN", q: "Phương pháp lấy ý kiến chuyên gia nhiều vòng ẩn danh để tránh hiệu ứng đám đông gọi là phương pháp gì?", a: "Delphi" },
        { subject: "Chương 6", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Nguyên tắc 'một cấp dưới chỉ nhận lệnh từ một cấp trên trực tiếp' trong tổ chức gọi là nguyên tắc gì?", a: "Thống nhất chỉ huy" },
        { subject: "Chương 7", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Phong cách lãnh đạo trong đó nhà quản lý cho phép nhân viên tham gia thảo luận và đóng góp ý kiến vào quyết định là phong cách nào?", a: "Dân chủ" },
        { subject: "Chương 5", kdZone: "FOREIGN_LANG", vdZone: "HBC", q: "Phương pháp quản trị theo mục tiêu do Peter Drucker đề xuất viết tắt bằng 3 chữ cái nào?", a: "MBO" }
      ],
      "5": [
        { subject: "Chương 1", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Đối tượng nghiên cứu chủ yếu của khoa học Quản lý học là gì?", a: "Quan hệ quản lý" },
        { subject: "Chương 2", kdZone: "MATH_IT", vdZone: "KHTN", q: "Theo Robert Katz, nhóm kỹ năng nào giữ tỷ trọng quan trọng tương đối đồng đều ở cả 3 cấp quản lý?", a: "Kỹ năng nhân sự" },
        { subject: "Chương 3", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Nhà xã hội học người Đức Max Weber nổi tiếng với mô hình tổ chức lý tưởng nào?", a: "Bộ máy hành chính" },
        { subject: "Chương 7", kdZone: "SOCIAL_SCI", vdZone: "HBC", q: "Theo thuyết 3 nhu cầu của David McClelland, ba nhu cầu gồm Thành tựu, Quyền lực và yếu tố thứ ba là gì?", a: "Liên minh" },
        { subject: "Chương 8", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Bước đầu tiên trong quy trình kiểm soát 4 bước là gì?", a: "Xây dựng tiêu chuẩn" },
        { subject: "Bổ sung", kdZone: "FOREIGN_LANG", vdZone: "HBC", q: "Chu trình cải tiến liên tục PDCA gồm Plan, Do, Check và chữ A là gì?", a: "Act" }
      ],
      "6": [
        { subject: "Chương 5", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Kế hoạch có tầm nhìn dài hạn (thường từ 3–5 năm trở lên) và định hướng toàn bộ tổ chức gọi là kế hoạch gì?", a: "Kế hoạch chiến lược" },
        { subject: "Chương 6", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Quá trình cấp trên chuyển giao một phần quyền hạn và trách nhiệm cho cấp dưới thực hiện gọi là gì?", a: "Ủy quyền" },
        { subject: "Chương 4", kdZone: "MATH_IT", vdZone: "KHTN", q: "Quyết định được lặp đi lặp lại thường xuyên và có quy trình giải quyết sẵn gọi là quyết định gì?", a: "Quyết định theo chương trình" },
        { subject: "Chương 7", kdZone: "SOCIAL_SCI", vdZone: "HBC", q: "Theo thuyết kỳ vọng của Victor Vroom, động lực làm việc phụ thuộc vào Kỳ vọng, Phương tiện và yếu tố nào?", a: "Giá trị phần thưởng" },
        { subject: "Chương 2", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Chức danh Giám đốc điều hành (CEO) thuộc cấp quản lý nào trong tổ chức?", a: "Cấp cao" },
        { subject: "Bổ sung", kdZone: "FOREIGN_LANG", vdZone: "HBC", q: "Bộ chỉ số đo lường hiệu suất công việc trọng yếu viết tắt là gì?", a: "KPI" }
      ],
      "7": [
        { subject: "Chương 3", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Thuyết Z nổi tiếng với triết lý quản trị kết hợp Nhật Bản và Mỹ do giáo sư nào đề xuất?", a: "William Ouchi" },
        { subject: "Chương 5", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Yếu tố W trong ma trận phân tích SWOT đại diện cho nội dung nào của doanh nghiệp?", a: "Điểm yếu" },
        { subject: "Chương 6", kdZone: "MATH_IT", vdZone: "KHTN", q: "Khi tầm hạn quản trị rộng, số tầng nấc trung gian trong bộ máy tổ chức sẽ tăng hay giảm?", a: "Giảm" },
        { subject: "Chương 7", kdZone: "SOCIAL_SCI", vdZone: "HBC", q: "Lưới quản trị (Managerial Grid) đánh giá phong cách lãnh đạo theo hai trục Con người và Công việc do Blake và ai xây dựng?", a: "Mouton" },
        { subject: "Chương 8", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Kiểm soát được tiến hành sau khi công việc đã kết thúc nhằm rút kinh nghiệm cho chu kỳ sau gọi là gì?", a: "Kiểm soát phản hồi" },
        { subject: "Bổ sung", kdZone: "FOREIGN_LANG", vdZone: "HBC", q: "Hệ thống quản trị mục tiêu và kết quả then chốt phổ biến tại các tập đoàn công nghệ viết tắt là gì?", a: "OKR" }
      ],
      "8": [
        { subject: "Chương 1", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Chủ thể quản lý và đối tượng bị quản lý tác động qua lại thông qua công cụ nào để đạt mục tiêu?", a: "Quyết định quản lý" },
        { subject: "Chương 4", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Loại quyết định do cấp quản lý cao nhất ban hành nhằm định hướng phát triển lâu dài cho toàn doanh nghiệp gọi là quyết định gì?", a: "Quyết định chiến lược" },
        { subject: "Chương 5", kdZone: "MATH_IT", vdZone: "KHTN", q: "Trong ma trận BCG, đơn vị kinh doanh có thị phần cao nhưng tốc độ tăng trưởng thị trường thấp gọi là gì?", a: "Bò sữa" },
        { subject: "Chương 6", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Sự tập trung quyền ra quyết định vào tay các nhà quản lý cấp cao trong tổ chức gọi là xu hướng gì?", a: "Tập quyền" },
        { subject: "Chương 7", kdZone: "SOCIAL_SCI", vdZone: "HBC", q: "Theo Herzberg, sự công nhận, cơ hội thăng tiến và bản thân công việc thú vị thuộc nhóm yếu tố nào?", a: "Yếu tố động viên" },
        { subject: "Bổ sung", kdZone: "SOCIAL_SCI", vdZone: "HBC", q: "Thẻ điểm cân bằng đo lường chiến lược theo 4 khía cạnh (Tài chính, Khách hàng, Quy trình nội bộ, Học hỏi & phát triển) viết tắt là gì?", a: "BSC" }
      ]
    },
    shared: [
      { subject: "Chương 1", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Hiệu lực (Effectiveness) trong quản lý phản ánh mức độ hoàn thành yếu tố nào của tổ chức?", a: "Kết quả đầu ra dự kiến" },
      { subject: "Chương 2", kdZone: "SOCIAL_SCI", vdZone: "HBC", q: "Trong 3 nhóm vai trò của Mintzberg, vai trò Người phát ngôn và Người giám sát thuộc nhóm vai trò nào?", a: "Vai trò thông tin" },
      { subject: "Chương 3", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Trường phái quản lý coi tổ chức là một tập hợp các bộ phận có quan hệ phụ thuộc lẫn nhau và tương tác với môi trường gọi là trường phái gì?", a: "Trường phái hệ thống" },
      { subject: "Chương 4", kdZone: "MATH_IT", vdZone: "KHTN", q: "Cây quyết định (Decision Tree) là công cụ định lượng thường dùng khi ra quyết định trong điều kiện nào?", a: "Điều kiện rủi ro" },
      { subject: "Chương 5", kdZone: "FOREIGN_LANG", vdZone: "HBC", q: "Trong tiêu chuẩn SMART, chữ T cuối cùng có nghĩa là gì?", a: "Time-bound" },
      { subject: "Chương 6", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Cơ cấu tổ chức truyền thống đơn giản nhất, mệnh lệnh đi thẳng từ trên xuống dưới gọi là cơ cấu gì?", a: "Cơ cấu trực tuyến" },
      { subject: "Chương 7", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Theo thuyết công bằng của J. Stacy Adams, nhân viên so sánh tỷ lệ giữa kết quả nhận được và yếu tố gì của bản thân với người khác?", a: "Đóng góp" },
      { subject: "Chương 8", kdZone: "MATH_IT", vdZone: "KHTN", q: "Nguyên tắc kiểm soát đòi hỏi tập trung vào những sai lệch trọng yếu vượt ngoài phạm vi cho phép gọi là quản lý theo nguyên tắc nào?", a: "Quản lý theo ngoại lệ" },
      { subject: "Bổ sung", kdZone: "FOREIGN_LANG", vdZone: "HBC", q: "Mô hình đánh giá năng lực doanh nghiệp qua 4 chữ cái V-R-I-O dùng để phân tích lợi thế cạnh tranh bền vững, chữ V là viết tắt của từ nào?", a: "Value" },
      { subject: "Chương 5", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Tuyên bố ngắn gọn trả lời câu hỏi 'Tổ chức tồn tại để làm gì và phục vụ ai?' gọi là gì?", a: "Sứ mệnh" }
    ]
  },
  vcnv: {
    mysteryImage: "/olympia/presets/quan_ly_hoc/vcnv_mystery.png",
    answer: "QUẢN TRỊ",
    rows: [
      {
        hint: "Chức năng đầu tiên của quản lý học nhằm xác định mục tiêu và xây dựng kế hoạch hành động cho tổ chức được gọi là gì?",
        answer: "HOẠCH ĐỊNH",
        letterCount: 9,
        explanation: "Hoạch định định hướng mục tiêu và phương thức thực hiện cho toàn tổ chức."
      },
      {
        hint: "Chức năng thiết kế cơ cấu bộ máy, phân công nhiệm vụ và phân quyền trong doanh nghiệp được gọi là gì?",
        answer: "TỔ CHỨC",
        letterCount: 6,
        explanation: "Chức năng Tổ chức đảm bảo nguồn lực và cơ cấu phù hợp để triển khai kế hoạch."
      },
      {
        hint: "Yếu tố tâm lý thúc đẩy nhân viên tự nguyện nỗ lực làm việc để đạt thành tích cao hơn được gọi là gì?",
        answer: "ĐỘNG LỰC",
        letterCount: 7,
        explanation: "Tạo động lực là nội dung cốt lõi trong chức năng Lãnh đạo."
      },
      {
        hint: "Chức năng cuối cùng trong chu trình quản lý nhằm đo lường kết quả, so sánh chuẩn và điều chỉnh sai lệch được gọi là gì?",
        answer: "KIỂM SOÁT",
        letterCount: 8,
        explanation: "Kiểm soát khép kín chu trình quản lý và tạo cơ sở cho vòng hoạch định tiếp theo."
      }
    ],
    centerQuestion: {
      subject: "Quản lý học",
      q: "Đích đến cụ thể mà một tổ chức mong muốn đạt được trong một khoảng thời gian xác định được gọi là gì?",
      a: "MỤC TIÊU"
    }
  },
  tangToc: [
    {
      type: "image",
      category: "iq",
      duration: 20,
      media: "/olympia/presets/quan_ly_hoc/tt_q1.png",
      answerImage: "/olympia/presets/quan_ly_hoc/tt_q1_ans.png",
      q: "Quan sát ma trận tỷ trọng ba nhóm kỹ năng quản trị theo Robert Katz và hãy cho biết giá trị còn thiếu ở dấu '?' là bao nhiêu?",
      answer: "15%",
      acceptedAnswers: ["15%", "15"],
      explanation: "Tổng tỷ trọng 3 nhóm kỹ năng ở mỗi cấp bằng 100%: 100% - 50% - 35% = 15%."
    },
    {
      type: "image",
      category: "arrange",
      duration: 30,
      media: "/olympia/presets/quan_ly_hoc/tt_q2.png",
      answerImage: "/olympia/presets/quan_ly_hoc/tt_q2_ans.png",
      q: "Hãy sắp xếp sáu bước của quy trình Ra quyết định quản lý (Chương 4 Quản lý học) theo đúng thứ tự bằng cách nhập dãy sáu chữ số từ 1 đến 6?",
      answer: "241653",
      acceptedAnswers: ["241653", "2-4-1-6-5-3", "2 4 1 6 5 3"],
      explanation: "Thứ tự đúng: (2) Xác định vấn đề -> (4) Tiêu chuẩn đánh giá -> (1) Xây dựng phương án -> (6) Đánh giá phương án -> (5) Lựa chọn phương án -> (3) Thực hiện & kiểm tra."
    },
    {
      type: "image",
      category: "data",
      duration: 30,
      media: "/olympia/presets/quan_ly_hoc/tt_q3.png",
      answerImage: "/olympia/presets/quan_ly_hoc/tt_q3_ans.png",
      q: "Dựa vào bốn dữ kiện suy luận lịch sử quản trị trên màn hình, hãy cho biết tên nhà quản trị kinh điển này là ai?",
      answer: "FREDERICK TAYLOR",
      acceptedAnswers: ["TAYLOR", "FREDERICK TAYLOR", "F. TAYLOR", "FREDERICK WINSLOW TAYLOR"],
      explanation: "Frederick Winslow Taylor (1856–1915) là cha đẻ của trường phái Quản trị khoa học."
    },
    {
      type: "video",
      category: "data",
      duration: 40,
      media: "/olympia/presets/quan_ly_hoc/tt_q4_40s.mp4",
      q: "Xem video dữ kiện mở dần trong 40 giây và hãy cho biết đây là công cụ phân tích chiến lược nào?",
      answer: "SWOT",
      acceptedAnswers: ["SWOT", "MA TRAN SWOT"],
      explanation: "Ma trận SWOT (Strengths - Weaknesses - Opportunities - Threats) dùng trong chức năng Hoạch định."
    }
  ],
  tangTocBackup: [
    {
      type: "video",
      category: "data",
      duration: 30,
      media: "/olympia/presets/quan_ly_hoc/tt_q4_30s.mp4",
      q: "Xem video dữ kiện mở dần (bản 30s) và cho biết đây là công cụ phân tích chiến lược nào?",
      answer: "SWOT",
      acceptedAnswers: ["SWOT", "MA TRAN SWOT"],
      explanation: "Bản 30s cho luật O13–O21: Ma trận SWOT."
    }
  ],
  veDich: {
    "10": [
      { subject: "Chương 1", vdZone: "KHXH", q: "Trong 3 yếu tố cấu thành tổ chức (Mục tiêu chung, Tập hợp nhiều người và yếu tố thứ ba), yếu tố thứ ba là gì?", a: "Cơ cấu tổ chức" },
      { subject: "Chương 2", vdZone: "HBC", q: "Nhà quản lý trực tiếp điều hành công nhân tại phân xưởng hoặc nhân viên bán hàng thuộc nhóm chức danh nào?", a: "Tổ trưởng sản xuất" },
      { subject: "Chương 5", vdZone: "KHTN", q: "Theo quy tắc SMART, chữ R viết tắt của từ tiếng Anh nào?", a: "Realistic" },
      { subject: "Chương 6", vdZone: "KHXH", q: "Việc mở rộng quyền ra quyết định cho các cấp quản lý thấp hơn trong tổ chức gọi là xu hướng gì?", a: "Phân quyền" },
      { subject: "Chương 7", vdZone: "HBC", q: "Bậc nhu cầu thứ hai trong tháp Maslow nằm ngay trên nhu cầu sinh lý là nhu cầu gì?", a: "An toàn" },
      { subject: "Chương 8", vdZone: "KHTN", q: "Hoạt động kiểm soát diễn ra ở giai đoạn kết thúc chu trình sản xuất kinh doanh gọi là kiểm soát gì?", a: "Kiểm soát đầu ra" },
      { subject: "Chương 1", vdZone: "KHXH", q: "Theo quan điểm hệ thống, một tổ chức tiếp nhận các yếu tố đầu vào từ môi trường bên ngoài và chuyển hóa thành sản phẩm hoặc dịch vụ gọi là yếu tố gì?", a: "Đầu ra" },
      { subject: "Chương 2", vdZone: "HBC", q: "Các trưởng phòng chức năng, quản đốc phân xưởng hoặc trưởng chi nhánh thuộc nhóm nhà quản lý nào?", a: "Quản trị viên cấp trung" },
      { subject: "Chương 3", vdZone: "KHXH", q: "Trường phái quản trị định lượng ứng dụng toán học và thống kê vào ra quyết định còn được gọi là khoa học gì?", a: "Khoa học quản lý" },
      { subject: "Chương 4", vdZone: "KHTN", q: "Quyết định quản lý được ban hành dưới dạng văn bản quy phạm hoặc văn bản hành chính chính thức gọi là quyết định gì?", a: "Quyết định bằng văn bản" },
      { subject: "Chương 5", vdZone: "HBC", q: "Hình ảnh lý tưởng về tương lai lâu dài mà tổ chức mong muốn vươn tới gọi là gì?", a: "Tầm nhìn" },
      { subject: "Chương 6", vdZone: "KHXH", q: "Sơ đồ biểu diễn các mối quan hệ báo cáo và cơ cấu bộ phận trong tổ chức gọi là gì?", a: "Sơ đồ tổ chức" },
      { subject: "Chương 7", vdZone: "HBC", q: "Phong cách lãnh đạo trong đó người đứng đầu tự mình ra mọi quyết định và đòi hỏi cấp dưới phục tùng tuyệt đối là phong cách gì?", a: "Độc đoán" },
      { subject: "Chương 8", vdZone: "KHTN", q: "Việc thiết lập các chỉ tiêu định lượng như doanh số 10 tỷ đồng/tháng để làm thước đo kiểm soát gọi là tiêu chuẩn gì?", a: "Tiêu chuẩn định lượng" },
      { subject: "Chương 1", vdZone: "KHXH", q: "Quản lý vừa mang tính khoa học vừa mang tính chất gì do phụ thuộc vào kinh nghiệm, sự linh hoạt và nhạy bén của nhà quản lý?", a: "Tính nghệ thuật" },
      { subject: "Chương 2", vdZone: "HBC", q: "Theo Henry Mintzberg, vai trò Người đại diện và Người liên lạc thuộc nhóm vai trò lớn nào?", a: "Quan hệ con người" },
      { subject: "Chương 3", vdZone: "KHXH", q: "Tác giả của thuyết 14 nguyên tắc quản trị chung thuộc trường phái Quản trị hành chính là ai?", a: "Henri Fayol" },
      { subject: "Chương 4", vdZone: "KHTN", q: "Điều kiện ra quyết định lý tưởng khi nhà quản lý có đầy đủ thông tin và biết chắc chắn kết quả của từng phương án là điều kiện gì?", a: "Điều kiện chắc chắn" },
      { subject: "Chương 5", vdZone: "HBC", q: "Kế hoạch ngắn hạn dưới 1 năm cụ thể hóa cách thức triển khai từng bộ phận gọi là kế hoạch gì?", a: "Kế hoạch tác nghiệp" },
      { subject: "Chương 6", vdZone: "KHXH", q: "Quá trình chia nhỏ công việc tổng thể thành các nhiệm vụ chuyên môn cụ thể cho từng cá nhân đảm nhận gọi là gì?", a: "Chuyên môn hóa" },
      { subject: "Chương 7", vdZone: "HBC", q: "Phong cách lãnh đạo giao quyền tự quyết rộng rãi cho nhân viên và ít can thiệp trực tiếp vào quá trình thực hiện gọi là phong cách gì?", a: "Lãnh đạo tự do" },
      { subject: "Chương 8", vdZone: "KHTN", q: "Kiểm soát tài chính thông qua báo cáo kết quả kinh doanh và bảng cân đối kế toán thuộc loại kiểm soát nào?", a: "Kiểm soát tài chính" },
      { subject: "Bổ sung", vdZone: "HBC", q: "Hệ thống giá trị, niềm tin và chuẩn mực chung chi phối hành vi của các thành viên trong doanh nghiệp gọi là gì?", a: "Văn hóa doanh nghiệp" },
      { subject: "Bổ sung", vdZone: "KHXH", q: "Thuật ngữ tiếng Anh chỉ trách nhiệm đạo đức của doanh nghiệp đối với cộng đồng và môi trường viết tắt là gì?", a: "CSR" },
      { subject: "Chương 1", vdZone: "KHXH", q: "Trong các yếu tố cấu thành môi trường bên trong của doanh nghiệp, yếu tố nào liên quan trực tiếp đến trình độ tay nghề và tinh thần của nhân viên?", a: "Nguồn nhân lực" },
      { subject: "Chương 2", vdZone: "HBC", q: "Theo Henry Mintzberg, vai trò Người đàm phán (Negotiator) thuộc nhóm vai trò nào trong ba nhóm vai trò quản lý?", a: "Vai trò quyết định" },
      { subject: "Chương 3", vdZone: "KHXH", q: "Trường phái quản trị nào xem trọng các quy tắc, thủ tục chính thức và hệ thống thứ bậc rõ ràng trong bộ máy hành chính?", a: "Quản trị hành chính" },
      { subject: "Chương 4", vdZone: "KHTN", q: "Quyết định được đưa ra nhanh chóng dựa trên kinh nghiệm tích lũy và cảm nhận nghề nghiệp của nhà quản lý gọi là ra quyết định theo gì?", a: "Trực giác" },
      { subject: "Chương 5", vdZone: "HBC", q: "Trong tiêu chuẩn SMART, chữ A viết tắt của từ tiếng Anh nào?", a: "Achievable" },
      { subject: "Chương 6", vdZone: "KHXH", q: "Mối quan hệ báo cáo theo đường thẳng từ cấp trên cao nhất xuống cấp dưới thấp nhất trong tổ chức gọi là tuyến gì?", a: "Tuyến quyền hạn" },
      { subject: "Chương 7", vdZone: "HBC", q: "Trong tháp nhu cầu Maslow, nhu cầu được tôn trọng và ghi nhận địa vị nằm ở bậc thứ mấy từ dưới lên?", a: "Bậc 4" },
      { subject: "Chương 8", vdZone: "KHTN", q: "Kiểm soát chất lượng thông qua việc kiểm tra xác suất một lô hàng mẫu thay vì kiểm tra 100% sản phẩm gọi là kiểm soát theo phương pháp gì?", a: "Chọn mẫu kiểm tra" }
    ],
    "20": [
      { subject: "Chương 3", vdZone: "KHXH", q: "Theo thuyết Y của Douglas McGregor, nhà quản lý giả định người lao động có thái độ như thế nào đối với công việc?", a: "Yêu thích và chủ động làm việc" },
      { subject: "Chương 4", vdZone: "KHTN", q: "Môi trường ra quyết định mà người ra quyết định chỉ có một phần thông tin và không biết xác suất xảy ra của các kết quả gọi là điều kiện gì?", a: "Điều kiện bất định" },
      { subject: "Chương 5", vdZone: "HBC", q: "Trong ma trận SWOT, chiến lược kết hợp Điểm mạnh bên trong (S) để tận dụng Cơ hội bên ngoài (O) gọi là chiến lược gì?", a: "Chiến lược SO" },
      { subject: "Chương 6", vdZone: "KHXH", q: "Nhược điểm lớn nhất của cơ cấu tổ chức chức năng là có thể dẫn đến hiện tượng gì giữa các phòng ban chuyên môn?", a: "Cục bộ chức năng" },
      { subject: "Chương 7", vdZone: "HBC", q: "Trong mô hình phong cách lãnh đạo theo tình huống của Hersey và Blanchard, nhà lãnh đạo điều chỉnh phong cách dựa trên yếu tố nào của nhân viên?", a: "Mức độ trưởng thành" },
      { subject: "Bổ sung", vdZone: "KHTN", q: "Trong quản trị tinh gọn (Lean Management), thuật ngữ tiếng Nhật chỉ sự lãng phí không tạo ra giá trị cho khách hàng là gì?", a: "Muda" },
      { subject: "Chương 1", vdZone: "KHXH", q: "Một doanh nghiệp đạt được mục tiêu doanh thu đề ra nhưng tiêu tốn chi phí vượt mức gấp đôi ngân sách thì được đánh giá là có hiệu lực nhưng kém yếu tố nào?", a: "Tính tiết kiệm chi phí" },
      { subject: "Chương 2", vdZone: "HBC", q: "Theo mô hình ba nhóm kỹ năng của Robert Katz, kỹ năng nào tăng dần tỷ trọng tầm quan trọng khi nhà quản lý thăng tiến lên ban giám đốc?", a: "Nhận thức chiến lược" },
      { subject: "Chương 3", vdZone: "KHXH", q: "Kết luận cốt lõi của thí nghiệm Hawthorne do Elton Mayo thực hiện cho thấy năng suất lao động chịu ảnh hưởng mạnh mẽ bởi yếu tố nào?", a: "Tâm lý và quan hệ xã hội" },
      { subject: "Chương 4", vdZone: "KHTN", q: "Khi áp dụng phương pháp Brainstorming (Não công) trong ra quyết định nhóm, nguyên tắc quan trọng nhất trong giai đoạn phát biểu ý tưởng là gì?", a: "Không phê phán chỉ trích" },
      { subject: "Chương 5", vdZone: "HBC", q: "Trong ma trận SWOT, chiến lược khắc phục Điểm yếu (W) để né tránh Nguy cơ từ môi trường bên ngoài (T) gọi là chiến lược gì?", a: "Chiến lược WT" },
      { subject: "Chương 6", vdZone: "KHXH", q: "Mô hình cơ cấu tổ chức chia bộ phận theo miền Bắc, miền Trung, miền Nam gọi là chuyên môn hóa theo tiêu chí nào?", a: "Theo địa lý" },
      { subject: "Chương 7", vdZone: "HBC", q: "Trong tháp nhu cầu Maslow, nhu cầu kết bạn, gia nhập đội nhóm và được tập thể chấp nhận nằm ở bậc thứ mấy?", a: "Bậc 3" },
      { subject: "Chương 8", vdZone: "KHTN", q: "Hệ thống đo lường và điều chỉnh chất lượng sản phẩm ngay trên dây chuyền lắp ráp khi đang vận hành thuộc hình thức kiểm soát nào?", a: "Kiểm soát trong khi thực hiện" },
      { subject: "Chương 1", vdZone: "KHXH", q: "Môi trường vĩ mô tác động gián tiếp tới mọi doanh nghiệp thường được phân tích qua mô hình 6 yếu tố viết tắt là gì?", a: "PESTEL" },
      { subject: "Chương 2", vdZone: "HBC", q: "Trong 10 vai trò quản lý của Mintzberg, vai trò Người khởi xướng đổi mới và Người giải quyết xung đột gắn với trách nhiệm gì của nhà quản trị?", a: "Đưa ra quyết định chiến lược" },
      { subject: "Chương 3", vdZone: "KHXH", q: "Theo thuyết X của Douglas McGregor, nhà quản lý tin rằng bản chất người lao động lười biếng và cần biện pháp gì để hoàn thành công việc?", a: "Kiểm soát và ép buộc" },
      { subject: "Chương 4", vdZone: "KHTN", q: "Phương pháp định lượng tính toán mức sản lượng mà tại đó tổng doanh thu vừa đủ bù đắp tổng chi phí gọi là phân tích gì?", a: "Phân tích điểm hòa vốn" },
      { subject: "Chương 5", vdZone: "HBC", q: "Trong phân tích môi trường vi mô (ngành), mô hình 5 lực lượng cạnh tranh do học giả nào đề xuất?", a: "Michael Porter" },
      { subject: "Chương 6", vdZone: "KHXH", q: "Trong cơ cấu tổ chức trực tuyến - tham mưu, bộ phận tham mưu có thẩm quyền ban hành mệnh lệnh trực tiếp cho công nhân tuyến dưới hay chỉ tư vấn?", a: "Chỉ có chức năng tư vấn" },
      { subject: "Chương 7", vdZone: "HBC", q: "Theo lưới quản trị của Blake và Mouton, phong cách lãnh đạo lý tưởng nhất (9,9) là sự kết hợp mức độ quan tâm cao tới cả hai yếu tố nào?", a: "Con người và công việc" },
      { subject: "Chương 8", vdZone: "KHTN", q: "Nguyên nhân phổ biến khiến nhân viên phản kháng hệ thống kiểm soát của tổ chức là do tiêu chuẩn đặt ra thiếu tính khả thi hoặc kiểm soát quá mức gây mất yếu tố gì?", a: "Tính tự chủ" },
      { subject: "Bổ sung", vdZone: "KHXH", q: "Quá trình chuyển đổi cơ cấu, quy trình và văn hóa doanh nghiệp để thích ứng với biến động thị trường gọi là quản trị gì?", a: "Quản trị sự thay đổi" },
      { subject: "Bổ sung", vdZone: "KHTN", q: "Biểu đồ thanh ngang theo trục thời gian để lập kế hoạch và theo dõi tiến độ từng đầu việc trong dự án được gọi là biểu đồ gì?", a: "Biểu đồ Gantt" }
    ],
    "30": [
      { subject: "Chương 2", vdZone: "HBC", q: "Trong mười vai trò của Henry Mintzberg, vai trò Người phân bổ nguồn lực và Người xử lý xáo trộn đòi hỏi nhà quản lý thực hiện quyền hạn gì?", a: "Phân bổ nguồn lực và xử lý sự cố" },
      { subject: "Chương 3", vdZone: "KHXH", q: "Hạn chế lớn nhất của các lý thuyết quản trị cổ điển (Taylor, Fayol, Weber) khi nhìn nhận về con người lao động là gì?", a: "Coi con người như cỗ máy kinh tế" },
      { subject: "Chương 5", vdZone: "KHTN", q: "Trong ma trận BCG, khi tốc độ tăng trưởng thị trường thấp và thị phần tương đối của đơn vị kinh doanh cũng thấp, đơn vị đó nằm ở ô nào?", a: "Con chó" },
      { subject: "Chương 6", vdZone: "KHXH", q: "Nguyên tắc trong phân công lao động và tổ chức đòi hỏi quyền hạn giao cho một vị trí phải tương xứng với yếu tố nào?", a: "Nghĩa vụ và quyền hạn tương xứng" },
      { subject: "Chương 8", vdZone: "KHTN", q: "Trong quy trình kiểm soát 4 bước, nếu đo lường thấy kết quả thực tế đạt chuẩn thì nhà quản lý thực hiện bước hành động nào?", a: "Duy trì hiện trạng" },
      { subject: "Bổ sung", vdZone: "HBC", q: "Trong mô hình 7S của McKinsey, 3 yếu tố 'cứng' gồm Chiến lược (Strategy), Cơ cấu (Structure) và yếu tố nào?", a: "Hệ thống" },
      { subject: "Chương 1", vdZone: "KHXH", q: "Theo thuyết Ngẫu nhiên (Contingency Approach), không có một mô hình quản lý duy nhất đúng cho mọi tổ chức mà cách quản lý tốt nhất phụ thuộc vào yếu tố nào?", a: "Hoàn cảnh cụ thể" },
      { subject: "Chương 2", vdZone: "HBC", q: "Sự khác biệt cốt lõi giữa nhà lãnh đạo (Leader) và nhà quản lý (Manager) thường được khái quát là: quản lý tập trung vào làm đúng cách, còn lãnh đạo tập trung vào điều gì?", a: "Làm đúng việc" },
      { subject: "Chương 3", vdZone: "KHXH", q: "Trong 14 nguyên tắc quản trị của Henri Fayol, nguyên tắc 'Esprit de Corps' nhấn mạnh yếu tố gì trong tổ chức?", a: "Tinh thần đồng đội" },
      { subject: "Chương 4", vdZone: "KHTN", q: "Một công ty có định phí 200 triệu đồng/tháng, giá bán 100.000 đồng/sản phẩm, biến phí 60.000 đồng/sản phẩm. Sản lượng hòa vốn là bao nhiêu sản phẩm?", a: "5.000 sản phẩm" },
      { subject: "Chương 5", vdZone: "HBC", q: "Ba chiến lược cạnh tranh tổng quát của Michael Porter gồm Dẫn đầu về chi phí thấp, Khác biệt hóa và chiến lược nào?", a: "Tập trung" },
      { subject: "Chương 6", vdZone: "KHXH", q: "Trong cơ cấu tổ chức ma trận, một nhân viên dự án đồng thời chịu sự chỉ đạo của hai người đứng đầu nào?", a: "Trưởng phòng chức năng và Giám đốc dự án" },
      { subject: "Chương 7", vdZone: "HBC", q: "Theo thuyết Hai yếu tố của Herzberg, việc cải thiện các yếu tố duy trì (như lương cơ bản, điều kiện làm việc) giúp loại bỏ sự bất mãn nhưng có trực tiếp tạo ra động lực cao không?", a: "Không" },
      { subject: "Chương 8", vdZone: "KHTN", q: "Trong quy trình kiểm soát 4 bước, bước thứ ba ngay sau 'Đo lường kết quả thực tế' là gì?", a: "So sánh với tiêu chuẩn" },
      { subject: "Chương 1", vdZone: "KHXH", q: "Khi doanh nghiệp theo đuổi mục tiêu lợi nhuận tối đa nhưng bỏ qua tác động xả thải ra môi trường, doanh nghiệp đó đang xung đột giữa hiệu quả kinh tế và trách nhiệm nào?", a: "Trách nhiệm xã hội" },
      { subject: "Chương 3", vdZone: "HBC", q: "Trong mô hình tổ chức quan liêu bàn giấy lý tưởng của Max Weber, tiêu chí tuyển dụng và đề bạt nhân sự phải dựa hoàn toàn vào yếu tố nào?", a: "Năng lực chuyên môn" },
      { subject: "Chương 4", vdZone: "KHTN", q: "Thiên kiến nhận thức khiến nhà quản lý có xu hướng chỉ tìm kiếm thông tin ủng hộ quan điểm ban đầu của mình và bỏ qua bằng chứng trái chiều gọi là thiên kiến gì?", a: "Thiên kiến xác nhận" },
      { subject: "Chương 5", vdZone: "KHXH", q: "Quá trình quản trị theo mục tiêu MBO đề cao cơ chế thiết lập mục tiêu theo chiều hướng nào giữa cấp trên và cấp dưới?", a: "Thỏa thuận hai chiều" },
      { subject: "Chương 6", vdZone: "HBC", q: "Khi doanh nghiệp mở rộng quy mô đa ngành với các dòng sản phẩm hoàn toàn khác biệt, mô hình phân chia bộ phận phù hợp nhất thường là theo tiêu chí nào?", a: "Theo sản phẩm" },
      { subject: "Chương 7", vdZone: "KHXH", q: "Theo thuyết Công bằng của J. Stacy Adams, khi nhân viên cảm thấy tỷ lệ đãi ngộ/đóng góp của mình thấp hơn đồng nghiệp, họ có xu hướng điều chỉnh hành vi như thế nào?", a: "Giảm nỗ lực hoặc đòi tăng đãi ngộ" },
      { subject: "Chương 8", vdZone: "KHTN", q: "Việc tuyển chọn kỹ nguồn nhân lực đầu vào và kiểm tra nguyên vật liệu trước khi đưa vào sản xuất là ví dụ điển hình của hình thức kiểm soát nào?", a: "Kiểm soát đầu vào" },
      { subject: "Bổ sung", vdZone: "HBC", q: "Trong quản trị dự án và rủi ro, đường găng (Critical Path) trên sơ đồ PERT/CPM là chuỗi công việc có đặc điểm thời gian như thế nào?", a: "Dài nhất" },
      { subject: "Bổ sung", vdZone: "KHXH", q: "Trong mô hình 5 giai đoạn phát triển nhóm của Bruce Tuckman (Forming, Storming, Norming, Performing, Adjourning), giai đoạn dễ phát sinh xung đột nội bộ nhất là gì?", a: "Storming" },
      { subject: "Bổ sung", vdZone: "KHTN", q: "Chỉ số đo lường hiệu quả sử dụng vốn chủ sở hữu bằng Lợi nhuận sau thuế chia cho Vốn chủ sở hữu bình quân viết tắt là gì?", a: "ROE" }
    ],
    "40": [
      { subject: "Chương 4", vdZone: "KHTN", q: "Trong điều kiện bất định, tiêu chuẩn ra quyết định bi quan (Maximin) của Wald yêu cầu nhà quản lý lựa chọn phương án có đặc điểm như thế nào?", a: "Kết quả xấu nhất lớn nhất" },
      { subject: "Chương 5", vdZone: "HBC", q: "Trong ma trận BCG, dòng tiền thặng dư thu được từ các đơn vị 'Bò sữa' (Cash Cows) thường được nhà quản lý tái đầu tư ưu tiên cho hai nhóm ô nào?", a: "Ngôi sao và Dấu hỏi" },
      { subject: "Chương 6", vdZone: "KHXH", q: "Khi tăng tầm hạn quản trị trung bình từ 4 lên 8 người ở mỗi cấp trong một công ty có 64 nhân viên tuyến đầu, số cấp quản lý cần thiết sẽ thay đổi như thế nào?", a: "Giảm xuống" },
      { subject: "Chương 7", vdZone: "HBC", q: "Theo thuyết Kỳ vọng của Victor Vroom (Động lực = Kỳ vọng × Phương tiện × Giá trị), nếu một nhân viên tin mình làm được và rất muốn phần thưởng, nhưng không tin công ty sẽ giữ lời hứa thưởng, động lực sẽ bằng bao nhiêu?", a: "Bằng 0" },
      { subject: "Chương 3", vdZone: "KHXH", q: "Điểm tương đồng quan trọng nhất giữa Taylor (Quản trị khoa học) và Fayol (Quản trị hành chính) là đều thuộc trường phái cổ điển, nhưng phạm vi nghiên cứu của Fayol tập trung vào cấp nào trong tổ chức?", a: "Quản trị toàn tổ chức" },
      { subject: "Chương 8", vdZone: "KHTN", q: "Trong quy trình kiểm soát 4 bước, khi phát hiện sai lệch âm giữa kết quả thực tế và tiêu chuẩn, nhà quản lý có hai lựa chọn hành động điều chỉnh: sửa chữa ngay lập tức hoặc làm gì?", a: "Điều chỉnh nguyên nhân gốc rễ hoặc xem xét lại tiêu chuẩn" },
      { subject: "Chương 2", vdZone: "HBC", q: "Theo Henry Mintzberg, vì sao công việc thực tế của nhà quản lý thường mang tính ngắn gọn, đa dạng và gián đoạn thay vì chỉ ngồi lập kế hoạch tĩnh tại?", a: "Do áp lực xử lý thông tin và quyết định liên tục" },
      { subject: "Chương 4", vdZone: "KHTN", q: "Một phương án đầu tư có 60% xác suất lãi 100 triệu đồng và 40% xác suất lỗ 50 triệu đồng. Giá trị kỳ vọng (EMV) của phương án này là bao nhiêu triệu đồng?", a: "40 triệu đồng" },
      { subject: "Chương 5", vdZone: "KHXH", q: "Sự khác biệt cơ bản giữa Hoạch định chiến lược và Hoạch định tác nghiệp thể hiện ở 3 khía cạnh: tầm thời gian, phạm vi tác động và yếu tố thứ ba là gì?", a: "Mức độ chi tiết" },
      { subject: "Chương 6", vdZone: "HBC", q: "Trong quá trình ủy quyền, dù nhà quản lý cấp trên đã giao quyền hạn và nhiệm vụ cho cấp dưới thực hiện, ai là người vẫn phải chịu trách nhiệm cuối cùng trước cấp cao hơn?", a: "Người ủy quyền" },
      { subject: "Chương 7", vdZone: "KHXH", q: "Theo thuyết ERG của Clayton Alderfer rút gọn từ tháp Maslow thành 3 nhóm nhu cầu, 3 chữ cái E - R - G tương ứng với Tồn tại, Quan hệ và nhóm nhu cầu nào?", a: "Phát triển" },
      { subject: "Chương 1", vdZone: "HBC", q: "Trong chu trình quản lý gồm 4 chức năng Hoạch định, Tổ chức, Lãnh đạo, Kiểm soát, chức năng nào đóng vai trò cầu nối trực tiếp biến kế hoạch trên giấy thành hành động thực tế của con người?", a: "Lãnh đạo" },
      { subject: "Bổ sung", vdZone: "KHTN", q: "Trong lý thuyết xếp hàng và quản trị vận hành, nguyên tắc Pareto (quy tắc 80/20) thường được nhà quản lý áp dụng để tập trung nguồn lực kiểm soát vào nhóm yếu tố nào?", a: "20% nguyên nhân trọng yếu tạo ra 80% kết quả" },
      { subject: "Chương 3", vdZone: "KHXH", q: "Trường phái Quản trị Nhật Bản (Thuyết Z của William Ouchi) đề cao cơ chế ra quyết định tập thể có sự đồng thuận từ dưới lên gọi bằng thuật ngữ tiếng Nhật nào?", a: "Ringi" },
      { subject: "Chương 5", vdZone: "HBC", q: "Khi phân tích đối thủ cạnh tranh bằng ma trận hình ảnh cạnh tranh (CPM), tổng trọng số của tất cả các yếu tố thành công chủ yếu luôn phải bằng bao nhiêu?", a: "1" },
      { subject: "Bổ sung", vdZone: "KHTN", q: "Trong quản trị tinh gọn và Six Sigma, mức chất lượng đạt chuẩn 6 Sigma tương ứng với tối đa bao nhiêu lỗi trên một triệu cơ hội sản xuất?", a: "3,4 lỗi" }
    ]
  },
  cauHoiPhu: [
    { subject: "Chương 1", q: "Quá trình tác động có tổ chức và có hướng đích của chủ thể quản lý lên đối tượng bị quản lý nhằm đạt mục tiêu chung được gọi là gì?", a: "Hoạt động quản lý" },
    { subject: "Chương 3", q: "Ai là tác giả của thuyết quản trị theo mục tiêu MBO?", a: "Peter Drucker" },
    { subject: "Chương 5", q: "Chữ O trong ma trận phân tích SWOT đại diện cho yếu tố nào?", a: "Cơ hội" },
    { subject: "Chương 7", q: "Nhà tâm lý học đề xuất tháp nhu cầu 5 bậc nổi tiếng tên là gì?", a: "Abraham Maslow" },
    { subject: "Chương 4", q: "Quyết định chỉ giải quyết một vấn đề phát sinh mới mẻ, chưa có tiền lệ gọi là quyết định gì?", a: "Quyết định không theo chương trình" },
    { subject: "Bổ sung", q: "Tên viết tắt tiếng Anh của chức danh Giám đốc Tài chính trong doanh nghiệp là gì?", a: "CFO" }
  ]
};

export const QLH_QUESTION_SET: OlympiaQuestionSet = autoTagOlympiaSet(
  withExtraKhoiDong(RAW_QLH_SET, QLH_EXTRA_KD),
  true
);

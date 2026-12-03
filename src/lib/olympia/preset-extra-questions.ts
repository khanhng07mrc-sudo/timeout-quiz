import type { VeDichQuestion } from "./types";

export const SAMPLE_EXTRA_VEDICH: Record<"10" | "20" | "30" | "40", VeDichQuestion[]> = {
  "10": [
    { subject: "Toán", vdZone: "KHTN", type: "theory", q: "Tổng các góc trong của một tứ giác lồi bằng bao nhiêu độ?", a: "360 độ" },
    { subject: "Vật lý", vdZone: "KHTN", type: "theory", q: "Trong hệ SI, đơn vị đo công suất cơ học và công suất điện là gì?", a: "Oát (W)" },
    { subject: "Hóa học", vdZone: "KHTN", type: "theory", q: "Khí hiếm nhẹ thứ hai trong bảng tuần hoàn, thường dùng để bơm khinh khí cầu an toàn là khí nào?", a: "Heli" },
    { subject: "Sinh học", vdZone: "KHTN", type: "theory", q: "Bào quan nào trong tế bào thực hiện chức năng tổng hợp protein?", a: "Ribôxôm" },
    { subject: "Tin học", vdZone: "KHTN", type: "theory", q: "Một Byte tiêu chuẩn gồm bao nhiêu bit?", a: "8 bit" },
    { subject: "Địa lý", vdZone: "KHXH", type: "theory", q: "Đỉnh núi nào cao nhất Việt Nam và được mệnh danh là 'Nóc nhà Đông Dương'?", a: "Fansipan" },
    { subject: "Lịch sử", vdZone: "KHXH", type: "theory", q: "Chiến thắng Điện Biên Phủ 'lừng lẫy năm châu, chấn động địa cầu' diễn ra vào ngày tháng năm nào?", a: "7/5/1954" },
    { subject: "Văn học", vdZone: "KHXH", type: "theory", q: "Bài thơ 'Bài thơ về tiểu đội xe không kính' là sáng tác nổi tiếng của nhà thơ nào?", a: "Phạm Tiến Duật" },
    { subject: "GDCD", vdZone: "KHXH", type: "theory", q: "Theo Hiến pháp Việt Nam, công dân đủ bao nhiêu tuổi trở lên có quyền bầu cử đại biểu Quốc hội?", a: "18 tuổi" },
    { subject: "Địa lý", vdZone: "KHXH", type: "theory", q: "Tỉnh nào của Việt Nam có diện tích lớn nhất cả nước?", a: "Nghệ An" },
    { subject: "Thể thao", vdZone: "HBC", type: "theory", q: "Môn thể thao nào được mệnh danh là 'Môn thể thao vua' trên toàn thế giới?", a: "Bóng đá" },
    { subject: "Âm nhạc", vdZone: "HBC", type: "theory", q: "Nhạc sĩ nào là tác giả của các ca khúc nổi tiếng 'Diễm xưa' và 'Nối vòng tay lớn'?", a: "Trịnh Công Sơn" },
    { subject: "Tiếng Anh", vdZone: "HBC", type: "theory", q: "Trong tiếng Anh, từ 'Artificial Intelligence' thường được viết tắt bằng hai chữ cái nào?", a: "AI" },
    { subject: "HBC", vdZone: "HBC", type: "theory", q: "Quốc gia nào ở Đông Nam Á có thủ đô là Jakarta?", a: "Indonesia" },
    { subject: "Toán", vdZone: "KHTN", type: "theory", q: "Số thập phân 0,25 viết dưới dạng phân số tối giản là gì?", a: "1/4" },
    { subject: "Vật lý", vdZone: "KHTN", type: "theory", q: "Âm thanh không thể truyền được trong môi trường nào?", a: "Chân không" },
    { subject: "Hóa học", vdZone: "KHTN", type: "theory", q: "Công thức hóa học của khí cacbonic (carbon dioxide) là gì?", a: "CO2" },
    { subject: "Sinh học", vdZone: "KHTN", type: "theory", q: "Nhóm máu nào trong hệ ABO được gọi là nhóm máu chuyên cho hồng cầu?", a: "Nhóm máu O" },
    { subject: "Lịch sử", vdZone: "KHXH", type: "theory", q: "Vị danh tướng nào đã ba lần lãnh đạo quân dân Đại Việt thời Trần đánh thắng quân xâm lược Nguyên Mông?", a: "Trần Hưng Đạo" },
    { subject: "Văn học", vdZone: "KHXH", type: "theory", q: "Bài thơ 'Đây thôn Vĩ Dạ' là sáng tác tiêu biểu của nhà thơ nào?", a: "Hàn Mặc Tử" },
    { subject: "Địa lý", vdZone: "KHXH", type: "theory", q: "Đại dương nào có diện tích lớn nhất trên Trái Đất?", a: "Thái Bình Dương" },
    { subject: "HBC", vdZone: "HBC", type: "theory", q: "Biểu tượng Olympic gồm năm vòng tròn lồng vào nhau tượng trưng cho điều gì?", a: "Năm châu lục" },
    { subject: "Nghệ thuật", vdZone: "HBC", type: "theory", q: "Loại hình nghệ thuật sân khấu truyền thống nào của vùng Đồng bằng Bắc Bộ sử dụng rối biểu diễn trên mặt nước?", a: "Múa rối nước" }
  ],
  "20": [
    { subject: "Toán", vdZone: "KHTN", type: "theory", q: "Một hình lập phương có diện tích toàn phần là 150 cm². Thể tích của hình lập phương đó là bao nhiêu cm³?", a: "125 cm³" },
    { subject: "Vật lý", vdZone: "KHTN", type: "theory", q: "Một vật rơi tự do từ độ cao 20 m với gia tốc trọng trường g = 10 m/s². Thời gian để vật chạm đất là bao nhiêu giây?", a: "2 giây" },
    { subject: "Hóa học", vdZone: "KHTN", type: "theory", q: "Kim loại nào có tính dẫn điện tốt nhất trong tất cả các kim loại ở điều kiện thường?", a: "Bạc (Ag)" },
    { subject: "Sinh học", vdZone: "KHTN", type: "theory", q: "Trong quá trình quang hợp của cây xanh, khí nào được giải phóng ra ngoài môi trường?", a: "Khí oxy (O2)" },
    { subject: "Tin học", vdZone: "KHTN", type: "theory", q: "Trong lập trình, cấu trúc dữ liệu hoạt động theo nguyên tắc LIFO (Vào sau ra trước) gọi là gì?", a: "Ngăn xếp (Stack)" },
    { subject: "Lịch sử", vdZone: "KHXH", type: "theory", q: "Hiệp định Giơ-ne-vơ về chấm dứt chiến tranh, lập lại hòa bình ở Đông Dương được ký kết vào ngày tháng năm nào?", a: "21/7/1954" },
    { subject: "Địa lý", vdZone: "KHXH", type: "theory", q: "Vùng kinh tế nào của Việt Nam dẫn đầu cả nước về sản lượng lúa gạo và thủy sản xuất khẩu?", a: "Đồng bằng sông Cửu Long" },
    { subject: "Văn học", vdZone: "KHXH", type: "theory", q: "Bản dịch tác phẩm 'Chinh phụ ngâm' của nữ sĩ Đoàn Thị Điểm được viết theo thể thơ truyền thống nào?", a: "Song thất lục bát" },
    { subject: "Kinh tế", vdZone: "KHXH", type: "theory", q: "Chỉ số đo lường tổng giá trị thị trường của tất cả hàng hóa và dịch vụ cuối cùng được sản xuất ra trong phạm vi lãnh thổ một quốc gia trong một thời kỳ viết tắt là gì?", a: "GDP" },
    { subject: "Lịch sử", vdZone: "KHXH", type: "theory", q: "Cuộc khởi nghĩa Lam Sơn (1418–1427) chống quân Minh xâm lược do ai lãnh đạo?", a: "Lê Lợi" },
    { subject: "HBC", vdZone: "HBC", type: "theory", q: "Quần thể danh thắng Tràng An thuộc tỉnh Ninh Bình được UNESCO công nhận là Di sản gì đầu tiên tại Việt Nam và Đông Nam Á?", a: "Di sản hỗn hợp (Văn hóa và Thiên nhiên thế giới)" },
    { subject: "Thể thao", vdZone: "HBC", type: "theory", q: "Vận động viên bắn súng nào đã mang về tấm Huy chương Vàng Olympic đầu tiên trong lịch sử thể thao Việt Nam tại Rio 2016?", a: "Hoàng Xuân Vinh" },
    { subject: "Âm nhạc", vdZone: "HBC", type: "theory", q: "Hợp âm trưởng cơ bản trong âm nhạc phương Tây gồm ba nốt: nốt gốc, quãng ba trưởng và quãng nào?", a: "Quãng năm đúng" },
    { subject: "Tiếng Anh", vdZone: "HBC", type: "theory", q: "Trong thành ngữ tiếng Anh 'Break a leg', người nói muốn gửi lời chúc gì tới nghệ sĩ trước giờ biểu diễn?", a: "Chúc may mắn" },
    { subject: "Vật lý", vdZone: "KHTN", type: "theory", q: "Hiện tượng ánh sáng trắng khi đi qua lăng kính bị tách thành dải màu cầu vồng liên tục gọi là hiện tượng gì?", a: "Tán sắc ánh sáng" }
  ],
  "30": [
    { subject: "Toán", vdZone: "KHTN", type: "theory", q: "Giá trị nguyên dương nhỏ nhất của n sao cho tổng 1 + 2 + ... + n lớn hơn 50 là bao nhiêu?", a: "10" },
    { subject: "Vật lý", vdZone: "KHTN", type: "theory", q: "Một bóng đèn ghi 220V - 100W hoạt động bình thường ở hiệu điện thế 220V trong 10 giờ. Điện năng tiêu thụ của bóng đèn là bao nhiêu kWh?", a: "1 kWh" },
    { subject: "Hóa học", vdZone: "KHTN", type: "theory", q: "Hòa tan hoàn toàn 5,6 gam sắt (Fe = 56) trong dung dịch HCl dư thu được bao nhiêu lít khí H2 ở điều kiện tiêu chuẩn cũ (22,4 lít/mol)?", a: "2,24 lít" },
    { subject: "Sinh học", vdZone: "KHTN", type: "theory", q: "Một đoạn phân tử ADN có 3.000 nucleotit, trong đó số nucleotit loại A chiếm 20%. Số nucleotit loại G của đoạn ADN đó là bao nhiêu?", a: "900" },
    { subject: "Tin học", vdZone: "KHTN", type: "theory", q: "Độ phức tạp thời gian trung bình của thuật toán sắp xếp nhanh (QuickSort) trên mảng n phần tử là gì?", a: "O(n log n)" },
    { subject: "Lịch sử", vdZone: "KHXH", type: "theory", q: "Sự kiện 'Bắc Sơn - Nam Kỳ - Đô Lương' năm 1940 được xem là những tiếng súng báo hiệu cho cuộc đấu tranh nào của nhân dân Việt Nam?", a: "Cách mạng tháng Tám 1945" },
    { subject: "Địa lý", vdZone: "KHXH", type: "theory", q: "Quốc gia nào trên thế giới có đường biên giới đất liền giáp nhiều nước láng giềng nhất (14 quốc gia)?", a: "Trung Quốc (và Nga cùng 14 nước)" },
    { subject: "Văn học", vdZone: "KHXH", type: "theory", q: "Trong bài thơ 'Đất Nước' của Nguyễn Khoa Điềm, hai câu thơ 'Khi ta lớn lên Đất Nước đã có rồi / Đất Nước có trong những cái ngày xửa ngày xưa mẹ thường hay kể' trích từ trường ca nào?", a: "Mặt đường khát vọng" },
    { subject: "Triết học", vdZone: "KHXH", type: "theory", q: "Trong phép biện chứng duy vật, quy luật nào chỉ ra nguồn gốc và động lực của sự vận động và phát triển?", a: "Quy luật mâu thuẫn (Thống nhất và đấu tranh giữa các mặt đối lập)" },
    { subject: "Lịch sử", vdZone: "KHXH", type: "theory", q: "Văn Miếu - Quốc Tử Giám được xây dựng dưới thời hai vị vua nào của triều đại nhà Lý?", a: "Lý Thánh Tông và Lý Nhân Tông" },
    { subject: "HBC", vdZone: "HBC", type: "theory", q: "Tác giả bức họa nổi tiếng 'Đêm đầy sao' (The Starry Night) thuộc trường phái Hậu ấn tượng là danh họa người nước nào?", a: "Hà Lan (Vincent van Gogh)" },
    { subject: "Thiên văn", vdZone: "HBC", type: "theory", q: "Hành tinh nào trong Hệ Mặt Trời tự quay quanh trục theo chiều từ Đông sang Tây, ngược chiều với hầu hết các hành tinh khác?", a: "Sao Kim" },
    { subject: "Kinh tế", vdZone: "HBC", type: "theory", q: "Giải thưởng danh giá thường được ví là 'Nobel của ngành Toán học' dành cho các nhà toán học dưới 40 tuổi có tên là gì?", a: "Huy chương Fields" },
    { subject: "Tiếng Anh", vdZone: "HBC", type: "theory", q: "Trong văn học thế giới, cụm từ 'To be, or not to be, that is the question' là lời độc thoại nổi tiếng trong vở bi kịch nào của William Shakespeare?", a: "Hamlet" },
    { subject: "HBC", vdZone: "HBC", type: "theory", q: "Nhật thực toàn phần chỉ có thể xảy ra vào pha nào của Mặt Trăng khi quan sát từ Trái Đất?", a: "Trăng non (Không trăng)" }
  ],
  "40": [
    { subject: "Toán", vdZone: "KHTN", type: "theory", q: "Có bao nhiêu số tự nhiên có 3 chữ số khác nhau được lập từ các chữ số 1, 2, 3, 4, 5 và chia hết cho 5?", a: "12 số" },
    { subject: "Vật lý", vdZone: "KHTN", type: "theory", q: "Một con lắc đơn có chiều dài l dao động điều hòa tại nơi có gia tốc trọng trường g với chu kỳ T = 2 giây. Nếu tăng chiều dài dây lên gấp 4 lần thì chu kỳ mới là bao nhiêu giây?", a: "4 giây" },
    { subject: "Hóa học", vdZone: "KHTN", type: "theory", q: "Cho 13 gam kẽm (Zn = 65) tác dụng hoàn toàn với dung dịch axit sunfuric loãng dư. Khối lượng muối kẽm sunfat (ZnSO4 = 161) thu được là bao nhiêu gam?", a: "32,2 gam" },
    { subject: "Sinh học", vdZone: "KHTN", type: "theory", q: "Trong cơ chế tự nhân đôi ADN, enzim nào làm nhiệm vụ tổng hợp mạch mới theo chiều 5' -> 3' dựa trên mạch khuôn?", a: "ADN polimeraza" },
    { subject: "Tin học", vdZone: "KHTN", type: "theory", q: "Trong mạng máy tính, giao thức tầng giao vận nào đảm bảo truyền dữ liệu tin cậy, đúng thứ tự thông qua cơ chế bắt tay ba bước?", a: "TCP" },
    { subject: "Lịch sử", vdZone: "KHXH", type: "theory", q: "Trong chiến dịch Hồ Chí Minh lịch sử tháng 4/1975, lực lượng nào đã mở màn bằng trận đánh vào thị xã Xuân Lộc - 'cánh cửa thép' phía Đông Sài Gòn?", a: "Quân đoàn 4" },
    { subject: "Địa lý", vdZone: "KHXH", type: "theory", q: "Tại sao vùng đồng bằng ven biển miền Trung Việt Nam thường có mùa mưa lệch hẳn sang thu đông thay vì mùa hạ như hai miền Bắc - Nam?", a: "Do tác động kết hợp của dãy Trường Sơn chắn gió mùa Đông Bắc và dải hội tụ nhiệt đới" },
    { subject: "Văn học", vdZone: "KHXH", type: "theory", q: "Trong 'Vợ nhặt' của Kim Lân, chi tiết nào ở cuối tác phẩm biểu tượng cho niềm tin và hướng đi cách mạng của người nông dân trong nạn đói 1945?", a: "Hình ảnh lá cờ đỏ sao vàng và đoàn người phá kho thóc Nhật" },
    { subject: "Lịch sử", vdZone: "KHXH", type: "theory", q: "Hội nghị thành lập Đảng Cộng sản Việt Nam đầu năm 1930 do Nguyễn Ái Quốc chủ trì đã diễn ra tại bán đảo nào?", a: "Cửu Long (Hương Cảng / Hồng Kông)" },
    { subject: "Kinh tế", vdZone: "KHXH", type: "theory", q: "Trong kinh tế học vĩ mô, tình trạng nền kinh tế vừa có lạm phát cao vừa suy giảm tăng trưởng và thất nghiệp tăng cao gọi là gì?", a: "Lạm phát đình đốn (Stagflation)" },
    { subject: "HBC", vdZone: "HBC", type: "theory", q: "Nhà vật lý lý thuyết nào đã đề xuất thuyết Tương đối hẹp năm 1905 và nhận giải Nobel Vật lý năm 1921 nhờ giải thích hiệu ứng quang điện?", a: "Albert Einstein" },
    { subject: "Nghệ thuật", vdZone: "HBC", type: "theory", q: "Kiệt tác kiến trúc Taj Mahal bằng đá cẩm thạch trắng nổi tiếng tại thành phố Agra thuộc quốc gia nào?", a: "Ấn Độ" },
    { subject: "Thiên văn", vdZone: "HBC", type: "theory", q: "Định luật vạn vật hấp dẫn phát biểu rằng lực hút giữa hai chất điểm tỷ lệ thuận với tích hai khối lượng và tỷ lệ nghịch với đại lượng nào?", a: "Bình phương khoảng cách giữa chúng" },
    { subject: "Toán", vdZone: "KHTN", type: "theory", q: "Trong một giải đấu cờ vua có 8 kỳ thủ thi đấu vòng tròn một lượt (mỗi cặp đấu đúng 1 ván). Tổng số ván đấu của cả giải là bao nhiêu?", a: "28 ván" }
  ]
};

export const BAC_AI_EXTRA_VEDICH: Record<"10" | "20" | "30" | "40", VeDichQuestion[]> = {
  "10": [
    { subject: "Dự án Bác Ái", vdZone: "HBC", type: "theory", q: "Nhà máy Thủy điện Tích năng Bác Ái nằm trên địa bàn tỉnh nào của Việt Nam?", a: "Ninh Thuận" },
    { subject: "Luật Đấu thầu", vdZone: "KHXH", type: "theory", q: "Cơ quan hành chính nhà nước cao nhất ban hành Nghị định quy định chi tiết thi hành Luật Đấu thầu là cơ quan nào?", a: "Chính phủ" },
    { subject: "Luật Đấu thầu", vdZone: "KHXH", type: "theory", q: "Trong đấu thầu qua mạng tại Việt Nam, hệ thống cổng thông tin điện tử quốc gia về đấu thầu gọi là gì?", a: "Hệ thống mạng đấu thầu quốc gia" },
    { subject: "Luật Đấu thầu", vdZone: "KHXH", type: "theory", q: "Giá trị bảo đảm dự thầu đối với gói thầu quy mô lớn thông thường được quy định trong khoảng bao nhiêu phần trăm giá gói thầu?", a: "Từ 1% đến 3%" },
    { subject: "Dự án Bác Ái", vdZone: "KHTN", type: "theory", q: "Cơ quan quản lý nhà nước cấp bộ phụ trách chuyên ngành năng lượng và điện lực đối với Dự án Thủy điện Tích năng Bác Ái là bộ nào?", a: "Bộ Công Thương" },
    { subject: "Luật Đấu thầu", vdZone: "KHXH", type: "theory", q: "Hồ sơ do nhà thầu lập và nộp cho bên mời thầu để tham gia dự thầu gọi là gì?", a: "Hồ sơ dự thầu (HSDT)" },
    { subject: "Kỹ thuật điện", vdZone: "KHTN", type: "theory", q: "Thiết bị thủy lực đặc biệt vừa có thể quay chiều bơm nước lên hồ trên vừa quay chiều phát điện gọi là gì?", a: "Tuabin thuận nghịch" },
    { subject: "Luật Đấu thầu", vdZone: "KHXH", type: "theory", q: "Phương thức lựa chọn nhà thầu áp dụng cho gói thầu thiết bị cơ điện phức tạp có tách riêng đề xuất kỹ thuật và đề xuất tài chính gọi là phương thức gì?", a: "Một giai đoạn hai túi hồ sơ" },
    { subject: "Quản lý dự án", vdZone: "HBC", type: "theory", q: "Liên danh nhiều nhà thầu cùng đứng tên tham gia một gói thầu lớn gọi là gì?", a: "Nhà thầu liên danh" },
    { subject: "Dự án Bác Ái", vdZone: "HBC", type: "theory", q: "Thủy điện Tích năng Bác Ái là công trình thủy điện tích năng quy mô lớn đầu tiên tại quốc gia nào?", a: "Việt Nam" },
    { subject: "Kỹ thuật điện", vdZone: "KHTN", type: "theory", q: "Trong giờ thấp điểm ban đêm, tổ máy thủy điện tích năng hoạt động ở chế độ bơm nước từ hồ dưới lên đâu?", a: "Hồ trên" },
    { subject: "Luật Đấu thầu", vdZone: "KHXH", type: "theory", q: "Thời gian có hiệu lực của hồ sơ dự thầu tính từ thời điểm nào?", a: "Thời điểm đóng thầu" },
    { subject: "Quản lý dự án", vdZone: "HBC", type: "theory", q: "Khoản tiền hoặc chứng thư bảo lãnh nhà thầu trúng thầu phải nộp trước khi hợp đồng có hiệu lực gọi là bảo đảm gì?", a: "Bảo đảm thực hiện hợp đồng" },
    { subject: "Dự án Bác Ái", vdZone: "KHTN", type: "theory", q: "Đường ống dẫn nước áp lực nối hồ trên và hồ dưới của Thủy điện Bác Ái được đặt lộ thiên hay ngầm trong lòng núi?", a: "Ngầm trong lòng núi" },
    { subject: "Luật Đấu thầu", vdZone: "KHXH", type: "theory", q: "Hành vi cố ý làm giả tài liệu, hồ sơ năng lực để trục lợi trong quá trình dự thầu thuộc nhóm hành vi bị cấm nào?", a: "Gian lận trong đấu thầu" },
    { subject: "Kỹ thuật điện", vdZone: "KHTN", type: "theory", q: "Trạm biến áp nâng áp của Thủy điện Tích năng Bác Ái kết nối vào lưới điện truyền tải cấp điện áp nào của Việt Nam?", a: "500 kV (hoặc 220 kV)" }
  ],
  "20": [
    { subject: "Luật Đấu thầu", vdZone: "KHXH", type: "theory", q: "Khi mở thầu phương thức một giai đoạn hai túi hồ sơ, túi hồ sơ nào được mở công khai ngay tại lễ mở thầu lần thứ nhất?", a: "Túi hồ sơ đề xuất kỹ thuật" },
    { subject: "Dự án Bác Ái", vdZone: "KHTN", type: "theory", q: "Trong Gói thầu 01TB-BA, bên cạnh tuabin bơm thuận nghịch và máy phát - động cơ đồng bộ, thiết bị đóng cắt cách điện khí SF6 viết tắt là gì?", a: "GIS" },
    { subject: "Quản lý dự án", vdZone: "HBC", type: "theory", q: "Theo quy định đấu thầu quốc tế (ICB), ngôn ngữ chính thức lập hồ sơ mời thầu và hồ sơ dự thầu thường là tiếng Việt kèm theo ngôn ngữ nào?", a: "Tiếng Anh" },
    { subject: "Luật Đấu thầu", vdZone: "KHXH", type: "theory", q: "Phương pháp đánh giá hồ sơ dự thầu kết hợp cả điểm kỹ thuật và giá dự thầu thành một thước đo thống nhất gọi là phương pháp gì?", a: "Phương pháp kết hợp giữa kỹ thuật và giá" },
    { subject: "Kỹ thuật điện", vdZone: "KHTN", type: "theory", q: "Thiết bị điện từ nào dùng để nâng điện áp đầu ra của máy phát điện nhà máy thủy điện lên cấp điện áp truyền tải 500 kV nhằm giảm tổn thất trên đường dây?", a: "Máy biến áp tăng áp" },
    { subject: "Luật Đấu thầu", vdZone: "KHXH", type: "theory", q: "Trong trường hợp chỉ có một nhà thầu vượt qua bước đánh giá kỹ thuật ở phương thức một giai đoạn hai túi hồ sơ, bước tiếp theo có mở hồ sơ đề xuất tài chính của nhà thầu đó không?", a: "Có" },
    { subject: "Dự án Bác Ái", vdZone: "HBC", type: "theory", q: "Hồ trên của Thủy điện Tích năng Bác Ái được xây dựng trên đỉnh núi nào thuộc huyện Bác Ái cũ (nay thuộc tỉnh Khánh Hòa/Ninh Thuận)?", a: "Đỉnh núi Hòn Cò" },
    { subject: "Quản lý dự án", vdZone: "KHXH", type: "theory", q: "Các điều kiện thương mại, thanh toán, phạt vi phạm và giải quyết tranh chấp trong hợp đồng EPC/thiết bị được quy định ở phần nào của hợp đồng?", a: "Điều kiện chung và Điều kiện cụ thể của hợp đồng" },
    { subject: "Kỹ thuật điện", vdZone: "KHTN", type: "theory", q: "Vì sao thủy điện tích năng đặc biệt hữu ích khi tỷ trọng điện mặt trời và điện gió tăng cao tại khu vực Nam Trung Bộ?", a: "Giúp hấp thụ công suất dư thừa và điều tần ổn định lưới điện" },
    { subject: "Luật Đấu thầu", vdZone: "KHXH", type: "theory", q: "Nhà thầu phụ đặc biệt được nêu đích danh trong hồ sơ dự thầu để đảm nhận phần công việc chuyên môn quan trọng gọi là gì?", a: "Nhà thầu phụ đặc biệt" },
    { subject: "Dự án Bác Ái", vdZone: "HBC", type: "theory", q: "Hình thức đấu thầu gói thầu 01TB-BA được tổ chức theo phạm vi trong nước hay đấu thầu rộng rãi quốc tế?", a: "Đấu thầu rộng rãi quốc tế" },
    { subject: "Quản lý dự án", vdZone: "KHTN", type: "theory", q: "Trong hợp đồng cung cấp thiết bị cơ điện quốc tế, điều kiện giao hàng mà người bán giao hàng đến cảng dỡ tại nước người mua (chưa gồm thuế nhập khẩu) thường theo chuẩn Incoterms nào?", a: "CIF (hoặc DAP/CIP)" }
  ],
  "30": [
    { subject: "Luật Đấu thầu", vdZone: "KHXH", type: "theory", q: "Trong phương pháp giá đánh giá (Evaluated Price), ngoài giá dự thầu sau sửa lỗi và hiệu chỉnh sai lệch, yếu tố nào được quy đổi về cùng mặt bằng để so sánh giữa các nhà thầu?", a: "Chi phí vận hành, bảo dưỡng vòng đời thiết bị và tiến độ" },
    { subject: "Dự án Bác Ái", vdZone: "KHTN", type: "theory", q: "Nếu 4 tổ máy Thủy điện Tích năng Bác Ái (tổng 1.200 MW) phát điện liên tục ở công suất định mức trong 5 giờ cao điểm, tổng sản lượng điện phát ra là bao nhiêu MWh?", a: "6.000 MWh" },
    { subject: "Quản lý dự án", vdZone: "HBC", type: "theory", q: "Thử nghiệm nghiệm thu tại nhà máy chế tạo trước khi đóng gói vận chuyển thiết bị cơ điện sang công trường viết tắt là gì?", a: "FAT (Factory Acceptance Test)" },
    { subject: "Luật Đấu thầu", vdZone: "KHXH", type: "theory", q: "Thời hạn tối thiểu để nhà thầu chuẩn bị hồ sơ dự thầu đối với đấu thầu rộng rãi quốc tế theo Luật Đấu thầu là bao nhiêu ngày kể từ ngày phát hành HSMT?", a: "35 ngày" },
    { subject: "Kỹ thuật điện", vdZone: "KHTN", type: "theory", q: "Công nghệ máy phát - động cơ đồng bộ tốc độ thay đổi (Variable Speed) cho phép điều chỉnh công suất bơm linh hoạt hơn bằng cách điều khiển yếu tố nào của rô-to?", a: "Tần số dòng kích từ rô-to" },
    { subject: "Quản lý dự án", vdZone: "HBC", type: "theory", q: "Thử nghiệm nghiệm thu tại công trường sau khi lắp đặt hoàn chỉnh tổ máy viết tắt là gì?", a: "SAT (Site Acceptance Test)" },
    { subject: "Luật Đấu thầu", vdZone: "KHXH", type: "theory", q: "Khi sửa lỗi số học trong hồ sơ dự thầu, nếu có sự sai khác giữa đơn giá và thành tiền thì bên mời thầu căn cứ vào giá trị nào để hiệu chỉnh?", a: "Đơn giá" },
    { subject: "Dự án Bác Ái", vdZone: "KHTN", type: "theory", q: "Cột nước tính toán lớn của Thủy điện Tích năng Bác Ái (khoảng hơn 300 m) là yếu tố quyết định lựa chọn loại tuabin thủy lực nào?", a: "Tuabin Francis thuận nghịch" },
    { subject: "Quản lý dự án", vdZone: "KHXH", type: "theory", q: "Quy trình giải quyết kiến nghị trong đấu thầu theo Luật Đấu thầu quy định nhà thầu gửi kiến nghị lần đầu tới chủ thể nào?", a: "Bên mời thầu hoặc Chủ đầu tư" },
    { subject: "Luật Đấu thầu", vdZone: "HBC", type: "theory", q: "Trong hợp đồng trọn gói của gói thầu thiết bị, khối lượng công việc hoàn thành được thanh toán căn cứ vào đâu?", a: "Tỷ lệ hoàn thành các mốc nghiệm thu quy định trong hợp đồng" },
    { subject: "Kỹ thuật điện", vdZone: "KHTN", type: "theory", q: "Hiện tượng va đập thủy lực gây tăng áp suất đột ngột trong đường ống áp lực khi đóng nhanh van tổ máy thủy điện gọi là hiện tượng gì?", a: "Nước va (Water Hammer)" },
    { subject: "Quản lý dự án", vdZone: "KHXH", type: "theory", q: "Trong đấu thầu quốc tế sử dụng vốn ODA hoặc vốn vay ưu đãi, bộ mẫu hồ sơ mời thầu chuẩn quốc tế phổ biến của các ngân hàng phát triển viết tắt là gì?", a: "SBD (Standard Bidding Documents)" }
  ],
  "40": [
    { subject: "Dự án Bác Ái", vdZone: "KHTN", type: "theory", q: "Với hiệu suất chu trình tích năng đạt 75%, để phát ra 3.000 MWh điện trong giờ cao điểm, nhà máy cần tiêu thụ bao nhiêu MWh điện lưới ở giờ thấp điểm để bơm nước lên hồ trên?", a: "4.000 MWh" },
    { subject: "Luật Đấu thầu", vdZone: "KHXH", type: "theory", q: "Trong phương pháp đánh giá kết hợp kỹ thuật và giá với tỷ trọng Kỹ thuật 70% - Giá 30%, nếu Nhà thầu A đạt 90 điểm kỹ thuật và 80 điểm giá thì điểm tổng hợp là bao nhiêu?", a: "87 điểm" },
    { subject: "Quản lý dự án", vdZone: "HBC", type: "theory", q: "Trong hợp đồng FIDIC Sách Bạc (Silver Book) hoặc Sách Vàng cho dự án năng lượng lớn, bên nào chịu phần lớn rủi ro về thiết kế và tiến độ thi công trọn gói?", a: "Nhà thầu" },
    { subject: "Kỹ thuật điện", vdZone: "KHTN", type: "theory", q: "Tại sao buồng máy của Nhà máy Thủy điện Tích năng Bác Ái được thiết kế đặt ngầm sâu dưới mực nước hồ dưới?", a: "Để đảm bảo áp lực cột nước hút dương, chống hiện tượng xâm thực (Cavitation) cho bánh công tác khi bơm" },
    { subject: "Luật Đấu thầu", vdZone: "KHXH", type: "theory", q: "Nếu một nhà thầu có giá dự thầu thấp bất thường so với giá gói thầu, bên mời thầu phải thực hiện thủ tục gì trước khi kết luận loại bỏ hay chấp nhận?", a: "Yêu cầu nhà thầu giải trình làm rõ các yếu tố cấu thành giá dự thầu" },
    { subject: "Quản lý dự án", vdZone: "HBC", type: "theory", q: "Công cụ trực quan hóa tiến độ thực hiện các mốc công việc theo thanh ngang thời gian trong quản lý dự án gói thầu 01TB-BA gọi là gì?", a: "Biểu đồ Gantt" },
    { subject: "Dự án Bác Ái", vdZone: "KHXH", type: "theory", q: "Việc kết hợp hồ dưới của Thủy điện Tích năng Bác Ái với hồ Sông Cái thuộc hệ thống thủy lợi Tân Mỹ mang lại lợi ích kép nào cho địa phương?", a: "Vừa điều tiết nước tưới nông nghiệp vùng khô hạn, vừa ổn định nguồn nước tuần hoàn phát điện" },
    { subject: "Kỹ thuật điện", vdZone: "KHTN", type: "theory", q: "Trong hệ thống điều khiển SCADA của nhà máy thủy điện tích năng, chế độ chuyển đổi nhanh từ đang bơm sang phát điện nhằm ứng cứu tần số lưới điện gọi là chế độ gì?", a: "Chế độ quay đồng bộ / chuyển pha nhanh (Quick Changeover)" }
  ]
};

import type { QA } from "./types";

export const MRC_EXTRA_KD: { solo: Record<string, QA[]>; shared: QA[] } = {
  solo: {
    "1": [
      { subject: "Thống kê", kdZone: "MATH_IT", vdZone: "KHTN", q: "Trong bảng hỏi khảo sát, câu hỏi yêu cầu xếp hạng 3 thương hiệu theo thứ tự yêu thích từ 1 đến 3 thuộc thang đo gì?", a: "Thang đo thứ bậc" },
      { subject: "Marketing", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Chiến dịch quảng cáo chỉ trả tiền khi người dùng thực hiện một hành động chuyển đổi cụ thể gọi tắt là gì?", a: "CPA" },
      { subject: "Xu hướng", kdZone: "ARTS_SPORTS", vdZone: "HBC", q: "Hình thức phát sóng trực tiếp giới thiệu và chốt đơn sản phẩm ngay trên TikTok Shop, Shopee hay Facebook gọi là gì?", a: "Livestream bán hàng" },
      { subject: "Dữ liệu", kdZone: "MATH_IT", vdZone: "KHTN", q: "Hàm trong Excel dùng để đếm số ô thỏa mãn một điều kiện cụ thể (ví dụ đếm số đáp viên chọn 'Có') là hàm gì?", a: "COUNTIF" }
    ],
    "2": [
      { subject: "Nghiên cứu TT", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Bảng hỏi trực tuyến gửi qua liên kết mạng xã hội nhưng không kiểm soát được tỷ lệ đại diện tổng thể thuộc chọn mẫu gì?", a: "Chọn mẫu thuận tiện" },
      { subject: "Thống kê", kdZone: "MATH_IT", vdZone: "KHTN", q: "Nếu 25% trong tổng số 800 đáp viên đánh giá 'Rất hài lòng', số lượng đáp viên đó là bao nhiêu?", a: "200" },
      { subject: "Kinh tế số", kdZone: "SOCIAL_SCI", vdZone: "HBC", q: "Chỉ số đo lường tổng số người dùng duy nhất đã nhìn thấy bài đăng hoặc quảng cáo ít nhất một lần gọi là độ gì?", a: "Độ tiếp cận" },
      { subject: "Hành vi", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Giai đoạn đầu tiên trong mô hình 5 bước ra quyết định mua hàng của người tiêu dùng là gì?", a: "Nhận biết nhu cầu" }
    ],
    "3": [
      { subject: "Marketing", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Nhóm sản phẩm bán chạy nhanh, giá thành thấp và khách hàng ít cân nhắc trước khi mua gọi là hàng hóa gì?", a: "Hàng tiện lợi" },
      { subject: "Dữ liệu", kdZone: "MATH_IT", vdZone: "KHTN", q: "Biểu đồ thanh ngang hoặc cột dọc thường dùng để so sánh tần suất giữa các nhóm phân loại khác nhau gọi là gì?", a: "Biểu đồ cột" },
      { subject: "Thương hiệu", kdZone: "GENERAL", vdZone: "HBC", q: "Chiến lược tiếp thị gắn liền với bao bì thân thiện môi trường và phát triển bền vững được gọi là tiếp thị gì?", a: "Tiếp thị xanh" },
      { subject: "Thống kê", kdZone: "MATH_IT", vdZone: "KHTN", q: "Giá trị trung bình cộng của 4 điểm đánh giá 6, 8, 9, 9 là bao nhiêu?", a: "8" }
    ],
    "4": [
      { subject: "Nghiên cứu TT", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Lỗi xảy ra khi đáp viên bỏ qua không trả lời một số câu hỏi nhạy cảm về thu nhập trong bảng hỏi gọi là lỗi gì?", a: "Lỗi không phản hồi" },
      { subject: "Kinh tế số", kdZone: "SOCIAL_SCI", vdZone: "HBC", q: "Tình trạng khách hàng đã thêm sản phẩm vào giỏ trên sàn thương mại điện tử nhưng thoát ra không thanh toán gọi là gì?", a: "Bỏ giỏ hàng" },
      { subject: "Dữ liệu", kdZone: "MATH_IT", vdZone: "KHTN", q: "Trong Python, thư viện trực quan hóa dữ liệu phổ biến đi kèm với Matplotlib là gì?", a: "Seaborn" },
      { subject: "Thương hiệu", kdZone: "ARTS_SPORTS", vdZone: "KHXH", q: "Khẩu hiệu ngắn gọn truyền tải thông điệp cốt lõi của một thương hiệu trong quảng cáo gọi là gì?", a: "Khẩu hiệu" }
    ],
    "5": [
      { subject: "Thống kê", kdZone: "MATH_IT", vdZone: "KHTN", q: "Trong kiểm định giả thuyết, giả thuyết khẳng định 'không có sự khác biệt' hoặc 'không có mối liên hệ' ký hiệu là gì?", a: "H0" },
      { subject: "Marketing", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Hình thức tiếp thị thu hút khách hàng tự nhiên bằng bài viết, video hữu ích thay vì quảng cáo chen ngang gọi là tiếp thị gì?", a: "Tiếp thị nội dung" },
      { subject: "Nghiên cứu TT", kdZone: "GENERAL", vdZone: "HBC", q: "Trong bảng hỏi nghiên cứu thị trường, loại câu hỏi chỉ cho phép đáp viên chọn một trong hai phương án đối lập như 'Có' hoặc 'Không' gọi là câu hỏi gì?", a: "Câu hỏi nhị phân" },
      { subject: "Dữ liệu", kdZone: "MATH_IT", vdZone: "KHTN", q: "Tập hợp các dữ liệu có khối lượng cực lớn, tốc độ tạo sinh nhanh và đa dạng định dạng gọi là gì?", a: "Dữ liệu lớn" }
    ],
    "6": [
      { subject: "Hành vi", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Cảm giác băn khoăn, tiếc nuối của khách hàng ngay sau khi vừa quyết định mua một món đồ đắt tiền gọi là gì?", a: "Bất hòa nhận thức sau mua" },
      { subject: "Kinh tế số", kdZone: "MATH_IT", vdZone: "KHTN", q: "Chỉ số đo lường tổng lượt thích, bình luận, chia sẻ trên tổng lượt tiếp cận bài đăng mạng xã hội gọi là tỷ lệ gì?", a: "Tỷ lệ tương tác" },
      { subject: "Nghiên cứu TT", kdZone: "GENERAL", vdZone: "HBC", q: "Phương pháp kết hợp song song cả nghiên cứu định tính và nghiên cứu định lượng trong cùng một dự án gọi là gì?", a: "Phương pháp hỗn hợp" },
      { subject: "Marketing", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Hiệu ứng truyền miệng tự nhiên khi khách hàng tự khen ngợi và lan tỏa thương hiệu không cần trả phí gọi là kênh truyền thông gì?", a: "Truyền thông lan truyền" }
    ],
    "7": [
      { subject: "Thống kê", kdZone: "MATH_IT", vdZone: "KHTN", q: "Đại lượng đo mức độ phân tán của dữ liệu quanh giá trị trung bình bằng căn bậc hai của phương sai là gì?", a: "Độ lệch chuẩn" },
      { subject: "Nghiên cứu TT", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Phỏng vấn trực tiếp mặt đối mặt bằng máy tính bảng tại điểm bán viết tắt là gì?", a: "CAPI" },
      { subject: "Thị trường", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Phân khúc nhỏ có nhu cầu chuyên biệt mà các đối thủ lớn thường bỏ ngỏ gọi là thị trường gì?", a: "Thị trường ngách" },
      { subject: "Dữ liệu", kdZone: "MATH_IT", vdZone: "KHTN", q: "Trong bảng dữ liệu, một hàng đại diện cho một đối tượng quan sát, còn một cột đại diện cho yếu tố nào?", a: "Một biến số" }
    ],
    "8": [
      { subject: "Marketing", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Chiến lược định giá sản phẩm mới ở mức cao ngay khi ra mắt để thu lợi nhuận từ nhóm khách hàng sẵn sàng chi trả gọi là gì?", a: "Định giá hớt váng" },
      { subject: "Nghiên cứu TT", kdZone: "SOCIAL_SCI", vdZone: "HBC", q: "Phỏng vấn qua điện thoại có sự hỗ trợ của máy tính viết tắt là gì?", a: "CATI" },
      { subject: "Thống kê", kdZone: "MATH_IT", vdZone: "KHTN", q: "Biểu đồ cột liền nhau dùng để hiển thị phân phối tần suất của một biến liên tục qua các khoảng chia gọi là biểu đồ gì?", a: "Biểu đồ tần suất" },
      { subject: "Nghiên cứu TT", kdZone: "GENERAL", vdZone: "HBC", q: "Trong một báo cáo nghiên cứu thị trường, phần trình bày giới hạn cỡ mẫu và sai số tiềm ẩn nằm ở mục nào?", a: "Phương pháp nghiên cứu" }
    ]
  },
  shared: [
    { subject: "Nghiên cứu TT", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Khảo sát trực tuyến qua Internet có sự hỗ trợ của máy tính viết tắt là gì?", a: "CAWI" },
    { subject: "Thống kê", kdZone: "MATH_IT", vdZone: "KHTN", q: "Khi phân phối dữ liệu có nhiều giá trị ngoại lai quá lớn làm sai lệch trung bình cộng, đại lượng nào phản ánh phân tán bằng hiệu giữa tứ phân vị thứ ba và thứ nhất?", a: "Khoảng tứ phân vị" },
    { subject: "Marketing", kdZone: "SOCIAL_SCI", vdZone: "HBC", q: "Trong mô hình tiếp thị tăng trưởng AARRR, chữ R cuối cùng biểu thị việc khách hàng cũ giới thiệu bạn bè gọi là gì?", a: "Giới thiệu" },
    { subject: "Xu hướng", kdZone: "GENERAL", vdZone: "HBC", q: "Các đợt giảm giá chớp nhoáng diễn ra trong khung giờ vàng ngày đôi (như 9/9, 11/11, 12/12) trên sàn thương mại điện tử thường gọi là gì?", a: "Flash Sale" }
  ]
};

export const QLH_EXTRA_KD: { solo: Record<string, QA[]>; shared: QA[] } = {
  solo: {
    "1": [
      { subject: "Chương 1", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Theo giáo trình Quản lý học NEU, đối tượng trực tiếp chịu sự tác động của chủ thể quản lý gọi là gì?", a: "Đối tượng bị quản lý" },
      { subject: "Chương 3", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Trường phái nào coi xí nghiệp là một cỗ máy và tập trung tăng năng suất lao động cá nhân thông qua định mức kỹ thuật?", a: "Quản trị khoa học" },
      { subject: "Chương 5", kdZone: "FOREIGN_LANG", vdZone: "HBC", q: "Trong mô hình SMART, chữ S đầu tiên viết tắt của từ tiếng Anh nào?", a: "Specific" },
      { subject: "Chương 8", kdZone: "MATH_IT", vdZone: "KHTN", q: "Hệ thống báo cáo kết quả tài chính phản ánh doanh thu, chi phí và lợi nhuận của doanh nghiệp trong một kỳ kế toán được gọi là gì?", a: "Báo cáo kết quả kinh doanh" }
    ],
    "2": [
      { subject: "Chương 2", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Nhà quản lý chịu trách nhiệm điều phối trực tiếp giữa ban giám đốc và các tổ đội sản xuất thuộc cấp quản lý nào?", a: "Cấp trung" },
      { subject: "Chương 4", kdZone: "MATH_IT", vdZone: "KHTN", q: "Sản lượng hòa vốn bằng Định phí chia cho hiệu số giữa Giá bán đơn vị và đại lượng nào?", a: "Biến phí đơn vị" },
      { subject: "Chương 6", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Cơ cấu tổ chức trong đó các chuyên gia theo từng lĩnh vực như Nhân sự, Kế toán, Marketing được gom về một phòng ban gọi là cơ cấu gì?", a: "Cơ cấu chức năng" },
      { subject: "Chương 7", kdZone: "GENERAL", vdZone: "HBC", q: "Quyền lực có được nhờ chức vụ chính thức trong cơ cấu tổ chức gọi là quyền lực gì?", a: "Quyền lực vị trí" }
    ],
    "3": [
      { subject: "Chương 1", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Quá trình sử dụng nguồn lực tiết kiệm nhất để tạo ra một đơn vị sản phẩm đầu ra phản ánh tiêu chí nào trong quản lý?", a: "Hiệu suất sử dụng nguồn lực" },
      { subject: "Chương 3", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Theo Max Weber, tổ chức lý tưởng vận hành dựa trên hệ thống quy tắc thành văn, phân công rõ ràng và tuyển dụng theo năng lực gọi là gì?", a: "Quan liêu bàn giấy" },
      { subject: "Chương 5", kdZone: "GENERAL", vdZone: "HBC", q: "Chữ T trong ma trận SWOT viết tắt của từ tiếng Anh nào?", a: "Threats" },
      { subject: "Chương 8", kdZone: "MATH_IT", vdZone: "KHTN", q: "Bước cuối cùng trong quy trình kiểm soát 4 bước là gì?", a: "Điều chỉnh sai lệch" }
    ],
    "4": [
      { subject: "Chương 2", kdZone: "MATH_IT", vdZone: "KHTN", q: "Kỹ năng giúp nhà quản lý kết nối các bộ phận, truyền đạt thông tin và giải quyết xung đột nội bộ hiệu quả được gọi là gì?", a: "Kỹ năng giao tiếp" },
      { subject: "Chương 4", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Phương pháp ra quyết định tập thể yêu cầu mọi thành viên viết ý kiến ra giấy độc lập trước khi thảo luận gọi là kỹ thuật gì?", a: "Kỹ thuật nhóm danh nghĩa" },
      { subject: "Chương 6", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Mối quan hệ giữa số lượng cấp dưới trực tiếp và số tầng quản lý trong một tổ chức có quy mô cố định là quan hệ tỷ lệ gì?", a: "Tỷ lệ nghịch" },
      { subject: "Chương 7", kdZone: "GENERAL", vdZone: "HBC", q: "Quyền lực xuất phát từ kiến thức chuyên môn và tài năng vượt trội của nhà lãnh đạo gọi là quyền lực gì?", a: "Quyền lực chuyên môn" }
    ],
    "5": [
      { subject: "Chương 3", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Thí nghiệm tại nhà máy Hawthorne của công ty Western Electric kéo dài trong giai đoạn nào (thập niên 1920–1930)?", a: "1924 - 1932" },
      { subject: "Chương 5", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Quá trình xác định trước các phương án dự phòng để ứng phó khi tình huống bất ngờ xảy ra gọi là lập kế hoạch gì?", a: "Lập kế hoạch tình huống" },
      { subject: "Chương 6", kdZone: "GENERAL", vdZone: "HBC", q: "Khái niệm chỉ việc trao quyền hạn chính thức gắn với trách nhiệm giải trình cho cấp dưới gọi là gì?", a: "Giao quyền / Ủy quyền" },
      { subject: "Chương 8", kdZone: "MATH_IT", vdZone: "KHTN", q: "Bảng cân đối kế toán phản ánh tình hình tài sản và nguồn vốn của doanh nghiệp tại một thời điểm hay một thời kỳ?", a: "Tại một thời điểm" }
    ],
    "6": [
      { subject: "Chương 1", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Môi trường bên ngoài tác động trực tiếp hàng ngày tới doanh nghiệp gồm khách hàng, nhà cung cấp, đối thủ cạnh tranh gọi là môi trường gì?", a: "Môi trường vi mô / đặc thù" },
      { subject: "Chương 2", kdZone: "GENERAL", vdZone: "HBC", q: "Theo Henry Mintzberg, vai trò Người giám sát thông tin và Người phổ biến thông tin thuộc nhóm vai trò nào?", a: "Vai trò truyền tin" },
      { subject: "Chương 4", kdZone: "MATH_IT", vdZone: "KHTN", q: "Trong ma trận lợi ích dưới điều kiện bất định, tiêu chuẩn lạc quan Maximax chọn phương án có giá trị gì lớn nhất?", a: "Giá trị kỳ vọng tốt nhất lớn nhất" },
      { subject: "Chương 7", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Tác giả của thuyết Công bằng (Equity Theory) trong tạo động lực là ai?", a: "John Stacey Adams" }
    ],
    "7": [
      { subject: "Chương 3", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Theo thuyết X của Douglas McGregor, phần lớn người lao động có xu hướng né tránh yếu tố nào trong công việc?", a: "Trách nhiệm" },
      { subject: "Chương 5", kdZone: "GENERAL", vdZone: "HBC", q: "Công cụ phân tích môi trường vĩ mô gồm Chính trị, Kinh tế, Xã hội, Công nghệ viết tắt ban đầu là 4 chữ cái nào?", a: "PEST" },
      { subject: "Chương 6", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Cơ cấu tổ chức linh hoạt ít tầng nấc trung gian và tầm hạn quản trị rộng gọi là cơ cấu gì?", a: "Cơ cấu phẳng" },
      { subject: "Chương 8", kdZone: "MATH_IT", vdZone: "KHTN", q: "Nếu kết quả thực tế thấp hơn tiêu chuẩn kiểm soát đặt ra, nhà quản lý cần thực hiện hành động nào?", a: "Điều chỉnh" }
    ],
    "8": [
      { subject: "Chương 2", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Cấp quản lý trực tiếp thực thi các kế hoạch tác nghiệp hàng ngày tại tổ đội sản xuất là cấp nào?", a: "Quản trị viên tuyến đầu" },
      { subject: "Chương 4", kdZone: "MATH_IT", vdZone: "KHTN", q: "Trong cây quyết định, nút hình tròn thường biểu diễn loại nút nào (Nút quyết định hay Nút sự kiện ngẫu nhiên)?", a: "Nút sự kiện ngẫu nhiên" },
      { subject: "Chương 5", kdZone: "GENERAL", vdZone: "HBC", q: "Trong ma trận BCG, trục hoành biểu diễn yếu tố nào của đơn vị kinh doanh?", a: "Thị phần tương đối" },
      { subject: "Chương 7", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Phong cách lãnh đạo trong đó nhà quản lý vừa chú trọng kết quả công việc vừa quan tâm hỗ trợ nhân viên theo mô hình hiện đại gọi là phong cách gì?", a: "Lãnh đạo hỗ trợ" }
    ]
  },
  shared: [
    { subject: "Chương 1", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Theo giáo trình Quản lý học NEU, quản lý là sự tác động có tổ chức, có hướng đích của chủ thể quản lý lên đối tượng bị quản lý nhằm đạt được điều gì?", a: "Mục tiêu đã định" },
    { subject: "Chương 3", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Người đề xuất biểu đồ thanh ngang theo dõi tiến độ sản xuất (Gantt Chart) thuộc trường phái Quản trị khoa học là ai?", a: "Henry Gantt" },
    { subject: "Chương 4", kdZone: "MATH_IT", vdZone: "KHTN", q: "Yêu cầu đầu tiên và quan trọng nhất của một quyết định quản lý có chất lượng là phải xuất phát từ cơ sở nào?", a: "Tính khách quan và thông tin chính xác" },
    { subject: "Chương 5", kdZone: "GENERAL", vdZone: "HBC", q: "Trong ma trận BCG, trục tung biểu diễn chỉ tiêu nào của thị trường?", a: "Tốc độ tăng trưởng thị trường" },
    { subject: "Chương 6", kdZone: "SOCIAL_SCI", vdZone: "KHXH", q: "Khi tổ chức có nhiều tầng nấc trung gian và tầm hạn quản trị hẹp, mô hình bộ máy đó gọi là cơ cấu gì?", a: "Cơ cấu cao" },
    { subject: "Chương 7", kdZone: "FOREIGN_LANG", vdZone: "HBC", q: "Thuật ngữ tiếng Anh chỉ quá trình truyền cảm hứng và gây ảnh hưởng tới người khác để tự nguyện nỗ lực đạt mục tiêu chung là gì?", a: "Leadership" }
  ]
};

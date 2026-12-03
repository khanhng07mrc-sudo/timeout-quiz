import os
import math
import tempfile
import subprocess
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(r"d:\Timeout Quiz\public\olympia\presets")
MRC_DIR = ROOT / "mrc_ftu"
QLH_DIR = ROOT / "quan_ly_hoc"

MRC_DIR.mkdir(parents=True, exist_ok=True)
QLH_DIR.mkdir(parents=True, exist_ok=True)

W, H = 1280, 720


def load_font(size: int, bold: bool = False) -> ImageFont.FreeTypeFont:
    candidates = [
        r"C:\Windows\Fonts\segoeuib.ttf" if bold else r"C:\Windows\Fonts\segoeui.ttf",
        r"C:\Windows\Fonts\arialbd.ttf" if bold else r"C:\Windows\Fonts\arial.ttf",
    ]
    for path in candidates:
        if os.path.exists(path):
            return ImageFont.truetype(path, size=size)
    return ImageFont.load_default()


def draw_gradient_bg(img: Image.Image, top_rgb=(7, 22, 54), bot_rgb=(13, 56, 118)) -> ImageDraw.ImageDraw:
    draw = ImageDraw.Draw(img)
    for y in range(H):
        t = y / (H - 1)
        r = int(top_rgb[0] * (1 - t) + bot_rgb[0] * t)
        g = int(top_rgb[1] * (1 - t) + bot_rgb[1] * t)
        b = int(top_rgb[2] * (1 - t) + bot_rgb[2] * t)
        draw.line([(0, y), (W, y)], fill=(r, g, b))
    for x in range(0, W, 64):
        draw.line([(x, 0), (x, H)], fill=(24, 78, 146), width=1)
    for y in range(0, H, 64):
        draw.line([(0, y), (W, y)], fill=(24, 78, 146), width=1)
    return draw


def draw_header(draw: ImageDraw.ImageDraw, badge: str, title: str, accent=(56, 232, 255)):
    f_badge = load_font(22, bold=True)
    f_title = load_font(30, bold=True)
    draw.rounded_rectangle([44, 28, 310, 74], radius=14, fill=(14, 48, 98), outline=accent, width=2)
    draw.text((64, 38), badge, font=f_badge, fill=accent)
    # Fit title cleanly within remaining width
    max_title_w = W - 380
    size = 30
    while size > 20 and draw.textlength(title, font=f_title) > max_title_w:
        size -= 2
        f_title = load_font(size, bold=True)
    draw.text((334, 36), title, font=f_title, fill=(245, 250, 255))
    draw.line([(44, 90), (W - 44, 90)], fill=accent, width=3)


def draw_wrapped(draw: ImageDraw.ImageDraw, text: str, x: int, y: int, max_w: int, font: ImageFont.FreeTypeFont, fill=(240, 248, 255), line_h: int = 34):
    words = text.split()
    lines = []
    cur = ""
    for w in words:
        test = f"{cur} {w}".strip()
        if draw.textlength(test, font=font) <= max_w:
            cur = test
        else:
            if cur:
                lines.append(cur)
            cur = w
    if cur:
        lines.append(cur)
    for idx, line in enumerate(lines):
        draw.text((x, y + idx * line_h), line, font=font, fill=fill)
    return y + len(lines) * line_h


def make_mrc_vcnv_mystery():
    """Pure visual illustration for THỊ TRƯỜNG — zero text or letters."""
    img = Image.new("RGB", (W, H))
    draw = draw_gradient_bg(img, (8, 26, 66), (16, 78, 148))

    # Left visual: Market supply-demand & growth chart + globe network
    draw.rounded_rectangle([72, 72, 620, 648], radius=28, fill=(12, 38, 86), outline=(56, 232, 255), width=3)
    # Rising bar chart
    bars = [130, 210, 175, 290, 250, 345]
    colors = [(56, 189, 248), (34, 211, 238), (56, 189, 248), (250, 204, 21), (34, 211, 238), (52, 211, 153)]
    for i, bh in enumerate(bars):
        bx = 122 + i * 76
        by = 560 - bh
        draw.rounded_rectangle([bx, by, bx + 48, 560], radius=8, fill=colors[i])
    pts = [(146 + i * 76, 560 - bh - 26) for i, bh in enumerate(bars)]
    draw.line(pts, fill=(250, 204, 21), width=5)
    for px, py in pts:
        draw.ellipse([px - 8, py - 8, px + 8, py + 8], fill=(255, 255, 255), outline=(250, 204, 21), width=3)

    # Right visual: Stylized Shopping Cart + Globe / Magnifying Glass (zero text)
    draw.rounded_rectangle([660, 72, 1208, 648], radius=28, fill=(15, 44, 98), outline=(250, 204, 21), width=3)
    # Globe circle top-right
    gx, gy, gr = 934, 250, 118
    draw.ellipse([gx - gr, gy - gr, gx + gr, gy + gr], fill=(20, 68, 138), outline=(56, 232, 255), width=5)
    draw.arc([gx - 58, gy - gr, gx + 58, gy + gr], 0, 360, fill=(56, 232, 255), width=3)
    draw.line([(gx - gr, gy), (gx + gr, gy)], fill=(56, 232, 255), width=3)
    draw.line([(gx - 95, gy - 55), (gx + 95, gy - 55)], fill=(56, 232, 255), width=2)
    draw.line([(gx - 95, gy + 55), (gx + 95, gy + 55)], fill=(56, 232, 255), width=2)

    # Shopping cart silhouette bottom-right
    cx, cy = 934, 495
    draw.polygon([(cx - 110, cy - 65), (cx + 100, cy - 65), (cx + 76, cy + 25), (cx - 82, cy + 25)], outline=(250, 204, 21), fill=(26, 78, 152))
    draw.line([(cx - 145, cy - 95), (cx - 110, cy - 65)], fill=(250, 204, 21), width=10)
    draw.ellipse([cx - 72, cy + 40, cx - 34, cy + 78], fill=(250, 204, 21))
    draw.ellipse([cx + 42, cy + 40, cx + 80, cy + 78], fill=(250, 204, 21))

    img.save(MRC_DIR / "vcnv_mystery.png")


def make_mrc_tt_q1():
    """Q1 (20s): Quick calculation / pattern question (no MRC FTU text)."""
    for is_ans in (False, True):
        img = Image.new("RGB", (W, H))
        draw = draw_gradient_bg(img, (8, 22, 54), (16, 62, 120))
        draw_header(draw, "TĂNG TỐC · CÂU 1", "QUY LUẬT CHỈ SỐ CHUYỂN ĐỔI KHÁCH HÀNG", (56, 232, 255))

        f_card = load_font(28, bold=True)
        f_num = load_font(40, bold=True)
        cards = [
            ("Khu vực A", "Khách tiếp cận: 200", "Mua hàng: 40", "Điểm hiệu suất: 10"),
            ("Khu vực B", "Khách tiếp cận: 300", "Mua hàng: 90", "Điểm hiệu suất: 15"),
            ("Khu vực C", "Khách tiếp cận: 250", "Mua hàng: 100", "Điểm hiệu suất: 20"),
            ("Khu vực D", "Khách tiếp cận: 400", "Mua hàng: 180", "Điểm hiệu suất: 22.5" if is_ans else "Điểm hiệu suất: ?"),
        ]
        for idx, (name, l1, l2, l3) in enumerate(cards):
            col = idx % 2
            row = idx // 2
            x0 = 70 + col * 590
            y0 = 135 + row * 265
            border = (52, 211, 153) if (is_ans and idx == 3) else (56, 232, 255)
            draw.rounded_rectangle([x0, y0, x0 + 540, y0 + 230], radius=18, fill=(14, 40, 86), outline=border, width=3)
            draw.text((x0 + 28, y0 + 22), name, font=f_card, fill=(250, 204, 21))
            draw.text((x0 + 28, y0 + 74), l1, font=f_card, fill=(235, 245, 255))
            draw.text((x0 + 28, y0 + 118), l2, font=f_card, fill=(235, 245, 255))
            draw.text((x0 + 28, y0 + 166), l3, font=f_num if idx == 3 else f_card, fill=(52, 211, 153) if (is_ans and idx == 3) else (56, 232, 255))

        if is_ans:
            f_exp = load_font(24, bold=True)
            draw.rounded_rectangle([70, 648, W - 70, 702], radius=12, fill=(10, 82, 62), outline=(52, 211, 153), width=2)
            draw.text((96, 660), "ĐÁP ÁN: 22.5  |  Quy luật: (Mua hàng / Tiếp cận) × 50", font=f_exp, fill=(255, 255, 255))
        img.save(MRC_DIR / ("tt_q1_ans.png" if is_ans else "tt_q1.png"))


def make_mrc_tt_q2():
    """Q2 (30s): Arrange 6 steps of Market Research Process."""
    for is_ans in (False, True):
        img = Image.new("RGB", (W, H))
        draw = draw_gradient_bg(img, (8, 24, 58), (18, 60, 122))
        draw_header(draw, "TĂNG TỐC · CÂU 2", "SẮP XẾP QUY TRÌNH NGHIÊN CỨU THỊ TRƯỜNG", (56, 232, 255))
        f_num = load_font(34, bold=True)
        f_txt = load_font(24, bold=True)
        items_scrambled = [
            ("1", "Thu thập dữ liệu sơ cấp & thứ cấp"),
            ("2", "Xác định vấn đề và mục tiêu nghiên cứu"),
            ("3", "Báo cáo kết quả và đề xuất giải pháp"),
            ("4", "Thiết kế bảng hỏi và kế hoạch chọn mẫu"),
            ("5", "Phân tích dữ liệu và tìm kiếm thông tin giá trị"),
            ("6", "Làm sạch, mã hóa và xử lý dữ liệu thô"),
        ]
        items_sorted = [
            ("2", "Bước 1: Xác định vấn đề và mục tiêu nghiên cứu"),
            ("4", "Bước 2: Thiết kế bảng hỏi và kế hoạch chọn mẫu"),
            ("1", "Bước 3: Thu thập dữ liệu sơ cấp & thứ cấp"),
            ("6", "Bước 4: Làm sạch, mã hóa và xử lý dữ liệu thô"),
            ("5", "Bước 5: Phân tích dữ liệu và tìm kiếm thông tin giá trị"),
            ("3", "Bước 6: Báo cáo kết quả và đề xuất giải pháp"),
        ]
        items = items_sorted if is_ans else items_scrambled
        for idx, (num, label) in enumerate(items):
            y0 = 118 + idx * 88
            fill = (12, 74, 62) if is_ans else (15, 44, 92)
            outline = (52, 211, 153) if is_ans else (56, 232, 255)
            draw.rounded_rectangle([70, y0, W - 70, y0 + 72], radius=14, fill=fill, outline=outline, width=2)
            draw.rounded_rectangle([88, y0 + 12, 146, y0 + 60], radius=10, fill=(250, 204, 21))
            draw.text((106, y0 + 16), num, font=f_num, fill=(10, 20, 40))
            draw.text((170, y0 + 22), label, font=f_txt, fill=(245, 250, 255))

        if is_ans:
            f_ans = load_font(28, bold=True)
            draw.text((74, 656), "THỨ TỰ ĐÚNG: 2 - 4 - 1 - 6 - 5 - 3", font=f_ans, fill=(52, 211, 153))
        img.save(MRC_DIR / ("tt_q2_ans.png" if is_ans else "tt_q2.png"))


def make_mrc_tt_q3():
    """Q3 (30s): Logic / Data deduction question (Philip Kotler — zero MRC FTU text)."""
    for is_ans in (False, True):
        img = Image.new("RGB", (W, H))
        draw = draw_gradient_bg(img, (10, 26, 66), (20, 66, 130))
        draw_header(draw, "TĂNG TỐC · CÂU 3", "SUY LUẬN LOGIC: HỌC GIẢ KINH ĐIỂN MARKETING", (250, 204, 21))
        f_title = load_font(26, bold=True)
        f_body = load_font(24, bold=False)
        clues = [
            ("DỮ KIỆN 1", "Giáo sư người Mỹ sinh năm 1931 tại Chicago, giảng dạy lâu năm tại Trường Kellogg."),
            ("DỮ KIỆN 2", "Tác giả cuốn sách giáo khoa kinh điển 'Marketing Management' được dịch ra nhiều thứ tiếng."),
            ("DỮ KIỆN 3", "Góp phần hệ thống hóa mô hình STP và phổ biến rộng rãi mô hình 4P trong tiếp thị."),
            ("DỮ KIỆN 4", "Được giới học thuật và doanh nghiệp toàn cầu tôn vinh là 'Cha đẻ của Marketing hiện đại'."),
        ]
        for idx, (label, text) in enumerate(clues):
            y0 = 122 + idx * 124
            draw.rounded_rectangle([64, y0, W - 64, y0 + 106], radius=16, fill=(16, 46, 98), outline=(56, 232, 255), width=2)
            draw.text((90, y0 + 14), label, font=f_title, fill=(250, 204, 21))
            draw_wrapped(draw, text, 90, y0 + 50, W - 190, f_body, fill=(242, 248, 255), line_h=30)

        if is_ans:
            f_ans = load_font(30, bold=True)
            draw.rounded_rectangle([64, 626, W - 64, 696], radius=14, fill=(10, 82, 62), outline=(52, 211, 153), width=3)
            draw.text((95, 644), "ĐÁP ÁN: PHILIP KOTLER", font=f_ans, fill=(255, 255, 255))
        img.save(MRC_DIR / ("tt_q3_ans.png" if is_ans else "tt_q3.png"))


def make_qlh_vcnv_mystery():
    """Pure visual illustration for QUẢN TRỊ — zero text or letters."""
    img = Image.new("RGB", (W, H))
    draw = draw_gradient_bg(img, (10, 24, 58), (18, 68, 128))

    cx, cy = W // 2, H // 2
    # Outer ring connecting 4 colored quadrants
    draw.ellipse([cx - 235, cy - 235, cx + 235, cy + 235], outline=(56, 232, 255), width=6)

    # Center target / compass core
    draw.ellipse([cx - 96, cy - 96, cx + 96, cy + 96], fill=(250, 204, 21), outline=(255, 255, 255), width=5)
    draw.ellipse([cx - 50, cy - 50, cx + 50, cy + 50], fill=(15, 42, 92), outline=(255, 255, 255), width=3)
    draw.ellipse([cx - 18, cy - 18, cx + 18, cy + 18], fill=(56, 232, 255))

    # 4 symbolic visual nodes (no text): Planning calendar, Org chart, Leadership star, Control gauge
    # Top-left: Org Hierarchy icon
    lx, ty = cx - 350, cy - 185
    draw.rounded_rectangle([lx, ty, lx + 190, ty + 140], radius=22, fill=(15, 42, 92), outline=(56, 189, 248), width=4)
    draw.rectangle([lx + 75, ty + 24, lx + 115, ty + 52], fill=(56, 189, 248))
    draw.line([(lx + 95, ty + 52), (lx + 95, ty + 74), (lx + 45, ty + 74), (lx + 145, ty + 74)], fill=(56, 189, 248), width=4)
    draw.rectangle([lx + 28, ty + 78, lx + 64, ty + 108], fill=(56, 189, 248))
    draw.rectangle([lx + 126, ty + 78, lx + 162, ty + 108], fill=(56, 189, 248))

    # Top-right: Gear icon
    rx = cx + 160
    draw.rounded_rectangle([rx, ty, rx + 190, ty + 140], radius=22, fill=(15, 42, 92), outline=(52, 211, 153), width=4)
    gx, gy = rx + 95, ty + 70
    draw.ellipse([gx - 38, gy - 38, gx + 38, gy + 38], outline=(52, 211, 153), width=10)
    draw.ellipse([gx - 14, gy - 14, gx + 14, gy + 14], fill=(52, 211, 153))

    # Bottom-left: Leadership crown/star icon
    by = cy + 45
    draw.rounded_rectangle([lx, by, lx + 190, by + 140], radius=22, fill=(15, 42, 92), outline=(251, 146, 60), width=4)
    sx, sy = lx + 95, by + 72
    draw.polygon([(sx, sy - 42), (sx + 14, sy - 12), (sx + 46, sy - 10), (sx + 20, sy + 12), (sx + 28, sy + 42), (sx, sy + 24), (sx - 28, sy + 42), (sx - 20, sy + 12), (sx - 46, sy - 10), (sx - 14, sy - 12)], fill=(251, 146, 60))

    # Bottom-right: Checkmark shield icon
    draw.rounded_rectangle([rx, by, rx + 190, by + 140], radius=22, fill=(15, 42, 92), outline=(167, 139, 250), width=4)
    kx, ky = rx + 95, by + 72
    draw.ellipse([kx - 40, ky - 40, kx + 40, ky + 40], outline=(167, 139, 250), width=6)
    draw.line([(kx - 18, ky), (kx - 4, ky + 16), (kx + 22, ky - 16)], fill=(167, 139, 250), width=7)

    img.save(QLH_DIR / "vcnv_mystery.png")


def make_qlh_tt_q1():
    """Q1 (20s): Quick calculation / Robert Katz skill matrix."""
    for is_ans in (False, True):
        img = Image.new("RGB", (W, H))
        draw = draw_gradient_bg(img, (8, 22, 54), (16, 62, 120))
        draw_header(draw, "TĂNG TỐC · CÂU 1", "MA TRẬN KỸ NĂNG QUẢN TRỊ (ROBERT KATZ)", (56, 232, 255))
        f_h = load_font(26, bold=True)
        f_c = load_font(28, bold=True)
        headers = ["Cấp quản trị", "Kỹ năng Kỹ thuật", "Kỹ năng Nhân sự", "Kỹ năng Tư duy"]
        rows = [
            ["Cấp cao", "15%", "35%", "50%"],
            ["Cấp trung", "30%", "40%", "30%"],
            ["Cấp cơ sở", "50%", "35%", "15%" if is_ans else "?"],
        ]
        col_x = [80, 390, 680, 960]
        draw.rounded_rectangle([70, 140, W - 70, 215], radius=12, fill=(18, 56, 118), outline=(56, 232, 255), width=2)
        for c, h in enumerate(headers):
            draw.text((col_x[c] + 14, 162), h, font=f_h, fill=(250, 204, 21))
        for r_idx, row in enumerate(rows):
            y0 = 235 + r_idx * 120
            draw.rounded_rectangle([70, y0, W - 70, y0 + 96], radius=14, fill=(14, 40, 86), outline=(56, 232, 255), width=2)
            for c_idx, val in enumerate(row):
                is_target = r_idx == 2 and c_idx == 3
                color = (52, 211, 153) if (is_ans and is_target) else ((250, 204, 21) if is_target else (240, 248, 255))
                draw.text((col_x[c_idx] + 24, y0 + 30), val, font=f_c, fill=color)
        if is_ans:
            f_ans = load_font(26, bold=True)
            draw.rounded_rectangle([70, 610, W - 70, 680], radius=14, fill=(10, 82, 62), outline=(52, 211, 153), width=2)
            draw.text((96, 628), "ĐÁP ÁN: 15%  |  Tổng tỷ trọng 3 nhóm kỹ năng ở mỗi cấp quản trị luôn bằng 100%", font=f_ans, fill=(255, 255, 255))
        img.save(QLH_DIR / ("tt_q1_ans.png" if is_ans else "tt_q1.png"))


def make_qlh_tt_q2():
    """Q2 (30s): Arrange 6 steps of Management Decision Process."""
    for is_ans in (False, True):
        img = Image.new("RGB", (W, H))
        draw = draw_gradient_bg(img, (8, 24, 58), (18, 60, 122))
        draw_header(draw, "TĂNG TỐC · CÂU 2", "SẮP XẾP QUY TRÌNH RA QUYẾT ĐỊNH QUẢN LÝ", (56, 232, 255))
        f_num = load_font(34, bold=True)
        f_txt = load_font(24, bold=True)
        items_scrambled = [
            ("1", "Xây dựng các phương án quyết định khả thi"),
            ("2", "Xác định vấn đề và mục tiêu cần ra quyết định"),
            ("3", "Tổ chức thực hiện và kiểm tra, đánh giá kết quả"),
            ("4", "Xác định các tiêu chuẩn đánh giá phương án"),
            ("5", "Lựa chọn phương án tối ưu nhất"),
            ("6", "Đánh giá, so sánh ưu nhược điểm từng phương án"),
        ]
        items_sorted = [
            ("2", "Bước 1: Xác định vấn đề và mục tiêu cần ra quyết định"),
            ("4", "Bước 2: Xác định các tiêu chuẩn đánh giá phương án"),
            ("1", "Bước 3: Xây dựng các phương án quyết định khả thi"),
            ("6", "Bước 4: Đánh giá, so sánh ưu nhược điểm từng phương án"),
            ("5", "Bước 5: Lựa chọn phương án tối ưu nhất"),
            ("3", "Bước 6: Tổ chức thực hiện và kiểm tra, đánh giá kết quả"),
        ]
        items = items_sorted if is_ans else items_scrambled
        for idx, (num, label) in enumerate(items):
            y0 = 118 + idx * 88
            fill = (12, 74, 62) if is_ans else (15, 44, 92)
            outline = (52, 211, 153) if is_ans else (56, 232, 255)
            draw.rounded_rectangle([70, y0, W - 70, y0 + 72], radius=14, fill=fill, outline=outline, width=2)
            draw.rounded_rectangle([88, y0 + 12, 146, y0 + 60], radius=10, fill=(250, 204, 21))
            draw.text((106, y0 + 16), num, font=f_num, fill=(10, 20, 40))
            draw.text((170, y0 + 22), label, font=f_txt, fill=(245, 250, 255))
        if is_ans:
            f_ans = load_font(28, bold=True)
            draw.text((74, 656), "THỨ TỰ ĐÚNG: 2 - 4 - 1 - 6 - 5 - 3", font=f_ans, fill=(52, 211, 153))
        img.save(QLH_DIR / ("tt_q2_ans.png" if is_ans else "tt_q2.png"))


def make_qlh_tt_q3():
    """Q3 (30s): Logic / Data deduction question (Frederick Taylor)."""
    for is_ans in (False, True):
        img = Image.new("RGB", (W, H))
        draw = draw_gradient_bg(img, (10, 26, 66), (20, 66, 130))
        draw_header(draw, "TĂNG TỐC · CÂU 3", "SUY LUẬN LOGIC: NHÀ QUẢN TRỊ KINH ĐIỂN", (250, 204, 21))
        f_title = load_font(26, bold=True)
        f_body = load_font(24, bold=False)
        clues = [
            ("DỮ KIỆN 1", "Kỹ sư cơ khí người Mỹ (1856–1915), khởi xướng phong trào Quản trị khoa học."),
            ("DỮ KIỆN 2", "Nổi tiếng với phương pháp nghiên cứu thời gian và động tác (Time & Motion Study)."),
            ("DỮ KIỆN 3", "Đề xuất trả lương theo sản phẩm và chuyên môn hóa thao tác lao động."),
            ("DỮ KIỆN 4", "Tác giả cuốn 'Các nguyên lý quản trị khoa học' (1911)."),
        ]
        for idx, (label, text) in enumerate(clues):
            y0 = 122 + idx * 124
            draw.rounded_rectangle([64, y0, W - 64, y0 + 106], radius=16, fill=(16, 46, 98), outline=(56, 232, 255), width=2)
            draw.text((90, y0 + 14), label, font=f_title, fill=(250, 204, 21))
            draw_wrapped(draw, text, 90, y0 + 50, W - 190, f_body, fill=(242, 248, 255), line_h=30)
        if is_ans:
            f_ans = load_font(30, bold=True)
            draw.rounded_rectangle([64, 626, W - 64, 696], radius=14, fill=(10, 82, 62), outline=(52, 211, 153), width=3)
            draw.text((95, 644), "ĐÁP ÁN: FREDERICK WINSLOW TAYLOR", font=f_ans, fill=(255, 255, 255))
        img.save(QLH_DIR / ("tt_q3_ans.png" if is_ans else "tt_q3.png"))


def build_clue_video(out_path: Path, badge: str, title: str, clues: list[str], duration_sec: int, tag: str):
    with tempfile.TemporaryDirectory(prefix=f"{tag}_{duration_sec}_") as tmp_dir:
        frame_dir = Path(tmp_dir)
        f_title = load_font(24, bold=True)
        f_body = load_font(24, bold=False)
        f_timer = load_font(28, bold=True)

        thresholds = [0, int(duration_sec * 0.25), int(duration_sec * 0.50), int(duration_sec * 0.75)]

        for sec in range(duration_sec):
            img = Image.new("RGB", (W, H))
            draw = draw_gradient_bg(img, (8, 22, 54), (16, 62, 120))
            draw_header(draw, badge, title, (56, 232, 255))

            prog = (sec + 1) / duration_sec
            draw.rounded_rectangle([64, 112, W - 220, 140], radius=10, fill=(14, 38, 82), outline=(56, 232, 255), width=2)
            bar_w = max(20, int((W - 284) * prog))
            draw.rounded_rectangle([64, 112, 64 + bar_w, 140], radius=10, fill=(56, 232, 255))
            draw.text((W - 196, 108), f"{sec + 1:02d}s / {duration_sec}s", font=f_timer, fill=(250, 204, 21))

            for idx, text in enumerate(clues):
                y0 = 166 + idx * 130
                unlocked = sec >= thresholds[idx]
                if unlocked:
                    draw.rounded_rectangle([64, y0, W - 64, y0 + 112], radius=16, fill=(16, 48, 102), outline=(52, 211, 153), width=2)
                    draw.text((90, y0 + 14), f"DỮ KIỆN {idx + 1}", font=f_title, fill=(250, 204, 21))
                    draw_wrapped(draw, text, 90, y0 + 50, W - 190, f_body, fill=(242, 248, 255), line_h=30)
                else:
                    draw.rounded_rectangle([64, y0, W - 64, y0 + 112], radius=16, fill=(11, 28, 64), outline=(40, 82, 140), width=2)
                    draw.text((90, y0 + 38), f"DỮ KIỆN {idx + 1} · Sẽ mở ở giây thứ {thresholds[idx]}...", font=f_title, fill=(120, 160, 210))

            img.save(frame_dir / f"frame_{sec:04d}.png")

        cmd = [
            "ffmpeg", "-y",
            "-framerate", "1",
            "-i", str(frame_dir / "frame_%04d.png"),
            "-c:v", "libx264",
            "-r", "25",
            "-pix_fmt", "yuv420p",
            "-movflags", "+faststart",
            str(out_path),
        ]
        subprocess.run(cmd, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def main():
    make_mrc_vcnv_mystery()
    make_mrc_tt_q1()
    make_mrc_tt_q2()
    make_mrc_tt_q3()

    mrc_q4_clues = [
        "Là một phương pháp nghiên cứu định tính kinh điển trong Nghiên cứu thị trường.",
        "Thường quy tụ từ 6 đến 10 người tham gia có đặc điểm phù hợp với nhóm khách hàng mục tiêu.",
        "Buổi thảo luận được dẫn dắt bởi một Điều phối viên (Moderator) theo kịch bản bán cấu trúc.",
        "Mục tiêu là khai thác thái độ, động cơ, cảm xúc và phản ứng tương tác nhóm về sản phẩm.",
    ]
    for dur in (30, 40):
        build_clue_video(
            MRC_DIR / f"tt_q4_{dur}s.mp4",
            f"TĂNG TỐC · CÂU 4 ({dur}s)",
            "ĐÂY LÀ PHƯƠNG PHÁP NGHIÊN CỨU THỊ TRƯỜNG NÀO?",
            mrc_q4_clues,
            dur,
            "mrc_q4",
        )

    make_qlh_vcnv_mystery()
    make_qlh_tt_q1()
    make_qlh_tt_q2()
    make_qlh_tt_q3()

    qlh_q4_clues = [
        "Là một công cụ phân tích chiến lược kinh điển trong chức năng Hoạch định (Quản lý học).",
        "Gồm 4 yếu tố chia làm 2 nhóm: Môi trường bên trong tổ chức và Môi trường bên ngoài tổ chức.",
        "Hai yếu tố nội bộ phản ánh năng lực cốt lõi và hạn chế hiện hữu của doanh nghiệp.",
        "Tên gọi là từ viết tắt 4 chữ cái tiếng Anh: Strengths, Weaknesses, Opportunities, Threats.",
    ]
    for dur in (30, 40):
        build_clue_video(
            QLH_DIR / f"tt_q4_{dur}s.mp4",
            f"TĂNG TỐC · CÂU 4 ({dur}s)",
            "ĐÂY LÀ CÔNG CỤ PHÂN TÍCH QUẢN TRỊ NÀO?",
            qlh_q4_clues,
            dur,
            "qlh_q4",
        )
    print("ALL MEDIA REGENERATED SUCCESSFULLY!")


if __name__ == "__main__":
    main()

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
        draw.line([(x, 0), (x, H)], fill=(26, 86, 158), width=1)
    for y in range(0, H, 64):
        draw.line([(0, y), (W, y)], fill=(26, 86, 158), width=1)
    return draw


def draw_header(draw: ImageDraw.ImageDraw, badge: str, title: str, accent=(56, 232, 255)):
    f_badge = load_font(22, bold=True)
    f_title = load_font(34, bold=True)
    draw.rounded_rectangle([44, 30, 360, 76], radius=14, fill=(14, 48, 98), outline=accent, width=2)
    draw.text((64, 40), badge, font=f_badge, fill=accent)
    draw.text((385, 34), title, font=f_title, fill=(245, 250, 255))
    draw.line([(44, 92), (W - 44, 92)], fill=accent, width=3)


def draw_wrapped(draw: ImageDraw.ImageDraw, text: str, x: int, y: int, max_w: int, font: ImageFont.FreeTypeFont, fill=(240, 248, 255), line_h: int = 38):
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
    img = Image.new("RGB", (W, H))
    draw = draw_gradient_bg(img, (8, 24, 62), (16, 74, 138))
    draw_header(draw, "VCNV · MRC FTU", "BIỂU ĐỒ HÀNH VI & THẤU HIỂU KHÁCH HÀNG", (56, 232, 255))

    draw.rounded_rectangle([90, 130, 720, 620], radius=24, fill=(12, 34, 78), outline=(56, 232, 255), width=3)
    bars = [150, 230, 195, 310, 275, 360]
    colors = [(56, 189, 248), (34, 211, 238), (56, 189, 248), (250, 204, 21), (34, 211, 238), (52, 211, 153)]
    for i, bh in enumerate(bars):
        bx = 140 + i * 88
        by = 540 - bh
        draw.rounded_rectangle([bx, by, bx + 56, 540], radius=8, fill=colors[i])
    pts = [(168 + i * 88, 540 - bh - 28) for i, bh in enumerate(bars)]
    draw.line(pts, fill=(250, 204, 21), width=5)
    for px, py in pts:
        draw.ellipse([px - 8, py - 8, px + 8, py + 8], fill=(255, 255, 255), outline=(250, 204, 21), width=3)

    draw.rounded_rectangle([760, 130, 1190, 620], radius=24, fill=(15, 42, 92), outline=(250, 204, 21), width=3)
    cx, cy = 975, 340
    draw.ellipse([cx - 115, cy - 115, cx + 115, cy + 115], fill=(22, 65, 130), outline=(56, 232, 255), width=8)
    draw.line([(cx + 80, cy + 80), (cx + 165, cy + 165)], fill=(56, 232, 255), width=18)
    draw.ellipse([cx - 46, cy - 62, cx + 46, cy + 30], fill=(250, 204, 21))
    draw.rectangle([cx - 22, cy + 25, cx + 22, cy + 56], fill=(226, 232, 240))
    for ang in range(0, 360, 45):
        rad = math.radians(ang)
        x1, y1 = cx + int(62 * math.cos(rad)), cy - 16 + int(62 * math.sin(rad))
        x2, y2 = cx + int(85 * math.cos(rad)), cy - 16 + int(85 * math.sin(rad))
        draw.line([(x1, y1), (x2, y2)], fill=(253, 224, 71), width=4)

    f_sub = load_font(26, bold=True)
    draw.text((825, 535), "KHÁM PHÁ SỰ THẬT NGẦM HIỂU", font=f_sub, fill=(253, 224, 71))
    img.save(MRC_DIR / "vcnv_mystery.png")


def make_mrc_tt_q1():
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
            draw.text((96, 660), "ĐÁP ÁN: 22.5  |  Quy luật: (Mua hàng / Tiếp cận) × 50 = Tỷ lệ (%) ÷ 2", font=f_exp, fill=(255, 255, 255))
        img.save(MRC_DIR / ("tt_q1_ans.png" if is_ans else "tt_q1.png"))


def make_mrc_tt_q2():
    for is_ans in (False, True):
        img = Image.new("RGB", (W, H))
        draw = draw_gradient_bg(img, (10, 26, 66), (20, 66, 130))
        draw_header(draw, "TĂNG TỐC · CÂU 2", "NHẬN DIỆN TỔ CHỨC NGHIÊN CỨU THỊ TRƯỜNG SINH VIÊN", (250, 204, 21))
        f_title = load_font(26, bold=True)
        f_body = load_font(24, bold=False)
        clues = [
            ("DỮ KIỆN 1", "Thành lập năm 2012 tại Trường Đại học Ngoại thương (FTU) Hà Nội."),
            ("DỮ KIỆN 2", "Trực thuộc CLB chuyên môn định hướng Nghiên cứu Thị trường & Phân tích dữ liệu."),
            ("DỮ KIỆN 3", "Sở hữu fanpage mrc.ftu, tổ chức chuỗi talkshow, training và hợp tác dự án doanh nghiệp."),
            ("DỮ KIỆN 4", "Tên viết tắt tiếng Anh gồm 3 chữ cái: Market Research Club."),
        ]
        for idx, (label, text) in enumerate(clues):
            y0 = 122 + idx * 124
            draw.rounded_rectangle([64, y0, W - 64, y0 + 106], radius=16, fill=(16, 46, 98), outline=(56, 232, 255), width=2)
            draw.text((90, y0 + 14), label, font=f_title, fill=(250, 204, 21))
            draw_wrapped(draw, text, 90, y0 + 50, W - 190, f_body, fill=(242, 248, 255), line_h=30)

        if is_ans:
            f_ans = load_font(30, bold=True)
            draw.rounded_rectangle([64, 626, W - 64, 696], radius=14, fill=(10, 82, 62), outline=(52, 211, 153), width=3)
            draw.text((95, 644), "ĐÁP ÁN: MRC FTU (CLB Nhà nghiên cứu Thị trường ĐH Ngoại thương)", font=f_ans, fill=(255, 255, 255))
        img.save(MRC_DIR / ("tt_q2_ans.png" if is_ans else "tt_q2.png"))


def make_mrc_tt_q3():
    for is_ans in (False, True):
        img = Image.new("RGB", (W, H))
        draw = draw_gradient_bg(img, (8, 24, 58), (18, 60, 122))
        draw_header(draw, "TĂNG TỐC · CÂU 3", "SẮP XẾP QUY TRÌNH NGHIÊN CỨU THỊ TRƯỜNG (6 BƯỚC)", (56, 232, 255))
        f_num = load_font(34, bold=True)
        f_txt = load_font(24, bold=True)
        items_scrambled = [
            ("1", "Thu thập dữ liệu sơ cấp & thứ cấp"),
            ("2", "Xác định vấn đề và mục tiêu nghiên cứu"),
            ("3", "Báo cáo kết quả và đề xuất giải pháp"),
            ("4", "Thiết kế bảng hỏi và kế hoạch chọn mẫu"),
            ("5", "Phân tích dữ liệu và tìm kiếm Insight"),
            ("6", "Làm sạch, mã hóa và xử lý dữ liệu thô"),
        ]
        items_sorted = [
            ("2", "Bước 1: Xác định vấn đề và mục tiêu nghiên cứu"),
            ("4", "Bước 2: Thiết kế bảng hỏi và kế hoạch chọn mẫu"),
            ("1", "Bước 3: Thu thập dữ liệu sơ cấp & thứ cấp"),
            ("6", "Bước 4: Làm sạch, mã hóa và xử lý dữ liệu thô"),
            ("5", "Bước 5: Phân tích dữ liệu và tìm kiếm Insight"),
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
        img.save(MRC_DIR / ("tt_q3_ans.png" if is_ans else "tt_q3.png"))


def make_qlh_vcnv_mystery():
    img = Image.new("RGB", (W, H))
    draw = draw_gradient_bg(img, (10, 24, 58), (18, 68, 128))
    draw_header(draw, "VCNV · QUẢN LÝ HỌC", "HỆ THỐNG BỐN CHỨC NĂNG CỐT LÕI CỦA TỔ CHỨC", (56, 232, 255))

    cx, cy = W // 2, 405
    draw.ellipse([cx - 110, cy - 110, cx + 110, cy + 110], fill=(250, 204, 21), outline=(255, 255, 255), width=4)
    f_center = load_font(30, bold=True)
    draw.text((cx - 72, cy - 18), "MỤC TIÊU", font=f_center, fill=(12, 26, 56))

    nodes = [
        (cx - 330, cy - 170, "HOẠCH ĐỊNH", "Định hướng & kế hoạch", (56, 189, 248)),
        (cx + 120, cy - 170, "TỔ CHỨC", "Cơ cấu & phân quyền", (52, 211, 153)),
        (cx - 330, cy + 60, "LÃNH ĐẠO", "Động viên & truyền cảm hứng", (251, 146, 60)),
        (cx + 120, cy + 60, "KIỂM SOÁT", "Đo lường & điều chỉnh", (167, 139, 250)),
    ]
    f_node = load_font(26, bold=True)
    f_sub = load_font(20, bold=False)
    for nx, ny, title, sub, col in nodes:
        draw.rounded_rectangle([nx, ny, nx + 240, ny + 110], radius=18, fill=(15, 42, 92), outline=col, width=4)
        draw.text((nx + 24, ny + 22), title, font=f_node, fill=col)
        draw.text((nx + 24, ny + 62), sub, font=f_sub, fill=(235, 245, 255))

    draw.arc([cx - 210, cy - 210, cx + 210, cy + 210], start=0, end=360, fill=(56, 232, 255), width=4)
    img.save(QLH_DIR / "vcnv_mystery.png")


def make_qlh_tt_q1():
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
    for is_ans in (False, True):
        img = Image.new("RGB", (W, H))
        draw = draw_gradient_bg(img, (10, 26, 66), (20, 66, 130))
        draw_header(draw, "TĂNG TỐC · CÂU 2", "NHÂN VẬT KINH ĐIỂN TRONG LỊCH SỬ QUẢN TRỊ", (250, 204, 21))
        f_title = load_font(26, bold=True)
        f_body = load_font(24, bold=False)
        clues = [
            ("DỮ KIỆN 1", "Kỹ sư cơ khí người Mỹ (1856–1915), khởi xướng phong trào Quản trị khoa học."),
            ("DỮ KIỆN 2", "Nổi tiếng với phương pháp nghiên cứu thời gian và động tác (Time & Motion Study)."),
            ("DỮ KIỆN 3", "Đề xuất trả lương theo sản phẩm và chuyên môn hóa thao tác lao động."),
            ("DỮ KIỆN 4", "Tác giả cuốn 'Các nguyên lý quản trị khoa học' (1911) - tên thường gọi: F. Taylor."),
        ]
        for idx, (label, text) in enumerate(clues):
            y0 = 122 + idx * 124
            draw.rounded_rectangle([64, y0, W - 64, y0 + 106], radius=16, fill=(16, 46, 98), outline=(56, 232, 255), width=2)
            draw.text((90, y0 + 14), label, font=f_title, fill=(250, 204, 21))
            draw_wrapped(draw, text, 90, y0 + 50, W - 190, f_body, fill=(242, 248, 255), line_h=30)
        if is_ans:
            f_ans = load_font(30, bold=True)
            draw.rounded_rectangle([64, 626, W - 64, 696], radius=14, fill=(10, 82, 62), outline=(52, 211, 153), width=3)
            draw.text((95, 644), "ĐÁP ÁN: FREDERICK WINSLOW TAYLOR (Cha đẻ Quản trị khoa học)", font=f_ans, fill=(255, 255, 255))
        img.save(QLH_DIR / ("tt_q2_ans.png" if is_ans else "tt_q2.png"))


def make_qlh_tt_q3():
    for is_ans in (False, True):
        img = Image.new("RGB", (W, H))
        draw = draw_gradient_bg(img, (8, 24, 58), (18, 60, 122))
        draw_header(draw, "TĂNG TỐC · CÂU 3", "SẮP XẾP QUY TRÌNH RA QUYẾT ĐỊNH QUẢN TRỊ (6 BƯỚC)", (56, 232, 255))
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
        "Mục tiêu là khai thác thái độ, động cơ, cảm xúc và phản ứng tương tác nhóm về sản phẩm/chiến dịch.",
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
    print("ALL MEDIA GENERATED SUCCESSFULLY!")


if __name__ == "__main__":
    main()

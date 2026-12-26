#!/usr/bin/env python3
"""Generate competition PDF for AI Helper project."""

import os
import sys
import platform
from reportlab.lib.pagesizes import A4
from reportlab.lib.units import inch, mm
from reportlab.lib.colors import HexColor
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.enums import TA_LEFT, TA_CENTER, TA_JUSTIFY
from reportlab.lib import colors
from reportlab.platypus import (
    SimpleDocTemplate, Paragraph, Spacer, Image, PageBreak,
    Table, LongTable, KeepTogether, Flowable
)
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from PIL import Image as PILImage

# Add PDF skill scripts to path
PDF_SKILL = "/Users/xiweicheng/.trae-cn/builtin/work/default/skills/pdf/scripts"
sys.path.insert(0, PDF_SKILL)

# ─── Constants ───────────────────────────────────────────────────────────
PAGE_SIZE = A4
PAGE_WIDTH, PAGE_HEIGHT = PAGE_SIZE
TOP_MARGIN = 0.75 * inch
BOTTOM_MARGIN = 0.75 * inch
LEFT_MARGIN = 0.75 * inch
RIGHT_MARGIN = 0.75 * inch
CONTENT_WIDTH = PAGE_WIDTH - LEFT_MARGIN - RIGHT_MARGIN
CONTENT_HEIGHT = PAGE_HEIGHT - TOP_MARGIN - BOTTOM_MARGIN
IMAGE_MAX_WIDTH = CONTENT_WIDTH * 0.95
IMAGE_MIN_WIDTH = CONTENT_WIDTH * 0.3
IMAGE_MAX_HEIGHT = CONTENT_HEIGHT * 0.6
KEEP_TOGETHER_THRESHOLD = CONTENT_HEIGHT * 0.6

PROJECT_ROOT = "/Users/xiweicheng/Documents/trae_projects/ai-helper"
DOCS_IMAGES = os.path.join(PROJECT_ROOT, "docs", "images")
OUTPUT_DIR = "/tmp/ai-helper-pdf"
OUTPUT_PDF = os.path.join(OUTPUT_DIR, "AI-Helper-作品介绍文档.pdf")

PRIMARY_COLOR = HexColor('#1a365d')
ACCENT_COLOR = HexColor('#2b6cb0')
LIGHT_ACCENT = HexColor('#ebf4ff')
TEXT_COLOR = HexColor('#2d3748')
MUTED_COLOR = HexColor('#718096')

DASH_REPLACEMENTS = {
    '\u2010': '-', '\u2011': '-', '\u2012': '-',
    '\u2013': '-', '\u2014': '-', '\u2015': '-',
    '\u2212': '-', '\u00ad': '-',
}


def normalize_text(text):
    for old, new in DASH_REPLACEMENTS.items():
        text = text.replace(old, new)
    return text


# ─── Font Registration ───────────────────────────────────────────────────
def register_cjk_font():
    system = platform.system()
    if system == "Darwin":
        font_paths = [
            "/System/Library/Fonts/PingFang.ttc",
            "/Library/Fonts/Arial Unicode.ttf",
            "/System/Library/Fonts/STHeiti Medium.ttc",
        ]
    elif system == "Windows":
        font_paths = ["C:/Windows/Fonts/msyh.ttc", "C:/Windows/Fonts/simsun.ttc"]
    else:
        font_paths = [
            "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc",
            "/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc",
        ]

    for font_path in font_paths:
        if os.path.exists(font_path):
            pdfmetrics.registerFont(TTFont("CJKFont", font_path, subfontIndex=0))
            return "CJKFont"
    return None


# ─── Styles ──────────────────────────────────────────────────────────────
def get_styles(cjk_font='CJKFont'):
    return {
        'cover_title': ParagraphStyle(
            'CoverTitle', fontName=cjk_font, fontSize=32, leading=40,
            textColor=PRIMARY_COLOR, spaceAfter=16, alignment=1, wordWrap='CJK'
        ),
        'cover_subtitle': ParagraphStyle(
            'CoverSubtitle', fontName=cjk_font, fontSize=16, leading=22,
            textColor=ACCENT_COLOR, spaceAfter=12, alignment=1, wordWrap='CJK'
        ),
        'cover_info': ParagraphStyle(
            'CoverInfo', fontName=cjk_font, fontSize=12, leading=18,
            textColor=MUTED_COLOR, spaceAfter=6, alignment=1, wordWrap='CJK'
        ),
        'title': ParagraphStyle(
            'Title', fontName=cjk_font, fontSize=24, leading=30,
            textColor=PRIMARY_COLOR, spaceAfter=20, alignment=1, wordWrap='CJK'
        ),
        'h1': ParagraphStyle(
            'H1', fontName=cjk_font, fontSize=20, leading=26,
            textColor=PRIMARY_COLOR, spaceBefore=28, spaceAfter=12, wordWrap='CJK'
        ),
        'h2': ParagraphStyle(
            'H2', fontName=cjk_font, fontSize=15, leading=21,
            textColor=ACCENT_COLOR, spaceBefore=18, spaceAfter=8, wordWrap='CJK'
        ),
        'h3': ParagraphStyle(
            'H3', fontName=cjk_font, fontSize=13, leading=18,
            textColor=TEXT_COLOR, spaceBefore=12, spaceAfter=6, wordWrap='CJK'
        ),
        'body': ParagraphStyle(
            'Body', fontName=cjk_font, fontSize=10.5, leading=17,
            textColor=TEXT_COLOR, spaceBefore=0, spaceAfter=8,
            firstLineIndent=0, wordWrap='CJK', alignment=TA_JUSTIFY
        ),
        'bullet': ParagraphStyle(
            'Bullet', fontName=cjk_font, fontSize=10.5, leading=17,
            textColor=TEXT_COLOR, spaceBefore=0, spaceAfter=4,
            leftIndent=20, firstLineIndent=-12, wordWrap='CJK'
        ),
        'caption': ParagraphStyle(
            'Caption', fontName=cjk_font, fontSize=9, leading=12,
            textColor=MUTED_COLOR, alignment=1, spaceBefore=4, spaceAfter=12, wordWrap='CJK'
        ),
        'highlight': ParagraphStyle(
            'Highlight', fontName=cjk_font, fontSize=11, leading=18,
            textColor=ACCENT_COLOR, spaceBefore=0, spaceAfter=8, wordWrap='CJK'
        ),
        'footer': ParagraphStyle(
            'Footer', fontName=cjk_font, fontSize=8, leading=10,
            textColor=MUTED_COLOR, alignment=1, wordWrap='CJK'
        ),
    }


# ─── Dividers ────────────────────────────────────────────────────────────
class ColoredDivider(Flowable):
    def __init__(self, width, height=2, color=ACCENT_COLOR, space_before=6, space_after=12):
        Flowable.__init__(self)
        self.width = width
        self.height = height
        self.color = color
        self.spaceAfter = space_after
        self.spaceBefore = space_before

    def draw(self):
        self.canv.setFillColor(self.color)
        self.canv.rect(0, 0, self.width, self.height, fill=1, stroke=0)


def title_divider():
    return ColoredDivider(CONTENT_WIDTH, height=3, color=ACCENT_COLOR, space_after=20)

def h1_divider():
    return ColoredDivider(CONTENT_WIDTH * 0.3, height=2, color=ACCENT_COLOR, space_after=12)

def subtle_divider():
    return ColoredDivider(CONTENT_WIDTH, height=1, color=HexColor('#e2e8f0'), space_after=10)


# ─── Image Helpers ───────────────────────────────────────────────────────
def safe_image(path):
    if not os.path.exists(path):
        return Paragraph(f"[Image not found: {os.path.basename(path)}]", ParagraphStyle('err', fontSize=9, textColor=colors.red))
    pil_img = PILImage.open(path)
    orig_w_px, orig_h_px = pil_img.size
    dpi_x, dpi_y = pil_img.info.get('dpi', (72, 72))
    if dpi_x == 0:
        dpi_x = 72
    if dpi_y == 0:
        dpi_y = 72
    orig_w_pt = orig_w_px / dpi_x * 72
    orig_h_pt = orig_h_px / dpi_y * 72

    display_w = max(min(orig_w_pt, IMAGE_MAX_WIDTH), IMAGE_MIN_WIDTH)
    scale = display_w / orig_w_pt
    display_h = orig_h_pt * scale

    if display_h > IMAGE_MAX_HEIGHT:
        display_h = IMAGE_MAX_HEIGHT
        display_w = display_w * (IMAGE_MAX_HEIGHT / (orig_h_pt * scale))

    img = Image(path, width=display_w, height=display_h)
    img.hAlign = 'CENTER'
    return img


def add_figure(story, image_path, caption_text, styles):
    img = safe_image(image_path)
    caption = Paragraph(normalize_text(caption_text), styles['caption'])
    block_h = img.drawHeight + 20 if hasattr(img, 'drawHeight') else 200
    if block_h <= KEEP_TOGETHER_THRESHOLD:
        story.append(KeepTogether([img, caption]))
    else:
        img.keepWithNext = True
        story.append(img)
        story.append(caption)


# ─── Table Helpers ───────────────────────────────────────────────────────
def _wrap_cells(data, cjk_font='CJKFont'):
    header_style = ParagraphStyle(
        'TableHeader', fontName=cjk_font, fontSize=10, leading=13,
        textColor=colors.white, wordWrap='CJK', splitLongWords=1,
    )
    body_style = ParagraphStyle(
        'TableBody', fontName=cjk_font, fontSize=9.5, leading=12,
        wordWrap='CJK', splitLongWords=1, textColor=TEXT_COLOR,
    )
    wrapped = []
    for i, row in enumerate(data):
        style = header_style if i == 0 else body_style
        wrapped.append([Paragraph(str(cell), style) for cell in row])
    return wrapped


def create_styled_table(data, col_widths=None, is_large=False):
    wrapped_data = _wrap_cells(data)
    TableClass = LongTable if is_large else Table
    table = TableClass(wrapped_data, colWidths=col_widths, repeatRows=1 if is_large else 0)
    table.setStyle([
        ('BACKGROUND', (0, 0), (-1, 0), ACCENT_COLOR),
        ('TEXTCOLOR', (0, 0), (-1, 0), colors.white),
        ('FONTNAME', (0, 0), (-1, -1), 'CJKFont'),
        ('FONTSIZE', (0, 0), (-1, 0), 10),
        ('FONTSIZE', (0, 1), (-1, -1), 9.5),
        ('ALIGN', (0, 0), (-1, -1), 'CENTER'),
        ('VALIGN', (0, 0), (-1, -1), 'MIDDLE'),
        ('BOTTOMPADDING', (0, 0), (-1, 0), 8),
        ('TOPPADDING', (0, 0), (-1, 0), 8),
        ('BOTTOMPADDING', (0, 1), (-1, -1), 6),
        ('TOPPADDING', (0, 1), (-1, -1), 6),
        ('ROWBACKGROUNDS', (0, 1), (-1, -1), [HexColor('#f7fafc'), colors.white]),
        ('GRID', (0, 0), (-1, -1), 0.5, HexColor('#e2e8f0')),
    ])
    return table


def add_small_table(story, table_flowable):
    story.append(KeepTogether([table_flowable]))


# ─── Diagram Generation (matplotlib) ─────────────────────────────────────
def gen_architecture_diagram():
    """Generate the 5-layer architecture diagram using matplotlib."""
    from setup_matplotlib import init_plot_env
    init_plot_env()
    import matplotlib.pyplot as plt
    import matplotlib.patches as mpatches
    from matplotlib.patches import FancyBboxPatch, FancyArrowPatch

    fig, ax = plt.subplots(figsize=(CONTENT_WIDTH / 72, 8.5))
    ax.set_xlim(0, 10)
    ax.set_ylim(0, 10)
    ax.axis('off')
    ax.set_title('AI Helper 五层架构总览', fontsize=16, fontweight='bold', pad=15)

    layers = [
        {"y": 8.2, "color": "#EBF4FF", "border": "#BEE3F8", "title": "UI 层 - Side Panel",
         "items": ["对话面板/Markdown渲染", "多会话管理", "执行日志/Token统计", "工作目录/文件预览", "划词工具栏/Agent选择器"]},
        {"y": 6.0, "color": "#FFF9C4", "border": "#FFF176", "title": "核心逻辑层 - Background Service Worker",
         "items": ["消息路由", "ReAct 推理循环", "二级反思系统", "工具执行调度", "工具预筛选", "上下文压缩", "Agent 通信"]},
        {"y": 3.8, "color": "#F3E5F5", "border": "#CE93D8", "title": "页面执行层 - Content Script",
         "items": ["页面内容提取", "页面交互操作", "Shadow DOM 穿透", "划词浮动工具栏"]},
        {"y": 1.6, "color": "#E8F5E9", "border": "#A5D6A7", "title": "代理服务层 - Node.js Agent",
         "items": ["文件系统/路径沙箱", "命令执行/三级安全", "Skill/MCP 协议", "知识库 RAG", "长期记忆双通道", "审计/回收站"]},
    ]

    for layer in layers:
        y = layer["y"]
        rect = FancyBboxPatch((0.3, y), 9.4, 1.8, boxstyle="round,pad=0.1",
                               facecolor=layer["color"], edgecolor=layer["border"], linewidth=2)
        ax.add_patch(rect)
        ax.text(5, y + 1.55, layer["title"], ha='center', va='center', fontsize=12, fontweight='bold')

        items = layer["items"]
        n = len(items)
        item_w = 8.8 / n
        for i, item in enumerate(items):
            ix = 0.6 + i * item_w
            iy = y + 0.3
            ir = FancyBboxPatch((ix, iy), item_w - 0.2, 0.7, boxstyle="round,pad=0.05",
                                facecolor="white", edgecolor=layer["border"], linewidth=1, alpha=0.8)
            ax.add_patch(ir)
            ax.text(ix + (item_w - 0.2) / 2, iy + 0.35, item, ha='center', va='center', fontsize=7, wrap=True)

    # Storage layer at bottom
    st_rect = FancyBboxPatch((0.3, 0.0), 9.4, 1.0, boxstyle="round,pad=0.1",
                              facecolor="#FFEBEE", edgecolor="#EF9A9A", linewidth=2)
    ax.add_patch(st_rect)
    ax.text(5, 0.7, "数据持久化层 - Storage", ha='center', va='center', fontsize=11, fontweight='bold')
    ax.text(5, 0.25, "IndexedDB (会话/原型/统计/断点)  |  chrome.storage.local (配置)  |  chrome.storage.session (跨重启恢复)",
            ha='center', va='center', fontsize=7.5)

    # Arrows between layers
    for i in range(3):
        y_start = layers[i]["y"]
        y_end = layers[i + 1]["y"] + 1.8
        ax.annotate('', xy=(5, y_end), xytext=(5, y_start),
                     arrowprops=dict(arrowstyle='->', color='#718096', lw=1.5))

    ax.annotate('', xy=(5, 1.0), xytext=(5, layers[3]["y"]),
                 arrowprops=dict(arrowstyle='->', color='#718096', lw=1.5))

    fig.tight_layout()
    output_path = os.path.join(OUTPUT_DIR, "architecture.png")
    fig.savefig(output_path, dpi=150, bbox_inches='tight', facecolor='white')
    plt.close(fig)
    return output_path


def gen_react_flow_diagram():
    """Generate ReAct reasoning loop flow diagram using matplotlib."""
    from setup_matplotlib import init_plot_env
    init_plot_env()
    import matplotlib.pyplot as plt
    from matplotlib.patches import FancyBboxPatch, FancyArrowPatch

    fig, ax = plt.subplots(figsize=(CONTENT_WIDTH / 72, 6.5))
    ax.set_xlim(0, 10)
    ax.set_ylim(0, 10)
    ax.axis('off')
    ax.set_title('ReAct 推理循环流程图', fontsize=16, fontweight='bold', pad=15)

    def add_box(x, y, w, h, text, fc, ec, fontsize=9):
        rect = FancyBboxPatch((x, y), w, h, boxstyle="round,pad=0.1",
                               facecolor=fc, edgecolor=ec, linewidth=1.5)
        ax.add_patch(rect)
        ax.text(x + w/2, y + h/2, text, ha='center', va='center', fontsize=fontsize, wrap=True)

    def add_diamond(x, y, w, h, text, fc, ec, fontsize=9):
        diamond = plt.Polygon([(x+w/2, y+h), (x+w, y+h/2), (x+w/2, y), (x, y+h/2)],
                               facecolor=fc, edgecolor=ec, linewidth=1.5)
        ax.add_patch(diamond)
        ax.text(x + w/2, y + h/2, text, ha='center', va='center', fontsize=fontsize)

    def add_arrow(x1, y1, x2, y2, label='', style='->'):
        ax.annotate('', xy=(x2, y2), xytext=(x1, y1),
                     arrowprops=dict(arrowstyle=style, color='#4a5568', lw=1.3))
        if label:
            mx, my = (x1+x2)/2, (y1+y2)/2
            ax.text(mx, my, label, ha='center', va='center', fontsize=7.5,
                     bbox=dict(boxstyle='round,pad=0.2', facecolor='white', edgecolor='none', alpha=0.8))

    # Main flow
    add_box(3.5, 9.0, 3, 0.7, "用户输入", "#C8E6C9", "#66BB6A")
    add_box(3.0, 7.8, 4, 0.7, "MCP 工具动态注入", "#BBDEFB", "#42A5F5")
    add_box(3.0, 6.6, 4, 0.7, "工具预筛选 (轻量API过滤)", "#FFF9C4", "#FDD835")
    add_box(3.0, 5.4, 4, 0.7, "LLM 思考推理 (ReAct 核心)", "#FFE0B2", "#FFB74D")
    add_diamond(3.0, 4.0, 4, 1.0, "需要调用工具?", "#FFF9C4", "#FDD835")

    add_box(0.3, 2.5, 3, 0.8, "执行工具 (并行/串行)", "#E1BEE7", "#AB47BC")
    add_box(0.3, 1.2, 3, 0.8, "工具观察提示/结果处理", "#FFCDD2", "#EF5350")

    add_box(6.7, 2.5, 3, 0.8, "生成最终答案", "#C8E6C9", "#66BB6A")
    add_box(6.7, 1.2, 3, 0.8, "后置反思 7维度评分", "#FFCDD2", "#EF5350")

    add_diamond(6.7, 0.0, 3, 0.8, "质量达标?", "#FFF9C4", "#FDD835")

    # Arrows
    add_arrow(5, 9.0, 5, 8.5)
    add_arrow(5, 7.8, 5, 7.3)
    add_arrow(5, 6.6, 5, 6.1)
    add_arrow(5, 5.4, 5, 5.0)
    add_arrow(4.5, 4.0, 2, 3.3, "是")
    add_arrow(5.5, 4.0, 8, 3.3, "否")
    add_arrow(1.8, 2.5, 1.8, 2.0)
    add_arrow(1.8, 1.2, 4, 0.6, "反馈 LLM")
    add_arrow(4.5, 0.5, 6.7, 1.2, "达标")
    add_arrow(9.5, 1.6, 9.5, 0.8)
    add_arrow(8.2, 0.0, 3.0, 5.4, "未达标/重试")

    # Checkpoint annotation
    ax.text(0.5, 5.5, "Checkpoint\n(每轮自动保存)", ha='center', va='center', fontsize=8,
             style='italic', color='#42A5F5',
             bbox=dict(boxstyle='round,pad=0.3', facecolor='#E3F2FD', edgecolor='#90CAF9', alpha=0.7))

    fig.tight_layout()
    output_path = os.path.join(OUTPUT_DIR, "react_flow.png")
    fig.savefig(output_path, dpi=150, bbox_inches='tight', facecolor='white')
    plt.close(fig)
    return output_path


def gen_tool_distribution_chart():
    """Generate tool distribution pie chart using matplotlib."""
    from setup_matplotlib import init_plot_env
    init_plot_env()
    import matplotlib.pyplot as plt

    # 与 src/background/constants.js 的 RAW_TOOLS category 一一对应（48 项 / 12 类）
    categories = ['内容提取', '页面交互', '表单与输入', '标签页管理', '书签与历史',
                  '存储管理', '网络请求', '媒体与输出', '调试与开发', 'AI 协作',
                  'Agent 服务', '知识库 RAG']
    counts = [7, 5, 4, 2, 1, 2, 2, 5, 2, 10, 5, 3]
    colors_list = ['#2b6cb0', '#3182ce', '#4299e1', '#63b3ed', '#90cdf4',
                    '#bee3f8', '#4fd1c5', '#38a169', '#276749', '#718096', '#c3dafe', '#a3bffa']

    fig, ax = plt.subplots(figsize=(CONTENT_WIDTH / 72, 4))
    wedges, texts, autotexts = ax.pie(counts, labels=categories, autopct='%1.0f%%',
                                      colors=colors_list, startangle=90,
                                      textprops={'fontsize': 8})
    ax.set_title('内建工具分类分布 (48 项 / 12 大类别)', fontsize=13, fontweight='bold')
    fig.tight_layout()
    output_path = os.path.join(OUTPUT_DIR, "tool_distribution.png")
    fig.savefig(output_path, dpi=150, bbox_inches='tight')
    plt.close(fig)
    return output_path


# ─── Page Number Footer ──────────────────────────────────────────────────
def add_page_number(canvas, doc):
    canvas.saveState()
    canvas.setFont("CJKFont", 8)
    canvas.setFillColor(MUTED_COLOR)
    page_num = canvas.getPageNumber()
    text = f"AI Helper - 作品介绍文档    第 {page_num} 页"
    canvas.drawCentredString(PAGE_WIDTH / 2, 0.4 * inch, text)
    canvas.restoreState()


# ─── Build PDF ────────────────────────────────────────────────────────────
def build_pdf():
    os.makedirs(OUTPUT_DIR, exist_ok=True)

    cjk_font = register_cjk_font()
    if not cjk_font:
        print("ERROR: No CJK font found!")
        return

    styles = get_styles('CJKFont')

    # Generate diagrams
    print("Generating architecture diagram...")
    arch_path = gen_architecture_diagram()
    print("Generating ReAct flow diagram...")
    react_path = gen_react_flow_diagram()
    print("Generating tool distribution chart...")
    tool_chart_path = gen_tool_distribution_chart()

    doc = SimpleDocTemplate(
        OUTPUT_PDF,
        pagesize=PAGE_SIZE,
        leftMargin=LEFT_MARGIN,
        rightMargin=RIGHT_MARGIN,
        topMargin=TOP_MARGIN,
        bottomMargin=BOTTOM_MARGIN,
    )

    story = []

    # ══════════════════════════════════════════════════════════════════════
    # COVER PAGE
    # ══════════════════════════════════════════════════════════════════════
    cover_img_path = os.path.join(DOCS_IMAGES, "软件封面图.png")

    story.append(Spacer(1, 0.8 * inch))

    if os.path.exists(cover_img_path):
        story.append(safe_image(cover_img_path))
        story.append(Spacer(1, 0.3 * inch))

    story.append(Paragraph(normalize_text("AI Helper"), styles['cover_title']))
    story.append(Paragraph(normalize_text("基于浏览器端的 AI 办公助手插件"), styles['cover_subtitle']))
    story.append(ColoredDivider(CONTENT_WIDTH * 0.5, height=3, color=ACCENT_COLOR, space_before=8, space_after=20))

    info_data = [
        ["项目名称", "AI Helper（基于浏览器端的AI办公助手插件）"],
        ["参赛赛道", "开源 AI 工具赛道"],
        ["项目负责人", "席维成"],
        ["所在单位", "平安"],
        ["开源协议", "MIT License"],
        ["版本号", "v2.11.18（已上架 Chrome / Edge 双商店）"],
    ]
    cover_table = create_styled_table(info_data, col_widths=[1.5 * inch, 3.5 * inch])
    story.append(cover_table)

    story.append(Spacer(1, 0.5 * inch))
    story.append(Paragraph(normalize_text("2026 上海开源软件应用创新大赛"), styles['cover_info']))
    story.append(Paragraph(normalize_text("作品介绍文档"), styles['cover_info']))

    story.append(PageBreak())

    # ══════════════════════════════════════════════════════════════════════
    # 1. 项目背景
    # ══════════════════════════════════════════════════════════════════════
    story.append(Paragraph(normalize_text("一、项目背景"), styles['h1']))
    story.append(h1_divider())

    story.append(Paragraph(normalize_text("1.1 痛点分析"), styles['h2']))
    story.append(Paragraph(normalize_text(
        "在日常工作场景中，用户每天在浏览器上花费大量时间阅读文档、处理数据、填写表单和搜索信息。"
        "然而，现有的 AI 工具存在以下核心痛点："
    ), styles['body']))

    pain_points = [
        "<b>AI 与浏览器能力割裂</b>：主流 AI 对话工具（如 ChatGPT 网页版）是独立应用，无法感知用户当前浏览的页面内容，更无法替用户操作浏览器中的元素。",
        "<b>数据搬运成本高</b>：网页表格、列表数据需要手动复制粘贴到 Excel，耗时且易出错，无法自动化批量处理。",
        "<b>表单填写效率低</b>：面对大量重复性表单（如信息录入、审批提交），用户需要逐页切换、手动填写，缺乏智能辅助。",
        "<b>长文档阅读成本高</b>：阅读长篇技术文档、合同条款时，用户需要人工总结关键信息，缺乏即时智能摘要能力。",
        "<b>缺乏质量保障</b>：传统 AI 工具直接返回 LLM 原始输出，缺少对工具调用结果和最终答案的质量校验机制，可靠性不足。",
        "<b>工具扩展性弱</b>：大多数 AI 工具内置固定功能集，用户无法根据自身需求灵活扩展自定义工具和技能。",
        "<b>上下文与记忆断层</b>：会话关闭即一切归零，长对话因超出上下文窗口而质量下滑，跨会话信息无法沉淀复用，重复性任务仍需人工重复发起。",
    ]
    for point in pain_points:
        story.append(Paragraph(normalize_text(point), styles['bullet']))

    story.append(Paragraph(normalize_text("1.2 项目定位"), styles['h2']))
    story.append(Paragraph(normalize_text(
        "AI Helper 是一款基于大语言模型（LLM）的 Chrome 浏览器智能助手扩展，采用 ReAct（Reasoning + Acting）推理循环架构。"
        "它不只是一个被动问答的聊天工具，而是一个能真正理解网页内容、自主操作浏览器、执行文件系统操作、"
        "并具备多级质量保障体系的智能 Agent 平台。"
    ), styles['body']))

    story.append(Paragraph(normalize_text(
        "项目核心目标是将浏览器转化为 AI 的操作系统——LLM 通过 48 项内建工具和 MCP 动态扩展工具，"
        "像人类一样操作网页：点击、填表、拖拽、滚动、截图、提取数据，同时通过本地代理服务获得文件读写、"
        "命令执行、Skill 技能系统、本地知识库（RAG）检索和跨会话长期记忆能力，实现真正的浏览器端 AI 办公助手。"
    ), styles['body']))

    story.append(Paragraph(normalize_text("1.3 目标用户"), styles['h2']))
    user_data = [
        ["用户群体", "典型场景", "核心价值"],
        ["开发者", "代码审查、文档阅读、技术调研", "自动化网页操作，智能代码分析"],
        ["知识工作者", "信息收集、文档处理、内容撰写", "划词问答，长文摘要，多格式文件解析"],
        ["数据分析师", "数据采集、表格处理、报告生成", "网页表格提取导出，批量数据处理"],
        ["运营人员", "信息录入、表单填写、内容管理", "自动填表，批量操作，任务编排"],
        ["日常用户", "网页翻译、信息搜索、内容收藏", "划词翻译，智能搜索，消息收藏"],
    ]
    add_small_table(story, create_styled_table(user_data, col_widths=[1.3 * inch, 2.5 * inch, 2.7 * inch]))

    # ══════════════════════════════════════════════════════════════════════
    # 2. 技术架构
    # ══════════════════════════════════════════════════════════════════════
    story.append(Paragraph(normalize_text("二、技术架构"), styles['h1']))
    story.append(h1_divider())

    story.append(Paragraph(normalize_text("2.1 五层架构总览"), styles['h2']))
    story.append(Paragraph(normalize_text(
        "项目采用 Chrome Extension Manifest V3 协议，通过五层架构实现职责分离和模块化解耦。"
        "各层之间通过 Chrome Extension API 的消息通道进行通信，确保安全性和隔离性。"
    ), styles['body']))

    if arch_path and os.path.exists(arch_path):
        add_figure(story, arch_path, "图 1: AI Helper 五层架构总览", styles)

    # Architecture layers
    arch_layers = [
        ["层级", "模块", "职责"],
        ["UI 层\nSide Panel", "side_panel.html + src/side_panel/", "对话管理、多会话标签页、Markdown/Mermaid 渲染、工具面板、执行日志、工作目录管理、Agent 选择器、图片标注编辑、定时任务、记忆弹层"],
        ["核心逻辑层\nBackground", "src/background/ (Service Worker)", "消息路由、ReAct 推理循环、二级反思（子任务+后置）与工具观察提示、工具执行调度、工具预筛选、上下文压缩、Agent 通信、流式响应控制、Token 统计"],
        ["页面执行层\nContent Script", "src/content/ (注入到用户页面)", "页面内容提取、可交互元素查询、点击/填表/拖拽等交互操作、Shadow DOM 递归穿透、划词浮动工具栏"],
        ["代理服务层\nAgent", "agent/ (Node.js 独立进程)", "文件系统操作、命令执行（三级安全）、Skill 系统、MCP 协议扩展、知识库 RAG 混合检索、长期记忆服务（关键词+语义向量双通道）、路径沙箱、文件回收站、审计日志"],
        ["数据持久化层\nStorage", "src/storage/ + chrome.storage", "IndexedDB（会话/原型/统计/断点/收藏）、chrome.storage.local（配置，密钥混淆编码）、chrome.storage.session（跨重启恢复）、Agent 端记忆与知识库文件真源"],
    ]
    story.append(Spacer(1, 6))
    add_small_table(story, create_styled_table(arch_layers, col_widths=[1.1 * inch, 1.8 * inch, 3.6 * inch]))

    story.append(Paragraph(normalize_text("2.2 核心数据流"), styles['h2']))
    story.append(Paragraph(normalize_text(
        "用户在 Side Panel 输入消息后，数据流经以下路径完成一次完整的 ReAct 推理循环："
    ), styles['body']))

    flow_steps = [
        "用户输入 -> Side Panel：选择 Agent、附加图片/文件、选择 Skill/MCP 服务/知识库、可选 @网页上下文",
        "Side Panel -> Background：通过 chrome.runtime.sendMessage 发送 CALL_API 请求",
        "Background 核心处理：MCP 工具注入 -> 工具预筛选 -> 长期记忆三级注入 -> ReAct 推理循环",
        "ReAct 循环：Token 预算管理 -> 上下文压力监测与压缩 -> 任务状态锚点回灌 -> LLM API 调用（带流式响应）",
        "工具执行：敏感操作确认 -> Background/Content Script/Agent 分发执行 -> 工具观察提示（超大结果可卸载到工作目录文件）",
        "质量保障：后置反思 7 维度评分 -> 合格/修订/重试决策",
        "结果返回：流式输出到 Side Panel -> Markdown/Mermaid 渲染 -> Token 统计更新 -> 按需桌面通知",
    ]
    for i, step in enumerate(flow_steps):
        story.append(Paragraph(normalize_text(f"{i+1}. {step}"), styles['bullet']))

    if react_path and os.path.exists(react_path):
        add_figure(story, react_path, "图 2: ReAct 推理循环流程图", styles)

    # ── 2.3 ReAct 推理引擎 ──
    story.append(Paragraph(normalize_text("2.3 ReAct 推理引擎"), styles['h2']))
    story.append(Paragraph(normalize_text(
        "ReAct（Reasoning + Acting）是项目的核心推理引擎，让 AI 具备自主思考和行动能力。"
        "其核心机制包括："
    ), styles['body']))

    react_features = [
        ["机制", "说明"],
        ["MCP 工具动态注入", "每次推理前自动从 Agent 拉取最新 MCP 工具列表，注入到工具池"],
        ["工具预筛选（默认关闭）", "正式调用主力模型前用一次轻量 API 预判所需工具，把 48 个工具缩减为 5-10 个以节省 Token；"
        "该开关已撤出设置页、出厂为关，需经配置导入写入 enableToolPreselect: true，且工具数超过 10 个才触发"],
        ["推理循环", "LLM 思考 -> 决定调用工具 -> 执行工具 -> 结果反馈 -> 继续推理，直至生成最终答案"],
        ["Token 预算管理", "按模型上下文窗口动态计算可用预算（80%），按 Token 数而非消息数智能截断"],
        ["任务状态锚点", "plan_task 拆解后维护 taskState，每次 API 调用前瞬态回灌计划进度，长任务被压缩/摘要后不丢失目标"],
        ["大工具结果卸载", "超阈值工具结果优先卸载到 Agent 工作目录文件，全文可回读，无代理时回退智能截断"],
        ["阈值自动压缩", "上下文占用 ≥ 85% 时发送前静默触发批量压缩，结构化四小节摘要，失败不阻塞发送"],
        ["上下文压力监测", "三级监测（safe/warning/critical），自动触发摘要压缩；400 超限自动压缩重试，429 尊重 Retry-After"],
        ["并行工具执行", "同一轮中标记为可并行的工具按连续分组通过 Promise.all 并发执行，结果按声明顺序回写"],
        ["Checkpoint 断点", "每轮推理后自动保存断点到 IndexedDB，支持中断后一键恢复，7 天 TTL"],
        ["多级超时控制", "API 超时 5min、工具超时 10min、整体循环超时 30min"],
        ["SW 重启恢复", "Keepalive 端口监测 SW 静默重启，自动恢复后台任务状态"],
    ]
    add_small_table(story, create_styled_table(react_features, col_widths=[1.6 * inch, 4.9 * inch]))

    # ── 2.4 反思系统 ──
    story.append(Paragraph(normalize_text("2.4 反思系统"), styles['h2']))
    story.append(Paragraph(normalize_text(
        "AI Helper 创新性地引入反思系统，从工具执行到最终答案全链路保障输出质量"
        "（工具层为零成本内联提示，子任务与后置层为独立反思）："
    ), styles['body']))

    reflection_data = [
        ["反思级别", "触发条件", "评估维度", "决策"],
        ["工具观察提示", "工具返回错误/空结果/结果超大被压缩", "零成本内联规则提示（不再单独发起 LLM 反思）", "反馈 LLM 调整策略"],
        ["子任务反思", "仅标记为 complex 的子任务（可配置）", "完整性和相关性", "通过/重试"],
        ["后置反思", "每轮推理完成后自动执行", "完整性/准确性/相关性/工具使用/清晰度/安全性/效率（7维度）", "通过(>=7)/修订(5-7)/重试(<5)"],
    ]
    add_small_table(story, create_styled_table(reflection_data, col_widths=[1.0 * inch, 2.2 * inch, 1.8 * inch, 1.5 * inch]))

    story.append(Spacer(1, 6))
    ref_img_path = os.path.join(DOCS_IMAGES, "new", "ai-helper-options-03-反思质量保障.png")
    if os.path.exists(ref_img_path):
        add_figure(story, ref_img_path, "图 3: 反思系统配置界面", styles)

    # ── 2.5 工具系统 ──
    story.append(Paragraph(normalize_text("2.5 工具系统（48 项内建 + MCP 动态扩展）"), styles['h2']))
    story.append(Paragraph(normalize_text(
        "AI Helper 内建 48 项工具，覆盖内容提取、页面交互、表单与输入、标签页管理、书签与历史、存储管理、网络请求、"
        "媒体与输出、调试与开发、AI 协作、Agent 服务（含长期记忆）、知识库 RAG 等 12 大类别。"
        "同时通过 MCP（Model Context Protocol）协议支持动态扩展第三方工具，实现无限能力延伸。"
    ), styles['body']))

    if tool_chart_path and os.path.exists(tool_chart_path):
        add_figure(story, tool_chart_path, "图 4: 内建工具分类分布", styles)

    tools_screenshot = os.path.join(DOCS_IMAGES, "new", "ai-helper-input-06-工具配置弹窗.png")
    if os.path.exists(tools_screenshot):
        add_figure(story, tools_screenshot, "图 4a: 工具选择面板", styles)

    tools_data = [
        ["工具类别", "数量", "代表性工具"],
        ["内容提取", "7", "page_content, extract_data, query_elements, search_in_page, iframe_content, scroll_collect, read_image"],
        ["页面交互", "5", "interact_element, scroll_to, wait_element, wait_navigation, handle_dialog"],
        ["表单与输入", "4", "fill_form, keyboard_input, file_upload, select_dropdown"],
        ["标签页管理", "2", "manage_tab, list_tabs"],
        ["书签与历史", "1", "search_browser_data"],
        ["存储管理", "2", "manage_cookies, manage_storage"],
        ["网络请求", "2", "fetch_url（超时/重试/指数退避）, web_search（多供应商联网搜索）"],
        ["媒体与输出", "5", "capture_page, clipboard, qrcode, download_file（含下载管理）, notify"],
        ["调试与开发", "2", "debug_page（含 Console 录制）, inject_css"],
        ["AI 协作", "10", "clarify_question, plan_task, preview_ui, search_chats, dispatch_task, manage_agent, exec_log, take_note, manage_todo, manage_schedule"],
        ["Agent 服务（含长期记忆）", "5", "agent_file（含回收站）, agent_exec, agent_search, agent_skill, agent_memory"],
        ["知识库检索", "3", "knowledge_search, knowledge_ingest, knowledge_list"],
    ]
    add_small_table(story, create_styled_table(tools_data, col_widths=[1.3 * inch, 0.6 * inch, 4.6 * inch], is_large=True))

    # ── 2.6 上下文管理与 Token 优化 ──
    story.append(Paragraph(normalize_text("2.6 上下文管理与 Token 优化"), styles['h2']))
    story.append(Paragraph(normalize_text(
        "长对话场景下，上下文管理是核心挑战。AI Helper 实现了完整的 Token 预算管理和上下文压缩体系："
    ), styles['body']))

    ctx_features = [
        "<b>自适应 Token 估算</b>：中文字符约 1.5 chars/token，英文约 4 chars/token，精准估算不依赖外部 tokenizer",
        "<b>上下文窗口自动检测</b>：根据模型名自动推断上下文窗口大小，支持自定义模型映射",
        "<b>消息预算计算</b>：消息预算 = 上下文窗口 - 系统提示词 - 工具定义 - 输出预留（20%）",
        "<b>三级压力监测</b>：safe（<60%）、warning（60-80%）、critical（>80%），自动触发不同策略",
        "<b>上下文增量摘要</b>：压力达到 critical 时自动对早期工具调用轮次生成 LLM 摘要，替代原始内容；超阈值时一次 LLM 调用将多旧轮次批量压缩为结构化四小节摘要（中英双语）",
        "<b>阈值半自动压缩</b>：上下文占用 ≥ 85% 时发送前静默触发压缩（开关默认关），失败不阻塞发送；压缩摘要可按 memoryId 去重沉淀为长期记忆",
        "<b>引用压缩</b>：长引用/选中内容自动压缩为摘要，避免永久占据上下文空间",
        "<b>Token 级截断</b>：70% 开头 + 30% 结尾 + 截断标记，保留 tool_calls/tool 消息配对完整性",
    ]
    for feature in ctx_features:
        story.append(Paragraph(normalize_text(feature), styles['bullet']))

    token_img_path = os.path.join(DOCS_IMAGES, "new", "ai-helper-panel-03-Token用量统计.png")
    if os.path.exists(token_img_path):
        add_figure(story, token_img_path, "图 5: Token 统计面板", styles)

    tool_usage_img = os.path.join(DOCS_IMAGES, "工具使用统计.png")
    if os.path.exists(tool_usage_img):
        add_figure(story, tool_usage_img, "图 5a: 工具使用统计", styles)

    # ══════════════════════════════════════════════════════════════════════
    # 3. 应用场景
    # ══════════════════════════════════════════════════════════════════════
    story.append(Paragraph(normalize_text("三、应用场景"), styles['h1']))
    story.append(h1_divider())

    story.append(Paragraph(normalize_text("3.1 智能网页操作"), styles['h2']))
    story.append(Paragraph(normalize_text(
        "用户只需用自然语言描述需求，AI Helper 即可自动完成网页操作。例如："
        "\"帮我在这个页面的搜索框输入'AI 助手'并点击搜索按钮\"，"
        "AI 会通过 query_elements 识别可交互元素，然后用 interact_element 点击和 fill_form 填写表单。"
    ), styles['body']))

    story.append(Paragraph(normalize_text(
        "Shadow DOM 深度穿透能力让 AI 能操作现代前端框架（React/Vue/Web Components）渲染的组件，"
        "包括 contenteditable 编辑器、prosemirror 富文本编辑器等，这是传统自动化工具难以做到的。"
    ), styles['body']))

    react_img_path = os.path.join(DOCS_IMAGES, "new", "ai-helper-options-02-推理循环配置.png")
    if os.path.exists(react_img_path):
        add_figure(story, react_img_path, "图 6: ReAct 推理循环配置", styles)

    story.append(Paragraph(normalize_text("3.2 数据采集与处理"), styles['h2']))
    story.append(Paragraph(normalize_text(
        "用户在浏览包含表格数据的网页时，通过自然语言指令\"提取这个页面的表格数据并导出为 Excel\"，"
        "AI Helper 调用 extract_data 工具提取结构化表格数据，渲染为可导出的 Markdown 表格，"
        "支持一键导出为 Excel 文件。同时支持 scroll_collect 滚动收集长页面内容，自动去重聚合。"
    ), styles['body']))

    table_img_path = os.path.join(DOCS_IMAGES, "页面表格识别导出.png")
    if os.path.exists(table_img_path):
        add_figure(story, table_img_path, "图 7: 页面表格识别与导出", styles)

    story.append(Paragraph(normalize_text("3.3 划词即用 AI 问答"), styles['h2']))
    story.append(Paragraph(normalize_text(
        "在任意网页选中文本后，自动弹出毛玻璃风格浮动工具栏，提供 AI 搜索、解释、翻译、总结等快捷操作。"
        "支持自定义工具栏按钮和拖拽排序，可按域名屏蔽，结果面板可拖拽缩放。"
        "这是浏览器内最自然的人机交互方式——用户无需切换到独立 AI 应用。"
    ), styles['body']))

    selection_img_path = os.path.join(DOCS_IMAGES, "new", "ai-helper-selection-01-划词工具条.png")
    if os.path.exists(selection_img_path):
        add_figure(story, selection_img_path, "图 8: 划词浮动工具栏", styles)

    toolbar_config_img = os.path.join(DOCS_IMAGES, "new", "ai-helper-options-04-划词工具栏.png")
    if os.path.exists(toolbar_config_img):
        add_figure(story, toolbar_config_img, "图 8a: 划词工具栏自定义配置", styles)

    story.append(Paragraph(normalize_text("3.4 多模态文件问答"), styles['h2']))
    story.append(Paragraph(normalize_text(
        "用户可直接在侧边栏上传 PDF、Word、Excel 等 50+ 种格式文件进行问答。"
        "浏览器端原生提取（PDF.js/mammoth.js/SheetJS），无需依赖服务器，保护隐私。"
        "连接 Agent 后优先上传至工作目录，支持大模型直接操作原始文件。"
        "同时支持图片识别（Vision API）和图片标注编辑器（6 种标注工具 + Undo）。"
    ), styles['body']))

    vision_img_path = os.path.join(DOCS_IMAGES, "对接视觉模型识图对话.png")
    if os.path.exists(vision_img_path):
        add_figure(story, vision_img_path, "图 9: 多模态图片识别对话", styles)

    story.append(Paragraph(normalize_text("3.5 多 Agent 协作"), styles['h2']))
    story.append(Paragraph(normalize_text(
        "内置 5 种专业助手模板（默认助手、代码审查专家、网页自动化助手、数据分析师、文档撰写助手），"
        "支持创建自定义 Agent 并配置独立工具权限。通过 dispatch_task 工具，可将复杂任务拆解为子任务，"
        "分派给不同 Agent 并行处理，实现真正的多 Agent 协作。"
    ), styles['body']))

    agent_img_path = os.path.join(DOCS_IMAGES, "new", "ai-helper-input-07-助手切换下拉.png")
    if os.path.exists(agent_img_path):
        add_figure(story, agent_img_path, "图 10: 多智能体助手管理", styles)

    agent_custom_img = os.path.join(DOCS_IMAGES, "new", "ai-helper-options-05-智能体自定义.png")
    if os.path.exists(agent_custom_img):
        add_figure(story, agent_custom_img, "图 10a: 智能体助手自定义", styles)

    story.append(Paragraph(normalize_text("3.6 本地文件管理与命令执行"), styles['h2']))
    story.append(Paragraph(normalize_text(
        "连接本地 Agent 服务后，AI Helper 可直接在侧边栏浏览和管理本地文件系统：目录树浏览、"
        "多选操作、拖拽移动、键盘导航、流式上传/下载、文件预览（文本/PDF/Word/Excel/图片）。"
        "同时支持终端命令执行，采用黑/灰/白名单三级安全机制，敏感操作需确认。"
    ), styles['body']))

    file_img_path = os.path.join(DOCS_IMAGES, "new", "ai-helper-menu-action-05-命令执行审计.png")
    if os.path.exists(file_img_path):
        add_figure(story, file_img_path, "图 11: Agent 文件管理与命令执行", styles)

    agent_config_img = os.path.join(DOCS_IMAGES, "new", "ai-helper-menu-07-代理.png")
    if os.path.exists(agent_config_img):
        add_figure(story, agent_config_img, "图 11a: 代理服务配置", styles)

    story.append(Paragraph(normalize_text("3.7 MCP 协议无限扩展"), styles['h2']))
    story.append(Paragraph(normalize_text(
        "通过 MCP（Model Context Protocol）协议，用户可连接任意第三方工具服务器，工具自动注册到系统中。"
        "支持同时连接多个 MCP Server，工具自动合并按 Server 分组，环境变量独立配置。"
        "这让 AI Helper 具备了无限的扩展能力——从数据库查询到 API 调用，从代码执行到文件转换。"
    ), styles['body']))

    mcp_img_path = os.path.join(DOCS_IMAGES, "new", "ai-helper-options-06-MCP与技能扩展.png")
    if os.path.exists(mcp_img_path):
        add_figure(story, mcp_img_path, "图 12: MCP 与 Skill 工具箱配置", styles)

    story.append(Paragraph(normalize_text("3.8 灵活配置与个性化"), styles['h2']))
    story.append(Paragraph(normalize_text(
        "AI Helper 提供丰富的配置选项，让用户根据自身需求个性化定制 AI 助手行为。"
        "从 API 基础配置到模型参数微调，从提示词管理到 UI 原型生成，覆盖完整的工作流配置。"
    ), styles['body']))

    api_config_img = os.path.join(DOCS_IMAGES, "new", "ai-helper-options-01-模型配置.png")
    if os.path.exists(api_config_img):
        add_figure(story, api_config_img, "图 12a: 大模型对接基础配置", styles)

    model_param_img = os.path.join(DOCS_IMAGES, "new", "ai-helper-input-08-模型设置弹窗.png")
    if os.path.exists(model_param_img):
        add_figure(story, model_param_img, "图 12b: 模型参数便捷调整", styles)

    prompt_img = os.path.join(DOCS_IMAGES, "new", "ai-helper-input-01-slash-提示词面板.png")
    if os.path.exists(prompt_img):
        add_figure(story, prompt_img, "图 12c: 自定义提示词管理", styles)

    story.append(Paragraph(normalize_text("3.9 UI 原型生成与管理"), styles['h2']))
    story.append(Paragraph(normalize_text(
        "AI Helper 支持 AI 在对话中直接生成可交互的 HTML 页面原型，并在侧边栏中实时预览。"
        "生成的原型保存到 IndexedDB 原型库中，支持缩放预览、下载 HTML 文件、继续优化指令。"
        "这为前端开发者和产品经理提供了从想法到原型的快速验证路径。"
    ), styles['body']))

    ui_proto_img = os.path.join(DOCS_IMAGES, "new", "ai-helper-menu-04-网页.png")
    if os.path.exists(ui_proto_img):
        add_figure(story, ui_proto_img, "图 12d: 对话生成 UI 原型页面", styles)

    story.append(Paragraph(normalize_text("3.10 本地知识库问答（RAG）"), styles['h2']))
    story.append(Paragraph(normalize_text(
        "连接 Agent 后，用户可在选项页「知识库」创建多个知识库，一键导入 PDF / Word / Excel / PPT / "
        "Markdown / HTML / CSV 等文档，索引完全存储在本机，文件不出本地。提问时向量 + 关键词混合检索"
        "（中文采用最长命中片段化匹配，消除碎词噪声），回答附带可点击的引用来源气泡，支持多库同时检索。"
    ), styles['body']))
    kb_img = os.path.join(DOCS_IMAGES, "new", "ai-helper-options-07-本地知识库.png")
    if os.path.exists(kb_img):
        add_figure(story, kb_img, "图 12e: 本地知识库配置", styles)

    story.append(Paragraph(normalize_text("3.11 跨会话长期记忆"), styles['h2']))
    story.append(Paragraph(normalize_text(
        "AI Helper 具备跨会话的长期记忆能力：重要信息可通过 agent_memory 工具存入本机记忆库，"
        "后续对话按三级注入策略自动召回。检索采用关键词 + 语义向量双通道 RRF 名次融合，"
        "支持远端 OpenAI 兼容 embedding 与本地 BGE 模型两档。会话压缩摘要还能按 memoryId 去重自动沉淀为长期记忆。"
    ), styles['body']))

    story.append(Paragraph(normalize_text("3.12 定时任务与结果通知"), styles['h2']))
    story.append(Paragraph(normalize_text(
        "支持 Cron / 间隔 / 一次性三种调度的定时任务：到点自动重跑用户指令，结果写入指定会话，带完整运行历史。"
        "任务完成/失败、定时任务结束、AI 等待确认或澄清时弹出桌面通知，点击即可回到侧边栏，长任务不错过。"
    ), styles['body']))
    sched_img = os.path.join(DOCS_IMAGES, "new", "ai-helper-panel-04-定时任务.png")
    if os.path.exists(sched_img):
        add_figure(story, sched_img, "图 12g: 定时任务面板", styles)

    # ══════════════════════════════════════════════════════════════════════
    # 4. 创新点
    # ══════════════════════════════════════════════════════════════════════
    story.append(Paragraph(normalize_text("四、创新点"), styles['h1']))
    story.append(h1_divider())

    innovations = [
        {
            "title": "4.1 真正的浏览器操控能力",
            "desc": "不同于只能读取网页内容的 AI 工具，AI Helper 让 LLM 像人类一样操作网页——"
                    "点击、填表、拖拽、滚动、等待元素、上传文件。通过 query_elements 提供 ref/selector 双重定位，"
                    "通过 Shadow DOM 递归穿透操作现代前端组件，支持 React 受控组件绕过和 contenteditable 富文本编辑。"
                    "这让 AI 从被动问答进化为主动操控。",
        },
        {
            "title": "4.2 反思质量保障体系",
            "desc": "创新的预筛选 -> 工具观察提示 -> 子任务反思 -> 后置反思多级质量保障机制。"
                    "工具观察提示以零成本内联规则在工具执行后提示异常（不再单独发起 LLM 反思）；子任务反思评估复杂子任务完整性；"
                    "后置反思对最终答案进行 7 维度质量评分（完整性/准确性/相关性/工具使用/清晰度/安全性/效率）。"
                    "根据评分自动决定通过、修订或重新执行，确保输出质量而非简单返回 LLM 原始结果。",
        },
        {
            "title": "4.3 工具预筛选与 Token 成本优化",
            "desc": "48 个工具定义会消耗大量 Token。AI Helper 提供可选的工具预筛选：在每次调用主力模型前用一次轻量 API 预判所需工具，"
                    "将工具缩减为 5-10 个相关项，大幅节省成本。配合 Token 预算管理（按模型上下文窗口动态计算）、"
                    "上下文压力三级监测（safe/warning/critical）、增量摘要与阈值批量压缩，实现长对话质量不下滑。",
        },
        {
            "title": "4.4 多 Agent 协作与任务拆解",
            "desc": "支持将复杂任务拆解为子任务（plan_task），支持顺序、并行、条件三种执行策略。"
                    "通过 dispatch_task 将子任务委派给不同专业 Agent 并行执行，子 Agent 独立运行并返回结果。"
                    "内置 5 种角色模板，支持自定义 Agent，每个助手拥有独立的系统提示词和工具权限。"
                    "实现真正的多智能体协作，而非简单的单轮对话。",
        },
        {
            "title": "4.5 MCP 协议无限扩展",
            "desc": "通过 Model Context Protocol（MCP）协议动态扩展第三方工具能力。"
                    "支持同时连接多个 MCP Server，工具自动合并按 Server 分组，环境变量独立配置。"
                    "每次推理前自动同步最新工具列表，实现工具的即插即用。"
                    "配合 Skill 系统（Workflow + Agent 两种类型），从对话中自动沉淀技能，形成可复用知识库。",
        },
        {
            "title": "4.6 断点续接与任务恢复",
            "desc": "ReAct Checkpoint 系统在每轮推理后自动保存断点到 IndexedDB，任务中断后可一键恢复继续执行。"
                    "Service Worker 静默重启后通过 chrome.storage.session 自动恢复后台任务状态。"
                    "流式输出完整保存到消息历史，刷新页面不丢失。Checkpoint 7 天 TTL 自动过期，避免数据堆积。"
                    "这让长时间运行的任务具备了工程级的可靠性保障。",
        },
        {
            "title": "4.7 浏览器原生多格式文件处理",
            "desc": "完全在浏览器端实现 PDF（PDF.js）、Word（mammoth.js）、Excel（SheetJS）和 50+ 种文本格式的文件提取，"
                    "无需依赖服务器处理，保护用户隐私。支持文件预览（带行号的语法高亮、PDF 翻页、Word HTML 预览、"
                    "Excel 表格渲染）、批量上传下载、拖拽移动、虚拟滚动优化大目录性能。",
        },
        {
            "title": "4.8 本地知识库与跨会话长期记忆双引擎",
            "desc": "完全在本机的知识增强体系：知识库（RAG）侧支持多库导入与向量 + 关键词混合检索，"
                    "中文采用最长命中片段化匹配（不依赖分词、消除子串误伤），回答附可点击引用溯源，检索失效时三级降级；"
                    "长期记忆侧业务逻辑整体下推 Agent 端，与数据文件同进程保证原子性，检索采用关键词 + 语义向量双通道 RRF 名次融合，"
                    "支持远端/本地两档 embedding 与三档降级，配合三级注入策略与压缩摘要自动沉淀。索引与记忆全部存本机，文件不出本地。",
        },
        {
            "title": "4.9 长任务全链路可靠性",
            "desc": "从推理到交付的工程级保障：任务状态锚点防止长任务被压缩后丢失目标；大工具结果卸载到工作目录文件保留全文可回读；"
                    "阈值批量压缩与 400 超限自愈、429 Retry-After 退避；Checkpoint 断点 + SW 重启恢复扛住 MV3 生命周期；"
                    "定时任务到点自动重跑；关键节点桌面通知。配合密钥混淆编码、配对认证与审计日志，具备长期运行的安全底座。",
        },
        {
            "title": "4.11 侧边栏终端与外部任务生态",
            "desc": "把「操作」和「被调用」两端都补齐：侧边栏内嵌真 PTY 终端（xterm 渲染 + WebSocket 双向传输 + 多标签 + 掉线自动重连），"
                    "本地任务不必离开侧边栏；同时 Agent 开放 /open/v1 接口与 CLI，CI、脚本或其它系统可提交任务，"
                    "扩展在外部任务收件箱中执行并回调写回，密钥可吊销、回调带签名与 SSRF 防护，权威状态以查询接口为准。"
                    "配合项目级资产目录 .ai-helper（按工作目录隔离提示词 / 规则 / 技能 / 提交信息规范），形成可嵌入真实研发流程的协作闭环。",
        },
    ]

    for inn in innovations:
        story.append(Paragraph(normalize_text(inn["title"]), styles['h2']))
        story.append(Paragraph(normalize_text(inn["desc"]), styles['body']))

    # ══════════════════════════════════════════════════════════════════════
    # 5. 功能完成度
    # ══════════════════════════════════════════════════════════════════════
    story.append(Paragraph(normalize_text("五、功能完成度"), styles['h1']))
    story.append(h1_divider())

    story.append(Paragraph(normalize_text(
        "AI Helper 已完成 v2.11.18 版本的全部核心功能开发（已上架 Chrome / Edge 双商店），当前功能完成度如下："
    ), styles['body']))

    completion_data = [
        ["功能模块", "完成状态", "完成度", "备注"],
        ["ReAct 推理循环", "已完成", "100%", "含工具预筛选、任务锚点、action 级并行、Checkpoint 断点"],
        ["二级反思系统", "已完成", "100%", "子任务/后置反思 + 零成本工具观察提示，7 维度评分"],
        ["48 项内建工具", "已完成", "100%", "12 大类别，含敏感操作确认、统一错误结果协议"],
        ["多 Agent 管理", "已完成", "100%", "5 种模板 + 自定义 + 子任务分派与计划视图"],
        ["MCP 协议扩展", "已完成", "100%", "多 Server + 动态注入 + 环境变量"],
        ["Skill 系统", "已完成", "100%", "Workflow + Agent 两种类型"],
        ["本地知识库（RAG）", "已完成", "100%", "多库导入 + 混合检索 + 引用溯源 + 三级降级"],
        ["长期记忆系统", "已完成", "100%", "关键词 + 语义向量双通道 + 三级注入 + 配置界面"],
        ["会话上下文压缩", "已完成", "100%", "阈值半自动压缩 + 结构化摘要 + 沉淀入库"],
        ["定时任务", "已完成", "100%", "Cron/间隔/一次性 + 运行历史 + 失败通知"],
        ["桌面通知", "已完成", "100%", "完成/失败/等待确认全节点覆盖"],
        ["多厂商配置切换", "已完成", "100%", "多套 OpenAI 兼容配置，侧边栏随切随用"],
        ["多模态输入", "已完成", "100%", "图片识别 + 文件提取（50+ 格式）+ 标注编辑"],
        ["划词浮动工具栏", "已完成", "100%", "自定义按钮 + 域名屏蔽 + 追问面板"],
        ["上下文管理", "已完成", "100%", "Token 预算 + 三级压力监测 + 增量摘要"],
        ["工作目录管理", "已完成", "100%", "目录树 + 上传/下载 + 文件预览 + 回收站"],
        ["多会话管理", "已完成", "100%", "标签页 + 归档 + 导出/导入（Word/PDF/图片/JSON）"],
        ["消息搜索与收藏", "已完成", "100%", "全文搜索 + AND/OR 语法 + 书签收藏"],
        ["审计日志", "已完成", "100%", "JSON Lines + 保留最近 30 个日志文件 + API 查询"],
        ["Git 源代码管理面板", "已完成", "100%", "更改/历史双 Tab + 分支全生命周期 + AI 生成提交信息 + GPG 签名显示 + .gitignore/本地忽略 + stash/reflog/标签/worktree/远程地址"],
        ["会话回收站", "已完成", "100%", "软删除 deletedAt + 30 天到期后台自动清理 + 恢复并进入/彻底删除/清空"],
        ["首次使用配置向导", "已完成", "100%", "未配置模型引导 + 限宽居中 + 右上角显式关闭（点遮罩不自动关闭）"],
        ["侧边栏交互式终端", "已完成", "100%", "真 PTY + xterm 渲染 + WebSocket + 多标签 + 右键菜单 + 掉线自动重连"],
        ["外部任务开放接口", "已完成", "100%", "/open/v1 + 收件箱 + HMAC 回调 + 失败重试 + 可吊销密钥 + 配对窗口"],
        ["项目级资产", "已完成", "100%", ".ai-helper 按工作目录隔离项目提示词/规则/技能 + 项目提交信息规则"],
        ["联网搜索（WebSearch）", "已完成", "100%", "8 家供应商 + 自定义接口 + 各供应商独立 Key + 不可信内容处理"],
        ["划词能力增强", "已完成", "100%", "添加到对话 + 单轮模型/助手 + 多轮浮层 + Token 展示 + 收纳箱 + 可关闭"],
        ["语音朗读与推荐追问", "已完成", "100%", "Web Speech 分片朗读 + 2~3 条可点追问 + 换一批 + 持久化"],
        ["会话效率套件", "已完成", "100%", "Alt+W 切换器 + Alt+Shift+F 会话内查找 + 会话收藏 + 文件产物抽屉 + 分组折叠"],
        ["输入队列", "已完成", "100%", "插队/顺序逐条切换 + 多选合并 + 拖拽排序 + 状态落盘"],
        ["面板浮窗与工具治理", "已完成", "100%", "6 个面板浮窗拖拽缩放 + 标题栏双击全屏 + 工具使用统计 + 连续调用不跳屏"],
    ]
    add_small_table(story, create_styled_table(completion_data, col_widths=[1.5 * inch, 0.8 * inch, 0.6 * inch, 3.6 * inch], is_large=True))

    story.append(Spacer(1, 10))
    story.append(Paragraph(normalize_text(
        "<b>说明</b>：项目已完成从 Chrome 扩展到「扩展 + Agent 双进程」的架构演进：知识库、长期记忆等重逻辑均下推 Agent 端，"
        "扩展保持轻量；未连接 Agent 时相关功能自动降级隐藏，核心对话与网页操控能力不受影响。"
    ), styles['body']))

    # ══════════════════════════════════════════════════════════════════════
    # 6. 技术栈
    # ══════════════════════════════════════════════════════════════════════
    story.append(Paragraph(normalize_text("六、技术栈"), styles['h1']))
    story.append(h1_divider())

    tech_data = [
        ["技术", "用途"],
        ["Chrome Manifest V3", "最新 Chrome 扩展协议，Service Worker + Side Panel API"],
        ["Vite + @crxjs/vite-plugin", "构建工具链，ES Module，开发热重载（HMR）"],
        ["Service Worker", "后台进程，API 调用和工具执行调度"],
        ["Side Panel API (Chrome 114+)", "侧边栏 UI，对话面板主界面"],
        ["Content Script", "页面注入，DOM 操作和页面交互"],
        ["Offscreen Document", "MV3 剪贴板操作兼容层"],
        ["IndexedDB", "会话/原型/Token 统计/Checkpoint/收藏 持久化（DB v6，多连接安全关闭）"],
        ["chrome.storage.local/session", "配置存储（密钥混淆编码）/ 跨重启状态恢复"],
        ["OpenAI Compatible API", "LLM 调用（含 Vision），支持流式响应、多厂商配置切换"],
        ["Embedding 服务", "知识库向量索引与记忆语义召回（远端 OpenAI 兼容 / 本地 BGE 双档）"],
        ["marked.js", "Markdown 渲染引擎"],
        ["mermaid.js", "图表渲染引擎（流程图/时序图/甘特图）"],
        ["pdfjs-dist", "PDF 文件文本提取"],
        ["mammoth.js", "Word .docx 文件文本提取"],
        ["SheetJS (xlsx)", "Excel .xlsx/.xls 文件文本提取"],
        ["Node.js (Agent)", "本地文件/命令服务、Skill 系统、MCP 协议、知识库 RAG、长期记忆服务"],
        ["WebSocket (Agent)", "命令输出实时流式传输"],
        ["MCP Protocol", "Model Context Protocol，第三方工具动态扩展"],
        ["定时调度器", "定时任务 Cron/间隔/一次性调度与运行历史"],
        ["Chrome / Edge 扩展商店", "正式发布渠道（双商店已上架）"],
    ]
    add_small_table(story, create_styled_table(tech_data, col_widths=[2.5 * inch, 4.0 * inch], is_large=True))

    # ══════════════════════════════════════════════════════════════════════
    # 7. 安全设计
    # ══════════════════════════════════════════════════════════════════════
    story.append(Paragraph(normalize_text("七、安全设计"), styles['h1']))
    story.append(h1_divider())

    story.append(Paragraph(normalize_text("7.1 敏感工具安全确认"), styles['h2']))
    story.append(Paragraph(normalize_text(
        "以下工具操作前会弹出确认对话框（30 秒超时自动拒绝，可全局关闭）："
        "manage_tab（close）、download_file、manage_cookies、clear_data、agent_file（delete）、agent_exec。"
    ), styles['body']))

    story.append(Paragraph(normalize_text("7.2 Agent 命令执行三级安全"), styles['h2']))
    security_data = [
        ["级别", "策略", "示例"],
        ["黑名单", "始终禁止", "rm -rf /, mkfs.*, fork 炸弹, curl-to-shell 管道等"],
        ["灰名单", "需确认", "sudo, npm install -g, chmod -R 777, git push --force 等"],
        ["白名单", "直接放行", "常规命令（ls, cat, grep, git status 等）"],
    ]
    add_small_table(story, create_styled_table(security_data, col_widths=[0.8 * inch, 1.0 * inch, 4.7 * inch]))

    story.append(Paragraph(normalize_text("7.3 其他安全措施"), styles['h2']))
    security_measures = [
        "<b>路径沙箱</b>：realpathSync 解析符号链接，前缀匹配白名单路径，防止路径穿越攻击",
        "<b>配对认证</b>：6 位动态码 + extensionId 配对，生成 Bearer Token；集成测试不再硬编码真实 token，缺失时在发请求前失败",
        "<b>密钥混淆编码</b>：持久化存储的 API Key / Token 经混淆编码后落盘，降低本地配置被直接读取的风险",
        "<b>脚本保护</b>：写入 .sh/.py/.js 等自动去除执行权限",
        "<b>大小限制</b>：请求体 / 流式上传上限 200MB，单文件读写上限 50MB（fileMaxSize）",
        "<b>文件回收站</b>：删除文件默认软删除至 ~/.ai-helper-agent/.trash/，7 天自动清理，支持恢复",
        "<b>审计日志</b>：双通道输出（终端格式化 + 文件 JSON Lines），按日命名，按文件数保留最近 30 个",
        "<b>环境变量白名单</b>：仅 57 个安全环境变量可传递给子进程，TERM=dumb 禁用交互",
    ]
    for measure in security_measures:
        story.append(Paragraph(normalize_text(measure), styles['bullet']))

    # ══════════════════════════════════════════════════════════════════════
    # 8. 开源与协作
    # ══════════════════════════════════════════════════════════════════════
    story.append(Paragraph(normalize_text("八、开源与协作"), styles['h1']))
    story.append(h1_divider())

    story.append(Paragraph(normalize_text(
        "AI Helper 采用 MIT License 开源协议，代码完全公开。项目结构清晰，模块化设计，"
        "代码注释清晰简洁，准确描述设计思路、功能与原理，提升可读性与可维护性。"
    ), styles['body']))

    story.append(Paragraph(normalize_text("8.1 项目结构"), styles['h2']))
    story.append(Paragraph(normalize_text(
        "项目包含两个主要组成部分："
    ), styles['body']))

    proj_structure = [
        ["模块", "路径", "说明"],
        ["Chrome 扩展", "src/", "Side Panel UI + Background SW + Content Script + Options Page + Storage"],
        ["本地代理服务", "agent/", "Node.js 独立进程，文件系统/命令执行/Skill/MCP 协议/知识库 RAG/长期记忆"],
        ["第三方库", "libs/", "marked.js, mermaid.js, pdf.js, mammoth.js, SheetJS 等"],
        ["构建脚本", "scripts/", "fix-build.js, generate-icons.js, deploy-pages.sh 等"],
        ["文档", "docs/", "项目文档、截图、GitHub Pages"],
        ["测试", "test/", "Vitest 单元测试 + Playwright E2E 测试"],
    ]
    add_small_table(story, create_styled_table(proj_structure, col_widths=[1.2 * inch, 1.0 * inch, 4.3 * inch]))

    story.append(Paragraph(normalize_text("8.2 构建与部署"), styles['h2']))
    story.append(Paragraph(normalize_text(
        "用户安装（推荐）：Chrome / Edge 商店一键装；或从 GitHub Releases 下载扩展包解压加载\n"
        "代理端一键安装：curl -fsSL https://raw.githubusercontent.com/xiweicheng/ai-helper/main/install.sh | bash（Windows 用 install.ps1），或 npm install -g ai-helper-agent && aha start -b\n"
        "开发模式：npm install && npm run dev（Vite 热重载开发）\n"
        "生产构建：npm run build:silent（Vite 构建 + fix-build.js 路径修复）\n"
        "测试：npm run test:unit（Vitest 单元测试）、npm run test:e2e（Playwright E2E 测试）"
    ), styles['body']))

    story.append(Paragraph(normalize_text("8.3 代码质量"), styles['h2']))
    code_quality = [
        "<b>ESLint</b>：使用 @antfu/eslint-config 规范代码风格",
        "<b>模块化设计</b>：每个功能模块独立文件，职责单一，如 chat-manager.js、react-loop.js、tool-executor.js 等",
        "<b>双导出 Proxy 模式</b>：state.js 采用独特的双导出 Proxy 模式，80+ 状态字段无需框架即可共享",
        "<b>多连接 IndexedDB</b>：支持 SW + Side Panel 双连接安全关闭与重建",
        "<b>自动化测试</b>：Vitest 单元测试（根套件 239 文件 / 3973 例，Agent 端另有单测与 Skill 黄金评测集）+ Playwright E2E 测试 + 真实扩展端到端冒烟探针",
        "<b>CI/CD</b>：GitHub Actions 自动构建发布产物（Releases zip）与双商店分发",
        "<b>国际化支持</b>：_locales/ 目录下多语言资源，支持中英文切换",
    ]
    for quality in code_quality:
        story.append(Paragraph(normalize_text(quality), styles['bullet']))

    # ══════════════════════════════════════════════════════════════════════
    # 9. 总结与展望
    # ══════════════════════════════════════════════════════════════════════
    story.append(Paragraph(normalize_text("九、总结与展望"), styles['h1']))
    story.append(h1_divider())

    story.append(Paragraph(normalize_text(
        "AI Helper 通过深度集成浏览器能力与 LLM 推理引擎，打造了一个真正能理解网页内容、"
        "自主操作浏览器、执行文件系统操作的智能办公助手。项目的核心价值在于："
    ), styles['body']))

    summary_points = [
        "<b>浏览器即操作系统</b>：48 项工具让 LLM 在浏览器中拥有完整的操作能力，从内容提取到表单填写，从截图到文件下载",
        "<b>质量优先</b>：二级反思（子任务 + 后置）与零成本工具观察提示确保输出质量，不是简单返回 LLM 原始结果，而是经过多维度评估和自动修订",
        "<b>成本可控</b>：工具预筛选和 Token 预算管理大幅降低 API 成本，长对话质量不下滑",
        "<b>无限扩展</b>：MCP 协议和 Skill 系统让工具能力无限延伸，从数据库到 API 调用，从代码执行到文件转换",
        "<b>本地智能底座</b>：知识库（RAG）+ 长期记忆双引擎全部跑在本机，文件不出本地，助手越用越懂用户",
        "<b>长期可运行</b>：任务锚点、断点续接、定时任务与桌面通知，把 AI 从聊天玩具变成能长期跑的生产力工具",
        "<b>开源协作</b>：MIT License 完全开源，已上架 Chrome / Edge 双商店，模块化设计便于社区贡献和功能扩展",
    ]
    for point in summary_points:
        story.append(Paragraph(normalize_text(point), styles['bullet']))

    story.append(Spacer(1, 12))
    story.append(Paragraph(normalize_text("未来展望"), styles['h2']))
    future_plans = [
        "持续丰富内建工具集，覆盖更多办公自动化场景",
        "优化 MCP 协议生态，支持更多第三方工具集成",
        "增强多 Agent 协作能力，支持更复杂的任务编排",
        "深化知识库与记忆的自动沉淀、自动关联能力，提升召回质量",
        "建设开源社区，吸引开发者贡献工具和 Skill",
    ]
    for plan in future_plans:
        story.append(Paragraph(normalize_text(plan), styles['bullet']))

    # ══════════════════════════════════════════════════════════════════════
    # 执行日志展示
    # ══════════════════════════════════════════════════════════════════════
    story.append(Spacer(1, 16))
    story.append(Paragraph(normalize_text("附录：执行日志示例"), styles['h2']))
    log_img_path = os.path.join(DOCS_IMAGES, "new", "ai-helper-panel-02-执行日志追踪.png")
    if os.path.exists(log_img_path):
        add_figure(story, log_img_path, "图 13: ReAct 推理循环执行日志追踪", styles)

    quality_img_path = os.path.join(DOCS_IMAGES, "生成回答做质量评估.png")
    if os.path.exists(quality_img_path):
        add_figure(story, quality_img_path, "图 14: 后置反思质量评估展示", styles)

    # ── Build ───────────────────────────────────────────────────────────
    print(f"\nBuilding PDF to: {OUTPUT_PDF}")
    doc.build(story, onFirstPage=add_page_number, onLaterPages=add_page_number)
    print(f"PDF generated successfully: {OUTPUT_PDF}")
    print(f"File size: {os.path.getsize(OUTPUT_PDF) / 1024 / 1024:.2f} MB")


if __name__ == "__main__":
    build_pdf()

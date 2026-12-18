import os
import io
import re
import json
import time
import zipfile
import asyncio
import datetime
import requests
import pymupdf as fitz
import pytesseract
from PIL import Image, ImageOps
from docx import Document as DocxDocument
from fastapi import FastAPI, UploadFile, File
from fastapi.responses import StreamingResponse

app = FastAPI()

try:
    _tess_ver = pytesseract.get_tesseract_version()
    _tess_langs = pytesseract.get_languages(config="")
    print(f"[AI-SERVICE] Tesseract OCR v{_tess_ver} готов (языки: {_tess_langs})", flush=True)
except Exception as _tess_err:
    print(f"[AI-SERVICE] Предупреждение инициализации Tesseract OCR: {_tess_err}", flush=True)

OLLAMA_URL = os.getenv("OLLAMA_URL", "http://host.docker.internal:11434").rstrip("/")
PDF_AI_MODEL = os.getenv("PDF_AI_MODEL", "qwen2.5:7b")
OLLAMA_NUM_THREAD = max(2, int(os.getenv("OLLAMA_NUM_THREAD", "8")))

MAX_ARCHIVE_FILES = 50
MAX_ARCHIVE_UNCOMPRESSED_BYTES = 100 * 1024 * 1024

RU_MONTHS = {
    "января": 1, "февраля": 2, "марта": 3, "апреля": 4,
    "мая": 5, "июня": 6, "июля": 7, "августа": 8,
    "сентября": 9, "октября": 10, "ноября": 11, "декабря": 12,
}

ORDER_SYSTEM_PROMPT = """
Ты — строгий парсер заказов и технических документов Сбербанка.
Верни ТОЛЬКО ВАЛИДНЫЙ JSON-объект без markdown и пояснений.
Исправляй мелкие оптические опечатки OCR в русских словах, но НЕ придумывай значения и НЕ копируй ничего, чего нет во входном тексте.

Поля JSON:
- "id": Номер заказа после "ЗАКАЗ №" / "ЗАКАЗ НА ВЫПОЛНЕНИЕ РАБОТ №" (формат <ПРЕФИКС>-<ЦИФРЫ>-<ЦИФРЫ>).
- "dateZayavki": Дата самого заказа из верхней шапки документа в формате YYYY-MM-DD (не путать с датой рамочного договора или доверенности).
- "contractNumber": Номер рамочного/генерального договора/соглашения из текста (обычно начинается с 5000...), либо "".
- "vsp": Номер ВСП или объекта (например код вида XXXX/XXXXX или XXXX/ адм), либо "".
- "address": Полный адрес объекта после "по адресу". Убери лишние пометки "Этаж:", "Помещение:", "клиентский зал", если они не являются частью улицы и номера дома.
- "region": Населённый пункт (город, село или посёлок без сокращений г./с./обл.).
- "workType": Краткий состав работ из строки "Состав работ" / предмета заказа.
- "inOrder": Общее количество портов к монтажу (ТОЛЬКО целое число; не путать с километрами удалённости).
- "amount": Итоговая стоимость с учетом НДС (ТОЛЬКО целое/дробное число, без пробелов и рублей).
- "distanceCost": Стоимость удалённости в рублях из строки "Коэффициент удаленности" (ТОЛЬКО число, 0 если 0).
- "workDays": Срок выполнения работ в рабочих днях (ТОЛЬКО целое число, если указан).
- "manager": Куратор / контакт Заказчика (ФИО и телефон), если есть в тексте.
- "contact": Сопровождающий на объекте / техник (ФИО и телефон), если есть в тексте.
- "comment": Краткая суть комментария/ТЗ (строго максимум 300 символов, без повторов абзацев и без подписей сторон; сохрани № прибора/СЦН/ЗнО и теги проекта вроде #CCM.../#ТСО#).
- "marking": Маркировка планируемых к установке портов из чек-листа (строка 34) или "".
- "patchPanel": Номер патч-панели со свободными портами (строка 33 чек-листа) или "".
- "checklistAddress": Адрес объекта из чек-листа или ТЗ/Акта, если есть.
- "schemeAddress": Адрес объекта из шапки фото схемы, если явно читается, иначе "".
- "obsledovanie": Краткая техническая сводка из чек-листа и ТЗ в одну строку (ЗнО, помещение, маркировка, № ПП, доп. кабель-канал, материалы), максимум 250 символов.
"""


def is_text_readable(text: str) -> bool:
    if not text:
        return False
    stripped = re.sub(r"\s+", " ", text).strip()
    if len(stripped) < 80:
        return False
    # Проверяем наличие нормальных русских ключевых слов без битого ToUnicode
    keywords = re.findall(
        r"(?i)\b(заказ|сбербанк|договор|соглашени[ея]|стоимост[ьи]|подрядчик|объект|адрес|работ|чек-лист|техническ|сметный)\b",
        stripped,
    )
    if len(keywords) < 3:
        return False
    # Проверяем долю нормальных русских/латинских букв и цифр (ловит битые ToUnicode таблицы Сбера)
    clean_chars = sum(1 for ch in stripped if ch.isalnum() or ch in " .,:-/№()«»\"'!?+%")
    if clean_chars / max(1, len(stripped)) < 0.82:
        return False
    weird = sum(1 for ch in stripped if ord(ch) < 32 or ch in "\x7f")
    if weird / max(1, len(stripped)) > 0.03:
        return False
    return True


def _prepare_gray_for_ocr(img: Image.Image) -> Image.Image:
    gray = img if img.mode == "L" else img.convert("L")
    gray = ImageOps.autocontrast(gray, cutoff=1)
    w, h = gray.size
    if w > 0 and w < 1000:
        scale = min(2.2, 1600.0 / float(w))
        new_size = (max(1, int(round(w * scale))), max(1, int(round(h * scale))))
        gray = gray.resize(new_size, Image.Resampling.LANCZOS)
    return gray


def ocr_pil_image(img: Image.Image, group_rows: bool = False) -> str:
    gray = _prepare_gray_for_ocr(img)
    cfg = "--oem 3 --psm 6"
    if not group_rows:
        txt = pytesseract.image_to_string(gray, lang="rus+eng", config=cfg) or ""
        return txt.strip()

    data = pytesseract.image_to_data(gray, lang="rus+eng", config=cfg, output_type=pytesseract.Output.DICT)
    texts = data.get("text") or []
    lefts = data.get("left") or []
    tops = data.get("top") or []
    widths = data.get("width") or []
    heights_arr = data.get("height") or []
    confs = data.get("conf") or []

    boxes = []
    heights = []
    for i, raw_txt in enumerate(texts):
        txt = str(raw_txt or "").strip()
        if not txt:
            continue
        try:
            conf = float(confs[i])
        except Exception:
            conf = -1.0
        if conf < 15 and not re.search(r"[А-ЯЁа-яёA-Za-z0-9]", txt):
            continue
        x = float(lefts[i])
        y = float(tops[i])
        w = float(widths[i])
        h = float(heights_arr[i])
        if h > 0:
            heights.append(h)
        boxes.append({
            "x_min": x,
            "x_max": x + w,
            "y_mid": y + h / 2.0,
            "text": txt,
        })

    if not boxes:
        return ""

    heights.sort()
    median_h = heights[len(heights) // 2] if heights else 18.0
    y_tol = max(12.0, median_h * 0.65)
    col_gap = max(24.0, median_h * 1.8)

    boxes.sort(key=lambda b: (b["y_mid"], b["x_min"]))
    rows = []
    current_row = [boxes[0]]
    row_y = boxes[0]["y_mid"]

    def flush_row(row_boxes):
        row_boxes.sort(key=lambda x: x["x_min"])
        parts = [row_boxes[0]["text"]]
        for prev, cur in zip(row_boxes, row_boxes[1:]):
            gap = cur["x_min"] - prev["x_max"]
            if gap > col_gap:
                parts.append(" | " + cur["text"])
            else:
                parts.append(" " + cur["text"])
        return "".join(parts).strip()

    for b in boxes[1:]:
        if abs(b["y_mid"] - row_y) <= y_tol:
            current_row.append(b)
            row_y = sum(x["y_mid"] for x in current_row) / len(current_row)
        else:
            line = flush_row(current_row)
            if line:
                rows.append(line)
            current_row = [b]
            row_y = b["y_mid"]

    if current_row:
        line = flush_row(current_row)
        if line:
            rows.append(line)

    return "\n".join(rows)


def extract_pdf_text_sync(file_bytes: bytes, group_rows: bool = False):
    doc = fitz.open(stream=file_bytes, filetype="pdf")
    num_pages = len(doc)
    texts = []
    used_ocr = 0
    mat = fitz.Matrix(2.5, 2.5)

    try:
        for page in doc:
            raw_text = (page.get_text("text", sort=True) or "").strip()
            # Для чек-листов (group_rows=True) всегда делаем Tesseract OCR по координатам ячеек,
            # т.к. заголовок PDF может быть читаемым, а строки таблицы — в битой кодировке шрифта
            if not group_rows and is_text_readable(raw_text):
                texts.append(raw_text)
                continue

            pix = page.get_pixmap(matrix=mat, colorspace=fitz.csGRAY)
            pil_img = Image.frombytes("L", [pix.width, pix.height], pix.samples)
            page_ocr = ocr_pil_image(pil_img, group_rows=group_rows)
            texts.append(page_ocr)
            used_ocr += 1
    finally:
        doc.close()

    return "\n\n".join(t for t in texts if t).strip(), num_pages, used_ocr


def extract_docx_text_sync(file_bytes: bytes) -> str:
    doc = DocxDocument(io.BytesIO(file_bytes))
    lines = []
    for p in doc.paragraphs:
        t = (p.text or "").strip()
        if t:
            lines.append(t)
    for tbl in doc.tables:
        for row in tbl.rows:
            cells = [re.sub(r"\s+", " ", c.text or "").strip() for c in row.cells]
            if any(cells):
                lines.append(" | ".join(cells))
    return "\n".join(lines).strip()


def extract_scheme_header_sync(file_bytes: bytes) -> str:
    try:
        img = Image.open(io.BytesIO(file_bytes))
        img = ImageOps.exif_transpose(img)
        if img.mode not in ("RGB", "L"):
            img = img.convert("RGB")
        w, h = img.size
        crop_h = max(1, int(h * 0.40))
        header = img.crop((0, 0, w, crop_h))
        return ocr_pil_image(header, group_rows=True)
    except Exception:
        return ""


def decode_zip_filename(info: zipfile.ZipInfo) -> str:
    raw = info.filename
    if info.flag_bits & 0x800:
        return raw
    for enc in ("cp866", "cp1251", "utf-8"):
        try:
            return raw.encode("cp437").decode(enc)
        except Exception:
            continue
    return raw


def classify_archive_file(filename: str) -> str:
    low = filename.lower()
    ext = os.path.splitext(low)[1]
    base = os.path.basename(low)
    if re.search(r"чек[\s_-]*лист|обследован", base):
        return "checklist"
    if ext == ".pdf" and "заказ" in base:
        return "order_pdf"
    if ext in (".jpg", ".jpeg", ".png", ".webp", ".gif") or "схем" in base:
        return "scheme"
    if ext in (".docx", ".doc", ".pdf") and re.search(r"(^|[\s_.-])(тз|техн|акт|смет)", base):
        return "tz"
    if ext == ".pdf":
        return "order_pdf"
    return "other"


def parse_ru_date(raw: str) -> str:
    if not raw:
        return ""
    s = raw.strip()
    m = re.search(r"(\d{1,2})\.(\d{1,2})\.(\d{4})", s)
    if m:
        d, mo, y = int(m.group(1)), int(m.group(2)), int(m.group(3))
        if 1 <= mo <= 12 and 1 <= d <= 31:
            return f"{y:04d}-{mo:02d}-{d:02d}"
    m2 = re.search(r"[«\"]?(\d{1,2})[»\"]?\s+([а-яё]+)\s+(\d{4})", s, re.I)
    if m2:
        d = int(m2.group(1))
        mo = RU_MONTHS.get(m2.group(2).lower(), 0)
        y = int(m2.group(3))
        if mo and 1 <= d <= 31:
            return f"{y:04d}-{mo:02d}-{d:02d}"
    return ""


def _extract_order_date(ot: str) -> str:
    if not ot:
        return ""
    # Берём только верхнюю шапку до начала текста про преамбулу/предмет/доверенности
    m_cut = re.search(
        r"(?i)(?:1\.\s*предмет|публичное\s+акционерное|общество\s+с\s+ограниченной|по\s+рамочному|к\s+рамочному)",
        ot,
    )
    top_header = ot[: m_cut.start()] if m_cut else ot[:450]
    if len(top_header) < 20:
        top_header = ot[:450]

    # 1. Явная дата в строке "ЗАКАЗ ... № ... от <дата>"
    m_ord_line = re.search(
        r"ЗАКАЗ[^\n]{0,80}?от\s+([«\"]?\d{1,2}[»\"]?\s+[а-яё]+\s+\d{4}|\d{1,2}\.\d{1,2}\.\d{4})",
        top_header,
        re.I,
    )
    if m_ord_line:
        dt = parse_ru_date(m_ord_line.group(1))
        if dt:
            return dt

    # 2. Ищем дату в верхней шапке, исключая даты договоров/соглашений/доверенностей
    date_pat = re.compile(r"([«\"]?\d{1,2}[»\"]?\s+[а-яё]+\s+\d{4}|\d{1,2}\.\d{1,2}\.\d{4})", re.I)
    for m in date_pat.finditer(top_header):
        ctx_before = top_header[max(0, m.start() - 55) : m.start()].lower()
        if re.search(r"(договор|соглашен|доверенност|приказ|устав)", ctx_before):
            continue
        dt = parse_ru_date(m.group(1))
        if dt:
            return dt

    # 3. Запасной поиск чуть шире (например, если преамбула оказалась выше) — всё так же без договорных дат
    for m in date_pat.finditer(ot[:1200]):
        ctx_before = ot[max(0, m.start() - 55) : m.start()].lower()
        if re.search(r"(договор|соглашен|доверенност|приказ|устав)", ctx_before):
            continue
        dt = parse_ru_date(m.group(1))
        if dt:
            return dt
    return ""


def add_business_days(iso_date: str, days: int) -> str:
    if not iso_date or days <= 0:
        return ""
    try:
        cur = datetime.date.fromisoformat(iso_date)
    except Exception:
        return ""
    added = 0
    while added < days:
        cur += datetime.timedelta(days=1)
        if cur.weekday() < 5:
            added += 1
    return cur.isoformat()


def normalize_addr_tokens(addr: str) -> dict:
    s = re.sub(r"\s+", " ", (addr or "").lower()).replace("ё", "е")
    vsp_m = re.search(r"(?:всп|до)\s*№?\s*([\d/]{3,})", s)
    house_m = re.search(r"(?:д\.?|дом|зд\.?|стр\.?)?\s*(\d+[а-яa-z]?(?:/\d+)?(?:[-_]\d+)?)\b", s)
    clean = re.sub(
        r"(?i)\b(объект|всп|до|по адресу|адрес|этаж|помещение|клиентский зал|комната|область|обл|город|г|ул|улица|пр|проспект|пер|переулок|с|село|пос|пгт)\b",
        " ",
        s,
    )
    words = [w for w in re.findall(r"[а-яa-z0-9-]+", clean) if len(w) >= 3 and not w.isdigit()]
    return {
        "vsp": vsp_m.group(1) if vsp_m else "",
        "house": house_m.group(1) if house_m else "",
        "words": set(words[:6]),
        "raw": (addr or "").strip(),
    }


def compare_addresses(order_addr: str, order_vsp: str, other_addr: str) -> bool:
    """Возвращает True если адреса совместимы (совпадают), False если явный конфликт."""
    if not order_addr or not other_addr:
        return True
    a = normalize_addr_tokens(order_addr)
    b = normalize_addr_tokens(other_addr)
    if b["vsp"] and order_vsp and b["vsp"] != order_vsp.strip().lower():
        return False
    common = a["words"] & b["words"]
    if len(common) >= 1:
        return True
    if len(a["words"]) >= 1 and len(b["words"]) >= 1:
        return False
    return True


def extract_deterministic_fields(
    order_text: str,
    checklist_text: str,
    docx_text: str,
    scheme_text: str,
    edo_number: str,
    order_filename: str,
) -> dict:
    out = {
        "edoNumber": edo_number if re.match(r"^\d{6,12}$", edo_number or "") else "",
        "id": "",
        "contractNumber": "",
        "dateZayavki": "",
        "workDays": None,
        "deadline": "",
        "vsp": "",
        "address": "",
        "region": "",
        "workType": "",
        "inOrder": None,
        "amount": None,
        "distanceCost": 0,
        "manager": "",
        "contact": "",
        "comment": "",
        "marking": "",
        "patchPanel": "",
        "zno": "",
        "room": "",
        "extraCableChannel": "",
        "materialsNeeded": "",
        "checklistAddress": "",
        "schemeAddress": "",
        "obsledovanie": "",
    }

    ot = order_text or ""
    # ID заявки
    m_id = re.search(
        r"ЗАКАЗ(?:\s+НА\s+ВЫПОЛНЕНИЕ\s+РАБОТ)?\s*№\s*([А-ЯЁA-Z]{2,5}\s*-\s*\d{2,6}\s*-\s*\d{1,4})",
        ot,
        re.I,
    )
    if m_id:
        out["id"] = re.sub(r"\s+", "", m_id.group(1)).upper()
    elif order_filename:
        m_fn = re.search(r"([А-ЯЁA-Z]{2,5}-\d{2,6}-\d{1,4})", order_filename, re.I)
        if m_fn:
            out["id"] = m_fn.group(1).upper()

    # Номер рамочного договора / генерального соглашения
    search_cn_blob = ot + "\n" + (docx_text or "")
    m_cn = re.search(
        r"(?:договор[уа]?|соглашени[яю]|системе|рам[а-я]+)\s*№?\s*(5000\d{7}(?:-\d{2})?)",
        search_cn_blob,
        re.I,
    )
    if not m_cn:
        m_cn = re.search(r"\b(5000\d{7}(?:-\d{2})?)\b", search_cn_blob)
    if m_cn:
        out["contractNumber"] = m_cn.group(1)

    # Дата заказа (строго шапка, без даты рамочного соглашения/доверенности)
    out["dateZayavki"] = _extract_order_date(ot)

    # Срок рабочих дней
    m_wd = re.search(r"(\d{1,3})\s+рабоч(?:их|ий|его)\s+дн", ot, re.I)
    if m_wd:
        wd = int(m_wd.group(1))
        out["workDays"] = wd
        if out["dateZayavki"]:
            out["deadline"] = add_business_days(out["dateZayavki"], wd)

    # ВСП
    m_vsp = re.search(r"ВСП\s*№\s*([\d/]{3,})", ot, re.I)
    if m_vsp:
        out["vsp"] = m_vsp.group(1).strip()
    else:
        m_adm = re.search(r"\b(\d{4}\s*/\s*адм)\b", ot + "\n" + (docx_text or ""), re.I)
        if m_adm:
            out["vsp"] = re.sub(r"\s+", " ", m_adm.group(1)).strip()

    # Адрес в заказе
    m_addr = re.search(r"(?:по\s+адресу[:\s]*|расположенном\s+по\s+адресу[:\s]*)\n?\s*([^\n]{8,240})", ot, re.I)
    if m_addr:
        raw_addr = re.split(
            r"(?i)\b(?:состав\s+работ|коэффициент\s+удаленности|2\.\s*обязанности|этаж:|помещение:|клиентский\s+зал)",
            m_addr.group(1),
        )[0]
        raw_addr = re.sub(r"\s+", " ", raw_addr).strip(" .,;")
        out["address"] = raw_addr
        m_city = re.search(
            r"(?:^|[\s,])(?:г\.?|с\.?|пос\.?|пгт\.?|р\.п\.?)\s+([А-ЯЁ][а-яё\-]+(?:\s+[А-ЯЁа-яё\-]+)?)",
            raw_addr,
        )
        if m_city:
            cand_city = m_city.group(1).strip(" ,.")
            cand_city = re.split(r"(?i)\b(?:ул|улица|пр|проспект|пер|переулок|б-р|бульвар|пл|площадь|ш|шоссе|д|дом|зд)\b", cand_city)[0].strip(" ,.")
            if cand_city:
                out["region"] = cand_city

    # Удалённость (стоимость)
    m_dist = re.search(r"Коэффициент\s+удаленности[^\n]*?\(([\d\s.,]+)\s*руб", ot, re.I)
    if m_dist:
        val = float(re.sub(r"\s+", "", m_dist.group(1)).replace(",", "."))
        out["distanceCost"] = round(val)

    # Итого с учетом НДС (не путать с суммой удалённости)
    ot_no_dist = re.sub(r"(?im)^.*Коэффициент\s+удаленности.*$", "", ot)
    amt_patterns = [
        r"(?:всего|итого)\s+с\s+уч[её]том\s+НДС(?:\s+составляет)?[^0-9]{0,20}([\d\s\u00a0]{3,})(?:[.,]\d{2})?",
        r"с\s+уч[её]том\s+НДС(?:\s+составляет)?[:\s]{1,12}([\d\s\u00a0]{3,})(?:[.,]\d{2})?\s*(?:\(|руб)",
        r"итого\s+с\s+НДС[:\s]{1,12}([\d\s\u00a0]{3,})(?:[.,]\d{2})?",
    ]
    for pat in amt_patterns:
        m_amt = re.search(pat, ot_no_dist, re.I)
        if m_amt:
            digits = re.sub(r"\D", "", m_amt.group(1))
            if digits:
                out["amount"] = int(digits)
                break

    # Количество портов (строго без попадания в "от 50 до 100 км")
    m_ports = re.search(
        r"(?:Монтаж[^:\n]{0,80}:\s*|в\s+объ[её]ме\s+|всего\s+число\s+портов[^0-9]{0,15}|создание\s+новой\s+скс[^0-9]{0,30})(\d{1,4})\s*(?:шт|оптическ|порт)",
        ot_no_dist,
        re.I,
    )
    if m_ports:
        out["inOrder"] = int(m_ports.group(1))

    # Контакты из заказа
    m_mgr = re.search(r"(?im)^\s*Заказчик\s*:\s*([^\n]{5,120})", ot)
    if m_mgr:
        out["manager"] = re.sub(r"\s+", " ", m_mgr.group(1)).strip()
    m_cnt = re.search(r"(?im)^\s*Сопровождающий\s+на\s+объекте\s*:\s*([^\n]{5,120})", ot)
    if m_cnt:
        out["contact"] = re.sub(r"\s+", " ", m_cnt.group(1)).strip()

    # Парсинг строк чек-листа (формат "номер | наименование | примечание")
    if checklist_text:
        for line in checklist_text.splitlines():
            parts = [p.strip() for p in line.split("|")]
            joined = " ".join(parts)
            low = joined.lower()
            val = parts[-1] if len(parts) >= 2 else ""
            if val in ("-", "—", "_", ""):
                val_clean = ""
            else:
                val_clean = val

            if ("№ зно" in low or "номер зно" in low) and val_clean:
                m_z = re.search(r"(SR\d+)", val_clean, re.I)
                out["zno"] = m_z.group(1).upper() if m_z else val_clean
            elif (re.search(r"^\s*3\s*\|", line) or ("адрес" in low and "примечани" not in low)) and val_clean:
                if not out["checklistAddress"]:
                    out["checklistAddress"] = val_clean
            elif "наименование помещения" in low and val_clean:
                out["room"] = val_clean
            elif ("маркировка планируемых" in low or re.search(r"^\s*34\s*\|", line)) and val_clean:
                out["marking"] = val_clean
            elif ("номер патч-панели" in low or re.search(r"^\s*33\s*\|", line)) and val_clean:
                out["patchPanel"] = val_clean
            elif ("метраж установки доп" in low or re.search(r"^\s*27\s*\|", line)) and val_clean:
                out["extraCableChannel"] = val_clean
            elif ("нужны ли материалы" in low or re.search(r"^\s*36\s*\|", line)) and val_clean:
                out["materialsNeeded"] = val_clean

    # Адрес из шапки фото схемы
    if scheme_text:
        m_sa = re.search(r"(?:по\s+адресу[:\s]*|дополнительный\s+офис[^\n]*\n)([^\n]{8,140})", scheme_text, re.I)
        if m_sa:
            cand = re.sub(r"\s+", " ", m_sa.group(1)).strip(" .,;")
            if re.search(r"(ул\.|пр\.|д\.|дом|г\.|с\.|калининград|курган|москва|половин)", cand, re.I):
                out["schemeAddress"] = cand

    # Сводка обследования
    obs_parts = []
    if out["marking"]:
        obs_parts.append(f"Маркировка: {out['marking']}")
    if out["patchPanel"]:
        obs_parts.append(f"ПП №{out['patchPanel']}")
    if out["zno"]:
        obs_parts.append(f"ЗнО: {out['zno']}")
    if out["room"]:
        obs_parts.append(f"Помещение: {out['room']}")
    if out["extraCableChannel"]:
        obs_parts.append(f"Доп. КК: {out['extraCableChannel']} м")
    if out["materialsNeeded"]:
        obs_parts.append(f"Материалы: {out['materialsNeeded']}")
    if docx_text and "межкроссов" in docx_text.lower():
        m_len = re.search(r"Длина\s+трассы\s+(\d+)\s*м", docx_text, re.I)
        if m_len:
            obs_parts.append(f"Трасса: {m_len.group(1)} м")
    out["obsledovanie"] = " | ".join(obs_parts)

    return out


def compact_order_text(text: str) -> str:
    if not text:
        return ""
    s = text.strip()
    # Удаляем типовую юридическую преамбулу между Публичным акционерным обществом и о нижеследующем / 1. Предмет Заказа
    s = re.sub(
        r"(?is)Публичное\s+акционерное\s+общество\s+«?Сбербанк.*?о\s+нижеследующем\s*:",
        "",
        s,
        count=1,
    )
    # Удаляем типовые подписи в конце заказа
    s = re.sub(r"(?is)\n\s*Подписи\s+сторон.*$", "", s)
    # Убираем дублирующиеся строки и длинные повторы внутри комментария
    seen = set()
    clean_lines = []
    for line in s.splitlines():
        norm = re.sub(r"\s+", " ", line).strip()
        if not norm:
            continue
        if len(norm) > 60 and norm in seen:
            continue
        seen.add(norm)
        clean_lines.append(norm)
    return "\n".join(clean_lines)[:4500]


def compact_checklist_text(text: str) -> str:
    if not text:
        return ""
    kept = []
    for line in text.splitlines():
        norm = re.sub(r"\s+", " ", line).strip()
        if not norm:
            continue
        if "|" in norm:
            parts = [p.strip() for p in norm.split("|")]
            last = parts[-1] if parts else ""
            if last in ("-", "—", "_", "", "нет", "Нет"):
                continue
        kept.append(norm)
    return "\n".join(kept)[:1800]


def parse_llm_json_safe(content: str) -> dict:
    s = content.find("{")
    e = content.rfind("}")
    clean = content[s : e + 1] if (s != -1 and e != -1 and e >= s) else (content[s:] if s != -1 else content)
    try:
        return json.loads(clean, strict=False)
    except json.JSONDecodeError:
        # Попытка восстановить оборванный на длинной строке JSON
        if s == -1:
            raise
        frag = content[s:].rstrip()
        # Пробуем закрыть незакрытую строку и объект
        candidates = [frag + '"}', frag + "}"]
        last_comma = frag.rfind(",")
        if last_comma > 0:
            candidates.append(frag[:last_comma] + "}")
        for cand in candidates:
            try:
                parsed = json.loads(cand, strict=False)
                if isinstance(parsed, dict):
                    return parsed
            except Exception:
                continue
        raise


def call_ollama_sync(system_prompt: str, user_prompt: str) -> dict:
    payload = {
        "model": PDF_AI_MODEL,
        "stream": False,
        "format": "json",
        "keep_alive": "15m",
        "options": {
            "temperature": 0.0,
            "num_predict": 1500,
            "num_ctx": 6144,
            "num_gpu": 0,
            "num_thread": OLLAMA_NUM_THREAD,
        },
        "messages": [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": user_prompt},
        ],
    }
    resp = requests.post(f"{OLLAMA_URL}/api/chat", json=payload, timeout=180)
    resp.raise_for_status()
    content = resp.json()["message"]["content"]
    return parse_llm_json_safe(content)


def build_address_check(parsed: dict, scheme_text: str) -> dict:
    order_addr = str(parsed.get("address") or "").strip()
    order_vsp = str(parsed.get("vsp") or "").strip()
    checklist_addr = str(parsed.get("checklistAddress") or "").strip()
    scheme_addr = str(parsed.get("schemeAddress") or "").strip()

    checklist_ok = compare_addresses(order_addr, order_vsp, checklist_addr) if checklist_addr else True
    scheme_ok = compare_addresses(order_addr, order_vsp, scheme_addr) if scheme_addr else True

    severity = "ok"
    messages = []
    if not checklist_ok:
        severity = "error"
        messages.append(f"Адрес в Заказе («{order_addr}») не совпадает с Чек-листом («{checklist_addr}»).")
    if scheme_addr and not scheme_ok:
        severity = "error"
        messages.append(f"Адрес в Заказе («{order_addr}») не совпадает со Схемой («{scheme_addr}»).")
    elif not scheme_addr:
        if scheme_text and len(scheme_text.strip()) > 20:
            messages.append("На фото схемы адрес не распознан — проверьте визуально во вкладке «Схема».")
        else:
            messages.append("Адрес на схеме отсутствует — сверьте план вручную.")

    return {
        "severity": severity,
        "orderAddress": order_addr,
        "checklistAddress": checklist_addr,
        "checklistMatch": checklist_ok if checklist_addr else None,
        "schemeAddress": scheme_addr,
        "schemeMatch": scheme_ok if scheme_addr else None,
        "messages": messages,
    }


def _merge_llm_into_baseline(baseline: dict, llm_data: dict) -> dict:
    merged = dict(baseline)
    for k, v in (llm_data or {}).items():
        if v not in (None, "", []):
            merged[k] = v
    # Гарантия точных детерминированных полей (LLM не перетирает точные regex-значения)
    for k in ("edoNumber", "id", "contractNumber", "dateZayavki", "deadline", "distanceCost", "amount", "inOrder"):
        if baseline.get(k) not in (None, "", 0):
            merged[k] = baseline[k]
    for k in ("obsledovanie", "marking", "patchPanel", "checklistAddress"):
        if baseline.get(k) and not merged.get(k):
            merged[k] = baseline[k]
    if merged.get("comment") and len(str(merged["comment"])) > 350:
        merged["comment"] = str(merged["comment"])[:350].rstrip()
    return merged


async def process_pdf_generator(file_bytes: bytes):
    def log_line(msg):
        return json.dumps({"type": "log", "message": msg}, ensure_ascii=False) + "\n"

    yield log_line("Открываем PDF-документ...")
    await asyncio.sleep(0.02)

    try:
        t0 = time.time()
        full_text, pages_cnt, ocr_cnt = await asyncio.to_thread(extract_pdf_text_sync, file_bytes, False)
        elapsed = round(time.time() - t0, 1)
        mode_note = f"Tesseract OCR стр.: {ocr_cnt}/{pages_cnt}" if ocr_cnt else f"текстовый слой, стр.: {pages_cnt}"
        yield log_line(f"Текст извлечён за {elapsed} сек. ({mode_note}, символов: {len(full_text)})")
        await asyncio.sleep(0.02)
    except Exception as e:
        yield json.dumps({"type": "error", "message": f"Ошибка чтения PDF: {str(e)}"}, ensure_ascii=False) + "\n"
        return

    baseline = extract_deterministic_fields(full_text, "", "", "", "", "")
    compact_text = compact_order_text(full_text)

    yield log_line(f"Отправляем сжатый текст ({len(compact_text)} симв.) в локальную Ollama ({PDF_AI_MODEL})...")
    await asyncio.sleep(0.02)

    try:
        t_llm = time.time()
        llm_data = await asyncio.to_thread(
            call_ollama_sync,
            ORDER_SYSTEM_PROMPT,
            f"Текст заказа:\n\n{compact_text}",
        )
        yield log_line(f"Нейросеть обработала данные за {round(time.time() - t_llm, 1)} сек.")
        merged = _merge_llm_into_baseline(baseline, llm_data)
        merged["_extractedText"] = full_text.strip()[:12000]
        yield json.dumps({"type": "result", "data": merged}, ensure_ascii=False) + "\n"
    except requests.exceptions.RequestException as e:
        yield log_line(f"⚠️ Ollama недоступна ({e}), возвращаем точные поля без LLM...")
        baseline["_extractedText"] = full_text.strip()[:12000]
        yield json.dumps({"type": "result", "data": baseline}, ensure_ascii=False) + "\n"
    except (json.JSONDecodeError, ValueError, KeyError) as e:
        yield log_line(f"⚠️ Ошибка формата ответа модели ({e}), возвращаем данные базового разбора...")
        baseline["_extractedText"] = full_text.strip()[:12000]
        yield json.dumps({"type": "result", "data": baseline}, ensure_ascii=False) + "\n"


async def process_archive_generator(zip_bytes: bytes, archive_name: str):
    def log_line(msg):
        return json.dumps({"type": "log", "message": msg}, ensure_ascii=False) + "\n"

    yield log_line(f"Распаковываем архив {archive_name}...")
    await asyncio.sleep(0.02)

    order_files = []
    checklist_files = []
    scheme_files = []
    tz_files = []
    edo_number = ""

    try:
        zf = zipfile.ZipFile(io.BytesIO(zip_bytes), "r")
    except Exception as e:
        yield json.dumps({"type": "error", "message": f"Не удалось открыть ZIP: {str(e)}"}, ensure_ascii=False) + "\n"
        return

    try:
        infos = zf.infolist()
        if len(infos) > MAX_ARCHIVE_FILES:
            yield json.dumps({"type": "error", "message": f"Слишком много файлов в архиве (> {MAX_ARCHIVE_FILES})"}, ensure_ascii=False) + "\n"
            return

        total_size = 0
        for info in infos:
            if info.is_dir():
                clean_dir = decode_zip_filename(info).strip("/\\")
                if clean_dir and re.match(r"^\d{6,12}$", os.path.basename(clean_dir)) and not edo_number:
                    edo_number = os.path.basename(clean_dir)
                continue
            total_size += info.file_size
            if total_size > MAX_ARCHIVE_UNCOMPRESSED_BYTES:
                yield json.dumps({"type": "error", "message": "Превышен лимит размера распакованного архива (100 МБ)"}, ensure_ascii=False) + "\n"
                return

            name = decode_zip_filename(info)
            norm = name.replace("\\", "/").lstrip("/")
            if ".." in norm.split("/"):
                continue
            parts = [p for p in norm.split("/") if p]
            if len(parts) >= 2 and re.match(r"^\d{6,12}$", parts[0]) and not edo_number:
                edo_number = parts[0]

            raw = zf.read(info)
            cat = classify_archive_file(os.path.basename(norm))
            entry = {"name": os.path.basename(norm), "bytes": raw, "cat": cat}
            if cat == "order_pdf":
                order_files.append(entry)
            elif cat == "checklist":
                checklist_files.append(entry)
            elif cat == "scheme":
                scheme_files.append(entry)
            elif cat == "tz":
                tz_files.append(entry)
    finally:
        zf.close()

    if edo_number:
        yield log_line(f"Найден № ЭДО из папки архива: {edo_number}")

    order_text = ""
    order_filename = order_files[0]["name"] if order_files else ""
    checklist_text = ""
    docx_text = ""
    scheme_text = ""

    for f in order_files:
        if f["name"].lower().endswith(".pdf"):
            t0 = time.time()
            txt, pages_cnt, ocr_cnt = await asyncio.to_thread(extract_pdf_text_sync, f["bytes"], False)
            order_text += ("\n\n" + txt)
            yield log_line(f"Заказ {f['name']} ({pages_cnt} стр., Tesseract OCR: {ocr_cnt}) обработан за {round(time.time() - t0, 1)} сек.")

    for f in checklist_files:
        t0 = time.time()
        low = f["name"].lower()
        if low.endswith(".pdf"):
            txt, _, _ = await asyncio.to_thread(extract_pdf_text_sync, f["bytes"], True)
            checklist_text += ("\n\n" + txt)
        elif low.endswith(".docx"):
            txt = await asyncio.to_thread(extract_docx_text_sync, f["bytes"])
            checklist_text += ("\n\n" + txt)
        yield log_line(f"Чек-лист {f['name']} прочитан за {round(time.time() - t0, 1)} сек.")

    for f in tz_files:
        t0 = time.time()
        low = f["name"].lower()
        if low.endswith(".docx"):
            txt = await asyncio.to_thread(extract_docx_text_sync, f["bytes"])
            docx_text += (f"\n\n[{f['name']}]\n" + txt)
        elif low.endswith(".pdf"):
            txt, _, _ = await asyncio.to_thread(extract_pdf_text_sync, f["bytes"], False)
            docx_text += (f"\n\n[{f['name']}]\n" + txt)
        yield log_line(f"Документ {f['name']} прочитан за {round(time.time() - t0, 1)} сек.")

    for f in scheme_files[:1]:
        t0 = time.time()
        scheme_text = await asyncio.to_thread(extract_scheme_header_sync, f["bytes"])
        yield log_line(f"Шапка схемы {f['name']} проверена за {round(time.time() - t0, 1)} сек.")

    baseline = extract_deterministic_fields(
        order_text.strip(),
        checklist_text.strip(),
        docx_text.strip(),
        scheme_text.strip(),
        edo_number,
        order_filename,
    )

    c_order = compact_order_text(order_text)
    c_check = compact_checklist_text(checklist_text)
    c_docx = re.sub(r"\n{2,}", "\n", docx_text.strip())[:1800]
    c_scheme = scheme_text.strip()[:500]

    combined_prompt = (
        f"ЭДО из папки: {edo_number or 'не указан'}\n\n"
        f"=== ЗАКАЗ ===\n{c_order}\n\n"
        f"=== ЧЕК-ЛИСТ (заполненные строки) ===\n{c_check}\n\n"
        f"=== ТЗ / АКТЫ ===\n{c_docx}\n\n"
        f"=== ШАПКА СХЕМЫ ===\n{c_scheme}"
    )

    warnings = []
    merged = dict(baseline)
    yield log_line(f"Анализ комплекта через Ollama ({PDF_AI_MODEL}, {len(combined_prompt)} симв.)...")
    await asyncio.sleep(0.02)

    try:
        t_llm = time.time()
        llm_data = await asyncio.to_thread(call_ollama_sync, ORDER_SYSTEM_PROMPT, combined_prompt)
        yield log_line(f"Ollama завершила анализ за {round(time.time() - t_llm, 1)} сек.")
        merged = _merge_llm_into_baseline(baseline, llm_data)
    except requests.exceptions.RequestException as e:
        warnings.append(f"Ollama недоступна ({str(e)}); использован базовый разбор текста.")
        yield log_line(f"⚠️ Ollama недоступна ({e}) — применены данные базового разбора.")
    except (json.JSONDecodeError, ValueError, KeyError) as e:
        warnings.append(f"Ошибка формата ответа модели ({str(e)}); использован базовый разбор текста.")
        yield log_line(f"⚠️ Ошибка формата ответа модели ({e}) — применены данные базового разбора.")

    address_check = build_address_check(merged, scheme_text)
    if address_check["severity"] == "error":
        yield log_line("❗ ВНИМАНИЕ: Обнаружено расхождение адресов между документами!")
    else:
        yield log_line("Готово: данные и вложения подготовлены к проверке оператором.")

    result_payload = {
        "parsed": merged,
        "addressCheck": address_check,
        "warnings": warnings,
        "extractedText": {
            "order": order_text.strip()[:12000],
            "checklist": checklist_text.strip()[:8000],
            "tz": docx_text.strip()[:8000],
            "scheme": scheme_text.strip()[:2000],
        },
    }
    yield json.dumps({"type": "result", "data": result_payload}, ensure_ascii=False) + "\n"


@app.post("/parse")
async def parse_pdf(file: UploadFile = File(...)):
    file_bytes = await file.read()
    return StreamingResponse(process_pdf_generator(file_bytes), media_type="application/x-ndjson")


@app.post("/parse-archive")
async def parse_archive(file: UploadFile = File(...)):
    zip_bytes = await file.read()
    return StreamingResponse(
        process_archive_generator(zip_bytes, file.filename or "archive.zip"),
        media_type="application/x-ndjson",
    )

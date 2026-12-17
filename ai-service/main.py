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
import numpy as np
from PIL import Image, ImageOps
from docx import Document as DocxDocument
from rapidocr_onnxruntime import RapidOCR
from fastapi import FastAPI, UploadFile, File
from fastapi.responses import StreamingResponse

app = FastAPI()

print("[AI-SERVICE] Инициализация RapidOCR (CPU ONNX)...", flush=True)
ocr_engine = RapidOCR()
print("[AI-SERVICE] RapidOCR готов к работе!", flush=True)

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
Исправляй мелкие оптические опечатки OCR в русских словах (например 'Надсжда' -> 'Надежда').

Поля JSON:
- "id": Номер заказа после "ЗАКАЗ №" / "ЗАКАЗ НА ВЫПОЛНЕНИЕ РАБОТ №" (например "СЗБ-3319-78", "УБ-6522-43", "ЦА-7923-45").
- "dateZayavki": Дата заказа сверху в формате YYYY-MM-DD.
- "contractNumber": Номер рамочного/генерального договора/соглашения из шапки (обычно вида 5000...). Пустая строка если нет.
- "vsp": Номер ВСП после "ВСП №" (например "8626/01881", только номер). Если указан объект вида "9900/ адм", верни его.
- "address": Полный адрес объекта после "по адресу". Убери лишние слова "Этаж:", "Помещение:", "клиентский зал", если это не часть улицы/дома.
- "region": Населённый пункт (например "Калининград", "Курган", "Москва", "Половинное").
- "workType": Краткий состав работ (например "Монтаж нового порта СКС кат. 5e: 1 шт." или "Создание новой СКС, 6 оптических портов LC").
- "inOrder": Общее количество портов к монтажу (ТОЛЬКО целое число).
- "amount": Итоговая стоимость с учетом НДС (ТОЛЬКО число, без пробелов и рублей).
- "distanceCost": Стоимость удалённости в рублях из строки "Коэффициент удаленности" (ТОЛЬКО число, 0 если 0).
- "workDays": Срок выполнения работ в рабочих днях (целое число, если указан).
- "manager": Куратор / контакт Заказчика (ФИО и телефон).
- "contact": Сопровождающий на объекте / контакт СБС (ФИО и телефон).
- "comment": Краткая суть комментария/ТЗ (удали шаблонные подписи и повторяющиеся абзацы, сохрани номер прибора/СЦН/проект #CCM2027/#ТСО# и важные требования).
- "marking": Маркировка планируемых к установке портов из чек-листа (строка 34) или пусто.
- "patchPanel": Номер патч-панели со свободными портами (строка 33 чек-листа) или пусто.
- "checklistAddress": Адрес объекта из чек-листа или ТЗ/Акта, если есть.
- "schemeAddress": Адрес объекта, если он явно виден на шапке фото схемы, иначе "".
- "obsledovanie": Краткая техническая сводка из чек-листа и ТЗ в одну строку (ЗнО, помещение, маркировка, № ПП, доп. кабель-канал, материалы).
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
    # Проверка на зашкаливающее число мусорных символов ASCII/управляющих
    weird = sum(1 for ch in stripped if ord(ch) < 32 or ch in "\x7f")
    if weird / max(1, len(stripped)) > 0.03:
        return False
    return True


def ocr_numpy_image(img_array: np.ndarray, group_rows: bool = False) -> str:
    result, _ = ocr_engine(img_array)
    if not result:
        return ""
    if not group_rows:
        return "\n".join(str(item[1]).strip() for item in result if len(item) >= 2 and str(item[1]).strip())

    boxes = []
    heights = []
    for item in result:
        if len(item) < 2:
            continue
        pts, txt = item[0], str(item[1]).strip()
        if not txt:
            continue
        xs = [p[0] for p in pts]
        ys = [p[1] for p in pts]
        h = max(ys) - min(ys)
        heights.append(h)
        boxes.append({
            "x_min": min(xs),
            "y_mid": (min(ys) + max(ys)) / 2.0,
            "text": txt,
        })

    if not boxes:
        return ""

    heights.sort()
    median_h = heights[len(heights) // 2] if heights else 20.0
    tol = max(12.0, median_h * 0.58)

    boxes.sort(key=lambda b: (b["y_mid"], b["x_min"]))
    rows = []
    current_row = [boxes[0]]
    row_y = boxes[0]["y_mid"]

    for b in boxes[1:]:
        if abs(b["y_mid"] - row_y) <= tol:
            current_row.append(b)
            row_y = sum(x["y_mid"] for x in current_row) / len(current_row)
        else:
            current_row.sort(key=lambda x: x["x_min"])
            rows.append(" | ".join(x["text"] for x in current_row))
            current_row = [b]
            row_y = b["y_mid"]

    if current_row:
        current_row.sort(key=lambda x: x["x_min"])
        rows.append(" | ".join(x["text"] for x in current_row))

    return "\n".join(rows)


def extract_pdf_text_sync(file_bytes: bytes, group_rows: bool = False):
    doc = fitz.open(stream=file_bytes, filetype="pdf")
    num_pages = len(doc)
    texts = []
    used_ocr = 0
    mat = fitz.Matrix(2.2, 2.2)

    try:
        for idx, page in enumerate(doc):
            raw_text = (page.get_text("text") or "").strip()
            # Для чек-листов (group_rows=True) всегда делаем RapidOCR по координатам ячеек,
            # т.к. заголовок PDF может быть читаемым, а строки таблицы — в битой кодировке шрифта
            if not group_rows and is_text_readable(raw_text):
                texts.append(raw_text)
                continue

            pix = page.get_pixmap(matrix=mat, colorspace=fitz.csGRAY)
            img_array = np.frombuffer(pix.samples, dtype=np.uint8).reshape(pix.height, pix.width)
            page_ocr = ocr_numpy_image(img_array, group_rows=group_rows)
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
        crop_h = max(1, int(h * 0.38))
        header = img.crop((0, 0, w, crop_h))
        arr = np.array(header)
        return ocr_numpy_image(arr, group_rows=True)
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
    # Выделяем ключевые слова улицы/населённого пункта
    clean = re.sub(r"(?i)\b(объект|всп|до|по адресу|адрес|этаж|помещение|клиентский зал|комната|область|обл|город|г|ул|улица|пр|проспект|пер|переулок|с|село|пос|пгт)\b", " ", s)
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
    # Если ни одного общего значимого слова улицы/города нет, но в обоих есть текст — конфликт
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
    m_cn = re.search(r"(?:договор[уа]?|соглашени[яю]|системе|рам[а-я]+)\s*№?\s*(5000\d{7})", ot, re.I)
    if not m_cn:
        m_cn = re.search(r"\b(5000\d{7})\b", ot)
    if m_cn:
        out["contractNumber"] = m_cn.group(1)

    # Дата заказа
    header_slice = ot[:700]
    m_dt = re.search(r"от\s+([«\"]?\d{1,2}[»\"]?\s+(?:[а-яё]+\s+)?\d{4}|\d{1,2}\.\d{1,2}\.\d{4})", header_slice, re.I)
    if m_dt:
        out["dateZayavki"] = parse_ru_date(m_dt.group(1))
    else:
        out["dateZayavki"] = parse_ru_date(header_slice)

    # Срок рабочих дней
    m_wd = re.search(r"(\d{1,3})\s+рабочих\s+дн", ot, re.I)
    if m_wd:
        wd = int(m_wd.group(1))
        out["workDays"] = wd
        if out["dateZayavki"]:
            out["deadline"] = add_business_days(out["dateZayavki"], wd)

    # ВСП
    m_vsp = re.search(r"ВСП\s*№\s*([\d/]{3,})", ot, re.I)
    if m_vsp:
        out["vsp"] = m_vsp.group(1).strip()
    elif docx_text:
        m_adm = re.search(r"\b(\d{4}\s*/\s*адм)\b", docx_text, re.I)
        if m_adm:
            out["vsp"] = re.sub(r"\s+", " ", m_adm.group(1)).strip()

    # Адрес в заказе
    m_addr = re.search(r"(?:по\s+адресу[:\s]*|расположенном\s+по\s+адресу[:\s]*)\n?\s*([^\n]{8,220})", ot, re.I)
    if m_addr:
        raw_addr = re.split(r"(?i)\b(?:состав\s+работ|2\.\s*обязанности|этаж:|помещение:)", m_addr.group(1))[0]
        raw_addr = re.sub(r"\s+", " ", raw_addr).strip(" .,;")
        out["address"] = raw_addr
        m_city = re.search(r"(?:^|,\s*)(?:г\.|с\.|пос\.|пгт\.|р\.п\.)\s*([А-ЯЁА-ЯA-Zа-яё\-]+(?:\s+[А-ЯЁа-яё\-]+)?)", raw_addr)
        if m_city:
            out["region"] = m_city.group(1).strip(" ,")

    # Итого с учетом НДС
    m_amt = re.search(r"с\s+учетом\s+НДС(?:\s+составляет)?[:\s]*([\d\s\u00a0]+)(?:[.,]\d{2})?\s*(?:\(|руб)", ot, re.I)
    if m_amt:
        digits = re.sub(r"\D", "", m_amt.group(1))
        if digits:
            out["amount"] = int(digits)

    # Удаленность (стоимость)
    m_dist = re.search(r"Коэффициент\s+удаленности[^\n]*?\(([\d\s.,]+)\s*руб", ot, re.I)
    if m_dist:
        val = float(re.sub(r"\s+", "", m_dist.group(1)).replace(",", "."))
        out["distanceCost"] = round(val)

    # Количество портов
    m_ports = re.search(r"(?:Монтаж[^:\n]*:\s*|в\s+объеме\s+|всего\s+число\s+портов[^0-9]*)(\d{1,4})\s*(?:шт|оптическ|порт)", ot, re.I)
    if m_ports:
        out["inOrder"] = int(m_ports.group(1))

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
            elif re.search(r"^\s*3\s*\|", line) or ("адрес" in low and "примечани" not in low):
                if val_clean and not out["checklistAddress"]:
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
            if re.search(r"(ул\.|пр\.|д\.|дом|г\.|калининград|курган|москва)", cand, re.I):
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


def call_ollama_sync(system_prompt: str, user_prompt: str) -> dict:
    payload = {
        "model": PDF_AI_MODEL,
        "stream": False,
        "format": "json",
        "keep_alive": "15m",
        "options": {
            "temperature": 0.0,
            "num_predict": 800,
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
    s = content.find("{")
    e = content.rfind("}")
    clean_json = content[s : e + 1] if (s != -1 and e != -1 and e >= s) else content
    return json.loads(clean_json, strict=False)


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


async def process_pdf_generator(file_bytes: bytes):
    def log_line(msg):
        return json.dumps({"type": "log", "message": msg}, ensure_ascii=False) + "\n"

    yield log_line("Открываем PDF-документ...")
    await asyncio.sleep(0.02)

    try:
        t0 = time.time()
        full_text, pages_cnt, ocr_cnt = await asyncio.to_thread(extract_pdf_text_sync, file_bytes, False)
        elapsed = round(time.time() - t0, 1)
        mode_note = f"RapidOCR стр.: {ocr_cnt}/{pages_cnt}" if ocr_cnt else f"текстовый слой, стр.: {pages_cnt}"
        yield log_line(f"Текст извлечён за {elapsed} сек. ({mode_note}, символов: {len(full_text)})")
        await asyncio.sleep(0.02)
    except Exception as e:
        yield json.dumps({"type": "error", "message": f"Ошибка чтения PDF: {str(e)}"}, ensure_ascii=False) + "\n"
        return

    baseline = extract_deterministic_fields(full_text, "", "", "", "", "")

    yield log_line(f"Отправляем текст в локальную Ollama ({PDF_AI_MODEL})...")
    await asyncio.sleep(0.02)

    try:
        t_llm = time.time()
        llm_data = await asyncio.to_thread(
            call_ollama_sync,
            ORDER_SYSTEM_PROMPT,
            f"Текст заказа:\n\n{full_text[:12000]}",
        )
        yield log_line(f"Нейросеть обработала данные за {round(time.time() - t_llm, 1)} сек.")
        merged = dict(baseline)
        for k, v in (llm_data or {}).items():
            if v not in (None, "", []):
                merged[k] = v
        # Гарантия точных детерминированных полей
        for k in ("id", "contractNumber", "dateZayavki", "deadline", "distanceCost"):
            if baseline.get(k):
                merged[k] = baseline[k]
        yield json.dumps({"type": "result", "data": merged}, ensure_ascii=False) + "\n"
    except Exception as e:
        yield log_line(f"Ollama недоступна/таймаут ({e}), возвращаем точные поля без LLM...")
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
            yield log_line(f"Заказ {f['name']} ({pages_cnt} стр., RapidOCR: {ocr_cnt}) обработан за {round(time.time() - t0, 1)} сек.")

    for f in checklist_files:
        t0 = time.time()
        low = f["name"].lower()
        if low.endswith(".pdf"):
            txt, pages_cnt, _ = await asyncio.to_thread(extract_pdf_text_sync, f["bytes"], True)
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

    combined_prompt = (
        f"ЭДО из папки: {edo_number or 'не указан'}\n\n"
        f"=== ЗАКАЗ ===\n{order_text[:9000]}\n\n"
        f"=== ЧЕК-ЛИСТ ===\n{checklist_text[:4500]}\n\n"
        f"=== ТЗ / АКТЫ ===\n{docx_text[:3000]}\n\n"
        f"=== ШАПКА СХЕМЫ ===\n{scheme_text[:800]}"
    )

    warnings = []
    merged = dict(baseline)
    yield log_line(f"Анализ комплекта документов через Ollama ({PDF_AI_MODEL})...")
    await asyncio.sleep(0.02)

    try:
        t_llm = time.time()
        llm_data = await asyncio.to_thread(call_ollama_sync, ORDER_SYSTEM_PROMPT, combined_prompt)
        yield log_line(f"Ollama завершила анализ за {round(time.time() - t_llm, 1)} сек.")
        for k, v in (llm_data or {}).items():
            if v not in (None, "", []):
                merged[k] = v
        # Точные поля из regex/таблиц не даём перезаписать галлюцинациями
        for k in ("edoNumber", "id", "contractNumber", "dateZayavki", "deadline", "distanceCost"):
            if baseline.get(k):
                merged[k] = baseline[k]
        if baseline.get("obsledovanie") and not merged.get("obsledovanie"):
            merged["obsledovanie"] = baseline["obsledovanie"]
        if baseline.get("marking") and not merged.get("marking"):
            merged["marking"] = baseline["marking"]
        if baseline.get("checklistAddress") and not merged.get("checklistAddress"):
            merged["checklistAddress"] = baseline["checklistAddress"]
    except Exception as e:
        warnings.append(f"Ollama не ответила ({str(e)}); использован базовый разбор текста.")
        yield log_line(f"⚠️ Ollama недоступна ({e}) — применены данные базового разбора.")

    address_check = build_address_check(merged, scheme_text)
    if address_check["severity"] == "error":
        yield log_line("❗ ВНИМАНИЕ: Обнаружено расхождение адресов между документами!")
    else:
        yield log_line("Готово: данные и вложения подготовлены к проверке оператором.")

    result_payload = {
        "parsed": merged,
        "addressCheck": address_check,
        "warnings": warnings,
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

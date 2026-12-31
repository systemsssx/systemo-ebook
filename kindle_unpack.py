#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
kindle_unpack.py — 零依赖纯标准库 Kindle (AZW3 / KF8 / MOBI / Combo-MOBI / PalmDOC) 解包器

设计原则：
  1. 仅使用 Python 标准库（html, os, re, struct），完全兼容 Python 3.8–3.14 及
     EasyPub 打包态 PyInstaller 冻结解释器（easypub-backend.exe），无需 Calibre 或 pip 依赖。
  2. 完整支持：
     - PalmDB 容器解析（BOOKMOBI / TEXtREAd）
     - DRM 加密显式检测并给出友好中文提示
     - 压缩算法：无压缩 (1)、PalmDOC LZ77 (2)、HuffCDIC (17480) + 尾部附加字节剔除
     - 双格式 Combo MOBI6+KF8 自动升级至 KF8（同时保留主资源区偏移与元数据兜底）
     - KF8 (AZW3)：FDST 流表 + SKEL/FRAG 骨架拼装 + INDX/CNCX NCX 精准锚点注入
     - MOBI6/MOBI7：INDX NCX 优先 + <a filepos> 兜底目录提取 + <mbp:pagebreak> 分节
     - 原书高清封面字节提取（EXTH 201 cover_offset / 202 thumbnail_offset）
  3. 输出统一结构给 epub_to_txt.py，复用同一套 BlockExtractor 清洗、去噪、分章与 TXT 输出管线。
"""

from __future__ import annotations

import html as html_lib
import os
import re
import struct
from typing import Any


class KindleUnpackError(Exception):
    """Kindle 文件解析错误。"""


class KindleDRMError(KindleUnpackError):
    """检测到 Kindle DRM 加密保护。"""


_MOBI_LANG_MAP = {
    1: 'ar', 2: 'bg', 3: 'ca', 4: 'zh', 5: 'cs', 6: 'da', 7: 'de', 8: 'el',
    9: 'en', 10: 'es', 11: 'fi', 12: 'fr', 13: 'he', 14: 'hu', 15: 'is',
    16: 'it', 17: 'ja', 18: 'ko', 19: 'nl', 20: 'no', 21: 'pl', 22: 'pt',
    25: 'ru', 29: 'sv', 30: 'th', 31: 'tr', 34: 'uk', 42: 'vi',
}

_EXTH_STRING_MULTI = {100: 'authors', 105: 'subjects', 524: 'languages'}
_EXTH_STRING_SINGLE = {101: 'publisher', 103: 'description', 104: 'isbn', 503: 'title'}
_EXTH_UINT_SINGLE = {121: 'boundary', 201: 'cover_offset', 202: 'thumbnail_offset'}

_MBP_PAGEBREAK_RE = re.compile(rb'<\s*(?:mbp:)?pagebreak\b[^>]*>', re.I)
_FILEPOS_LINK_RE = re.compile(
    rb'<a\b[^>]*?\bfilepos\s*=\s*["\']?(\d+)["\']?[^>]*>(.*?)</a>',
    re.I | re.S,
)
_REF_TOC_RE = re.compile(
    rb'<reference\b[^>]*?\btype\s*=\s*["\']?toc["\']?[^>]*?\bfilepos\s*=\s*["\']?(\d+)["\']?[^>]*>'
    rb'|<reference\b[^>]*?\bfilepos\s*=\s*["\']?(\d+)["\']?[^>]*?\btype\s*=\s*["\']?toc["\']?[^>]*>',
    re.I,
)
_KINDLE_POS_LINK_RE = re.compile(rb'href\s*=\s*["\']?kindle:pos:', re.I)
_HTML_TAG_STRIP_RE = re.compile(r'<[^>]+>')
_TOC_NOISE_LABEL_RE = re.compile(
    r'^(?:封面|封底|目录|總目錄|总目录|扉页|版权|版权页|上一页|下一页|返回目录|'
    r'cover|contents|table\s+of\s+contents|toc|title\s*page|copyright)$',
    re.I,
)
_CJK_RE = re.compile(r'[\u4e00-\u9fff]')


def is_kindle_file(file_path: str) -> bool:
    """按文件头魔数（偏移 60 的 BOOKMOBI / TEXtREAd）快速判断是否为 Kindle PalmDB 文件。"""
    try:
        with open(file_path, 'rb') as f:
            head = f.read(78)
        if len(head) < 68:
            return False
        magic = head[60:68]
        return magic in (b'BOOKMOBI', b'TEXtREAd')
    except Exception:
        return False


def _u8(buf: bytes, off: int) -> int:
    return buf[off] if 0 <= off < len(buf) else 0


def _u16(buf: bytes, off: int) -> int:
    if off < 0 or off + 2 > len(buf):
        return 0
    return struct.unpack_from('>H', buf, off)[0]


def _u32(buf: bytes, off: int) -> int:
    if off < 0 or off + 4 > len(buf):
        return 0
    return struct.unpack_from('>I', buf, off)[0]


def _count_bits(x: int) -> int:
    return bin(x & 0xFFFFFFFF).count('1')


def _count_unset_end(mask: int) -> int:
    if mask <= 0:
        return 0
    c = 0
    while (mask & 1) == 0:
        mask >>= 1
        c += 1
    return c


def _read_varlen(buf: bytes, pos: int) -> tuple[int, int]:
    """正向读取大端 7-bit 变长整数（最高位为 1 表示结束）。"""
    val = 0
    length = 0
    end = min(len(buf), pos + 4)
    while pos < end:
        b = buf[pos]
        pos += 1
        length += 1
        val = (val << 7) | (b & 0x7F)
        if b & 0x80:
            break
    return val, length


def _read_varlen_from_end(buf: bytes) -> int:
    """逆向读取末尾变长整数（最高位为 1 表示起点）。"""
    val = 0
    for b in buf[-4:]:
        if b & 0x80:
            val = 0
        val = (val << 7) | (b & 0x7F)
    return val


def _decode_bytes(raw: bytes, encoding_code: int = 65001) -> str:
    """智能解码 Kindle 文本字节：优先 UTF-8，同时兼容错标为 1252 的中文 UTF-8/GB18030 盗版 MOBI。"""
    if not raw:
        return ''
    if encoding_code == 65001:
        try:
            return raw.decode('utf-8')
        except UnicodeDecodeError:
            return raw.decode('utf-8', errors='replace')
    # encoding_code == 1252 或其他：先探测是否实际为合法 UTF-8 中文
    try:
        utf8_s = raw.decode('utf-8')
        if _CJK_RE.search(utf8_s):
            return utf8_s
    except UnicodeDecodeError:
        pass
    # 再探测是否为 GB18030 中文（大量含高字节且无法作为 UTF-8 解码时）
    high_bytes = sum(1 for b in raw[:4096] if b >= 0x80)
    if high_bytes >= 12:
        try:
            gb_s = raw.decode('gb18030')
            if len(_CJK_RE.findall(gb_s[:2000])) >= 4:
                return gb_s
        except UnicodeDecodeError:
            pass
    try:
        return raw.decode('cp1252', errors='replace')
    except Exception:
        return raw.decode('utf-8', errors='replace')


def _strip_trailing(data: bytes, trailing_flags: int) -> bytes:
    """剔除 MOBI/KF8 文本记录末尾的多余附加字节与多字节 UTF-8 重叠标记。"""
    if not data or trailing_flags == 0:
        return data
    view = data
    num_extra = _count_bits(trailing_flags >> 1)
    for _ in range(num_extra):
        if not view:
            break
        size = _read_varlen_from_end(view)
        if 0 < size <= len(view):
            view = view[:-size]
        else:
            break
    if (trailing_flags & 1) and view:
        overlap = (view[-1] & 0x03) + 1
        if 0 < overlap <= len(view):
            view = view[:-overlap]
    return view


def _decompress_palmdoc(data: bytes) -> bytes:
    """标准 PalmDOC LZ77 解压（compression == 2）。"""
    out = bytearray()
    n = len(data)
    i = 0
    while i < n:
        b = data[i]
        i += 1
        if b == 0:
            out.append(0)
        elif b <= 8:
            end = min(n, i + b)
            out.extend(data[i:end])
            i = end
        elif b <= 0x7F:
            out.append(b)
        elif b <= 0xBF:
            if i >= n:
                break
            b2 = data[i]
            i += 1
            pair = (b << 8) | b2
            dist = (pair & 0x3FFF) >> 3
            length = (pair & 0x07) + 3
            if dist <= 0 or dist > len(out):
                continue
            for _ in range(length):
                out.append(out[-dist])
        else:
            out.append(0x20)
            out.append(b ^ 0x80)
    return bytes(out)


def _build_huffcdic(load_record, huff_idx: int, num_huff: int):
    """构建 HuffCDIC 解压函数（compression == 17480）。"""
    huff = load_record(huff_idx)
    if len(huff) < 24 or huff[:4] != b'HUFF':
        raise KindleUnpackError('无效的 HUFF 压缩字典记录')
    off1 = _u32(huff, 8)
    off2 = _u32(huff, 12)
    if off1 + 256 * 4 > len(huff) or off2 + 32 * 8 > len(huff):
        raise KindleUnpackError('HUFF 记录偏移越界')

    table1: list[tuple[bool, int, int]] = []
    for i in range(256):
        v = _u32(huff, off1 + i * 4)
        table1.append((bool(v & 0x80), v & 0x1F, v >> 8))

    table2: list[tuple[int, int] | None] = [None]
    for i in range(32):
        min_code = _u32(huff, off2 + i * 8)
        max_code = _u32(huff, off2 + i * 8 + 4)
        table2.append((min_code, max_code))

    dictionary: list[list[Any]] = []
    for i in range(1, num_huff):
        rec = load_record(huff_idx + i)
        if len(rec) < 16 or rec[:4] != b'CDIC':
            raise KindleUnpackError(f'无效的 CDIC 字典记录 #{i}')
        hdr_len = _u32(rec, 4)
        num_entries = _u32(rec, 8)
        code_length = _u32(rec, 12)
        n_this = min(1 << code_length, max(0, num_entries - len(dictionary)))
        body = rec[hdr_len:]
        for j in range(n_this):
            off = _u16(body, j * 2)
            x = _u16(body, off)
            length = x & 0x7FFF
            decompressed = bool(x & 0x8000)
            val = body[off + 2: off + 2 + length]
            dictionary.append([val, decompressed])

    def _read32(buf: bytes, bit_pos: int) -> int:
        start_b = bit_pos >> 3
        end_bit = bit_pos + 32
        end_b = end_bit >> 3
        acc = 0
        blen = len(buf)
        for bi in range(start_b, end_b + 1):
            acc = (acc << 8) | (buf[bi] if bi < blen else 0)
        shift = 8 - (end_bit & 7)
        return (acc >> shift) & 0xFFFFFFFF

    def decompress(raw: bytes, depth: int = 0) -> bytes:
        if depth > 40:
            raise KindleUnpackError('HuffCDIC 解压递归深度超限')
        out = bytearray()
        bit_len = len(raw) * 8
        pos = 0
        dict_len = len(dictionary)
        while pos < bit_len:
            bits = _read32(raw, pos)
            found, code_len, val = table1[bits >> 24]
            if not found:
                while code_len < 32 and (bits >> (32 - code_len)) < table2[code_len][0]:
                    code_len += 1
                if code_len < 1 or code_len > 32 or table2[code_len] is None:
                    break
                val = table2[code_len][1]
            if code_len <= 0:
                break
            pos += code_len
            if pos > bit_len:
                break
            code = val - (bits >> (32 - code_len))
            if code < 0 or code >= dict_len:
                break
            entry = dictionary[code]
            piece, is_done = entry[0], entry[1]
            if not is_done:
                piece = decompress(piece, depth + 1)
                entry[0] = piece
                entry[1] = True
            out.extend(piece)
        return bytes(out)

    return decompress


def _parse_exth(buf: bytes, encoding_code: int) -> dict[str, Any]:
    res: dict[str, Any] = {}
    if len(buf) < 12 or buf[:4] != b'EXTH':
        return res
    count = _u32(buf, 8)
    off = 12
    blen = len(buf)
    for _ in range(count):
        if off + 8 > blen:
            break
        rec_type = _u32(buf, off)
        rec_len = _u32(buf, off + 4)
        if rec_len < 8 or off + rec_len > blen:
            break
        payload = buf[off + 8: off + rec_len]
        if rec_type in _EXTH_UINT_SINGLE:
            key = _EXTH_UINT_SINGLE[rec_type]
            if len(payload) == 4:
                res[key] = _u32(payload, 0)
            elif len(payload) == 2:
                res[key] = _u16(payload, 0)
            elif len(payload) == 1:
                res[key] = payload[0]
        elif rec_type in _EXTH_STRING_SINGLE:
            key = _EXTH_STRING_SINGLE[rec_type]
            txt = html_lib.unescape(_decode_bytes(payload, encoding_code)).strip()
            if txt:
                res[key] = txt
        elif rec_type in _EXTH_STRING_MULTI:
            key = _EXTH_STRING_MULTI[rec_type]
            txt = html_lib.unescape(_decode_bytes(payload, encoding_code)).strip()
            if txt:
                res.setdefault(key, []).append(txt)
        off += rec_len
    return res


def _parse_headers(rec: bytes) -> dict[str, Any]:
    if len(rec) < 32:
        raise KindleUnpackError('MOBI 头记录长度不足')
    palmdoc = {
        'compression': _u16(rec, 0),
        'num_text_records': _u16(rec, 8),
        'record_size': _u16(rec, 10),
        'encryption': _u16(rec, 12),
    }
    if palmdoc['encryption'] != 0:
        raise KindleDRMError('该 Kindle 电子书带有 DRM 加密保护，无法直接拆解重排，请改选其他版本')
    if rec[16:20] != b'MOBI':
        raise KindleUnpackError('缺少 MOBI 头部标识')

    mobi_len = _u32(rec, 20)
    encoding = _u32(rec, 28) or 65001
    version = _u32(rec, 36)
    title_off = _u32(rec, 84)
    title_len = _u32(rec, 88)
    raw_title = rec[title_off: title_off + title_len] if (title_off > 0 and title_off + title_len <= len(rec)) else b''
    locale_lang = _u8(rec, 95) if len(rec) >= 96 else 0
    resource_start = _u32(rec, 108) if len(rec) >= 112 else 0xFFFFFFFF
    huffcdic = _u32(rec, 112) if len(rec) >= 116 else 0xFFFFFFFF
    num_huffcdic = _u32(rec, 116) if len(rec) >= 120 else 0
    exth_flag = _u32(rec, 128) if len(rec) >= 132 else 0
    trailing_flags = _u32(rec, 240) if (mobi_len >= 228 and len(rec) >= 244) else 0
    indx = _u32(rec, 244) if (mobi_len >= 232 and len(rec) >= 248) else 0xFFFFFFFF

    kf8 = None
    if version >= 8:
        kf8 = {
            'resource_start': resource_start,
            'fdst': _u32(rec, 192) if len(rec) >= 196 else 0xFFFFFFFF,
            'num_fdst': _u32(rec, 196) if len(rec) >= 200 else 0,
            'frag': _u32(rec, 248) if len(rec) >= 252 else 0xFFFFFFFF,
            'skel': _u32(rec, 252) if len(rec) >= 256 else 0xFFFFFFFF,
            'guide': _u32(rec, 260) if len(rec) >= 264 else 0xFFFFFFFF,
        }

    exth = {}
    if (exth_flag & 0x40) and (mobi_len + 16 + 12 <= len(rec)):
        exth = _parse_exth(rec[mobi_len + 16:], encoding)

    return {
        'palmdoc': palmdoc,
        'mobi': {
            'length': mobi_len,
            'encoding': encoding,
            'version': version,
            'title': html_lib.unescape(_decode_bytes(raw_title, encoding)).strip(),
            'language': _MOBI_LANG_MAP.get(locale_lang, ''),
            'resource_start': resource_start,
            'huffcdic': huffcdic,
            'num_huffcdic': num_huffcdic,
            'trailing_flags': trailing_flags,
            'indx': indx,
        },
        'exth': exth,
        'kf8': kf8,
    }


def _parse_indx(load_record, indx_idx: int) -> tuple[list[dict[str, Any]], dict[int, str]]:
    """解析 INDX + TAGX + IDXT + CNCX 通用索引表。"""
    hdr_rec = load_record(indx_idx)
    if len(hdr_rec) < 56 or hdr_rec[:4] != b'INDX':
        return [], {}
    hdr_len = _u32(hdr_rec, 4)
    num_records = _u32(hdr_rec, 24)
    encoding = _u32(hdr_rec, 28) or 65001
    num_cncx = _u32(hdr_rec, 52)

    tagx_buf = hdr_rec[hdr_len:]
    if len(tagx_buf) < 12 or tagx_buf[:4] != b'TAGX':
        return [], {}
    tagx_len = _u32(tagx_buf, 4)
    num_ctrl_bytes = _u32(tagx_buf, 8)
    num_tags = max(0, (tagx_len - 12) // 4)
    tag_table: list[tuple[int, int, int, int]] = []
    for i in range(num_tags):
        base = 12 + i * 4
        if base + 4 > len(tagx_buf):
            break
        tag_table.append((tagx_buf[base], tagx_buf[base + 1], tagx_buf[base + 2], tagx_buf[base + 3]))

    cncx: dict[int, str] = {}
    cncx_base = 0
    for i in range(num_cncx):
        rec = load_record(indx_idx + num_records + 1 + i)
        pos = 0
        rlen = len(rec)
        while pos < rlen:
            key = cncx_base + pos
            val_len, nbytes = _read_varlen(rec, pos)
            pos += nbytes
            if val_len < 0 or pos + val_len > rlen:
                break
            cncx[key] = _decode_bytes(rec[pos: pos + val_len], encoding)
            pos += val_len
        cncx_base += 0x10000

    table: list[dict[str, Any]] = []
    for i in range(num_records):
        rec = load_record(indx_idx + 1 + i)
        if len(rec) < 28 or rec[:4] != b'INDX':
            continue
        idxt_off = _u32(rec, 20)
        entry_count = _u32(rec, 24)
        rlen = len(rec)
        for j in range(entry_count):
            off_pos = idxt_off + 4 + 2 * j
            if off_pos + 2 > rlen:
                break
            off = _u16(rec, off_pos)
            if off >= rlen:
                continue
            name_len = rec[off]
            name_bytes = rec[off + 1: off + 1 + name_len]
            name = name_bytes.decode('latin-1', errors='replace')

            start_pos = off + 1 + name_len
            ctrl_idx = 0
            pos = start_pos + num_ctrl_bytes
            parsed_tags: list[tuple[int, int | None, int | None, int]] = []
            for tag, num_vals, mask, end_flag in tag_table:
                if end_flag & 1:
                    ctrl_idx += 1
                    continue
                if start_pos + ctrl_idx >= rlen:
                    break
                val = rec[start_pos + ctrl_idx] & mask
                if val == mask:
                    if _count_bits(mask) > 1:
                        vbytes, nbytes = _read_varlen(rec, pos)
                        parsed_tags.append((tag, None, vbytes, num_vals))
                        pos += nbytes
                    else:
                        parsed_tags.append((tag, 1, None, num_vals))
                else:
                    parsed_tags.append((tag, val >> _count_unset_end(mask), None, num_vals))

            tag_map: dict[int, list[int]] = {}
            for tag, val_count, val_bytes, num_vals in parsed_tags:
                vals: list[int] = []
                if val_count is not None:
                    for _ in range(val_count * num_vals):
                        if pos >= rlen:
                            break
                        v, nbytes = _read_varlen(rec, pos)
                        vals.append(v)
                        pos += nbytes
                elif val_bytes is not None:
                    consumed = 0
                    while consumed < val_bytes and pos < rlen:
                        v, nbytes = _read_varlen(rec, pos)
                        vals.append(v)
                        pos += nbytes
                        consumed += nbytes
                tag_map[tag] = vals
            table.append({'name': name, 'tag_map': tag_map})

    return table, cncx


def _parse_ncx_flat(load_record, indx_idx: int) -> list[dict[str, Any]]:
    """提取顺序展平的 NCX 目录项列表。"""
    if indx_idx >= 0xFFFFFFFF:
        return []
    try:
        table, cncx = _parse_indx(load_record, indx_idx)
    except Exception:
        return []
    items: list[dict[str, Any]] = []
    for idx, row in enumerate(table):
        tm = row['tag_map']
        lbl_idx = tm.get(3, [None])[0]
        label = html_lib.unescape(cncx.get(lbl_idx, '')).strip() if lbl_idx is not None else ''
        pos_list = tm.get(6)
        fid = pos_list[0] if pos_list and len(pos_list) >= 1 else None
        off_in_frag = pos_list[1] if pos_list and len(pos_list) >= 2 else 0
        items.append({
            'index': idx,
            'offset': tm.get(1, [None])[0],
            'size': tm.get(2, [None])[0],
            'label': label,
            'level': tm.get(4, [0])[0],
            'fid': fid,
            'frag_off': off_in_frag,
        })
    return items


def _snap_safe_html_offset(raw: bytes, off: int) -> int:
    """确保字节插入位置既不在 HTML 标签 `<...>` 内部，也不切碎多字节 UTF-8 字符。"""
    n = len(raw)
    if off <= 0:
        return 0
    if off >= n:
        return n
    # 若落在 UTF-8 续字节上，退回首字节
    steps = 0
    while off > 0 and (raw[off] & 0xC0) == 0x80 and steps < 4:
        off -= 1
        steps += 1
    # 若落在 `<...>` 标签内部，回退到 `<` 之前
    scan_start = max(0, off - 256)
    last_lt = raw.rfind(b'<', scan_start, off)
    last_gt = raw.rfind(b'>', scan_start, off)
    if last_lt > last_gt:
        off = last_lt
    return off


def _inject_anchors_bytes(raw: bytes, markers: list[tuple[int, str]]) -> bytes:
    """在原始 HTML 字节流的指定偏移批量注入 `<a id="ktoc_N"></a>` 锚点（单趟 O(N)）。"""
    if not markers:
        return raw
    snapped = sorted((_snap_safe_html_offset(raw, off), aid) for off, aid in markers)
    parts: list[bytes] = []
    prev = 0
    for pos, aid in snapped:
        if pos > prev:
            parts.append(raw[prev:pos])
            prev = pos
        parts.append(f'<a id="{aid}"></a>'.encode('ascii'))
    if prev < len(raw):
        parts.append(raw[prev:])
    return b''.join(parts)


def _detect_image_ext(data: bytes) -> str:
    if len(data) < 12:
        return ''
    if data[:3] == b'\xff\xd8\xff':
        return '.jpg'
    if data[:8] == b'\x89PNG\r\n\x1a\n':
        return '.png'
    if data[:6] in (b'GIF87a', b'GIF89a'):
        return '.gif'
    if data[:4] == b'RIFF' and data[8:12] == b'WEBP':
        return '.webp'
    return ''


def _clean_inline_label(raw_inner: bytes, encoding_code: int) -> str:
    s = _decode_bytes(raw_inner, encoding_code)
    s = _HTML_TAG_STRIP_RE.sub('', s)
    s = html_lib.unescape(s)
    s = re.sub(r'\s+', ' ', s).strip()
    return s


def unpack_kindle_container(book_path: str) -> dict[str, Any]:
    """
    解包 AZW3 / KF8 / MOBI / Combo-MOBI / PalmDOC 容器，返回标准化数据结构：
      {
        'format': 'kf8' | 'mobi6' | 'palmdoc',
        'title': str,
        'author': str,
        'language': str,
        'cover_bytes': bytes,
        'cover_ext': str,
        'sections': [
            {'href': str, 'html': str, 'anchor_map': {aid: label}, 'file_title': str, 'is_toc_like': bool}
        ],
        'warnings': [str],
      }
    """
    if not os.path.isfile(book_path):
        raise KindleUnpackError(f'文件不存在: {book_path}')

    with open(book_path, 'rb') as f:
        blob = f.read()

    if len(blob) < 78:
        raise KindleUnpackError('文件过小，不是有效的 Kindle / MOBI 电子书')

    pdb_name = blob[0:32].split(b'\x00', 1)[0].decode('utf-8', errors='replace').strip()
    pdb_magic = blob[60:68]
    if pdb_magic not in (b'BOOKMOBI', b'TEXtREAd'):
        raise KindleUnpackError(f'不支持的 PalmDB 标识: {pdb_magic!r}')

    num_records = _u16(blob, 76)
    if num_records < 2 or 78 + num_records * 8 > len(blob):
        raise KindleUnpackError('PalmDB 记录表损坏')

    rec_offsets = [_u32(blob, 78 + i * 8) for i in range(num_records)]
    blob_len = len(blob)

    def load_abs_record(idx: int) -> bytes:
        if idx < 0 or idx >= num_records:
            raise KindleUnpackError(f'记录索引越界: {idx}/{num_records}')
        s = rec_offsets[idx]
        e = rec_offsets[idx + 1] if idx + 1 < num_records else blob_len
        if s < 0 or s > blob_len or e < s:
            return b''
        return blob[s: min(e, blob_len)]

    warnings: list[str] = []

    # 1. 纯 PalmDOC (TEXtREAd)
    if pdb_magic == b'TEXtREAd':
        rec0 = load_abs_record(0)
        comp = _u16(rec0, 0)
        num_text = _u16(rec0, 8)
        enc = _u16(rec0, 12)
        if enc != 0:
            raise KindleDRMError('该 PalmDOC 文件带有加密保护，无法拆解重排')
        chunks = []
        for i in range(1, min(num_records, num_text + 1)):
            r = load_abs_record(i)
            chunks.append(_decompress_palmdoc(r) if comp == 2 else r)
        text = _decode_bytes(b''.join(chunks), 65001)
        paras_html = ''.join(f'<p>{html_lib.escape(ln.strip())}</p>' for ln in text.splitlines() if ln.strip())
        return {
            'format': 'palmdoc',
            'title': pdb_name,
            'author': '',
            'language': '',
            'cover_bytes': b'',
            'cover_ext': '',
            'sections': [{'href': 'palmdoc_0001.html', 'html': paras_html, 'anchor_map': {}, 'file_title': '', 'is_toc_like': False}],
            'warnings': warnings,
        }

    # 2. BOOKMOBI / AZW3 (KF8) / Combo MOBI6+KF8
    base_headers = _parse_headers(load_abs_record(0))
    initial_resource_start = base_headers['mobi']['resource_start']
    active_start = 0
    headers = base_headers
    is_kf8 = headers['mobi']['version'] >= 8

    if not is_kf8:
        boundary = base_headers['exth'].get('boundary')
        if boundary is not None and 0 < boundary < num_records:
            try:
                kf8_headers = _parse_headers(load_abs_record(boundary))
                if kf8_headers['mobi']['version'] >= 8:
                    active_start = boundary
                    headers = kf8_headers
                    is_kf8 = True
            except KindleDRMError:
                raise
            except Exception as exc:
                warnings.append(f'双格式 KF8 分区解析回退至 MOBI6: {exc}')

    def load_record(rel_idx: int) -> bytes:
        return load_abs_record(active_start + rel_idx)

    # 合并元数据（Combo 文件优先 KF8 EXTH，缺失项自动从记录 0 回补）
    exth = headers['exth']
    base_exth = base_headers['exth']
    title = (
        exth.get('title')
        or headers['mobi']['title']
        or base_exth.get('title')
        or base_headers['mobi']['title']
        or pdb_name
    )
    authors_list = exth.get('authors') or base_exth.get('authors') or []
    author = ' / '.join(dict.fromkeys(a.strip() for a in authors_list if a.strip()))
    langs = exth.get('languages') or base_exth.get('languages') or []
    language = langs[0] if langs else (headers['mobi']['language'] or base_headers['mobi']['language'])

    # 提取原书高清封面（从主资源区 initial_resource_start 读取）
    cover_bytes = b''
    cover_ext = ''
    cov_off = exth.get('cover_offset')
    if cov_off is None or cov_off >= 0xFFFFFFFF:
        cov_off = base_exth.get('cover_offset')
    if cov_off is None or cov_off >= 0xFFFFFFFF:
        cov_off = exth.get('thumbnail_offset')
    if cov_off is None or cov_off >= 0xFFFFFFFF:
        cov_off = base_exth.get('thumbnail_offset')
    if cov_off is not None and cov_off < 0xFFFFFFFF and initial_resource_start < num_records:
        cov_rec_idx = initial_resource_start + cov_off
        if 0 <= cov_rec_idx < num_records:
            cand = load_abs_record(cov_rec_idx)
            cext = _detect_image_ext(cand)
            if cext and len(cand) >= 1024:
                cover_bytes = cand
                cover_ext = cext

    # 准备解压器
    comp = headers['palmdoc']['compression']
    if comp == 1:
        decompress = lambda b: b
    elif comp == 2:
        decompress = _decompress_palmdoc
    elif comp == 17480:
        decompress = _build_huffcdic(
            load_record,
            headers['mobi']['huffcdic'],
            headers['mobi']['num_huffcdic'],
        )
    else:
        raise KindleUnpackError(f'不支持的 Kindle 压缩格式代码: {comp}')

    encoding = headers['mobi']['encoding']
    trailing_flags = headers['mobi']['trailing_flags']
    num_text = headers['palmdoc']['num_text_records']

    # 全量解压文本记录
    raw_chunks: list[bytes] = []
    for i in range(num_text):
        rec_idx = active_start + 1 + i
        if rec_idx >= num_records:
            break
        rec_data = load_abs_record(rec_idx)
        stripped = _strip_trailing(rec_data, trailing_flags)
        raw_chunks.append(decompress(stripped))
    full_raw = b''.join(raw_chunks)

    if not full_raw:
        raise KindleUnpackError('未能从 Kindle 文件中解压出有效正文数据')

    sections: list[dict[str, Any]] = []

    if is_kf8 and headers['kf8']:
        kf8 = headers['kf8']
        # 提取 FDST 流 0（HTML 正文流）
        flow0 = full_raw
        if kf8['fdst'] < 0xFFFFFFFF:
            try:
                fdst_rec = load_record(kf8['fdst'])
                if len(fdst_rec) >= 20 and fdst_rec[:4] == b'FDST':
                    num_entries = _u32(fdst_rec, 8)
                    if num_entries >= 1:
                        f0_start = _u32(fdst_rec, 12)
                        f0_end = _u32(fdst_rec, 16)
                        if 0 <= f0_start < f0_end <= len(full_raw):
                            flow0 = full_raw[f0_start:f0_end]
            except Exception as exc:
                warnings.append(f'读取 KF8 FDST 表失败，使用整段流兜底: {exc}')

        # 解析 NCX 目录项
        ncx_items = _parse_ncx_flat(load_record, headers['mobi']['indx'])
        ncx_by_fid: dict[int, list[tuple[int, str, str]]] = {}
        ncx_by_raw_off: list[tuple[int, str, str]] = []
        seen_pos: set[tuple[int | None, int | None]] = set()
        for k, item in enumerate(ncx_items):
            lbl = item['label']
            if not lbl:
                continue
            aid = f'ktoc_{k}'
            if item['fid'] is not None:
                key = (item['fid'], item['frag_off'])
                if key in seen_pos:
                    continue
                seen_pos.add(key)
                ncx_by_fid.setdefault(item['fid'], []).append((item['frag_off'], aid, lbl))
            elif item['offset'] is not None:
                key = (None, item['offset'])
                if key in seen_pos:
                    continue
                seen_pos.add(key)
                ncx_by_raw_off.append((item['offset'], aid, lbl))

        # 解析 SKEL + FRAG 骨架分节
        skel_built = False
        if kf8['skel'] < 0xFFFFFFFF and kf8['frag'] < 0xFFFFFFFF:
            try:
                skel_rows, _ = _parse_indx(load_record, kf8['skel'])
                frag_rows, _ = _parse_indx(load_record, kf8['frag'])

                skel_table = []
                for idx, row in enumerate(skel_rows):
                    tm = row['tag_map']
                    if 1 in tm and 6 in tm and len(tm[6]) >= 2:
                        skel_table.append({
                            'index': idx,
                            'name': row['name'],
                            'num_frag': tm[1][0],
                            'offset': tm[6][0],
                            'length': tm[6][1],
                        })

                frag_table = []
                for row in frag_rows:
                    tm = row['tag_map']
                    if 4 in tm and 6 in tm and len(tm[6]) >= 2:
                        try:
                            ins_off = int(row['name'])
                        except ValueError:
                            ins_off = 0
                        frag_table.append({
                            'insert_offset': ins_off,
                            'fid': tm[4][0],
                            'offset': tm[6][0],
                            'length': tm[6][1],
                        })

                frag_cursor = 0
                for s_idx, skel in enumerate(skel_table):
                    frags = frag_table[frag_cursor: frag_cursor + skel['num_frag']]
                    frag_cursor += skel['num_frag']
                    if not frags:
                        continue

                    sec_start = skel['offset']
                    skel_raw = flow0[sec_start: sec_start + skel['length']]
                    anchor_map: dict[str, str] = {}
                    frag_base = sec_start + skel['length']

                    assembled = skel_raw
                    injected_delta = 0
                    for frag in frags:
                        f_start = frag_base + frag['offset']
                        f_raw = flow0[f_start: f_start + frag['length']]
                        orig_f_len = len(f_raw)

                        # 为该 fragment 注入对应的 NCX 章节锚点
                        fid_markers = ncx_by_fid.get(frag['fid'])
                        if fid_markers:
                            pairs = []
                            for f_off, aid, lbl in fid_markers:
                                pairs.append((f_off, aid))
                                anchor_map[aid] = lbl
                            f_raw = _inject_anchors_bytes(f_raw, pairs)

                        ins_pos = (frag['insert_offset'] - sec_start) + injected_delta
                        if ins_pos < 0:
                            ins_pos = 0
                        elif ins_pos > len(assembled):
                            ins_pos = len(assembled)
                        else:
                            # 防护：若老版本编译器导致插入点落进 `<...>` 标签中间，校正到标签闭合后
                            tail = assembled[ins_pos: ins_pos + 256]
                            gt_i = tail.find(b'>')
                            lt_i = tail.find(b'<')
                            if gt_i >= 0 and (lt_i < 0 or gt_i < lt_i):
                                ins_pos += gt_i + 1

                        assembled = assembled[:ins_pos] + f_raw + assembled[ins_pos:]
                        injected_delta += len(f_raw) - orig_f_len

                    kpos_cnt = len(_KINDLE_POS_LINK_RE.findall(assembled))
                    html_str = _decode_bytes(assembled, encoding)
                    plain_len = len(_HTML_TAG_STRIP_RE.sub('', html_str).strip())
                    is_toc_like = bool(kpos_cnt >= 5 and plain_len < kpos_cnt * 60)
                    sections.append({
                        'href': f'kf8_part_{s_idx + 1:04d}.xhtml',
                        'html': html_str,
                        'anchor_map': anchor_map,
                        'file_title': '',
                        'is_toc_like': is_toc_like,
                    })
                skel_built = len(sections) > 0
            except Exception as exc:
                warnings.append(f'KF8 SKEL/FRAG 骨架拼装回退至整段流: {exc}')

        if not skel_built:
            anchor_map = {}
            markers = []
            for off, aid, lbl in ncx_by_raw_off:
                if 0 <= off < len(flow0):
                    markers.append((off, aid))
                    anchor_map[aid] = lbl
            annotated = _inject_anchors_bytes(flow0, markers)
            sections.append({
                'href': 'kf8_flow_0001.xhtml',
                'html': _decode_bytes(annotated, encoding),
                'anchor_map': anchor_map,
                'file_title': '',
                'is_toc_like': False,
            })

        fmt_name = 'kf8'
    else:
        # MOBI6 / MOBI7 路径
        toc_entries: list[tuple[int, str]] = []
        seen_offs: set[int] = set()

        # 优先使用 INDX NCX 精确字节偏移目录
        ncx_items = _parse_ncx_flat(load_record, headers['mobi']['indx'])
        for item in ncx_items:
            off = item['offset']
            lbl = item['label']
            if off is not None and 0 <= off < len(full_raw) and lbl and off not in seen_offs:
                seen_offs.add(off)
                toc_entries.append((off, lbl))

        # 识别内嵌目录页起点（若有 <reference type="toc" filepos=...>）
        toc_ref_pos = -1
        m_ref = _REF_TOC_RE.search(full_raw[: min(len(full_raw), 65536)])
        if m_ref:
            try:
                toc_ref_pos = int(m_ref.group(1) or m_ref.group(2))
            except Exception:
                toc_ref_pos = -1

        # 若无 INDX NCX，则扫描 <a filepos="...">Label</a> 兜底构建目录
        if not toc_entries:
            for m in _FILEPOS_LINK_RE.finditer(full_raw):
                try:
                    fp = int(m.group(1))
                except ValueError:
                    continue
                if fp <= 0 or fp >= len(full_raw) or fp in seen_offs:
                    continue
                lbl = _clean_inline_label(m.group(2), encoding)
                if not lbl or len(lbl) > 80 or _TOC_NOISE_LABEL_RE.match(lbl):
                    continue
                seen_offs.add(fp)
                toc_entries.append((fp, lbl))

        # 按字节偏移注入锚点
        all_anchors: dict[str, str] = {}
        markers = []
        for k, (off, lbl) in enumerate(sorted(toc_entries, key=lambda x: x[0])):
            aid = f'ktoc_{k}'
            markers.append((off, aid))
            all_anchors[aid] = lbl

        # 计算各分节原字节区间，先注入锚点再按 <mbp:pagebreak> 切片
        annotated = _inject_anchors_bytes(full_raw, markers)
        split_spans: list[bytes] = []
        last_end = 0
        for m in _MBP_PAGEBREAK_RE.finditer(annotated):
            part = annotated[last_end:m.start()]
            if part.strip():
                split_spans.append(part)
            last_end = m.end()
        tail = annotated[last_end:]
        if tail.strip():
            split_spans.append(tail)
        if not split_spans:
            split_spans = [annotated]

        aid_scan_re = re.compile(rb'<a id="(ktoc_\d+)"></a>')
        for idx, chunk in enumerate(split_spans, 1):
            sec_map = {}
            for am in aid_scan_re.finditer(chunk):
                aid = am.group(1).decode('ascii')
                if aid in all_anchors:
                    sec_map[aid] = all_anchors[aid]
            filepos_cnt = len(_FILEPOS_LINK_RE.findall(chunk))
            # 超过 5 条 filepos 链接且占满该页的纯目录页标记为 is_toc_like，避免把静态目录混入正文
            html_str = _decode_bytes(chunk, encoding)
            plain_len = len(_HTML_TAG_STRIP_RE.sub('', html_str).strip())
            is_toc_like = bool(filepos_cnt >= 5 and plain_len < filepos_cnt * 60)
            sections.append({
                'href': f'mobi_part_{idx:04d}.html',
                'html': html_str,
                'anchor_map': sec_map,
                'file_title': '',
                'is_toc_like': is_toc_like,
            })

        fmt_name = 'mobi6'

    return {
        'format': fmt_name,
        'title': title,
        'author': author,
        'language': language,
        'cover_bytes': cover_bytes,
        'cover_ext': cover_ext,
        'sections': sections,
        'warnings': warnings,
    }

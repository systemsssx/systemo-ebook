#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
epub_to_txt.py — EasyPub 五阶段抗异构 EPUB 解包重构 TXT + 精确分章提取引擎

为什么单独做一个零依赖纯标准库模块：
  1. EasyPub 打包态的 easypub-backend.exe 是 PyInstaller 冻结解释器，未打入 html.parser /
     BeautifulSoup / lxml / ebooklib。本脚本仅依赖现役冻结后端已确认内置的标准库
     （zipfile + xml.etree.ElementTree + html.unescape + re + struct），零新增依赖、
     无需重打 PyInstaller 后端即可在打包版 100% 正常运行。
  2. Z-Library 下载的 EPUB 打包方式千差万别（EPUB2/EPUB3、Sigil、Calibre、多看、微信读书、
     单文件多锚点、无 <h1> 全用 <div>/<p>、夹杂封面/版权/静态目录/广告页、<ruby> 注音干扰等）。
  3. 本脚本输出：
     - 重新排版清洗后的 UTF-8 纯净 TXT（供 EasyPub 转换器用用户专属样式重新生成 EPUB）；
     - 精确 1-indexed 章节行号表 chapters=[{"title", "line"}]（与 epub_generator.py 的
       chapter_markers 契约 100% 对齐，解决出版书标题不被默认网文正则匹配的问题）；
     - 若原 EPUB 内含合格高清封面，一并导出供制作页预填。

用法：
  python -X utf8 epub_to_txt.py <epub_path> --out-txt <txt_path> [--cover-out <cover_path>] [--json]
"""

from __future__ import annotations

import argparse
import html as html_lib
import io
import json
import os
import posixpath
import re
import struct
import sys
import urllib.parse
import xml.etree.ElementTree as ET
import zipfile

if sys.platform == 'win32':
    try:
        sys.stdin = io.TextIOWrapper(sys.stdin.buffer, encoding='utf-8')
        sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8')
        sys.stderr = io.TextIOWrapper(sys.stderr.buffer, encoding='utf-8')
    except Exception:
        pass


def log(msg: str) -> None:
    print(f'[epub_to_txt] {msg}', file=sys.stderr, flush=True)


# ── 工具函数 ──────────────────────────────────────────────────────────────────

_CTRL_RE = re.compile(r'[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]')
_ZW_RE = re.compile(r'[\u200b-\u200f\u202a-\u202e\u2060\ufeff]')
_CJK_BOUNDARY_NL_RE = re.compile(r'([\u4e00-\u9fff\u3000-\u303f\uff00-\uffef])\s*\n\s*([\u4e00-\u9fff\u3000-\u303f\uff00-\uffef])')
_MULTI_SPACE_RE = re.compile(r'[ \t\u00a0]+')

_NOISE_FILE_RE = re.compile(
    r'(?:^|/)(?:cover|titlepage|title_page|half[-_]?title|copyright|colophon|'
    r'toc|nav|contents|catalogue|catalog|imprint|jacket|frontcover|backcover|'
    r'fengmian|banquan|mulu|feiye)(?:[\d._-]*)\.(?:x?html?|xml)$',
    re.I
)

_NOISE_TITLE_RE = re.compile(
    r'^(?:封面|封底|书名页|扉页|版权|版权页|版权信息|出版信息|出版说明|图书在版编目|CIP|'
    r'目录|總目錄|总目录|CONTENTS|Table\s+of\s+Contents|Cover|Title\s*Page|Copyright|Colophon|'
    r'制作说明|电子书制作说明|免责声明|广告)$',
    re.I
)

_PROMO_LINE_RE = re.compile(
    r'^(?:本书由.{0,30}(?:制作|整理|出品|排版|校对|扫描)|更多精彩(?:电子书|好书|免费).{0,30}|'
    r'请支持正版|版权归原作者所有|本电子书仅供(?:学习|交流|试读)|'
    r'www\.[a-z0-9\-]+\.[a-z]{2,}|https?://\S+)$',
    re.I
)

# 通用兜底章节正则（仅当原 EPUB 既无 TOC 又无 HTML 标题时才启用）
_FALLBACK_CH_RE = re.compile(
    r'^(?:'
    r'第\s*[一二三四五六七八九十百千零〇两0-9]+\s*[章回节卷部篇集幕话][^\n]{0,48}'
    r'|(?:序言|前言|自序|译者序|导言|引子|楔子|序章|序幕|序|尾声|后记|跋|附录|番外|外传|终章)[^\n]{0,36}'
    r'|(?:Chapter|CHAPTER|Part|PART|Book|BOOK)\s+[0-9IVXLC]+[^\n]{0,48}'
    r'|[一二三四五六七八九十百零〇]{1,4}[、.．\s]+[^\n]{1,36}'
    r'|[0-9]{1,3}[、.．]\s*[^\n]{1,36}'
    r')$'
)

_IMG_EXT = ('.jpg', '.jpeg', '.png', '.webp', '.gif')

# HTML 零依赖容错词法扫描器（完全不依赖 html.parser / _markupbase）
_VOID_TAGS = {
    'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'image',
    'input', 'link', 'meta', 'param', 'source', 'track', 'wbr'
}
_HTML_TOKEN_RE = re.compile(
    r'<!--.*?-->'
    r'|<!\[CDATA\[.*?\]\]>'
    r'|<!DOCTYPE[^>]*>'
    r'|<\?.*?\?>'
    r'|</\s*([a-zA-Z][a-zA-Z0-9:_-]*)\s*>'
    r'|<\s*([a-zA-Z][a-zA-Z0-9:_-]*)((?:\s+[^>"\']*(?:"[^"]*"|\'[^\']*\')?)*?)\s*(/?)\s*>',
    re.S | re.I
)
_ATTR_RE = re.compile(
    r'([a-zA-Z_:][a-zA-Z0-9:._-]*)(?:\s*=\s*(?:"([^"]*)"|\'([^\']*)\'|([^\s"\'=<>`]+)))?',
    re.S
)


def _parse_attrs(attr_str: str) -> list[tuple[str, str]]:
    if not attr_str or not attr_str.strip():
        return []
    out = []
    for m in _ATTR_RE.finditer(attr_str):
        k = m.group(1).lower()
        val = m.group(2) if m.group(2) is not None else (
            m.group(3) if m.group(3) is not None else (m.group(4) or '')
        )
        out.append((k, html_lib.unescape(val)))
    return out


def _feed_html(raw_html: str, handler) -> None:
    """零依赖容错 HTML/XHTML 词法扫描器，驱动 handle_starttag / handle_endtag / handle_data。"""
    s = str(raw_html or '')
    pos = 0
    n = len(s)
    raw_end_tag = None  # 在 <script> / <style> 内部跳过原始文本

    while pos < n:
        if raw_end_tag:
            m_end = re.search(rf'</\s*{re.escape(raw_end_tag)}\s*>', s[pos:], re.I)
            if not m_end:
                break
            pos += m_end.end()
            handler.handle_endtag(raw_end_tag)
            raw_end_tag = None
            continue

        m = _HTML_TOKEN_RE.search(s, pos)
        if not m:
            tail = s[pos:]
            if tail:
                handler.handle_data(html_lib.unescape(tail))
            break

        if m.start() > pos:
            handler.handle_data(html_lib.unescape(s[pos:m.start()]))

        pos = m.end()
        end_tag = m.group(1)
        start_tag = m.group(2)

        if end_tag:
            handler.handle_endtag(end_tag.lower())
        elif start_tag:
            tag_low = start_tag.lower()
            attrs = _parse_attrs(m.group(3) or '')
            self_closing = bool(m.group(4)) or (tag_low in _VOID_TAGS)
            handler.handle_starttag(tag_low, attrs)
            if self_closing:
                if tag_low not in _VOID_TAGS:
                    handler.handle_endtag(tag_low)
            elif tag_low in ('script', 'style'):
                raw_end_tag = tag_low


def _norm_zip_path(base_dir: str, href: str) -> str:
    clean = str(href or '').split('#', 1)[0].split('?', 1)[0].strip()
    if not clean:
        return ''
    clean = urllib.parse.unquote(clean).replace('\\', '/')
    joined = posixpath.join(base_dir, clean) if base_dir else clean
    norm = posixpath.normpath(joined).lstrip('/')
    return norm


def _split_href_frag(base_dir: str, href: str) -> tuple[str, str]:
    raw = str(href or '').strip()
    if '#' in raw:
        file_part, frag = raw.split('#', 1)
        frag = urllib.parse.unquote(frag).strip()
    else:
        file_part, frag = raw, ''
    return _norm_zip_path(base_dir, file_part), frag


def _natural_sort_key(path_str: str):
    return [int(tok) if tok.isdigit() else tok.lower() for tok in re.split(r'(\d+)', path_str)]


def _strip_ns(tag: str) -> str:
    if '}' in tag:
        return tag.split('}', 1)[1].lower()
    return tag.lower()


def _clean_line(text: str) -> str:
    s = html_lib.unescape(str(text or ''))
    s = _CTRL_RE.sub('', s)
    s = _ZW_RE.sub('', s)
    # 合并 CJK 字符之间因源码缩进换行造成的断裂
    s = _CJK_BOUNDARY_NL_RE.sub(r'\1\2', s)
    s = s.replace('\r', ' ').replace('\n', ' ')
    s = _MULTI_SPACE_RE.sub(' ', s)
    # 剥离段首尾全角/半角空格（EasyPub 规范 text-indent:0）
    s = s.strip(' \t\u3000\u00a0')
    return s


def _clean_title(text: str) -> str:
    s = _clean_line(text)
    s = re.sub(r'\s+', ' ', s).strip()
    if len(s) > 80:
        s = s[:80].rstrip()
    return s


_CN_DIGITS = {'零': 0, '〇': 0, '一': 1, '二': 2, '两': 2, '兩': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9}
_CN_NUM_TOKEN_RE = re.compile(r'[零〇一二两兩三四五六七八九十百千]+')
_CH_PREFIX_NORM_RE = re.compile(
    r'^(?:第\d+[章回节節卷部篇集幕话話]|chapter\d+|chap\d+|part\d+|book\d+|section\d+|\d+)'
)


def _cn_num_to_int(tok: str) -> str:
    if not tok:
        return tok
    if len(tok) == 1 and tok in _CN_DIGITS:
        return str(_CN_DIGITS[tok])
    if tok == '十':
        return '10'
    total = 0
    num = 0
    has_unit = False
    for ch in tok:
        if ch in _CN_DIGITS:
            num = _CN_DIGITS[ch]
        elif ch == '十':
            total += (num or 1) * 10
            num = 0
            has_unit = True
        elif ch == '百':
            total += (num or 1) * 100
            num = 0
            has_unit = True
        elif ch == '千':
            total += (num or 1) * 1000
            num = 0
            has_unit = True
        else:
            return tok
    total += num
    if not has_unit and len(tok) > 1:
        # 逐位写法如 "二零一六"
        return ''.join(str(_CN_DIGITS.get(c, c)) for c in tok)
    return str(total) if total > 0 or tok in ('零', '〇') else tok


def _title_key(text: str) -> str:
    s = str(text or '').lstrip('\ufeff')
    # 全角数字与字母转半角
    chars = []
    for c in s:
        code = ord(c)
        if 0xFF10 <= code <= 0xFF19 or 0xFF21 <= code <= 0xFF3A or 0xFF41 <= code <= 0xFF5A:
            chars.append(chr(code - 0xFEE0))
        else:
            chars.append(c)
    s = ''.join(chars)
    s = re.sub(r'[\s\u3000·・•\-—–_:：,，.。!！?？《》「」『』【】()（）/／\\|]+', '', s).lower()
    s = _CN_NUM_TOKEN_RE.sub(lambda m: _cn_num_to_int(m.group(0)), s)
    s = re.sub(r'(?<!\d)0+(\d+)', r'\1', s)
    return s


def _title_core(norm_key: str) -> str:
    return _CH_PREFIX_NORM_RE.sub('', norm_key).strip()


def _match_leading_title(sec_title: str, cand: str, is_heading: bool) -> str:
    """
    判断章节开头短块 cand 是否与当前章节标题 sec_title 重复：
      - 'same'    : 重复或属于 sec_title 的子段（应丢弃，防止正文里再打印一遍标题）
      - 'upgrade' : cand 是 sec_title 的更完整形式（如目录仅写「起始」，正文 <h1> 写「第一章 起始」），升级标题并丢弃重复段
      - ''        : 非重复，保留为正常正文
    """
    if not sec_title or not cand or len(cand) > 80:
        return ''
    kt = _title_key(sec_title)
    kc = _title_key(cand)
    if not kt or not kc:
        return ''
    if kc == kt:
        return 'same'
    # 若仅是章节号与副标题拆开或目录/正文一边带章号一边不带
    ct = _title_core(kt)
    cc = _title_core(kc)
    if ct and cc and ct == cc and len(ct) >= 2:
        if len(cand) > len(sec_title) and (is_heading or len(cand) <= 50):
            return 'upgrade'
        return 'same'
    # cand 是 sec_title 的开头或结尾片段（如目录「第一章 起始」，正文拆成「第一章」+「起始」）
    if len(kc) >= 2 and (kt.startswith(kc) or kt.endswith(kc)) and len(cand) <= 50:
        if is_heading or len(kc) >= 3 or re.match(r'^(?:第\d+[章回节卷部篇]|chapter\d+|part\d+)', kc):
            return 'same'
    # sec_title 是 cand 的开头或结尾片段（如目录「起始」，正文 <h1>「第一章 起始」）
    if len(kt) >= 2 and (kc.startswith(kt) or kc.endswith(kt)) and len(cand) <= len(sec_title) + 32:
        if is_heading or len(cand) <= 45:
            return 'upgrade'
    return ''


def _dedup_section_leading(sec_title: str, blocks: list[tuple[str, str]]) -> tuple[str, list[str]]:
    """清理章节正文开头紧跟在标题后的重复标题块（含拆分两行标题与数字/标点变体），遇到首条真实正文即停。"""
    title = sec_title or ''
    i = 0
    n = len(blocks)
    checked = 0
    while i < n and checked < 3:
        kind, txt = blocks[i]
        is_h = (kind == 'heading')
        if not title:
            if is_h and len(txt) <= 80:
                title = txt
                i += 1
                checked += 1
                continue
            break

        # 优先检查连续两行拆分标题（例如 `<h2>第一章</h2><h1>起始</h1>` 拼起来正好等于目录「第一章 起始」）
        if i + 1 < n and len(txt) <= 40 and len(blocks[i + 1][1]) <= 60:
            pair_key = _title_key(txt + blocks[i + 1][1])
            if pair_key and pair_key == _title_key(title):
                i += 2
                checked += 2
                continue

        rel = _match_leading_title(title, txt, is_h)
        if rel == 'same':
            i += 1
            checked += 1
            continue
        if rel == 'upgrade':
            title = txt
            i += 1
            checked += 1
            continue
        break

    paras = [b[1] for b in blocks[i:] if b[1]]
    return title, paras


def _decode_bytes(data: bytes) -> str:
    if data.startswith(b'\xef\xbb\xbf'):
        return data[3:].decode('utf-8', 'replace')
    if data.startswith(b'\xff\xfe'):
        return data.decode('utf-16le', 'replace')
    if data.startswith(b'\xfe\xff'):
        return data.decode('utf-16be', 'replace')
    head = data[:512].decode('ascii', 'ignore')
    m = re.search(r'(?:encoding|charset)\s*=\s*["\']?([a-zA-Z0-9_\-]+)', head, re.I)
    if m:
        enc = m.group(1).lower()
        try:
            return data.decode(enc)
        except Exception:
            pass
    for enc in ('utf-8', 'gb18030', 'big5'):
        try:
            return data.decode(enc)
        except UnicodeDecodeError:
            continue
    return data.decode('utf-8', 'replace')


def _probe_image_dims(data: bytes) -> tuple[int, int]:
    """纯标准库读取 PNG / JPEG / GIF / WEBP 像素尺寸（免 PIL 依赖）。"""
    if len(data) < 24:
        return (0, 0)
    if data[:8] == b'\x89PNG\r\n\x1a\n':
        w, h = struct.unpack('>II', data[16:24])
        return (int(w), int(h))
    if data[:6] in (b'GIF87a', b'GIF89a'):
        w, h = struct.unpack('<HH', data[6:10])
        return (int(w), int(h))
    if data[:4] == b'RIFF' and data[8:12] == b'WEBP':
        chunk = data[12:16]
        if chunk == b'VP8X' and len(data) >= 30:
            w = 1 + int.from_bytes(data[24:27], 'little')
            h = 1 + int.from_bytes(data[27:30], 'little')
            return (w, h)
        if chunk == b'VP8 ' and len(data) >= 30:
            w = struct.unpack('<H', data[26:28])[0] & 0x3fff
            h = struct.unpack('<H', data[28:30])[0] & 0x3fff
            return (w, h)
        if chunk == b'VP8L' and len(data) >= 25:
            bits = struct.unpack('<I', data[21:25])[0]
            w = (bits & 0x3fff) + 1
            h = ((bits >> 14) & 0x3fff) + 1
            return (w, h)
    if data[:2] == b'\xff\xd8':
        i = 2
        n = len(data)
        while i + 4 < n:
            if data[i] != 0xff:
                i += 1
                continue
            while i < n and data[i] == 0xff:
                i += 1
            if i >= n:
                break
            marker = data[i]
            i += 1
            if marker in (0xd8, 0xd9, 0x01) or (0xd0 <= marker <= 0xd7):
                continue
            if i + 2 > n:
                break
            seg_len = struct.unpack('>H', data[i:i + 2])[0]
            if seg_len < 2 or i + seg_len > n:
                break
            if marker in (0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf):
                if i + 7 <= n:
                    h, w = struct.unpack('>HH', data[i + 3:i + 7])
                    return (int(w), int(h))
            i += seg_len
    return (0, 0)


# ── 阶段 1 & 2：容器、OPF、Spine、TOC 解析 ────────────────────────────────────

class ZipResolver:
    """容错读取 zip 内条目（支持大小写差异、前导 ./ 与 URL 编码差异）。"""

    def __init__(self, zf: zipfile.ZipFile):
        self.zf = zf
        self.exact = set(zf.namelist())
        self.lower_map = {}
        for name in zf.namelist():
            norm = name.replace('\\', '/').lstrip('/')
            self.lower_map[norm.lower()] = name
            dec = urllib.parse.unquote(norm).lower()
            if dec not in self.lower_map:
                self.lower_map[dec] = name

    def resolve(self, path_str: str) -> str | None:
        if not path_str:
            return None
        p = path_str.replace('\\', '/').lstrip('/')
        if p in self.exact:
            return p
        return self.lower_map.get(p.lower()) or self.lower_map.get(urllib.parse.unquote(p).lower())

    def read_bytes(self, path_str: str) -> bytes | None:
        real = self.resolve(path_str)
        if not real:
            return None
        try:
            return self.zf.read(real)
        except Exception:
            return None

    def read_text(self, path_str: str) -> str:
        data = self.read_bytes(path_str)
        return _decode_bytes(data) if data is not None else ''


def _find_opf_path(resolver: ZipResolver) -> str | None:
    container = resolver.read_text('META-INF/container.xml')
    if container:
        m = re.search(r'full-path\s*=\s*["\']([^"\']+)["\']', container, re.I)
        if m:
            found = resolver.resolve(m.group(1))
            if found:
                return found
    for name in sorted(resolver.exact, key=_natural_sort_key):
        if name.lower().endswith('.opf'):
            return name
    return None


def _parse_opf(resolver: ZipResolver, opf_path: str) -> dict:
    info = {
        'title': '',
        'author': '',
        'language': '',
        'manifest': {},
        'spine': [],
        'cover_href': '',
        'nav_href': '',
        'ncx_href': '',
    }
    raw_xml = resolver.read_text(opf_path)
    if not raw_xml:
        return info

    opf_dir = posixpath.dirname(opf_path)
    cover_meta_id = ''
    ncx_id = ''

    parsed_ok = False
    try:
        clean_xml = _CTRL_RE.sub('', raw_xml)
        root = ET.fromstring(clean_xml)
        parsed_ok = True
        for elem in root.iter():
            tag = _strip_ns(elem.tag)
            if tag == 'title' and not info['title']:
                txt = ''.join(elem.itertext()).strip()
                if txt:
                    info['title'] = _clean_title(txt)
            elif tag == 'creator' and not info['author']:
                txt = ''.join(elem.itertext()).strip()
                if txt:
                    info['author'] = _clean_title(txt)
            elif tag == 'language' and not info['language']:
                txt = ''.join(elem.itertext()).strip()
                if txt:
                    info['language'] = txt
            elif tag == 'meta':
                if (elem.attrib.get('name') or '').lower() == 'cover':
                    cover_meta_id = (elem.attrib.get('content') or '').strip()
            elif tag == 'item':
                iid = (elem.attrib.get('id') or '').strip()
                href = (elem.attrib.get('href') or '').strip()
                mtype = (elem.attrib.get('media-type') or '').lower().strip()
                props = (elem.attrib.get('properties') or '').lower().strip()
                if iid and href:
                    norm_href = _norm_zip_path(opf_dir, href)
                    info['manifest'][iid] = {
                        'href': norm_href,
                        'media_type': mtype,
                        'properties': props,
                    }
                    if 'cover-image' in props.split() and not info['cover_href']:
                        info['cover_href'] = norm_href
                    if 'nav' in props.split() and not info['nav_href']:
                        info['nav_href'] = norm_href
                    if mtype == 'application/x-dtbncx+xml' and not info['ncx_href']:
                        info['ncx_href'] = norm_href
            elif tag == 'spine':
                ncx_id = (elem.attrib.get('toc') or '').strip()
                for child in elem:
                    if _strip_ns(child.tag) == 'itemref':
                        idref = (child.attrib.get('idref') or '').strip()
                        linear = (child.attrib.get('linear') or 'yes').lower().strip() != 'no'
                        if idref:
                            info['spine'].append({'idref': idref, 'linear': linear})
    except Exception as exc:
        log(f'OPF XML 解析回退正则: {exc}')

    if not parsed_ok:
        tm = re.search(r'<(?:dc:)?title[^>]*>(.*?)</(?:dc:)?title>', raw_xml, re.S | re.I)
        if tm:
            info['title'] = _clean_title(re.sub(r'<[^>]+>', '', tm.group(1)))
        am = re.search(r'<(?:dc:)?creator[^>]*>(.*?)</(?:dc:)?creator>', raw_xml, re.S | re.I)
        if am:
            info['author'] = _clean_title(re.sub(r'<[^>]+>', '', am.group(1)))
        cm = re.search(r'<meta\b[^>]*name\s*=\s*["\']cover["\'][^>]*content\s*=\s*["\']([^"\']+)["\']', raw_xml, re.I)
        if cm:
            cover_meta_id = cm.group(1).strip()
        for it in re.findall(r'<item\b[^>]*>', raw_xml, re.I):
            id_m = re.search(r'\bid\s*=\s*["\']([^"\']+)["\']', it, re.I)
            hr_m = re.search(r'\bhref\s*=\s*["\']([^"\']+)["\']', it, re.I)
            mt_m = re.search(r'\bmedia-type\s*=\s*["\']([^"\']+)["\']', it, re.I)
            pr_m = re.search(r'\bproperties\s*=\s*["\']([^"\']+)["\']', it, re.I)
            if id_m and hr_m:
                norm_href = _norm_zip_path(opf_dir, hr_m.group(1))
                props = (pr_m.group(1) if pr_m else '').lower()
                mtype = (mt_m.group(1) if mt_m else '').lower()
                info['manifest'][id_m.group(1)] = {'href': norm_href, 'media_type': mtype, 'properties': props}
                if 'cover-image' in props and not info['cover_href']:
                    info['cover_href'] = norm_href
                if 'nav' in props and not info['nav_href']:
                    info['nav_href'] = norm_href
                if mtype == 'application/x-dtbncx+xml' and not info['ncx_href']:
                    info['ncx_href'] = norm_href
        for sp in re.findall(r'<itemref\b[^>]*>', raw_xml, re.I):
            ir_m = re.search(r'\bidref\s*=\s*["\']([^"\']+)["\']', sp, re.I)
            ln_m = re.search(r'\blinear\s*=\s*["\']([^"\']+)["\']', sp, re.I)
            if ir_m:
                info['spine'].append({
                    'idref': ir_m.group(1),
                    'linear': (ln_m.group(1).lower() != 'no') if ln_m else True
                })

    resolved_spine = []
    seen_hrefs = set()
    for item in info['spine']:
        m = info['manifest'].get(item['idref'])
        if not m:
            continue
        href = m['href']
        href_key = href.lower()
        if href_key in seen_hrefs:
            continue
        seen_hrefs.add(href_key)
        resolved_spine.append({'href': href, 'linear': item['linear'], 'media_type': m['media_type']})
    info['spine'] = resolved_spine

    if not info['cover_href'] and cover_meta_id:
        cm_item = info['manifest'].get(cover_meta_id)
        if cm_item and cm_item['href'].lower().endswith(_IMG_EXT):
            info['cover_href'] = cm_item['href']
    if not info['cover_href']:
        for m in info['manifest'].values():
            low = m['href'].lower()
            if low.endswith(_IMG_EXT) and 'cover' in posixpath.basename(low):
                info['cover_href'] = m['href']
                break
    if not info['ncx_href'] and ncx_id and ncx_id in info['manifest']:
        info['ncx_href'] = info['manifest'][ncx_id]['href']

    return info


class _NavTocParser:
    """解析 EPUB3 nav.xhtml 中的 <nav epub:type="toc"> 链接（零依赖）。"""

    def __init__(self):
        self.in_toc_nav = False
        self.nav_depth = 0
        self.in_a = False
        self.cur_href = ''
        self.cur_buf = []
        self.entries = []
        self.fallback_entries = []

    def handle_starttag(self, tag, attrs):
        t = tag.lower()
        ad = {k.lower(): (v or '') for k, v in attrs}
        if t == 'nav':
            ep_type = ad.get('epub:type', '') + ' ' + ad.get('role', '') + ' ' + ad.get('id', '')
            if 'toc' in ep_type.lower():
                self.in_toc_nav = True
                self.nav_depth = 1
            elif self.in_toc_nav:
                self.nav_depth += 1
        elif t == 'a':
            href = ad.get('href', '').strip()
            if href:
                self.in_a = True
                self.cur_href = href
                self.cur_buf = []

    def handle_endtag(self, tag):
        t = tag.lower()
        if t == 'nav' and self.in_toc_nav:
            self.nav_depth -= 1
            if self.nav_depth <= 0:
                self.in_toc_nav = False
        elif t == 'a' and self.in_a:
            label = _clean_title(''.join(self.cur_buf))
            if label and self.cur_href:
                if self.in_toc_nav:
                    self.entries.append((self.cur_href, label))
                else:
                    self.fallback_entries.append((self.cur_href, label))
            self.in_a = False
            self.cur_href = ''
            self.cur_buf = []

    def handle_data(self, data):
        if self.in_a:
            self.cur_buf.append(data)


def _parse_toc(resolver: ZipResolver, opf_info: dict) -> dict[str, list[tuple[str, str]]]:
    """解析 EPUB3 nav / EPUB2 ncx，返回 {norm_href.lower(): [(frag, label), ...]}。"""
    toc_map: dict[str, list[tuple[str, str]]] = {}

    def _add(base_dir: str, raw_href: str, label: str):
        label = _clean_title(label)
        if not label or not raw_href:
            return
        if _NOISE_TITLE_RE.match(label):
            return
        file_href, frag = _split_href_frag(base_dir, raw_href)
        if not file_href:
            return
        key = file_href.lower()
        arr = toc_map.setdefault(key, [])
        if any(f == frag and _title_key(lb) == _title_key(label) for f, lb in arr):
            return
        arr.append((frag, label))

    nav_href = opf_info.get('nav_href') or ''
    if nav_href:
        nav_html = resolver.read_text(nav_href)
        if nav_html:
            nav_dir = posixpath.dirname(nav_href)
            p = _NavTocParser()
            try:
                _feed_html(nav_html, p)
            except Exception:
                pass
            rows = p.entries or p.fallback_entries
            for href, label in rows:
                _add(nav_dir, href, label)

    if not toc_map:
        ncx_href = opf_info.get('ncx_href') or ''
        if not ncx_href:
            for name in resolver.exact:
                if name.lower().endswith('.ncx'):
                    ncx_href = name
                    break
        if ncx_href:
            ncx_xml = resolver.read_text(ncx_href)
            if ncx_xml:
                ncx_dir = posixpath.dirname(ncx_href)
                parsed = False
                try:
                    root = ET.fromstring(_CTRL_RE.sub('', ncx_xml))
                    parsed = True

                    def _walk_np(elem):
                        for child in elem:
                            if _strip_ns(child.tag) == 'navpoint':
                                label = ''
                                src = ''
                                for sub in child:
                                    st = _strip_ns(sub.tag)
                                    if st == 'navlabel':
                                        label = ''.join(sub.itertext()).strip()
                                    elif st == 'content':
                                        src = (sub.attrib.get('src') or '').strip()
                                if label and src:
                                    _add(ncx_dir, src, label)
                                _walk_np(child)
                            else:
                                _walk_np(child)

                    _walk_np(root)
                except Exception:
                    pass

                if not parsed:
                    for block in re.findall(r'<navPoint\b[^>]*>.*?</navPoint>', ncx_xml, re.S | re.I):
                        lm = re.search(r'<text[^>]*>(.*?)</text>', block, re.S | re.I)
                        sm = re.search(r'<content\b[^>]*src\s*=\s*["\']([^"\']+)["\']', block, re.I)
                        if lm and sm:
                            _add(ncx_dir, sm.group(1), re.sub(r'<[^>]+>', '', lm.group(1)))

    return toc_map


# ── 阶段 3 & 4：HTML 块级状态机提取纯净段落与锚点分章 ──────────────────────────

_SKIP_TAGS = {'head', 'script', 'style', 'svg', 'noscript', 'rt', 'rp', 'iframe', 'object', 'audio', 'video'}
_BLOCK_TAGS = {
    'p', 'div', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
    'li', 'blockquote', 'pre', 'tr', 'dt', 'dd',
    'section', 'article', 'header', 'footer', 'figure', 'figcaption'
}
_HEADING_TAGS = {'h1', 'h2', 'h3', 'h4'}
# 严格匹配标题语义类（不把 chapter/part 这类外层章节容器 class 当成标题类，防污染内部 <p>！）
_TITLE_CLASS_RE = re.compile(
    r'(?:^|[\s_-])(?:biaoti|chap(?:ter)?[-_]?title|sec(?:tion)?[-_]?title|book[-_]?title|'
    r'part[-_]?title|zhangjie[-_]?title|heading\d*|sub[-_]?title|title\d*)(?:$|[\s_\-\d])',
    re.I
)
_HIDDEN_STYLE_RE = re.compile(r'display\s*:\s*none|visibility\s*:\s*hidden', re.I)


class BlockExtractor:
    """
    将单个 XHTML/HTML 文档还原为有序事件流（零依赖，绝不发生外层容器类泄漏到子 <p>）：
      - ('anchor', toc_label)    ← 命中该文件内 TOC #id 锚点
      - ('heading', text, level) ← 命中 h1-h4 或标题语义短块
      - ('para', text)           ← 清洗后的正文段落
    """

    def __init__(self, anchor_map: dict[str, str] | None = None):
        self.anchor_map = anchor_map or {}
        self.used_anchors = set()
        self.events = []
        self.img_count = 0

        self._skip_depth = 0
        self._buf = []
        self._cur_heading_level = 0
        self._cur_is_title_cls = False
        self._block_stack = []

    def _flush(self):
        if not self._buf:
            return
        raw = ''.join(self._buf)
        self._buf = []
        cleaned = _clean_line(raw)
        if not cleaned:
            return
        if _PROMO_LINE_RE.match(cleaned):
            return
        if self._cur_heading_level > 0 and len(cleaned) <= 80:
            self.events.append(('heading', cleaned, self._cur_heading_level))
        elif self._cur_is_title_cls and len(cleaned) <= 60:
            self.events.append(('heading', cleaned, 3))
        else:
            self.events.append(('para', cleaned))

    def _check_anchor(self, ad: dict[str, str]):
        for attr in ('id', 'name'):
            val = ad.get(attr, '').strip()
            if val and val in self.anchor_map and val not in self.used_anchors:
                self._flush()
                self.used_anchors.add(val)
                self.events.append(('anchor', self.anchor_map[val]))

    def handle_starttag(self, tag, attrs):
        t = tag.lower()
        ad = {k.lower(): (v or '') for k, v in attrs}

        if self._skip_depth > 0:
            if t not in _VOID_TAGS:
                self._skip_depth += 1
            return

        ep_type = (ad.get('epub:type', '') + ' ' + ad.get('role', '')).lower()
        style = ad.get('style', '')
        if t in _SKIP_TAGS or _HIDDEN_STYLE_RE.search(style) or (t == 'aside' and ('footnote' in ep_type or 'rearnote' in ep_type)):
            if t not in _VOID_TAGS:
                self._skip_depth = 1
            return

        if t == 'img' or t == 'image':
            self.img_count += 1
            return

        if t == 'br' or t == 'hr':
            self._flush()
            return

        self._check_anchor(ad)

        if t in _BLOCK_TAGS:
            self._flush()
            lvl = int(t[1]) if t in _HEADING_TAGS else 0
            cls = ad.get('class', '')
            # 容器标签 <section>/<article> 不应把标题态注入内部正文
            is_title_cls = bool(cls and t not in ('section', 'article') and _TITLE_CLASS_RE.search(cls))
            self._block_stack.append((t, self._cur_heading_level, self._cur_is_title_cls))
            # 显式覆写为当前块的语义（严禁把外层 div 的 title 类泄漏给内部子 <p>！）
            self._cur_heading_level = lvl
            self._cur_is_title_cls = is_title_cls

    def handle_endtag(self, tag):
        t = tag.lower()
        if self._skip_depth > 0:
            if t not in _VOID_TAGS:
                self._skip_depth -= 1
            return

        if t in _BLOCK_TAGS:
            self._flush()
            while self._block_stack:
                popped_t, prev_lvl, prev_cls = self._block_stack.pop()
                self._cur_heading_level = prev_lvl
                self._cur_is_title_cls = prev_cls
                if popped_t == t:
                    break

    def handle_data(self, data):
        if self._skip_depth > 0:
            return
        self._buf.append(data)

    def finalize(self):
        self._flush()


# ── 主解包重构流程（统一支持 EPUB / AZW3 / KF8 / MOBI / PalmDOC） ────────────

def _save_validated_cover(cdata: bytes, ext_hint: str, cover_out_path: str) -> tuple[str, int, int]:
    if not cover_out_path or not cdata or len(cdata) < 4096:
        return '', 0, 0
    cw, ch = _probe_image_dims(cdata)
    if not ((cw >= 120 and ch >= 120) or (cw == 0 and len(cdata) >= 15360)):
        return '', 0, 0
    ext = (ext_hint or '').lower()
    if ext not in _IMG_EXT:
        ext = '.jpg'
    final_cover = cover_out_path
    if not final_cover.lower().endswith(_IMG_EXT):
        final_cover = final_cover + ext
    os.makedirs(os.path.dirname(os.path.abspath(final_cover)), exist_ok=True)
    with open(final_cover, 'wb') as cf:
        cf.write(cdata)
    return final_cover, cw, ch


def _finalize_sections_to_txt(
    raw_items: list[dict],
    out_txt_path: str,
    book_title: str,
    book_author: str,
    book_lang: str,
    extracted_cover: str,
    cover_w: int,
    cover_h: int,
    source_format: str = 'epub',
    warnings: list[str] | None = None,
) -> dict:
    """将统一 HTML 分节列表清洗、去噪、分章并原子落盘为 UTF-8 纯净 TXT + 1-indexed 章节表。"""
    sections = []
    total_images = 0
    warn_list = list(warnings or [])
    fmt_label = 'EPUB' if source_format == 'epub' else source_format.upper()

    for item in raw_items:
        href = item.get('href', '')
        raw_html = item.get('html', '')
        if not raw_html:
            continue
        if item.get('is_toc_like'):
            continue

        file_level_title = item.get('file_title', '') or ''
        anchor_map = item.get('anchor_map') or {}

        extractor = BlockExtractor(anchor_map=anchor_map)
        try:
            _feed_html(raw_html, extractor)
        except Exception as exc:
            warn_list.append(f'解析部分章节异常 ({posixpath.basename(href) or "section"}): {exc}')
        extractor.finalize()
        total_images += extractor.img_count

        page_text_len = sum(len(ev[1]) for ev in extractor.events if ev[0] in ('para', 'heading'))
        if page_text_len == 0:
            continue

        first_heading = next((ev[1] for ev in extractor.events if ev[0] == 'heading'), '')
        is_noise_name = bool(href and _NOISE_FILE_RE.search(href))
        is_noise_heading = bool(first_heading and _NOISE_TITLE_RE.match(first_heading))
        if (is_noise_name or is_noise_heading or not item.get('linear', True)) and page_text_len < 600:
            continue

        # 按 anchor 事件切分（支持单 HTML 多章打包 & Kindle NCX/filepos 精确分章！）
        if anchor_map and any(ev[0] == 'anchor' for ev in extractor.events):
            cur_sec = None
            for ev in extractor.events:
                kind = ev[0]
                if kind == 'anchor':
                    if cur_sec and cur_sec['blocks']:
                        t_fin, p_fin = _dedup_section_leading(cur_sec['title'], cur_sec['blocks'])
                        if p_fin:
                            sections.append({'title': t_fin, 'paras': p_fin})
                    cur_sec = {'title': ev[1], 'blocks': []}
                elif kind in ('heading', 'para'):
                    if cur_sec is None:
                        cur_sec = {'title': file_level_title or (ev[1] if kind == 'heading' else first_heading) or '', 'blocks': []}
                    cur_sec['blocks'].append((kind, ev[1]))
            if cur_sec and cur_sec['blocks']:
                t_fin, p_fin = _dedup_section_leading(cur_sec['title'], cur_sec['blocks'])
                if p_fin:
                    sections.append({'title': t_fin, 'paras': p_fin})
        else:
            raw_blocks = [(ev[0], ev[1]) for ev in extractor.events if ev[0] in ('heading', 'para')]
            sec_title, paras = _dedup_section_leading(file_level_title or first_heading or '', raw_blocks)

            if not paras:
                continue

            if sec_title and not _NOISE_TITLE_RE.match(sec_title):
                sections.append({'title': sec_title, 'paras': paras})
            elif sections:
                sections[-1]['paras'].extend(paras)
            else:
                sections.append({'title': '', 'paras': paras})

    total_chars = sum(sum(len(p) for p in s['paras']) for s in sections)
    if total_chars < 200 and total_images >= 5:
        return {
            'success': False,
            'is_image_only': True,
            'error': f'该 {fmt_label} 为纯图片扫描版（仅检测到 {total_chars} 字、{total_images} 张图片），无法提取纯文字重排，请改选另一版本。'
        }
    if total_chars == 0 or not sections:
        return {'success': False, 'error': f'未能从 {fmt_label} 中提取到有效正文内容'}

    if len(sections) <= 2 and total_chars > 8000:
        flat_paras = []
        for s in sections:
            if s['title']:
                flat_paras.append(s['title'])
            flat_paras.extend(s['paras'])
        re_sections = []
        cur = None
        for p in flat_paras:
            if len(p) <= 50 and _FALLBACK_CH_RE.match(p):
                if cur and cur['paras']:
                    re_sections.append(cur)
                cur = {'title': p, 'paras': []}
            else:
                if cur is None:
                    cur = {'title': '序', 'paras': []}
                cur['paras'].append(p)
        if cur and cur['paras']:
            re_sections.append(cur)
        if len(re_sections) >= 3:
            sections = re_sections

    final_sections = []
    for idx, s in enumerate(sections, 1):
        paras = [p for p in s['paras'] if p]
        if not paras:
            continue
        t = _clean_title(s['title'])
        if not t:
            t = book_title if len(sections) == 1 else f'第 {idx} 节'
        final_sections.append({'title': t, 'paras': paras})

    if not final_sections:
        return {'success': False, 'error': '提取后无有效章节'}

    txt_lines = []
    chapters = []
    for idx, sec in enumerate(final_sections):
        if idx > 0:
            txt_lines.append('')
            txt_lines.append('')
        title_line_no = len(txt_lines) + 1
        txt_lines.append(sec['title'])
        txt_lines.append('')
        for p in sec['paras']:
            txt_lines.append(p)
            txt_lines.append('')
        chapters.append({
            'title': sec['title'],
            'line': title_line_no
        })

    os.makedirs(os.path.dirname(os.path.abspath(out_txt_path)), exist_ok=True)
    tmp_txt = out_txt_path + '.tmp'
    with open(tmp_txt, 'w', encoding='utf-8', newline='\n') as f:
        f.write('\n'.join(txt_lines).rstrip() + '\n')
    os.replace(tmp_txt, out_txt_path)

    return {
        'success': True,
        'source_format': source_format,
        'txt_path': os.path.abspath(out_txt_path),
        'title': book_title,
        'author': book_author,
        'language': book_lang,
        'cover_path': os.path.abspath(extracted_cover) if extracted_cover else '',
        'cover_width': cover_w,
        'cover_height': cover_h,
        'chapters': chapters,
        'chapter_count': len(chapters),
        'total_chars': total_chars,
        'total_lines': len(txt_lines),
        'warnings': warn_list[:10],
        'is_image_only': False
    }


def _unpack_kindle_to_txt(book_path: str, out_txt_path: str, cover_out_path: str = '') -> dict:
    # 确保同目录 kindle_unpack.py 可被正常导入（兼容打包态与跨工作目录调用）
    script_dir = os.path.dirname(os.path.abspath(__file__))
    if script_dir not in sys.path:
        sys.path.insert(0, script_dir)
    try:
        import kindle_unpack
    except Exception as exc:
        return {'success': False, 'error': f'缺少 Kindle 解包组件 (kindle_unpack.py): {exc}'}

    try:
        data = kindle_unpack.unpack_kindle_container(book_path)
    except kindle_unpack.KindleDRMError as exc:
        return {'success': False, 'is_drm': True, 'error': str(exc)}
    except Exception as exc:
        return {'success': False, 'error': f'Kindle (AZW3/MOBI) 解包失败: {exc}'}

    fallback_stem = os.path.splitext(os.path.basename(book_path))[0]
    book_title = data.get('title') or fallback_stem
    book_author = data.get('author') or ''
    book_lang = data.get('language') or ''

    extracted_cover, cover_w, cover_h = _save_validated_cover(
        data.get('cover_bytes') or b'',
        data.get('cover_ext') or '.jpg',
        cover_out_path,
    )

    raw_items = []
    for sec in data.get('sections') or []:
        raw_items.append({
            'href': sec.get('href', ''),
            'html': sec.get('html', ''),
            'anchor_map': sec.get('anchor_map') or {},
            'file_title': sec.get('file_title', ''),
            'linear': True,
            'is_toc_like': bool(sec.get('is_toc_like')),
        })

    return _finalize_sections_to_txt(
        raw_items=raw_items,
        out_txt_path=out_txt_path,
        book_title=book_title,
        book_author=book_author,
        book_lang=book_lang,
        extracted_cover=extracted_cover,
        cover_w=cover_w,
        cover_h=cover_h,
        source_format=data.get('format') or 'kf8',
        warnings=data.get('warnings') or [],
    )


def unpack_epub_to_txt(epub_path: str, out_txt_path: str, cover_out_path: str = '') -> dict:
    if not os.path.isfile(epub_path):
        return {'success': False, 'error': f'电子书文件不存在: {epub_path}'}

    # 按魔数自动分流：Kindle PalmDB (AZW3/MOBI/KF8) vs ZIP (EPUB)
    ext_low = os.path.splitext(epub_path)[1].lower()
    is_zip = zipfile.is_zipfile(epub_path)
    if not is_zip:
        script_dir = os.path.dirname(os.path.abspath(__file__))
        if script_dir not in sys.path:
            sys.path.insert(0, script_dir)
        is_kindle = ext_low in ('.azw3', '.mobi', '.kf8', '.azw', '.prc')
        if not is_kindle:
            try:
                import kindle_unpack
                is_kindle = kindle_unpack.is_kindle_file(epub_path)
            except Exception:
                is_kindle = False
        if is_kindle:
            return _unpack_kindle_to_txt(epub_path, out_txt_path, cover_out_path)

    try:
        zf = zipfile.ZipFile(epub_path, 'r')
    except Exception as exc:
        return {'success': False, 'error': f'无法打开 EPUB 压缩包: {exc}'}

    with zf:
        resolver = ZipResolver(zf)
        opf_path = _find_opf_path(resolver)
        opf_info = _parse_opf(resolver, opf_path) if opf_path else {
            'title': '', 'author': '', 'language': '', 'manifest': {},
            'spine': [], 'cover_href': '', 'nav_href': '', 'ncx_href': ''
        }

        fallback_stem = os.path.splitext(os.path.basename(epub_path))[0]
        book_title = opf_info.get('title') or fallback_stem
        book_author = opf_info.get('author') or ''
        book_lang = opf_info.get('language') or ''

        extracted_cover, cover_w, cover_h = '', 0, 0
        if cover_out_path and opf_info.get('cover_href'):
            cdata = resolver.read_bytes(opf_info['cover_href'])
            extracted_cover, cover_w, cover_h = _save_validated_cover(
                cdata,
                os.path.splitext(opf_info['cover_href'])[1].lower(),
                cover_out_path,
            )

        spine = opf_info.get('spine') or []
        if not spine:
            html_files = [
                n for n in sorted(resolver.exact, key=_natural_sort_key)
                if re.search(r'\.x?html?$', n, re.I) and not n.startswith('__MACOSX/')
            ]
            spine = [{'href': h, 'linear': True, 'media_type': 'application/xhtml+xml'} for h in html_files]

        if not spine:
            return {'success': False, 'error': 'EPUB 内未找到任何可读取的正文 HTML 文件'}

        toc_map = _parse_toc(resolver, opf_info)
        nav_norm = (opf_info.get('nav_href') or '').lower()

        raw_items = []
        for entry in spine:
            href = entry['href']
            if not href:
                continue
            if nav_norm and href.lower() == nav_norm:
                continue
            raw_html = resolver.read_text(href)
            if not raw_html:
                continue
            toc_entries = toc_map.get(href.lower()) or []
            file_level_title = ''
            anchor_map = {}
            for frag, lbl in toc_entries:
                if frag:
                    anchor_map[frag] = lbl
                elif not file_level_title:
                    file_level_title = lbl
            raw_items.append({
                'href': href,
                'html': raw_html,
                'anchor_map': anchor_map,
                'file_title': file_level_title,
                'linear': entry.get('linear', True),
                'is_toc_like': False,
            })

        return _finalize_sections_to_txt(
            raw_items=raw_items,
            out_txt_path=out_txt_path,
            book_title=book_title,
            book_author=book_author,
            book_lang=book_lang,
            extracted_cover=extracted_cover,
            cover_w=cover_w,
            cover_h=cover_h,
            source_format='epub',
            warnings=[],
        )


unpack_ebook_to_txt = unpack_epub_to_txt


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description='EasyPub EPUB 解包重构 TXT + 精确分章提取器')
    ap.add_argument('epub_path', help='源 EPUB 文件路径')
    ap.add_argument('--out-txt', required=True, help='输出重排 TXT 路径')
    ap.add_argument('--cover-out', default='', help='可选：提取封面输出路径（不含或含扩展名均可）')
    ap.add_argument('--json', action='store_true', help='以 JSON 打印结果')
    args = ap.parse_args(argv)

    res = unpack_epub_to_txt(args.epub_path, args.out_txt, args.cover_out)
    print(json.dumps(res, ensure_ascii=False))
    return 0 if res.get('success') else 1


if __name__ == '__main__':
    raise SystemExit(main())

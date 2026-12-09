#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
مولّد QR لمنيو المطعم — بايثون خالص، من غير أي مكتبة خارجية.

    python3 tools/make_qr.py https://example.github.io/qr-menu/
    python3 tools/make_qr.py https://example.github.io/qr-menu/ --out qr-menu.png --size 1600
    python3 tools/make_qr.py https://example.github.io/qr-menu/ --dark 1a1613

بيطلع صورة PNG أبيض وأسود، دقتها كفاية للطباعة (٤ سم × ٤ سم على الأقل).
"""

import argparse
import struct
import sys
import zlib

# ----------------------------------------------------------------------------
# جداول QR (مستوى تصحيح M، النسخ 1..15)
# (عدد كلمات التصحيح في البلوك، بلوكات المجموعة 1، بيانات المجموعة 1،
#  بلوكات المجموعة 2، بيانات المجموعة 2)
# ----------------------------------------------------------------------------
RS_M = {
    1: (10, 1, 16, 0, 0),
    2: (16, 1, 28, 0, 0),
    3: (26, 1, 44, 0, 0),
    4: (18, 2, 32, 0, 0),
    5: (24, 2, 43, 0, 0),
    6: (16, 4, 27, 0, 0),
    7: (18, 4, 31, 0, 0),
    8: (22, 2, 38, 2, 39),
    9: (22, 3, 36, 2, 37),
    10: (26, 4, 43, 1, 44),
    11: (30, 1, 50, 4, 51),
    12: (22, 6, 36, 2, 37),
    13: (22, 8, 37, 1, 38),
    14: (24, 4, 40, 5, 41),
    15: (24, 5, 41, 5, 42),
}

ALIGN = {
    1: [], 2: [6, 18], 3: [6, 22], 4: [6, 26], 5: [6, 30], 6: [6, 34],
    7: [6, 22, 38], 8: [6, 24, 42], 9: [6, 26, 46], 10: [6, 28, 50],
    11: [6, 30, 54], 12: [6, 32, 58], 13: [6, 34, 62], 14: [6, 26, 46, 66],
    15: [6, 26, 48, 70],
}

ECL_M_BITS = 0b00  # مستوى M

# ----------------------------------------------------------------------------
# حساب جالوا (GF 256) وريد-سولومون
# ----------------------------------------------------------------------------
EXP = [0] * 512
LOG = [0] * 256


def _init_gf():
    x = 1
    for i in range(255):
        EXP[i] = x
        LOG[x] = i
        x <<= 1
        if x & 0x100:
            x ^= 0x11D
    for i in range(255, 512):
        EXP[i] = EXP[i - 255]


_init_gf()


def _mul(a, b):
    if a == 0 or b == 0:
        return 0
    return EXP[LOG[a] + LOG[b]]


def _rs_generator(n):
    g = [1]
    for i in range(n):
        g2 = [0] * (len(g) + 1)
        for j, c in enumerate(g):
            g2[j] ^= c
            g2[j + 1] ^= _mul(c, EXP[i])
        g = g2
    return g


def _rs_encode(data, n):
    gen = _rs_generator(n)
    res = list(data) + [0] * n
    for i in range(len(data)):
        coef = res[i]
        if coef:
            for j in range(1, len(gen)):
                res[i + j] ^= _mul(gen[j], coef)
    return res[len(data):]


# ----------------------------------------------------------------------------
# تجهيز البيانات
# ----------------------------------------------------------------------------
def _data_codewords(version):
    ec, b1, d1, b2, d2 = RS_M[version]
    return b1 * d1 + b2 * d2


def _pick_version(nbytes):
    for v in range(1, 16):
        count_bits = 8 if v < 10 else 16
        need = 4 + count_bits + nbytes * 8
        if need <= _data_codewords(v) * 8:
            return v
    raise ValueError("النص طويل زيادة على المولّد ده (الحد حوالي ٤٠٠ حرف)")


def _encode_bytes(payload, version):
    cap = _data_codewords(version) * 8
    bits = []

    def put(val, n):
        for i in range(n - 1, -1, -1):
            bits.append((val >> i) & 1)

    put(0b0100, 4)                       # وضع البايت
    put(len(payload), 8 if version < 10 else 16)
    for byte in payload:
        put(byte, 8)

    bits.extend([0] * min(4, cap - len(bits)))
    while len(bits) % 8:
        bits.append(0)

    words = [int("".join(map(str, bits[i:i + 8])), 2) for i in range(0, len(bits), 8)]
    pad = (0xEC, 0x11)
    k = 0
    while len(words) < _data_codewords(version):
        words.append(pad[k % 2])
        k += 1
    return words


def _interleave(words, version):
    ec_n, b1, d1, b2, d2 = RS_M[version]
    blocks = []
    pos = 0
    for count, dc in ((b1, d1), (b2, d2)):
        for _ in range(count):
            chunk = words[pos:pos + dc]
            pos += dc
            blocks.append((chunk, _rs_encode(chunk, ec_n)))

    out = []
    longest = max(len(d) for d, _ in blocks)
    for i in range(longest):
        for data, _ in blocks:
            if i < len(data):
                out.append(data[i])
    for i in range(ec_n):
        for _, ec in blocks:
            out.append(ec[i])
    return out


# ----------------------------------------------------------------------------
# رسم المصفوفة
# ----------------------------------------------------------------------------
def _bch(data, poly, deg):
    d = data << deg
    while d.bit_length() - 1 >= deg:
        d ^= poly << (d.bit_length() - 1 - deg)
    return (data << deg) | d


MASKS = [
    lambda x, y: (x + y) % 2 == 0,
    lambda x, y: y % 2 == 0,
    lambda x, y: x % 3 == 0,
    lambda x, y: (x + y) % 3 == 0,
    lambda x, y: (x // 3 + y // 2) % 2 == 0,
    lambda x, y: (x * y) % 2 + (x * y) % 3 == 0,
    lambda x, y: ((x * y) % 2 + (x * y) % 3) % 2 == 0,
    lambda x, y: ((x + y) % 2 + (x * y) % 3) % 2 == 0,
]


def _base_matrix(version):
    size = 17 + 4 * version
    m = [[None] * size for _ in range(size)]

    def finder(cx, cy):
        for dy in range(-1, 8):
            for dx in range(-1, 8):
                x, y = cx + dx, cy + dy
                if 0 <= x < size and 0 <= y < size:
                    inner = (2 <= dx <= 4 and 2 <= dy <= 4)
                    ring = dx in (0, 6) or dy in (0, 6)
                    m[y][x] = bool(0 <= dx <= 6 and 0 <= dy <= 6 and (inner or ring))

    finder(0, 0)
    finder(size - 7, 0)
    finder(0, size - 7)

    for i in range(8, size - 8):
        m[6][i] = i % 2 == 0
        m[i][6] = i % 2 == 0

    pos = ALIGN[version]
    if pos:
        last = pos[-1]
        for r in pos:
            for c in pos:
                if (r == 6 and c == 6) or (r == 6 and c == last) or (r == last and c == 6):
                    continue
                for dy in range(-2, 3):
                    for dx in range(-2, 3):
                        m[r + dy][c + dx] = max(abs(dx), abs(dy)) != 1

    # مكان معلومات الشكل + المربع الداكن
    for i in range(9):
        if m[8][i] is None:
            m[8][i] = False
        if m[i][8] is None:
            m[i][8] = False
    for i in range(8):
        m[8][size - 1 - i] = False
        m[size - 1 - i][8] = False
    m[size - 8][8] = True

    # معلومات النسخة
    if version >= 7:
        bits = _bch(version, 0x1F25, 12)
        for i in range(18):
            bit = (bits >> i) & 1 == 1
            a = size - 11 + i % 3
            b = i // 3
            m[b][a] = bit
            m[a][b] = bit

    return m


def _place_data(m, codewords):
    size = len(m)
    total = len(codewords) * 8
    idx = 0
    filled = []
    right = size - 1
    while right >= 1:
        if right == 6:
            right = 5
        for vert in range(size):
            for j in range(2):
                x = right - j
                upward = ((right + 1) & 2) == 0
                y = (size - 1 - vert) if upward else vert
                if m[y][x] is None:
                    bit = False
                    if idx < total:
                        bit = (codewords[idx >> 3] >> (7 - (idx & 7))) & 1 == 1
                        idx += 1
                    m[y][x] = bit
                    filled.append((x, y))
        right -= 2
    return filled


def _penalty(m):
    size = len(m)
    score = 0

    # 1) خمس خانات ورا بعض بنفس اللون
    for line in list(m) + [list(col) for col in zip(*m)]:
        run = 1
        for i in range(1, size):
            if line[i] == line[i - 1]:
                run += 1
            else:
                if run >= 5:
                    score += 3 + (run - 5)
                run = 1
        if run >= 5:
            score += 3 + (run - 5)

    # 2) مربعات 2×2
    for y in range(size - 1):
        for x in range(size - 1):
            v = m[y][x]
            if v == m[y][x + 1] == m[y + 1][x] == m[y + 1][x + 1]:
                score += 3

    # 3) نمط 1:1:3:1:1 شبه الفايندر
    pat1 = [True, False, True, True, True, False, True, False, False, False, False]
    pat2 = list(reversed(pat1))
    for line in list(m) + [list(col) for col in zip(*m)]:
        for i in range(size - 10):
            seg = line[i:i + 11]
            if seg == pat1 or seg == pat2:
                score += 40

    # 4) نسبة السواد
    dark = sum(1 for row in m for cell in row if cell)
    ratio = dark * 100 // (size * size)
    score += 10 * (abs(ratio - 50) // 5)
    return score


def _apply_format(m, mask):
    size = len(m)
    bits = _bch((ECL_M_BITS << 3) | mask, 0x537, 10) ^ 0x5412
    for i in range(15):
        bit = (bits >> i) & 1 == 1
        if i < 6:
            m[i][8] = bit
        elif i == 6:
            m[7][8] = bit
        elif i == 7:
            m[8][8] = bit
        elif i == 8:
            m[8][7] = bit
        else:
            m[8][14 - i] = bit
        if i < 8:
            m[8][size - 1 - i] = bit
        else:
            m[size - 15 + i][8] = bit


def make_matrix(text):
    """يرجّع مصفوفة True/False (True = مربع أسود) للكود."""
    payload = text.encode("utf-8")
    version = _pick_version(len(payload))
    words = _interleave(_encode_bytes(payload, version), version)

    best = None
    for mask in range(8):
        m = _base_matrix(version)
        filled = _place_data(m, words)
        for x, y in filled:
            if MASKS[mask](x, y):
                m[y][x] = not m[y][x]
        _apply_format(m, mask)
        score = _penalty(m)
        if best is None or score < best[0]:
            best = (score, m)
    return best[1]


# ----------------------------------------------------------------------------
# كتابة PNG (رمادي ٨ بت، من غير مكتبات)
# ----------------------------------------------------------------------------
def _chunk(tag, data):
    return (struct.pack(">I", len(data)) + tag + data
            + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF))


def write_png(matrix, path, target=1200, border=4, dark=(26, 22, 19), light=(255, 255, 255)):
    """يرسم المصفوفة في صورة PNG (RGB، من غير أي مكتبة)."""
    modules = len(matrix) + border * 2
    scale = max(1, target // modules)
    dim = modules * scale
    dk = bytes(dark)
    lt = bytes(light)
    blank = lt * dim

    rows = []
    for my in range(modules):
        if my < border or my >= modules - border:
            raw = blank
        else:
            row = matrix[my - border]
            edge = lt * (border * scale)
            parts = [edge]
            for cell in row:
                parts.append((dk if cell else lt) * scale)
            parts.append(edge)
            raw = b"".join(parts)
        line = b"\x00" + raw
        for _ in range(scale):
            rows.append(line)

    ihdr = struct.pack(">IIBBBBB", dim, dim, 8, 2, 0, 0, 0)
    png = (b"\x89PNG\r\n\x1a\n"
           + _chunk(b"IHDR", ihdr)
           + _chunk(b"IDAT", zlib.compress(b"".join(rows), 9))
           + _chunk(b"IEND", b""))
    with open(path, "wb") as fh:
        fh.write(png)
    return dim


def write_svg(matrix, path, border=4, dark="#1a1613", light="#ffffff"):
    """نسخة SVG — بتكبر على أي مقاس طباعة من غير ما تتبكسل."""
    modules = len(matrix) + border * 2
    paths = []
    for y, row in enumerate(matrix):
        for x, cell in enumerate(row):
            if cell:
                paths.append("M%d %dh1v1h-1z" % (x + border, y + border))
    svg = (
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 %d %d" '
        'width="1200" height="1200" shape-rendering="crispEdges">'
        '<rect width="%d" height="%d" fill="%s"/>'
        '<path fill="%s" d="%s"/></svg>\n'
        % (modules, modules, modules, modules, light, dark, "".join(paths))
    )
    with open(path, "w", encoding="utf-8") as fh:
        fh.write(svg)
    return modules


def main(argv=None):
    ap = argparse.ArgumentParser(description="مولّد QR للمنيو (من غير مكتبات خارجية)")
    ap.add_argument("url", help="لينك المنيو")
    ap.add_argument("--out", default="qr-menu.png", help="اسم ملف الصورة")
    ap.add_argument("--size", type=int, default=1200, help="عرض الصورة بالبكسل")
    ap.add_argument("--border", type=int, default=4, help="الهامش الأبيض (بالوحدات)")
    ap.add_argument("--dark", default="1a1613", help="لون الكود RRGGBB")
    ap.add_argument("--svg", action="store_true", help="اطلع SVG كمان (فيكتور للطباعة)")
    args = ap.parse_args(argv)

    try:
        dark = tuple(int(args.dark[i:i + 2], 16) for i in (0, 2, 4))
    except ValueError:
        print("لون غير صالح:", args.dark, file=sys.stderr)
        return 2

    matrix = make_matrix(args.url)
    dim = write_png(matrix, args.out, args.size, args.border, dark)
    print("%s  %dx%d  (%d×%d وحدة)" % (args.out, dim, dim, len(matrix), len(matrix)))
    if args.svg:
        svg_path = args.out.rsplit(".", 1)[0] + ".svg"
        write_svg(matrix, svg_path, args.border, "#" + args.dark)
        print("%s  فيكتور" % svg_path)
    return 0


if __name__ == "__main__":
    sys.exit(main())

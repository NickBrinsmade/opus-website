#!/usr/bin/env python3
"""Write a QR code for a URL as a small SVG (no dependencies).

Used for the TestFlight QR on /access/ (desktop visitors scan it with their
iPhone). Re-run if the TestFlight link changes:

    python3 scripts/make-qr.py "https://testflight.apple.com/join/XXXX" public/img/testflight-qr.svg

Byte mode, error correction M, smallest version that fits (1-10), best of
the 8 masks by the standard penalty score. Follows the QR spec (ISO 18004);
structure after Project Nayuki's reference generator (MIT).
"""
import sys

# (ecc codewords per block, [num blocks]) for ECC level M, versions 1..10
ECC_M = {1: 10, 2: 16, 3: 26, 4: 18, 5: 24, 6: 16, 7: 18, 8: 22, 9: 22, 10: 26}
BLOCKS_M = {1: 1, 2: 1, 3: 1, 4: 2, 5: 2, 6: 4, 7: 4, 8: 4, 9: 5, 10: 5}
ECL_BITS_M = 0  # format bits for M


def raw_modules(ver):
    r = (16 * ver + 128) * ver + 64
    if ver >= 2:
        n = ver // 7 + 2
        r -= (25 * n - 10) * n - 55
        if ver >= 7:
            r -= 36
    return r


def data_codewords(ver):
    return raw_modules(ver) // 8 - ECC_M[ver] * BLOCKS_M[ver]


def gf_mul(x, y):
    z = 0
    for i in range(7, -1, -1):
        z = (z << 1) ^ ((z >> 7) * 0x11D)
        z ^= ((y >> i) & 1) * x
    return z & 0xFF


def rs_divisor(degree):
    res = [0] * (degree - 1) + [1]
    root = 1
    for _ in range(degree):
        for j in range(degree):
            res[j] = gf_mul(res[j], root)
            if j + 1 < degree:
                res[j] ^= res[j + 1]
        root = gf_mul(root, 0x02)
    return res


def rs_remainder(data, div):
    res = [0] * len(div)
    for b in data:
        factor = b ^ res.pop(0)
        res.append(0)
        for i, c in enumerate(div):
            res[i] ^= gf_mul(c, factor)
    return res


def encode(text):
    data = text.encode("utf-8")
    for ver in range(1, 11):
        cap_bits = data_codewords(ver) * 8
        cc_bits = 8 if ver <= 9 else 16
        if 4 + cc_bits + 8 * len(data) <= cap_bits:
            break
    else:
        raise SystemExit("text too long")
    bits = []

    def put(val, n):
        for i in range(n - 1, -1, -1):
            bits.append((val >> i) & 1)

    put(0b0100, 4)
    put(len(data), cc_bits)
    for b in data:
        put(b, 8)
    put(0, min(4, cap_bits - len(bits)))
    put(0, (-len(bits)) % 8)
    pad = 0xEC
    while len(bits) < cap_bits:
        put(pad, 8)
        pad ^= 0xEC ^ 0x11
    cw = [int("".join(map(str, bits[i:i + 8])), 2) for i in range(0, len(bits), 8)]

    # split into blocks, add ECC, interleave
    nblocks = BLOCKS_M[ver]
    ecc_len = ECC_M[ver]
    raw_cw = raw_modules(ver) // 8
    short_len = raw_cw // nblocks
    n_short = nblocks - raw_cw % nblocks
    div = rs_divisor(ecc_len)
    blocks = []
    k = 0
    for i in range(nblocks):
        dlen = short_len - ecc_len + (0 if i < n_short else 1)
        dat = cw[k:k + dlen]
        k += dlen
        ecc = rs_remainder(dat, div)
        if i < n_short:
            dat = dat + [None]
        blocks.append(dat + ecc)
    out = []
    for i in range(len(blocks[0])):
        for j, blk in enumerate(blocks):
            if blk[i] is not None:
                out.append(blk[i])
    return ver, out


class Grid:
    def __init__(self, ver):
        self.ver = ver
        self.size = ver * 4 + 17
        self.m = [[False] * self.size for _ in range(self.size)]
        self.fn = [[False] * self.size for _ in range(self.size)]

    def set_fn(self, x, y, dark):
        self.m[y][x] = dark
        self.fn[y][x] = True

    def draw_function_patterns(self):
        s = self.size
        for i in range(s):
            self.set_fn(6, i, i % 2 == 0)
            self.set_fn(i, 6, i % 2 == 0)
        for cx, cy in ((3, 3), (s - 4, 3), (3, s - 4)):
            for dy in range(-4, 5):
                for dx in range(-4, 5):
                    d = max(abs(dx), abs(dy))
                    x, y = cx + dx, cy + dy
                    if 0 <= x < s and 0 <= y < s:
                        self.set_fn(x, y, d not in (2, 4))
        pos = self.align_positions()
        n = len(pos)
        for i in range(n):
            for j in range(n):
                if (i == 0 and j == 0) or (i == 0 and j == n - 1) or (i == n - 1 and j == 0):
                    continue
                for dy in range(-2, 3):
                    for dx in range(-2, 3):
                        self.set_fn(pos[i] + dx, pos[j] + dy, max(abs(dx), abs(dy)) != 1)
        self.draw_format(0)
        self.draw_version()

    def align_positions(self):
        v = self.ver
        if v == 1:
            return []
        n = v // 7 + 2
        step = (v * 8 + n * 3 + 5) // (n * 4 - 4) * 2
        res = [6]
        for p in range(self.size - 7, 6, -step)[: n - 1]:
            res.insert(1, p)
        return res

    def draw_format(self, mask):
        data = ECL_BITS_M << 3 | mask
        rem = data
        for _ in range(10):
            rem = (rem << 1) ^ ((rem >> 9) * 0x537)
        bits = (data << 10 | rem) ^ 0x5412
        g = lambda i: (bits >> i) & 1 == 1
        s = self.size
        for i in range(6):
            self.set_fn(8, i, g(i))
        self.set_fn(8, 7, g(6))
        self.set_fn(8, 8, g(7))
        self.set_fn(7, 8, g(8))
        for i in range(9, 15):
            self.set_fn(14 - i, 8, g(i))
        for i in range(8):
            self.set_fn(s - 1 - i, 8, g(i))
        for i in range(8, 15):
            self.set_fn(8, s - 15 + i, g(i))
        self.set_fn(8, s - 8, True)

    def draw_version(self):
        if self.ver < 7:
            return
        rem = self.ver
        for _ in range(12):
            rem = (rem << 1) ^ ((rem >> 11) * 0x1F25)
        bits = self.ver << 12 | rem
        for i in range(18):
            b = (bits >> i) & 1 == 1
            a, c = self.size - 11 + i % 3, i // 3
            self.set_fn(a, c, b)
            self.set_fn(c, a, b)

    def draw_codewords(self, data):
        i = 0
        s = self.size
        right = s - 1
        while right >= 1:
            if right == 6:
                right = 5
            for vert in range(s):
                for j in range(2):
                    x = right - j
                    upward = ((right + 1) & 2) == 0
                    y = s - 1 - vert if upward else vert
                    if not self.fn[y][x] and i < len(data) * 8:
                        self.m[y][x] = (data[i >> 3] >> (7 - (i & 7))) & 1 == 1
                        i += 1
            right -= 2

    def apply_mask(self, mask):
        for y in range(self.size):
            for x in range(self.size):
                if self.fn[y][x]:
                    continue
                inv = [
                    (x + y) % 2 == 0,
                    y % 2 == 0,
                    x % 3 == 0,
                    (x + y) % 3 == 0,
                    (x // 3 + y // 2) % 2 == 0,
                    x * y % 2 + x * y % 3 == 0,
                    (x * y % 2 + x * y % 3) % 2 == 0,
                    ((x + y) % 2 + x * y % 3) % 2 == 0,
                ][mask]
                if inv:
                    self.m[y][x] = not self.m[y][x]

    def penalty(self):
        s, m, score = self.size, self.m, 0
        for rows in (m, [list(c) for c in zip(*m)]):
            for row in rows:
                run, prev = 0, None
                for v in row:
                    if v == prev:
                        run += 1
                    else:
                        if run >= 5:
                            score += run - 2
                        run, prev = 1, v
                if run >= 5:
                    score += run - 2
                line = "".join("1" if v else "0" for v in row)
                for pat in ("10111010000", "00001011101"):
                    start = line.find(pat)
                    while start != -1:
                        score += 40
                        start = line.find(pat, start + 1)
        for y in range(s - 1):
            for x in range(s - 1):
                c = m[y][x]
                if c == m[y][x + 1] == m[y + 1][x] == m[y + 1][x + 1]:
                    score += 3
        dark = sum(sum(r) for r in m)
        total = s * s
        k = (abs(dark * 20 - total * 10) + total - 1) // total - 1
        score += k * 10
        return score


def make(text):
    ver, data = encode(text)
    best, best_score = None, None
    for mask in range(8):
        g = Grid(ver)
        g.draw_function_patterns()
        g.draw_codewords(data)
        g.apply_mask(mask)
        g.draw_format(mask)
        sc = g.penalty()
        if best_score is None or sc < best_score:
            best, best_score = g, sc
    return best


def svg(g, border=4):
    s = g.size + border * 2
    path = []
    for y in range(g.size):
        for x in range(g.size):
            if g.m[y][x]:
                path.append(f"M{x + border},{y + border}h1v1h-1z")
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {s} {s}" shape-rendering="crispEdges">'
        f'<rect width="100%" height="100%" fill="#fff"/><path d="{"".join(path)}" fill="#000"/></svg>\n'
    )


if __name__ == "__main__":
    url, out = sys.argv[1], sys.argv[2]
    open(out, "w").write(svg(make(url)))
    print("wrote", out)

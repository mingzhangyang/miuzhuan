"""Characters the seal font lacks: simplified forms, usual seal-carving
substitutes, and characters put together from their seal components."""
import json

# Modern character -> the form carvers use for it, as an IDS or a character.
# Forms marked here are the 说文 head form or a customary loan.
SUBST = {
    '其': '箕', '的': '旳', '他': '佗', '你': '爾', '您': '⿱爾心', '她': '⿰女也', '们': '⿰人門', '們': '⿰人門',
    '那': '⿰冄邑', '前': '⿱止舟', '村': '⿰屯邑', '乘': '⿱入桀', '峰': '⿱山夆', '峯': '⿱山夆', '魏': '巍', '辉': '煇', '輝': '煇',
    '太': '泰', '座': '坐', '做': '作', '着': '箸', '著': '箸', '藏': '臧', '抱': '捊', '嘴': '觜', '沉': '沈', '岭': '⿱山領', '嶺': '⿱山領',
    '低': '氐', '倒': '到', '停': '亭', '影': '景', '映': '⿰日央', '燃': '然', '暮': '莫', '寞': '莫', '悬': '縣', '懸': '縣',
    '藤': '⿱艸滕', '梁': '梁', '蛇': '它', '猴': '⿰犬侯', '猿': '⿰犬袁', '蚁': '⿰虫義', '雪': '⿱雨彗', '雷': '⿱雨田', '雾': '⿱雨務', '霧': '⿱雨務',
    '霞': '⿱雨叚', '康': '⿱庚米', '鹏': '⿰朋鳥', '鵬': '⿰朋鳥', '蜂': '⿰虫夆', '锋': '⿰金夆', '鋒': '⿰金夆', '铭': '⿰金名', '銘': '⿰金名',
    '娜': '⿰女⿰冄邑', '莉': '⿱艸利', '琪': '⿰玉箕', '涛': '⿰水壽', '濤': '⿰水壽', '鑫': '⿱金⿰金金', '晖': '⿰日軍', '暉': '⿰日軍', '樱': '⿰木嬰', '櫻': '⿰木嬰',
    '阎': '⿵門臽', '閻': '⿵門臽', '廖': '⿸广翏', '凌': '⿰仌夌', '卞': '⿱⿱一人十', '床': '⿰爿木', '牀': '⿰爿木', '袜': '⿰衣末', '鞋': '⿰革圭', '裤': '⿰衣庫',
    '蛙': '⿰虫圭', '蚊': '⿰虫文', '虾': '⿰虫叚', '猫': '⿰豸苗', '貓': '⿰豸苗', '鸭': '⿰甲鳥', '鴨': '⿰甲鳥', '奖': '⿱將大', '獎': '⿱將犬', '希': '⿱爻巾', '星': '⿱日生',
    '于': '于', '里': '里', '郁': '郁', '姗': '姍', '杰': '傑', '群': '羣', '礼': '禮', '无': '無',
    '强': '彊', '強': '彊', '侯': '矦', '欢': '歡', '志': '志', '岳': '⿱丘山', '岩': '⿱山石', '亮': '⿱高儿', '晶': '⿱日⿰日日', '森': '⿱木⿰木木', '磊': '⿱石⿰石石', '淼': '⿱水⿰水水', '焱': '⿱火⿰火火',
    '钢': '⿰金⿵冂⿱北山', '鋼': '⿰金⿵冂⿱北山', '岗': '⿱山⿵冂⿱北山', '岡': '⿵冂⿱北山', '冈': '⿵冂⿱北山', '刚': '⿰⿵冂⿱北山刀', '剛': '⿰⿵冂⿱北山刀',
    '国': '國', '帅': '帥', '师': '師', '卫': '衛', '衞': '衛', '宝': '寶', '学': '學', '艺': '埶', '藝': '埶', '蕴': '⿱艸⿰水⿱囚皿', '韵': '⿰音勻', '韻': '⿰音員', '翠': '翠',
    '喂': '⿰口畏', '哪': '⿰口⿰冄邑', '挪': '⿰手⿰冄邑', '这': '⿰辵言', '這': '⿰辵言', '些': '⿱此二', '吗': '⿰口馬', '呢': '⿰口尼', '咖': '⿰口加', '啡': '⿰口非',
    '座': '坐', '剩': '⿰⿱入桀刀', '找': '⿰手戈', '桌': '⿱卓木', '椅': '⿰木奇', '茶': '荼', '酒': '酒', '霍': '⿱雨隹', '婷': '⿰女亭', '倩': '倩', '琼': '瓊', '彬': '⿰林彡', '斌': '⿰文武',
    '雅': '雅', '雁': '⿸厂⿰人隹', '鹰': '⿱⿸广⿰人隹鳥', '鷹': '⿱⿸广⿰人隹鳥', '敢': '⿰⿱爪古又', '暴': '⿱日⿱共米', '办': '辦', '采': '采',
    '朋': '⿰肉肉', '已': '巳', '求': '裘',
    # simplified forms that are also old characters with another meaning
    '宁': '寧', '后': '後', '台': '臺', '听': '聽', '与': '與', '虫': '蟲', '丰': '豐', '几': '幾', '机': '機', '极': '極', '适': '適', '圣': '聖', '坏': '壞', '荐': '薦', '胜': '勝', '仆': '僕', '洒': '灑', '愿': '願', '异': '異', '儿': '兒', '据': '據', '洼': '窪', '离': '離', '筑': '築', '云': '雲', '叶': '葉', '钟': '鐘', '冲': '沖', '划': '劃',
    '以': '~以', '上': '~上', '下': '~下', '樂': '~樂', '乐': '~樂', '要': '⿱⿵臼囟女',
}

# How a modern component is written in seal script.
PART = {
    '亻': '人', '氵': '水', '扌': '手', '忄': '心', '⺗': '心', '艹': '艸', '⺾': '艸', '讠': '言', '訁': '言', '钅': '金', '釒': '金', '纟': '糸', '糹': '糸',
    '饣': '食', '飠': '食', '衤': '衣', '礻': '示', '犭': '犬', '刂': '刀', '攵': '攴', '辶': '辵', '⻌': '辵', '灬': '火', '罒': '网', '⺮': '竹', '𥫗': '竹',
    '车': '車', '贝': '貝', '鸟': '鳥', '鱼': '魚', '马': '馬', '门': '門', '页': '頁', '风': '風', '见': '見', '长': '長', '东': '東', '仑': '侖', '仓': '倉',
    '户': '戶', '戸': '戶', '冫': '仌', '巛': '川', '彐': '又', '⺈': '人', '⺊': '卜', '⺌': '小', '丷': '八', '尧': '堯', '享': '亯', '朩': '木', '⺼': '肉', '靑': '青',
    '龙': '龍', '乌': '烏', '韦': '韋', '圣': '聖', '专': '專', '区': '區', '兰': '蘭', '产': '產', '娄': '婁', '罗': '羅', '发': '發', '黄': '黃', '亲': '親', '玄': '玄',
    '王': '王', '⺩': '玉', '𤣩': '玉', '匚': '匚', '匸': '匚', '歹': '歺', '兑': '兌', '兌': '⿱八兄', '无': '無', '巳': '巳', '冖': '冖', '其': '箕', '卩': '卩', '㔾': '卩', '⺆': '冂', '市': '市',
}


class Stroke(list):
    """Corner points, plus `sway`: offsets sampled along each run."""
    sway = None


def stroke(pts, sway=None):
    t = Stroke([float(p[0]), float(p[1])] for p in pts)
    t.sway = sway
    return t


def G(w, h, *s):
    return {'w': w, 'h': h, 's': [stroke(st) for st in s]}


def with_sway(g):
    """Glyph from glyphs.py with its offsets attached to the strokes."""
    return {**g, 's': [stroke(p, o) for p, o in zip(g['s'], g['o'])]}


def frame_roof(W, H):       # 宀
    return [[[W / 2, 0], [W / 2, 1]], [[0, H], [0, 1], [W, 1], [W, H]]]


# Hand-drawn pieces the font lacks as separate glyphs, and a few overrides.
HAND = {
    '攴': G(3, 4, [(1, 0), (1, 2)], [(1, 1), (3, 1)], [(0, 2), (3, 2), (3, 3), (0, 3)], [(1.5, 2), (1.5, 4)]),
    '仌': G(2, 3, [(0, 1), (0, 0), (2, 0), (2, 1)], [(0, 3), (0, 2), (2, 2), (2, 3)]),
    '彡': G(2, 2, [(0, 0), (2, 0)], [(0, 1), (2, 1)], [(0, 2), (2, 2)]),
    '卩': G(2, 4, [(0, 2), (2, 2), (2, 0), (0, 0), (0, 4)]),
    '歺': G(3, 4, [(1.5, 0), (1.5, 1)], [(0, 1), (3, 1)], [(0, 4), (0, 2.5), (3, 2.5), (3, 4)], [(1.5, 1), (1.5, 2.5)]),
    '辵': G(3, 6, [(0, 0), (3, 0)], [(0, 1), (3, 1)], [(0, 2), (3, 2)], [(3, 0), (3, 6), (0, 6)], [(0, 3.5), (0, 6)], [(1.5, 3.5), (1.5, 6)], [(1.5, 4.75), (3, 4.75)]),
    '冄': G(2, 3, [(0, 3), (0, 0), (2, 0), (2, 3)], [(0, 1), (2, 1)], [(0, 2), (2, 2)]),
    '厶': G(2, 2, [(0, 0), (0, 2), (2, 2), (2, 0.8), (1, 0.8)]),
    '~上': G(4, 4, [(0, 4), (4, 4)], [(2, 0), (2, 4)], [(2, 2), (4, 2)]),
    '~下': G(4, 4, [(0, 0), (4, 0)], [(2, 0), (2, 4)], [(2, 2), (4, 2)]),
    '~以': G(5, 4, [(2, 0), (0, 0), (0, 2), (2, 2), (2, 0)], [(0, 2), (0, 4), (2, 4)], [(4, 0), (4, 4)], [(4, 1.5), (5, 1.5), (5, 4)]),
    '~樂': G(8, 8, [(1, 0), (1, 1)], [(0, 1), (2, 1), (2, 2), (0, 2), (0, 1)], [(1, 2), (1, 3)], [(0, 3), (2, 3), (2, 4), (0, 4), (0, 3)],
            [(7, 0), (7, 1)], [(6, 1), (8, 1), (8, 2), (6, 2), (6, 1)], [(7, 2), (7, 3)], [(6, 3), (8, 3), (8, 4), (6, 4), (6, 3)],
            [(4, 0), (4, 0.7)], [(3, 0.7), (5, 0.7), (5, 4), (3, 4), (3, 0.7)], [(3, 2.35), (5, 2.35)], [(4, 4), (4, 8)],
            [(1, 4), (1, 5.4), (7, 5.4), (7, 4)], [(0, 8), (0, 6.6), (8, 6.6), (8, 8)], [(2, 8), (2, 6.6)], [(6, 8), (6, 6.6)]),
}
BARE = {'宀', '广', '厂', '疒', '冂', '冖', '勹', '尸'}      # only meaningful around something

BINARY = '⿰⿱⿴⿵⿶⿷⿸⿹⿺⿻'
TERNARY = '⿲⿳'


def parse(ids):
    pos = 0

    def node():
        nonlocal pos
        if pos >= len(ids):
            raise ValueError(ids)
        c = ids[pos]
        pos += 1
        if c == '~':
            c += ids[pos]
            pos += 1
            return c
        if c in TERNARY:
            a, b, d = node(), node(), node()
            op = '⿰' if c == '⿲' else '⿱'
            return (op, a, (op, b, d))
        if c in BINARY:
            return (c, node(), node())
        return c
    t = node()
    if pos != len(ids):
        raise ValueError(ids)
    return t


def fit(g, x, y, w, h):
    sx = w / g['w'] if g['w'] > 0.05 else 0
    sy = h / g['h'] if g['h'] > 0.05 else 0
    ox = x + (0 if sx else w / 2)
    oy = y + (0 if sy else h / 2)
    out = []
    for s in g['s']:
        sway = getattr(s, 'sway', None)
        if sway:                 # level runs stray in y, upright ones in x
            sway = [[v * (sy or 1) if abs(a[0] - b[0]) > abs(a[1] - b[1]) else v * (sx or 1) for v in r]
                    for a, b, r in zip(s, s[1:], sway)]
        out.append(stroke([[ox + p[0] * sx, oy + p[1] * sy] for p in s], sway))
    return out


class Composer:
    def __init__(self, font, decomp, trad):
        self.font, self.decomp, self.trad = font, decomp, trad
        self.memo = {}
        self.hosts = {}                 # component -> font characters that contain it
        for c, ids in decomp.items():
            if c not in font or len(ids) != 3 or ids[0] not in '⿰⿱':
                continue
            self.hosts.setdefault(ids[2], []).append((c, ids[0], ids[1], 1))
            self.hosts.setdefault(ids[1], []).append((c, ids[0], ids[2], 0))

    def cut_out(self, c):
        """A component the font has only inside other characters (叚 in 假)."""
        best = None
        for x, op, other, side in self.hosts.get(c, []):
            o = PART.get(other, other)
            if other in '阝月王':
                o = {'阝': '邑' if side == 0 else '阜', '月': '肉', '王': '玉'}[other]
            A = HAND.get(o) or self.font.get(o)
            if not A:
                continue
            g, ax = self.font[x], 0 if op == '⿰' else 1
            key = 'wh'[ax]
            spans = [(min(p[ax] for p in s), max(p[ax] for p in s)) for s in g['s']]
            for cut in sorted({b for _, b in spans}):
                if any(a < cut + 0.4 < b for a, b in spans):
                    continue
                size = cut if side else g[key] - cut - 1
                err = abs(size - A[key])
                keep = [s for s, (a, _) in zip(g['s'], spans) if (a > cut) == bool(side)]
                if not keep or len(keep) == len(g['s']) or err > 1.2:
                    continue
                xs, ys = [p[0] for s in keep for p in s], [p[1] for s in keep for p in s]
                w, h = max(xs) - min(xs), max(ys) - min(ys)
                sc = err + 0.3 * g['bad'] + 0.02 * g['cost']
                if best is None or sc < best[0]:
                    best = (sc, {'w': w, 'h': h, 's': [stroke([[p[0] - min(xs), p[1] - min(ys)] for p in s], s.sway) for s in keep], 'from': x})
        return best and best[1]

    def part(self, c, role):
        """Seal glyph of a component; role is the slot it sits in."""
        if c == '月' and role in 'lb':
            c = '肉'
        elif c == '王' and role == 'l':
            c = '玉'
        elif c in '阝⻖⻏':
            c = '阜' if role == 'l' else '邑'
        c = PART.get(c, c)
        if c in HAND:
            return HAND[c]
        g = self.lookup(c)
        if g is None:
            raise KeyError(c)
        return g

    def lookup(self, c, depth=0):
        if c in self.memo:
            g = self.memo[c]
            if g == 'busy':
                raise KeyError(c)
            return g
        self.memo[c] = 'busy'
        g = None
        try:
            if c in self.font:
                g = self.font[c]
            else:
                for t in self.trad.get(c, []):
                    if t in self.font:
                        g = self.font[t]
                        break
                if g is None and c in SUBST:
                    g = self.build(parse(SUBST[c]), 'x')
                if g is None:
                    g = next((p for p in (self.cut_out(t) for t in [c] + self.trad.get(c, [])) if p), None)
                if g is None:
                    for t in self.trad.get(c, []) + [c]:
                        if t in self.decomp:
                            try:
                                g = self.build(parse(self.decomp[t]), 'x')
                                break
                            except (KeyError, ValueError):
                                continue
        except (KeyError, ValueError):
            g = None
        self.memo[c] = g
        return g

    def build(self, t, role):
        if isinstance(t, str):
            if t in BARE:
                raise KeyError(t)
            return self.part(t, role)
        op, a, b = t
        if op == '⿺':
            op = '⿰'
        if op in '⿰⿱':
            A, B = (self.build(a, 'l'), self.build(b, 'r')) if op == '⿰' else (self.build(a, 't'), self.build(b, 'b')) \
                if not (isinstance(a, str) and a in BARE) else (None, None)
            if A is None:
                return self.around(a, self.build(b, 'i'))
            if op == '⿰':
                H = max(A['h'], B['h'], 1)
                W = A['w'] + B['w'] + 1.1
                return {'w': W, 'h': H, 's': fit(A, 0, 0, A['w'], H) + fit(B, A['w'] + 1.1, 0, B['w'], H)}
            W = max(A['w'], B['w'], 1)
            H = A['h'] + B['h'] + 1.1
            return {'w': W, 'h': H, 's': fit(A, 0, 0, W, A['h']) + fit(B, 0, A['h'] + 1.1, W, B['h'])}
        if op == '⿻' or not isinstance(a, str):
            raise KeyError(op)
        return self.around(PART.get(a, a), self.build(b, 'i'))

    def around(self, a, I):
        w, h = max(I['w'], 1), max(I['h'], 0.6)
        if a == '囗':
            W, H = w + 2, h + 2
            return {'w': W, 'h': H, 's': [[[0, 0], [W, 0], [W, H], [0, H], [0, 0]]] + fit(I, 1, 1, w, h)}
        if a in '冂冖':
            W, H = w + 2, h + 1
            return {'w': W, 'h': H, 's': [[[0, H], [0, 0], [W, 0], [W, H]]] + fit(I, 1, 1, w, h)}
        if a == '宀':
            W, H = w + 2, h + 2
            return {'w': W, 'h': H, 's': frame_roof(W, H) + fit(I, 1, 2, w, h)}
        if a in '广厂':
            top = 2 if a == '广' else 1
            W, H = w + 1, h + top
            s = [[[0, H], [0, top - 1], [W, top - 1]]] + ([[[W / 2, 0], [W / 2, 1]]] if top == 2 else [])
            return {'w': W, 'h': H, 's': s + fit(I, 1, top, w, h)}
        if a == '尸':
            W, H = w + 1, h + 2
            return {'w': W, 'h': H, 's': [[[0, H], [0, 0], [W, 0], [W, 1], [0, 1]]] + fit(I, 1, 2, w, h)}
        if a == '疒':
            W, H = w + 2, h + 1
            m = H / 2
            return {'w': W, 'h': H, 's': [[[1, 0], [W, 0]], [[1, 0], [1, H]], [[0, 0], [0, m - 0.5], [1, m - 0.5]], [[1, m + 0.6], [0, m + 0.6], [0, H]]] + fit(I, 2, 1, w, h)}
        if a == '勹':
            W, H = w + 1, h + 1
            return {'w': W, 'h': H, 's': [[[0, 0.9], [0, 0], [W, 0], [W, H]]] + fit(I, 0, 1.1, w, h - 0.1)}
        if a == '匚':
            W, H = w + 1, h + 2
            return {'w': W, 'h': H, 's': [[[W, 0], [0, 0], [0, H], [W, H]]] + fit(I, 1, 1, w, h)}
        if a == '門':
            W, H = max(w + 2, 5), h + 4
            c = W / 2
            s = [[[0, H], [0, 0], [c - 0.55, 0], [c - 0.55, 2.2], [0, 2.2]], [[0, 1.1], [c - 0.55, 1.1]],
                 [[W, H], [W, 0], [c + 0.55, 0], [c + 0.55, 2.2], [W, 2.2]], [[c + 0.55, 1.1], [W, 1.1]]]
            return {'w': W, 'h': H, 's': s + fit(I, 1, 3.4, W - 2, h + 0.6)}
        # 走, 鬼, 風 ...: stand beside
        A = self.part(a, 'l')
        H = max(A['h'], h, 1)
        return {'w': A['w'] + w + 1.1, 'h': H, 's': fit(A, 0, 0, A['w'], H) + fit(I, A['w'] + 1.1, 0, w, H)}


def load_decomp(path):
    out = {}
    for line in open(path, encoding='utf-8'):
        d = json.loads(line)
        s = d.get('decomposition', '')
        if s and '？' not in s:
            out[d['character']] = s
    return out


def load_trad(folder):
    """Simplified and regional variants, best candidate first (OpenCC data)."""
    def rd(name):
        d = {}
        for line in open(f'{folder}/{name}.txt', encoding='utf-8'):
            if line[0] != '#' and '\t' in line:
                a, b = line.rstrip('\n').split('\t')[:2]
                if len(a) == 1:
                    d[a] = [x for x in b.split() if len(x) == 1]
        return d
    st = rd('STCharacters')
    more = [rd(n) for n in ('TWVariants', 'TWVariantsRev', 'HKVariants', 'HKVariantsRev', 'JPShinjitaiCharacters', 'JPShinjitaiCharactersRev')]
    out = {}
    for c in set(st) | {k for m in more for k in m}:
        c1 = st.get(c, []) or [c]
        L = list(c1) + [y for x in c1 + [c] for m in more for y in m.get(x, [])]
        out[c] = [x for i, x in enumerate(L) if x != c and x not in L[:i]]
    return out

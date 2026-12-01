#!/usr/bin/env python3
"""
tools/parse_cb_pdf.py - turn the College Board question-bank PDF export into data/q_cb_*.js banks.

Run (from the site folder):
    python tools/parse_cb_pdf.py [PDF] [--only-pages 0-40] [--keep-json]

What the PDF looks like (measured, see the notes in the reply that came with this script):
  * one question per page, some questions run over onto 1-2 more pages ("Question ID: xxxx" starts a question)
  * all text is Type3 glyphs that still carry unicode, so words extract fine
  * ~60% of the questions draw their math as vector paths (MathJax) with only a NBSP placeholder in the text
    layer. There is nothing to read back, so each math run is cropped to a small PNG in data/img_cb/
  * ~40% are real text where exponents are separate smaller spans raised above the baseline ->
    rebuilt as $x^{2}$
  * graphs are either raster images or stroked vector lines with text labels -> cropped to PNG
  * choice graphs sit ABOVE their letter ("C." is printed under the picture)

Output: data/q_cb_<domain>.js (one file per Domain), data/img_cb/*.png, _to_delete/cb_preview.html
"""
import argparse, collections, difflib, hashlib, html, json, os, random, re, subprocess, sys
import pymupdf

pymupdf.TOOLS.mupdf_display_errors(False)

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
IMG_DIR = os.path.join(ROOT, 'data', 'img_cb')
IMG_URL = 'data/img_cb/'
EM = 12.0                     # pt that count as 1em when sizing inline math crops
MATH_SCALE = 4                # render scale for math crops
FIG_SCALE = 3

DOMAINS = {  # Domain -> (file slug, short label)
    'Algebra': 'algebra',
    'Advanced Math': 'adv_math',
    'Problem-Solving and Data Analysis': 'psda',
    'Geometry and Trigonometry': 'geo_trig',
}
SHORT_SKILL = {
    'Linear equations in one variable': 'Linear Eq. (1 var)',
    'Linear functions': 'Linear Functions',
    'Linear equations in two variables': 'Linear Eq. (2 var)',
    'Systems of two linear equations in two variables': 'Linear Systems',
    'Linear inequalities in one or two variables': 'Linear Inequalities',
    'Equivalent expressions': 'Equivalent Expressions',
    'Nonlinear equations in one variable and systems of equations in two variables': 'Nonlinear Eq. & Systems',
    'Nonlinear functions': 'Nonlinear Functions',
    'Ratios, rates, proportional relationships, and units': 'Ratios & Rates',
    'Percentages': 'Percentages',
    'One-variable data: Distributions and measures of center and spread': 'One-Variable Data',
    'Two-variable data: Models and scatterplots': 'Two-Variable Data',
    'Probability and conditional probability': 'Probability',
    'Inference from sample statistics and margin of error': 'Sample Inference',
    'Evaluating statistical claims: Observational studies and experiments': 'Statistical Claims',
    'Area and volume': 'Area & Volume',
    'Lines, angles, and triangles': 'Lines, Angles & Triangles',
    'Right triangles and trigonometry': 'Right Triangles & Trig',
    'Circles': 'Circles',
}
# skill -> card ids. Only ids that really exist in cards.js are kept (checked at run time);
# skills with no obvious card get [].
SKILL_CARDS = {   # skill -> v2 card ids (ids are checked against cards.js at run time; the app reads them from TASK_CARDS)
    'Linear equations in one variable': ['k_solve_linear', 'k_chunk'],
    'Linear functions': ['k_slope', 'k_line_words'],
    'Linear equations in two variables': ['k_std_form', 'k_slope'],
    'Systems of two linear equations in two variables': ['k_systems_solve', 'k_systems_count'],
    'Linear inequalities in one or two variables': ['k_linear_ineq'],
    'Equivalent expressions': ['k_match_coeff', 'k_exponents'],
    'Nonlinear equations in one variable and systems of equations in two variables': ['k_nonlinear_systems', 'k_quad_formula'],
    'Nonlinear functions': ['k_exp_growth', 'k_function_notation'],
    'Ratios, rates, proportional relationships, and units': ['k_ratio', 'k_rates'],
    'Percentages': ['k_percent'],
    'One-variable data: Distributions and measures of center and spread': ['k_mean', 'k_median'],
    'Two-variable data: Models and scatterplots': ['k_scatter'],
    'Probability and conditional probability': ['k_prob_table'],
    'Inference from sample statistics and margin of error': ['k_sampling'],
    'Evaluating statistical claims: Observational studies and experiments': ['k_experiment'],
    'Area and volume': ['k_volume', 'k_surface'],
    'Lines, angles, and triangles': ['k_parallel_angles', 'k_tri_angles'],
    'Right triangles and trigonometry': ['k_soh', 'k_pyth'],
    'Circles': ['k_circle_eq', 'k_circle_basic'],
}

# ----------------------------------------------------------------------------------------------
# small helpers
# ----------------------------------------------------------------------------------------------
def R(*a):
    return pymupdf.Rect(*a)

_SEEN = set()

def png_save(pix, name_hint=''):
    data = pix.tobytes('png')
    h = hashlib.sha1(data).hexdigest()[:10]
    path = os.path.join(IMG_DIR, h + '.webp')
    if h not in _SEEN and not os.path.exists(path):
        tmp = f'{path}.{os.getpid()}.tmp'
        import io
        from PIL import Image
        Image.open(io.BytesIO(data)).save(tmp, 'WEBP', lossless=True, quality=100, method=4)
        os.replace(tmp, path)
    _SEEN.add(h)
    return h + '.webp'

class Img:
    """One cropped picture on its way into the HTML."""
    def __init__(self, fname, rect, kind, baseline=None):
        self.fname, self.rect, self.kind, self.baseline = fname, rect, kind, baseline

    def html(self):
        w, h = self.rect.width, self.rect.height
        if self.kind == 'fig':
            return f'<img class="cb-fig" src="{IMG_URL}{self.fname}" width="{round(w * 1.5)}" alt="figure">'
        if self.kind == 'disp':
            return f'<img class="cb-m cb-d" src="{IMG_URL}{self.fname}" style="height:{h / EM:.2f}em" alt="">'
        va = ''
        if self.baseline is not None:
            va = f'vertical-align:{-(self.rect.y1 - self.baseline) / EM:.2f}em;'
        return f'<img class="cb-m" src="{IMG_URL}{self.fname}" style="{va}height:{h / EM:.2f}em" alt="">'

# ----------------------------------------------------------------------------------------------
# per-page analysis
# ----------------------------------------------------------------------------------------------
MARK = re.compile(r'^(Question|Answer|Rationale)$')

class Row:
    def __init__(self, kind, raw, y0, y1, base, x0=0):
        self.kind = kind          # text | disp | fig | marker
        self.raw = raw            # string with \x01..\x02 script markers and \x03n\x04 image slots
        self.y0, self.y1, self.base, self.x0 = y0, y1, base, x0
        self.imgs = []            # Img list for the \x03n\x04 slots
        self.marker = None        # 'Question' | 'Answer' | 'Rationale' | 'Correct'

def union(rects):
    """bounding box that also counts zero-width / zero-height rects (pymupdf's |= silently skips those)"""
    rs = [R(r) for r in rects]
    return R(min(r.x0 for r in rs), min(r.y0 for r in rs), max(r.x1 for r in rs), max(r.y1 for r in rs))

def stroke_like(d):
    w = d.get('width') or 0
    return d['type'] in ('s', 'fs') and w >= 0.4

def cluster_rects(rects, pad):
    """union-find on rectangles that touch once grown by pad"""
    n = len(rects)
    parent = list(range(n))
    def find(a):
        while parent[a] != a:
            parent[a] = parent[parent[a]]
            a = parent[a]
        return a
    grown = [R(r) + (-pad, -pad, pad, pad) for r in rects]
    order = sorted(range(n), key=lambda i: grown[i].x0)
    for ai in range(n):
        i = order[ai]
        for aj in range(ai + 1, n):
            j = order[aj]
            if grown[j].x0 > grown[i].x1:
                break
            if grown[i].intersects(grown[j]):
                parent[find(i)] = find(j)
    groups = collections.defaultdict(list)
    for i in range(n):
        groups[find(i)].append(i)
    return list(groups.values())

class PageData:
    pass

def load_page(doc, pn):
    page = doc[pn]
    pd = PageData()
    pd.pn, pd.page = pn, page
    spans = []
    for b in page.get_text('dict')['blocks']:
        if b['type'] != 0:
            continue
        for l in b['lines']:
            horiz = abs(l['dir'][0]) > 0.99
            for s in l['spans']:
                t = s['text'].replace('\ufe00', '')
                if t == '':
                    continue
                x0, y0, x1, y1 = s['bbox']
                spans.append(dict(t=t, x0=x0, y0=y0, x1=x1, y1=y1, size=s['size'], oy=s['origin'][1], horiz=horiz))
    pd.spans = spans
    pd.draws = page.get_drawings()
    pd.images = [i for i in page.get_image_info(xrefs=True)]
    sizes = collections.Counter(round(s['size'], 2) for s in spans if len(s['t'].strip()) > 3 and s['y0'] > 0)
    # body = the most common size in the lower page (the title is bigger and unique)
    pd.body = max(((c, sz) for sz, c in sizes.items() if sz < 1.2), default=(0, 0.9))[1]
    return pd

def find_header(pd):
    """first page only: (question label y0, domain, skill, difficulty, test)"""
    qy = None
    for s in pd.spans:
        if s['t'].strip() == 'Question' and s['x0'] < 24:
            qy = s['y0']
            break
    if qy is None:
        return None
    cols = collections.defaultdict(list)
    for s in pd.spans:
        if 75 < s['y0'] < qy - 1:
            x = s['x0']
            c = 0 if x < 130 else 1 if x < 245 else 2 if x < 360 else 3 if x < 478 else 4
            cols[c].append(s)
    join = lambda c: ' '.join(s['t'].strip() for s in sorted(cols[c], key=lambda s: (round(s['y0']), s['x0']))).strip()
    return dict(qy=qy, assessment=join(0), test=join(1), domain=join(2), skill=join(3).replace('propor tional', 'proportional'), difficulty=join(4))

def find_figures(pd, ymin):
    """Stroked graphs / tables. Returns [(rect, set(span idx), set(draw idx))]"""
    seeds = [i for i, d in enumerate(pd.draws)
             if d['rect'].y0 >= ymin - 1 and (stroke_like(d) or (d['type'] == 'f' and min(d['rect'].width, d['rect'].height) > 14))]
    if not seeds:
        return []
    out = []
    for grp in cluster_rects([pd.draws[i]['rect'] for i in seeds], 3):
        idx = [seeds[k] for k in grp]
        rect = union([pd.draws[i]['rect'] for i in idx])
        # a few stray hairlines (underlines) are not figures
        if rect.width < 20 and rect.height < 20:
            continue
        if len(idx) < 3 and max(rect.width, rect.height) < 40:
            continue
        out.append(dict(rect=rect, draws=set(idx), spans=set()))
    seed_set = set(seeds)
    def label_like(sp, fr):
        n = len(sp['t'].strip())
        if not sp['horiz'] or n <= 12:
            return True
        cx = (sp['x0'] + sp['x1']) / 2
        return n <= 30 and abs(cx - (fr.x0 + fr.x1) / 2) < 40
    flow = [(sp['y0'] - 1, sp['y1'] + 1) for sp in pd.spans
            if sp['horiz'] and len(sp['t'].strip()) > 12 and sp['y0'] >= ymin - 1 and sp['x0'] >= 24]
    in_flow = lambda cy: any(a_ <= cy <= b_ for a_, b_ in flow)
    free_idx = [i for i, d in enumerate(pd.draws) if i not in seed_set and d['rect'].y0 >= ymin - 1
                and not (d['rect'].width > 300 and d['rect'].height < 1.5)]
    atoms = []
    if free_idx:
        for grp in cluster_rects([pd.draws[i]['rect'] for i in free_idx], 1.6):
            ids = [free_idx[k] for k in grp]
            atoms.append((union([pd.draws[i]['rect'] for i in ids]), ids))
    taken_sp, taken_at = set(), set()
    for f in out:
        r = f['rect']
        for i, d in enumerate(pd.draws):          # arrowheads / fills inside the plot
            if i in f['draws']:
                continue
            c = d['rect']
            cx, cy = (c.x0 + c.x1) / 2, (c.y0 + c.y1) / 2
            if r.x0 - 3 <= cx <= r.x1 + 3 and r.y0 - 3 <= cy <= r.y1 + 3:
                f['draws'].add(i)
        cur = R(r)
        for passno in range(3):
            win = R(r.x0 - 55, r.y0 - 14, r.x1 + 40, r.y1 + 22) if passno == 0 else R(cur.x0 - 12, cur.y0 - 12, cur.x1 + 12, cur.y1 + 12)
            for k, sp in enumerate(pd.spans):
                if k in taken_sp or sp['y0'] < ymin - 1 or sp['x0'] < 24:
                    continue
                cx, cy = (sp['x0'] + sp['x1']) / 2, (sp['y0'] + sp['y1']) / 2
                inside = r.x0 - 3 <= cx <= r.x1 + 3 and r.y0 - 3 <= cy <= r.y1 + 3
                if inside or (win.x0 <= cx <= win.x1 and win.y0 <= cy <= win.y1 and label_like(sp, r)):
                    taken_sp.add(k); f['spans'].add(k)
                    cur = union([cur, R(sp['x0'], sp['y0'], sp['x1'], sp['y1'])])
            for n_, (ar, ids) in enumerate(atoms):
                if n_ in taken_at or max(ar.width, ar.height) > 60:
                    continue
                cx, cy = (ar.x0 + ar.x1) / 2, (ar.y0 + ar.y1) / 2
                inside = r.x0 - 3 <= cx <= r.x1 + 3 and r.y0 - 3 <= cy <= r.y1 + 3
                if inside or (win.x0 <= cx <= win.x1 and win.y0 <= cy <= win.y1 and not in_flow(cy)):
                    taken_at.add(n_); f['draws'].update(ids)
                    cur = union([cur, ar])
    # merge figures that now overlap (axis label bubbles can bridge two plots)
    merged = []
    for f in sorted(out, key=lambda f: f['rect'].y0):
        for m in merged:
            if m['rect'].intersects(f['rect']):
                m['rect'] = union([m['rect'], f['rect']]); m['draws'] |= f['draws']; m['spans'] |= f['spans']
                break
        else:
            merged.append(f)
    for f in merged:
        parts = [f['rect']] + [R(pd.spans[k]['x0'], pd.spans[k]['y0'], pd.spans[k]['x1'], pd.spans[k]['y1']) for k in f['spans']] \
            + [pd.draws[i]['rect'] for i in f['draws']]
        f['rect'] = union(parts)
    return merged

class Cropper:
    def __init__(self, doc, strip_text=True):
        self.doc = doc
        self.stripped = {}
        self.dl = {}
        self.known = set()
        self.strip_text = strip_text

    def stripped_page(self, pn):
        if pn not in self.stripped:
            sdoc = self.doc
            if not hasattr(self, 'sdoc'):
                self.sdoc = pymupdf.open(self.doc.name)
            p = self.sdoc[pn]
            p.add_redact_annot(p.rect, fill=False)
            p.apply_redactions(images=pymupdf.PDF_REDACT_IMAGE_NONE, graphics=pymupdf.PDF_REDACT_LINE_ART_NONE,
                               text=pymupdf.PDF_REDACT_TEXT_REMOVE)
            self.stripped[pn] = p
            for old in [k for k in self.stripped if k < pn - 3]:
                del self.stripped[old]
            for old in [k for k in self.dl if k[1] < pn - 3]:
                del self.dl[old]
        return self.stripped[pn]

    def math(self, pn, rect, pad=0.8):
        p = self.stripped_page(pn)
        clip = (R(rect) + (-pad, -pad, pad, pad)) & p.rect
        dl = self.dl.get(('s', pn))
        if dl is None:
            dl = self.dl[('s', pn)] = p.get_displaylist()
        pix = dl.get_pixmap(matrix=pymupdf.Matrix(MATH_SCALE, MATH_SCALE), clip=clip, alpha=True)
        return png_save(pix), clip

    def figure(self, pn, rect, pad=2.5, scale=FIG_SCALE):
        p = self.doc[pn]
        clip = (R(rect) + (-pad, -pad, pad, pad)) & p.rect
        dl = self.dl.get(('o', pn))
        if dl is None:
            dl = self.dl[('o', pn)] = p.get_displaylist()
        pix = dl.get_pixmap(matrix=pymupdf.Matrix(scale, scale), clip=clip, alpha=False)
        return png_save(pix), clip

def tex_op(t):
    return t

def build_rows(pd, crop, ymin, stats):
    """All rows on one page below ymin, top to bottom."""
    pn = pd.pn
    figs = find_figures(pd, ymin)
    fig_span = set().union(*[f['spans'] for f in figs]) if figs else set()
    fig_draw = set().union(*[f['draws'] for f in figs]) if figs else set()
    body = pd.body
    rows = []

    # ---- figures
    for f in figs:
        fname, clip = crop.figure(pn, f['rect'])
        im = Img(fname, clip, 'fig')
        r = Row('fig', '\x030\x04', clip.y0, clip.y1, None, clip.x0)
        r.imgs = [im]
        rows.append(r)
        stats['fig_vec'] += 1

    # ---- free spans
    free = [(k, s) for k, s in enumerate(pd.spans) if k not in fig_span and s['y0'] >= ymin - 1 and s['horiz']]
    main = [(k, s) for k, s in free if s['size'] >= body * 0.93]
    small = [(k, s) for k, s in free if s['size'] < body * 0.93]
    # text rows: cluster main spans by baseline
    trows = []
    for k, s in sorted(main, key=lambda ks: (ks[1]['oy'], ks[1]['x0'])):
        if trows and abs(trows[-1]['base'] - s['oy']) <= 2.5:
            trows[-1]['spans'].append(s)
        else:
            trows.append(dict(base=s['oy'], spans=[s], draws=[], imgs=[], smalls=[]))
    for t in trows:
        t['cy'] = sum((s['y0'] + s['y1']) / 2 for s in t['spans']) / len(t['spans'])
    # attach small spans (scripts) to the row whose baseline is within a few points
    orphans = []
    for k, s in small:
        best = None
        for t in trows:
            d = abs(t['base'] - s['oy'])
            if d <= 7 and (best is None or d < abs(best['base'] - s['oy'])):
                best = t
        if best is not None:
            best['smalls'].append(s)
        else:
            orphans.append(s)
    for s in orphans:
        trows.append(dict(base=s['oy'], spans=[s], draws=[], imgs=[], smalls=[], cy=(s['y0'] + s['y1']) / 2))
    trows.sort(key=lambda t: t['base'])

    # ---- free drawings (vector math) -> rows
    leftover = []
    free_rects = []
    for i, d in enumerate(pd.draws):
        if i in fig_draw or d['rect'].y0 < ymin - 1:
            continue
        r = d['rect']
        if r.width > 300 and r.height < 1.5:       # page rules
            continue
        free_rects.append(R(r))
    # glue glyph parts (fraction bar + numerator + denominator, radical + body ...) into atoms first,
    # then give each atom to the text row it sits on
    atoms = []
    if free_rects:
        for grp in cluster_rects(free_rects, 1.6):
            atoms.append(union([free_rects[k] for k in grp]))
    for ar in atoms:
        cy = (ar.y0 + ar.y1) / 2
        best = None
        for t in trows:
            dd = abs(t['cy'] - cy)
            if dd <= 7.5 and (best is None or dd < abs(best['cy'] - cy)):
                best = t
        if best is not None:
            best['draws'].append(ar)
        else:
            leftover.append(ar)
    # ---- raster images
    for im in pd.images:
        bb = R(im['bbox'])
        if bb.y0 < ymin - 1 or bb.width < 2:
            continue
        cy = (bb.y0 + bb.y1) / 2
        best = None
        for t in trows:
            dd = abs(t['cy'] - cy)
            if dd <= max(7.5, bb.height / 2) and bb.height < 45 and (best is None or dd < abs(best['cy'] - cy)):
                best = t
        if best is not None:
            best['imgs'].append(bb)
        else:
            fname, clip = crop.figure(pn, bb, pad=0.5, scale=max(2, min(6, im['width'] / max(bb.width, 1))))
            kind = 'fig' if bb.height >= 50 else 'disp'
            ig = Img(fname, clip, kind)
            r = Row('fig' if kind == 'fig' else 'disp', '\x030\x04', clip.y0, clip.y1, None, clip.x0)
            r.imgs = [ig]
            rows.append(r)
            stats['img_fig' if kind == 'fig' else 'img_disp'] += 1

    # display math rows from leftover drawings: merge by vertical overlap
    leftover.sort(key=lambda r: r.y0)
    groups = []
    for r in leftover:
        if groups and r.y0 <= groups[-1]['rect'].y1 + 4:
            groups[-1]['rect'] = union([groups[-1]['rect'], r])
        else:
            groups.append(dict(rect=R(r)))
    for g in groups:
        rect = g['rect']
        if rect.width < 0.8 and rect.height < 0.8:
            continue
        fname, clip = crop.math(pn, rect)
        ig = Img(fname, clip, 'disp')
        r = Row('disp', '\x030\x04', clip.y0, clip.y1, None, clip.x0)
        r.imgs = [ig]
        rows.append(r)
        stats['math_disp'] += 1

    # ---- text rows
    for t in trows:
        items = []
        for s in t['spans']:
            items.append((s['x0'], 'T', s))
        for s in t['smalls']:
            items.append((s['x0'], 'S', s))
        for r in t['draws']:
            items.append((r.x0, 'D', r))
        for r in t['imgs']:
            items.append((r.x0, 'I', r))
        items.sort(key=lambda x: (x[0], 0 if x[1] != 'D' else 1))
        out, run, row_imgs = [], [], []
        base = t['base']
        y0 = min([s['y0'] for s in t['spans']] + [s['y0'] for s in t['smalls']])
        y1 = max([s['y1'] for s in t['spans']] + [s['y1'] for s in t['smalls']])

        def flush():
            nonlocal run
            if not run:
                return
            rect = union(run)
            fname, clip = crop.math(pn, rect)
            row_imgs.append(Img(fname, clip, 'inl', base))
            out.append(f'\x03{len(row_imgs) - 1}\x04')
            stats['math_inline'] += 1
            run = []

        for x, kind, o in items:
            if kind == 'D':
                run.append(o)
            elif kind == 'I':
                flush()
                fname, clip = crop.figure(pn, o, pad=0.4, scale=MATH_SCALE)
                row_imgs.append(Img(fname, clip, 'inl', base))
                out.append(f'\x03{len(row_imgs) - 1}\x04')
                stats['img_inline'] += 1
            else:
                txt = o['t']
                if kind == 'S':
                    flush()
                    dy = base - o['oy']
                    if dy > 1.2:
                        out.append(f'\x01^{{{txt.strip()}}}\x02')
                    elif dy < -1.2:
                        out.append(f'\x01_{{{txt.strip()}}}\x02')
                    else:
                        out.append(txt)
                elif txt.strip() == '':
                    out.append(' ')          # NBSP placeholder / space: never splits a math run
                else:
                    flush()
                    out.append(txt)
        flush()
        raw = ''.join(out).replace('\xa0', ' ')
        raw = re.sub(r' {2,}', ' ', raw)
        row = Row('text', raw, y0, y1, base, t['spans'][0]['x0'])
        row.imgs = row_imgs
        # (a row made only of math images has no words: show it as display math)
        rows.append(row)
    rows.sort(key=lambda r: ((r.y0 + r.y1) / 2 if r.kind in ('fig', 'disp') else r.base, r.x0))
    for r in rows:
        r.pn = pn
    return rows

# ----------------------------------------------------------------------------------------------
# text -> html with $...$ math
# ----------------------------------------------------------------------------------------------
OPS = {'+': '+', '=': '=', '<': '<', '>': '>', '\u2212': '-', '\u2013': '-', '-': '-',
       '\u2260': r'\neq', '\u2264': r'\leq', '\u2265': r'\geq', '\u00d7': r'\times', '\u00f7': r'\div',
       '*': r'\cdot', '\u00b7': r'\cdot', '/': '/', '\u2248': r'\approx'}
OPCHARS = ''.join(re.escape(c) for c in OPS)
SYMS = {'\u03c0': r'\pi', '\u00b0': r'^\circ', '\u221e': r'\infty', '\u03b8': r'\theta', '\u2212': '-', '\u2013': '-',
        '\u2260': r'\neq', '\u2264': r'\leq', '\u2265': r'\geq', '\u00d7': r'\times', '\u00f7': r'\div',
        '\u00b7': r'\cdot', '\u2248': r'\approx', '\u221a': r'\sqrt', '\u00b1': r'\pm', '\u2032': "'", '\u2019': "'"}
SLOT = re.compile(r'\x03\d+\x04')

def to_tex(s):
    s = re.sub(r'\x01(\^|_)\{([^}]*)\}\x02', lambda m: m.group(1) + '{' + m.group(2) + '}', s)
    out = []
    for ch in s:
        out.append(SYMS.get(ch, ch))
    s = ''.join(out)
    # "10 000" / thousands written with spaces stay as they are
    return s

def is_opn(t):
    return t in OPS or t in ('\u2013', '\u2212')

WORD = re.compile(r'[A-Za-z]{2,}')

def math_token(t):
    """Could this space-separated token live inside math?"""
    core = t.rstrip('.,;:?!')
    if core == '' or SLOT.search(core):
        return False
    if '\x01' in core:
        probe = re.sub(r'\x01(\^|_)\{[^}]*\}\x02', '', core)
    else:
        probe = core
    if WORD.search(probe):
        return False
    return bool(re.fullmatch(r'[\(\[\{]*[A-Za-z0-9.,%$\u03c0\u00b0\u221e\u221a|!]*[\)\]\}]*|[' + OPCHARS + r']', probe)) or bool(
        re.fullmatch(r'[\(\[\{A-Za-z0-9.,%\u03c0\u00b0\u221a|' + OPCHARS + r'\)\]\}]+', probe))

def texify(raw, whole=False):
    """raw row text -> text with $...$ around the math-looking runs"""
    raw = raw.strip()
    if raw == '':
        return ''
    # a script marker glued to text with a number group: keep as-is, handled by tokens
    toks = raw.split(' ')
    kinds = []
    for i, t in enumerate(toks):
        has_mark = '\x01' in t
        if t == '':
            kinds.append('sp')
        elif is_opn(t):
            kinds.append('op')
        elif math_token(t):
            core = t.rstrip('.,;:?!')
            probe = re.sub(r'\x01(\^|_)\{[^}]*\}\x02', '', core)
            if has_mark:
                kinds.append('mk')
            elif re.fullmatch(r'[A-Za-z]', probe.strip('()')):
                kinds.append('var')
            elif re.fullmatch(r'[\(\)\[\]\d.,%$\u03c0\u00b0\u221a|\u2212\u2013\-+=<>/\u2260\u2264\u2265\u00d7\u00f7]+', probe) or re.fullmatch(r'[\(]*[A-Za-z0-9.]+[\)]*', probe):
                kinds.append('num')
            else:
                kinds.append('var')
        else:
            kinds.append('word')
    # whole-string case (a choice): no words at all -> one math span
    if whole and 'word' not in kinds and any(k != 'sp' for k in kinds):
        return '$' + to_tex(raw) + '$'
    # runs
    res, i, n = [], 0, len(toks)
    while i < n:
        if kinds[i] in ('mk', 'op', 'num', 'var'):
            j = i
            while j + 1 < n and kinds[j + 1] in ('mk', 'op', 'num', 'var'):
                j += 1
            seg = kinds[i:j + 1]
            has_op = 'op' in seg
            has_mk = 'mk' in seg
            nn = len([k for k in seg if k != 'op'])
            # trim leading/trailing operators
            a, b = i, j
            while a <= b and kinds[a] == 'op' and toks[a] not in ('\u2212', '\u2013', '-'):
                a += 1
            while b >= a and kinds[b] == 'op':
                b -= 1
            ok = a <= b and (has_mk or (has_op and nn >= 2) or (b == a and kinds[a] == 'var' and re.fullmatch(r'[b-zA-Z]', toks[a].rstrip('.,;:?!)').lstrip('(')) is not None and toks[a].rstrip('.,;:?!')[:1].islower()))
            if ok:
                res.extend(toks[i:a])
                seg_txt = ' '.join(toks[a:b + 1])
                tail = ''
                m = re.search(r'([.,;:?!]+)$', seg_txt)
                if m:
                    tail, seg_txt = m.group(1), seg_txt[:m.start()]
                # unbalanced parens belong outside
                res.append('$' + to_tex(seg_txt) + '$' + tail)
                res.extend(toks[b + 1:j + 1])
            else:
                res.extend(toks[i:j + 1])
            i = j + 1
        else:
            res.append(toks[i])
            i += 1
    out = ' '.join(res)
    out = re.sub(r'\x01(\^|_)\{([^}]*)\}\x02', lambda m: '<sup>' + m.group(2) + '</sup>' if m.group(1) == '^' else '<sub>' + m.group(2) + '</sub>', out)
    return out

def fill_slots(s, imgs):
    return SLOT.sub(lambda m: imgs[int(m.group(0)[1:-1])].html(), s)

# ----------------------------------------------------------------------------------------------
# question assembly
# ----------------------------------------------------------------------------------------------
CHOICE = re.compile(r'^\s*([A-D])\.\s*(.*)$', re.S)

def assemble(rows_by_page, header, qid):
    """rows_by_page: [(pn, [Row])] in order. -> dict or raises ValueError"""
    section = None
    qrows, arows, rrows, ca_raw = [], [], [], None
    ca_row = None
    for pn, rows in rows_by_page:
        for r in rows:
            if r.kind == 'text':
                plain = SLOT.sub('', r.raw).strip()
                if MARK.match(plain) and r.x0 < 24:
                    section = plain
                    continue
                if plain.startswith('Correct Answer:'):
                    section = 'Correct'
                    ca_row = r
                    continue
            if section == 'Question':
                qrows.append(r)
            elif section == 'Answer':
                arows.append(r)
            elif section == 'Correct':
                if ca_row is not None and r.kind == 'text' and abs((r.y0 + r.y1) - (ca_row.y0 + ca_row.y1)) < 6:
                    ca_row.raw += ' ' + r.raw
                    ca_row.imgs += r.imgs
                elif r.kind in ('disp', 'fig') and ca_row is not None and abs(r.y0 - ca_row.y0) < 10:
                    ca_row.raw += ' \x03%d\x04' % len(ca_row.imgs)
                    ca_row.imgs += r.imgs
                elif r.kind == 'text' and r.raw.strip():
                    rrows.append(r)       # rationale text without a marker (should not happen)
            elif section == 'Rationale':
                rrows.append(r)
    # --- question
    prompt, figs = rows_to_html(qrows, figs_out=True)
    # --- choices. A picture belongs to the letter printed on its bottom edge ("C." under a graph),
    # otherwise to the letter just above it (letter first, graph below).
    labels = []
    for r in arows:
        if r.kind == 'text':
            m = CHOICE.match(r.raw)
            if m:
                labels.append((r, m.group(1)))
    parts = collections.OrderedDict((L, []) for _, L in labels)
    cur = None
    for r in arows:
        key = (r.pn, (r.y0 + r.y1) / 2)
        if r.kind == 'text':
            m = CHOICE.match(r.raw)
            if m:
                cur = m.group(1)
                if m.group(2).strip():
                    parts[cur].append((key, fill_slots(texify(m.group(2), whole=True), r.imgs)))
            elif cur is not None:
                parts[cur].append((key, fill_slots(texify(r.raw), r.imgs)))
        elif labels:
            owner = None
            for lr, L in labels:
                if lr.pn == r.pn and abs(lr.base - r.y1) <= 8:
                    owner = L
            if owner is None:
                before = [L for lr, L in labels if (lr.pn, lr.y0) <= (r.pn, r.y0)]
                owner = before[-1] if before else labels[0][1]
            parts[owner].append((key, ''.join(im.html() for im in r.imgs)))
    choices = {L: ' '.join(h for _, h in sorted(p, key=lambda x: x[0])).strip() for L, p in parts.items()}
    # --- correct answer
    ca = ''
    if ca_row is not None:
        ca = SLOT.sub('', ca_row.raw)
        ca = re.sub(r'^\s*Correct Answer:\s*', '', ca).strip()
        ca_has_math = bool(SLOT.search(ca_row.raw))
    else:
        ca_has_math = False
    # --- rationale
    expl, rfigs = rows_to_html(rrows, figs_out=False)
    alts = []
    plain = re.sub(r'<[^>]+>|\$', '', expl)
    split = lambda t: [x.strip().replace('\u2013', '-').replace('\u2212', '-') for x in re.split(r',\s*(?:and\s+|or\s+)?|\s+and\s+|\s+or\s+', t) if x.strip()]
    if choices:
        if not ca:
            m = re.search(r'Choice ([A-D]) is correct', plain)
            if m:
                ca = m.group(1)
    else:
        items = split(ca) if ca else []
        if not items:
            m = re.search(r'Note that (.+?) (?:are|is) (?:examples?|an example) of (?:ways?|a way) to enter a correct answer', plain)
            if m:
                items = split(m.group(1))
        if not items:
            m = re.search(r'The correct answer is (?:either )?(.+?)\.(?:\s|$)', plain)
            if m and re.search(r'\d', m.group(1)) and len(m.group(1)) < 40:
                items = split(m.group(1))
        if items:
            ca, alts = items[0], items[1:]
            ca_has_math = False
    return dict(alts=alts, id=qid, prompt=prompt, figs=figs, choices=choices, ca=ca, ca_has_math=ca_has_math, expl=expl,
                ca_raw=ca_row.raw if ca_row else '', ca_imgs=ca_row.imgs if ca_row else [])

def rows_to_html(rows, figs_out):
    """-> (html, [fig <img> html])"""
    parts, figs = [], []
    prev = None
    for r in rows:
        if r.kind == 'fig':
            h = ''.join(im.html() for im in r.imgs)
            if figs_out:
                figs.append(h)
            else:
                parts.append(('blk', h))
            prev = r
            continue
        if r.kind == 'disp':
            parts.append(('blk', ''.join(im.html() for im in r.imgs)))
            prev = r
            continue
        txt = fill_slots(texify(r.raw), r.imgs)
        if not txt:
            continue
        gap = (r.base - prev.base) if (prev is not None and prev.kind == 'text') else 0
        parts.append(('par' if gap > 24 else 'txt', txt))
        prev = r
    out = ''
    last = None
    for kind, h in parts:
        if not out:
            out = h
        elif kind == 'blk' or last == 'blk':
            out += '<br>' + h
        elif kind == 'par':
            out += '<br><br>' + h
        else:
            out += ' ' + h
        last = kind
    return out.strip(), figs

# ----------------------------------------------------------------------------------------------
# main
# ----------------------------------------------------------------------------------------------
def norm_text(s):
    s = re.sub(r'<[^>]+>', ' ', s or '')
    s = html.unescape(s)
    s = re.sub(r'\\(text|mathrm|left|right|frac|dfrac|sqrt|cdot|times|pi|circ)\b', ' ', s)
    s = s.lower()
    return re.sub(r'[^a-z0-9]+', '', s)

def js_str(s):
    return json.dumps(s, ensure_ascii=False).replace('\u2028', '\\u2028').replace('\u2029', '\\u2029')

def load_existing():
    """ids + normalized text of the banks already in data/q_*.js (not q_cb_*)"""
    js = r"""
const fs=require('fs'),vm=require('vm'),path=require('path');
const ctx={console};ctx.window=ctx;vm.createContext(ctx);ctx.SAT_QUESTIONS=[];
const dir=process.argv[1]+'/data';
for(const f of fs.readdirSync(dir).filter(f=>/^q_.*\.js$/.test(f)&&!/^q_cb_/.test(f)&&f!=='questions-starter.js').sort()){
  try{vm.runInContext(fs.readFileSync(path.join(dir,f),'utf8'),ctx,{filename:f});}catch(e){console.error('bank fail',f,e.message)}
}
process.stdout.write(JSON.stringify(ctx.SAT_QUESTIONS.map(q=>({id:q.id,prompt:q.prompt||'',choices:q.choices||{},answer:q.answer}))));
"""
    out = subprocess.run(['node', '-e', js, ROOT], capture_output=True, text=True)
    if out.returncode != 0:
        print(out.stderr, file=sys.stderr)
        sys.exit('could not read existing banks')
    return json.loads(out.stdout)

def card_ids():
    js = r"""
const fs=require('fs'),vm=require('vm');
const ctx={console};ctx.window=ctx;vm.createContext(ctx);
const stub=()=>new Proxy(function(){},{get:(t,k)=>k===Symbol.toPrimitive?()=>'':stub(),apply:()=>stub(),set:()=>true});
ctx.document=stub();ctx.navigator={userAgent:''};ctx.setTimeout=()=>0;
const html=fs.readFileSync(process.argv[1]+'/index.html','utf8');
const srcs=[...html.matchAll(/<script src="([^"]+)"/g)].map(m=>m[1].split('?')[0]).filter(s=>/(^|\/)(cards[^\/]*|formulas)\.js$/.test(s));
for(const s of srcs){try{vm.runInContext(fs.readFileSync(process.argv[1]+'/'+s,'utf8'),ctx,{filename:s})}catch(e){}}
process.stdout.write(JSON.stringify((ctx.SAT_FORMULAS||[]).map(c=>c.id)));
"""
    out = subprocess.run(['node', '-e', js, ROOT], capture_output=True, text=True)
    return set(json.loads(out.stdout or '[]'))

def parse_range(s, n):
    if not s:
        return range(n)
    a, _, b = s.partition('-')
    return range(int(a), min(n, int(b or a) + 1))

def parse_chunk(arg, doc=None, crop=None):
    pdf, qs = arg
    doc = doc or pymupdf.open(pdf)
    crop = crop or Cropper(doc)
    stats = collections.Counter()
    parsed, problems = [], []
    for q in qs:
        try:
            rows_by_page = []
            header = None
            for k, pn in enumerate(q['pages']):
                pd = load_page(doc, pn)
                if k == 0:
                    header = find_header(pd)
                    if header is None:
                        raise ValueError('no header')
                    ymin = header['qy']
                else:
                    ymin = 0
                rows_by_page.append((pn, build_rows(pd, crop, ymin, stats)))
            a = assemble(rows_by_page, header, q['id'])
            a.update(header)
            a['pages'] = q['pages']
            a.pop('ca_imgs', None)
            parsed.append(a)
        except Exception as e:
            import traceback
            problems.append((q['id'], q['pages'][0], repr(e)))
            if os.environ.get('CB_TRACE'):
                traceback.print_exc()
    return parsed, problems, dict(stats)

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('pdf', nargs='?', default=os.path.join(ROOT, '_to_delete', 'questionbank-export-2026-12-1.pdf'))
    ap.add_argument('--only-pages')
    ap.add_argument('--dry', action='store_true', help='parse and report, write nothing but images')
    ap.add_argument('--dump', help='write the parsed questions to this json')
    ap.add_argument('--cache', help='parse only, save the raw parse to this json and stop')
    ap.add_argument('--from-cache', help='comma separated cache files: skip the PDF, just validate / dedupe / write')
    args = ap.parse_args()
    os.makedirs(IMG_DIR, exist_ok=True)

    parsed, problems = [], []
    if args.from_cache:
        for p in args.from_cache.split(','):
            d = json.load(open(p, encoding='utf-8'))
            parsed += d['parsed']; problems += [tuple(x) for x in d['problems']]
    else:
        doc = pymupdf.open(args.pdf)
        crop = Cropper(doc)
        # group pages into questions
        questions = []          # dict(id, pages=[pn])
        for pn in parse_range(args.only_pages, len(doc)):
            t = doc[pn].get_text()[:60]
            m = re.match(r'Question ID:\s*(\w+)', t)
            if m:
                questions.append(dict(id=m.group(1), pages=[pn]))
            elif questions:
                questions[-1]['pages'].append(pn)
        print(f'{len(questions)} questions on {sum(len(q["pages"]) for q in questions)} pages', flush=True)
        stats = collections.Counter()
        import time
        t0 = time.time(); done_pages = 0; next_mark = 50
        for q in questions:
            p, pr, st = parse_chunk((args.pdf, [q]), doc=doc, crop=crop)
            parsed += p; problems += pr; stats.update(st)
            done_pages += len(q['pages'])
            if done_pages >= next_mark:
                print(f'  {done_pages} pages  {time.time() - t0:.0f}s', flush=True)
                next_mark = (done_pages // 50 + 1) * 50
        print(f'parsed {done_pages} pages in {time.time() - t0:.0f}s', flush=True)
        print('stats', dict(stats))
        if args.cache:
            json.dump(dict(parsed=parsed, problems=problems), open(args.cache, 'w', encoding='utf-8'), ensure_ascii=False)
            print('cached', len(parsed), 'questions to', args.cache)
            return 0
    if args.dump:
        with open(args.dump, 'w', encoding='utf-8') as f:
            json.dump(parsed, f, ensure_ascii=False, indent=1)

    # ---- clean up / validate
    ok, skipped = [], collections.Counter()
    for a in parsed:
        why = []
        if a['test'] != 'Math':
            skipped['not math'] += 1
            continue
        if a['domain'] not in DOMAINS:
            why.append(f"unknown domain {a['domain']!r}")
        a['skill'] = a['skill'].replace('propor tional', 'proportional')
        a['difficulty'] = a['difficulty'].strip().lower()
        if a['difficulty'] not in ('easy', 'medium', 'hard'):
            why.append(f"difficulty {a['difficulty']!r}")
        mc = a['choices']
        if mc:
            if sorted(mc) != ['A', 'B', 'C', 'D'] or not all(mc.values()):
                why.append(f'choices {sorted(mc)} empty={[k for k, v in mc.items() if not v]}')
            if a['ca'] not in mc:
                why.append(f"answer {a['ca']!r} not among choices")
        else:
            if not a['ca'] and not a['ca_has_math']:
                why.append('no answer')
        if not a['prompt'] and not a['figs']:
            why.append('empty prompt')
        if why:
            problems.append((a['id'], a['pages'][0], '; '.join(why)))
            continue
        ok.append(a)
    print(f'{len(ok)} clean, {len(problems)} problems, skipped {dict(skipped)}')
    for p in problems[:40]:
        print('  PROBLEM', p)

    # ---- dedupe against the banks that exist
    existing = load_existing()
    ex_ids = {e['id'] for e in existing}
    ex_norm = [(norm_text(e['prompt']) + ''.join(norm_text(v) for v in e['choices'].values()), e['id']) for e in existing]
    ex_prompt = {norm_text(e['prompt']): e['id'] for e in existing if len(norm_text(e['prompt'])) > 25}
    fresh, dups = [], []
    seen_prompts = {}
    for a in ok:
        cid = 'cb_' + a['id']
        pn_ = norm_text(a['prompt'])
        reason = None
        if cid in ex_ids:
            reason = 'id'
        elif len(pn_) > 25 and pn_ in ex_prompt:
            reason = 'same text as ' + ex_prompt[pn_]
        else:
            full = pn_ + ''.join(norm_text(v) for v in a['choices'].values())
            if len(full) > 60:
                for t, eid in ex_norm:
                    if abs(len(t) - len(full)) < 0.2 * len(full) and difflib.SequenceMatcher(None, t, full).quick_ratio() > 0.93 \
                            and difflib.SequenceMatcher(None, t, full).ratio() > 0.93:
                        reason = f'near-identical to {eid}'
                        break
        if reason:
            dups.append((cid, reason))
        else:
            fresh.append(a)
    print(f'{len(dups)} duplicates of existing banks skipped; {len(fresh)} new questions')
    for d in dups[:25]:
        print('  DUP', d)

    # ---- write banks
    cards_have = card_ids()
    by_dom = collections.defaultdict(list)
    for a in fresh:
        by_dom[a['domain']].append(a)
    written = {}
    task_cards = {}
    for dom, lst in by_dom.items():
        slug = DOMAINS[dom]
        lst.sort(key=lambda a: (a['skill'], ['easy', 'medium', 'hard'].index(a['difficulty']), a['id']))
        count = collections.Counter()
        lines = []
        for a in lst:
            count[a['difficulty']] += 1
            num = f"{a['difficulty'].capitalize()} #{count[a['difficulty']]}"
            topic = SHORT_SKILL.get(a['skill'], a['skill'])
            formulas = []
            task_cards['cb_' + a['id']] = [c for c in SKILL_CARDS.get(a['skill'], []) if c in cards_have]
            ans = a['ca']
            fields = [f"id:{js_str('cb_' + a['id'])}", f'topic:{js_str(topic)}', f"difficulty:{js_str(a['difficulty'])}",
                      f'num:{js_str(num)}', f"prompt:{js_str(a['prompt'])}",
                      f"diagramHtml:{js_str(''.join(a['figs']))}"]
            if a['choices']:
                fields += ["type:'mcq'", 'choices:{ ' + ', '.join(f'{k}:{js_str(v)}' for k, v in sorted(a['choices'].items())) + ' }']
            else:
                fields += ["type:'gridin'"]
            fields += [f'answer:{js_str(ans)}', 'formulas:' + json.dumps(formulas)]
            if a['expl']:
                fields.append(f"explanation:{js_str(a['expl'])}")
            fields += [f'domain:{js_str(dom)}', f"skill:{js_str(a['skill'])}", "src:'cb'"]
            lines.append('  { ' + ', '.join(fields) + ' },')
        body = (f"// College Board question bank - {dom} ({len(lst)} questions)\n"
                f"// Generated by tools/parse_cb_pdf.py from questionbank-export-2026-12-1.pdf. Do not hand-edit; re-run the script.\n"
                "// Math drawn as vector shapes in the PDF is a cropped picture in data/img_cb/ (class cb-m); real text math is $...$.\n"
                "window.SAT_QUESTIONS.push(\n" + '\n'.join(lines) + '\n);\n')
        path = os.path.join(ROOT, 'data', f'q_cb_{slug}.js')
        if not args.dry:
            with open(path, 'w', encoding='utf-8') as f:
                f.write(body)
        written[slug] = len(lst)
    if not args.dry:
        lines = [f'    {js_str(k)}: {json.dumps(v)},' for k, v in task_cards.items()]
        with open(os.path.join(ROOT, 'data', 'cards_map_cb.js'), 'w', encoding='utf-8') as f:
            f.write('// Cards for the College Board bank (data/q_cb_*.js). Generated by tools/parse_cb_pdf.py. Only v2 card ids that exist.\n'
                    'Object.assign(window.TASK_CARDS, {\n' + '\n'.join(lines) + '\n});\n')
    empty = [k for k, v in task_cards.items() if not v]
    print('questions with no card:', len(empty))
    print('written', written)
    json.dump(dict(fresh=[{k: v for k, v in a.items() if k not in ('ca_imgs',)} for a in fresh]),
              open(os.path.join(ROOT, '_to_delete', '_claude_tmp', 'cb', 'fresh.json'), 'w', encoding='utf-8'), ensure_ascii=False)
    return 0

if __name__ == '__main__':
    sys.exit(main())

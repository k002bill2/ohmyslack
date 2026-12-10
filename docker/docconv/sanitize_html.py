"""첨부 HTML 허용 목록 정화기(ADR-005 §7 D1, TRD §6-1-2 (7)). 격리 컨테이너 안에서만 실행한다 — 서버 프로세스는 HTML을 파싱하지 않는다.

사용: python3.11 -I -S -B sanitize_html.py <입력 파일> <출력 디렉터리>
출력: <출력>/index.html(UTF-8 정화 HTML) + <출력>/info('html=1' 한 줄). 입력이 MAX_INPUT_BYTES를 넘으면 출력 없이 65.

안전 보장은 파서가 아니라 직렬화에 있다(html.parser는 HTML5 트리 빌더가 아님): 허용 목록 태그·속성만 다시 쓰고, 모든 텍스트·속성 값을
이스케이프하며, 처리하지 않는 토큰(주석·PI·선언·CDATA)은 버린다. raw text 요소는 style만 내보내고 그 안의 '<'·백슬래시는 CSS 이스케이프로 쓴다.
svg는 안전 부분집합만(도형·텍스트·그룹·정의 + 표현 속성). URL 규칙(href = 같은 문서 '#조각'만, url() = '#조각'·data:image만, src = img data:image만)은
네임스페이스와 무관하게 같게 적용한다 — 정화기와 브라우저가 svg 안팎을 다르게 보더라도(mXSS 유형) 구조만 달라질 뿐 마크업·요청이 생기지 않는다.
svg 안 <style>은 raw text가 아니라 브라우저가 엔티티를 푼다 → 그 안의 '&'도 CSS 이스케이프로 써서 'u&#114;l(' 같은 재조립을 막는다.
CSS에서 지운 자리(주석·at-rule·@font-face 블록)에는 공백을 남기고 제거를 고정점까지 반복한다 — 앞뒤가 이어 붙어 '@im@import ;port' → '@import'처럼
다시 만들어지는 것을 막고(HTML-SEC-01), 끝까지 금지 패턴이 남거나 수렴하지 않으면 그 CSS를 통째로 비운다(fail-closed).
정화 결과를 다시 정화해도 같은 바이트다(멱등 — sanitize-html-direct·preview-html-real.unit.test.ts).
"""
import codecs
import re
import sys
from html import unescape as html_unescape
from html.parser import HTMLParser

# 서버 PREVIEW_HTML_MAX_BYTES(packages/shared/src/attachments.ts, 8 MiB)와 같은 값 — preview-worker.unit.test.ts가 대조한다.
# 넘는 입력은 정화하지 않는다(잘린 HTML은 태그 중간 절단 위험 — 렌더 0, 비영 종료 → 서버 conversion_failed). 서버는 이 크기를 넘는 첨부에 작업을 만들지 않는다(too_large).
MAX_INPUT_BYTES = 8388608
REPL = chr(0xFFFD)

ALLOWED_TAGS = frozenset("""
html head body div span p br hr h1 h2 h3 h4 h5 h6 a abbr b i u s strong em small mark sub sup code pre kbd samp var q cite
blockquote dfn time data del ins bdi bdo ruby rt rp ul ol li dl dt dd menu table caption colgroup col thead tbody tfoot tr th td
img figure figcaption main header footer nav section article aside address hgroup search details summary dialog center font big
tt strike nobr wbr label button input select option optgroup textarea fieldset legend output progress meter style
""".split())
VOID_TAGS = frozenset("br hr img col wbr input".split())
# 내용까지 버린다(스크립트·외부 문서·raw text/RCDATA·외래 콘텐츠). math는 통째로(mXSS 표면 0). svg는 아래 안전 부분집합만.
DROP_WITH_CONTENT = frozenset("""
script noscript title xmp plaintext noembed noframes iframe frameset object applet template math canvas audio video
picture portal fencedframe
""".split())
# svg 안전 부분집합(html.parser가 소문자로 준다 — 브라우저 HTML 파서가 외래 콘텐츠에서 viewBox·linearGradient 등 대소문자를 되돌린다).
SVG_TAGS = frozenset("""
svg g path rect circle ellipse line polyline polygon text tspan defs marker lineargradient radialgradient stop clippath mask
pattern style
""".split())
# svg 안에서 내용까지 버린다: 스크립트·HTML 통합 지점(foreignObject·title·desc)·외부/내부 참조 요소(use·image·feImage·필터)·속성 변조 애니메이션.
SVG_DROP_WITH_CONTENT = DROP_WITH_CONTENT | frozenset("""
script foreignobject title desc use image feimage filter animate set animatetransform animatemotion animatecolor discard
symbol switch iframe canvas video audio handler listener
""".split())
SVG_ATTRS = frozenset("""
id class style lang tabindex role width height viewbox preserveaspectratio x y x1 y1 x2 y2 cx cy r rx ry d points pathlength
fill fill-opacity fill-rule stroke stroke-width stroke-linecap stroke-linejoin stroke-dasharray stroke-dashoffset stroke-opacity
stroke-miterlimit opacity transform transform-origin font-family font-size font-weight font-style font-variant text-anchor
dominant-baseline alignment-baseline baseline-shift letter-spacing word-spacing text-decoration dx dy rotate textlength
lengthadjust writing-mode marker-start marker-mid marker-end refx refy markerwidth markerheight markerunits orient offset
stop-color stop-opacity gradientunits gradienttransform spreadmethod fx fy fr clip-path clip-rule clippathunits mask maskunits
maskcontentunits patternunits patterncontentunits patterntransform vector-effect visibility display overflow paint-order
shape-rendering text-rendering color focusable
""".split())
# 네임스페이스 선언은 이름표일 뿐 요청 대상이 아니다 — 정확히 이 값일 때만 남긴다(text/html 파서는 어차피 무시).
SVG_NAMESPACES = {"xmlns": "http://www.w3.org/2000/svg", "xmlns:xlink": "http://www.w3.org/1999/xlink"}
# 내용이 없는(void) 위험 요소: 태그만 버린다.
DROP_VOID = frozenset("base link meta frame embed param source track keygen image isindex".split())

GLOBAL_ATTRS = frozenset("""
id class style title lang dir hidden role tabindex align valign width height border cellpadding cellspacing bgcolor color face
size colspan rowspan scope headers span start reversed value alt open disabled checked selected readonly placeholder label
multiple rows cols min max low high optimum datetime nowrap abbr wrap maxlength minlength step translate type
""".split())
BOOLEAN_ATTRS = frozenset("hidden open disabled checked selected readonly multiple reversed nowrap".split())
INPUT_TYPES = frozenset("""
text search email tel number password checkbox radio range date time datetime-local month week color button submit reset
""".split())
BUTTON_TYPES = frozenset("button submit reset".split())
LIST_TYPES = frozenset("1 a A i I disc circle square".split())
ATTR_NAME = re.compile(r"^(?:aria|data)-[a-z0-9][a-z0-9_.-]*$")

# 같은 문서 조각 참조: CSS·svg 속성 url(#id)와 HTML a[href="#…"]. 조각 이동은 네트워크 요청이 없다(실브라우저 실측 — REPORT).
FRAGMENT_ID = re.compile(r"^#[A-Za-z0-9_.:-]+$")
FRAGMENT_HREF = re.compile(r"^#[^\s\"'<>\\`\x00-\x1f\x7f]*$")
DATA_IMAGE = re.compile(r"^data:image/(?:png|jpeg|gif|webp)(?:;base64,[A-Za-z0-9+/=]*|,[A-Za-z0-9%._~!$'()*+,;=:@/?-]*)$")
# 본문에서 따옴표·괄호·세미콜론·백슬래시·공백류는 퍼센트 인코딩(HTML-SEC2-01): 호출 밖 따옴표와 짝이 어긋난 브라우저 토큰화에서도 문자열 안 글자가 함수·선언 경계가 되지 않게 한다. data URL 의미는 같다.
DATA_UNSAFE = re.compile(r"[()'\";\\\s]")
URL_WS = re.compile(r"[\t\n\r]")
URL_TRIM = "".join(chr(c) for c in range(0x21))


def clean_data_image(value):
    """img src·CSS url(): data:image/(png|jpeg|gif|webp)만. 브라우저처럼 탭·개행을 지우고 앞뒤 C0·공백을 잘라 정규화한 값을 돌려준다."""
    v = URL_WS.sub("", value).strip(URL_TRIM)
    head, sep, rest = v.partition(",")
    if not sep:
        return None
    v = head.lower() + "," + rest
    if not DATA_IMAGE.match(v):
        return None
    return head.lower() + "," + DATA_UNSAFE.sub(lambda m: "%%%02X" % ord(m.group()), rest)


CSS_ESCAPE = re.compile(r"\\(?:([0-9a-fA-F]{1,6})[ \t\n\r\f]?|(\r\n|[\n\r\f])|(.))", re.S)


def _css_unescape(m):
    if m.group(1) is not None:
        cp = int(m.group(1), 16)
        if cp == 0 or cp > 0x10FFFF or 0xD800 <= cp <= 0xDFFF:
            return REPL
        return chr(cp)
    if m.group(2) is not None:
        return ""
    return m.group(3)


CSS_COMMENT = re.compile(r"/\*.*?(?:\*/|$)", re.S)
CSS_AT_STATEMENT = re.compile(r"@(?:import|namespace)\b[^;{}]*;?", re.I)
CSS_FONT_FACE = re.compile(r"@font-face\b", re.I)
# 외부 자원을 문자열 인자로도 받는 함수·구형 실행 함수(url()은 따로 — data:image만 남김).
CSS_FETCH_FUNC = re.compile(r"(?:-[a-z]+-)?(?:image-set|image|src|url-prefix|domain|regexp|element|cross-fade|expression)\s*\(", re.I)
CSS_URL_FUNC = re.compile(r"url\s*\(", re.I)
CSS_BAD_PROP = re.compile(r"(?:behavior|-moz-binding)\s*:", re.I)
# 제거 반복 상한. 한 번에 한 겹씩 벗겨지므로 정상 문서는 1~2회에 수렴한다 — 상한까지 바뀌면 적대 입력으로 보고 비운다.
CSS_MAX_ROUNDS = 8


def _call_end(css, start):
    """여는 괄호 다음 위치 start부터 짝이 맞는 ')' 다음 위치(따옴표 안 괄호 무시). 끝까지 없으면 len."""
    depth, quote, i, n = 1, None, start, len(css)
    while i < n:
        c = css[i]
        if quote:
            if c == quote:
                quote = None
        elif c in "\"'":
            quote = c
        elif c == "(":
            depth += 1
        elif c == ")":
            depth -= 1
            if depth == 0:
                return i + 1
        i += 1
    return n


def _replace_calls(css, pattern, keep):
    out, pos = [], 0
    while True:
        m = pattern.search(css, pos)
        if m is None:
            out.append(css[pos:])
            return "".join(out)
        end = _call_end(css, m.end())
        closed = end > m.end() and css[end - 1:end] == ")"
        out.append(css[pos:m.start()])
        out.append(keep(css[m.end():end - 1] if closed else css[m.end():end]))
        pos = end


def _url_keep(arg):
    v = arg.strip()
    if len(v) >= 2 and v[0] == v[-1] and v[0] in "\"'":
        v = v[1:-1]
    frag = URL_WS.sub("", v).strip(URL_TRIM)
    if FRAGMENT_ID.match(frag):
        return 'url("' + frag + '")'
    data = clean_data_image(v)
    return 'url("' + data + '")' if data is not None else "none"


def _drop_blocks(css, pattern):
    """@font-face { … } 블록을 통째로 지운다(중괄호 짝 맞춤, 닫히지 않으면 끝까지)."""
    out, pos = [], 0
    while True:
        m = pattern.search(css, pos)
        if m is None:
            out.append(css[pos:])
            return "".join(out)
        out.append(css[pos:m.start()])
        out.append(" ")
        brace = css.find("{", m.end())
        if brace < 0:
            return "".join(out)
        depth, i = 1, brace + 1
        while i < len(css) and depth:
            depth += {"{": 1, "}": -1}.get(css[i], 0)
            i += 1
        pos = i


def _strip_css(css):
    """제거 한 바퀴(이스케이프를 푼 문자열에서). 주석은 빈 문자열로 지워 정상 CSS(.a/**/.b)를 보존하고, at-rule·@font-face 블록을 지운 자리에는 공백을 남긴다. 주석이 이어 붙인 재조립은 고정점 반복·최종 재검사가 막는다."""
    css = CSS_COMMENT.sub("", css)
    css = _drop_blocks(css, CSS_FONT_FACE)
    css = CSS_AT_STATEMENT.sub(" ", css)
    css = _replace_calls(css, CSS_FETCH_FUNC, lambda _arg: "none")
    css = _replace_calls(css, CSS_URL_FUNC, _url_keep)
    return CSS_BAD_PROP.sub("-ohmyslack-removed:", css)


def clean_css(css, svg=False):
    """<style> 본문·style 속성·svg 표현 속성 공통. 이스케이프를 먼저 풀어(대소문자·백슬래시 우회 무력화) 판정하고, 결과의 백슬래시·'<'는 다시
    이스케이프한다. svg 안 <style> 본문(svg=True)은 '&'도 이스케이프한다(브라우저가 엔티티를 푸는 요소). HTML <style>의 '&'는 CSS 중첩 선택자라 둔다."""
    css = css.replace("\x00", REPL)
    css = CSS_ESCAPE.sub(_css_unescape, css)
    for _ in range(CSS_MAX_ROUNDS):
        stripped = _strip_css(css)
        if stripped == css:
            break
        css = stripped
    else:
        return ""
    if CSS_AT_STATEMENT.search(css) or CSS_FONT_FACE.search(css) or CSS_FETCH_FUNC.search(css):
        return ""
    css = css.replace("\\", "\\5c ").replace("<", "\\3c ")
    return css.replace("&", "\\26 ") if svg else css


def esc_text(s):
    return s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace("\x00", REPL)


def esc_attr(s):
    return esc_text(s).replace('"', "&quot;")


def _type_ok(tag, value):
    v = value.strip()
    if tag == "input":
        return v.lower() in INPUT_TYPES
    if tag == "button":
        return v.lower() in BUTTON_TYPES
    return tag in ("ol", "ul", "li") and v in LIST_TYPES


def _svg_attr(name, value):
    """svg 속성: 표현·도형 허용 목록. 값은 CSS로 해석될 수 있어(fill·marker-end 등 url()) 모두 CSS 정화를 거친다. 네임스페이스는 정확한 값만."""
    if name in SVG_NAMESPACES:
        return value if value == SVG_NAMESPACES[name] else None
    if name not in SVG_ATTRS and not ATTR_NAME.match(name):
        return None
    return clean_css(value).strip()


def clean_attrs(tag, attrs, svg=False):
    """허용 목록 속성만(같은 이름은 첫 번째만 — 브라우저 규칙). URL 속성: img src는 data:image만, a href는 같은 문서 '#조각'만, 그 밖 전부 제거."""
    out, seen = [], set()
    for name, value in attrs:
        if name in seen:
            continue
        seen.add(name)
        value = "" if value is None else value
        if svg:
            value = _svg_attr(name, value)
            if value is None:
                continue
            out.append(' %s="%s"' % (name, esc_attr(value)))
            continue
        if name == "href":
            value = URL_WS.sub("", value).strip(URL_TRIM)
            if tag != "a" or not FRAGMENT_HREF.match(value):
                continue
        elif name == "src":
            if tag != "img":
                continue
            value = clean_data_image(value)
            if value is None:
                continue
        elif name == "style":
            value = clean_css(value).strip()
            if not value:
                continue
        elif name == "type":
            if not _type_ok(tag, value):
                continue
        elif name not in GLOBAL_ATTRS and not ATTR_NAME.match(name):
            continue
        if value == "" and name in BOOLEAN_ATTRS:
            out.append(" " + name)
        else:
            out.append(' %s="%s"' % (name, esc_attr(value)))
    return "".join(out)


class Sanitizer(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.out = []
        self.doctype = False
        self.started = False
        self.skip_tag = None
        self.skip_depth = 0
        self.in_style = False
        self.style_svg = False
        self.style_buf = []
        self.in_textarea = False
        self.svg_depth = 0

    def handle_starttag(self, tag, attrs):
        self.started = True
        if self.skip_tag is not None:
            if tag == self.skip_tag:
                self.skip_depth += 1
            return
        if self.in_textarea or self.in_style:
            return
        svg = self.svg_depth > 0
        if tag in (SVG_DROP_WITH_CONTENT if svg else DROP_WITH_CONTENT):
            self.skip_tag, self.skip_depth = tag, 1
            return
        # svg 안에서는 svg 요소만, 밖에서는 HTML 요소(+ svg 루트)만 낸다 — 그 밖 태그는 버리고 텍스트는 남긴다.
        if svg and tag not in SVG_TAGS:
            return
        if not svg and (tag in DROP_VOID or (tag not in ALLOWED_TAGS and tag != "svg")):
            return
        if tag == "style":
            self.out.append("<style>")
            self.in_style, self.style_svg, self.style_buf = True, svg, []
            return
        self.out.append("<%s%s>" % (tag, clean_attrs(tag, attrs, svg or tag == "svg")))
        if tag == "svg":
            self.svg_depth += 1
        elif tag == "textarea":
            self.in_textarea = True

    def handle_startendtag(self, tag, attrs):
        self.handle_starttag(tag, attrs)
        if tag not in VOID_TAGS:
            self.handle_endtag(tag)

    def handle_endtag(self, tag):
        if self.skip_tag is not None:
            if tag == self.skip_tag:
                self.skip_depth -= 1
                if self.skip_depth == 0:
                    self.skip_tag = None
            return
        if self.in_style:
            if tag == "style":
                self.flush_style()
            return
        if self.in_textarea and tag != "textarea":
            return
        if self.svg_depth > 0:
            if tag in SVG_TAGS:
                self.out.append("</%s>" % tag)
                if tag == "svg":
                    self.svg_depth -= 1
            return
        if tag in ALLOWED_TAGS and tag not in VOID_TAGS:
            self.out.append("</%s>" % tag)
            if tag == "textarea":
                self.in_textarea = False

    def flush_style(self):
        css = "".join(self.style_buf)
        if self.style_svg:
            # svg 안 <style>은 브라우저가 엔티티를 푼 뒤 CSS로 읽는다 — 같은 순서로 풀어서 판정한다('u&#114;l(' → 'url(' → none).
            # 원본에서 이 본문은 브라우저가 마크업으로 읽는다(<svg><style><img onerror> mXSS 유형) — '<'가 있으면 CSS가 아니므로 본문을 통째로 버린다.
            css = html_unescape(css)
            if "<" in css:
                css = ""
        self.out.append(clean_css(css, self.style_svg))
        self.out.append("</style>")
        self.in_style, self.style_buf = False, []

    def handle_data(self, data):
        if self.skip_tag is not None:
            return
        if self.in_style:
            self.style_buf.append(data)
            return
        if data.strip():
            self.started = True
        self.out.append(esc_text(data))

    def handle_decl(self, decl):
        # 첫 토큰(앞 공백·주석 제외)인 <!doctype html …>만 표준 모드 선언으로 남긴다. 그 밖 선언은 버린다.
        if not self.started and not self.doctype and decl.lower().startswith("doctype html"):
            self.doctype = True

    def handle_comment(self, data):
        return

    def handle_pi(self, data):
        return

    def unknown_decl(self, data):
        return

    def result(self):
        if self.in_style:
            self.flush_style()
        head = "<!doctype html>" if self.doctype else ""
        return head + '<meta charset="utf-8">' + "".join(self.out)


LEGACY_KO = frozenset("euc-kr euc_kr ks_c_5601-1987 ksc5601 ks_c_5601 cp949 windows-949 x-windows-949 uhc".split())
CHARSET_DECL = re.compile(rb"""charset\s*=\s*["']?\s*([A-Za-z0-9_.:-]+)""", re.I)


def decode(raw):
    """BOM → UTF-8(엄격) → 선언(meta charset·http-equiv)이 EUC-KR 계열이면 cp949 → UTF-8 대체 문자."""
    if raw.startswith(codecs.BOM_UTF8):
        raw = raw[3:]
    elif raw.startswith(codecs.BOM_UTF16_LE):
        return raw[2:].decode("utf-16-le", "replace")
    elif raw.startswith(codecs.BOM_UTF16_BE):
        return raw[2:].decode("utf-16-be", "replace")
    try:
        return codecs.getincrementaldecoder("utf-8")("strict").decode(raw, final=True)
    except UnicodeDecodeError:
        pass
    m = CHARSET_DECL.search(raw[:1024])
    if m is not None and m.group(1).decode("ascii", "replace").lower() in LEGACY_KO:
        return codecs.getincrementaldecoder("cp949")("replace").decode(raw, final=True)
    return codecs.getincrementaldecoder("utf-8")("replace").decode(raw, final=True)


# 속성이 붙은 raw text 끝 태그(</style x>·</script\n/>): 브라우저는 '</style' 뒤 공백·'/'에서 끝 태그로 읽고 속성은 버린다. html.parser는 버전에 따라
# 이를 끝으로 보지 않아 뒤 문서가 style 본문·건너뛰기 구간에 들어간다(리뷰 P3 #2, 3.9 실측) — 먼저 '</style>'로 바꿔 버전과 무관하게 맞춘다. '<'에서 멈춰 선형.
RAWTEXT_END_WITH_ATTRS = re.compile(r"</(style|script)[\t\n\r\f /][^<>]*>", re.I)


def sanitize(text):
    parser = Sanitizer()
    parser.feed(RAWTEXT_END_WITH_ATTRS.sub(r"</\1>", text))
    parser.close()
    return parser.result()


def main(argv):
    if len(argv) != 3:
        return 64
    with open(argv[1], "rb") as f:
        raw = f.read(MAX_INPUT_BYTES + 1)
    if len(raw) > MAX_INPUT_BYTES:
        return 65
    html = sanitize(decode(raw))
    with open(argv[2] + "/index.html", "wb") as f:
        f.write(html.encode("utf-8", "replace"))
    with open(argv[2] + "/info", "wb") as f:
        f.write(b"html=1\n")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))

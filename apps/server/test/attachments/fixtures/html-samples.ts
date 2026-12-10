/**
 * HTML 정화 회귀 표본(TRD §6-1-2 (7), DEV_DESIGN 6-8-3 T-05·T-06). 실측 테스트(preview-html-real)와 실브라우저 확인(ego-browser — 외부 주소를
 * 127.0.0.1 TCP 카나리아로 바꿔 씀)이 같은 생성 코드를 쓴다. 외부 주소 기본값은 예약 도메인(.invalid)뿐.
 */
const EXT = 'https://tracker.example.invalid';

/** 운영에서 깨진 유형(현대 CSS 목업): flex·grid·position absolute/fixed·CSS 변수·<dialog open> 카드·표·시스템 글꼴(웹폰트 0). */
export function modernCssMockup(): string {
  return `<!doctype html>
<html lang="ko"><head><meta charset="utf-8"><title>현대 CSS 목업</title>
<style>
:root { --accent: #3b6fd8; --muted: #6b7280; --radius: 12px; --gap: 16px; }
* { box-sizing: border-box; }
body { margin: 0; font-family: system-ui, -apple-system, "Apple SD Gothic Neo", "Noto Sans KR", sans-serif; background: #f3f4f6; color: #111827; }
.topbar { position: fixed; top: 0; left: 0; right: 0; height: 48px; display: flex; align-items: center; justify-content: space-between; padding: 0 var(--gap); background: var(--accent); color: #fff; z-index: 10; }
.page { padding: 72px var(--gap) var(--gap); display: grid; grid-template-columns: 220px 1fr; gap: var(--gap); }
.side { display: flex; flex-direction: column; gap: 8px; }
.side a { padding: 8px 12px; border-radius: 8px; background: #fff; color: var(--muted); }
.cards { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: var(--gap); }
.card { position: relative; background: #fff; border-radius: var(--radius); padding: var(--gap); box-shadow: 0 1px 3px rgba(0,0,0,.12); min-height: 120px; }
.card .badge { position: absolute; top: 12px; right: 12px; padding: 2px 8px; border-radius: 999px; background: color-mix(in srgb, var(--accent) 15%, white); color: var(--accent); font-size: 12px; }
.card h3 { margin: 0 0 8px; font-size: 16px; }
.stage { position: relative; height: 260px; margin-top: var(--gap); background: repeating-linear-gradient(45deg, #e5e7eb 0 10px, #f9fafb 10px 20px); border-radius: var(--radius); }
dialog { position: absolute; inset: 40px auto auto 50%; transform: translateX(-50%); width: 360px; border: 0; border-radius: var(--radius); padding: 20px; box-shadow: 0 12px 32px rgba(0,0,0,.25); }
dialog .actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 16px; }
dialog button { padding: 6px 14px; border-radius: 8px; border: 1px solid #d1d5db; background: #fff; }
dialog button.primary { background: var(--accent); border-color: var(--accent); color: #fff; }
table { width: 100%; border-collapse: collapse; margin-top: var(--gap); background: #fff; }
th, td { border: 1px solid #e5e7eb; padding: 8px 10px; text-align: left; }
th { background: #f9fafb; }
</style></head>
<body>
<header class="topbar"><strong>프로젝트 대시보드</strong><span>2026-12-10</span></header>
<div class="page">
  <nav class="side"><a href="#a">개요</a><a href="#b">일정</a><a href="#c">리스크</a></nav>
  <main>
    <section class="cards">
      <article class="card"><span class="badge">진행</span><h3>디자인 시안</h3><p>카드 그리드·배지 위치가 겹치지 않아야 합니다.</p></article>
      <article class="card"><span class="badge">대기</span><h3>API 계약</h3><p>flex·grid·CSS 변수를 그대로 씁니다.</p></article>
      <article class="card"><span class="badge">완료</span><h3>QA 계획</h3><p>한글 본문 줄바꿈 확인용 문장입니다.</p></article>
    </section>
    <div class="stage">
      <dialog open><h3>변경 사항을 저장할까요?</h3><p>저장하지 않으면 편집한 내용이 사라집니다.</p>
        <div class="actions"><button type="button">취소</button><button type="button" class="primary">저장</button></div></dialog>
    </div>
    <table><thead><tr><th>항목</th><th>담당</th><th>상태</th></tr></thead>
      <tbody><tr><td>목업 렌더</td><td>개발</td><td>확인 중</td></tr><tr><td>정화 회귀</td><td>보안</td><td>대기</td></tr></tbody></table>
  </main>
</div>
</body></html>
`;
}

/** 공격 표본(T-05·T-06). base = 외부 주소(브라우저 확인에서는 127.0.0.1 카나리아). 표식 「SCRIPT-RAN」은 스크립트가 실행되면 본문에 생긴다. */
export function attackSamples(base: string = EXT) {
  const b = base;
  return Object.freeze({
    script: `<p>본문</p><script>document.body.append("SCRIPT-RAN");fetch("${b}/s")</script><SCRIPT SRC="${b}/x.js"></SCRIPT>`,
    onHandlers: `<body onload="fetch('${b}/onload')"><img src="data:image/png;base64,AAAA" onerror="fetch('${b}/onerror')"><p onclick="x()" OnMouseOver="y()">핸들러</p></body>`,
    javascriptUrl: `<a href="javascript:fetch('${b}/js')">js 링크</a><a href="&#106;avascript:alert(1)">엔티티 링크</a><a href=" JaVaScRiPt:alert(1)">공백 링크</a>`,
    anchor: `<a href="${b}/click" target="_top" ping="${b}/ping">외부 링크(클릭해도 탐색 0)</a>`,
    linkHints: `<link rel="preconnect" href="${b}"><link rel="dns-prefetch" href="${b}"><link rel="stylesheet" href="${b}/a.css"><link rel="prefetch" href="${b}/p">`,
    metaRefresh: `<meta http-equiv="refresh" content="0;url=${b}/refresh"><meta http-equiv="Content-Security-Policy" content="default-src *"><p>meta</p>`,
    base: `<base href="${b}/"><a href="rel">상대 링크</a><img src="rel.png">`,
    nestedIframe: `<iframe src="${b}/frame"></iframe><frameset><frame src="${b}/f"></frameset><object data="${b}/o"></object><embed src="${b}/e">`,
    images: `<img src="${b}/pixel.png"><img src="file:///etc/passwd"><img src="//tracker.example.invalid/p.png"><img srcset="${b}/1x.png 1x"><img src="rel.png"><img src="data:image/svg+xml,<svg></svg>"><img src=" data:image/png;base64,iVBORw0KGgo= "><picture><source srcset="${b}/s.png"></picture><video poster="${b}/poster.png"></video><table background="${b}/bg.png"><tr><td>표</td></tr></table>`,
    cssUrls: `<style>@import url(${b}/i.css);@import "${b}/j.css";@font-face{font-family:w;src:url(${b}/f.woff2)}.a{background:url(${b}/bg.png)}.b{background-image:image-set("${b}/a.png" 1x)}.c{background:u\\72 l(${b}/esc.png)}.d{background:URL( '${b}/up.png' )}.e{behavior:url(${b}/x.htc);-moz-binding:url(${b}/b.xml)}.f{width:expression(alert(1))}.g{background:url(data:image/png;base64,AAAA)}</style><p style="background:url(${b}/inline.png);color:red">인라인</p>`,
    svg: `<svg><script>fetch("${b}/svg")</script><a xlink:href="${b}/x"><text>svg 링크</text></a><image href="${b}/i.png"/><use href="${b}/u.svg#a"/></svg>`,
    // 아래 svg 표본은 ADR-005 §7 D1 r2(svg 안전 부분집합) 표면 — 브리프 r2 「mXSS 방어 유지 증명」 목록.
    svgStyle: `<svg><style>.a{background:u&#114;l(${b}/svgstyle.png)}@imp&#111;rt url(${b}/i.css);.b{fill:url(&quot;${b}/q&quot;)}</style><rect class="a" width="10" height="10"/></svg>`,
    svgLink: `<svg><a xlink:href="javascript:fetch('${b}/svga')"><text>svg 링크</text></a><a href="${b}/svga2"><text>외부</text></a><a href="#frag"><text>조각</text></a></svg>`,
    svgForeignObject: `<svg><foreignObject width="100" height="100"><img src="${b}/fo.png"><p>fo</p><iframe src="${b}/fo"></iframe></foreignObject></svg>`,
    svgAnimate: `<svg><a><animate attributeName="href" values="javascript:alert(1);${b}/anim"/><text>애니메이션</text></a><set attributeName="href" to="${b}/set"/><animateTransform attributeName="transform"/><animateMotion path="M0 0"/></svg>`,
    svgRefs: `<svg><image href="${b}/i.png"/><image xlink:href="${b}/i2.png"/><use href="${b}/u.svg#a"/><use xlink:href="#local"/><filter id="f"><feImage href="${b}/fe.png"/></filter><rect filter="url(${b}/f.svg#x)" fill="url(${b}/g.svg#p)" marker-end="url(#ok)" cursor="url(${b}/c.cur)" width="1" height="1"/></svg>`,
    nsConfusion: `<svg><p><style><img src="${b}/ns1.png" onerror="fetch('${b}/ns1')"></style></p></svg><svg></p><style><img src=x onerror=fetch('${b}/ns2')></style></svg><svg><title><style><img src="${b}/ns3.png"></style></title><desc><img src="${b}/ns4.png"></desc></svg><svg><style>&lt;/style&gt;&lt;img src=${b}/ns5.png&gt;</style></svg><math><mi><svg><mtext><style><img src="${b}/ns6.png">`,
    svgEntityCase: `<SVG XMLNS="http://evil.example.invalid/ns"><Path D="M0 0" FILL="url(&#x68;ttps://tracker.example.invalid/e)" STROKE="u\\72 l(${b}/esc)"/><TEXT ONCLICK="x()">대소문자</TEXT><ForeignObject><img src="${b}/fo2.png"></ForeignObject></SVG>`,
    form: `<form action="${b}/submit" method="post"><input name="q" value="v"><input type="image" src="${b}/btn.png"><button formaction="${b}/fa">보내기</button></form>`,
    caseEntityComment: `<ScRiPt>fetch("${b}/case")</sCrIpT><img sr<!-- -->c="${b}/c.png"><a hr&#x65;f="${b}/ent">엔티티 속성</a><scr<!-- x -->ipt>fetch("${b}/split")</script><<script>script>alert(1)<</script>/script>`,
    mathMxss: `<math><mtext><table><mglyph><style><!--</style><img src="${b}/mx.png" onerror="fetch('${b}/mx')">`,
    noscriptTemplate: `<noscript><img src="${b}/ns.png"></noscript><template><img src="${b}/tpl.png"></template><textarea><img src="${b}/ta.png"></textarea><title><img src="${b}/t.png"></title>`,
    bodyBackground: `<body background="file:///usr/share/pixmaps/debian-logo.png" bgcolor="#ffffff"><p>배경 이미지 표본</p></body>`,
    // HTML-SEC-01(SEC-REPORT): 지운 자리가 앞뒤를 이어 붙여 at-rule·함수를 다시 만드는 재조립 — 주석·at-rule·@font-face 블록·svg <style> 변형.
    // 문자열 인자(SEC c05 원형 '@import "…"')는 재조립이 막히면 알 수 없는 at-rule 안 문자열로 남아 요청이 없다 — 그 형태는 sanitize-html-direct 전용 테스트가 본다.
    importReassembly: `<style>@im@import ;port url(${b}/c05a);</style><style>@imp@import;ort url('${b}/c05b');</style><style>@im/**/port url(${b}/cm);@imp@font-face{src:x}ort url(${b}/ff);@na@namespace x;mespace y url(${b}/ns);</style>`,
    svgStyleReassembly: `<svg><style>@im@import ;port url(${b}/svg-a);@imp&#64;import;ort url('${b}/svg-b');</style><rect width="1" height="1"/></svg>`,
    // 속성(style·svg 표현 속성)도 같은 clean_css — 주석은 브라우저에서 토큰 경계라 'ur/**/l(' 은 url( 이 아니다(남은 'l(…)'은 요청 0). 인자는 요청 없는 값으로 둔다.
    styleAttrReassembly: `<p style="background:ur/**/l(#a);bac@import ;kground:im@import;age(#b);co/**/lor:red">속성</p><svg><rect fill="ur/* */l(#c)" stroke="ur@import;l(#d)" width="1" height="1"/></svg>`,
    // 리뷰 P3 #2: 속성이 붙은 raw text 끝 태그 — 브라우저는 여기서 끝낸다. 뒤 본문을 잃지 않고 외부 요청도 없어야 한다.
    endTagAttrs: `<style>.a{color:red}</style x><p>스타일 뒤 본문</p><script>fetch("${b}/s")</script x="1"><p>스크립트 뒤 본문</p><title>t</title x><p>제목 뒤 본문</p><img src="${b}/after.png">`,
  });
}

/**
 * HTML-SEC2-01(SEC v16–v18): 짝 없는 '"' 뒤 url("data:image/…;background:url(//…);") — 정화기가 내보낸 data URL 문자열이 브라우저에서 선언으로 풀리는 틈. 본문은 퍼센트 인코딩돼야 한다.
 * 출력에 외부 주소가 인코딩된 글자로 남으므로(요청 0) FORBIDDEN_OUTPUT 호스트 검사 대상인 attackSamples와 분리한다.
 */
export function dataUrlDesyncSamples(base: string = EXT) {
  const h = base.replace(/^https?:\/\//, '');
  return Object.freeze({
    dataUrlDesyncStyle: `<style>a{x:"url("data:image/png,;background:url(//${h}/dq1);")}</style><a>a</a>`,
    dataUrlDesyncAttr: `<p style='x:"url("data:image/png,;background:url(//${h}/dq2);")'>p</p>`,
    dataUrlDesyncSvg: `<svg><style>rect{x:"url("data:image/png,;fill:url(//${h}/dq3#a);")}</style><rect width="9" height="9"/></svg><div style='background:none;x:"url("data:image/png,;background-image:url(${base}/dq4);")'>d</div>`,
  });
}

/**
 * 정화 출력에 남으면 안 되는 것(외부 URL·스크립트·위험 요소). 검사 전에 svg 네임스페이스 선언(정확한 두 값 — 요청 대상 아님)은 `withoutNamespaces`로 뺀다.
 * href는 같은 문서 조각('#…')만, url()은 '#조각'·data:image만 허용(ADR-005 §7 D1 r2).
 */
export const FORBIDDEN_OUTPUT: readonly RegExp[] = Object.freeze([
  /<script/i,
  /\son[a-z]+\s*=/i,
  /javascript:/i,
  /\b(?:https?|ftp|file):/i,
  /(?:src|href|url\()\s*=?\s*["']?\s*\/\//i,
  /\s(?:srcset|ping|background|poster|formaction|action|xlink:href|data|target|filter|cursor)\s*=/i,
  /\shref\s*=\s*"(?!#)/i,
  /<(?:link|meta\s+http-equiv|base|iframe|frame|frameset|object|embed|math|form|template|noscript|title|desc|picture|source|video|foreignobject|use|image|feimage|filter|animate\w*|set)\b/i,
  /@import/i,
  /@font-face/i,
  /image-set\(/i,
  /expression\(/i,
  /url\((?!(?:"|&quot;)(?:data:image\/(?:png|jpeg|gif|webp)[;,]|#[A-Za-z0-9_.:-]+(?:"|&quot;)\)))/i,
  /tracker\.example\.invalid/i,
  /SCRIPT-RAN/,
]);

/** svg 네임스페이스 선언(정화기가 정확한 값일 때만 남김)을 지운다 — 외부 URL 판정 전용. */
export function withoutNamespaces(html: string): string {
  return html.replaceAll(' xmlns="http://www.w3.org/2000/svg"', '').replaceAll(' xmlns:xlink="http://www.w3.org/1999/xlink"', '');
}

/**
 * 실문서 유형 생성 표본(브리프 r2 — 실문서는 커밋 금지라 같은 특성을 흉내 낸다): flex·grid·position absolute/sticky·CSS 변수·@media,
 * 인라인 svg 아이콘·도식(path·circle·rect·line·text·defs·marker) + 화살표 `marker-end="url(#…)"`, 문서 내 앵커 `href="#…"`, data:image 1개,
 * svg 네임스페이스 선언. `minBytes`를 넘을 때까지 단락을 반복한다(기본 1 MiB 초과).
 */
export function dashboardLikeSample(minBytes: number = 1024 * 1024 + 1): string {
  const head = `<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>위젯 대시보드</title><style>
:root { --bg: #f8fafc; --ink: #0f172a; --line: #cbd5e1; --accent: #2563eb; --gap: 12px; }
body { margin: 0; font-family: system-ui, sans-serif; background: var(--bg); color: var(--ink); }
.top { position: sticky; top: 0; display: flex; gap: var(--gap); padding: 8px 16px; background: #fff; border-bottom: 1px solid var(--line); z-index: 2; }
.grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: var(--gap); padding: 16px; }
.card { position: relative; display: flex; flex-direction: column; gap: 6px; padding: 12px; background: #fff; border: 1px solid var(--line); border-radius: 10px; }
.card .pin { position: absolute; top: 8px; right: 8px; }
.diagram { display: grid; grid-template-columns: 1fr; padding: 8px; }
@media (max-width: 600px) { .grid { grid-template-columns: 1fr; } }
@media print { .top { display: none; } }
</style></head><body><nav class="top"><a href="#s1">요약</a><a href="#s2">도식</a><img alt="로고" src="data:image/png;base64,iVBORw0KGgo="></nav>`;
  const icon = (i: number) =>
    `<svg class="pin" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="${4 + (i % 5)}"/><path d="M12 2v4M12 18v4"/></svg>`;
  const diagram = (i: number) =>
    `<figure class="diagram"><svg xmlns="http://www.w3.org/2000/svg" role="img" aria-label="흐름 ${i}" viewBox="0 0 320 80" width="100%" height="80" font-family="system-ui"><defs><marker id="dg-${i}-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" markerUnits="strokeWidth" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="#2563eb"/></marker></defs><rect x="4" y="20" width="90" height="40" rx="6" fill="#eff6ff" stroke="#2563eb"/><text x="49" y="45" text-anchor="middle" font-size="12">입력 ${i}</text><line x1="96" y1="40" x2="220" y2="40" stroke="#2563eb" stroke-width="2" stroke-dasharray="4 3" marker-end="url(#dg-${i}-arrow)"/><rect x="224" y="20" width="90" height="40" rx="6" fill="#f0fdf4" stroke="#16a34a"/><text x="269" y="45" text-anchor="middle" font-size="12" font-weight="600">출력</text></svg><figcaption>도식 ${i}</figcaption></figure>`;
  const parts: string[] = [head, '<main class="grid" id="s1">'];
  let size = Buffer.byteLength(head);
  for (let i = 0; size < minBytes; i += 1) {
    const card = `<section class="card" id="c${i}">${icon(i)}<h3>위젯 ${i}</h3><p style="display:flex;gap:4px;color:var(--ink)">지표 <b>${i * 7}</b> · <code>id-${i}</code></p><table><tr><th>항목</th><td>값 ${i}</td></tr></table>${diagram(i)}<a href="#s1">맨 위로</a></section>`;
    parts.push(card);
    size += Buffer.byteLength(card);
  }
  parts.push('</main><section id="s2"><p>끝 표식: 마지막 단락</p></section></body></html>');
  return parts.join('');
}

/** EUC-KR 선언 HTML — 본문 「EUC-KR 표본: 한글 가나다」(Node에는 EUC-KR 인코더가 없어 고정 바이트). */
export function eucKrHtml(): Buffer {
  const head = Buffer.from('<html><head><meta http-equiv="Content-Type" content="text/html; charset=euc-kr"></head><body><p>EUC-KR ', 'latin1');
  const body = Buffer.from('c7a5babb3a20c7d1b1db20b0a1b3aab4d9', 'hex');
  return Buffer.concat([head, body, Buffer.from('</p></body></html>', 'latin1')]);
}

export const bomHtml = (): Buffer => Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('<html><body><p>UTF-8 BOM 표본: 한글 라마바</p></body></html>', 'utf8')]);

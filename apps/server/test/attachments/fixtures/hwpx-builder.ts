import { storedZip } from './vba-builder.js';

/**
 * 실변환(PREVIEW_REAL)용 최소 HWPX(OWPML 패키지 — zip XML) 생성기. 저장소에 이진 HWPX를 두지 않는다(라이선스·개인정보 0).
 * 구성: `mimetype`(맨 앞·무압축) + `version.xml` + `META-INF/{container,manifest}.xml` + `Contents/{content.hpf,header.xml,section0.xml}`.
 * header는 글꼴(7개 언어)·테두리·글자·문단·스타일 각 1개만 둔다 — H2Orestart 0.9.0이 여는 최소 구성(S4 실측).
 * 출처: 일반 관념(KS X 6101 OWPML 패키지 구조, 공개 hwpxlib `testFile/tool/blank.hwpx` 구성 참고).
 */
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes" ?>';
const NS =
  'xmlns:ha="http://www.hancom.co.kr/hwpml/2011/app" xmlns:hp="http://www.hancom.co.kr/hwpml/2011/paragraph" ' +
  'xmlns:hs="http://www.hancom.co.kr/hwpml/2011/section" xmlns:hc="http://www.hancom.co.kr/hwpml/2011/core" ' +
  'xmlns:hh="http://www.hancom.co.kr/hwpml/2011/head" xmlns:hpf="http://www.hancom.co.kr/schema/2011/hpf" xmlns:opf="http://www.idpf.org/2007/opf/"';
const LANGS = ['HANGUL', 'LATIN', 'HANJA', 'JAPANESE', 'OTHER', 'SYMBOL', 'USER'] as const;
const PER_LANG = (value: string): string => LANGS.map((l) => `${l.toLowerCase()}="${value}"`).join(' ');

const HEADER =
  `${XML}<hh:head ${NS} version="1.4" secCnt="1"><hh:beginNum page="1" footnote="1" endnote="1" pic="1" tbl="1" equation="1"/><hh:refList>` +
  `<hh:fontfaces itemCnt="7">${LANGS.map((l) => `<hh:fontface lang="${l}" fontCnt="1"><hh:font id="0" face="함초롬바탕" type="TTF" isEmbedded="0"/></hh:fontface>`).join('')}</hh:fontfaces>` +
  '<hh:borderFills itemCnt="1"><hh:borderFill id="1" threeD="0" shadow="0" centerLine="NONE" breakCellSeparateLine="0">' +
  '<hh:slash type="NONE" Crooked="0" isCounter="0"/><hh:backSlash type="NONE" Crooked="0" isCounter="0"/>' +
  ['left', 'right', 'top', 'bottom'].map((side) => `<hh:${side}Border type="NONE" width="0.1 mm" color="#000000"/>`).join('') +
  '<hh:diagonal type="SOLID" width="0.1 mm" color="#000000"/></hh:borderFill></hh:borderFills>' +
  '<hh:charProperties itemCnt="1"><hh:charPr id="0" height="1000" textColor="#000000" shadeColor="none" useFontSpace="0" useKerning="0" symMark="NONE" borderFillIDRef="1">' +
  `<hh:fontRef ${PER_LANG('0')}/><hh:ratio ${PER_LANG('100')}/><hh:spacing ${PER_LANG('0')}/><hh:relSz ${PER_LANG('100')}/><hh:offset ${PER_LANG('0')}/></hh:charPr></hh:charProperties>` +
  '<hh:tabProperties itemCnt="1"><hh:tabPr id="0" autoTabLeft="0" autoTabRight="0"/></hh:tabProperties>' +
  '<hh:paraProperties itemCnt="1"><hh:paraPr id="0" tabPrIDRef="0" condense="0" fontLineHeight="0" snapToGrid="1" suppressLineNumbers="0" checked="0">' +
  '<hh:align horizontal="JUSTIFY" vertical="BASELINE"/><hh:heading type="NONE" idRef="0" level="0"/>' +
  '<hh:breakSetting breakLatinWord="KEEP_WORD" breakNonLatinWord="KEEP_WORD" widowOrphan="0" keepWithNext="0" keepLines="0" pageBreakBefore="0" lineWrap="BREAK"/>' +
  '<hh:autoSpacing eAsianEng="0" eAsianNum="0"/><hh:margin>' +
  ['intent', 'left', 'right', 'prev', 'next'].map((m) => `<hc:${m} value="0" unit="HWPUNIT"/>`).join('') +
  '</hh:margin><hh:lineSpacing type="PERCENT" value="160" unit="HWPUNIT"/>' +
  '<hh:border borderFillIDRef="1" offsetLeft="0" offsetRight="0" offsetTop="0" offsetBottom="0" connect="0" ignoreMargin="0"/></hh:paraPr></hh:paraProperties>' +
  '<hh:styles itemCnt="1"><hh:style id="0" type="PARA" name="바탕글" engName="Normal" paraPrIDRef="0" charPrIDRef="0" nextStyleIDRef="0" langID="1042" lockForm="0"/></hh:styles>' +
  '</hh:refList></hh:head>';

/** 구역 속성(A4 세로, 첫 문단 첫 run에만). */
const SEC_PR =
  '<hp:secPr id="" textDirection="HORIZONTAL" spaceColumns="1134" tabStop="8000" tabStopVal="4000" tabStopUnit="HWPUNIT" outlineShapeIDRef="0" memoShapeIDRef="0" textVerticalWidthHead="0" masterPageCnt="0">' +
  '<hp:grid lineGrid="0" charGrid="0" wonggojiFormat="0"/><hp:startNum pageStartsOn="BOTH" page="0" pic="0" tbl="0" equation="0"/>' +
  '<hp:visibility hideFirstHeader="0" hideFirstFooter="0" hideFirstMasterPage="0" border="SHOW_ALL" fill="SHOW_ALL" hideFirstPageNum="0" hideFirstEmptyLine="0" showLineNumber="0"/>' +
  '<hp:pagePr landscape="WIDELY" width="59528" height="84188" gutterType="LEFT_ONLY"><hp:margin header="4252" footer="4252" gutter="0" left="8504" right="8504" top="5668" bottom="4252"/></hp:pagePr></hp:secPr>';

const escapeXml = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const paragraph = (index: number, text: string): string =>
  `<hp:p id="${index + 1}" paraPrIDRef="0" styleIDRef="0" pageBreak="0" columnBreak="0" merged="0"><hp:run charPrIDRef="0">${index === 0 ? SEC_PR : ''}<hp:t>${escapeXml(text)}</hp:t></hp:run></hp:p>`;

/** 문단 목록 → HWPX 바이트. 업로드 판정(doc-sniff)도 `application/hwp+zip`으로 통과한다(mimetype 첫 항목·무압축). */
export function hwpxOf(paragraphs: readonly string[]): Buffer {
  const content =
    `${XML}<opf:package ${NS} version="" unique-identifier="" id=""><opf:metadata><opf:title/><opf:language>ko</opf:language></opf:metadata>` +
    '<opf:manifest><opf:item id="header" href="Contents/header.xml" media-type="application/xml"/><opf:item id="section0" href="Contents/section0.xml" media-type="application/xml"/></opf:manifest>' +
    '<opf:spine><opf:itemref idref="header"/><opf:itemref idref="section0"/></opf:spine></opf:package>';
  return storedZip([
    ['mimetype', 'application/hwp+zip'],
    ['version.xml', `${XML}<hv:HCFVersion xmlns:hv="http://www.hancom.co.kr/hwpml/2011/version" tagetApplication="WORDPROCESSOR" major="5" minor="0" micro="5" buildNumber="0" xmlVersion="1.4" application="ohmyslack-test" appVersion="0"/>`],
    ['META-INF/container.xml', `${XML}<ocf:container xmlns:ocf="urn:oasis:names:tc:opendocument:xmlns:container" xmlns:hpf="http://www.hancom.co.kr/schema/2011/hpf"><ocf:rootfiles><ocf:rootfile full-path="Contents/content.hpf" media-type="application/hwpml-package+xml"/></ocf:rootfiles></ocf:container>`],
    ['META-INF/manifest.xml', `${XML}<odf:manifest xmlns:odf="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0"/>`],
    ['Contents/content.hpf', content],
    ['Contents/header.xml', HEADER],
    ['Contents/section0.xml', `${XML}<hs:sec ${NS}>${paragraphs.map((text, i) => paragraph(i, text)).join('')}</hs:sec>`],
  ]);
}

/** 여러 쪽 HWPX — 쪽 나눔 대신 긴 문단을 반복한다(문단 n개). 쪽당 바이트·시간 실측용. */
export function longHwpx(paragraphCount: number): Buffer {
  const line = '한글 미리보기 실측 문단입니다. 가나다라마바사아자차카타파하 0123456789 ABCDEFGHIJ — 글꼴·배치 확인용 반복 문장.';
  return hwpxOf(Array.from({ length: paragraphCount }, (_, i) => `${i + 1}. ${line}`));
}

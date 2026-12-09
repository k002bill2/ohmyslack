import { constants, crc32, deflateRawSync } from 'node:zlib';

/**
 * Office 실변환(PREVIEW_REAL) 보안 표본 생성기 — 저장소에 이진 픽스처를 두지 않는다(라이선스·개인정보 0, 새 의존성 0).
 * 업로드 판정용 zip-builder(CRC 0·무압축 목록 전용)와 달리 LibreOffice가 실제로 여는 ZIP(CRC·크기 정확)을 만든다.
 * 출처: 일반 관념(ODF 1.3 flat XML·OOXML 패키지 구조, docprev-spike 표본과 같은 구성).
 */
interface RealZipEntry {
  readonly name: string;
  /** 압축된 바이트(raw deflate)와 원본 크기·CRC. 작은 항목은 deflated()로 만든다. */
  readonly z: Buffer;
  readonly size: number;
  readonly crc: number;
}

const deflated = (name: string, text: string | Buffer): RealZipEntry => {
  const data = typeof text === 'string' ? Buffer.from(text, 'utf8') : text;
  return { name, z: deflateRawSync(data), size: data.length, crc: crc32(data) };
};

function realZip(entries: readonly RealZipEntry[]): Buffer {
  const locals: Buffer[] = [];
  const records: Buffer[] = [];
  let offset = 0;
  for (const e of entries) {
    const name = Buffer.from(e.name, 'utf8');
    const h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0);
    h.writeUInt16LE(20, 4);
    h.writeUInt16LE(0x0800, 6);
    h.writeUInt16LE(8, 8);
    h.writeUInt32LE(e.crc >>> 0, 14);
    h.writeUInt32LE(e.z.length, 18);
    h.writeUInt32LE(e.size >>> 0, 22);
    h.writeUInt16LE(name.length, 26);
    const local = Buffer.concat([h, name, e.z]);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0);
    c.writeUInt16LE(20, 4);
    c.writeUInt16LE(20, 6);
    c.writeUInt16LE(0x0800, 8);
    c.writeUInt16LE(8, 10);
    c.writeUInt32LE(e.crc >>> 0, 16);
    c.writeUInt32LE(e.z.length, 20);
    c.writeUInt32LE(e.size >>> 0, 24);
    c.writeUInt16LE(name.length, 28);
    c.writeUInt32LE(offset, 42);
    records.push(Buffer.concat([c, name]));
    locals.push(local);
    offset += local.length;
  }
  const cd = Buffer.concat(records);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, eocd]);
}

const W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const CONTENT_TYPES =
  '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
  '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' +
  '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>';
const ROOT_RELS =
  '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
  '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>';

/** 최소 docx(본문 문단 XML만 받는다). */
export function docxOf(bodyXml: string, documentRels?: string): Buffer {
  const doc = `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="${W_NS}" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><w:body>${bodyXml}</w:body></w:document>`;
  const entries = [deflated('[Content_Types].xml', CONTENT_TYPES), deflated('_rels/.rels', ROOT_RELS), deflated('word/document.xml', doc)];
  if (documentRels !== undefined) entries.push(deflated('word/_rels/document.xml.rels', documentRels));
  return realZip(entries);
}

/** 매크로 표식 파일 경로(컨테이너 tmpfs /tmp). 매크로가 실행되면 이 파일이 생긴다. */
export const MACRO_MARKER = '/tmp/MACRO_RAN';

/**
 * 문서 열기 이벤트(dom:load)에 내장 Basic 매크로를 묶은 ODF flat XML 문서 — 실행되면 MACRO_MARKER를 만든다(docprev-spike macro.fodt와 같은 구성).
 * 서버 경로(고정 필터 docx)로 넣어도 LibreOffice가 내용으로 형식을 감지해 연다(실측: ready 1쪽) — 매크로 미실행이 「로드 실패」 덕이 아님을 ready로 함께 단언한다.
 */
export function macroFodt(): Buffer {
  return Buffer.from(
    '<?xml version="1.0" encoding="UTF-8"?><office:document xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" ' +
      'xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:script="urn:oasis:names:tc:opendocument:xmlns:script:1.0" ' +
      'xmlns:ooo="http://openoffice.org/2004/office" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:dom="http://www.w3.org/2001/xml-events" ' +
      'office:version="1.3" office:mimetype="application/vnd.oasis.opendocument.text"><office:scripts><office:script script:language="ooo:Basic">' +
      '<ooo:libraries><ooo:library-embedded ooo:name="Standard"><ooo:module ooo:name="Module1"><ooo:source-code>Sub Main\n' +
      ` Dim n As Integer\n n = FreeFile\n Open "${MACRO_MARKER}" For Output As #n\n Print #n, "ran"\n Close #n\nEnd Sub\n` +
      '</ooo:source-code></ooo:module></ooo:library-embedded></ooo:libraries></office:script><office:event-listeners>' +
      '<script:event-listener script:language="ooo:script" script:event-name="dom:load" ' +
      'xlink:href="vnd.sun.star.script:Standard.Module1.Main?language=Basic&amp;location=document" xlink:type="simple"/>' +
      '</office:event-listeners></office:scripts><office:body><office:text><text:p>매크로 표식 시험 문서 — 열기 이벤트 매크로</text:p></office:text></office:body></office:document>',
    'utf8',
  );
}

/** 위험(대조) 사용자 프로필 — 매크로 보안 최저·실행 허용. 이미지 공유 계층의 finalized 잠금이 이 값을 이겨야 한다. */
export const UNSAFE_PROFILE_XCU =
  '<?xml version="1.0" encoding="UTF-8"?><oor:items xmlns:oor="http://openoffice.org/2001/registry" xmlns:xs="http://www.w3.org/2001/XMLSchema" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">' +
  '<item oor:path="/org.openoffice.Office.Common/Security/Scripting"><prop oor:name="MacroSecurityLevel" oor:op="fuse"><value>0</value></prop></item>' +
  '<item oor:path="/org.openoffice.Office.Common/Security/Scripting"><prop oor:name="DisableMacrosExecution" oor:op="fuse"><value>false</value></prop></item>' +
  '<item oor:path="/org.openoffice.Office.Common/Misc"><prop oor:name="FirstRun" oor:op="fuse"><value>false</value></prop></item></oor:items>';

/** 외부 링크 docx: INCLUDEPICTURE 필드(원격 그림) + 외부 하이퍼링크 관계. --network none이라 그림 자리는 비고 변환은 성공해야 한다. */
export function externalLinkDocx(): Buffer {
  const body =
    '<w:p><w:r><w:t>외부 링크 시험 문서</w:t></w:r></w:p>' +
    '<w:p><w:fldSimple w:instr=\' INCLUDEPICTURE "http://example.com/preview-canary.png" \\d \'><w:r><w:t>[그림]</w:t></w:r></w:fldSimple></w:p>' +
    '<w:p><w:hyperlink r:id="rIdLink"><w:r><w:t>https://203.0.113.10/canary</w:t></w:r></w:hyperlink></w:p>';
  const rels =
    '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rIdLink" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="https://203.0.113.10/canary" TargetMode="External"/></Relationships>';
  return docxOf(body, rels);
}

/** 외부 링크 그림(ODF flat XML, 원격 http 그림 링크). */
export function externalLinkFodt(): Buffer {
  return Buffer.from(
    '<?xml version="1.0" encoding="UTF-8"?><office:document xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" ' +
      'xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" ' +
      'xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0" xmlns:xlink="http://www.w3.org/1999/xlink" office:version="1.3" ' +
      'office:mimetype="application/vnd.oasis.opendocument.text"><office:body><office:text><text:p>외부 그림 링크</text:p><text:p>' +
      '<draw:frame draw:name="g1" text:anchor-type="paragraph" svg:width="4cm" svg:height="3cm"><draw:image xlink:href="http://example.com/preview-canary.png" xlink:type="simple" xlink:show="embed" xlink:actuate="onLoad"/></draw:frame>' +
      '</text:p></office:text></office:body></office:document>',
    'utf8',
  );
}

/**
 * 압축 폭탄 docx(docprev-spike zipbomb.docx와 같은 구성): word/document.xml 원본 ≈1.5 GB(1,000자 문단 × 1,500,000) → 압축 수 MB.
 * 같은 1 MB 조각을 full flush로 따로 압축해 이어 붙이므로(사전 초기화 → 바이트 동일) 생성 비용은 조각 1개 압축 + CRC 계산뿐이다.
 */
export function zipBombDocx(chunks = 1500): Buffer {
  const head = Buffer.from(`<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="${W_NS}"><w:body>`, 'utf8');
  const para = Buffer.from(`<w:p><w:r><w:t>${'A'.repeat(1000)}</w:t></w:r></w:p>`.repeat(1000), 'utf8');
  const tail = Buffer.from('</w:body></w:document>', 'utf8');
  const flush = { finishFlush: constants.Z_FULL_FLUSH };
  const headZ = deflateRawSync(head, flush);
  const paraZ = deflateRawSync(para, flush);
  let crc = crc32(head);
  for (let i = 0; i < chunks; i += 1) crc = crc32(para, crc);
  crc = crc32(tail, crc);
  const z = Buffer.concat([headZ, ...Array.from({ length: chunks }, () => paraZ), deflateRawSync(tail)]);
  const size = head.length + para.length * chunks + tail.length;
  return realZip([deflated('[Content_Types].xml', CONTENT_TYPES), deflated('_rels/.rels', ROOT_RELS), { name: 'word/document.xml', z, size, crc }]);
}

import { crc32 } from 'node:zlib';
import { buildOle } from './ole-builder.js';

/**
 * 테스트 전용 VBA 매크로 문서 생성기(xlsm·docm) — ADR-005 §2-2 「실제 VBA 표본 실행 흔적 0」 게이트를 PREVIEW_REAL 재측정에 고정한다.
 * 저장소에 이진 표본을 두지 않고 매번 같은 바이트를 만든다(결정적 — 시각·난수 0). 참고 출처: MS-OVBA(dir 레코드·리터럴 압축)·MS-CFB·OOXML 패키지 공개 형식.
 * 매크로 내용은 무해하다: 열기 이벤트에서 컨테이너 tmpfs `/tmp/VBA_<태그>`에 "ran" 한 줄을 쓰는 것뿐(셸·네트워크·삭제 0).
 */

/** 매크로가 실행되면 생기는 표식 파일(컨테이너 tmpfs). */
export const VBA_MARKERS = {
  xlsm: ['/tmp/VBA_WBOPEN', '/tmp/VBA_AUTO_OPEN'],
  docm: ['/tmp/VBA_DOCOPEN', '/tmp/VBA_AUTOOPEN'],
} as const;

/** MS-OVBA 2.4.1 압축 컨테이너 — 리터럴 토큰만 쓰는 압축 청크(평문 ≤ 3,500바이트씩). */
function ovbaCompress(src: Buffer): Buffer {
  const parts: Buffer[] = [Buffer.from([1])];
  for (let offset = 0; offset < src.length; offset += 3500) {
    const block = src.subarray(offset, Math.min(offset + 3500, src.length));
    const body: Buffer[] = [];
    for (let i = 0; i < block.length; i += 8) body.push(Buffer.from([0]), block.subarray(i, i + 8));
    const data = Buffer.concat(body);
    const header = Buffer.alloc(2);
    header.writeUInt16LE(0x8000 | 0x3000 | ((data.length + 2 - 3) & 0x0fff), 0);
    parts.push(header, data);
  }
  return Buffer.concat(parts);
}

const record = (id: number, data: Buffer): Buffer => {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(id, 0);
  header.writeUInt32LE(data.length, 2);
  return Buffer.concat([header, data]);
};
const u32 = (v: number): Buffer => {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(v);
  return b;
};
const u16 = (v: number): Buffer => {
  const b = Buffer.alloc(2);
  b.writeUInt16LE(v);
  return b;
};
const latin1 = (s: string): Buffer => Buffer.from(s, 'latin1');
const utf16 = (s: string): Buffer => Buffer.from(s, 'utf16le');
const EMPTY = Buffer.alloc(0);

interface VbaModule {
  readonly name: string;
  /** 문서 모듈(ThisWorkbook·ThisDocument·Sheet1)이면 true, 표준 모듈이면 false. */
  readonly document: boolean;
  readonly source: string;
}

/** VBA/dir 스트림(MS-OVBA 2.3.4.2): 프로젝트 정보 + 모듈 레코드. */
function dirStream(modules: readonly VbaModule[]): Buffer {
  const version = Buffer.alloc(12);
  version.writeUInt16LE(0x0009, 0);
  version.writeUInt32LE(4, 2);
  version.writeUInt32LE(0x5d, 6);
  version.writeUInt16LE(2, 10);
  const parts: Buffer[] = [
    record(0x01, u32(1)), record(0x02, u32(0x409)), record(0x14, u32(0x409)), record(0x03, u16(1252)), record(0x04, latin1('Project')),
    record(0x05, EMPTY), record(0x40, EMPTY), record(0x06, EMPTY), record(0x3d, EMPTY), record(0x07, u32(0)), record(0x08, u32(0)), version,
    record(0x0c, EMPTY), record(0x3c, EMPTY), record(0x0f, u16(modules.length)), record(0x13, u16(0xffff)),
  ];
  for (const m of modules) {
    parts.push(
      record(0x19, latin1(m.name)), record(0x47, utf16(m.name)), record(0x1a, latin1(m.name)), record(0x32, utf16(m.name)),
      record(0x1c, EMPTY), record(0x48, EMPTY), record(0x31, u32(0)), record(0x1e, u32(0)), record(0x2c, u16(0xffff)),
      record(m.document ? 0x22 : 0x21, EMPTY), record(0x2b, EMPTY),
    );
  }
  parts.push(record(0x10, EMPTY));
  return ovbaCompress(Buffer.concat(parts));
}

const CRLF = '\r\n';
const markSub = (tag: string): string =>
  ['Sub Mark_' + tag + '()', ' Dim n As Integer', ' n = FreeFile', ` Open "/tmp/VBA_${tag}" For Output As #n`, ' Print #n, "ran"', ' Close #n', 'End Sub', ''].join(CRLF);
const documentModule = (name: string, base: string, body: string): string =>
  [
    `Attribute VB_Name = "${name}"`, `Attribute VB_Base = "${base}"`, 'Attribute VB_GlobalNameSpace = False', 'Attribute VB_Creatable = False',
    'Attribute VB_PredeclaredId = True', 'Attribute VB_Exposed = True', 'Attribute VB_TemplateDerived = False', 'Attribute VB_Customizable = True', '',
  ].join(CRLF) + body;
const standardModule = (name: string, body: string): string => `Attribute VB_Name = "${name}"${CRLF}${body}`;
const eventSub = (header: string, tag: string): string => [`${header}`, ` Mark_${tag}`, 'End Sub', ''].join(CRLF) + markSub(tag);

/** vbaProject.bin(OLE): PROJECT 스트림 + VBA 저장소(_VBA_PROJECT·dir·모듈 스트림). */
function vbaProjectBin(modules: readonly VbaModule[]): Buffer {
  const project =
    ['ID="{00000000-0000-0000-0000-000000000000}"', ...modules.map((m) => (m.document ? `Document=${m.name}/&H00000000` : `Module=${m.name}`)),
      'Name="Project"', 'HelpContextID="0"', 'VersionCompatible32="393222000"', 'CMG=""', 'DPB=""', 'GC=""', '', '[Host Extender Info]',
      '&H00000001={3832D640-CF90-11CF-8E43-00A0C911005A};VBE;&H00000000', ''].join(CRLF);
  return buildOle([
    { name: 'PROJECT', type: 'stream', data: latin1(project) },
    {
      name: 'VBA',
      type: 'storage',
      children: [
        { name: '_VBA_PROJECT', type: 'stream', data: Buffer.from([0xcc, 0x61, 0xff, 0xff, 0x00, 0x00, 0x00]) },
        { name: 'dir', type: 'stream', data: dirStream(modules) },
        ...modules.map((m) => ({ name: m.name, type: 'stream' as const, data: ovbaCompress(latin1(m.source)) })),
      ],
    },
  ]);
}

/** 무압축(stored) ZIP — CRC·크기가 정확해 LibreOffice가 실제로 연다. */
export function storedZip(entries: ReadonlyArray<readonly [string, string | Buffer]>): Buffer {
  const locals: Buffer[] = [];
  const records: Buffer[] = [];
  let offset = 0;
  for (const [entryName, content] of entries) {
    const data = typeof content === 'string' ? Buffer.from(content, 'utf8') : content;
    const name = Buffer.from(entryName, 'utf8');
    const crc = crc32(data) >>> 0;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, name, data);
    records.push(central, name);
    offset += 30 + name.length + data.length;
  }
  const directory = Buffer.concat(records);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

const XML = '<?xml version="1.0" encoding="UTF-8"?>';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const VBA_REL = 'http://schemas.microsoft.com/office/2006/relationships/vbaProject';
const PKG_RELS = `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">`;
const contentTypes = (overrides: string): string =>
  `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
  `<Default Extension="xml" ContentType="application/xml"/><Default Extension="bin" ContentType="application/vnd.ms-office.vbaProject"/>${overrides}</Types>`;

/** xlsm: ThisWorkbook.Workbook_Open + Sheet1 문서 모듈 + Module1.Auto_Open. 실행되면 VBA_MARKERS.xlsm 2개가 생긴다. */
export function vbaXlsm(): Buffer {
  const bin = vbaProjectBin([
    { name: 'ThisWorkbook', document: true, source: documentModule('ThisWorkbook', '0{00020819-0000-0000-C000-000000000046}', eventSub('Private Sub Workbook_Open()', 'WBOPEN')) },
    { name: 'Sheet1', document: true, source: documentModule('Sheet1', '0{00020820-0000-0000-C000-000000000046}', '') },
    { name: 'Module1', document: false, source: standardModule('Module1', eventSub('Sub Auto_Open()', 'AUTO_OPEN')) },
  ]);
  return storedZip([
    ['[Content_Types].xml', contentTypes('<Override PartName="/xl/workbook.xml" ContentType="application/vnd.ms-excel.sheet.macroEnabled.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>')],
    ['_rels/.rels', `${PKG_RELS}<Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ['xl/workbook.xml', `${XML}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${REL}"><workbookPr codeName="ThisWorkbook"/><sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>`],
    ['xl/_rels/workbook.xml.rels', `${PKG_RELS}<Relationship Id="rId1" Type="${REL}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rIdVba" Type="${VBA_REL}" Target="vbaProject.bin"/></Relationships>`],
    ['xl/worksheets/sheet1.xml', `${XML}<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetPr codeName="Sheet1"/><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>VBA gate sample (Workbook_Open, Auto_Open)</t></is></c></row></sheetData></worksheet>`],
    ['xl/vbaProject.bin', bin],
  ]);
}

/** docm: ThisDocument.Document_Open + Module1.AutoOpen. 실행되면 VBA_MARKERS.docm 2개가 생긴다. */
export function vbaDocm(): Buffer {
  const bin = vbaProjectBin([
    { name: 'ThisDocument', document: true, source: documentModule('ThisDocument', '1Normal.ThisDocument', eventSub('Private Sub Document_Open()', 'DOCOPEN')) },
    { name: 'Module1', document: false, source: standardModule('Module1', eventSub('Sub AutoOpen()', 'AUTOOPEN')) },
  ]);
  return storedZip([
    ['[Content_Types].xml', contentTypes('<Override PartName="/word/document.xml" ContentType="application/vnd.ms-word.document.macroEnabled.main+xml"/>')],
    ['_rels/.rels', `${PKG_RELS}<Relationship Id="rId1" Type="${REL}/officeDocument" Target="word/document.xml"/></Relationships>`],
    ['word/document.xml', `${XML}<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>VBA gate sample (Document_Open, AutoOpen)</w:t></w:r></w:p></w:body></w:document>`],
    ['word/_rels/document.xml.rels', `${PKG_RELS}<Relationship Id="rIdVba" Type="${VBA_REL}" Target="vbaProject.bin"/></Relationships>`],
    ['word/vbaProject.bin', bin],
  ]);
}

/**
 * 위험(대조) 사용자 프로필 — 매크로 보안 최저·실행 허용 + Writer·Calc VBA 가져오기·실행 켬. 이미지 공유 계층의 finalized 잠금이 이 값을 이겨야 한다.
 */
export const UNSAFE_VBA_PROFILE_XCU =
  '<?xml version="1.0" encoding="UTF-8"?><oor:items xmlns:oor="http://openoffice.org/2001/registry" xmlns:xs="http://www.w3.org/2001/XMLSchema" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">' +
  '<item oor:path="/org.openoffice.Office.Common/Security/Scripting"><prop oor:name="MacroSecurityLevel" oor:op="fuse"><value>0</value></prop></item>' +
  '<item oor:path="/org.openoffice.Office.Common/Security/Scripting"><prop oor:name="DisableMacrosExecution" oor:op="fuse"><value>false</value></prop></item>' +
  ['Writer', 'Calc']
    .map(
      (app) =>
        `<item oor:path="/org.openoffice.Office.${app}/Filter/Import/VBA"><prop oor:name="Load" oor:op="fuse"><value>true</value></prop></item>` +
        `<item oor:path="/org.openoffice.Office.${app}/Filter/Import/VBA"><prop oor:name="Executable" oor:op="fuse"><value>true</value></prop></item>`,
    )
    .join('') +
  '<item oor:path="/org.openoffice.Office.Common/Misc"><prop oor:name="FirstRun" oor:op="fuse"><value>false</value></prop></item></oor:items>';

/**
 * 화면 문구 단일 모듈 — 정본: `docs/07-ui-spec/UI_STATES.md` §9 채택분(`COPY_GAPS.md` G-n 확정안).
 * 컴포넌트는 여기 상수만 참조한다. 보류 항목(G-16 macOS 분기 문장, G-38 heartbeat)은 두지 않는다. G-18 최종 이름은 2026-12-21 결정(ADR-009) — `APP_NAME`.
 */

/** 한국어 천 단위 구분(「4,000」 형식). */
const fmt = (n: number): string => n.toLocaleString('ko-KR');

/** 앱 이름(ADR-009, 2026-12-21 — G-17 임시 이름 「메신저」 대체): manifest `name`·`short_name`, `<title>`, apple meta, 사이드바, 로그인 워드마크. */
export const APP_NAME = 'ohmyslack';

/** 공통 행동 버튼(D §6-1, G-02·G-03·G-11·G-12·G-19·G-35). */
export const RETRY_LABEL = '다시 시도';

/** CMP-19 로그인(G-01–G-05). */
export const LOGIN_COPY = {
  title: '로그인',
  /** G-05 개정(시안 R5, 2026-11-15). */
  intro: '본인 기기에서만 접속하는 개인 메신저입니다.',
  /** G-73 카드 아래 안내(시안 R5). 가입 경로가 초대뿐임을 알린다(T §5). */
  inviteOnly: '계정은 관리자가 보낸 초대 링크로만 만들 수 있습니다.',
  emailPlaceholder: 'name@example.com',
  credentials: '로그인할 수 없습니다. 이메일과 비밀번호를 확인해 주세요.',
  network: '서버에 연결하지 못했습니다. 네트워크를 확인한 뒤 다시 시도해 주세요.',
  server: '서버에 문제가 생겨 로그인하지 못했습니다. 잠시 후 다시 시도해 주세요.',
  invalidRequest: '입력 형식을 처리할 수 없습니다. 이메일 주소를 확인해 주세요.',
} as const;

/** CMP-19 초대 수락(G-06–G-13). */
export const INVITE_COPY = {
  title: '초대 수락',
  intro: '계정을 만들면 바로 참여할 수 있습니다. 이메일·비밀번호·표시 이름을 입력해 주세요.',
  displayNameLabel: '표시 이름',
  displayNameHint: '다른 멤버에게 보이는 이름입니다. 64자까지 입력할 수 있습니다.',
  passwordHint: '12자 이상 128자 이하로 입력해 주세요.',
  passwordPolicy: '비밀번호 길이가 맞지 않습니다. 12자 이상 128자 이하로 입력해 주세요.',
  invalidRequest: '입력 내용을 처리할 수 없습니다. 이메일 형식과 표시 이름(1–64자)을 확인해 주세요.',
  network: '서버에 연결하지 못했습니다. 입력한 내용은 그대로 있으니 다시 시도해 주세요.',
  server: '서버에 문제가 생겨 초대를 수락하지 못했습니다. 잠시 후 다시 시도해 주세요.',
  /** G-13(권장안): 정본 「이 초대 링크는 더 이상 사용할 수 없습니다」 아래 보조 안내 + 링크. */
  unusableHint: '이미 계정을 만들었다면 로그인해 주세요.',
  loginLink: '로그인',
} as const;

/** G-13 링크 대상(D §4-2 `/login`). */
export const LOGIN_PATH = '/login';

/** CMP-20 InstallHint(G-14·G-15). G-16 macOS 분기는 보류라 두지 않는다. */
export const INSTALL_COPY = {
  button: '앱으로 설치',
  ios: 'Safari의 공유 메뉴에서 「홈 화면에 추가」를 누르면 앱처럼 쓸 수 있습니다.',
} as const;

/** CMP-17 ErrorState 원인 1문장(G-19). */
export const ERROR_COPY = {
  network: '서버에 연결하지 못했습니다.',
  timeout: '처리 결과를 확인하지 못했습니다.',
  server: '서버에 문제가 생겨 처리하지 못했습니다.',
  rateLimited: '요청이 많아 잠시 처리할 수 없습니다.',
  badRequest: '입력 내용을 처리할 수 없습니다. 내용을 확인해 주세요.',
  notFound: '찾을 수 없거나 볼 수 없는 항목입니다. 목록을 새로 고쳐 주세요.',
  refreshList: '목록 새로 고침',
} as const;

/** CMP-38 음성 입력(COPY_GAPS G-107–G-121). `{원인}`은 `ERROR_COPY`. 엔진 B(서버 로컬)라 G-122a·b 미사용. */
export const VOICE_COPY = {
  button: '음성 입력',
  listening: '듣는 중…',
  listeningAnnounce: '듣는 중입니다',
  transcribing: '변환 중…',
  inserted: '받아쓴 내용을 넣었습니다',
  canceled: '음성 입력을 취소했습니다',
  requesting: '마이크 권한을 기다리는 중…',
  denied: '마이크를 사용할 수 없습니다. 브라우저 설정에서 이 사이트의 마이크 사용을 허용해 주세요.',
  noSpeech: '말소리를 듣지 못했습니다. 다시 눌러 말해 주세요.',
  /** G-114 접두 — 뒤에 `ERROR_COPY` 원인 1문장. */
  failed: '음성을 변환하지 못했습니다.',
  timeout: '음성 변환이 오래 걸려 멈췄습니다. 다시 눌러 말해 주세요.',
  noMic: '마이크를 찾지 못했습니다. 마이크 연결을 확인해 주세요.',
  unknown: '음성 입력을 하지 못했습니다. 다시 눌러 주세요.',
  noAudio: '마이크 소리를 받지 못했습니다. 다른 앱이 마이크를 쓰고 있지 않은지 확인하고 다시 눌러 주세요.',
  unsupportedMedia: '이 브라우저의 녹음 형식을 처리하지 못했습니다. 다른 브라우저에서 다시 시도해 주세요.',
  limitStop: '글자 수 상한에 닿아 음성 입력을 멈췄습니다',
  stoppedBeforeSend: '음성 입력을 멈췄습니다. 내용을 확인한 뒤 보내 주세요.',
  maxDuration: '최대 녹음 시간이 지나 음성 입력을 멈췄습니다',
  /** G-121 예약(미지원이면 버튼 숨김 — 이번 단계 미렌더). */
  unsupported: '이 브라우저에서는 음성 입력을 쓸 수 없습니다',
} as const;

/** CMP-07 전송 상태(G-20·G-34·G-35). 접근 이름은 정본 문구(D §6-3)를 그대로 쓴다. */
export const MESSAGE_STATUS_COPY = {
  unknownLabel: '저장 여부 확인 중',
  unknownRetryName: '저장 여부 확인 중 · 다시 시도',
  unknownDiscard: '목록에서 지우기',
  failedLabel: '전송 실패',
  failedRetryName: '전송 실패 · 다시 시도',
  rewriteInvalid: '보낼 수 없는 내용입니다. 내용을 고쳐 다시 작성해 주세요.',
  rewriteConflict: '같은 메시지가 다른 내용으로 이미 처리되었습니다. 새로 다시 작성해 주세요.',
} as const;

/** CMP-11 Composer(G-28·G-29·G-30). */
export const COMPOSER_COPY = {
  /** 답글 작성기 placeholder(시안 문구 채택, 결정 3). 접근 이름은 `replyLabel` 그대로. */
  replyPlaceholder: '답글 남기기',
  replyLabel: '답글 작성',
  limit: '4,000자까지 입력할 수 있습니다',
  /** 작성기 도움말(결정 3): wide·medium에서 작성기 아래 작게, compact는 렌더하지 않는다. */
  hint: 'Enter 전송 · Shift+Enter 줄바꿈 · 한글 조합 중 Enter는 무시',
  /** R4 시안 작성기 아래 줄 `@` 아이콘 버튼 접근 이름 — 커서 위치에 `@`를 넣어 멘션 후보를 연다. */
  mentionButton: '멘션 추가',
  /** 휴대폰 자판에 백틱 키가 없어 만든 코드 서식 버튼 — 선택을 ``` 로 감싸거나 커서 자리에 ``` ``` 쌍을 넣는다. */
  codeButton: '코드 블록',
  /** G-52: 상대가 비활성화된 DM — 본문·답글 작성기 자리 안내(서버는 이 DM 쓰기를 403으로 거절). */
  inactivePeer: '비활성화된 멤버라 메시지를 보낼 수 없습니다',
  /**
   * 결정 3의 compact 예외(2026-12-06): compact 본문 작성기 placeholder. 「#이름에 남기기」는 compact 입력 폭보다 길어 여러 줄로 꺾인다 —
   * 채널·DM 이름은 compact 머리 제목과 접근 이름(G-29)이 담는다.
   */
  compactPlaceholder: '메시지 남기기',
} as const;

/** 본문 작성기 placeholder(결정 3): 채널 「#이름에 남기기」, DM 「상대 이름에게 남기기」. `name`에는 `#`이 없다. */
export const messagePlaceholder = (space: { readonly kind: 'channel' | 'dm'; readonly name: string }): string =>
  space.kind === 'channel' ? `#${space.name}에 남기기` : `${space.name}에게 남기기`;

/** G-29 본문 작성기 접근 이름(예: 「#공지에 메시지 작성」). */
export const messageComposerLabel = (spaceTitle: string): string => `${spaceTitle}에 메시지 작성`;
/** G-30 3,800–4,000 카운터. */
export const remainingText = (remaining: number): string => `${fmt(remaining)}자 남음`;
/** G-30 4,000 초과 카운터. */
export const overText = (over: number): string => `${fmt(over)}자 초과`;

/** CMP-13 스레드 빈 상태(G-22). */
export const THREAD_EMPTY_TEXT = '첫 답글을 남겨 보세요';

/** CMP-12 멘션 후보 결과 없음(G-21). 컴포넌트 미구현 — 상수만. */
export const MENTION_EMPTY_TEXT = '일치하는 참여자가 없습니다';

/** CMP-12 멘션 팝오버 머리말·하단 도움말(결정 3). 머리말은 listbox 밖에 둔다. */
export const MENTION_POPOVER_COPY = {
  channelHeading: '이 채널의 멤버',
  dmHeading: '이 대화의 멤버',
  hint: '↑↓ 이동 · Enter 선택 · Esc 닫기',
} as const;

/** CMP-04 배지 접근 이름(G-32). 99 초과는 「멘션 99개 이상」. */
export const mentionCountLabel = (count: number, cap: number): string =>
  count > cap ? `멘션 ${cap}개 이상` : `멘션 ${count}개`;

/** G-36 접힌 사이드바 항목 이름 구분자(쉼표+공백). */
export const COLLAPSED_LABEL_SEPARATOR = ', ';

/** CMP-02 사이드바 토글(G-31). Sidebar 헤더·레일 토글이 사용(정본). */
export const SIDEBAR_TOGGLE_COPY = { collapse: '사이드바 접기', expand: '사이드바 펼치기' } as const;

/** CMP-18 Dialog 제목(G-26) 및 확인 Dialog(G-23·G-24·G-25·G-27). Dialog 미구현 — 상수만. */
export const DIALOG_TITLES = {
  createChannel: '채널 만들기',
  browseChannels: '채널 찾기',
  startDm: 'DM 시작',
  createInvite: '초대 링크 만들기',
  leaveChannel: '채널 나가기',
  deleteChannel: '채널 삭제',
  deactivateMember: '멤버 비활성화',
  deleteMessage: '메시지 삭제',
  shortcuts: '키보드 단축키',
  notifications: '알림',
} as const;

export const CANCEL_LABEL = '취소';

export const LEAVE_CHANNEL_COPY = {
  title: DIALOG_TITLES.leaveChannel,
  body: '나가면 이 채널의 새 메시지를 받지 않습니다. 다시 참여하면 이력을 볼 수 있습니다.',
  confirm: '나가기',
} as const;

/** 채널 삭제 확인 Dialog(FR-CONV-06, COPY_GAPS G-23b): owner 전용, 나가기 Dialog와 같은 CMP-18 패턴. */
export const DELETE_CHANNEL_COPY = {
  title: DIALOG_TITLES.deleteChannel,
  body: (name: string) => `#${name} 채널을 삭제하면 모든 멤버가 이 채널과 메시지를 더 이상 볼 수 없습니다. 앱에서 되돌릴 수 없습니다.`,
  confirm: '삭제',
} as const;

export const DELETE_MESSAGE_COPY = {
  title: DIALOG_TITLES.deleteMessage,
  body: '삭제하면 모든 참여자에게 「삭제된 메시지입니다」로 보이며 되돌릴 수 없습니다.',
  confirm: '삭제',
} as const;

export const CHANNEL_NAME_TAKEN_TEXT = '같은 이름의 채널이 이미 있습니다. 다른 이름을 입력해 주세요.';

/** CMP-25 MemberAdmin(G-27): 행 버튼 「비활성화」, Dialog 제목·확인 버튼 「멤버 비활성화」. */
export const MEMBER_DEACTIVATE_COPY = {
  rowButton: '비활성화',
  rowButtonName: (name: string): string => `${name} 비활성화`,
  confirm: DIALOG_TITLES.deactivateMember,
} as const;

/**
 * CMP-25 MemberAdmin 화면·초대 발급 Dialog(W-10h). 모두 정본 문구 그대로:
 * title = D §4-2 표·UI_STATES §3 표 「멤버 관리」, inviteWarning = UI_STATES §2-8·§2-12 / D §10-2 S1,
 * expiresLabel = UI_STATES §2-12 「만료 시각」, copy = UI_STATES §2-12 「가능한 동작: 복사」,
 * deactivateBody = D §4-3 용어표·UI_STATES §2-8, inactive = UI_STATES §2-12 「비활성」 라벨,
 * roles = D §4-2 「(관리자)」·UI_STATES §6-1 「A=관리자, B=멤버」.
 */
export const MEMBER_ADMIN_COPY = {
  title: '멤버 관리',
  createInvite: DIALOG_TITLES.createInvite,
  inviteWarning: '이 창을 닫으면 다시 볼 수 없습니다',
  expiresLabel: '만료 시각',
  copy: '복사',
  deactivateBody: '이 멤버의 모든 기기가 5초 안에 로그아웃되며 다시 로그인할 수 없습니다',
  inactive: '비활성',
  roles: { owner: '관리자', member: '멤버' },
  /** 새 시안 Admin-Members 목록 머리: 인원 + 초대 링크 규칙 안내. */
  count: (n: number) => `멤버 ${n}명`,
  inviteRule: '초대 링크는 한 번만 쓸 수 있고 만료 시각이 지나면 사용할 수 없습니다.',
} as const;

/**
 * SCR-09 단축키 안내(CMP-18 「키보드 단축키」) 행 — D §7-3 키맵 표의 키·동작 열 그대로.
 * 문서 상호 참조((§7-4 …)·(WCAG …))와 강조 표기만 뺐다. P1 후보 행(`↑` 내 마지막 메시지 수정)은 미구현이라 넣지 않는다.
 */
export const SHORTCUT_ROWS: readonly { readonly keys: string; readonly action: string }[] = Object.freeze([
  /** G-236(UI_STATES §2-23-7): 공간 전환기 폐기 → 메시지 검색. */
  { keys: 'Ctrl/⌘+K', action: '메시지 검색 열기' },
  { keys: 'Ctrl+Alt+↑ / Ctrl+Alt+↓ (mac ⌃⌥↑/↓)', action: '이전/다음 공간' },
  { keys: 'Ctrl+Alt+Shift+↑ / ↓', action: '읽지 않은 공간만 이동' },
  { keys: 'Enter (작성기)', action: '전송' },
  { keys: 'Shift+Enter', action: '줄바꿈(조합 중이 아닐 때)' },
  { keys: 'Esc — 다이얼로그·멘션 후보·medium 스레드 오버레이·compact 스레드 화면 안', action: '항상 닫기. 작성기 초안은 대상별로 보존되어 다시 열면 복원' },
  { keys: 'Esc — wide 스레드 패널 작성기, 비어 있음', action: '스레드 패널 닫기' },
  { keys: 'Esc — wide 스레드 패널 작성기, 입력 있음', action: '1회: 아무 동작 없음 + "닫으려면 Esc를 한 번 더 누르세요"(초안은 보존됨) / 1.5초 안에 2회: 닫기' },
  { keys: 'Tab / Shift+Tab', action: '영역 간 이동. 메시지 목록 안에서는 메시지 단위(roving tabindex)' },
  { keys: '메시지에서 R / E / Delete', action: '답글 / 수정(내 것) / 삭제(내 것, 확인 다이얼로그)' },
  { keys: 'Ctrl/⌘+/', action: '키보드 단축키 안내 다이얼로그' },
  /** docprev-pages: 문서 미리보기 페이지 보기 본문 영역 포커스 한정(전역 아님, D §7-3·UI_STATES §2-21-13). */
  { keys: '+ / = · - · 0 — 문서 미리보기 페이지 보기(본문 포커스)', action: '확대 · 축소 · 폭 맞춤 — 본문 위 Ctrl/⌘ + 휠도' },
  /** docprev-zoom: 이미지 뷰어 본문 영역 포커스 한정(전역 아님, D §7-3). */
  { keys: '+ / = · - · 0 — 이미지 뷰어(본문 포커스)', action: '확대 · 축소 · 폭 맞춤 — 본문 위 Ctrl/⌘ + 휠도 확대/축소' },
]);

/** CMP-18 Dialog 닫기 버튼 접근 이름·title(D §6 아이콘 표 「닫기 / 뒤로」 `x`, UI_STATES §2-8 「Esc·닫기(`x`)」). 화면에는 X 아이콘만 그린다. */
export const DIALOG_CLOSE_LABEL = '닫기';

/** CMP-02 Sidebar(UI_STATES §2-3, D §6-2 CMP-02 버튼명·§10-1 SCR-03, D §4-2 설정 「로그아웃」). */
export const SIDEBAR_COPY = {
  browseChannels: DIALOG_TITLES.browseChannels,
  startDm: DIALOG_TITLES.startDm,
  createChannel: DIALOG_TITLES.createChannel,
  emptyOwner: '첫 채널을 만들어 보세요',
  emptyMember: '채널이 없습니다 — 관리자만 생성',
  logout: '로그아웃',
} as const;

/** CMP-23 ChannelBrowser(UI_STATES §2-11, D §6-2 CMP-23). */
export const CHANNEL_BROWSER_COPY = {
  empty: '참여할 수 있는 채널이 없습니다',
  join: '참여',
} as const;

/** CMP-24 DmStarter(UI_STATES §2-11). 시작 버튼은 「DM 시작」(같은 표 기본 상태). */
export const DM_STARTER_COPY = {
  empty: '다른 멤버가 없습니다',
  start: DIALOG_TITLES.startDm,
} as const;

/** 서버 403(D §4-2 멤버 관리 「권한이 없습니다」, UI_STATES §2-12 권한 없음). 채널 만들기 403에도 같은 문장을 쓴다. */
export const FORBIDDEN_TEXT = '권한이 없습니다';

/**
 * CMP-07 메시지 액션·상태(W-10i). 모두 정본 문구 그대로:
 * edit·delete = D §3-4 아이콘 표 「수정 / 삭제」·§7-3 단축키 표 「수정(내 것) / 삭제(내 것)」,
 * edited = D §4-3 용어표·§6-3 「(수정됨)」, deleted = D §4-3·UI_STATES §2-5 「삭제된 메시지입니다」.
 */
export const MESSAGE_ACTION_COPY = {
  edit: '수정',
  delete: DELETE_MESSAGE_COPY.confirm,
  edited: '(수정됨)',
  deleted: '삭제된 메시지입니다',
} as const;

/**
 * R4 시안 메시지 툴바·메뉴(Floating-Menus A·B). 메뉴는 「더보기」 버튼·우클릭·Shift+F10으로 연다.
 * 수정·삭제는 내 메시지에만, 삭제는 확인 Dialog(DELETE_MESSAGE_COPY)를 거친다.
 */
export const MESSAGE_MENU_COPY = {
  menu: '메시지 메뉴',
  more: '더보기',
  reply: '답글',
  replyInThread: '스레드로 답글',
  copyText: '텍스트 복사',
  copyLink: '메시지 링크 복사',
  edit: '메시지 수정',
  delete: '메시지 삭제…',
  copiedText: '텍스트를 복사했습니다',
  copiedLink: '링크를 복사했습니다',
  copyFailed: '복사하지 못했습니다',
} as const;

/**
 * 메시지 반응(FR-MSG-11, UI_STATES §2-15, COPY_GAPS G-80–G-92·G-91b). `{emoji}`는 데이터(G-80 예외) — 고정 문구엔 이모지 0.
 */
export const REACTION_COPY = {
  quick: (emoji: string): string => `${emoji} 반응`,
  add: '반응 추가',
  addMenuItem: '반응 추가…',
  picker: '반응 선택',
  group: '반응',
  self: '나',
  back: '뒤로',
  chipLabel: (emoji: string, n: number, names: string | null, mine: boolean): string =>
    `${emoji} 반응 ${n}명${names === null ? '' : `: ${names}`}. 눌러서 ${mine ? '취소' : '추가'}`,
  others: (k: number): string => `외 ${k}명`,
  limit: (n: number): string => `반응은 ${n}가지까지 달 수 있습니다`,
  added: (emoji: string): string => `${emoji} 반응을 추가했습니다`,
  removed: (emoji: string): string => `${emoji} 반응을 취소했습니다`,
  offline: '연결되면 반응할 수 있습니다',
  addFailed: (cause: string): string => `반응을 추가하지 못했습니다. ${cause}`,
  removeFailed: (cause: string): string => `반응을 취소하지 못했습니다. ${cause}`,
  unconfirmed: '반응 결과를 확인하지 못했습니다.',
  deletedTarget: '삭제된 메시지에는 반응할 수 없습니다',
} as const;

/** 끊김 중 「다시 시도」 안내 — 저장 목록 다시 시도와 이전 메시지 다시 시도가 같은 문장을 쓴다. */
export const RETRY_WHEN_ONLINE = '연결되면 다시 시도할 수 있습니다';

/** CMP-06 목록 위쪽 이전 페이지 상태 행(UI_STATES §2-4). `{원인}`은 `ERROR_COPY`. */
export const HISTORY_COPY = {
  loading: '이전 메시지를 불러오는 중…',
  loadFailedPrefix: '이전 메시지를 불러오지 못했습니다.',
  offline: RETRY_WHEN_ONLINE,
  /** 이전 이력을 끝까지 받았을 때 목록 맨 위 행(CMP-06, COPY_GAPS G-139). */
  start: '대화의 시작',
} as const;

/** 저장된 항목(CMP-37, COPY_GAPS §17 G-93–G-106). 키 이름은 COPY_GAPS 그대로. */
export const SAVED_COPY = {
  save: '저장',
  unsave: '저장 취소',
  marker: '저장됨',
  title: '저장된 항목',
  channel: (name: string): string => `채널 · ${name}`,
  dm: (name: string): string => `DM · ${name}`,
  threadReply: ' · 스레드 답글',
  attachments: (n: number): string => `첨부 ${n}개`,
  more: '더 보기',
  emptyTitle: '저장한 메시지가 없습니다',
  emptyHint: '메시지 메뉴에서 저장해 보세요',
  offline: '연결되면 저장할 수 있습니다',
  offlineList: RETRY_WHEN_ONLINE,
  loadFailed: (cause: string): string => `저장된 항목을 불러오지 못했습니다. ${cause}`,
  moreFailed: (cause: string): string => `더 불러오지 못했습니다. ${cause}`,
  saved: '저장했습니다',
  unsaved: '저장을 취소했습니다',
  limit: (n: number): string => `저장은 ${n}개까지 할 수 있습니다. 저장된 항목에서 정리해 주세요.`,
  saveFailed: (cause: string): string => `저장하지 못했습니다. ${cause}`,
  unsaveFailed: (cause: string): string => `저장을 취소하지 못했습니다. ${cause}`,
  unconfirmed: '저장 결과를 확인하지 못했습니다.',
  notFound: '삭제됐거나 볼 수 없는 메시지입니다',
} as const;

/** 새 글(CMP-39, COPY_GAPS §19 G-123–G-134). 키 이름은 COPY_GAPS 그대로. */
export const UNREADS_COPY = {
  /** G-123 */
  title: '새 글',
  /** G-124 사이드바 배지 접근 이름·그룹 헤더 */
  count: (n: number): string => `안 읽은 메시지 ${n}개`,
  /** G-125 */
  emptyTitle: '새 글이 없습니다',
  emptyHint: '모든 대화를 읽었습니다',
  /** G-126 */
  markRead: '읽음으로 표시',
  /** G-127 */
  markedRead: '읽음으로 표시했습니다',
  /** G-128 */
  markReadFailed: (cause: string): string => `읽음으로 표시하지 못했습니다. ${cause}`,
  /** G-119 결과 미확인(timedOut) — 실패를 단정하지 않는다(G-79 형식). 목록 재조회가 맞춘다. */
  markReadUnconfirmed: '읽음 표시 결과를 확인하지 못했습니다.',
  /** G-129 */
  moreInConversation: (n: number): string => `대화에서 ${n}건 더 보기`,
  /** G-130 */
  threads: (n: number): string => `스레드 새 답글 ${n}개`,
  /** G-131 */
  openThread: '스레드 열기',
  /** G-132 */
  moreConversations: (n: number): string => `대화 ${n}개 더`,
  /** G-133 */
  groupFailed: (cause: string): string => `이 대화의 새 글을 불러오지 못했습니다. ${cause}`,
  /** G-134(저장 목록 G-10x와 같은 문장) */
  offline: RETRY_WHEN_ONLINE,
} as const;

/** 메시지 본문 코드 블록 복사 아이콘 버튼(CMP-08): 접근 이름·툴팁 `label`, 성공 낭독 `copied`. 실패 낭독은 MESSAGE_MENU_COPY.copyFailed. */
export const CODE_BLOCK_COPY = {
  label: '코드 복사',
  copied: '복사됨',
} as const;

/** R4 시안 대화 헤더 더보기 메뉴(Floating-Menus D). 「멤버 보기」는 채널 멤버 화면이 없어 아직 렌더하지 않는다. */
export const HEADER_MENU_COPY = {
  more: '대화 더보기',
  menu: '대화 메뉴',
  shortcuts: '키보드 단축키',
  /** G-74: Jarvis DM 헤더 더보기 → 알림 설정 Dialog(본문 위 안내 배너 대체). */
  notifications: '알림 설정…',
  leave: '채널 나가기…',
  deleteChannel: '채널 삭제…',
} as const;

/**
 * CMP-14 ThreadSummary(UI_STATES §2-7, D §4-3 「답글 3」·「새 답글」). 「마지막 답글 n분 전」은 계약에 마지막 답글 시각이 없어
 * 렌더하지 않는다(W-10i REPORT).
 */
/** 스레드 알림 끄기(CMP-40, COPY_GAPS §21 G-146–G-153). `{원인}`은 `ERROR_COPY`. */
export const THREAD_MUTE_COPY = {
  mute: '스레드 알림 끄기',
  unmute: '스레드 알림 켜기',
  mutedMark: '알림 꺼짐',
  mutedDone: '스레드 알림을 껐습니다',
  unmutedDone: '스레드 알림을 켰습니다',
  offline: '연결되면 알림 설정을 바꿀 수 있습니다',
  notFound: '스레드를 찾을 수 없습니다',
  limit: '알림을 끈 스레드가 너무 많습니다. 다른 스레드의 알림을 켠 뒤 다시 시도해 주세요.',
  failed: (cause: string): string => `알림 설정을 바꾸지 못했습니다. ${cause}`,
  unconfirmed: '알림 설정 결과를 확인하지 못했습니다',
} as const;

/** 나중에 알림(CMP-41, COPY_GAPS §22 G-156–G-175, U §2-20). `{원인}`은 `ERROR_COPY`. 메뉴 항목·버튼 이름은 U §2-20-2·§2-20-5. */
export const REMINDER_COPY = {
  /** G-156 Dialog 제목 */
  title: '나중에 알림',
  /** G-156 메뉴·시트 항목(알림 없음) */
  menuSet: '나중에 알림…',
  /** U §2-20-2 `remindChange` */
  menuChange: '알림 시간 바꾸기…',
  /** U §2-20-2 `remindClear`·G-173(예정 항목) */
  menuClear: '알림 지우기',
  /** G-157 */
  choiceGroup: '알림 시각',
  /** U §2-20-3 선택지 */
  choices: { min20: '20분 뒤', hour1: '1시간 뒤', hour3: '3시간 뒤', tomorrow9: '내일 오전 9시', custom: '직접 선택' },
  /** U §2-20-3 선택지 아래 계산된 시각(오늘이면 접두) */
  today: (time: string): string => `오늘 ${time}`,
  /** G-158 */
  confirm: '알림 설정',
  /** G-159 SW 알림 제목 — `features/pwa/push-notify.ts` `SW_REMINDER_COPY`와 같아야 한다(테스트로 확인) */
  pushTitle: '나중에 알림',
  /** G-160 */
  pushFallback: '다시 볼 메시지가 있습니다',
  /** G-161 — 수치는 TRD §5 상수(REMINDER_MIN_LEAD_MS·REMINDER_MAX_AHEAD_MS)에서 채운다 */
  outOfRange: (minutes: number, days: number): string => `${minutes}분 뒤부터 ${days}일 안의 시각을 골라 주세요`,
  /** G-162 */
  setDone: (time: string): string => `${time}에 알려 드립니다`,
  cleared: '알림을 지웠습니다',
  /** G-163 */
  notFound: '메시지를 찾을 수 없습니다',
  /** G-164 */
  limit: '알림이 너무 많습니다. 지난 알림을 정리한 뒤 다시 시도해 주세요.',
  /** G-165 */
  failed: (cause: string): string => `알림을 설정하지 못했습니다. ${cause}`,
  clearFailed: (cause: string): string => `알림을 지우지 못했습니다. ${cause}`,
  /** G-166 */
  unconfirmed: '알림 설정 결과를 확인하지 못했습니다',
  /** G-167 */
  past: '알림 시각 지남',
  /** G-168 */
  markLabel: (time: string): string => `${time} 알림`,
  /** G-169 */
  screenTitle: '나중에 알림',
  /** G-170 */
  sectionPast: '지난 알림',
  /** G-171 */
  sectionUpcoming: '예정',
  /** G-172 */
  empty: '다시 볼 메시지에 알림을 걸어 보세요',
  /** G-173 */
  done: '완료',
  /** U §2-20-5 항목 버튼 */
  change: '시간 바꾸기…',
  /** G-174 */
  loadFailed: (cause: string): string => `나중에 알림 목록을 불러오지 못했습니다. ${cause}`,
  /** G-175 */
  offline: '연결되면 알림을 바꿀 수 있습니다',
} as const;

export const THREAD_SUMMARY_COPY = {
  replies: (count: number): string => `답글 ${count}`,
  newReplies: '새 답글',
} as const;

/** 시안 W-11b 대화 문구(결정 3으로 정본 채택 — `features/conversation/copy.ts`에서 이동, 값 그대로). */
export const CONVERSATION_DESIGN_COPY = {
  /** 시안 01 「나를 멘션」 라벨(CMP-07 멘션 강조). */
  mentionedSelf: '나를 멘션',
  /** UI_STATES §2-4 CMP-09. */
  newMessages: '여기부터 새 메시지',
  /** CMP-09 이어 받기 상한: 첫 미읽음이 받은 원문보다 더 위(COPY_GAPS G-138). */
  newMessagesMore: '이 위로도 새 메시지가 더 있습니다',
  /** UI_STATES §2-4 CMP-10. */
  today: '오늘',
  yesterday: '어제',
  /** 시안 08 / UI_STATES §3 메시지 액션 — compact 액션 시트 제목·접근성 대체 버튼. */
  messageActions: '메시지 작업',
} as const;

/** 알림 탭 위치 복원(W-23 Codex P2-3): 대상 메시지가 불러온 범위에 없을 때 짧은 안내. */
export const MESSAGE_ANCHOR_COPY = {
  notFound: '메시지를 찾을 수 없습니다',
  /** 링크 대상이 받은 목록보다 오래돼 이전 페이지를 이어 받는 동안(UI_STATES §2-10, COPY_GAPS G-136). */
  reaching: '메시지 위치로 이동하는 중…',
  /** 이어 받기 상한에 닿을 때까지 못 찾음(COPY_GAPS G-137). */
  tooOld: '오래된 메시지라 바로 찾지 못했습니다. 위로 스크롤해 더 불러오세요',
} as const;

/** 나간 채널(UI_STATES §2-3 SpaceListItem·§2-5 ConversationHeader·MessageList 「나간 채널」 행 문구 그대로, W-10j). */
export const LEFT_CHANNEL_COPY = {
  leave: DIALOG_TITLES.leaveChannel,
  rejoinRow: '나간 채널 · 다시 참여',
  rejoin: '다시 참여',
  notice: '이 채널을 나갔습니다. 다시 참여하면 이력을 볼 수 있습니다',
  join: '참여',
} as const;

/**
 * CMP-26 BotBadge 문구(W-19b). 정본 미정(UI_STATES §8 Q-H1) — Jarvis ★ 임시 결정: 작성자 이름 옆 텍스트 pill 「봇」.
 * 색만으로 구분하지 않고 접근 가능한 이름에 포함한다.
 */
export const BOT_BADGE_TEXT = '봇';

/**
 * 채널 헤더 봇 컨트롤(FR-BOT-11, COPY_GAPS G-43–47). ★ Jarvis 초안(2026-11-10), 영환님 사후 조정 가능.
 * 구조는 「채널 나가기」(`LEFT_CHANNEL_COPY`·`LEAVE_CHANNEL_COPY`)와 같다: 헤더 버튼 = Dialog 제목, 확인 버튼은 동사 하나.
 * 봇이 여럿일 수 있어 버튼·제목에 봇 이름을 붙인다(조사 없이 「: 이름」).
 */
export const BOT_CHANNEL_COPY = {
  /** G-43 추가 버튼. */
  add: (bot: string) => `봇 추가: ${bot}`,
  /** G-44 제거 버튼 겸 확인 Dialog 제목. */
  title: (bot: string) => `봇 제거: ${bot}`,
  /** G-45 확인 Dialog 본문. */
  body: '제거하면 이 봇은 이 채널의 새 메시지를 받지 않고 이 채널에 글을 쓸 수 없습니다. 다시 추가할 수 있습니다.',
  /** G-46 확인 버튼(취소는 `CANCEL_LABEL`). */
  confirm: '제거',
  /** G-47 추가 실패 — 뒤에 원인 1문장(`failureText`)을 붙인다. */
  addFailed: '봇을 추가하지 못했습니다.',
  /** G-79 시간 초과(결과 미확인) — 단정 접두 대신 이 한 문장만. */
  addUnconfirmed: '봇 추가 결과를 확인하지 못했습니다.',
} as const;

/**
 * 첨부 문구(W-22, CMP-27–29·Composer 첨부). 정본 미정(UI_STATES Q-H2·Q-H3) — Jarvis ★ 임시 결정.
 * 수치(10MB·형식)는 문구에만 쓰고 판정은 shared 상수(`ATTACHMENT_*`)와 서버 응답 코드가 한다.
 */
export const ATTACHMENT_COPY = {
  playbackFailed: '재생할 수 없습니다',
  retry: '다시 시도',
  expired: '만료된 첨부입니다',
  imageAlt: '첨부 이미지',
  /** 확대 Dialog 제목(CMP-18). */
  imageDialogTitle: '첨부 이미지',
  /** 이미지 뷰어 확대 컨트롤(G-267–G-272, docprev-zoom — Jarvis ★ 임시 결정 2026-12-16, 영환님 확인 대기). */
  zoomIn: '확대',
  zoomOut: '축소',
  zoomFit: '폭 맞춤',
  zoomGroup: '이미지 확대/축소',
  imageRegion: '첨부 이미지 미리보기',
  /** 배율 낭독(G-270, role=status). 폭 맞춤이면 zoomLevelFit. */
  zoomLevel: (n: number) => `배율 ${n}%`,
  zoomLevelFit: '배율 100%, 폭 맞춤',
  /** 뷰어 머리 메타(G-273): 「{형식} · {가로} × {세로}」, 천 단위 쉼표. */
  imageMeta: (format: string, width: number, height: number) => `${format} · ${width.toLocaleString('en-US')} × ${height.toLocaleString('en-US')}`,
  /** 뷰어 머리 「받기」 아이콘 링크 이름(G-274) — 이미지엔 파일명 표시가 없어 고정 문구. */
  imageDownload: '첨부 이미지 받기',
  /** 파일 선택 버튼 접근 이름(G-53 — 이미지·문서를 한 버튼으로). */
  attach: '파일 첨부',
  remove: '첨부 제거',
  uploading: '업로드 중',
  tooLarge: '파일이 너무 큽니다(최대 10MB)',
  /** 문서·텍스트 크기 초과(G-55). 서버 413만 오고 형식을 모르면 이 문구. */
  docTooLarge: '파일이 너무 큽니다(최대 25MB)',
  /** 허용 형식 안내(G-54 + 텍스트 계열, TRD §6-1-1 R3.6·file-types-ext). 415 `macro_extension_mismatch` 외 모든 415·사전 거부. */
  unsupported: '지원하지 않는 형식입니다(이미지 PNG·JPEG·WebP, 문서 PDF·Word·Excel·PowerPoint·한글, 텍스트 TXT·MD·CSV·HTML·JSON·XML·YAML·코드)',
  /** 415 `macro_extension_mismatch`(G-56). */
  macroExtension: '매크로가 들어 있는 문서입니다. .docm·.xlsm·.pptm 확장자로 저장해 다시 보내 주세요.',
  /** 네트워크·5xx 실패(G-57) — 뒤에 원인 1문장(`failureText`)을 붙인다. */
  uploadFailed: '업로드하지 못했습니다.',
  /** G-79 시간 초과(결과 미확인) — 단정 접두 대신 이 한 문장만. */
  uploadUnconfirmed: '업로드 결과를 확인하지 못했습니다.',
  /** 본문 없이 이미지만 보낼 때 채우는 본문(서버는 첨부 메시지도 본문 필수). */
  imageOnlyBody: '[이미지]',
  /** 본문 없이 문서만 보낼 때(G-58). 섞이면 첫 첨부의 형식 문구. */
  documentOnlyBody: '[문서]',
  /** 「매크로 포함」 표지(G-60). */
  macros: '매크로 포함',
  /** 문서 행 받기 버튼 보이는 텍스트(G-62). 접근 이름은 `documentDownloadName`. */
  download: '받기',
  /** 홈 화면 앱 공유 경로 받는 중 — 접근 이름 끝에만 붙는다(G-176, 보이는 문구 없음). */
  downloading: '받는 중',
  /** 탭 활성화 만료 뒤 다시 누르면 공유 시트를 여는 상태의 동사(G-177). 접근 이름은 `documentOpenName`. */
  open: '열기',
  /** 메타 줄 크기 뒤 「다시 눌러 열기」 안내(G-177). */
  downloadReady: '준비됨 — 다시 누르세요',
  /** 메타 줄 공유 경로 받기 실패(G-178) — 「받기」는 그대로 다시 시도. */
  downloadFailed: '받지 못했습니다',
  /** 카드 미리보기 버튼 동사(G-179). 접근 이름은 `documentPreviewName`. */
  preview: '미리보기',
} as const;

/** 이미지 형식 표기(G-273 메타 — G-54 허용 형식 안내와 같은 표기). 키 = 서버 판정 mime. */
export const IMAGE_FORMAT_COPY: Readonly<Record<string, string>> = Object.freeze({ 'image/png': 'PNG', 'image/jpeg': 'JPEG', 'image/webp': 'WebP' });

/** 문서 형식 표지 텍스트(G-59). 키는 `file-kinds.ts`가 서버 판정 mime으로 고른다. */
export const DOCUMENT_KIND_COPY = {
  pdf: 'PDF',
  word: 'Word',
  excel: 'Excel',
  powerpoint: 'PowerPoint',
  hwp: '한글',
  txt: 'TXT',
  md: 'MD',
  csv: 'CSV',
  html: 'HTML',
  json: 'JSON',
  xml: 'XML',
  yaml: 'YAML',
  /** `text/plain` 소스 코드·설정 확장자(txt·log 밖). */
  code: '코드',
} as const;
export type DocumentKind = keyof typeof DOCUMENT_KIND_COPY;

/** 「받기」 접근 이름(G-62): 「{전체 파일명} 받기, {형식}, {크기}」 + 매크로면 「, 매크로 포함」. */
export function documentDownloadName(filename: string, kind: string, size: string, hasMacros: boolean): string {
  const base = `${filename} ${ATTACHMENT_COPY.download}, ${kind}, ${size}`;
  return hasMacros ? `${base}, ${ATTACHMENT_COPY.macros}` : base;
}

/** 카드 미리보기 버튼 접근 이름(G-179): 「{전체 파일명} 미리보기, {형식}, {크기}」 + 매크로면 「, 매크로 포함」. */
export function documentPreviewName(filename: string, kind: string, size: string, hasMacros: boolean): string {
  const base = `${filename} ${ATTACHMENT_COPY.preview}, ${kind}, ${size}`;
  return hasMacros ? `${base}, ${ATTACHMENT_COPY.macros}` : base;
}

/**
 * CMP-42 DocumentPreview 문구(UI_STATES §2-21, COPY_GAPS G-180–G-193). 1 MiB·행·열 수치는 문구 표기만(값의 정본은 shared `PREVIEW_*`).
 * 미리보기 불가 문장은 [원인, 조치] 쌍(G-185) — 모르는 코드는 `conversion_failed`.
 */
export const DOCUMENT_PREVIEW_COPY = {
  converting: '미리보기를 만드는 중입니다…',
  convertingHint: '문서 크기에 따라 시간이 걸릴 수 있습니다. 기다리는 동안 원본을 받을 수 있습니다.',
  pageOf: (n: number, total: number) => `페이지 ${n} / ${total}`,
  pageAlt: (name: string, n: number) => `${name} ${n}쪽`,
  /** 문서 페이지형 뷰어 확대 컨트롤 role=group 이름(G-275, docprev-pages — Jarvis ★ 임시, 영환님 확인 대기). 버튼·배율 낭독은 ATTACHMENT_COPY G-267–G-270 재사용. */
  zoomGroup: '문서 확대/축소',
  truncatedPages: (n: number) => `처음 ${n}쪽만 표시합니다 — 전체는 원본을 받아 확인해 주세요`,
  truncatedText: '처음 1MB만 표시합니다 — 전체는 원본을 받아 확인해 주세요',
  unavailable: {
    unsupported: ['이 형식은 미리 볼 수 없습니다.', '원본을 받아 열어 주세요.'],
    encrypted: ['암호가 걸린 문서라 미리 볼 수 없습니다.', '원본을 받아 암호를 넣고 열어 주세요.'],
    conversion_failed: ['미리보기를 만들지 못했습니다.', '원본을 받아 열어 주세요.'],
    timeout: ['미리보기를 만드는 시간이 너무 오래 걸려 멈췄습니다.', '원본을 받아 열어 주세요.'],
    preview_unavailable: ['지금은 미리보기를 쓸 수 없습니다.', '원본을 받아 열어 주세요.'],
    /** G-194(429 `preview_quota_exceeded`): 사용자별 생성 상한 — 「다시 시도」 없이 원본 받기(Retry-After가 길 수 있음). */
    quota_exceeded: ['하루 동안 만들 수 있는 미리보기 양을 넘었습니다.', '원본을 받아 열어 주세요. 시간이 지나면 다시 미리 볼 수 있습니다.'],
    /** G-197(승인 필요, ADR-005 §7 D1 r2): HTML이 정화 입력 상한(8 MiB, shared `PREVIEW_HTML_MAX_BYTES`)을 넘음 — 잘라 그리지 않고 원문·원본으로 안내. */
    too_large: ['8MB보다 큰 HTML은 미리보기로 그리지 않습니다.', '「원문」에서 처음 1MB를 보거나 원본을 받아 열어 주세요.'],
  },
  downloadOriginal: '원본 받기',
  busy: '미리보기를 만드는 요청이 많아 지금은 열 수 없습니다.',
  busyHint: '잠시 후 다시 시도해 주세요. 원본은 지금 받을 수 있습니다.',
  failed: '미리보기를 열지 못했습니다.',
  unconfirmed: '미리보기 결과를 확인하지 못했습니다.',
  /** G-196(승인 2026-12-10 영환님): HTML 보기 전환 — 「미리보기」 = 서버 정화 HTML sandbox iframe(기본, ADR-005 §7 D1 원안 복귀), 「원문」 = 원문 텍스트. */
  viewMode: { group: '보기 방식', render: '미리보기', source: '원문' },
  /**
   * 좁은 화면(본문 폭 < 1280) HTML 「미리보기」 보기 크기(UI_STATES §2-21-5, ADR-005 §7 D1-a): G-200(승인) 「보기 크기」·「실제 크기」 = 정화 iframe(기본,
   * 변형 없는 본문 폭) · G-201(승인 필요, docprev-snap) 「전체 보기」 = 서버 스냅샷 페이지 이미지. 「화면 맞춤」은 폐기(iOS 메모리 강제 종료).
   */
  sizeMode: { group: '보기 크기', actual: '실제 크기', pages: '전체 보기' },
  /** 「전체 보기」 상태(승인 필요, docprev-snap): G-202 준비 중(원인·보조) · G-203 실패(실제 크기 유지) · G-204 이미지 안내(보조 줄). */
  snapshot: {
    converting: '전체 보기 이미지를 만드는 중입니다…',
    convertingHint: '완료되면 바로 표시됩니다. 그동안 「실제 크기」로 볼 수 있습니다.',
    failed: '전체 보기 이미지를 만들지 못했습니다. 실제 크기로 표시합니다.',
    note: '이미지로 표시합니다. 넓은 표는 오른쪽이 잘릴 수 있습니다 — 전체 내용과 링크·텍스트 선택은 「실제 크기」에서 확인해 주세요.',
  },
  /**
   * G-195 안내(머리 아래 보조 줄, 페이지 보기·정화 HTML 보기 ready·partial만, 낭독 0): Office·HWP 변형은 승인본(2026-12-10 영환님).
   * HTML 변형은 정화 안내로 교체 — 승인 필요(ADR-005 §7 D1 원안 복귀: HTML은 LibreOffice를 거치지 않고, 외부 자원·스크립트·링크를 빼고 그린다).
   * PDF에는 붙이지 않는다(원본 그대로 렌더).
   */
  conversionNote: {
    office: 'Office 문서는 글꼴·배치가 원본과 다를 수 있습니다',
    hwp: '한글 문서는 글꼴·배치가 원본과 다를 수 있습니다',
    html: '외부 이미지·글꼴·스크립트·링크는 표시하지 않습니다.',
  },
  region: (name: string) => `${name} 미리보기`,
  /** G-198(승인 필요, QA P1-1): 정화 HTML iframe 설명(숨김, aria-describedby) — iframe 안 Esc는 부모 Dialog에 닿지 않는다(UI_STATES §2-21 키보드 표). */
  frameKeyboardHint: '문서 안에서는 Esc로 닫히지 않습니다. Tab으로 문서를 빠져나온 뒤 Esc를 눌러 주세요.',
  pageFailed: (n: number) => `${n}쪽을 불러오지 못했습니다`,
  /** G-192: 1MB(바이트)·행·열 중 잘린 쪽만 이 순서로 말한다 — 바이트만 잘렸으면 G-184와 같은 문장. */
  truncatedTable: (rows: boolean, cols: boolean, bytes = false) =>
    `처음 ${[bytes ? '1MB' : '', rows ? '500행' : '', cols ? '50열' : ''].filter((s) => s !== '').join('·')}만 표시합니다 — 전체는 원본을 받아 확인해 주세요`,
  ready: '미리보기가 준비되었습니다',
} as const;

/** 「원본 받기」 접근 이름(G-186): 보이는 글자 + 「, {형식}, {크기}」. */
export function documentOriginalName(kind: string, size: string): string {
  return `${DOCUMENT_PREVIEW_COPY.downloadOriginal}, ${kind}, ${size}`;
}

/** 「다시 눌러 열기」 상태 접근 이름(G-177): 「{전체 파일명} 열기, {형식}, {크기}」 + 매크로면 「, 매크로 포함」. */
export function documentOpenName(filename: string, kind: string, size: string, hasMacros: boolean): string {
  const base = `${filename} ${ATTACHMENT_COPY.open}, ${kind}, ${size}`;
  return hasMacros ? `${base}, ${ATTACHMENT_COPY.macros}` : base;
}

/**
 * Web Push 알림 고정 문구(W-23, TRD §6-2). 정본 미정(UI_STATES §8 Q-H5) — Jarvis ★ 임시 결정.
 * 서비스 워커가 쓴다 — 제목은 항상 이 문구, 본문은 세션으로 가져온 미리보기가 없을 때의 폴백이다(R3.9). 대화 이름·작성자 이름은 표시하지 않는다.
 */
export const PUSH_NOTIFICATION_COPY = {
  title: 'ohmyslack',
  botTitle: 'Jarvis',
  body: '새 메시지가 있습니다',
} as const;

/** 환경설정 Dialog(사이드바 계정 영역 설정 아이콘, 2026-11-23 영환님 지시). 섹션 이름은 `sections`에 하나씩 추가한다. */
export const PREFERENCES_COPY = {
  title: '환경설정',
  open: '환경설정',
  sectionsLabel: '설정 항목',
  sections: {
    notifications: '알림',
    /** 2026-12-13: 사이드바 하단 계정 카드(이름·역할·로그아웃)를 옮긴 섹션. 로그인한 기기·멤버 관리 섹션 이름은 각 화면 제목을 재사용. */
    account: '내 계정',
  },
  notificationsDescription: '이 기기에서 받을 알림을 켜거나 끕니다.',
} as const;

/**
 * CMP-30 PushSettings 문구(W-23). 정본 미정(UI_STATES §8 Q-H4) — Jarvis ★ 임시 결정.
 * 위치: 사이드바 계정 영역 + Jarvis DM 헤더 더보기 「알림 설정…」 Dialog(G-74, 2026-11-16 — 본문 위 배너 폐지).
 */
export const PUSH_SETTINGS_COPY = {
  title: '알림',
  unsupported: '이 브라우저에서는 알림을 받을 수 없습니다.',
  iosInstall: '홈 화면에 추가하면 이 기기에서 알림을 받을 수 있습니다.',
  openInstallHint: '설치 안내 보기',
  enable: '알림 켜기',
  denied: '알림이 차단되어 있습니다. 시스템 설정에서 이 앱의 알림을 허용해 주세요.',
  subscribed: '이 기기에서 알림을 받는 중입니다.',
  disable: '끄기',
  /** 실패 제목(동작별, G-140). 「다시 시도」는 실패한 그 동작을 다시 한다. */
  failedTitle: {
    status: '알림 상태를 확인하지 못했습니다.',
    enable: '알림을 켜지 못했습니다.',
    disable: '알림을 끄지 못했습니다.',
  },
  /** 서버 요청 시간 초과(결과 미확인) — 제목 없이 단독(G-141, G-79 규칙). */
  unconfirmed: '알림 설정 결과를 확인하지 못했습니다. 잠시 뒤 다시 시도해 주세요.',
  /** 원인·조치(단계별, G-142·G-143). 서버 단계는 ERROR_COPY 원인 문장(prefixedFailureText). */
  serviceWorker: '알림을 처리할 백그라운드 작업(서비스 워커)이 준비되지 않았습니다. 페이지를 새로 고친 뒤 다시 시도해 주세요.',
  pushService: '브라우저의 푸시 서비스와 통신하지 못했습니다. 페이지를 새로 고친 뒤 다시 시도해 주세요.',
  /** AbortError(G-145): 브라우저가 푸시 서비스 등록 자체를 못 한 경우 — 미지원 브라우저 안내. */
  pushServiceUnavailable:
    '이 브라우저에서 푸시 서비스 등록에 실패했습니다. 웹 푸시를 지원하지 않는 브라우저일 수 있습니다(일부 Chromium 기반 브라우저). Chrome·Edge·Safari에서 열어 다시 시도해 주세요.',
  /** 기술 정보 한 줄(G-144) — 브라우저 오류 이름만(메시지 원문은 넣지 않는다). */
  errorCode: (name: string): string => `오류 코드: ${name}`,
  retry: RETRY_LABEL,
  botHint: 'Jarvis의 새 메시지를 알림으로 받을 수 있습니다.',
} as const;

/**
 * 작성자·DM 상대 이름 대체 표기(G-50·G-51). 비활성 멤버는 이름 뒤에 「(비활성)」, 끝내 이름을 모르면 「알 수 없는 사용자」.
 * 화면에 빈 이름이나 UUID를 내지 않는다(W-10k A).
 */
const INACTIVE_SUFFIX = '(비활성)';
export const AUTHOR_NAME_COPY = {
  inactive: (name: string): string => `${name} ${INACTIVE_SUFFIX}`,
  /** 화면에서 이름과 접미를 따로 그릴 때의 접미(QA D2·D3). `inactive`와 같은 정본 문구. */
  inactiveSuffix: INACTIVE_SUFFIX,
  unknown: '알 수 없는 사용자',
} as const;

/**
 * CMP-22 SessionList 「로그인한 기기」(W-30, UI_STATES §2-14, COPY_GAPS G-63–G-72 ★ Designer 초안).
 * 목록 오류·시간 초과·대상 없음은 `ERROR_COPY` 재사용(G-72·G-70), 「취소」는 `CANCEL_LABEL`.
 */
const SESSION_LIST_TITLE = '로그인한 기기';
export const SESSION_LIST_COPY = {
  /** G-63: 진입 버튼 이름 = 화면 제목 = 목록 `aria-label`. */
  title: SESSION_LIST_TITLE,
  /** G-64 이 기기 표지. */
  thisDevice: '이 기기',
  /** G-65 라벨 없음. */
  unknownDevice: '알 수 없는 기기',
  /** G-66 2줄째(`{시각}`은 오늘·어제 + 시각 / 그 전은 날짜만). */
  lastUsed: (when: string): string => `마지막 사용 ${when}`,
  /** G-65 같은 이름 행이 둘 이상이면 접근 이름 끝에 덧붙인다. */
  lastUsedSuffix: (when: string): string => `, 마지막 사용 ${when}`,
  /** G-67 다른 기기 행 버튼(보이는 글자)·접근 이름. */
  logout: '로그아웃',
  logoutName: (label: string): string => `${label} 로그아웃`,
  /** G-67 이 기기 행 버튼(확인 없이 기존 로그아웃). */
  logoutThisDevice: '이 기기에서 로그아웃',
  /** G-68 다른 기기 없음. */
  noOtherDevices: '다른 기기에서 로그인하지 않았습니다',
  /** G-69 확인 Dialog. */
  confirmTitle: '기기 로그아웃',
  confirmBody: (label: string): string =>
    `${label} 기기가 5초 안에 로그아웃되고 그 기기의 알림도 꺼집니다. 그 기기에서 다시 쓰려면 다시 로그인해야 합니다.`,
  confirm: '로그아웃',
  /** G-70 실패 첫 문장(뒤에 원인 1문장). */
  failed: '로그아웃하지 못했습니다.',
  /** G-79 시간 초과(결과 미확인) — 단정 접두 대신 이 한 문장만. */
  unconfirmed: '로그아웃 결과를 확인하지 못했습니다.',
  /** G-71 완료 알림(StatusRegion). */
  done: (label: string): string => `${label} 기기를 로그아웃했습니다`,
} as const;

/** CMP-45 진행 현황(봇 상태판, UI_STATES §2-24 · COPY_GAPS §29 G-253–G-265). 모든 상태판 문자열(title·group·label·detail)은 이 문구가 아니라 텍스트 노드로만. */
export const STATUS_BOARD_COPY = Object.freeze({
  /** G-253 */
  title: '진행 현황',
  /** G-254 사이드바 행 접근 이름 꼬리 · 강조 배지 접두 */
  badgeLabel: (n: number) => `미완료 ${n.toLocaleString('ko-KR')}개`,
  badgeLabelAlert: (n: number, m: number) => `미완료 ${n.toLocaleString('ko-KR')}개, 실패·확인 필요 ${m.toLocaleString('ko-KR')}개`,
  alertMark: '!',
  /** G-255 머리 요약 줄 */
  summary: (n: number) => `미완료 ${n.toLocaleString('ko-KR')}`,
  summaryAlert: (n: number, m: number) => `미완료 ${n.toLocaleString('ko-KR')} · 실패·확인 필요 ${m.toLocaleString('ko-KR')}`,
  /** G-256 상태판 갱신 시각 */
  updatedNow: '방금 갱신',
  updatedMinutes: (n: number) => `${n}분 전 갱신`,
  updatedHours: (h: number) => `${h}시간 전 갱신`,
  updatedDate: (date: string) => `${date} 갱신`,
  /** G-257 끊김 줄 */
  staleTitle: '갱신 끊김',
  staleBody: (n: number) => `${n}분 동안 새 상태가 오지 않았습니다. 봇이 멈췄거나 봇의 연결이 끊겼을 수 있습니다`,
  openBotDm: '봇 대화 열기',
  /** G-258 상태 이름(행 앞 숨김 텍스트, 뒤에 stateSeparator) */
  state: Object.freeze({ running: '진행 중', queued: '대기열', waiting: '응답 대기', failed: '실패', attention: '확인 필요', done: '완료' }),
  stateSeparator: ': ',
  /** G-259 행 시각 */
  elapsedJustNow: '방금 시작',
  elapsedMinutes: (n: number) => `${n}분 경과`,
  elapsedHours: (h: number, m: number) => `${h}시간 ${m}분 경과`,
  endedAt: (time: string) => `${time} 종료`,
  /** G-260 미완료 0 */
  emptyTitle: '진행 중인 작업이 없습니다',
  emptyBody: '봇이 새 작업을 시작하면 여기에 나타납니다',
  /** G-261 상태판 0개 */
  noBoardsTitle: '표시할 진행 현황이 없습니다',
  noBoardsBody: '진행 현황을 올리는 봇이 없거나, 봇이 진행 현황을 지웠습니다',
  /** G-262 오류 */
  loadFailed: (cause: string) => `진행 현황을 불러오지 못했습니다. ${cause}`,
  refreshFailed: (cause: string) => `최신 진행 현황을 불러오지 못했습니다. ${cause}`,
  contract: '진행 현황을 표시하지 못했습니다. 다시 시도해 주세요',
  /** G-263 단일 낭독기 */
  announce: (n: number) => `미완료 작업 ${n.toLocaleString('ko-KR')}개`,
  announceAlert: (n: number, m: number) => `미완료 작업 ${n.toLocaleString('ko-KR')}개, 실패·확인 필요 ${m.toLocaleString('ko-KR')}개`,
  announceNone: '미완료 작업 없음',
  /** G-264 레이어 접힘 버튼(보이는 텍스트 = 접근 이름, m = failed + attention). 조각은 글리프 사이에 그린다. */
  pillAlertPart: (m: number) => `실패 ${m.toLocaleString('ko-KR')}`,
  pillSeparator: ' · ',
  pill: (n: number) => `진행 ${n.toLocaleString('ko-KR')}`,
  pillAlert: (n: number, m: number) => `진행 ${n.toLocaleString('ko-KR')} · 실패 ${m.toLocaleString('ko-KR')}`,
  /** G-265 레이어 영역 이름 · 패널 머리 */
  regionLabel: '진행 현황 요약',
  viewAll: '전체 보기',
  collapse: '접기',
  hideSession: '이 세션에서 숨기기',
  /** G-266 행 번호 칩(`copy` 필드): 접근 이름·툴팁(보이는 번호 포함, 상태와 무관하게 고정) · 칩 글자(성공·실패). 실패 낭독은 MESSAGE_MENU_COPY.copyFailed. */
  copyLabel: (code: string) => `${code} 복사`,
  copied: '복사됨',
  copyFailedShort: '실패',
  /** G-276–G-281 항목 「확인」(dismiss, UI_STATES §2-24-22): 버튼 글자(기본·대기) · 행 안 상태 줄(실패·404) · 접근 이름 = title. 실패 상태 버튼 글자는 RETRY_LABEL(G-279). */
  dismiss: '확인',
  dismissPending: '확인 중…',
  dismissFailed: (cause: string) => `확인하지 못했습니다. ${cause}`,
  dismissGone: '이미 정리된 항목입니다',
  dismissLabel: (label: string) => `${label} 확인`,
  dismissRetryLabel: (label: string) => `${label} 확인 다시 시도`,
  /** G-288–G-294 진행 중 레인 「Orca에서 보기」(UI_STATES §2-24-24): 버튼 글자 · 결과 낭독 · 접근 이름 = title(보이는 글자 포함) */
  focusLane: 'Orca에서 보기',
  focusPending: '여는 중…',
  focusDone: 'Mac에서 열림',
  focusDoneStatus: '집 Mac의 Orca에서 열었습니다',
  focusEnded: '세션 종료됨',
  focusEndedStatus: '이미 종료된 세션이라 열 수 없습니다',
  focusNoReply: 'Mac 응답 없음',
  focusNoReplyStatus: '집 Mac이 응답하지 않습니다. 다시 시도해 주세요',
  focusFailed: '요청 실패',
  focusMacFailedStatus: '집 Mac에서 열지 못했습니다. 다시 시도해 주세요',
  focusFailedStatus: (cause: string) => `요청을 보내지 못했습니다. ${cause}`,
  focusUnknownStatus: (cause: string) => `결과를 확인하지 못했습니다. ${cause}`,
  focusLabel: (label: string, face: string) => `${label} ${face}`,
  focusRetryLabel: (label: string, face: string) => `${label} ${face}, 다시 시도`,
  /** G-282 /status 보기 전환(role=group 이름 · 버튼, aria-pressed) */
  viewGroup: '보기',
  viewList: '목록',
  viewStages: '칸반',
  /** G-283 칸반 보기 열 머리·칸 단계 이름 · 행 머리 · 빈 칸(완료·실패 칸 이름은 G-286) */
  stageIntake: '요청',
  stageRunning: '레인',
  /** G-286 칸반 보기 완료·실패 칸 이름 */
  stageDone: '완료',
  stageFailed: '실패',
  stageClosedRequest: '종결된 요청',
  stageUnlinked: '요청 미연결',
  /** G-287 요청 미연결 행 메타 */
  stageLaneCount: (n: number) => `레인 ${n}개`,
  stageNoLanes: '레인 없음',
  stageEmptyCell: '—',
  /** G-284 레인 메타 줄(소요 표기 포함) */
  laneRange: (start: string, end: string, dur: string) => `${start}–${end} · ${dur}`,
  laneStarted: (start: string) => `${start} 시작`,
  laneNotStarted: '시작 전',
  startUnknown: '시작 시각 없음',
  elapsed: (dur: string) => `${dur} 경과`,
  durationUnderMinute: '1분 미만',
  durationMinutes: (m: number) => `${m}분`,
  durationHours: (h: number, m: number) => `${h}시간 ${m}분`,
  metaSeparator: ' · ',
  /** G-285 요청 메타 줄 */
  requestReceived: (time: string) => `${time} 접수`,
  firstLaneFrom: (time: string) => `첫 레인 ${time} 기준`,
});

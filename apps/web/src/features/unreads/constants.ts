/** 「새 글」 화면 수치 정본(UI_STATES §2-17-6, BRIEF ★). */
/** 그룹당 화면에 보이는 안 읽은 원문 수. */
export const UNREADS_GROUP_LIMIT = 20;
/** 한 번에 그룹으로 펼치는 대화 수(넘으면 「대화 n개 더」). */
export const UNREADS_CONVERSATION_PAGE = 30;
/** 그룹 요청 동시 상한. */
export const UNREADS_CONCURRENCY = 4;
/** 한 그룹 요청이 큐 자리 하나 안에서 이어서 조회하는 페이지 상한(tombstone·내 글만 있는 페이지, Codex r1 P2-3 ★). 넘으면 「대화에서 n건 더 보기」. */
export const UNREADS_MAX_PAGES = 3;

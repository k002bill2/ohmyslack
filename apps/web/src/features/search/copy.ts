import { SEARCH_QUERY_MAX, SEARCH_TOTAL_CAP } from '../../../../../packages/shared/src/search.js';

const n = (v: number): string => v.toLocaleString('ko-KR');

/** CMP-44 메시지 검색 문구 — COPY_GAPS §26 G-225–G-251 키 그대로. 수치는 상수에서 넣는다. */
export const SEARCH_COPY = Object.freeze({
  /** G-225 */
  inputLabel: '메시지와 대화 검색',
  placeholder: '검색',
  openButton: '검색',
  /** G-226 */
  showResults: (q: string): string => `다음에 대한 결과 표시: ${q}`,
  enterHint: 'Enter',
  suggestionsGroup: '대화',
  listboxLabel: '검색 제안',
  channelKind: '채널',
  dmKind: 'DM',
  /** G-227(`SEARCH_QUERY_MAX`) */
  tooLong: (max: number = SEARCH_QUERY_MAX): string => `검색어가 너무 깁니다. ${n(max)}자 이하로 줄여 주세요`,
  /** G-228 */
  title: (q: string): string => `「${q}」 검색 결과`,
  titleIdle: '검색',
  /** G-229 */
  count: (total: number): string => `${n(total)}건`,
  countCapped: (cap: number = SEARCH_TOTAL_CAP): string => `${n(cap)}건 이상`,
  announce: (total: number): string => `검색 결과 ${n(total)}건`,
  announceCapped: (cap: number = SEARCH_TOTAL_CAP): string => `검색 결과 ${n(cap)}건 이상`,
  announceNone: '검색 결과 없음',
  /** G-230 */
  sortLabel: '정렬',
  sortRelevance: '관련도순',
  sortNewest: '최신순',
  /** G-231 */
  unknownConversation: '알 수 없는 대화',
  ellipsis: '…',
  /** G-232 */
  more: '더 보기',
  moreFailed: (cause: string): string => `더 불러오지 못했습니다. ${cause}`,
  cursorExpired: '검색을 다시 실행해 주세요',
  rerun: '다시 검색',
  /** G-233 */
  idleTitle: '검색어를 입력하세요',
  /** G-237(page-spec — 옛 G-233 idleBody 대체) */
  idleBody: '위 검색 칸에 낱말을 넣고 Enter를 누르면 여기에 결과가 나옵니다',
  focusInput: '검색 칸으로 이동',
  /** G-234 */
  emptyTitle: (q: string): string => `「${q}」 검색 결과가 없습니다`,
  emptyBody: '참여 중인 대화의 메시지만 찾습니다. 낱말을 줄이거나 다른 낱말로 찾아 보세요',
  /** G-235 */
  invalid: '이 검색어로는 찾을 수 없습니다. 검색어를 고쳐 다시 검색해 주세요',
  rateLimited: (s: number): string => `검색 요청이 너무 많습니다. ${n(s)}초 뒤에 다시 시도해 주세요`,
  rateLimitedNoWait: '검색 요청이 너무 많습니다. 잠시 뒤에 다시 시도해 주세요',
  failed: (cause: string): string => `검색하지 못했습니다. ${cause}`,
  contract: '검색 결과를 표시하지 못했습니다. 다시 시도해 주세요',
  /** G-236 단축키 안내 `Ctrl/⌘+K` 줄 */
  shortcut: '메시지 검색 열기',
  /** G-245 */
  filterGroup: '필터',
  filterConversation: '대화',
  filterAuthor: '작성자',
  filterDate: '날짜',
  chipActive: (label: string, value: string): string => `${label}: ${value}`,
  chipRemove: (label: string): string => `${label} 필터 해제`,
  clearAll: '필터 모두 지우기',
  /** G-246 */
  pickConversation: '대화로 좁히기',
  pickAuthor: '작성자로 좁히기',
  pickDate: '날짜로 좁히기',
  findConversation: '대화 이름 찾기',
  findPerson: '이름 찾기',
  anyConversation: '모든 대화',
  anyAuthor: '모든 작성자',
  me: (name: string): string => `나 (${name})`,
  noConversation: '일치하는 대화가 없습니다',
  noPerson: '일치하는 사람이 없습니다',
  listFailed: '목록을 불러오지 못했습니다',
  /** G-247 */
  today: '오늘',
  last7: '최근 7일',
  last30: '최근 30일',
  custom: '직접 지정',
  startDate: '시작일',
  endDate: '종료일',
  apply: '적용',
  rangeLabel: (a: string, b: string): string => `${a}–${b}`,
  fromLabel: (a: string): string => `${a}부터`,
  untilLabel: (b: string): string => `${b}까지`,
  dateRequired: '날짜를 하나 이상 고르세요',
  dateOrder: '시작일이 종료일보다 늦습니다',
  /** G-248 */
  filteredEmptyBody: (filters: string): string => `적용한 필터(${filters}) 안에서는 찾지 못했습니다. 필터를 지우면 참여 중인 모든 대화에서 다시 찾습니다`,
  clearFilters: '필터 지우기',
  /** G-249 */
  invalidFilter: '필터 값을 처리하지 못했습니다. 필터를 지우고 다시 검색해 주세요',
  /** G-250 */
  announceFiltered: (total: number): string => `필터 적용 검색 결과 ${n(total)}건`,
  announceFilteredCapped: (cap: number = SEARCH_TOTAL_CAP): string => `필터 적용 검색 결과 ${n(cap)}건 이상`,
  announceFilteredNone: '필터 적용 검색 결과 없음',
  /** G-251 */
  recentGroup: '최근 검색',
  recentOption: (q: string): string => `최근 검색: ${q}`,
  recentRemove: '최근 검색에서 삭제',
  recentDeleteHint: 'Delete 키로 삭제',
});

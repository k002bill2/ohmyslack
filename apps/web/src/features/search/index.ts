/** search 기능 공개 API(DEV_DESIGN §2-2 B8, UI_STATES §2-23-13). */
export { SEARCH_COPY } from './copy.js';
export { SearchBox, matchSpaces, SEARCH_SUGGESTIONS_MAX, type SearchBoxProps } from './SearchBox.js';
export { SearchResults, type SearchPageInputProps, type SearchResultsProps } from './SearchResults.js';
export { createSearchSession, viewOf, initialSearchState, type SearchSession, type SearchState, type SearchView } from './session.js';
export { snippet, splitByMatches, SEARCH_SNIPPET_LEAD } from './snippet.js';
export { searchHitHref } from './SearchHitItem.js';
export { EMPTY_SEARCH_FILTERS, resolveSearchFilters, SEARCH_RECENT_MAX, type SearchFilters, type SearchDateFilter } from './filters.js';

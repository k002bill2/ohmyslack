/** search 모듈 공개 API(B1: 모듈 밖은 repo를 직접 import하지 않는다). */
export { createPgSearchStore } from './repo.js';
export { createSearchService, type SearchService } from './service.js';
export { registerSearchRoutes } from './routes.js';
export type { SearchStore } from './store.js';

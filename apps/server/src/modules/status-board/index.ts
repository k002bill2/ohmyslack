/** status-board 모듈 공개 API(B1: 모듈 밖은 repo를 직접 import하지 않는다). 정본: TRD §2·§3·§4·§5, PRD FR-BOT-12, ADR-008. */
export { createPgStatusBoardStore } from './repo.js';
export { createStatusBoardEvents, type StatusBoardChanged, type StatusBoardEvents } from './events.js';
export { createStatusBoardService, type StatusBoardService } from './service.js';
export { registerBotStatusBoardRoutes, registerStatusBoardRoutes } from './routes.js';
export { statusBoardContentKey } from './normalize.js';
export type { StatusBoardStore } from './store.js';

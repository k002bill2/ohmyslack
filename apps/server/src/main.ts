import { buildApp } from './app.js';
import { listenLoopback, parsePort, resolveListenHost } from './bind.js';
import { appPoolConfig, createPool } from './db/pool.js';
import { SchemaNotMigratedError, waitForSchemaMigrated } from './db/schema-check.js';
import {
  createDockerConverter,
  createPgAttachmentsStore,
  loadPreviewConfig,
  PREVIEW_SWEEP_INTERVAL_MS,
  probePreviewAvailable,
  startPreviewSweeper,
  startRetentionTimer,
  sweepPreviewLeftovers,
} from './modules/attachments/index.js';
import { createPgAuthStore } from './modules/auth/index.js';
import { buildBotApp, createBotEvents, createBotService, listenBot, resolveBotPort } from './modules/bots/index.js';
import { createPgConversationsStore } from './modules/conversations/index.js';
import { createPgMembersStore } from './modules/members/index.js';
import { createPgMessagesStore, createReminderScheduler, startReminderTimer } from './modules/messages/index.js';
import { createOpsLogger } from './modules/ops/logger.js';
import { createMetricsRecorder, startMetricRetention } from './modules/ops/metrics.js';
import { createPgMetricsStore } from './modules/ops/metrics-store.js';
import { createPgPushStore, loadPushConfig } from './modules/push/index.js';
import { createPgSearchStore } from './modules/search/index.js';
import { createPgStatusBoardStore } from './modules/status-board/index.js';
import { loadSttConfig, sweepSttTempDirs } from './modules/stt/index.js';
import { createPgSyncStore } from './modules/sync/index.js';
import { resolveWebDistDir } from './static/index.js';
import { REMINDER_SCAN_INTERVAL_MS } from './shared.js';

/** 프로세스 진입점. 바인드 검사는 리스너를 열기 전에 수행한다(NC-05). */
function required(name: string): string {
  const value = process.env[name];
  if (value === undefined || value === '') throw new Error(`환경 변수 ${name} 미설정`);
  return value;
}

resolveListenHost(process.env);
const port = parsePort(required('PORT'));
// BOT_PORT가 없으면 봇 리스너를 열지 않는다(기본값 없음, TRD §5-2 3항). PORT와 같으면 기동 거부.
const botPort = resolveBotPort(process.env, port);
// WEB_DIST_DIR(기본: apps/web/dist)이 없으면 정적 서빙 없이 API만 연다.
const webDistDir = resolveWebDistDir(process.env);
const logger = createOpsLogger();
// 'error' 처리기 포함: 유휴 연결이 끊겨도(57P01 등) 프로세스를 유지하고 다음 요청은 새 연결을 쓴다.
// 상한(db/pool.ts): 연결 대기·접속 5초, 서버측 idle_in_transaction 30초, TCP keepalive. 전역 statement_timeout 없음.
const pool = createPool(appPoolConfig({ connectionString: required('DATABASE_URL') }), logger);
// 기동 스키마 확인(S2-SEC3-01, TRD §7): 최신 마이그레이션 미적용이거나 DB에 닿지 못하면 타이머·리스너를 열기 전에 기동 거부(exit ≠ 0).
// DB 연결 계열 오류는 SCHEMA_CHECK_RETRY_WINDOW_MS 동안 재시도(재부팅 기동 순서 흡수, 대기 로그 1줄), 미적용·인증·DB 없음은 즉시 거부.
// 로그 줄은 코드만(B6), 마이그레이션 이름·DB 오류 코드는 오류 문장에만 — 원 DB 오류 문장·비밀 없음.
await waitForSchemaMigrated(pool, { onWait: (code) => logger.log({ event: 'startup_db_wait', error_code: code }) }).catch(async (error: unknown) => {
  logger.log({ event: 'startup_refused', error_code: error instanceof SchemaNotMigratedError ? 'schema_not_migrated' : 'schema_check_failed' });
  await pool.end();
  throw error;
});
const syncStore = createPgSyncStore(pool);
// PUSH_VAPID_KEY_FILE·PUSH_VAPID_SUBJECT 미설정·형식 위반이면 push만 비활성(기동 계속, TRD §6-2).
const pushConfig = loadPushConfig(process.env, logger);
// 로컬 계측(PRD §10): 메모리 합산 → 주기 flush로 metric_daily 일 단위 집계. 마이그레이션 0009 전이면 기록·삭제가 실패해도 코드만 로그하고 요청은 그대로다.
const metricsStore = createPgMetricsStore(pool);
const metrics = createMetricsRecorder({ store: metricsStore, clock: Date.now, onError: (code) => logger.log({ event: 'metric_error', error_code: code }) });
const stopMetricRetention = startMetricRetention(metricsStore, Date.now, () => logger.log({ event: 'metric_retention_error', error_code: 'metric_retention_failed' }));
await sweepSttTempDirs();
// 첨부 미리보기(TRD §6-1-2): 기동 시 가용성 판정(docker 절대 경로 + 고정 digest 이미지). 불가면 미리보기만 503, 기동은 계속 — 이후 캐시 없는 요청이 같은 판정을 다시 부른다.
const previewConfig = loadPreviewConfig(process.env);
// 이전 실행이 남긴 임시 디렉터리·비실행 미리보기 컨테이너(이름 전체 일치, 생성 후 PREVIEW_STALE_DIR_MS 경과분만) 정리 — 기동 시 1회 + 5분 주기
// (shutdown에서 멈춘다). 시간 상한이 있고 실패해도 기동은 계속.
await sweepPreviewLeftovers(previewConfig);
const stopPreviewSweeper = startPreviewSweeper(previewConfig, PREVIEW_SWEEP_INTERVAL_MS);
const probePreview = (): Promise<boolean> => probePreviewAvailable(previewConfig);
const previewAvailable = await probePreview();
const messagesStore = createPgMessagesStore(pool);
const app = buildApp({ allowedOrigin: required('ALLOWED_ORIGIN'), authStore: createPgAuthStore(pool),
  membersStore: createPgMembersStore(pool),
  conversationsStore: createPgConversationsStore(pool),
  messagesStore,
  syncStore,
  attachmentsStore: createPgAttachmentsStore(pool),
  pushStore: createPgPushStore(pool),
  searchStore: createPgSearchStore(pool),
  statusBoardStore: createPgStatusBoardStore(pool),
  push: pushConfig === undefined ? {} : { config: pushConfig },
  logger,
  metrics,
  // 음성 입력(TRD §6-3): 코드 기본값(로컬 whisper.cpp 경로)으로 켜진다. 실행 파일·모델이 없으면 available=false.
  stt: loadSttConfig(process.env),
  preview: { converter: createDockerConverter(previewConfig), enabled: previewConfig.enabled, available: previewAvailable, probe: probePreview, snapshotEnabled: previewConfig.snapshotEnabled },
  ...(webDistDir === undefined ? {} : { webDistDir }),
});
await listenLoopback(app, process.env, port);

const services = app.domainServices;
// 봇 WS는 메인과 같은 이벤트 인스턴스를 구독한다. CLI(별도 프로세스)의 폐기·비활성화는 봇 WS sweep(2초)이 잡는다.
const botEvents = createBotEvents();
const botApp =
  botPort === undefined || services === undefined
    ? undefined
    : buildBotApp({
        bots: createBotService({ pool, events: botEvents }),
        ...services,
        logger,
        metrics,
        realtime: {
          syncStore,
          conversationEvents: app.conversationEvents,
          messageEvents: app.messageEvents,
          readEvents: app.readEvents,
          botEvents,
        },
      });
if (botApp !== undefined && botPort !== undefined) await listenBot(botApp, process.env, botPort);

// 첨부 보존 삭제(TRD §6-1): 미결속 1시간·보존 기한 경과·삭제 메시지의 바이트. 5분 주기, shutdown에서 멈춘다.
const attachmentsService = services?.attachments;
const stopRetention =
  attachmentsService === undefined
    ? undefined
    : startRetentionTimer(attachmentsService, 5 * 60 * 1000, () => logger.log({ event: 'attachment_retention_error', error_code: 'retention_failed' }));

// 나중에 알림 스케줄러(TRD §6-4): 기동 즉시 1회 + 30초 주기, DB가 정본. push가 꺼져 있어도 선점·fired_at 기록은 한다(목록의 「지난 알림」).
const reminderStore = messagesStore.reminders;
const pushService = app.pushService;
const stopReminders =
  reminderStore === undefined
    ? undefined
    : startReminderTimer(
        createReminderScheduler({ store: reminderStore, clock: Date.now, notify: (userId, message) => pushService?.notifyReminder(userId, message) }),
        REMINDER_SCAN_INTERVAL_MS,
        () => logger.log({ event: 'reminder_scan_error', error_code: 'reminder_scan_failed' }),
      );

let closing = false;
async function shutdown(): Promise<void> {
  if (closing) return;
  closing = true;
  stopRetention?.();
  stopPreviewSweeper();
  stopMetricRetention();
  // 순서(TRD §6-4): 스캔 정지·진행 중 스캔 완료 대기 → app.close()(push drain) → pool 종료. 스캔이 drain 뒤에 발송 작업을 더하지 않게.
  await stopReminders?.();
  await Promise.allSettled([app.close(), botApp?.close()]);
  // 남은 요청이 기록한 증분까지 마지막 flush(상한 METRIC_CLOSE_TIMEOUT_MS) — pool을 닫기 전에.
  await metrics.close();
  await pool.end();
}
// 종료 동작을 "close 후 즉시 exit"로 한정한다 — 남은 타이머가 있어도 프로세스가 매달리지 않게(기존 기본 종료와 같은 결과).
for (const signal of ['SIGTERM', 'SIGINT'] as const) process.once(signal, () => void shutdown().finally(() => process.exit(0)));

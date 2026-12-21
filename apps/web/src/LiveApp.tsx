import { useCallback, useEffect, useRef, useState } from 'react';
import { browserHistory, trustedActivation, withColdEntryPolicy, type RouteHistory } from './app/route.js';
import { createHttpDataSource, type HttpDataSource, type HttpDataSourceDeps } from './data/http-source.js';
import type { FetchLike } from './data/api.js';
import type { SocketLike } from './data/realtime.js';
import { InviteAccept, LoginForm, parseInviteHash, type InviteAcceptRequest, type InviteResult, type LoginResult } from './features/auth';
import { useFileDropGuard } from './features/conversation';
import { AppShell, isColdEntry } from './features/layout';
import { resetPushMemory } from './features/pwa';
import { createSessionBus, type SessionBus } from './features/sync';
import { INVITE_COPY, LOGIN_PATH } from './ui/copy.js';

type Phase =
  | { readonly kind: 'invite' }
  | { readonly kind: 'checking' }
  | { readonly kind: 'signed-out'; readonly sessionEnded: boolean }
  | { readonly kind: 'signed-in'; readonly source: HttpDataSource };

export interface LiveAppProps {
  readonly fetch: FetchLike;
  /** 데이터 소스 생성(테스트에서 가짜 WebSocket 주입). fetch·session은 LiveApp이 채운다. */
  readonly createSource: (deps: Pick<HttpDataSourceDeps, 'fetch' | 'session'>) => HttpDataSource;
  readonly session?: SessionBus;
  /** 초대 링크 해시 읽기·제거(기본: `location.hash`, `history.replaceState`). 테스트 주입용. */
  readonly readHash?: () => string;
  readonly clearHash?: () => void;
  /** 주소를 바꾼다(기본: `history.replaceState`). G-13 「로그인」 링크로 `/login`에 갈 때 쓴다. */
  readonly replacePath?: (path: string) => void;
  /** 화면 경로(`/c/:id` push·복원·뒤로가기). 기본 `browserHistory`. 테스트는 `createMemoryHistory`. */
  readonly history?: RouteHistory;
}

/**
 * 표시 이름 입력 라벨(G-07). 서버 계약(`inviteAcceptRequestSchema`)이 `display_name`을 필수로 요구하므로
 * 운영 루트는 입력을 렌더한다(Codex r2 P1 배선).
 */
const DISPLAY_NAME_LABEL = INVITE_COPY.displayNameLabel;

/** 서버 오류 본문 `{ error: { code } }`의 code. 본문이 없거나 형식이 다르면 undefined. */
async function errorCode(res: Response): Promise<string | undefined> {
  try {
    const body: unknown = await res.json();
    const code = (body as { error?: { code?: unknown } } | null)?.error?.code;
    return typeof code === 'string' ? code : undefined;
  } catch {
    return undefined;
  }
}

const browserReadHash = () => location.hash;
const browserClearHash = () => history.replaceState(null, '', location.pathname + location.search);
const browserReplacePath = (path: string) => history.replaceState(null, '', path);
/** 기본 히스토리: 모듈 로드 시 최초 주소(문서 1 또는 콜드 표식 문서 2)로 콜드 창 기록 정책을 고정한다(UI_STATES §3-3 T7). */
const defaultHistory = withColdEntryPolicy(browserHistory, {
  cold: isColdEntry(location.pathname, location.search),
  activation: trustedActivation(window),
  startLength: window.history.length,
});

/**
 * 운영 앱 루트(W-10c): 세션 확인 → 로그인(CMP-19) → HttpDataSource(REST + WS).
 * 세션 종료(401·로그아웃)면 DataSource를 버리고 로그인으로 돌아간다 — 401이면 「세션이 종료되었습니다」(S11).
 * 첫 진입의 세션 확인은 DataSource의 복귀 절차(`GET /api/me`)가 겸한다: 401이면 세션 종료 신호로 로그인 화면.
 */
export function LiveApp({
  fetch,
  createSource,
  session: injected,
  readHash = browserReadHash,
  clearHash = browserClearHash,
  replacePath = browserReplacePath,
  history = defaultHistory,
}: LiveAppProps) {
  const [session] = useState(() => injected ?? createSessionBus());
  // 로그인·초대 화면 포함 앱 전체에서 작성기 밖 파일 드롭으로 브라우저가 이동하지 않게(composer-dnd 사양 5).
  useFileDropGuard();
  // 초대 링크(`#t=<token>`)면 세션 확인 없이 수락 폼부터 — 토큰 자체는 InviteAccept 메모리에만 둔다(D §4-2).
  const [invited] = useState(() => parseInviteHash(readHash()) !== null);
  const [phase, setPhase] = useState<Phase>(() => (invited ? { kind: 'invite' } : { kind: 'checking' }));
  /** 한 번이라도 연결됐던 세션인가 — 첫 진입의 401(세션 없음)에는 「세션이 종료되었습니다」를 띄우지 않는다. */
  const hadSession = useRef(false);

  const connect = useCallback(() => {
    const source = createSource({ fetch, session });
    setPhase({ kind: 'signed-in', source });
    // 「연결됐던 세션」은 어느 복귀 절차든 연결됨에 닿으면 확정한다. start()의 결과만 보면 첫 복귀 도중
    // 전경 복귀·online 등으로 새 복귀 절차가 시작될 때 start()가 false로 끝나 원격 로그아웃 안내가 빠진다(QA r2 D2).
    const unwatch = source.subscribe(() => {
      if (source.getSnapshot().connection !== 'connected') return;
      hadSession.current = true;
      unwatch();
    });
    void source.start();
    return source;
  }, [createSource, fetch, session]);

  useEffect(
    () =>
      session.onEnd((reason) => {
        setPhase({ kind: 'signed-out', sessionEnded: reason === 'unauthorized' && hadSession.current });
        hadSession.current = false;
        // 알림 구독 id는 세션 단위 메모리다(B7) — 다음 로그인 사용자에게 넘기지 않는다(W-23b).
        resetPushMemory();
        // 로그아웃·401 → 로그인 화면 주소(D §4-2 `/login`). 이전 대화 경로를 남기지 않는다.
        replacePath(LOGIN_PATH);
      }),
    [session, replacePath],
  );

  // 첫 연결 소스는 만든 effect가 직접 정리한다 — StrictMode 이중 실행에서 버려진 소스의 WS·리스너가 남지 않는다(Codex r1 P2).
  useEffect(() => {
    if (invited) return undefined;
    const source = connect();
    return () => source.stop();
  }, [connect, invited]);

  useEffect(() => {
    if (phase.kind !== 'signed-in') return undefined;
    return () => phase.source.stop();
  }, [phase]);

  const login = useCallback(
    async (email: string, password: string): Promise<LoginResult> => {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      return res.ok ? { ok: true } : { ok: false, status: res.status };
    },
    [fetch],
  );

  // 서버는 수락 성공 시 세션 쿠키를 심는다(201) — 이어서 connect()가 복귀 절차를 시작한다.
  const accept = useCallback(
    async (req: InviteAcceptRequest): Promise<InviteResult> => {
      const res = await fetch('/api/invites/accept', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify(req),
      });
      if (res.ok) return { ok: true };
      const code = await errorCode(res);
      return code === undefined ? { ok: false, status: res.status } : { ok: false, status: res.status, code };
    },
    [fetch],
  );

  // G-13: 「로그인」 링크 — 새로 고침 없이 로그인 화면으로(주소는 `/login`).
  const goLogin = () => {
    replacePath(LOGIN_PATH);
    setPhase({ kind: 'signed-out', sessionEnded: false });
  };

  if (phase.kind === 'signed-in') return <AppShell dataSource={phase.source} history={history} />;
  if (phase.kind === 'invite') {
    return (
      <InviteAccept
        readHash={readHash}
        clearHash={clearHash}
        onAccept={accept}
        onSuccess={connect}
        displayNameLabel={DISPLAY_NAME_LABEL}
        onGoLogin={goLogin}
      />
    );
  }
  if (phase.kind === 'checking') return null;
  return <LoginForm sessionEnded={phase.sessionEnded} onLogin={login} onSuccess={connect} />;
}

/** 브라우저 기본 배선: same-origin `/api/ws`, 문서 가시성·온라인 이벤트. */
export function browserSource(deps: Pick<HttpDataSourceDeps, 'fetch' | 'session'>): HttpDataSource {
  const scheme = location.protocol === 'https:' ? 'wss:' : 'ws:';
  return createHttpDataSource({
    ...deps,
    wsUrl: `${scheme}//${location.host}/api/ws`,
    // 핸들러는 쓰기 전용(클라이언트가 대입만 한다) — DOM 이벤트 타입과의 매개변수 변성 차이만 맞춘다.
    createSocket: (url) => new WebSocket(url) as unknown as SocketLike,
    lifecycle: { doc: document, win: window },
  });
}

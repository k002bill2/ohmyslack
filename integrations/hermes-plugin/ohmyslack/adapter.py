"""ohmyslack 플랫폼 어댑터 (W-20, ADR-001 §3-c·d·e·f·h·j, TRD R3.3 §5-2).

인바운드: `message.created`만. 자기 echo·owner 외 작성자·중복 id는 버린다(owner 판정은 `author_id`만,
TRD §5-2-8). `created_at`이 15분을 넘은 지시는 실행하지 않고 대화별 안내 1건(ADR D-7).
세션: 최상위 → `thread_id = message.id`, 답글 → `thread_id = thread_root_id`(ADR §3-d).
`/approve`·`/deny` 등 텍스트는 해석하지 않고 그대로 Hermes에 넘긴다(D-5).
채널(BOT_CHANNEL_SPEC §5): `/me.conversations`의 종류로 dm/channel을 구분하고 모르는 대화는 무시한다. 채널은
owner 글 중 서버 `mention_user_ids`에 봇이 있는 것과, 봇 스레드의 owner 비멘션 답글(§10 Q5 변경 2026-11-13)만 받고,
본문 맨 앞 `@<봇 표시 이름>` 1개를 지운다.
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
import random
import re
import stat
import threading
import time
import uuid
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path
from typing import Any, Callable, Optional

import aiohttp

from gateway.config import Platform, PlatformConfig
from gateway.platforms._shared import extra_or_secret, get_scoped_secret
from gateway.platforms.base import BasePlatformAdapter, SendResult
from gateway.platforms.event import MessageEvent, MessageType
from gateway.platforms.helpers import MessageDeduplicator

from .client import (ATTACHMENT_MAX_BYTES, Attempt, BotApiError, BotAuthError, BotClient, CursorExpired, new_session,
                     validate_bot_url)
from .cursor import CursorState, CursorStore, RECENT_IDS_MAX

logger = logging.getLogger(__name__)

PLATFORM_NAME = "ohmyslack"
TOKEN_ENV = "OHMYSLACK_BOT_TOKEN"
URL_ENV = "OHMYSLACK_BOT_URL"
PORT_ENV = "OHMYSLACK_BOT_PORT"
# 최상위 게시 허용 채널(BOT_CHANNEL_SPEC §5-5·§5-6 예외, 2026-11-19): 쉼표 구분 conversation id. 미설정이면 기존 동작.
POST_CHANNELS_ENV = "OHMYSLACK_POST_CHANNELS"
BACKLOG_LIMIT_SECONDS = 15 * 60
SNAPSHOT_MAX_PAGES = 50
BACKOFF_START, BACKOFF_CAP = 2.0, 60.0
BACKLOG_NOTICE = "오프라인 동안 받은 {n}건은 처리하지 않았습니다"
ATTACHMENT_FALLBACK = "(첨부 전송은 아직 지원하지 않습니다)"
ATTACHMENT_READ_UNAVAILABLE = "첨부 파일을 읽을 수 없습니다. 잠시 후 다시 시도해 주세요."  # 읽기 슬롯 없음
# 허용목록(shared/attachments.ts ATTACHMENT_MIMES, ADR-001 §3-g): 확장자 → MIME. 서버가 매직 바이트로 다시 판정한다.
VOICE_TYPES = {".mp3": "audio/mpeg"}
IMAGE_TYPES = {".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp"}
INBOUND_IMAGE_EXT = {"image/png": ".png", "image/jpeg": ".jpg", "image/webp": ".webp"}
ATTACHMENTS_PER_MESSAGE_MAX = 4  # shared/attachments.ts
# 수신 문서·텍스트(shared/attachments.ts ATTACHMENT_FILE_MIMES = ATTACHMENT_DOC_MIMES + ATTACHMENT_TEXT_MIMES, 값 복제):
# MIME → 파일명이 없을 때 쓸 기본 확장자(stem은 shared ATTACHMENT_FILENAME_FALLBACK_STEM "document").
# text/plain 확장자(.py 등)는 MIME이 같아 표에 없다 — 서버 파일명을 그대로 써서 확장자가 보존된다.
# HTML·JSON·XML·YAML은 바이트 그대로 Hermes 문서 캐시에 둔다(어댑터는 렌더·파싱·실행하지 않는다).
INBOUND_DOC_DEFAULT_EXT = {
    "application/pdf": ".pdf",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document": ".docx",
    "application/vnd.ms-word.document.macroEnabled.12": ".docm",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": ".xlsx",
    "application/vnd.ms-excel.sheet.macroEnabled.12": ".xlsm",
    "application/vnd.openxmlformats-officedocument.presentationml.presentation": ".pptx",
    "application/vnd.ms-powerpoint.presentation.macroEnabled.12": ".pptm",
    "application/hwp+zip": ".hwpx",
    "application/x-hwp": ".hwp",
    "application/msword": ".doc",
    "application/vnd.ms-excel": ".xls",
    "application/vnd.ms-powerpoint": ".ppt",
    "text/plain": ".txt",
    "text/markdown": ".md",
    "text/csv": ".csv",
    "text/html": ".html",
    "application/json": ".json",
    "application/xml": ".xml",
    "application/yaml": ".yaml",
}
INBOUND_DOC_MIMES = frozenset(INBOUND_DOC_DEFAULT_EXT)
INBOUND_DOC_FALLBACK_STEM = "document"  # shared/attachments.ts ATTACHMENT_FILENAME_FALLBACK_STEM
ATTACHMENT_DOC_MAX_BYTES = 25 * 1024 * 1024  # shared/attachments.ts ATTACHMENT_DOC_MAX_BYTES (문서·텍스트 파일당)
# Hermes 문서 캐시 이름 상한(UTF-8 바이트, oms-doc-inbound-fix1 P2-1): 서버는 파일명을 255바이트까지 허용하지만
# Hermes는 `doc_<12hex>_` 17바이트 접두를 붙여(자르기 없음) NAME_MAX 255를 넘으면 ENAMETOOLONG으로 문서가 빠진다.
# 17바이트 접두 + 여유를 두고 200바이트로 자른다. 확장자는 마지막 `.` 이후 이 길이 이하일 때만 보존한다.
INBOUND_DOC_FILENAME_MAX_BYTES = 200
INBOUND_DOC_EXT_MAX_BYTES = 16
# 파일 읽기 스레드 프로세스 전체 상한(설계 r4 §Q2 S1): 정상 호출 1건(첨부 ≤ 4)은 슬롯 부족 없이 돈다.
READ_SLOTS = ATTACHMENTS_PER_MESSAGE_MAX
_READ_SLOTS = threading.BoundedSemaphore(READ_SLOTS)
SYNC_OPS = frozenset({"create", "edit", "delete"})  # shared/sync.ts SYNC_CHANGE_OPS
CHAT_KINDS = frozenset({"dm", "channel"})  # shared/bots.ts botMeSchema conversations[].kind
# 봇 스레드 이어받기(BOT_CHANNEL_SPEC §10 Q5 변경 2026-11-13): 기억하는 루트 수는 dedupe 기록 상한과 같은 크기로 둔다.
BOT_THREADS_MAX = RECENT_IDS_MAX
# 음성·오류 조회 결과 캐시 수명: 같은 루트의 연속 답글이 매번 조회하지 않게 하되, 일시 오류가 오래 굳지 않을 만큼 짧게.
NOT_BOT_THREAD_TTL_SECONDS = 60.0
# 루트 조회 상한: 수신 루프를 오래 붙잡지 않도록 세션 기본(30초)보다 짧게. 넘기면 거부(fail-closed).
ROOT_LOOKUP_TIMEOUT_SECONDS = 5.0
# #52: live 경로는 본문 `send` 직후 첨부를 caption·루트 없이 따로 부른다 → 이 창 안의 유일한 최상위 본문 스레드로 붙인다.
MEDIA_FOLLOW_WINDOW_SECONDS = 60.0
WS_CLOSE_TOKEN_INVALID = 1008  # 토큰 폐기·봇 비활성화·회전(token_revoked·session_ended) — 재연결하지 않는다


def backoff_delay(attempt: int, rand: Callable[[], float] = random.random) -> float:
    """2→4→…→60초 지수 백오프 + 최대 10% 지터."""
    exponent = min(max(0, attempt), 6)  # 2*2**5=64 ≥ 상한 — 큰 지수 계산(OverflowError) 방지
    base = min(BACKOFF_CAP, BACKOFF_START * (2 ** exponent))
    return base + base * 0.1 * rand()


def _epoch(iso: Any) -> Optional[float]:
    try:
        return datetime.fromisoformat(str(iso).replace("Z", "+00:00")).timestamp()
    except (TypeError, ValueError):
        return None


AttachmentRead = tuple[Optional[tuple[bytes, str, str]], str]


def read_attachment_file(path: Any, allowed: dict[str, str],
                         declared_mime: Optional[str] = None) -> AttachmentRead:
    """Hermes가 넘긴 경로를 첨부로 읽는다 → ((바이트, MIME, 파일명) | None, 거절 사유).

    사유(warnings enum): 성공 "", 없는 파일 `not_found`, 상한 초과 `too_large`, 그 외(형식·링크·비정규·빈 파일) `rejected`.
    (`_read_off_loop`가 읽기 슬롯을 못 얻으면 `read_unavailable` — 이 함수는 부르지 않는다.)
    심볼릭 링크는 따라가지 않고(O_NOFOLLOW), 연 fd를 fstat해 정규 파일·크기를 확인한 뒤 상한+1바이트까지만 읽는다
    (검사와 읽기 사이 파일 교체·성장도 막는다). 사유도 같은 fd의 fstat으로 정한다 — 경로를 다시 조회(lstat)하지 않는다.
    base `validate_media_delivery_path`를 거치지 않는 호출 경로의 이중 방어. 파일 시스템 호출이 있으므로
    루프 스레드에서 부르지 않는다(`_read_off_loop`).
    """
    try:
        name = os.path.basename(os.fspath(path))
    except TypeError:
        return None, "rejected"
    mime = allowed.get(os.path.splitext(name)[1].lower())
    if mime is None or (declared_mime and declared_mime.lower() != mime):
        return None, "rejected"
    try:
        fd = os.open(path, os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0))
    except FileNotFoundError:
        return None, "not_found"
    except (OSError, ValueError):
        return None, "rejected"
    try:
        info = os.fstat(fd)
        if stat.S_ISREG(info.st_mode) and info.st_size > ATTACHMENT_MAX_BYTES:
            return None, "too_large"
        if not stat.S_ISREG(info.st_mode) or info.st_size == 0:
            return None, "rejected"
        chunks: list[bytes] = []
        remaining = ATTACHMENT_MAX_BYTES + 1
        while remaining > 0:
            chunk = os.read(fd, min(remaining, 1024 * 1024))
            if not chunk:
                break
            chunks.append(chunk)
            remaining -= len(chunk)
        data = b"".join(chunks)
    except OSError:
        return None, "rejected"
    finally:
        os.close(fd)
    if len(data) > ATTACHMENT_MAX_BYTES:
        return None, "too_large"
    if not data:
        return None, "rejected"
    return (data, mime, name), ""


async def _read_off_loop(path: Any, allowed: dict[str, str], declared_mime: Optional[str] = None) -> AttachmentRead:
    """`read_attachment_file`을 daemon 스레드 1개에서 실행하고 결과를 기다린다(루프 스레드 파일 시스템 호출 0).

    기본 executor(`asyncio.to_thread`)를 쓰지 않는다: `asyncio.run` 종료가 executor 스레드를 기한 없이 join하므로
    멈춘 파일 시스템 읽기가 Hermes cron 반환을 붙잡는다. daemon 스레드는 join 대상이 아니다 — 멈춘 스레드는 남지만
    프로세스 전체 `_READ_SLOTS`(READ_SLOTS개) 비차단 획득으로 상한이 있다(설계 r4 §Q2 S1). 슬롯이 없으면 스레드를
    만들지 않고 `read_unavailable`. 소유권: `start()` 전 = 호출자(실패하면 여기서 반환), 뒤 = worker(읽기 완료·예외 직후
    `finally`에서 정확히 한 번 반환한 뒤에만 루프에 통지) — 호출자가 기다리기를 포기(취소·timeout)해도 반환하지 않고 결과만 버려진다.
    """
    slots = _READ_SLOTS  # 획득한 객체를 그대로 반환한다(호출 시점의 모듈 전역)
    if not slots.acquire(blocking=False):
        logger.warning("ohmyslack: attachment read_unavailable")
        return None, "read_unavailable"
    loop = asyncio.get_running_loop()
    fut: asyncio.Future = loop.create_future()

    def deliver(result: AttachmentRead) -> None:
        if not fut.done():  # 취소된 future에 set_result하면 InvalidStateError
            fut.set_result(result)

    def run() -> None:
        # 순서: 실제 읽기 완료/예외 → 슬롯 반환(정확히 1회) → 루프 통지. 통지를 먼저 하면 결과를 받은 호출자의
        # 다음 읽기가 아직 반환 전인 슬롯 때문에 `read_unavailable`이 된다(Codex 단계 4·5 1차 P2).
        try:
            try:
                result = read_attachment_file(path, allowed, declared_mime)
            except Exception:  # 예상 밖 예외에도 future가 영원히 미결로 남지 않게
                result = (None, "rejected")
        finally:
            slots.release()
        if loop.is_closed():
            return
        try:
            loop.call_soon_threadsafe(deliver, result)
        except RuntimeError:  # is_closed 확인 뒤 닫힌 경쟁
            pass

    try:
        threading.Thread(target=run, name="ohmyslack-attachment-read", daemon=True).start()
    except Exception:  # 생성·시작 실패(`can't start new thread` 등) — 아직 호출자 소유
        slots.release()
        logger.warning("ohmyslack: attachment read_unavailable")
        return None, "read_unavailable"
    return await fut


def strip_mention_token(body: str, display_name: str) -> str:
    """본문 맨 앞 `@<봇 표시 이름>` 토큰 1개만 지우고 앞뒤 공백을 다듬는다(BOT_CHANNEL_SPEC §5-3).

    경계는 웹 멘션 규칙과 같다: 이름 뒤가 문자·숫자·`_`이면 멘션이 아니다(`@Jarvis님`은 그대로).
    """
    text = (body or "").strip()
    if not display_name:
        return text
    match = re.match(rf"@{re.escape(display_name)}(?!\w)", text)
    return text[match.end():].strip() if match else text


def _fit_doc_filename(name: str) -> str:
    """문서 캐시 이름을 UTF-8 `INBOUND_DOC_FILENAME_MAX_BYTES` 이하로 맞춘다(P2-1). 짧으면 그대로.

    확장자 = 마지막 `.` 이후(첫 글자 `.`은 확장자로 보지 않음), UTF-8 `INBOUND_DOC_EXT_MAX_BYTES` 이하일 때만 보존.
    stem은 바이트 단위로 자른 뒤 잘린 다중 바이트 문자를 버려(문자 경계 유지) 끝 공백·점을 정리하고, 비면 `document`.
    """
    if len(name.encode("utf-8", "ignore")) <= INBOUND_DOC_FILENAME_MAX_BYTES:
        return name
    dot = name.rfind(".")
    ext = name[dot:] if dot > 0 else ""
    if len(ext.encode("utf-8", "ignore")) > INBOUND_DOC_EXT_MAX_BYTES:
        ext = ""
    stem = name[:len(name) - len(ext)]
    budget = INBOUND_DOC_FILENAME_MAX_BYTES - len(ext.encode("utf-8", "ignore"))
    stem = stem.encode("utf-8", "ignore")[:budget].decode("utf-8", "ignore").rstrip(" .")
    return (stem or INBOUND_DOC_FALLBACK_STEM) + ext


def _is_uuid(value: Any) -> bool:
    try:
        uuid.UUID(str(value))
    except ValueError:
        return False
    return True


def default_cursor_path() -> Path:
    from hermes_constants import get_hermes_home
    return Path(get_hermes_home()) / "ohmyslack" / "cursor.json"


def resolve_bot_url(extra: Optional[dict]) -> str:
    """`OHMYSLACK_BOT_URL` → 없으면 `http://127.0.0.1:<OHMYSLACK_BOT_PORT>`. 루프백 외는 ValueError."""
    url = str(extra_or_secret(extra, "url", URL_ENV, "") or "").strip()
    if not url:
        port = str(extra_or_secret(extra, "port", PORT_ENV, "") or "").strip()
        if not port:
            raise ValueError("set OHMYSLACK_BOT_URL or OHMYSLACK_BOT_PORT")
        url = f"http://127.0.0.1:{port}"
    return validate_bot_url(url)


def post_channels() -> frozenset[str]:
    """`OHMYSLACK_POST_CHANNELS`를 읽는다. 공백·빈 항목은 무시, UUID 아닌 항목은 버리고 개수만 경고(값 미기록).

    allowlist는 필요조건일 뿐이다 — 실제 허용은 `/me`에서 kind=="channel"로 확인된 대화에 한한다(F-3).
    """
    raw = get_scoped_secret(POST_CHANNELS_ENV, "") or ""
    items = [x.strip() for x in str(raw).split(",") if x.strip()]
    valid = [str(uuid.UUID(x)) for x in items if _is_uuid(x)]  # 표준형(소문자·하이픈)으로 맞춰 /me id와 비교
    if len(valid) != len(items):
        logger.warning("ohmyslack: ignored %d malformed %s entries", len(items) - len(valid), POST_CHANNELS_ENV)
    return frozenset(valid)


class OhmySlackAdapter(BasePlatformAdapter):
    MAX_MESSAGE_LENGTH = 4000
    # `send`가 `truncate_message`로 직접 나눠 게시하므로, cron 라우터(gateway/delivery.py `_cap_oversized_output`)가
    # 4,000자 초과 출력을 「truncated, full output saved to …」 표지로 자르지 않고 전문을 넘기게 한다(base 공개 속성).
    splits_long_messages = True

    def __init__(self, config: PlatformConfig, *, session_factory: Callable[[], aiohttp.ClientSession] = new_session,
                 sleep=asyncio.sleep, clock: Callable[[], float] = time.time,
                 rand: Callable[[], float] = random.random, cursor_path: Optional[Path] = None,
                 window_clock: Callable[[], float] = time.monotonic):
        super().__init__(config, Platform(PLATFORM_NAME))
        extra = getattr(config, "extra", None) or {}
        self._token: str = (getattr(config, "token", None) or get_scoped_secret(TOKEN_ENV, "") or "").strip()
        self._config_error: Optional[str] = None if self._token else "OHMYSLACK_BOT_TOKEN is not set"
        try:
            self._base_url = resolve_bot_url(extra)
        except ValueError as exc:
            self._base_url, self._config_error = "", str(exc)
        self._session_factory, self._sleep, self._clock, self._rand = session_factory, sleep, clock, rand
        # #57: 따라붙기 창(#52) 판정은 단조 시계(`_window_clock`)와 벽시계(`_clock`) 경과가 **둘 다** 60초 안이어야
        # 창 안이다. 벽시계 역행(경과 음수)이면 단조 경과만 본다 — 역행 시 오래된 기록이 남지 않게(#57).
        # macOS 단조 시계(mach_absolute_time)는 잠자기 동안 멈추므로 벽시계 경과로 잠자기를 보정한다(#57 fix1, QA P3-1).
        # 백로그 15분·커서 saved_at·NOT_BOT_THREAD TTL 등 다른 시간 판정은 벽시계(`_clock`)만 그대로 쓴다.
        self._window_clock = window_clock
        self._cursor = CursorStore(cursor_path or default_cursor_path())
        self._dedup = MessageDeduplicator(max_size=5000, ttl_seconds=7 * 24 * 3600)
        self._session: Optional[aiohttp.ClientSession] = None
        self._client: Optional[BotClient] = None
        self._reader_task: Optional[asyncio.Task] = None
        self._stopping = False
        self._me_id = self._owner_id = ""
        self._conversation_ids: tuple[str, ...] = ()
        self._kinds: dict[str, str] = {}  # conversation_id → "dm" | "channel" (/me.conversations)
        self._names: dict[str, str] = {}  # conversation_id → 채널 이름 (/me.conversations[].name, 구 서버면 비어 있음)
        self._display_name = ""
        self._post_channels = post_channels()  # 최상위 게시·봇 루트 이어받기 허용 채널(§5-6 예외)
        self._watermark = 0
        self._recent: tuple[str, ...] = ()
        self._root_of: dict[str, str] = {}
        self._backlog: dict[str, int] = {}
        self._bot_threads: dict[str, None] = {}  # 이번 프로세스에서 owner 지시를 넘긴 채널 스레드 루트(삽입 순서 = 오래된 순)
        self._not_bot_threads: dict[str, float] = {}  # 조회 결과 음성·오류인 루트 → 캐시 만료 시각
        # #52: 채널별 최근 최상위 게시 (단조 시각, 첫 조각 id, "text"|"media", 벽시계 시각(#57 fix1)).
        # 창 밖 항목은 기록·조회 때 버린다.
        self._top_posts: dict[str, list[tuple[float, str, str, float]]] = {}
        # #67-1: 채널별 「진행 중」 표지 — 첫 조각 게시 응답을 기다리는 최상위 글 수. 0이 되면 키를 지운다.
        self._top_pending: dict[str, int] = {}

    # ---------- lifecycle ----------
    async def connect(self, *, is_reconnect: bool = False) -> bool:
        if self._config_error:
            self._set_fatal_error("config_invalid", self._config_error, retryable=False)
            return False
        self._stopping = False
        self._session = self._session_factory()
        self._client = BotClient(self._base_url, self._token, self._session, sleep=self._sleep)
        try:
            ws = await self._open()
        except BotAuthError:
            await self._close_session()
            self._set_fatal_error("unauthorized", "ohmyslack bot token rejected (401)", retryable=False)
            return False
        except Exception as exc:  # noqa: BLE001 — 재시도는 게이트웨이 watcher 몫
            logger.warning("ohmyslack: connect failed (%s)", type(exc).__name__)
            await self._close_session()
            return False
        self._mark_connected()
        self._reader_task = asyncio.create_task(self._reader_loop(ws))
        return True

    async def disconnect(self) -> None:
        self._stopping = True
        task, self._reader_task = self._reader_task, None
        if task and task is not asyncio.current_task():
            task.cancel()
            try:
                await task
            except (asyncio.CancelledError, Exception):
                pass
        await self._close_session()
        self._mark_disconnected()

    async def _close_session(self) -> None:
        session, self._session = self._session, None
        if session is not None and not session.closed:
            await session.close()

    async def _open(self) -> aiohttp.ClientWebSocketResponse:
        """me → catch-up(410이면 snapshot) → WS 구독. 실패는 예외로 올린다."""
        assert self._client is not None
        await self._refresh_me()
        state = self._cursor.load()
        if state is not None:
            for mid in state.recent_ids:
                self._dedup.is_duplicate(mid)
            self._recent = state.recent_ids
        try:
            if state is None:
                raise CursorExpired(410, "/sync")
            await self._catch_up(state.change_id)
        except CursorExpired:
            start = await self._snapshot_init(state)
            await self._catch_up(start)
        ws = await self._client.ws_connect()
        for cid in self._conversation_ids:
            await ws.send_json({"type": "conversation.subscribe", "conversation_id": cid,
                                "after_cursor": self._watermark})
        await self._flush_backlog()
        return ws

    async def _refresh_me(self) -> None:
        """`GET /me` → 봇·owner id, 표시 이름, 대화 종류 맵. 대화 종류가 없는 응답(구 서버)은 거부한다(§5-1)."""
        assert self._client is not None
        me = await self._client.get_me()
        me_id = str(me.get("id") or me.get("bot_id") or "")
        owner_id = str(me.get("owner_user_id") or "")
        conversations = me.get("conversations")
        if not me_id or not owner_id or not isinstance(conversations, list):
            raise BotApiError(502, "/me")
        kinds = {str(c["id"]): str(c["kind"]) for c in conversations
                 if isinstance(c, dict) and c.get("id") and c.get("kind") in CHAT_KINDS}
        self._me_id, self._owner_id = me_id, owner_id
        self._display_name = str(me.get("display_name") or "")
        self._kinds = kinds
        self._names = {str(c["id"]): c["name"] for c in conversations
                       if isinstance(c, dict) and str(c.get("id") or "") in kinds
                       and isinstance(c.get("name"), str) and c["name"]}
        self._conversation_ids = tuple(kinds)

    async def _reader_loop(self, ws: aiohttp.ClientWebSocketResponse) -> None:
        attempt = 0
        while not self._stopping:
            try:
                await self._consume(ws)
            except asyncio.CancelledError:
                raise
            except Exception as exc:  # noqa: BLE001
                logger.warning("ohmyslack: websocket dropped (%s)", type(exc).__name__)
            finally:
                await ws.close()
            if ws.close_code == WS_CLOSE_TOKEN_INVALID:
                # 토큰 값·사유 본문은 로그에 싣지 않는다(코드만).
                logger.warning("ohmyslack: websocket closed with code %d (token invalid); not reconnecting",
                               WS_CLOSE_TOKEN_INVALID)
                self._set_fatal_error("unauthorized", "ohmyslack bot token revoked (ws 1008)", retryable=False)
                await self._notify_fatal_error()
                return
            while not self._stopping:
                await self._sleep(backoff_delay(attempt, self._rand))
                attempt += 1
                try:
                    ws = await self._open()
                    attempt = 0
                    break
                except asyncio.CancelledError:
                    raise
                except BotAuthError:
                    self._set_fatal_error("unauthorized", "ohmyslack bot token rejected (401)", retryable=False)
                    await self._notify_fatal_error()
                    return
                except Exception as exc:  # noqa: BLE001
                    logger.warning("ohmyslack: reconnect failed (%s)", type(exc).__name__)

    async def _consume(self, ws: aiohttp.ClientWebSocketResponse) -> None:
        async for msg in ws:
            if msg.type != aiohttp.WSMsgType.TEXT:
                if msg.type in (aiohttp.WSMsgType.ERROR, aiohttp.WSMsgType.CLOSE):
                    break
                continue
            try:
                frame = json.loads(msg.data)
            except ValueError:
                continue
            kind = frame.get("type")
            if kind == "message.created":
                await self._ingest(str(frame.get("conversation_id") or ""), frame.get("message") or {})
                if int(frame.get("change_id") or 0) > self._watermark:
                    # 실시간 수신 후 저장 커서 전진은 REST watermark로만 한다(TRD §4: 대화 간 live 순서 비보장).
                    await self._catch_up(self._watermark)
                    await self._flush_backlog()
            elif kind == "conversation.subscribed":
                await self._flush_backlog()
            elif kind == "sync.required":
                # 서버가 구독을 지웠다(hub replay 실패) → REST catch-up 후 참여 대화를 다시 구독한다(Codex r3 P1).
                # 캐시된 목록에 이미 나간 대화가 남지 않도록 먼저 /me를 다시 읽는다(BOT_CHANNEL_SPEC §5-8).
                await self._refresh_me()
                await self._catch_up(self._watermark)
                for cid in self._conversation_ids:
                    await ws.send_json({"type": "conversation.subscribe", "conversation_id": cid,
                                        "after_cursor": self._watermark})
                await self._flush_backlog()
            elif kind == "membership.changed":
                await self._on_membership(ws, str(frame.get("conversation_id") or ""), frame.get("state"))
            elif kind == "error" and frame.get("code") == "not_found" and frame.get("conversation_id"):
                self._forget_conversation(str(frame["conversation_id"]))  # 서버가 구독을 지웠다(멤버십 종료)
            elif kind == "error" and frame.get("code") == "cursor_expired":
                raise CursorExpired(410, "/ws")

    async def _on_membership(self, ws: aiohttp.ClientWebSocketResponse, cid: str, state: Any) -> None:
        """§5-8: joined → /me 재조회 후 그 대화만 현재 watermark로 구독. left → 맵·구독 목록에서 제거."""
        if not cid:
            return
        if state == "joined":
            await self._refresh_me()
            if cid in self._kinds:
                await ws.send_json({"type": "conversation.subscribe", "conversation_id": cid,
                                    "after_cursor": self._watermark})
        elif state == "left":
            self._forget_conversation(cid)

    def _forget_conversation(self, cid: str) -> None:
        # 이후 그 대화의 프레임·sync 변경은 "모르는 대화"로 무시된다. 남은 백로그 안내도 버린다.
        self._kinds = {k: v for k, v in self._kinds.items() if k != cid}
        self._names = {k: v for k, v in self._names.items() if k != cid}
        self._conversation_ids = tuple(self._kinds)
        self._backlog.pop(cid, None)

    # ---------- catch-up ----------
    async def _catch_up(self, after: int) -> None:
        assert self._client is not None
        through: Optional[int] = None
        cursor = after
        while True:
            page = await self._client.get_sync(cursor, through)
            if through is None:
                through = int(page["through_cursor"])
            changes = page.get("changes") or ()
            if any(str(c.get("conversation_id") or "") not in self._kinds for c in changes):
                # sync는 현재 활성 참여 대화만 싣는다(sync/repo.ts) → 모르는 대화가 보이면 joined 프레임보다
                # 먼저 온 새 멤버십이다. 버리고 커서를 넘기면 첫 지시가 영구 누락되므로 /me를 먼저 다시 읽는다(Codex P2).
                await self._refresh_me()
            # 답글 변경 시 서버는 원문 projection도 함께 싣는다(sync/repo.ts:75-78) — 그 원문은 새 지시가 아니다.
            reply_roots = {str((c.get("message") or {}).get("thread_root_id") or "") for c in changes}
            for change in changes:
                m = change.get("message") or {}
                op = change.get("op") if change.get("op") in SYNC_OPS else None
                # op가 있으면 그것만으로 판정한다(답글에 동반된 원문은 서버가 `edit`로 싣는다). 없으면 기존 추론.
                aux_root = op is None and m.get("thread_root_id") is None and str(m.get("id") or "") in reply_roots
                await self._ingest(str(change.get("conversation_id") or ""), m, aux_root=aux_root, op=op)
            cursor = int(page["next_cursor"])
            self._save_cursor(cursor)
            if not page.get("has_more"):
                return

    async def _snapshot_init(self, prev: Optional[CursorState]) -> int:
        """첫 연결·410: snapshot 메시지는 실행하지 않는다. 410이면 오프라인 이후 owner 지시 수만 센다."""
        assert self._client is not None
        start: Optional[int] = None
        for cid in self._conversation_ids:
            snap = await self._client.get_snapshot(cid)
            cur = int(snap["snapshot_cursor"])
            start = cur if start is None else min(start, cur)
            for _page in range(SNAPSHOT_MAX_PAGES):
                oldest = self._count_snapshot_page(cid, snap.get("messages") or (), prev)
                # 410일 때만 오프라인 시점까지 과거 페이지를 더 읽어 센다(첫 연결은 실행·안내 없음).
                if prev is None or not snap.get("has_more") or snap.get("next_before_seq") is None \
                        or oldest < prev.saved_at:
                    break
                snap = await self._client.get_snapshot(cid, before_seq=int(snap["next_before_seq"]))
        start = start or 0
        self._save_cursor(start)
        return start

    def _count_snapshot_page(self, cid: str, messages, prev: Optional[CursorState]) -> float:
        oldest = float("inf")
        # 같은 페이지의 owner 멘션 루트도 봇 스레드로 센다(API 조회 없음 — 오차는 안내 숫자뿐, REPORT 명시).
        page_roots = frozenset(str(m.get("id") or "") for m in messages if m.get("thread_root_id") is None
                               and self._is_owner_instruction(m) and self._mentions_me(m))
        for m in messages:
            mid = str(m.get("id") or "")
            fresh = not self._dedup.is_duplicate(mid)
            created = _epoch(m.get("created_at")) or 0.0
            oldest = min(oldest, created)
            if prev is not None and fresh and self._is_owner_instruction(m) and self._passes_gate(cid, m, page_roots) \
                    and created >= prev.saved_at:
                self._backlog[cid] = self._backlog.get(cid, 0) + 1
        return oldest

    # ---------- inbound ----------
    def _is_owner_instruction(self, m: dict) -> bool:
        author = str(m.get("author_id") or "")
        return (bool(author) and author != self._me_id and author == self._owner_id
                and m.get("deleted_at") is None and m.get("body") is not None)

    def _mentions_me(self, m: dict) -> bool:
        mentions = m.get("mention_user_ids")
        return isinstance(mentions, list) and self._me_id in {str(x) for x in mentions}

    def _passes_gate(self, conversation_id: str, m: dict, page_roots: frozenset = frozenset()) -> bool:
        """대화 종류·멘션 게이팅(§5-2, 백로그 집계용 동기 판정): DM은 통과, 채널은 수정되지 않은 봇 멘션이거나
        알려진 봇 스레드(집합·같은 페이지 루트)의 비멘션 답글, 모르는 대화는 거부."""
        kind = self._kinds.get(conversation_id)
        if kind == "dm":
            return True
        if kind != "channel" or m.get("edited_at") is not None:
            return False
        if self._mentions_me(m):
            return True
        root = self._follow_candidate(m)
        return root is not None and (root in self._bot_threads or root in page_roots)

    def _follow_candidate(self, m: dict) -> Optional[str]:
        """멘션 없는 채널 답글이 봇 스레드 이어받기 후보면 루트 id. 수정본·다른 사용자 멘션(그 사람에게 한 말)은 제외."""
        root = str(m.get("thread_root_id") or "")
        if not root or m.get("edited_at") is not None or m.get("mention_user_ids"):
            return None
        return root

    def _mark_bot_thread(self, root: str) -> None:
        self._not_bot_threads.pop(root, None)
        self._bot_threads.pop(root, None)
        self._bot_threads[root] = None
        while len(self._bot_threads) > BOT_THREADS_MAX:
            del self._bot_threads[next(iter(self._bot_threads))]

    async def _follows_bot_thread(self, conversation_id: str, m: dict) -> bool:
        """봇 스레드(owner가 봇을 멘션해 시작한 스레드)의 owner 비멘션 답글인가(§10 Q5 변경 2026-11-13).

        집합에 없으면(재시작 등) 루트를 1회 조회해 작성자 == owner·봇 멘션이면 통과. 404·오류·타임아웃은 거부하고
        음성 결과와 함께 짧게 캐시한다. 로그엔 루트 ID·예외 종류만.
        """
        root = self._follow_candidate(m)
        if root is None:
            return False
        if root in self._bot_threads:
            return True
        now = self._clock()
        if self._not_bot_threads.get(root, 0.0) > now or not _is_uuid(root) or self._client is None:
            return False
        ok = False
        try:
            data = await asyncio.wait_for(self._client.get_replies(root), ROOT_LOOKUP_TIMEOUT_SECONDS)
            r = data.get("root") if isinstance(data, dict) else None
            ok = (isinstance(r, dict) and str(r.get("id") or "") == root
                  and str(r.get("conversation_id") or conversation_id) == conversation_id
                  and r.get("thread_root_id") is None
                  and ((str(r.get("author_id") or "") == self._owner_id and self._mentions_me(r))
                       or self._is_own_post_root(conversation_id, r)))
        except asyncio.CancelledError:
            raise
        except Exception as exc:  # noqa: BLE001 — fail-closed
            logger.warning("ohmyslack: thread root %s lookup failed (%s)", root, type(exc).__name__)
        if ok:
            self._mark_bot_thread(root)
        else:
            self._not_bot_threads = {k: v for k, v in self._not_bot_threads.items() if v > now}
            self._not_bot_threads[root] = now + NOT_BOT_THREAD_TTL_SECONDS
        return ok

    def _is_post_channel(self, conversation_id: str) -> bool:
        return self._kinds.get(conversation_id) == "channel" and conversation_id.lower() in self._post_channels

    def _is_own_post_root(self, conversation_id: str, r: dict) -> bool:
        """allowlist 채널에서 봇 자신이 쓴 최상위 글(브리핑) — owner 비멘션 답글을 이어받는다(2026-11-19)."""
        return bool(self._me_id) and str(r.get("author_id") or "") == self._me_id \
            and self._is_post_channel(conversation_id)

    async def _ingest(self, conversation_id: str, m: dict, *, aux_root: bool = False,
                      op: Optional[str] = None) -> None:
        # 순서(§5-7): owner 판정 → 대화 종류·멘션 게이팅 → dedupe → 15분 상한.
        mid = str(m.get("id") or "")
        if not mid or not conversation_id or not self._is_owner_instruction(m):
            return
        kind = self._kinds.get(conversation_id)
        if kind is None:
            return  # 모르는 대화는 기본 거부(§5-1, S8)
        if kind == "channel" and not self._mentions_me(m) and not await self._follows_bot_thread(conversation_id, m):
            # 게이팅 탈락: 실행·백로그 집계 없이 dedupe에만 기록한다. 봇 스레드의 owner 비멘션 답글은 통과(§10 Q5).
            if not self._dedup.is_duplicate(mid):
                self._remember(mid)
            return
        if self._dedup.is_duplicate(mid):
            return
        if aux_root:
            # 답글 변경에 동반된 원문 projection은 실행·집계 대상이 아니다(Codex r3 P2). 원문 생성 변경과
            # 구분할 수 없으므로 같은 페이지의 원문 생성은 다음 live/catch-up에서 다시 보지 않게 된다(REPORT §6).
            return
        # 채널은 op와 무관하게 수정된 글을 실행하지 않는다: sync는 현재 행을 실어 create 변경에도 수정으로 붙은
        # 멘션이 보일 수 있다(sync/repo.ts, §5-2 4항).
        if (op is not None and op != "create") or (op is None and m.get("edited_at") is not None) \
                or (kind == "channel" and m.get("edited_at") is not None):
            # 수정·삭제 변경은 새 지시로 실행하지 않는다(WS message.updated와 동일). op 없는 구 서버는 edited_at로 추론.
            self._remember(mid)
            return
        created = _epoch(m.get("created_at"))
        if created is None or self._clock() - created > BACKLOG_LIMIT_SECONDS:
            self._backlog[conversation_id] = self._backlog.get(conversation_id, 0) + 1
            self._remember(mid)
            return
        thread_id = str(m.get("thread_root_id") or mid)
        self._root_of[mid] = thread_id
        # 채널 이름은 project-router가 `proj-<slug>`로 프로젝트를 고르는 데 쓴다. DM·이름 없음이면 넘기지 않는다.
        chat_name = self._names.get(conversation_id) if kind == "channel" else None
        source = self.build_source(chat_id=conversation_id, chat_type=kind, user_id=str(m["author_id"]),
                                   thread_id=thread_id, message_id=mid,
                                   **({"chat_name": chat_name} if chat_name else {}))
        text = strip_mention_token(str(m["body"]), self._display_name) if kind == "channel" else str(m["body"])
        try:
            # 다운로드는 dedup 해제 보호 구간 안: 취소되면 discard 후 재연결 catch-up에서 다시 받는다.
            media_urls, media_types, has_document = await self._cache_inbound_media(m)
            # 문서가 하나라도 있으면 DOCUMENT. Hermes는 첨부별 MIME을 먼저 보므로 섞인 이미지는 그대로 비전으로 간다.
            message_type = (MessageType.DOCUMENT if has_document
                            else MessageType.PHOTO if media_urls else MessageType.TEXT)
            event = MessageEvent(text=text, user_id=str(m["author_id"]), source=source, raw_message=m,
                                 message_id=mid, media_urls=media_urls, media_types=media_types,
                                 message_type=message_type)
            await self.handle_message(event)
        except BaseException:
            # 인계 실패: 중복 방지 등록을 풀고 커서도 전진시키지 않는다 → 재연결 catch-up에서 재전달.
            self._dedup.discard(mid)
            raise
        if kind == "channel":
            self._mark_bot_thread(thread_id)  # 이후 이 스레드의 owner 비멘션 답글은 같은 세션으로 이어진다
        self._remember(mid)

    async def _cache_inbound_media(self, m: dict) -> tuple[list[str], list[str], bool]:
        """사람 메시지의 이미지·문서 첨부를 봇 토큰으로 받아 Hermes 캐시에 둔다 → (경로들, MIME들, 문서 포함 여부).

        이미지 3종: 이미지 캐시(상한 10 MiB, 기존 동작). 문서·텍스트(`INBOUND_DOC_MIMES`): 상한 25 MiB로 받아
        Hermes `cache_media_bytes_async`(문서 캐시 `doc_<uuid>_<파일명>`)에 둔다 — Hermes가 경로 안내를 붙인다.
        오디오·영상·허용 밖 MIME은 넘기지 않는다. 실패한 첨부는 건너뛴다(텍스트는 전달). 로그에는 첨부 ID·예외 종류만
        싣는다(파일명·본문·토큰 금지).
        """
        from gateway.platforms.base import cache_image_from_bytes_async
        urls: list[str] = []
        types: list[str] = []
        has_document = False
        attachments = m.get("attachments") or ()
        for att in list(attachments)[:ATTACHMENTS_PER_MESSAGE_MAX]:
            if not isinstance(att, dict):
                continue
            aid, mime = str(att.get("id") or ""), str(att.get("mime") or "")
            ext = INBOUND_IMAGE_EXT.get(mime)
            is_doc = ext is None and mime in INBOUND_DOC_MIMES
            if (ext is None and not is_doc) or att.get("expired") or not _is_uuid(aid) or self._client is None:
                continue
            try:
                if not is_doc:
                    data = await self._client.download_attachment(aid)
                    path = await cache_image_from_bytes_async(data, ext=ext)
                    media_type = mime
                else:
                    # import를 여기 두어 Hermes에 함수가 없을 때도 문서 첨부만 건너뛴다(이미지·텍스트 전달 유지).
                    from gateway.platforms.base import cache_media_bytes_async
                    data = await self._client.download_attachment(aid, max_bytes=ATTACHMENT_DOC_MAX_BYTES)
                    cached = await cache_media_bytes_async(data, filename=self._inbound_doc_filename(att, mime),
                                                           mime_type=mime)
                    if cached is None:
                        logger.warning("ohmyslack: inbound attachment %s skipped (not cached)", aid)
                        continue
                    path, media_type = cached.path, cached.media_type
            except asyncio.CancelledError:
                raise
            except Exception as exc:  # noqa: BLE001 — 첨부 하나의 실패로 지시 전달을 막지 않는다
                logger.warning("ohmyslack: inbound attachment %s skipped (%s)", aid, type(exc).__name__)
                continue
            urls.append(path)
            types.append(media_type)
            has_document = has_document or is_doc
        return urls, types, has_document

    @staticmethod
    def _inbound_doc_filename(att: dict, mime: str) -> str:
        """서버 filename의 basename(경로 조작 문자 정리는 Hermes도 한다). 없거나 비면 `document<MIME 기본 확장자>`.

        UTF-8 `INBOUND_DOC_FILENAME_MAX_BYTES`를 넘으면 확장자(≤ `INBOUND_DOC_EXT_MAX_BYTES`)는 두고 stem을 문자 경계에서
        자른다(끝 공백·점 정리, 비면 `document`).
        """
        raw = att.get("filename")
        name = os.path.basename(raw.replace("\\", "/")).replace("\x00", "").strip() if isinstance(raw, str) else ""
        if not name or name in {".", ".."}:
            name = INBOUND_DOC_FALLBACK_STEM + INBOUND_DOC_DEFAULT_EXT.get(mime, "")
        return _fit_doc_filename(name)

    def _remember(self, mid: str) -> None:
        self._recent = (self._recent + (mid,))[-RECENT_IDS_MAX:]
        self._save_cursor(self._watermark)

    def _save_cursor(self, change_id: int) -> None:
        self._watermark = max(self._watermark, int(change_id))
        self._cursor.save(CursorState(change_id=self._watermark, saved_at=self._clock(), recent_ids=self._recent))

    def _home_dm(self) -> Optional[str]:
        """홈 채널은 DM 고정(§5-5): 설정된 홈이 맵에서 dm이면 그것, 아니면 맵의 유일한 dm."""
        home = getattr(getattr(self.config, "home_channel", None), "chat_id", None)
        if home and self._kinds.get(str(home)) == "dm":
            return str(home)
        dms = [cid for cid, kind in self._kinds.items() if kind == "dm"]
        return dms[0] if len(dms) == 1 else None

    async def _flush_backlog(self) -> None:
        for cid in list(self._backlog):
            n = self._backlog.pop(cid, 0)  # await 전에 꺼내 동시 flush의 중복 게시를 막는다
            if n <= 0:
                continue
            target, text = cid, BACKLOG_NOTICE.format(n=n)
            if self._kinds.get(cid) != "dm":
                # 채널 최상위에는 쓰지 않는다 → 홈 DM에 대화 ID를 붙여 1회(§5-7).
                target, text = self._home_dm(), f"{text} ({cid})"
                if target is None:
                    logger.warning("ohmyslack: no home DM for a channel backlog notice; keeping it")
                    self._backlog[cid] = self._backlog.get(cid, 0) + n
                    continue
            posted = False
            try:
                posted = (await self.send(target, text)).success
            finally:
                if not posted:  # 실패·예외·취소 모두 되돌려 다음 flush(재연결·구독 ACK)에서 다시 보낸다(Codex r4 P2)
                    self._backlog[cid] = self._backlog.get(cid, 0) + n

    # ---------- outbound ----------
    def _thread_root(self, reply_to: Optional[str], metadata: Optional[dict]) -> Optional[str]:
        meta_thread = metadata.get("thread_id") if isinstance(metadata, dict) else None
        if meta_thread:
            return self._root_of.get(str(meta_thread), str(meta_thread))
        if reply_to:
            return self._root_of.get(str(reply_to), str(reply_to))
        return None

    def _refuse_channel_top_level(self, chat_id: str, root: Optional[str]) -> Optional[SendResult]:
        """채널에서는 스레드 답글로만 쓴다(§5-6). 루트를 모르면 보내지 않고 로그만(본문 미기록).

        fail-closed(F-3): `/me`에서 확인된 dm만 그대로 보낸다. 모르는 대화(맵에 없음·이미 나감)는 루트가 있어도 거부한다.
        예외(2026-11-19): `/me`에서 channel로 확인되고 `OHMYSLACK_POST_CHANNELS`에 있는 채널은 최상위도 보낸다.
        """
        kind = self._kinds.get(str(chat_id))
        if kind == "dm" or (kind == "channel" and (root is not None or self._is_post_channel(str(chat_id)))):
            return None
        if kind == "channel":
            logger.warning("ohmyslack: refusing top-level post to a channel (no thread root)")
            return SendResult(success=False, error="ohmyslack: channel posts must be thread replies",
                              retryable=False, error_kind="forbidden")
        logger.warning("ohmyslack: refusing post to an unknown conversation")
        return SendResult(success=False, error="ohmyslack: unknown conversation",
                          retryable=False, error_kind="forbidden")

    def _chunk_root(self, chat_id: str, root: Optional[str], first_id: str) -> Optional[str]:
        """루트 없이 채널에 보내는 분할 조각의 스레드 루트: 2번째 조각부터 첫 조각 id(스레드 답글).

        DM·스레드 답글은 그대로(`root`). 첫 조각 id를 못 얻으면 기존처럼 최상위로 보내고 경고만 남긴다(본문 미기록).
        """
        if root is not None or self._kinds.get(str(chat_id)) != "channel":
            return root
        if not first_id:
            logger.warning("ohmyslack: first chunk id missing; remaining chunks stay top-level")
            return None
        return first_id

    def _recent_top_posts(self, chat_id: str) -> list[tuple[float, str, str, float]]:
        """창(`MEDIA_FOLLOW_WINDOW_SECONDS`) 안의 최상위 게시 기록. 창 밖 항목은 여기서 버린다.

        창 안 = 단조 경과 <= 60 그리고 (벽시계 경과 <= 60 또는 벽시계 경과 < 0). 경계 60초 포함.
        벽시계가 뒤로 가면(경과 음수) 단조 경과만 본다(#57). 잠자기로 단조 시계가 멈춰도 벽시계 경과가
        60초를 넘으면 창 밖이다(#57 fix1, QA P3-1).
        """
        cid = str(chat_id)
        now_mono, now_wall = self._window_clock(), self._clock()
        kept = [e for e in self._top_posts.get(cid, ())
                if now_mono - e[0] <= MEDIA_FOLLOW_WINDOW_SECONDS
                and (now_wall - e[3] <= MEDIA_FOLLOW_WINDOW_SECONDS or now_wall - e[3] < 0)]
        if kept:
            self._top_posts[cid] = kept
        else:
            self._top_posts.pop(cid, None)
        return kept

    def _record_top_post(self, chat_id: str, first_id: str, kind: str) -> None:
        """채널 최상위로 실제 게시된 글만 기록한다(#52). DM·스레드 답글은 부르지 않는다."""
        if self._kinds.get(str(chat_id)) != "channel":
            return
        kept = self._recent_top_posts(chat_id)
        kept.append((self._window_clock(), first_id, kind, self._clock()))  # 단조·벽시계 함께 기록(#57 fix1)
        self._top_posts[str(chat_id)] = kept

    def _begin_top_post(self, chat_id: str, root: Optional[str]) -> bool:
        """채널 최상위 글의 첫 조각을 보내기 직전에 「진행 중」 표지를 올린다(#67-1). 올렸으면 True.

        첫 조각 응답 전에는 `_top_posts`에 이 글이 없다. 표지가 없으면 그 사이에 온 첨부가 창 안의 더 오래된
        본문 스레드에 붙는다 — 표지가 있는 동안 `_media_follow_metadata`는 모호로 보고 최상위로 둔다.
        """
        cid = str(chat_id)
        if root is not None or self._kinds.get(cid) != "channel":
            return False
        self._top_pending[cid] = self._top_pending.get(cid, 0) + 1
        return True

    def _end_top_post(self, chat_id: str, pending: bool) -> bool:
        """`_begin_top_post`가 올린 표지를 내린다(올린 적 없으면 아무것도 하지 않음).

        항상 False를 돌려준다 — 호출자가 `pending`에 다시 넣어 두 번 내리지 않게.
        """
        cid = str(chat_id)
        if pending:
            left = self._top_pending.get(cid, 0) - 1
            if left > 0:
                self._top_pending[cid] = left
            else:
                self._top_pending.pop(cid, None)
        return False

    def _media_follow_metadata(self, chat_id: str, caption: Optional[str], reply_to: Optional[str],
                               metadata: Optional[dict]) -> tuple[Optional[dict], bool]:
        """live 경로 후속 첨부 루트 판정(#52) → (넘길 metadata, 따라붙었나).

        조건 전부: 루트 지정 없음·caption 비어 있음·allowlist 채널·창 안 최상위 기록이 정확히 1개이고 text이며 id 있음·
        첫 조각 응답을 기다리는 최상위 글 없음(#67-1 「진행 중」 표지 — 있으면 모호).
        충족하면 `metadata["thread_id"]`에 그 본문 첫 조각 id를 넣어 돌려준다. 아니면 입력 그대로(기존 동작).
        동기 함수 — 판정과 사용 사이에 다른 작업이 끼지 않도록 첨부 메서드 진입 시 await 전에 부른다.
        """
        if reply_to or self._thread_root(None, metadata) is not None or caption:
            return metadata, False
        cid = str(chat_id)
        if self._kinds.get(cid) != "channel" or not self._is_post_channel(cid):
            return metadata, False
        recent = self._recent_top_posts(cid)
        if self._top_pending.get(cid):
            logger.warning("ohmyslack: attachment follow skipped (top-level post in flight)")
            return metadata, False
        if len(recent) > 1:
            logger.warning("ohmyslack: attachment follow skipped (ambiguous recent top-level posts)")
            return metadata, False
        if len(recent) != 1 or recent[0][2] != "text" or not recent[0][1]:
            return metadata, False
        merged = dict(metadata) if isinstance(metadata, dict) else {}
        merged["thread_id"] = recent[0][1]
        return merged, True

    async def send(self, chat_id: str, content: str, reply_to: Optional[str] = None,
                   metadata: Optional[dict[str, Any]] = None) -> SendResult:
        return await self._send_text(chat_id, content, reply_to, metadata, top_kind="text")

    async def _send_text(self, chat_id: str, content: str, reply_to: Optional[str],
                         metadata: Optional[dict[str, Any]], *, top_kind: str) -> SendResult:
        """`send` 본체. `top_kind`: 채널 최상위로 게시될 때 기록할 종류(본문 "text", 첨부 대체 글 "media")."""
        if self._client is None:
            return SendResult(success=False, error="ohmyslack: not connected", retryable=True, error_kind="transient")
        root = self._thread_root(reply_to, metadata)
        refused = self._refuse_channel_top_level(chat_id, root)
        if refused is not None:
            return refused
        ids: list[str] = []
        chunks = self.truncate_message(content or "", self.MAX_MESSAGE_LENGTH)
        pending = self._begin_top_post(chat_id, root)  # #67-1: 첫 조각 게시 "전"에 표지
        try:
            for i, chunk in enumerate(chunks):
                res = await self._client.post_message(
                    str(chat_id), chunk, thread_root_id=self._chunk_root(chat_id, root, ids[0]) if i else root)
                ids.append(str((res.get("message") or {}).get("id") or ""))
                if i == 0 and root is None:
                    pending = self._end_top_post(chat_id, pending)  # 응답 도착: 표지를 아래 기록으로 바꾼다(사이에 await 없음)
                    # #52: 첫 조각 id를 얻은 즉시(나머지 조각 await 전) 기록 → 후속 첨부가 이 본문 스레드를 찾는다.
                    # 부분 게시(#57 O-5): 뒤 조각이 실패해도 기록은 남는다 → 뒤 첨부는 게시된 첫 조각 스레드에 붙는다(의도).
                    self._record_top_post(chat_id, ids[0], top_kind)
        except BotAuthError:
            return SendResult(success=False, error="ohmyslack: unauthorized", error_kind="forbidden")
        except BotApiError as exc:
            limited = exc.status == 429
            return self._failed_send(ids, f"ohmyslack: HTTP {exc.status}", retryable=limited, total=len(chunks),
                                     retry_after=exc.retry_after, kind="rate_limited" if limited else "unknown")
        except (aiohttp.ClientError, asyncio.TimeoutError) as exc:
            return self._failed_send(ids, f"ohmyslack: {type(exc).__name__}", retryable=True, kind="transient",
                                     total=len(chunks))
        finally:
            self._end_top_post(chat_id, pending)  # 첫 조각 실패·취소(성공이면 이미 내려가 있다)
        for mid in ids:
            if root:
                self._root_of[mid] = root
        return SendResult(success=True, message_id=ids[-1] if ids else None,
                          continuation_message_ids=tuple(ids) if len(ids) > 1 else ())

    def _send_retry_is_final(self, result: SendResult) -> bool:
        # 부분 게시는 남은 청크만 이어 보낼 수 없으므로(_resume_partial_send 미구현) 재시도 대기 없이 그대로 반환.
        return self._is_partial_delivery(result)

    @staticmethod
    def _failed_send(ids: list[str], error: str, *, retryable: bool, kind: str, total: int,
                     retry_after: Optional[float] = None) -> SendResult:
        if ids:
            # 일부 청크가 이미 게시됨: base 계약 `raw_response["partial_overflow"]`(base.py `_is_partial_delivery`)로
            # 알려 `_send_with_retry`의 재시도·plain-text fallback·delivery 재전송이 앞 청크를 다시 올리지 않게 한다.
            return SendResult(success=False, error=f"{error} (partial: {len(ids)} chunk(s) posted)",
                              retryable=False, error_kind=kind, continuation_message_ids=tuple(ids),
                              raw_response={"partial_overflow": True, "delivered_chunks": len(ids),
                                            "total_chunks": total, "partial_message_ids": list(ids)})
        return SendResult(success=False, error=error, retryable=retryable, retry_after=retry_after,
                          error_kind=kind)

    async def edit_message(self, chat_id: str, message_id: str, content: str, *,
                           finalize: bool = False) -> SendResult:
        if self._client is None:
            return SendResult(success=False, error="ohmyslack: not connected", retryable=True)
        if len(content or "") > self.MAX_MESSAGE_LENGTH:
            return SendResult(success=False, error="ohmyslack: too long for edit", error_kind="too_long")
        try:
            await self._client.patch_message(str(message_id), content or "")
        except BotApiError as exc:
            return SendResult(success=False, error=f"ohmyslack: HTTP {exc.status}")
        except (aiohttp.ClientError, asyncio.TimeoutError) as exc:
            return SendResult(success=False, error=f"ohmyslack: {type(exc).__name__}", retryable=True)
        return SendResult(success=True, message_id=str(message_id))

    async def _attachment_fallback(self, method: str, chat_id: str, caption: Optional[str],
                                   reply_to: Optional[str], metadata: Optional[dict], *,
                                   reason: str = "is not supported yet",
                                   notice: str = ATTACHMENT_FALLBACK) -> SendResult:
        # 경로·캡션·토큰은 로그에 남기지 않는다(reason·notice는 고정 문구만).
        logger.warning("ohmyslack: %s %s; sending text fallback", method, reason)
        text = f"{caption}\n{notice}" if caption else notice
        # 첨부 자리의 대체 글: 최상위로 나가면 media로 기록(뒤 첨부가 이 글에 따라붙지 않게, #52).
        # 따라붙기 판정 루트는 호출자가 `metadata["thread_id"]`로 넘긴다 → 스레드 답글이라 기록되지 않는다.
        return await self._send_text(chat_id, text, reply_to, metadata, top_kind="media")

    async def _send_attachment(self, method: str, allowed: dict[str, str], chat_id: str, path: Any,
                               caption: Optional[str], reply_to: Optional[str], metadata: Optional[dict],
                               declared_mime: Optional[str]) -> SendResult:
        """업로드 → `attachment_ids`로 메시지 생성(본문 = caption, 없으면 파일명).

        업로드 전·업로드 실패는 텍스트 대체. 업로드 성공 뒤 메시지 생성 실패는 대체 게시하지 않고 실패만 돌려준다
        (연결 오류면 이미 생성됐을 수 있어 중복이 된다). 결속되지 못한 첨부는 서버가 1시간 뒤 정리한다.
        """
        if self._client is None:
            return SendResult(success=False, error="ohmyslack: not connected", retryable=True, error_kind="transient")
        # #52: await 전에 루트 판정. 따라붙으면 metadata.thread_id로 이후 대체 글·게시 모두 같은 스레드가 된다.
        metadata, followed = self._media_follow_metadata(chat_id, caption, reply_to, metadata)
        refused = self._refuse_channel_top_level(chat_id, self._thread_root(reply_to, metadata))
        if refused is not None:
            return refused  # 업로드 전에 막는다(대체 텍스트도 채널 최상위가 되므로 보내지 않음)
        loaded, read_reason = await _read_off_loop(path, allowed, declared_mime)
        if loaded is None:
            if read_reason == "read_unavailable":  # 사용자에게도 사유를 알린다(미지원 문구 아님, 설계 r4 §Q2 규칙5)
                return await self._attachment_fallback(method, chat_id, caption, reply_to, metadata,
                                                       reason="file read unavailable (reader busy)",
                                                       notice=ATTACHMENT_READ_UNAVAILABLE)
            return await self._attachment_fallback(method, chat_id, caption, reply_to, metadata,
                                                   reason="file rejected (type, size or not a regular file)")
        data, mime, name = loaded
        try:
            uploaded = await self._client.upload_attachment(str(chat_id), data, mime)
        except BotAuthError:
            return SendResult(success=False, error="ohmyslack: unauthorized", error_kind="forbidden")
        except (BotApiError, aiohttp.ClientError, asyncio.TimeoutError) as exc:
            logger.warning("ohmyslack: %s upload failed (%s)", method,
                           exc.status if isinstance(exc, BotApiError) else type(exc).__name__)
            return await self._attachment_fallback(method, chat_id, caption, reply_to, metadata,
                                                   reason="upload failed")
        attachment_id = str(uploaded.get("attachment_id") or "")
        if not _is_uuid(attachment_id):
            return await self._attachment_fallback(method, chat_id, caption, reply_to, metadata,
                                                   reason="upload response invalid")
        root = self._thread_root(reply_to, metadata)
        chunks = self.truncate_message(caption or name, self.MAX_MESSAGE_LENGTH) or [name]
        ids: list[str] = []
        try:
            for i, chunk in enumerate(chunks):
                res = await self._client.post_message(
                    str(chat_id), chunk, thread_root_id=self._chunk_root(chat_id, root, ids[0]) if i else root,
                    attachment_ids=[attachment_id] if i == 0 else None)
                ids.append(str((res.get("message") or {}).get("id") or ""))
                if i == 0 and root is None and not followed:
                    self._record_top_post(chat_id, ids[0], "media")  # 최상위 첨부 글(#52) — 뒤 첨부의 루트가 되지 않게
        except BotAuthError:
            return SendResult(success=False, error="ohmyslack: unauthorized", error_kind="forbidden")
        except BotApiError as exc:
            limited = exc.status == 429
            return self._failed_send(ids, f"ohmyslack: HTTP {exc.status}", retryable=False, total=len(chunks),
                                     retry_after=exc.retry_after, kind="rate_limited" if limited else "unknown")
        except (aiohttp.ClientError, asyncio.TimeoutError) as exc:
            return self._failed_send(ids, f"ohmyslack: {type(exc).__name__}", retryable=False, kind="transient",
                                     total=len(chunks))
        for mid in ids:
            if root:
                self._root_of[mid] = root
        return SendResult(success=True, message_id=ids[0] if ids else None,
                          continuation_message_ids=tuple(ids) if len(ids) > 1 else ())

    async def send_voice(self, chat_id, audio_path, caption=None, reply_to=None, metadata=None, **kwargs):
        return await self._send_attachment("send_voice", VOICE_TYPES, chat_id, audio_path, caption, reply_to,
                                           metadata, kwargs.get("mime_type"))

    async def send_document(self, chat_id, file_path, caption=None, file_name=None, reply_to=None,
                            metadata=None, **kwargs):
        metadata, _ = self._media_follow_metadata(chat_id, caption, reply_to, metadata)  # #52 같은 루트 판정
        return await self._attachment_fallback("send_document", chat_id, caption, reply_to, metadata)

    async def send_image_file(self, chat_id, image_path, caption=None, reply_to=None, metadata=None, **kwargs):
        return await self._send_attachment("send_image_file", IMAGE_TYPES, chat_id, image_path, caption, reply_to,
                                           metadata, kwargs.get("mime_type"))

    async def send_video(self, chat_id, video_path, caption=None, reply_to=None, metadata=None, **kwargs):
        metadata, _ = self._media_follow_metadata(chat_id, caption, reply_to, metadata)  # #52 같은 루트 판정
        return await self._attachment_fallback("send_video", chat_id, caption, reply_to, metadata)

    async def send_typing(self, chat_id: str, metadata=None) -> None:
        return None

    async def get_chat_info(self, chat_id: str) -> dict[str, Any]:
        kind = self._kinds.get(str(chat_id)) or "unknown"  # 모르는 대화를 dm으로 보지 않는다(F-3)
        name = "Jarvis" if kind == "dm" else self._names.get(str(chat_id)) or str(chat_id)
        return {"name": name, "type": kind, "chat_id": str(chat_id)}


STANDALONE_TYPES = {**VOICE_TYPES, **IMAGE_TYPES}


def _media_path(descriptor: Any) -> Any:
    """Hermes `media_files` 원소: `(path, is_voice)` 튜플(base.extract_media) 또는 경로 문자열."""
    if isinstance(descriptor, (list, tuple)):
        return descriptor[0] if descriptor else None
    return descriptor


# standalone 호출 계약: 플러그인은 `max_message_length=0`으로 등록해 Hermes가 원문 전체·첨부 전체를 sender **1회** 호출에
# 싣는다(Hermes `gateway/outbound/send.py` `_platform_max_length`·`_send_to_platform`, 11-16 이전 `tools/send_message_tool.py`). 그래서 아래 deadline 하나가
# 전송 전체(`/me` 1회·파일 읽기·업로드·내부 청크 게시와 그 재시도)를 덮는다.
# standalone 전송 전체 deadline(초, 호출 시작 기준). Hermes 바깥 상한은 정상 분기 60초(`cron.standalone_send_timeout_seconds`
# 기본값 — 어댑터는 실제 설정값을 알 수 없어 기본값을 가정한다, README)지만, 실행 중인 루프 안에서 불리는 폴백 분기는
# 30초(`cron/scheduler_delivery.py` `_standalone_send`의 `.result(timeout=30)`)라 그보다 5초 짧게 둔다 — 폴백이 먼저 끊고
# 재전달 큐에 넣는 동안 이쪽 전송이 성공해 이중 게시될 위험을 협조적 취소 전제의 상한으로 줄인다(Hermes 폴백과의 중복 없음을
# 보장하지는 않는다 — 취소를 억제하는 정리·`asyncio.run` 종료 시간은 보장 밖). 대상은 루프백 봇 리스너라 정상 경로는 1초 미만이다.
STANDALONE_TOTAL_DEADLINE_S = 25.0
# 절대 deadline 비율(설계 r4 §Q4 ★T1' 표, 한 곳) — 모든 예약은 호출 시작 t0 + 비율·TOTAL. TOTAL만 줄이면 전부 비례한다.
# me=`/me` 1회, prep=`/me`+읽기+업로드, post=게시·재시도 대기, confirm=확인 GET(게시 deadline 뒤에도), cleanup=session.close().
_BUDGET_SPLIT = {"me": 0.12, "prep": 0.60, "post": 0.80, "confirm": 0.92, "cleanup": 1.0}
# 호환 별칭(TOTAL=25 표에서 파생, 독립 고정값 아님): 텍스트 몫 = confirm − prep, 업로드 상한 = prep.
STANDALONE_TEXT_RESERVE_S = (_BUDGET_SPLIT["confirm"] - _BUDGET_SPLIT["prep"]) * STANDALONE_TOTAL_DEADLINE_S
STANDALONE_UPLOAD_BUDGET_S = _BUDGET_SPLIT["prep"] * STANDALONE_TOTAL_DEADLINE_S


# 단조 시계 — 호출 시점에 모듈 속성에서 읽는다(Hermes는 sender에 `clock=`을 넘길 수 없어, 실제 진입점 테스트가
# 이 속성을 바꿔 주입한다. `time.monotonic` 전역 교체는 asyncio 루프 시계까지 바꾸므로 쓰지 않는다).
_clock: Callable[[], float] = time.monotonic


class _DeadlineExceeded(Exception):
    """standalone 전체 deadline 소진(Hermes 취소 전에 send_error로 끝내기 위한 내부 신호)."""


@dataclass(frozen=True)
class _Deadlines:
    """호출 하나의 절대 deadline(단조 `clock` 기준 시각) — 예약은 호출 시작에 한 번 고정한다."""

    clock: Callable[[], float]
    me: float
    prep: float
    post: float
    confirm: float
    cleanup: float

    def left(self, name: str) -> Callable[[], float]:
        at = getattr(self, name)
        return lambda: at - self.clock()


def _standalone_deadlines(t0: float, total: float, clock: Callable[[], float] = time.monotonic) -> _Deadlines:
    return _Deadlines(clock=clock, **{k: t0 + ratio * total for k, ratio in _BUDGET_SPLIT.items()})


def _standalone_base(base: str) -> str:
    """검증된 루프백 origin의 `localhost`만 `127.0.0.1`로 — IP 리터럴은 aiohttp resolver(기본 executor)를 건너뛴다
    (설계 r4 §Q4 R3-a 줄이는 조치). 허용 목록은 그대로(`validate_bot_url` 통과 뒤에만 부른다), scheme·port 보존."""
    prefix = "http://localhost:"
    return "http://127.0.0.1:" + base[len(prefix):] if base.startswith(prefix) else base


async def _within(aw: Any, left: Callable[[], float]) -> Any:
    """`aw`를 deadline까지 남은 시간(`left()`, 초)으로 제한한다. 남은 시간이 없거나 그 때문에 끊기면 _DeadlineExceeded."""
    if left() <= 0:
        aw.close()
        raise _DeadlineExceeded
    timeout = asyncio.timeout(left())
    try:
        async with timeout:
            return await aw
    except TimeoutError:
        if timeout.expired():
            raise _DeadlineExceeded from None
        raise


async def _upload_one(client: BotClient, chat_id: str, data: bytes, mime: str,
                      remaining: Callable[[], float]) -> tuple[Optional[str], str]:
    """업로드 1건 → (첨부 ID, 실패 사유). 남은 예산으로 감싸고, 예산보다 긴 재시도 대기는 하지 않는다."""
    try:
        uploaded = await asyncio.wait_for(client.upload_attachment(chat_id, data, mime, remaining=remaining),
                                          timeout=max(remaining(), 0.0))
    except (BotApiError, aiohttp.ClientError, asyncio.TimeoutError, ValueError) as exc:  # ValueError = 깨진 JSON
        logger.warning("ohmyslack: standalone upload failed (%s)",
                       exc.status if isinstance(exc, BotApiError) else type(exc).__name__)
        timed_out = isinstance(exc, asyncio.TimeoutError) and remaining() <= 0
        return None, "budget_exceeded" if timed_out else "upload_failed"
    if not isinstance(uploaded, dict):  # 빈 2xx(json() None)·배열 등
        logger.warning("ohmyslack: standalone upload failed (invalid_response)")
        return None, "upload_failed"
    attachment_id = str(uploaded.get("attachment_id") or "")
    return (attachment_id, "") if _is_uuid(attachment_id) else (None, "upload_failed")


async def _upload_standalone_media(client: BotClient, chat_id: str, media_files: Any, *,
                                   budget: Optional[float] = None,
                                   clock: Optional[Callable[[], float]] = None,
                                   ) -> tuple[list[str], list[str], list[str]]:
    """standalone 첨부 업로드 → (첨부 ID, 파일명, warnings). 실패는 파일마다 `"<basename>: <사유>"` 한 줄.

    판정·상한은 라이브 `_send_attachment`와 같다(read_attachment_file, 음성·이미지 허용목록, 10 MiB).
    시도는 지원 형식 앞 ATTACHMENTS_PER_MESSAGE_MAX개까지(성공 여부 무관), 전체는 `budget`초(단조 `clock`) 안에서만 —
    예산이 다 되면 남은 파일은 업로드하지 않고 `budget_exceeded`. 경로 전체·본문·토큰은 warnings·로그에 남기지 않는다.
    """
    clock = clock or _clock
    deadline = clock() + (STANDALONE_UPLOAD_BUDGET_S if budget is None else budget)

    def remaining() -> float:
        return deadline - clock()
    ids: list[str] = []
    names: list[str] = []
    warnings: list[str] = []
    attempts = 0
    for descriptor in media_files or ():
        path = _media_path(descriptor)
        try:
            name = os.path.basename(os.fspath(path))
        except TypeError:
            warnings.append("(invalid): rejected")
            continue
        if STANDALONE_TYPES.get(os.path.splitext(name)[1].lower()) is None:
            warnings.append(f"{name}: unsupported_type")
            continue
        attempts += 1
        if attempts > ATTACHMENTS_PER_MESSAGE_MAX:
            warnings.append(f"{name}: too_many")
            continue
        if remaining() <= 0:
            warnings.append(f"{name}: budget_exceeded")
            continue
        try:  # 검사·읽기(daemon 스레드 1회)도 예산 안에서만 — 멈춘 파일 시스템이 전송 전체를 붙잡지 않게
            loaded, reason = await asyncio.wait_for(_read_off_loop(path, STANDALONE_TYPES),
                                                    timeout=max(remaining(), 0.0))
        except asyncio.TimeoutError:
            warnings.append(f"{name}: budget_exceeded")
            continue
        if loaded is None:
            warnings.append(f"{name}: {reason or 'rejected'}")
            continue
        data, mime, _ = loaded
        attachment_id, reason = await _upload_one(client, str(chat_id), data, mime, remaining)
        if attachment_id is None:
            warnings.append(f"{name}: {reason}")
            continue
        ids.append(attachment_id)
        names.append(name)
    return ids, names, warnings


async def standalone_send(pconfig, chat_id: str, message: str, *, thread_id: Optional[str] = None,
                          media_files=None, force_document: bool = False,
                          session_factory: Callable[[], aiohttp.ClientSession] = new_session,
                          upload_budget: Optional[float] = None,
                          clock: Optional[Callable[[], float]] = None) -> dict:
    """게이트웨이 밖 cron 전달: owner DM(홈 채널) 또는 allowlist 채널에 최상위 메시지. `thread_id`·`force_document`는
    쓰지 않는다.

    단일 호출 계약: `max_message_length=0` 등록으로 Hermes는 원문 전체·첨부 전체를 이 함수 **1회** 호출에 넘긴다 —
    청크 분할(MAX_MESSAGE_LENGTH)·첨부 결속은 여기서만 정한다.
    대상은 DM 또는 allowlist 채널(BOT_CHANNEL_SPEC §5-5, 2026-11-19 예외): `/me`에서 대상이 dm도 아니고
    `OHMYSLACK_POST_CHANNELS`에 든 channel도 아니면(다른 채널·모르는 대화) 업로드도 하지 않는다(확정 거부).
    분할 묶기: allowlist 채널이면 청크 1부터 청크 0의 확인된 메시지 id를 `thread_root_id`로 게시한다(DM은 연속 최상위).
    확인 GET(`history_contains`)은 최상위만 보므로 스레드 답글 청크가 모호하면 확인하지 않고 ambiguous로 남긴다.
    첨부(ADR-002 1a): 음성·이미지는 업로드해 첫 청크에 결속, 지원 밖·없는 파일·상한 초과·업로드 실패·시간 예산 초과는
    파일마다 `warnings`에 싣고 텍스트는 보낸다.
    전체는 시작 시각부터 STANDALONE_TOTAL_DEADLINE_S초(단조 시계) 안에서만 — Hermes 바깥 상한에 취소되면
    텍스트·warnings가 모두 사라지므로. 예약은 `_BUDGET_SPLIT` 절대 deadline(me·prep·post·confirm·cleanup), 바깥은
    `asyncio.timeout(TOTAL)` 백스톱, `session.close()`는 cleanup 몫 안에서만. **협조적 취소 전제**(설계 r4 §Q4-5) —
    취소를 억제하는 정리·루프를 막는 동기 작업·`asyncio.run` 종료 시간은 보장 밖. 외부 취소는 삼키지 않는다.
    결과: 청크를 하나도 못 올렸으면 send_error(모인 첨부 warnings를 메시지에 덧붙인다 — Hermes는 실패 시 `error`만
    남긴다. 아무것도 안 나갔으므로 재전달 큐가 안전하다는 것은 청크 0이 확정 거부(rejected)일 때만 성립한다 — 청크 0
    불명(`delivery_unknown`)·충돌(`idempotency_conflict`)이면 재전달이 중복을 만들 수 있다). 청크 k개(≥1)를 올린 뒤 실패·deadline 초과면 `success` +
    `warnings`의 `text: partial_delivery <k>/<n>` — error로 돌려주면 Hermes 재전달 큐가 원문 전체를 다시 보내 앞 청크가
    중복되므로, 중복 대신 보이는 꼬리 유실을 택한다(첫 청크 = 첨부 결속 청크이므로 첨부는 전달됨).
    """
    extra = getattr(pconfig, "extra", None) or {}
    token = (getattr(pconfig, "token", None) or get_scoped_secret(TOKEN_ENV, "") or "").strip()
    if not token or not chat_id:  # 게시 시도 전 — 아무것도 안 나감
        return _send_error("ohmyslack standalone send: OHMYSLACK_BOT_TOKEN and home channel must be set",
                           nothing_sent=True)
    try:
        base = resolve_bot_url(extra)
    except ValueError as exc:
        return _send_error(f"ohmyslack standalone send: {exc}", nothing_sent=True)
    clock = clock or _clock  # 기본값은 호출 시점의 모듈 속성(진입점 테스트 주입 훅)
    upload_budget = STANDALONE_UPLOAD_BUDGET_S if upload_budget is None else upload_budget
    total = STANDALONE_TOTAL_DEADLINE_S  # 호출 시점 값 — 축소 테스트는 이것만 바꾼다
    deadlines = _standalone_deadlines(clock(), total, clock)
    record = _SendRecord()
    session = session_factory()  # async with 대신 명시 — close를 cleanup 몫 안에서만 기다린다
    try:
        outer = asyncio.timeout(total)  # 백스톱: 몫별 상한이 모두 빗나가도 TOTAL에서 끊는다
        try:
            async with outer:
                await _standalone_work(BotClient(_standalone_base(base), token, session), str(chat_id), message,
                                       media_files, upload_budget, deadlines, record)
        except TimeoutError:
            if not outer.expired():
                raise
            record.reason = "deadline_exceeded"
            _cut_attempted(record)  # 확인할 몫이 없다 — attempted는 불명으로 조립
    finally:
        await _close_standalone_session(session, deadlines.left("cleanup"))
    return _standalone_result(record)


async def _standalone_work(client: BotClient, chat_id: str, message: str, media_files: Any,
                           upload_budget: float, d: _Deadlines, record: _SendRecord) -> None:
    """`/me`(me 몫) → 읽기·업로드(prep 몫) → 청크 게시(post 몫). 결과는 모두 `record`에 남긴다."""
    me_id = ""
    try:
        try:
            me = await _within(client.get_me(), d.left("me"))
        except ValueError:  # 2xx 깨진 JSON(ContentTypeError는 아래 ClientError로)
            me = None
        if not isinstance(me, dict):  # 빈 2xx(json() None)·배열 등 — 대상 판정 불가, 아무것도 보내지 않는다
            record.reason = "invalid /me response"
            return
        kinds = {str(c.get("id")): c.get("kind") for c in me.get("conversations") or () if isinstance(c, dict)}
        kind = kinds.get(chat_id)
        if kind != "dm" and not (kind == "channel" and chat_id.lower() in post_channels()):
            record.reason = "target must be the owner DM or an allowlisted channel"  # 확정 거부 — 업로드·게시 0
            return
        fold = kind == "channel"  # allowlist 채널 최상위: 청크 1부터 청크 0 스레드 답글(DM은 연속 최상위)
        me_id = str(me.get("id") or "")
        budget = min(upload_budget, d.left("prep")())
        record.attachment_ids, names, record.file_warnings = await _upload_standalone_media(
            client, chat_id, media_files, budget=budget, clock=d.clock)
        text = message or (names[0] if names else "")
        chunks = BasePlatformAdapter.truncate_message(text, OhmySlackAdapter.MAX_MESSAGE_LENGTH)
        record.chunks = [_ChunkRecord(key=str(uuid.uuid4())) for _ in chunks]  # 키는 게시 전에 청크마다 하나
        for i, (chunk, rec) in enumerate(zip(chunks, record.chunks)):
            # 청크 0을 한 번이라도 시도했으면 재업로드하지 않는다 — 첨부 ID는 루프 전에 한 번 정해진다.
            attach = record.attachment_ids if i == 0 and record.attachment_ids else None
            if i and fold:
                # 확인 안 된 청크에서 멈추므로 여기서 청크 0은 confirmed — id가 없을 때만 main처럼 최상위 유지 + 경고.
                rec.thread_root_id = record.chunks[0].message_id or None
                if rec.thread_root_id is None and i == 1:
                    logger.warning("ohmyslack: first chunk id missing; remaining chunks stay top-level")
            if not await _post_chunk(client, chat_id, chunk, rec, attach, me_id, d):
                break  # 확인 안 된 청크 뒤로는 보내지 않는다(순서 보장 + 중복 범위 축소)
    except _DeadlineExceeded:
        record.reason = "deadline_exceeded"
        rec = _cut_attempted(record)
        if rec is not None and rec.state == "ambiguous":
            await _confirm_chunk(client, chat_id, rec, me_id, d)  # post 몫 뒤에도 confirm 몫까지
    except BotApiError as exc:
        record.reason = f"HTTP {exc.status}"
    except (aiohttp.ClientError, asyncio.TimeoutError) as exc:
        record.reason = type(exc).__name__


def _cut_attempted(record: _SendRecord) -> Optional["_ChunkRecord"]:
    """deadline에 끊긴 `attempted` 청크 → ambiguous(may_have_committed, 409는 conflict 유지). 그 청크를 돌려준다."""
    for rec in record.chunks:
        if rec.state == "attempted":
            _settle(rec, None, cut=True)
            return rec
    return None


async def _close_standalone_session(session: Any, left: Callable[[], float]) -> None:
    """정리는 cleanup 몫 안에서만, 정상·return·실패 모두 1회. 포기·실패는 고정 로그(타입)만 — 기록·반환 불변.
    외부 취소(CancelledError)는 잡지 않는다."""
    timeout = asyncio.timeout(max(left(), 0.0))
    try:
        async with timeout:
            await session.close()
    except Exception as exc:  # noqa: BLE001 — 정리 실패가 확인된 전송 결과를 바꾸지 않게
        if isinstance(exc, TimeoutError) and timeout.expired():
            logger.warning("ohmyslack: standalone cleanup_timeout")
        else:
            logger.warning("ohmyslack: standalone cleanup_error:%s", type(exc).__name__)


@dataclass
class _ChunkRecord:
    """청크 하나의 전달 기록(설계 r4 §Q1-4). state: pending → attempted → confirmed|rejected|conflict|ambiguous."""

    key: str
    state: str = "pending"
    attempts: list[Attempt] = field(default_factory=list)
    message_id: Optional[str] = None  # 검증된 UUID(정상 ACK 또는 확인 GET found)에서만
    reason: str = ""  # rejected 사유(`HTTP <n>` 등)
    thread_root_id: Optional[str] = None  # allowlist 채널 fold 청크(1+)의 루트 = 청크 0 id. 게시 전에 정한다


@dataclass
class _SendRecord:
    """standalone 호출 하나의 기록 — 반환은 `_standalone_result`에서만 조립한다."""

    chunks: list[_ChunkRecord] = field(default_factory=list)
    attachment_ids: list[str] = field(default_factory=list)
    file_warnings: list[str] = field(default_factory=list)  # 업로드 단계 파일별 경고(텍스트 경고는 조립 때 따로)
    reason: str = ""  # 청크 시도 밖의 실패(`/me`·deadline 등)


def _settle(rec: _ChunkRecord, message_id: Optional[str], cut: bool) -> None:
    """시도 기록 → 종결 상태. 409는 앞 모호성과 무관하게 conflict, 앞 모호성은 뒤 4xx로 지우지 않는다."""
    may_have_committed = any(a.may_have_committed for a in rec.attempts)
    last = rec.attempts[-1] if rec.attempts else None
    if message_id is not None:
        rec.state, rec.message_id = "confirmed", message_id
    elif last is not None and last.outcome == "conflict":
        rec.state = "conflict"
    elif may_have_committed or cut:
        rec.state = "ambiguous"
    else:
        rec.state = "rejected"
        rec.reason = f"HTTP {last.status}" if last is not None and last.status else "not_sent"


async def _post_chunk(client: BotClient, chat_id: str, body: str, rec: _ChunkRecord,
                      attachment_ids: Optional[list[str]], me_id: str, d: _Deadlines) -> bool:
    """청크 1개 게시(post 몫) → 확인됐으면 True. 모호하면 봇 이력 GET 1회(confirm 몫), 그래도 모르면 ambiguous.

    post 몫에 끊기면 `_DeadlineExceeded`를 올린다 — 호출자가 `attempted` 청크를 ambiguous로 바꾸고 확인한다.
    """
    left = d.left("post")
    if left() <= 0:
        raise _DeadlineExceeded  # 보내지 않은 청크는 pending 그대로(attempted 아님)
    rec.state = "attempted"  # awaited POST 전에 — 끊겨도 기록이 「시도함」을 안다
    message_id = await _within(client.post_message(
        chat_id, body, thread_root_id=rec.thread_root_id, attachment_ids=attachment_ids, remaining=left,
        client_message_id=rec.key, observe=rec.attempts.append, author_id=me_id), left)
    _settle(rec, message_id, cut=False)
    if rec.state == "ambiguous":
        await _confirm_chunk(client, chat_id, rec, me_id, d)
    return rec.state == "confirmed"


async def _confirm_chunk(client: BotClient, chat_id: str, rec: _ChunkRecord, me_id: str, d: _Deadlines) -> None:
    """ambiguous 청크 확인 GET 1회 — confirm 몫(post deadline 뒤에도)까지만.

    `history_contains`는 최상위 메시지만 본다 — 스레드 답글(fold) 청크는 확인할 수 없어 GET 없이 ambiguous로 남긴다
    (`_standalone_result`가 `partial_delivery`·`delivery_unknown`으로 보고, 성공으로 숨기지 않는다).
    """
    if rec.thread_root_id is not None:
        logger.warning("ohmyslack: standalone confirm skipped (thread reply)")
        return
    check, found_id = await client.history_contains(chat_id, rec.key, author_id=me_id, timeout=d.left("confirm")())
    if check == "found":
        rec.state, rec.message_id = "confirmed", found_id
    else:
        logger.warning("ohmyslack: standalone confirm %s", check)


def _send_error(message: str, *, nothing_sent: bool = False) -> dict:
    """Hermes `send_error` 래퍼(N-2). `nothing_sent=True`면 Hermes가 `retryable: True`를 붙인다
    (`gateway/platforms/_shared.py` `send_error(message, *, nothing_sent=False)`). 그 kw가 없는 구 Hermes는
    TypeError → plain `send_error`로 폴백(재시도 표시 없음 = 이전 동작)."""
    from gateway.platforms._shared import send_error
    if not nothing_sent:
        return send_error(message)
    try:
        return send_error(message, nothing_sent=True)
    except TypeError:
        return send_error(message)


def _standalone_result(record: _SendRecord) -> dict:
    """기록 → sender 결과(설계 r4 §Q1-7 반환표·§Q3 M1). 청크 0 불명·충돌은 성공으로 숨기지 않는다.

    경고는 파일 경고(업로드 단계)와 텍스트 경고(청크 결과)로 따로 모아 그 순서로 싣는다. `media_delivered`는
    첨부 ID 있음 ∧ 파일 경고 0 ∧ 청크 0 confirmed일 때만 — 텍스트 경고(`partial_delivery` 등)와 독립이다.
    """
    file_warnings = list(record.file_warnings)
    text_warnings: list[str] = []
    n = len(record.chunks)
    k = next((i for i, c in enumerate(record.chunks) if c.state != "confirmed"), n)
    if k == 0:
        suffix = f"; warnings: {', '.join(file_warnings)}" if file_warnings else ""
        first = record.chunks[0] if record.chunks else None
        if first is not None and first.state == "ambiguous":
            logger.warning("ohmyslack: standalone delivery_unknown chunk 1/%d", n)
            reason = f"delivery_unknown chunk 1/{n}"
        elif first is not None and first.state == "conflict":
            logger.warning("ohmyslack: standalone idempotency_conflict chunk 1/%d", n)
            reason = f"idempotency_conflict chunk 1/{n}"
        else:
            reason = (first.reason if first is not None else "") or record.reason
        # N-2: 어떤 청크도 `attempted`에 들어가지 않았을 때만(상태가 pending을 떠나는 곳은 `_post_chunk` 한 곳)
        # 재시도 안전 표시. POST를 한 번이라도 시도했으면(확정 4xx·불명·충돌 포함) 중복 없음 증거가 없어 plain.
        nothing_sent = all(c.state == "pending" for c in record.chunks)
        return _send_error(f"ohmyslack standalone send: {reason}{suffix}", nothing_sent=nothing_sent)
    if k < n:  # 부분 게시: 재전달(전체 재전송)을 타지 않게 성공 + 보이는 경고
        state = record.chunks[k].state
        logger.warning("ohmyslack: standalone send partial (%d/%d chunks, %s)", k, n, state)
        text_warnings.append(f"text: partial_delivery {k}/{n}")
        if state == "ambiguous":
            logger.warning("ohmyslack: standalone delivery_unknown chunk %d/%d", k + 1, n)
            text_warnings.append(f"text: delivery_unknown chunk {k + 1}")
        elif state == "conflict":
            logger.warning("ohmyslack: standalone idempotency_conflict chunk %d/%d", k + 1, n)
            text_warnings.append(f"text: idempotency_conflict chunk {k + 1}")
    out: dict[str, Any] = {"success": True, "message_id": record.chunks[k - 1].message_id}
    warnings = file_warnings + text_warnings
    if warnings:
        out["warnings"] = warnings
    if record.attachment_ids and not file_warnings and record.chunks[0].state == "confirmed":
        out["media_delivered"] = True  # Hermes generic 경로가 "MEDIA attachments were omitted"를 붙이지 않게
    return out

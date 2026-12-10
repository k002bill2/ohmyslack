# 첨부 미리보기 변환 이미지 S6(poppler + LibreOffice 7.4.7 + JRE + H2Orestart 0.9.0 + python3.11 HTML 정화기 + Chromium 좁은 화면 HTML 스냅샷) — ADR-005 §2-2·§7 D1·D1-a, TRD §6-1-2 (3)·(7)·(8), DEV_DESIGN 6-8-2.
# 레지스트리에 push하지 않는다(로컬 전용, 서버는 고정 digest로만 참조).
# 버전 고정(SEC F-02): 기반 이미지 digest + Debian 패키지 리비전. 월 1회·보안 공지(DSA·DLA) 시 다시 빌드하고 digest를 교체한다.
# 리비전이 미러에서 빠지면(새 보안 리비전 공개) apt가 실패한다 — 의도한 정지: 새 리비전으로 올리고 매크로·실변환 실측을 다시 통과시킨다(README).
FROM debian:bookworm-slim@sha256:e67eeead736ff7bbe258ef088bff683635c561b1fcfefad0806c1df4ab49ce0e
ENV DEBIAN_FRONTEND=noninteractive LANG=C.UTF-8
ARG POPPLER_REVISION=22.12.0-2+deb12u3
ARG LIBREOFFICE_REVISION=4:7.4.7-1+deb12u14
ARG NOTO_CJK_REVISION=1:20220127+repack1-1
ARG JRE_DEFAULT_REVISION=2:1.17-74
ARG OPENJDK17_REVISION=17.0.21.1+2-1~deb12u1
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      poppler-utils=${POPPLER_REVISION} libpoppler126=${POPPLER_REVISION} \
      libreoffice-writer=${LIBREOFFICE_REVISION} libreoffice-calc=${LIBREOFFICE_REVISION} libreoffice-impress=${LIBREOFFICE_REVISION} \
      libreoffice-core=${LIBREOFFICE_REVISION} libreoffice-common=${LIBREOFFICE_REVISION} \
      fonts-noto-cjk=${NOTO_CJK_REVISION} \
      default-jre-headless=${JRE_DEFAULT_REVISION} openjdk-17-jre-headless=${OPENJDK17_REVISION} \
      libreoffice-java-common=${LIBREOFFICE_REVISION} ure-java=${LIBREOFFICE_REVISION} \
 && rm -rf /var/lib/apt/lists/* \
 && useradd -u 10001 -M -d /nonexistent -s /usr/sbin/nologin conv \
 && install -d -o root -g root -m 0755 /opt/docconv /opt/docconv/profile /opt/docconv/profile/user
# COPY --chmod는 없는 상위 디렉터리에도 같은 모드를 준다(0644면 통과 불가) — 디렉터리는 위에서 0755로 먼저 만든다.
# 잠금 설정은 공유 계층에 finalized로(사용자 프로필이 덮어쓸 수 없음). 사용자 프로필 틀은 요청마다 tmpfs로 복사한다.
COPY --chown=root:root --chmod=0644 lockdown.xcd /usr/lib/libreoffice/share/registry/zz-ohmyslack-lockdown.xcd
COPY --chown=root:root --chmod=0644 registrymodifications.xcu /opt/docconv/profile/user/registrymodifications.xcu
COPY --chown=root:root --chmod=0755 preview.sh /opt/docconv/preview.sh
# H2Orestart 0.9.0(HWP·HWPX 가져오기 필터, GPL-3.0 — README): 공식 릴리스 자산을 sha256 고정으로 받는다(불일치면 빌드 실패).
# 공유 확장(--shared)으로 이미지에 굽는다 — 요청마다 새로 만드는 tmpfs 사용자 프로필과 무관하게 모든 변환이 같은 확장을 쓴다.
ADD --checksum=sha256:3d7e14753931e3d775e6b6bb2346dcf6c79386cf7eaf6360d12825cb58514708 --chown=root:root --chmod=0644 \
    https://github.com/ebandal/H2Orestart/releases/download/v0.9.0/H2Orestart.oxt /opt/docconv/H2Orestart.oxt
RUN unopkg add --shared -env:UserInstallation=file:///tmp/unopkg-profile /opt/docconv/H2Orestart.oxt \
 && rm -rf /tmp/unopkg-profile
# HTML 허용 목록 정화기(ADR-005 §7 D1 원안 복귀, 2026-12-10): python3.11 표준 라이브러리(html.parser·codecs)만 — pip·외부 패키지 0.
# 별도 계층이라 위 LibreOffice·H2Orestart 계층 캐시는 그대로다. 리비전 고정 규칙은 위와 같다(미러에서 빠지면 의도한 정지).
ARG PYTHON_REVISION=3.11.2-6+deb12u9
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      python3.11-minimal=${PYTHON_REVISION} libpython3.11-minimal=${PYTHON_REVISION} libpython3.11-stdlib=${PYTHON_REVISION} \
 && rm -rf /var/lib/apt/lists/*
COPY --chown=root:root --chmod=0644 sanitize_html.py /opt/docconv/sanitize_html.py
# 좁은 화면 HTML 「전체 보기」 스냅샷(ADR-005 §7 D1-a, 2026-12-10): 헤드리스 Chromium --print-to-pdf → 기존 pdftoppm. 입력은 위 정화기 출력(서버 저장분)만.
# --no-sandbox로 돈다(비루트 컨테이너에서 Docker 기본 seccomp가 user namespace를 막음 — 컨테이너 격리·CSP 주입이 경계, README). chromium-sandbox는 설치하지 않는다.
# 별도 계층이라 위 계층 캐시는 그대로다. 리비전 고정 규칙은 위와 같다(미러에서 빠지면 의도한 정지 — Chromium은 보안 리비전이 잦아 월간 재빌드 대상).
ARG CHROMIUM_REVISION=156.0.8078.129-1~deb12u1
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      chromium=${CHROMIUM_REVISION} chromium-common=${CHROMIUM_REVISION} \
 && rm -rf /var/lib/apt/lists/*
USER 10001:10001
WORKDIR /work
ENTRYPOINT []

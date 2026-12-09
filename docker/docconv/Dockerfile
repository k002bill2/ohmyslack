# 첨부 미리보기 변환 이미지 S2(poppler만) — ADR-005 §2-2, TRD §6-1-2 (3), DEV_DESIGN 6-8-2.
# LibreOffice·글꼴은 S3, JRE·H2Orestart는 S4에서 더한다. 레지스트리에 push하지 않는다(로컬 전용, 서버는 고정 digest로만 참조).
# 버전 고정(SEC F-02): 기반 이미지 digest + Debian 패키지 리비전. 월 1회·보안 공지(DSA·DLA) 시 다시 빌드하고 digest를 교체한다.
FROM debian:bookworm-slim@sha256:e67eeead736ff7bbe258ef088bff683635c561b1fcfefad0806c1df4ab49ce0e
ENV DEBIAN_FRONTEND=noninteractive LANG=C.UTF-8
ARG POPPLER_REVISION=22.12.0-2+deb12u3
RUN apt-get update \
 && apt-get install -y --no-install-recommends poppler-utils=${POPPLER_REVISION} libpoppler126=${POPPLER_REVISION} \
 && rm -rf /var/lib/apt/lists/* \
 && useradd -u 10001 -M -d /nonexistent -s /usr/sbin/nologin conv
COPY --chown=root:root --chmod=0755 preview.sh /opt/docconv/preview.sh
USER 10001:10001
WORKDIR /work
ENTRYPOINT []

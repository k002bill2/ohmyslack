# HWP 5.x 실변환 표본(PREVIEW_REAL 전용)

HWP 5.x 바이너리는 생성기가 없어 라이선스가 명확한 공개 표본만 둔다(개인정보 0, 각 15 KB 이하). HWPX는 `../hwpx-builder.ts`가 생성한다.

| 파일 | 원본 경로 | 출처 커밋 | 라이선스 | sha256 | 내용 |
|---|---|---|---|---|---|
| `target.hwp` (8,704 B) | `sample_hwp/target.hwp` | neolord0/hwplib `528762d8b5b645c7a2f005e9590fb07f604e831d`(2020-12-30) | Apache-2.0(GitHub 저장소 라이선스 `spdx_id`) | `dd33e0825b7e48d2816adb704c2bc0999905a4deda284eec67e9877b0753f238` | 한 문단 「이것은 Target HWP의 문단 내용입니다.」 + `Scripts` 저장소(`DefaultJScript`) |
| `footnote.hwp` (15,360 B) | `sample_hwp/basic/각주미주.hwp` | 같은 커밋 | Apache-2.0 | `165e38d72326a997f0d01bd5d88c858c71c743d4f541211533acd76bc2135706` | 각주·미주 |

- 저장소: https://github.com/neolord0/hwplib (Apache License 2.0). 내려받은 날 2026-12-10(`main` = `db5269ff723e88626403e3f2b7335ef77213b4f9`, 두 파일의 마지막 변경 커밋은 위 값).
- 쓰임: `../../preview-hwp-html-real.unit.test.ts` — 실변환(H2Orestart)·암호 표시 비트 변형·잘린 파일. 업로드 판정 단위 테스트는 이 파일을 쓰지 않는다(`ole-builder.ts` `hwpTree`).

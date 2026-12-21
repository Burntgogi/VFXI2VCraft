<p align="center">
  <img src="assets/vfxi2vcraft-showcase.gif" alt="중립 등각 무대에서 재생한 Elara Fireball, Astra Meteor, Abyssal Tide의 실제 Three.js WebGL 2 애니메이션 캡처." width="100%">
</p>

<h1 align="center">VFXI2VCraft</h1>

<p align="center">
  호스트 중립 Three.js WebGL 2 스킬 VFX 런타임과 실 GPU 검증 워크플로우입니다.<br>
  키프레임과 I2V 모션 레퍼런스를 실 WebGL 2 하드웨어로 검증된 결정론적 셰이더로 구현합니다.
</p>

<p align="center">
  <a href="#확인한-범위"><img src="https://img.shields.io/badge/status-v1.0.0-f3a6ca" alt="상태: v1.0.0"></a>
  <a href="#설치"><img src="https://img.shields.io/badge/release-v1.0.0-315BFF" alt="릴리즈: v1.0.0"></a>
  <a href="#사용법"><img src="https://img.shields.io/badge/runtime-Three.js_WebGL2-2f80ed" alt="런타임: Three.js WebGL 2"></a>
  <a href="#확인한-범위"><img src="https://img.shields.io/badge/checks-92_tests_passed-8a78d6" alt="검사: 자동 테스트 92건 통과"></a>
  <a href="licenses/Permissive-1.2.md"><img src="https://img.shields.io/badge/License-SE--PL--P--1.2-blue.svg" alt="라이선스: SE-PL-P-1.2"></a>
</p>

<p align="center">
  <a href="README.md">English</a> · <strong>한국어</strong> ·
  <a href="#기본-효과">기본 효과</a> · <a href="#설치">설치</a> ·
  <a href="#사용법">사용법</a> · <a href="#확인한-범위">확인한 범위</a> ·
  <a href="#참고-자료-및-감사">참고 자료</a> · <a href="#라이선스">라이선스</a>
</p>

`VFXI2VCraft` (`v1.0.0`)은 3단계 VFX 제작 루프(키프레임 → I2V 모션 레퍼런스 → 네이티브 Three.js GLSL)에 호스트 중립 런타임(`cast()`)과 실 GPU 검증 하네스를 결합한 툴킷입니다. 모든 효과는 명시적 시드와 절대 시간(`sample(t, frame)`)으로 계산하며, GPU 버퍼 재할당 없이 LOD 0–3을 전환하고 호스트 렌더러 설정을 변경하지 않습니다.

자동 검증은 속성·불변식 테스트 92건, 정적 린트, 대상 0–128명 스트레스 스윕, 그리고 4개 카메라·4개 LOD에서의 헤드리스 Chrome WebGL 2 리플레이 결정성을 포함합니다. 형식 검증 목록은 [docs/INVARIANTS.md](docs/INVARIANTS.md), 제작 절차는 [SKILL.md](SKILL.md)에 정리했습니다.

```js
import { createHostEffect } from "vfxi2vcraft/three";
import { createEffect } from "vfxi2vcraft/effects/elara_fireball";

const fx = createHostEffect(createEffect, { scene, renderer, seed: 1729, lod: 0, colorSpace: "srgb" });
const cues = fx.sample(0.84, { camera, casterTip, target, victims, hitboxRadius: 1.93 });
fx.dispose();
```

## 기본 효과

아래 시트는 중립 등각 무대에서 `node run.mjs verify`로 촬영한 실제 WebGL 2 캡처입니다. 원화 목업이나 CPU 프록시 근사치가 아닙니다.

<p align="center">스킬별 핵심 4비트 · 타일당 640×360 실제 WebGL 2 캡처</p>

<p align="center">
  <a href="assets/vfxi2vcraft-beats.png"><img src="assets/vfxi2vcraft-beats.png" alt="Elara Fireball, Astra Meteor, Abyssal Tide의 발사, 이동, 충돌, 반동 및 여파를 담은 실제 WebGL 2 4비트 시트." width="760"></a>
</p>

이미지를 누르면 원본 크기로 볼 수 있습니다. 정적 3분할 배너는 [assets/vfxi2vcraft-banner.png](assets/vfxi2vcraft-banner.png)에 있습니다.

| 효과 | 기본 시드 | 충돌 | 지속 시간 | 기본 반경 | 주요 연출 |
| --- | ---: | ---: | ---: | ---: | --- |
| `elara_fireball` | `1729` | 0.62초 | 2.6초 | 1.93 | 초승달 발사, 점화 유지, 용암 외피, 현무암 반동 |
| `astra_meteor` | `2049` | 0.85초 | 2.7초 | 1.85 | 별자리 조준, 각진 운석 외피, 별빛 강타와 성운 |
| `abyssal_tide` | `2049` | 1.10초 | 2.7초 | 2.15 | 말려 올라가는 파도, 육각 방벽 갈라짐, 물안개 |

<details>
<summary>LOD 광선 샘플 수와 10 ms 스윕 예산 보기</summary>

| 효과 | 광선 샘플 수 (LOD 0–3) | 볼륨 로브 수 (LOD 0–3) | 최대 드로 콜 | 삼각형 예산 (최대 128명) |
| --- | --- | --- | ---: | ---: |
| `elara_fireball` | 56 / 40 / 28 / 18 | 13 / 11 / 9 / 7 | 7 / 8 | 5,146 |
| `astra_meteor` | 40 / 28 / 18 / 10 | 13 / 10 / 8 / 6 | 7 / 8 | 3,600 |
| `abyssal_tide` | 28 / 22 / 16 / 12 | 단일 안개 필드 | 8 / 8 | 4,500 |

파티클과 인스턴스 버퍼는 생성 시 한 번만 할당하며 LOD 전환 시 재사용합니다. `fx.getStats()`는 호스트 씬·무대·후처리를 제외하고 효과 그룹의 활성 드로 콜, 삼각형, 인스턴스, 광선 샘플, 로브 수만 집계합니다.

</details>

## 설치

런타임 코드, CLI 도구, 기본 효과는 네 개 디렉터리로 분리되어 있습니다. `npm pack`은 테스트와 쇼케이스 미디어를 제외하고 런타임·라이선스·고지 파일만 포함합니다.

```text
core/        # 시드 PRNG, 액터 배치, 레이어 대수, 계약, 린트, 프로비넌스 리포트
three/       # cast() 래퍼, boxRay/depthGLSL, 무대·합성기, CDP WebGL 2 검증기
studio/      # 실시간 WebGL 2 뷰어 (4개 카메라, LOD 0–3, 레이어별 Solo/Mute)
effects/     # 독립 효과 모듈 (brief.json + effect.mjs)
run.mjs      # 단일 CLI (lint | stress | verify | studio | review-bundle | review-verify)
```

Three.js 게임에 GitHub 또는 로컬 경로에서 설치합니다(`three ^0.182.0`은 중복 설치를 막기 위해 `peerDependencies`로 선언됨):

```bash
npm install github:Burntgogi/VFXI2VCraft
```

또는 `core/`, `three/`, 필요한 `effects/<id>/` 폴더만 프로젝트로 직접 복사해 사용할 수 있습니다.

```js
// 패키지 설치 시
import { createHostEffect, restoreVisibleGLSL } from "vfxi2vcraft/three";
import { createEffect } from "vfxi2vcraft/effects/elara_fireball";
import { cast, boxRay } from "vfxi2vcraft/cast";

// 소스 직접 복사 시
import { createHostEffect, restoreVisibleGLSL } from "./three/stage.mjs";
import { createEffect } from "./effects/elara_fireball/effect.mjs";
import { cast, boxRay } from "./three/cast.mjs";
```

## 사용법

### 호스트 연동 계약

- **렌더러와 깊이 버퍼:** WebGL 2, Three.js `^0.182.0`, 표준 WebGL 깊이 버퍼가 필요합니다. `createHostEffect()`와 `createStage()`는 로그 깊이·역방향 깊이 버퍼를 부착 전에 거부합니다.
- **좌표와 액터:** `fx.group`은 항등 변환 씬에 부착합니다. `caster`, `target`, `casterTip`, `victims`(0–128명 레코드 배열 또는 `target` 기준으로 배치되는 숫자)는 월드 좌표 `[x, y, z]` 또는 `{ x, y, z }` / `THREE.Vector3`로 전달합니다.
- **시드와 팔레트:** 검증된 캡처와 동일한 노이즈를 얻으려면 각 효과의 `brief.seed`(Fireball `1729`, Meteor·Tide `2049`)를 명시적으로 전달합니다. Fireball과 Meteor는 `createHostEffect()`의 선택적 `palette` 오버라이드를 지원합니다.
- **색공간:** ACES 톤 매핑 기반 sRGB 출력은 `"srgb"`, 선형 출력 대상의 직접 팔레트 출력은 `"linear"`를 선택합니다. 런타임은 호스트 렌더러 상태를 변경하지 않습니다.
- **캐릭터 식별성 복원:** `vfxi2vcraft/three`에서 `restoreVisibleGLSL`을 가져옵니다. 투명한 검은 배경에 MSAA로 조명을 받은 캐릭터를 렌더링하고, 벽과 불투명 효과는 원래 정점 변환과 깊이 검사를 유지한 채 RGBA에 0을 기록합니다. 캐릭터에 붙은 발광은 스텐실 안에서만 더합니다. 점유율 `m > 0`일 때 `actor.rgb / m`으로 프리멀티플라이를 푼 뒤 톤 매핑과 출력 변환을 적용하고, 블룸 이후 `restoreVisible(finalRGB, actorRGB, m, cues.readability.restoreGain)`을 호출합니다. 점유율이 0인 픽셀은 그대로 둡니다.

<details>
<summary>제작 및 검증용 CLI 명령어 보기</summary>

| 작업 | 명령어 |
| --- | --- |
| 속성·불변식 테스트 전체 실행 | `npm test` |
| 런타임·효과 전체 정적 린트 | `node run.mjs lint` |
| 대상 0–128명, 4-LOD, 4-반응 스트레스 스윕 | `node run.mjs stress abyssal_tide` |
| 헤드리스 Chrome WebGL 2 전체 검증 | `node run.mjs verify elara_fireball` |
| 실시간 대화형 Studio 실행 | `node run.mjs studio` |
| 저장소 외부에 프로비넌스 검증 리뷰 번들 생성 | `node run.mjs review-bundle abyssal_tide --out ../vfxi2vcraft-reviews/abyssal_tide --gpu-sheets out/verify/abyssal_tide/gpu_sheet_iso.png,out/verify/abyssal_tide/gpu_cameras.png` |
| 독립 리뷰어 판정 검증 | `node run.mjs review-verify abyssal_tide --bundle ../vfxi2vcraft-reviews/abyssal_tide` |

외부 프로젝트 디렉터리를 대상으로 실행할 때는 `--root <dir>`를 함께 전달합니다.

</details>

## 제작 기준

| 런타임이 강제하는 항목 | 호스트 게임이 담당하는 항목 |
| --- | --- |
| 키 격리 PRNG와 절대 시간 평가(`sample(t, frame)`) | 게임 루프, 시뮬레이션 시계, 피격 판정과 대미지 처리 |
| GPU 리소스 누수 0건 및 대여 `depthTexture` 보호 | 캐릭터, 리그, 아레나 지오메트리, 조명, 카메라 투영 |
| 표준 깊이 검사 볼륨(`BackSide` + `gl_FragDepth`, Z-bias 금지) | 불투명 프리패스, 블룸, 톤 매핑, 후처리 합성 |
| O(1) 드로 콜(`<= 8`), 사전 할당 버퍼, 유한 속성값 | 프레임 페이싱, LOD 정책 선택, 사운드·카메라 셰이크 |
| `verify_report.json` 빌드·시트 해시에 묶인 소스 없는 리뷰 번들 | 독립 리뷰어 세션과 최종 시각 승인 |

전체 3단계 제작 절차와 `brief.json` 규격은 [SKILL.md](SKILL.md)를 참고하세요.

## 확인한 범위

Node 22.23.5, Three.js `0.182.0`, 헤드리스 Chrome WebGL 2(ANGLE D3D11 / AMD Radeon RX 7900 GRE) 환경에서 확인했습니다.

- **자동 테스트:** `test/invariants.test.mjs`와 `test/properties.test.mjs`의 92건이 Three.js 경고 0건으로 통과합니다.
- **린트와 패키징:** `node run.mjs lint`가 소스 19개(`core/`, `three/`, `studio/`, `run.mjs`, 효과 3종)에서 오류 0건·경고 0건을 기록합니다. `npm pack --dry-run`은 필수 라이선스·고지 파일을 포함해 경고 없이 타르볼을 생성합니다.
- **실 GPU 게이트:** 기본 효과 3종 모두 `node run.mjs verify <id>`에서 4개 카메라(`iso`, `topdown`, `orbit`, `shoulder`)·LOD 0–3 재생성/역순 탐색 `maxDiff = 0`, `changedPixels = 0`, 실루엣 유지율 `>= 75%`, 백색 포화 `<= 1%`, 마스크 밖 복원 변경 픽셀 `0`, 폭발 +220 ms 중심 불투명도 `> 60%`(Fireball·Meteor), 보라/주황 혼입 `0%`(Tide), GPU 리소스 누수 `0`을 통과했습니다.

이 자동 게이트는 로컬 WebGL 2 GPU 백엔드에서의 결정론적 리플레이, 예산 준수, 식별성 지표를 검증하며 상태를 `GPU_VERIFIED_AWAITING_REVIEW`로 기록합니다. 최종 `PASS` 판정에는 [review.md](review.md) 기준에 따른 별도 리뷰어 세션의 시각 검토가 필요합니다. Unity, Godot, Unreal은 `brief.json`, `SKILL.md`, `review.md` 계약을 공유하지만 해당 엔진용 네이티브 캡처 하네스는 포함되어 있지 않습니다.

## 참고 자료 및 감사

아래 X(트위터) 게시물과 오픈소스 저장소에서 3단계 VFX 제작 워크플로우, 런타임 계약, 문서 구성을 참고했습니다. `VFXI2VCraft`의 소스 코드와 기본 효과는 모두 새로 작성했습니다.

| 출처 | 참고한 내용 |
| --- | --- |
| **Kevin Ngo** ([@kevin_t_ngo](https://x.com/kevin_t_ngo)) — [X 게시물](https://x.com/kevin_t_ngo/status/2133664950212342063) | 키프레임 → 다중 테이크 I2V → 실시간 GLSL 재구현으로 이어지는 3단계 VFX 제작 루프 |
| **SunneV** ([@_SunneV_](https://x.com/_SunneV_)) — [X 게시물](https://x.com/_SunneV_/status/2134096327571042772) · [Eteru-ThreeJS-VFX](https://github.com/SunneV/Eteru-ThreeJS-VFX) | 브라우저 Three.js VFX 스튜디오 구성, 전투 피격 반응 테스트, 절차적 VFX 개념 |
| [888wing/pixel-vfx-codex](https://github.com/888wing/pixel-vfx-codex) | 정직한 히트박스 계약, 대규모 군중 스케일 스트레스 검증, 멀티 카메라 점검 |
| [wass08/wawa-vfx](https://github.com/wass08/wawa-vfx) · [mustache-dev/Three-VFX](https://github.com/mustache-dev/Three-VFX) | 호스트 결합형 Three.js VFX API 설계와 사전 할당 인스턴스 버퍼 재사용 패턴 |
| [verekia/tslfx](https://github.com/verekia/tslfx) · [jarl-opensource/drakkar-vfx](https://github.com/jarl-opensource/drakkar-vfx) | Three.js용 절차적 SDF 셰이더 유틸리티와 레이어 격리 편집 아이디어 |
| [mrdoob/three.js](https://github.com/mrdoob/three.js) | 런타임과 Studio가 사용하는 피어 WebGL 2 3D 렌더링 라이브러리(`three ^0.182.0`) |
| [Burntgogi/ai-slop-thresher](https://github.com/Burntgogi/ai-slop-thresher) | README 전면 구성, Shields.io 배지 스타일, 한영 구조, 검증 범위 표기 형식 |
| [Burntgogi/Serio-Public-License](https://github.com/Burntgogi/Serio-Public-License) · [the-shop/mitnc](https://github.com/the-shop/mitnc) | `Serio Public License — Permissive 1.2` 라이선스 원문과 배제·시정 조항 |

워크플로우, 코드, 라이선스 문안을 공개해 주신 **Kevin Ngo**, **SunneV**, **The Shop**을 비롯한 모든 참고 프로젝트의 작성자와 기여자분들께 감사드립니다. 확인한 리비전, 라이선스, 하위 영감 클립 출처(`@Yandii01`, `@HoshiiiNooooo`)는 [ATTRIBUTIONS.md](ATTRIBUTIONS.md)에 기록했습니다.

## 라이선스

**Serio Public License — Permissive 1.2** (`SE-PL-P-1.2`, `SPDX-License-Identifier: LicenseRef-Serio-Permissive-1.2`)로 배포합니다. 고지 보존, 변경 표시, 제6조 Anthropic 및 관련 당사자 배제 조건을 지키는 범위에서 상업적·비상업적 이용이 허용됩니다.

영문 정본은 [licenses/Permissive-1.2.md](licenses/Permissive-1.2.md)([LICENSE](LICENSE)에 전문 수록)이며, 비공식 한국어 참고 번역본은 [licenses/Permissive-1.2.ko.md](licenses/Permissive-1.2.ko.md)에 있습니다. 저작권 고지, 라이선스 문안 출처, 참고 자료 범위는 [NOTICE.md](NOTICE.md)와 [ATTRIBUTIONS.md](ATTRIBUTIONS.md)를 확인해 주세요. 참고 프로젝트의 저작권과 라이선스는 각 원저작자에게 남습니다.

## 문서

[English README](README.md) · [불변 조건과 증명](docs/INVARIANTS.md) · [제작 가이드](SKILL.md) · [리뷰 기준](review.md) · [출처 및 감사](ATTRIBUTIONS.md) · [고지](NOTICE.md)

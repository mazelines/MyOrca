# UpscaleCanva — Orca IDE Plugin (`v0.7.1`)

> **플러그인 키**: `jplee.upscale-canva` · **실행 모드**: `trusted-worker` · **최소 Orca**: `>= 1.4.291` · **네트워크 포트**: `0개 (무포트)`

로컬 **NVIDIA CUDA Real-ESRGAN 2배 AI 이미지 업스케일러**를 별도 웹 서버(`Start-Web.cmd`)나 포트 개방 없이 **Orca IDE 안에서 바로 사용**할 수 있는 전용 플러그인입니다.

- **스탠드얼론과 동일한 UI**를 Orca **상단 탭 바 `+` 메뉴(넓은 새 탭 작업실 `.upscalecanva`)**와 **우측 사이드바 패널** 양쪽으로 제공합니다. (열려 있는 모든 `.upscalecanva` 탭과 사이드바는 하나의 전역 공유 워커 큐를 실시간으로 함께 표시합니다.)
- **Orca 세션 및 봇**에서 내장 `upscale-canva` MCP 도구 또는 자동 생성되는 CLI(`%LOCALAPPDATA%\OrcaUpscaleCanva\upscale-canva.cmd`)로 직접 업스케일을 지시하고, 결과를 호출한 세션으로 바로 회신받을 수 있습니다.
- **HTTP 서버·포트 없이** 플러그인 워커가 **병렬 GPU 큐(`1~8`)**를 직접 관리하므로, 동기 호출(`wait: true`)과 비동기 백그라운드 위임(`wait: false`), 리미트 초과 시 2단계 큐 상태 회신(대기 1회·처리 전환 1회)을 모두 안정적으로 지원합니다.

---

## 1. 시스템 요구 사항

- **OS / GPU**: Windows x64 + CUDA 호환 NVIDIA GPU 및 그래픽 드라이버 (CPU 폴백 비활성, CUDA 전용)
- **Orca IDE**: `>= 1.4.291`
- **디스크 여유 공간**: 최초 런타임 자동 설치 시 약 8~12GB (플러그인이 `%LOCALAPPDATA%\OrcaUpscaleCanva`에 독립 관리하며 외부 개발 폴더에 의존하지 않음)

---

## 2. 설치 방법

### 2-1. Orca 플러그인 설치 (Gitea 카탈로그)

```powershell
# 1) 커스텀 플러그인 카탈로그 추가 (최초 1회)
orca plugin catalog add https://mazeline-db01.tail7bceb8.ts.net/jplee/Orca-Custom-Plugin.git --json
# 안내된 --approve <cat1-...> 옵션을 붙여 승인

# 2) 플러그인 설치
orca plugin install jplee.upscale-canva --json
# 안내된 권한과 --approve <ap1-...> 옵션을 붙여 승인

# 3) 업데이트 / 제거
orca plugin update jplee.upscale-canva --json
orca plugin uninstall jplee.upscale-canva --json
```

설치 후 확인:
- 탭 바 **`+` 메뉴**: **UpscaleCanva 작업실**(`U` 아이콘) 자동 등록 → 클릭 시 메인 영역에 넓은 새 탭으로 실행
- 우측 사이드바: **UpscaleCanva** 패널 아이콘 표시
- 하단 상태바: **⚡ UpscaleCanva** 상태 표시
- **Settings → MCP servers → From plugins**: **`upscale-canva`** 자동 등록 (`enabledForNewWorkspaces: true`)

### 2-2. 로컬 CUDA AI 런타임 설치 (최초 1회 · 플러그인 자체 관리)

플러그인 패키지 자체는 약 280KB로 가볍고, 대용량 Python `.venv`와 Real-ESRGAN 모델은 **플러그인이 직접 관리하는 `%LOCALAPPDATA%\OrcaUpscaleCanva` 폴더**에 독립 설치·유지됩니다. (외부 개발 폴더나 사전 Python 설치에 의존하지 않으므로 어떤 Windows x64 + NVIDIA GPU PC에서도 동일하게 동작합니다.)

1. **원클릭 자동 설치 (권장)**:
   - 상단 탭 바 **`+` → UpscaleCanva 작업실** 또는 우측 사이드바 **UpscaleCanva** 패널을 열고 상단의 **로컬 AI 런타임 자동 설치** 버튼을 클릭합니다. (또는 명령 팔레트에서 `UpscaleCanva: 로컬 CUDA 런타임 설치/복구` 실행, 또는 MCP `setup_upscaler_runtime` 호출)
   - 플러그인에 내장된 설치 스크립트가 `%LOCALAPPDATA%\OrcaUpscaleCanva`에 `uv`, Python `3.10.20`, CUDA PyTorch `2.7.0+cu128`, `spandrel`, Real-ESRGAN 모델 2종을 SHA-256 검증과 함께 자동 구성합니다.
2. **다른 드라이브에 설치하고 싶을 때 (선택)**:
   - 설치 전 패널 상단 경로 입력칸 또는 **Settings → Plugins → UpscaleCanva → 런타임 설치 폴더 경로(`runtimeRoot`)**에 원하는 경로(예: `D:\OrcaUpscaleCanva`)를 입력하고 **설치 경로 적용** 후 **로컬 AI 런타임 자동 설치**를 누르세요.

---

## 3. UI 사용법 (새 탭 작업실 & 사이드바 패널)

- **메인 새 탭으로 넓게 열기 (추천)**: 상단 탭 바 **`+` 버튼** → **`U` (UpscaleCanva 작업실)** 클릭 시 스탠드얼론과 동일한 넓은 2열 화면으로 열립니다.
- **우측 사이드바로 열기**: 우측 사이드바에서 **UpscaleCanva** 탭을 엽니다. (또는 `orca plugin open jplee.upscale-canva --panel studio`)

### 01 이미지 등록
- **파일 추가**: PNG / JPEG / WebP 파일을 클릭 선택하거나 드래그 앤 드롭 (파일당 최대 32MB · 1,600만 픽셀 이하 · 한 번에 최대 8장)
- **클립보드 붙여넣기**: `Ctrl+V` 또는 등록 영역 **우클릭 → 클립보드 이미지 붙여넣기**
- **확대 모델 선택**:
  - **기본 2배 (추천)**: `RealESRGAN_x2plus` — AI가 직접 2배 확대
  - **애니메이션 선화**: `RealESRGAN_x4plus_anime_6B` — AI 4배 확대 후 Lanczos로 2배 축소
  - **두 모델 비교**: 같은 원본으로 두 모델 결과를 모두 생성해 A/B 비교
- **처리 설정 (`▶ 처리 설정 · 타일 · 병렬 · 메모리`)**:
  - **타일 크기**: `32` / `64` / `128` / `256 (기본)` / `512` (VRAM 부족 시 자동으로 타일을 줄여 재시도)
  - **동시 GPU 병렬 리미트**: `1`~`8` 선택 가능 (기본 `2`). 패널에서 변경하면 즉시 저장·적용되며 Orca 설정 화면과 양방향 동기화됩니다.

### 02 작업 내역 (`LIVE`)
- 패널에서 등록한 작업뿐 아니라 **Orca 세션·봇이 MCP로 요청한 작업도 실시간으로 함께 표시**됩니다. (봇 요청은 보라색 호출자 배지로 구분)
- 작업 내역의 **삭제** 버튼은 목록 기록만 지우며, 디스크에 저장된 원본·결과 PNG 파일은 보존합니다.

### 03 결과 비교
- 완료된 작업 카드를 클릭하면 원본과 AI 2배 결과를 나란히 비교할 수 있습니다.
- **확대·이동 연동**: `전체 보기` / `2×` / `4×` / `8×` 버튼 또는 이미지 위 **우클릭 → 이 지점 확대 비교** 후 드래그·화살표 키로 양쪽 동일 영역을 정밀 검수합니다.
- **내보내기**:
  - **PNG 다운로드 ↓**: 원본 ICC 프로파일과 알파 채널을 보존한 8비트 2배 PNG 저장 (`orca.files.saveAs`)
  - **클립보드 복사**: 결과 PNG 전체를 클립보드에 직접 복사
  - **경로 복사**: 로컬 결과 파일의 절대 경로를 복사해 채팅/세션에 바로 붙여넣기

---

## 4. Orca 세션 및 봇에서 호출하기 (MCP)

플러그인이 활성화되면 Orca가 **`upscale-canva` MCP 서버를 새 세션과 봇에 자동 연결**합니다. (플러그인 설치 전에 이미 열려 있던 세션/봇은 새 세션으로 시작하거나 **Settings → MCP servers → From plugins**에서 `upscale-canva` 활성화 여부를 확인하세요.)

### 4-1. 자연어 지시 예시

- **단일 업스케일 후 바로 결과 회신 (`wait: true` 기본값)**
  > `assets/hero.png`를 `upscale-canva`로 2배 업스케일해서 `assets/hero_2x.png`에 저장하고 결과 알려줘.
- **애니메이션 선화 모델 또는 두 모델 비교**
  > `character.png`를 `upscale-canva`의 `RealESRGAN_x4plus_anime_6B` 모델(또는 `both`)로 2배 확대해줘.
- **여러 장 일괄 병렬 업스케일 (최대 8장)**
  > `drafts/` 안의 PNG 4장을 `upscale_batch`로 한꺼번에 2배 업스케일해서 `final/` 폴더에 저장해줘.
- **비동기 위임 (업스케일 도는 동안 봇이 다른 작업 병행)**
  > `upscale_image`를 `wait: false`로 플러그인 워커 큐에 넣어두고 다른 작업 먼저 진행한 뒤, 나중에 `get_upscale_job`으로 결과 가져와줘.

### 4-2. 봇 지침(Bot Instructions / System Prompt) 권장 템플릿

```text
이미지 2배 업스케일이 필요할 때는 `upscale-canva` MCP의 `upscale_image` 또는 `upscale_batch` 도구를 사용한다.
- 열려 있는 `.upscalecanva` 탭(`untitled.upscalecanva` 등)과 사이드바 패널은 모두 동일한 전역 공유 워커 큐를 실시간으로 보여준다. 탭/포트 탐색이나 새 `.upscalecanva` 파일 생성 없이 `list_upscale_jobs` / `upscale_image`를 바로 호출하면 열려 있는 작업실에 즉시 반영된다.
- `inputPath`에 원본 이미지 경로(절대 경로 또는 워크스페이스 상대 경로), `outputPath`에 저장할 경로 또는 폴더를 지정한다.
- 일반 원화는 `RealESRGAN_x2plus`, 애니메이션/선화는 `RealESRGAN_x4plus_anime_6B`, 비교가 필요하면 `both`를 사용한다.
- `callerLabel`에 내 봇 이름을 넣어 작업 내역에서 구분되게 한다.
- 결과를 바로 써야 하면 `wait: true`(기본값), 다른 작업을 병행하려면 `wait: false`로 큐에 맡긴 뒤 `get_upscale_job`으로 회수한다.
- 만약 기존 장기 Codex/Copilot 봇이나 서브워커 등 `upscale-canva` MCP가 아직 연결되지 않은 세션이라면 `%LOCALAPPDATA%\OrcaUpscaleCanva\upscale-canva.cmd` CLI로 동일한 플러그인 워커 큐를 바로 호출할 수 있다.
```

### 4-2b. MCP가 연결되지 않은 기존 봇/터미널용 CLI 폴백 (`upscale-canva.cmd`)

플러그인 설치 전에 생성된 장기 **Codex / Copilot 봇 세션**이나 기존 워크스페이스에서는 Orca의 `enabledForNewWorkspaces` 정책상 `upscale-canva` MCP 도구가 바로 보이지 않을 수 있습니다.

1. **MCP 직접 연결**: **Settings → MCP servers → `upscale-canva`**에서 해당 워크스페이스/에이전트 연결을 켜고 장기 세션을 새로 시작합니다.
2. **즉시 CLI 호출 (세션 재시작 불필요)**: 플러그인 워커가 `%LOCALAPPDATA%\OrcaUpscaleCanva\upscale-canva.cmd`를 자동 생성하므로, 어떤 봇이나 터미널에서도 동일한 병렬 GPU 큐에 바로 작업을 등록할 수 있습니다. (워커에 캐시된 런타임 상태를 재사용하므로 즉시 응답합니다.)

```powershell
# 상태 및 열린 UpscaleCanva 탭 수 확인
& "$env:LOCALAPPDATA\OrcaUpscaleCanva\upscale-canva.cmd" status --json

# 기존 작업 목록 확인
& "$env:LOCALAPPDATA\OrcaUpscaleCanva\upscale-canva.cmd" list --json

# 단일 이미지 2배 업스케일 (완료까지 대기)
& "$env:LOCALAPPDATA\OrcaUpscaleCanva\upscale-canva.cmd" upscale "D:\art\hero.png" --output "D:\art\hero-2x.png" --model RealESRGAN_x4plus_anime_6B --caller "프로듀서 봇" --json

# 비동기 백그라운드 위임 (--no-wait)
& "$env:LOCALAPPDATA\OrcaUpscaleCanva\upscale-canva.cmd" upscale "D:\art\hero.png" --no-wait --json
```

### 4-3. 제공 MCP 도구 레퍼런스

| 도구 | 설명 | 주요 파라미터 |
|---|---|---|
| `upscale_image` | 단일 이미지 2배 업스케일 | `inputPath`(필수), `outputPath`, `model`(`RealESRGAN_x2plus` \| `RealESRGAN_x4plus_anime_6B` \| `both`), `tile`(`32`~`512`), `wait`(기본 `true`), `overwrite`(기본 `false`), `callerLabel`, `replyTerminalId` |
| `upscale_batch` | 최대 8장 병렬 큐 일괄 업스케일 | `inputPaths`(필수 배열), `outputDir`, `model`, `tile`, `wait`(기본 `true`), `overwrite`, `callerLabel`, `replyTerminalId` |
| `get_upscale_job` | 작업 상태·결과 경로 조회 | `jobId`(필수), `wait`(기본 `false`, `true` 시 완료까지 대기) |
| `list_upscale_jobs` | 최근 작업 내역 조회 (패널+봇 통합) | `limit`(기본 `20`), `status`(`queued` \| `running` \| `completed` \| `failed` \| `interrupted`) |
| `get_upscale_status` | GPU·CUDA 런타임·워커 큐 상태 확인 | `refresh`(기본 `false`) |
| `setup_upscaler_runtime` | 새 PC에서 로컬 CUDA 런타임 설치/복구 | `repair`(기본 `false`) |

### 4-4. 병렬 리미트 초과 시 큐 상태 자동 회신 (정확히 2단계 · 각 1회)

동시 실행 중인 작업 수가 `maxConcurrency` 리미트에 도달한 상태에서 추가 요청이 들어오면 자동으로 대기 큐(최대 32건)에 들어가며, 요청한 봇/에이전트에게 아래 두 시점에 **각각 1회씩** 상태 메시지를 회신합니다.

1. **큐 대기 시작 시 (1회)**: `[UpscaleCanva 큐 대기] <파일명> (jobId: ...) — 현재 병렬 처리 한도(2/2)에 도달하여 대기열 1번째로 대기 중입니다.`
2. **대기 → GPU 처리 전환 시 (1회)**: `[UpscaleCanva 처리 시작] <파일명> (jobId: ...) — 대기열에서 GPU 처리 단계로 전환되었습니다. (슬롯 #1, 동시 처리 2/2)`

- `wait: true` 호출 시: MCP `notifications/message` 및 `notifications/progress`로 실시간 회신되고, 최종 응답(`queueEvents`)에도 기록됩니다.
- `wait: false` 호출 시: 즉시 응답에 큐 대기 메시지가 포함되며, `replyTerminalId`를 넘긴 경우 워커가 **대기 1회 → 처리 시작 1회 → 완료**를 해당 터미널로 자동 회신합니다.

---

## 5. 설정 변경 위치 및 옵션 안내

### 설정 변경하는 곳 (2가지 방법 · 양방향 동기화)

1. **작업실 UI에서 바로 변경 (가장 빠름 · 병렬 리미트/타일)**:
   - 새 탭 작업실(`+` 메뉴 → `U`) 또는 우측 사이드바 **UpscaleCanva** → `01 이미지 등록` 아래 **`▶ 처리 설정 (타일 · 병렬 · 메모리)`** 펼치기 → **`동시 GPU 병렬 리미트`**(`1`~`8`) 선택 시 즉시 저장·적용됩니다.
2. **Orca 설정 화면에서 전체 설정 변경**:
   - **Settings(설정) → Plugins(플러그인)** 목록에서 **`UpscaleCanva` 카드를 클릭해 상세 페이지로 진입** → 아래쪽 **Settings** 섹션에서 아래 6개 항목을 모두 변경할 수 있습니다.

### GPU VRAM별 동시 병렬 리미트(`maxConcurrency`) 권장값

Real-ESRGAN `float32` (`tile 256`) 기준 작업당 약 1.5~3.0 GB VRAM을 사용합니다.

| GPU VRAM | 권장 `maxConcurrency` | 비고 |
|---|---|---|
| 8 GB | `1` | 직렬 처리 권장 |
| 12 ~ 16 GB | `2 ~ 3` | 안정적인 병렬 처리 |
| RTX 4090 (24 GB) | **`2 ~ 4` 권장** | 다른 GPU 작업 병행 시 `2~3`, 업스케일 전용 시 `4~6` (최대 `8`까지 설정 가능) |

### 전체 설정 항목

| 설정 키 | 기본값 | 설명 |
|---|---|---|
| `runtimeRoot` | `""` (`%LOCALAPPDATA%\OrcaUpscaleCanva`) | 플러그인이 직접 관리하는 Python `.venv`·모델 설치 폴더 경로 (다른 드라이브로 옮길 때만 지정) |
| `dataRoot` | `%LOCALAPPDATA%\OrcaUpscaleCanva\data` | 업로드 원본, 확대 PNG, 작업 기록 저장 경로 |
| `defaultModel` | `RealESRGAN_x2plus` | 패널·MCP 기본 확대 모델 |
| `defaultTile` | `256` | 기본 CUDA 타일 크기 (`32`~`512`) |
| `maxConcurrency` | `2` | 동시 실행할 최대 GPU 병렬 처리 리미트 (`1`~`8`). 초과 요청은 대기 큐(최대 32건)에서 관리하며 대기 1회·처리 전환 1회 회신 |
| `notifyOnComplete` | `true` | 작업 완료·실패 시 데스크톱 알림 표시 여부 |

### 명령 팔레트 커맨드
- `UpscaleCanva: 런타임 및 MCP 상태 보기` (하단 상태바 `⚡ UpscaleCanva` 클릭 시 실행)
- `UpscaleCanva: 로컬 CUDA 런타임 설치/복구`
- `UpscaleCanva: 이미지 업스케일 실행`
- `UpscaleCanva: 완료된 작업 내역 비우기`

---

## 6. 아키텍처 및 디렉터리 구조

```text
[Orca 새 탭 작업실 (.upscalecanva) / 사이드바 패널 UI] ──(orca.plugin.request/post + 가시 탭 자동 동기화)──┐
                                                                                                         ▼
                                                                             ┌───────────────────────────────────────┐
                                                                             │       Orca Plugin Worker (Node)       │
                                                                             │  • 병렬 GPU 큐 직접 소유/관리 (1~8)    │
                                                                             │  • 슬롯 파일 락 (slot-0..N)           │
                                                                             │  • worker.json 런타임·열린 뷰 캐시     │
                                                                             │  • fs.watch 실시간 UI·상태바 동기화    │
                                                                             └───────────────▲───────────────▲───────┘
                                                                                             │ (공유 디스크 큐 · 포트 0개)
[Orca 세션 / 봇 (MCP 연결)]  ──(온디맨드 stdio MCP)──► [src/mcp-stdio.mjs] ──────────────────┘               │
[기존 Codex/봇 / 터미널 CLI] ──(upscale-canva.cmd)───► [src/cli.mjs] ────────────────────────────────────────┘
```

- **무포트**: HTTP 서버나 열린 TCP 포트가 전혀 없습니다.
- **워커 소유 병렬 큐 & 즉시 응답**: `wait: false` 비동기 호출 후 `stdio` MCP/CLI 프로세스가 바로 종료되어도 Orca 플러그인 워커가 끝까지 GPU 처리를 완료하며, 워커 하트비트(`queue/worker.json`)에 캐시된 CUDA 런타임과 연결 뷰 수(`connectedViews`)를 재사용해 상태 조회가 약 0.1초 내에 응답합니다.
- **원본 보존·품질 유지**: 16비트·멀티프레임 입력은 안전하게 거부하며, 8비트 RGB/RGBA의 ICC 프로파일 보존·알파 채널 별도 Lanczos 확대·얼굴 복원/추가 샤프닝 미적용 원칙을 유지합니다.

### 플러그인 파일 구성

```text
OrcaUpscaleCanva/
├── orca-plugin.json           # Orca Plugin Manifest v2 (panels, customEditors, newFiles, mcpServers, settings)
├── templates/
│   └── studio.upscalecanva    # 탭 바 '+' 메뉴용 공유 큐 안내 포함 작업실 템플릿
├── panel/                     # 새 탭 작업실 / 사이드바 공용 스탠드얼론 동급 UI (HTML/CSS/JS)
├── src/
│   ├── worker.mjs             # Orca 플러그인 워커 (병렬 GPU 큐, 하트비트, 포인터/CLI 심 생성)
│   ├── engine.mjs             # 디스크 공유 큐, 슬롯 락 스케줄러, 2단계 큐 알림
│   ├── gpu-lock.mjs           # 동시성 1~8 GPU 슬롯 파일 락 풀
│   ├── mcp-stdio.mjs          # 온디맨드 무포트 stdio MCP 서버
│   ├── cli.mjs                # MCP 미연결 봇/터미널용 CLI (upscale-canva.cmd)
│   ├── runtime.mjs            # 로컬 CUDA Python/모델 자동 탐지 및 설치기
│   └── worker.test.ts         # 단위 테스트 (orca plugin test)
└── scripts/                   # Real-ESRGAN CUDA 추론, 이미지 검사, 런타임 설치 스크립트
```

---

## 7. 문제 해결 및 개발 명령

- **플러그인 로그 확인**: `orca plugin logs jplee.upscale-canva --json`
- **워커 재시작**: `orca plugin restart jplee.upscale-canva --json`
- **MCP 등록 확인**: `orca mcp list --json`
- **CLI 상태 즉시 확인**: `& "$env:LOCALAPPDATA\OrcaUpscaleCanva\upscale-canva.cmd" status --json`
- **로컬 검증·테스트 (저장소 루트 기준)**:
  ```powershell
  orca plugin validate .\OrcaUpscaleCanva --json
  orca plugin test .\OrcaUpscaleCanva --json
  orca plugin check .\OrcaUpscaleCanva --json
  ```

# UpscaleCanva — Orca IDE Plugin

로컬 NVIDIA CUDA **Real-ESRGAN 2배 AI 이미지 업스케일러**를 별도 웹 서버·포트 개방 없이 Orca IDE 안에서 바로 사용할 수 있는 플러그인입니다.

## 아키텍처 (무포트 · 플러그인 워커 병렬 GPU 큐 · 온디맨드 stdio MCP)

- **열리는 HTTP 포트 0개**: 스탠드얼론 웹 서버나 로컬 HTTP MCP 포트 없이 동작합니다.
- **플러그인 워커가 직접 관리하는 병렬 GPU 큐 (`maxConcurrency`, 기본 `2`, 설정에서 `1~4` 조정 가능)**:
  - 사이드바 UI와 여러 세션·봇이 요청한 작업을 모두 Orca 플러그인 워커(`src/worker.mjs`)가 직접 큐 관리하고 병렬 실행합니다.
  - 슬롯 파일 락(`queue/slots/slot-*.lock`)으로 동시 실행 상한을 안전하게 제어하며, VRAM 부족 시 `upscale.py`가 타일 크기를 자동으로 줄여 재시도합니다.
- **진짜 비동기 위임(`wait: false`) 지원**:
  - 봇이 `upscale_image(..., wait: false)`를 호출하면 경량 `stdio` MCP가 플러그인 워커 큐에 작업을 등록하고 즉시 `jobId`를 반환합니다.
  - 이후 `stdio` MCP 프로세스가 종료되어도 **Orca 플러그인 워커가 끝까지 GPU 처리를 완료**하고 결과 파일 저장·패널 `LIVE` 갱신·데스크톱 알림·선택적 `replyTerminalId` 자동 회신까지 수행합니다.
  - 봇은 다른 작업을 계속 진행하다가 필요할 때 `get_upscale_job({ jobId })`로 결과를 조회할 수 있습니다.

## 주요 기능

1. **스탠드얼론과 동일한 사이드바 UI (`UpscaleCanva` 패널)**
   - PNG / JPEG / WebP 파일 선택, 드래그 앤 드롭, 클립보드 붙여넣기 (`Ctrl+V` 및 우클릭 메뉴)
   - 모델 선택: 기본 2배 (`RealESRGAN_x2plus`), 애니메이션 선화 (`RealESRGAN_x4plus_anime_6B`), 두 모델 비교 (`both`)
   - 타일 크기 설정 및 동시 GPU 병렬 처리 수 설정 (Orca Settings → Plugins → UpscaleCanva)
   - 실시간 작업 대기열 및 내역 (`LIVE` 동기화, 패널 요청과 세션/봇 MCP 요청 모두 표시)
   - 양쪽 확대·이동이 연동되는 `원본 vs AI 2×` 비교 뷰어 (`전체 보기`, `2×`, `4×`, `8×`, 우클릭 확대 비교)
   - 8비트 RGB/RGBA ICC 보존, 알파 채널 별도 확대, PNG 저장(`orca.files.saveAs`), 클립보드 복사, 결과 경로 복사

2. **세션·봇 직접 호출 및 결과 회신 (`stdio` MCP 도구)**
   - `upscale_image`: 단일 이미지 2배 업스케일 (`wait: true` 즉시 회신 / `wait: false` 워커 비동기 위임)
   - `upscale_batch`: 최대 8장 병렬 큐 일괄 업스케일
   - `get_upscale_job`: 비동기 작업 상태/결과 조회 (`wait: true`로 완료 대기 가능)
   - `list_upscale_jobs`: 최근 작업 내역 조회
   - `get_upscale_status`: CUDA GPU, 플러그인 워커 큐 상태, 동시성 설정 조회
   - `setup_upscaler_runtime`: 새 PC에서 로컬 CUDA 런타임 설치 실행

## 개발 및 테스트

```powershell
orca plugin validate .\OrcaUpscaleCanva --json
orca plugin test .\OrcaUpscaleCanva --json
orca plugin dev load .\OrcaUpscaleCanva --json
```

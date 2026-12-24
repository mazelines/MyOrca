# UpscaleCanva — Orca IDE Plugin

로컬 NVIDIA CUDA **Real-ESRGAN 2배 AI 이미지 업스케일러**를 별도 웹 서버·포트 개방 없이 Orca IDE 안에서 바로 사용할 수 있는 플러그인입니다.

## 아키텍처 (무포트 · 온디맨드 stdio MCP · 파일 락 단일 GPU 큐)

- **열리는 HTTP 포트 0개**: 기존 스탠드얼론 웹 서버(`127.0.0.1:7860`)나 로컬 HTTP MCP 포트 없이 동작합니다.
- **세션·봇 온디맨드 `stdio` MCP (`upscale-canva`)**: Orca 세션이나 봇이 업스케일을 호출할 때만 경량 Node `stdio` MCP 프로세스가 실행되고 결과를 호출한 세션으로 직접 회신한 뒤 종료됩니다.
- **프로세스 간 파일 락 단일 GPU 큐 (`queue/gpu.lock`)**: 사이드바 UI와 여러 세션·봇이 동시에 요청해도 OS 원자적 배타 파일 락으로 한 번에 하나의 CUDA 추론만 실행해 VRAM 충돌을 원천 차단합니다. (비정상 종료된 프로세스의 고아 락은 PID·하트비트 검사로 자동 회수)
- **실시간 UI ↔ 봇 동기화 (`fs.watch` + 리비전 파일)**: 세션·봇이 실행한 작업이 사이드바 패널 **02 작업 내역**과 Orca 상태바에 즉시 `LIVE` 반영되며, 완료 시 알림 및 선택적 터미널 회신(`replyTerminalId`)도 자동 처리됩니다.

## 주요 기능

1. **스탠드얼론과 동일한 사이드바 UI (`UpscaleCanva` 패널)**
   - PNG / JPEG / WebP 파일 선택, 드래그 앤 드롭, 클립보드 붙여넣기 (`Ctrl+V` 및 우클릭 메뉴)
   - 모델 선택: 기본 2배 (`RealESRGAN_x2plus`), 애니메이션 선화 (`RealESRGAN_x4plus_anime_6B`), 두 모델 비교 (`both`)
   - 타일 크기 설정 및 VRAM 부족 시 자동 타일 축소 재시도
   - 실시간 작업 대기열 및 내역 (`LIVE` 동기화, 패널 요청과 세션/봇 MCP 요청 모두 표시)
   - 양쪽 확대·이동이 연동되는 `원본 vs AI 2×` 비교 뷰어 (`전체 보기`, `2×`, `4×`, `8×`, 우클릭 확대 비교)
   - 8비트 RGB/RGBA ICC 보존, 알파 채널 별도 확대, PNG 저장(`orca.files.saveAs`), 클립보드 복사, 결과 경로 복사

2. **세션·봇 직접 호출 및 결과 회신 (`stdio` MCP 도구)**
   - `upscale_image`: 단일 이미지 2배 업스케일 (`inputPath`는 절대 경로 및 현재 워크스페이스 기준 상대 경로 모두 지원, `wait: true` 기본값으로 결과 경로 즉시 회신, `outputPath` 지정 시 원하는 위치에 직접 저장, `wait: false` + `replyTerminalId` 시 완료 후 터미널 자동 회신)
   - `upscale_batch`: 최대 8장 일괄 업스케일
   - `get_upscale_job`: 비동기 작업 상태/결과 조회 (다른 프로세스가 실행 중인 작업도 디스크 동기화로 대기 가능)
   - `list_upscale_jobs`: 최근 작업 내역 조회
   - `get_upscale_status`: CUDA GPU 및 공유 큐 상태 조회
   - `setup_upscaler_runtime`: 새 PC에서 로컬 CUDA 런타임 설치 실행

3. **기존 설치 자동 재사용 & 새 PC 원클릭 런타임 설치**
   - 기존 `Upscaler` 설치 폴더가 있으면 자동으로 탐지해 재사용하거나, **Settings → Plugins → UpscaleCanva → 런타임 폴더 경로**에서 지정할 수 있습니다.
   - 처음 설치하는 PC에서는 패널 상단의 **로컬 AI 런타임 자동 설치** 버튼(또는 명령 팔레트 `UpscaleCanva: 로컬 CUDA 런타임 설치/복구`)으로 `%LOCALAPPDATA%\OrcaUpscaleCanva`에 자동 구성할 수 있습니다.

## 개발 및 테스트

```powershell
orca plugin validate .\OrcaUpscaleCanva --json
orca plugin test .\OrcaUpscaleCanva --json
orca plugin dev load .\OrcaUpscaleCanva --json
```

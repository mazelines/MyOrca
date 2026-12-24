# UpscaleCanva — Orca IDE Plugin

로컬 NVIDIA CUDA **Real-ESRGAN 2배 AI 이미지 업스케일러**를 별도 웹 서버 실행 없이 Orca IDE 안에서 바로 사용할 수 있는 플러그인입니다.

## 주요 기능

1. **스탠드얼론과 동일한 사이드바 UI (`UpscaleCanva` 패널)**
   - PNG / JPEG / WebP 파일 선택, 드래그 앤 드롭, 클립보드 붙여넣기 (`Ctrl+V` 및 우클릭 메뉴)
   - 모델 선택: 기본 2배 (`RealESRGAN_x2plus`), 애니메이션 선화 (`RealESRGAN_x4plus_anime_6B`), 두 모델 비교 (`both`)
   - 타일 크기 설정 및 VRAM 부족 시 자동 타일 축소 재시도
   - 실시간 작업 대기열 및 내역 (`LIVE` 동기화, 패널 요청과 세션/봇 MCP 요청 모두 표시)
   - 양쪽 확대·이동이 연동되는 `원본 vs AI 2×` 비교 뷰어 (`전체 보기`, `2×`, `4×`, `8×`, 우클릭 확대 비교)
   - 8비트 RGB/RGBA ICC 보존, 알파 채널 별도 확대, PNG 저장(`orca.files.saveAs`), 클립보드 복사, 결과 경로 복사

2. **세션·봇 직접 호출 및 결과 회신 (내장 MCP 서버)**
   - 플러그인이 활성화되면 Orca 워커(`trusted-worker`)가 자동으로 루프백 Streamable HTTP MCP 서버(`http://127.0.0.1:47861/mcp`)를 띄우고 `Settings → MCP servers → From plugins`에 `upscale-canva` 서버를 등록합니다.
   - 별도의 `Start-Web.cmd`를 실행할 필요가 없습니다.
   - Orca의 에이전트 세션이나 봇에서 아래 MCP 도구를 바로 호출해 작업을 지시하고, 완료된 파일 경로와 메타데이터를 호출한 세션으로 즉시 회신받을 수 있습니다.
     - `upscale_image`: 단일 이미지 2배 업스케일 (`wait: true` 기본값으로 완료 후 결과 경로 즉시 회신, `outputPath` 지정 시 원하는 위치로 직접 저장, `wait: false` + `replyTerminalId` 지정 시 완료 후 해당 터미널로 자동 회신)
     - `upscale_batch`: 최대 8장 일괄 업스케일
     - `get_upscale_job`: 비동기 작업 상태/결과 조회
     - `list_upscale_jobs`: 최근 작업 내역 조회
     - `get_upscale_status`: CUDA GPU 및 런타임 상태 조회
     - `setup_upscaler_runtime`: 새 PC에서 로컬 CUDA 런타임 설치 시작

3. **기존 설치 자동 재사용 & 새 PC 원클릭 런타임 설치**
   - 플러그인 패키지 자체는 200KB 미만으로 가볍게 유지되며, 용량이 큰 Python `.venv`와 Real-ESRGAN 모델은 플러그인 외부 경로에 보관합니다.
   - 기존 `Upscaler` 설치 폴더가 있으면 자동으로 탐지해 재사용하거나, **Settings → Plugins → UpscaleCanva → 런타임 폴더 경로**에서 지정할 수 있습니다.
   - 처음 설치하는 PC에서는 패널 상단의 **로컬 AI 런타임 자동 설치** 버튼(또는 명령 팔레트 `UpscaleCanva: 로컬 CUDA 런타임 설치/복구`)으로 `%LOCALAPPDATA%\OrcaUpscaleCanva`에 자동 구성할 수 있습니다.

## 개발 및 테스트

```powershell
orca plugin validate .\OrcaUpscaleCanva --json
orca plugin test .\OrcaUpscaleCanva --json
orca plugin dev load .\OrcaUpscaleCanva --json
```

> 코드 실행(`trusted-worker`, MCP 서버, 패널)이 포함된 플러그인이므로 첫 로드/설치 시 Orca가 승인 지문(`--approve`)을 요구합니다.

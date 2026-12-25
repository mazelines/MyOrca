# Orca Custom Plugins (MazeLine)

**Orca IDE**용 커스텀 플러그인 모노레포입니다. Orca 공식 Plugin SDK (Manifest v2 / Catalog v2) 구조로 관리되며, 사내 Gitea 카탈로그를 통해 다른 PC에서도 몇 줄의 명령으로 설치·업데이트할 수 있습니다.

- **저장소 / 카탈로그 URL**: `https://121.173.111.25/jplee/Orca-Custom-Plugin.git`

---

## 포함된 플러그인

| 디렉터리 | 플러그인 키 | 버전 | 설명 |
|---|---|---|---|
| [`OrcaUpscaleCanva`](./OrcaUpscaleCanva) | `jplee.upscale-canva` | `0.6.0` | 로컬 NVIDIA CUDA Real-ESRGAN 2배 AI 업스케일러 (탭 바 `+` 새 탭 작업실 + 사이드바 UI + 무포트 stdio MCP + CLI 폴백 + 병렬 GPU 리미트 1~8) |
| [`OrcaImageSmartEditor`](./OrcaImageSmartEditor) | `jplee.image-smart-editor` | `0.1.0` | 이미지·경로 붙여넣기, 색 보정, 자르기, 레이어와 펜 작업, 원본 비교, 저장, UpscaleCanva 전송 |

> 각 플러그인의 상세 사용법과 봇/세션 연동 가이드는 개별 폴더의 `README.md`를 참고하세요.
> - [UpscaleCanva 상세 설치·사용 가이드 →](./OrcaUpscaleCanva/README.md)
> - [ImageSmartEditor 사용법과 단축키 →](./OrcaImageSmartEditor/README.md)

---

## 다른 PC의 Orca IDE에 플러그인 설치하기

### 1. 사전 준비 (최초 1회)
- Orca IDE `>= 1.4.291` 설치 및 **Settings → Plugins**에서 플러그인 기능 활성화
- 설치할 PC의 Git에 Gitea 인증이 등록되어 있어야 합니다. (`git ls-remote https://121.173.111.25/jplee/Orca-Custom-Plugin.git`가 비밀번호 프롬프트 없이 통과하면 준비 완료)

### 2. 카탈로그 등록 및 플러그인 설치 (권장)

PowerShell 또는 터미널에서 아래 순서대로 실행합니다.

```powershell
# 1) MazeLine 커스텀 플러그인 카탈로그 등록 (최초 1회)
orca plugin catalog add https://121.173.111.25/jplee/Orca-Custom-Plugin.git --json
# → 출력된 --approve <cat1-...> 지문을 확인하고 같은 명령에 붙여 재실행

# 2) UpscaleCanva 플러그인 설치
orca plugin install jplee.upscale-canva --json
# → 출력된 권한 목록과 --approve <ap1-...> 지문을 확인하고 재실행
```

ImageSmartEditor를 설치하려면 카탈로그에 릴리스가 올라온 뒤 `orca plugin install jplee.image-smart-editor --json`을 실행합니다. 로컬 폴더에서 바로 설치하는 방법은 [전용 README](./OrcaImageSmartEditor/README.md)를 참고하세요.

UpscaleCanva 설치가 끝나면 Orca에 다음 항목이 자동으로 등록됩니다.
- **탭 바 `+` 메뉴**: `U` (**UpscaleCanva 작업실**) — 클릭 시 메인 영역의 넓은 새 탭으로 실행
- **우측 사이드바**: **UpscaleCanva** 패널
- **하단 상태바**: **⚡ UpscaleCanva**
- **Settings → MCP servers → From plugins**: **`upscale-canva`** (세션·봇 자동 연결)

> **병렬 처리 리미트(`1~8`) 변경 위치**:
> - **UI 안에서 바로 변경**: 새 탭 작업실 또는 우측 사이드바 **UpscaleCanva** → `▶ 처리 설정 (타일 · 병렬 · 메모리)` → `동시 GPU 병렬 리미트` 선택 (RTX 4090 24GB 기준 `2~4` 권장)
> - **Orca 설정 화면**: **Settings → Plugins** 목록에서 **`UpscaleCanva` 항목을 클릭해 상세 페이지 진입** → 아래쪽 **Settings** 섹션 (UI 설정과 자동 동기화)

### 3. 플러그인 업데이트 & 삭제

```powershell
# 새 버전으로 업데이트
orca plugin update jplee.upscale-canva --json

# 또는 모든 설치 플러그인 일괄 업데이트
orca plugin update --all --json

# 제거
orca plugin uninstall jplee.upscale-canva --json
```

### 4. 로컬 폴더 개발 모드로 바로 로드 (개발·디버깅용)

저장소를 클론한 PC에서 코드를 수정하며 바로 테스트할 때 사용합니다.

```powershell
orca plugin dev load .\OrcaUpscaleCanva --json
```
또는 Orca 데스크톱 UI에서 **Settings → Plugins → Development folders**에 `OrcaUpscaleCanva` 폴더 경로를 추가합니다.

---

## 새 플러그인 추가 및 배포 워크플로

이 저장소에 새 플러그인을 추가하거나 기존 플러그인을 업데이트할 때는 아래 절차를 따릅니다.

1. 루트 아래 새 폴더(예: `OrcaMyPlugin`)에 `orca-plugin.json` (Manifest v2)을 작성합니다. (`id`는 `orca-`로 시작할 수 없습니다.)
2. 검증 및 테스트를 실행합니다.
   ```powershell
   orca plugin validate .\OrcaMyPlugin --json
   orca plugin test .\OrcaMyPlugin --json
   orca plugin check .\OrcaMyPlugin --json
   ```
3. 플러그인 변경을 먼저 커밋한 뒤, 카탈로그 릴리스 엔트리를 생성합니다.
   ```powershell
   orca plugin release-entry .\OrcaMyPlugin --json
   ```
4. 출력된 `entry`를 루트의 [`orca-catalog.json`](./orca-catalog.json) `releases` 배열 맨 앞에 추가하고 검증합니다.
   ```powershell
   orca plugin validate .\orca-catalog.json --json
   ```
5. `orca-catalog.json`을 커밋하고 `main`에 푸시하면, 다른 PC에서 `orca plugin update`로 바로 받을 수 있습니다.

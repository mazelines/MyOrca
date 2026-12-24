# Orca Custom Plugins (MazeLine)

Orca IDE용 커스텀 플러그인 모노레포입니다. Orca 공식 Plugin SDK (Manifest v2 / Catalog v2) 구조로 관리되며, 다른 PC에서도 Orca 플러그인 방식으로 손쉽게 추가·설치할 수 있습니다.

## 포함된 플러그인

| 디렉터리 | 플러그인 ID | 설명 |
|---|---|---|
| [`OrcaUpscaleCanva`](./OrcaUpscaleCanva) | `upscale-canva` | 로컬 NVIDIA CUDA Real-ESRGAN 2배 업스케일러 (무포트 stdio MCP + 플러그인 워커 병렬 GPU 큐 + 비동기 위임 + 사이드바 UI) |

---

## 다른 PC의 Orca에 플러그인 추가하는 방법

### 방법 1. Orca 플러그인 카탈로그로 추가 (여러 플러그인 관리에 권장)

1. 이 저장소에 플러그인을 커밋·푸시한 뒤, 아래 명령으로 `orca-catalog.json`의 릴리스 항목을 생성해 반영합니다.
   ```powershell
   orca plugin release-entry .\OrcaUpscaleCanva --json
   ```
2. 다른 PC의 Orca에서 카탈로그를 등록하고 원하는 플러그인을 설치합니다.
   ```powershell
   orca plugin catalog add https://121.173.111.25/jplee/Orca-Custom-Plugin.git --json
   orca plugin install jplee.upscale-canva --json
   ```
   *(첫 등록·설치 시 Orca가 권한 확인용 `--approve <fingerprint>`를 출력하면 확인 후 승인합니다.)*

### 방법 2. 로컬 폴더에서 바로 설치 또는 개발 모드로 로드

저장소를 클론한 PC에서 바로 설치하거나 개발 폴더로 연결할 수 있습니다.

```powershell
# 설치 (Orca 관리 폴더로 복사)
orca plugin install .\OrcaUpscaleCanva --json

# 또는 개발 모드로 직접 연결 (수정 시 자동 리로드)
orca plugin dev load .\OrcaUpscaleCanva --json
```

Orca 데스크톱 UI에서는 **Settings → Plugins → Development folders**에서 `OrcaUpscaleCanva` 폴더 경로를 추가해도 됩니다.

---

## 새 플러그인 추가 워크플로

1. 루트 아래 새 폴더(예: `OrcaMyPlugin`)를 만들고 `orca-plugin.json` (Manifest v2)을 작성합니다.
2. `orca plugin validate .\OrcaMyPlugin --json` 및 `orca plugin test .\OrcaMyPlugin --json`으로 검증합니다.
3. 커밋 후 `orca plugin release-entry .\OrcaMyPlugin --json` 출력 내용을 루트의 `orca-catalog.json`에 추가합니다.
4. `orca plugin validate .\orca-catalog.json --json`으로 카탈로그 전체를 검증합니다.

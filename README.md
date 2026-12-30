# MazeLine Orca Custom Plugins

**Orca IDE**에서 바로 설치해 사용할 수 있는 **MazeLine 전용 커스텀 플러그인 팩(Catalog v2)** 저장소입니다.  
사내 워크플로에 맞춘 로컬 도구·UI 패널·새 탭 에디터·에이전트/봇 MCP 연동을 하나의 카탈로그로 묶어, 팀 내 여러 PC에서 일관되게 설치하고 업데이트할 수 있도록 구성했습니다.

- **카탈로그 이름**: `MazeLine Orca Custom Plugins`
- **저장소 / 카탈로그 URL**: `https://mazeline-db01.tail7bceb8.ts.net/jplee/Orca-Custom-Plugin.git`
- **규격**: Orca Plugin Manifest v2 · Catalog v2 (`orca-catalog.json`)

---

## 플러그인 팩 설계 원칙

- **Orca 네이티브 통합**: 별도 외부 웹 서버를 띄우지 않고 Orca의 탭 바 `+` 메뉴, 사이드바 패널, 상태바, 명령 팔레트, 설정 화면에 자연스럽게 통합합니다.
- **세션·봇 퍼스트 연동**: 사람이 UI로 쓰는 기능을 Orca 에이전트 세션과 봇 그룹에서도 MCP 또는 CLI로 그대로 호출하고 결과를 회신받을 수 있게 설계합니다.
- **로컬 자원 중심 & 무포트 지향**: 대용량 AI/로컬 연산은 PC의 하드웨어(GPU 등)를 직접 활용하되 불필요한 로컬 HTTP 포트 개방을 최소화합니다.
- **카탈로그 기반 원클릭 배포**: 사내 Gitea 카탈로그를 한 번만 등록하면, 새 플러그인 추가나 버전 업데이트를 `orca plugin install` / `update`로 즉시 반영할 수 있습니다.

---

## 포함된 플러그인

각 플러그인의 상세 기능, 설정, 봇/세션 사용법은 해당 디렉터리의 전용 `README.md`를 참고하세요.

| 플러그인 | 플러그인 키 | 최신 버전 | 요약 | 상세 문서 |
|---|---|---:|---|---|
| **UpscaleCanva** | `jplee.upscale-canva` | `0.7.1` | 로컬 NVIDIA CUDA Real-ESRGAN 2배 AI 이미지 업스케일러 (새 탭 작업실·사이드바 UI·자체 관리 런타임·무포트 stdio MCP·CLI 폴백·병렬 GPU 큐 1~8) | [`OrcaUpscaleCanva/README.md`](./OrcaUpscaleCanva/README.md) |
| **ImageSmartEditor** | `jplee.image-smart-editor` | `0.1.5` | 이미지 편집 작업실 (레벨·곡선 색 보정, 자르기, 레이어·브러시, 배경 제거, 원본 비교, PNG·JPG·WebP·TGA 저장, UpscaleCanva 전송) | [`OrcaImageSmartEditor/README.md`](./OrcaImageSmartEditor/README.md) |
| **OrcaBotsDoingGraph** | `jplee.bots-doing-graph` | `0.4.1` | 봇 그룹별 세션 그래프, 위임·질문 흐름, 노드 이동과 연결로 위임 지시·추적, 다단계 작업 흐름, 담당 추천, 워커 표시·중지, 작업 진행률, 검색·상태 필터, 봇·세션 바로가기 (Windows, Orca 1.4.325 이상) | [`OrcaBotsDoingGraph/README.md`](./OrcaBotsDoingGraph/README.md) |

> 앞으로 추가되는 커스텀 플러그인도 이 저장소의 최상위 디렉터리 단위로 관리되며, 위 목록과 [`orca-catalog.json`](./orca-catalog.json)에 함께 등록됩니다.

---

## 플러그인 팩 설치 및 관리 방법

### 1. 사전 준비 (최초 1회)

- **Orca IDE**: 각 플러그인이 요구하는 최소 버전 이상 설치 (`Settings → Plugins` 활성화)
- **Gitea 인증**: 설치할 PC의 Git에서 아래 명령이 비밀번호 프롬프트 없이 통과해야 합니다.
  ```powershell
  git ls-remote https://mazeline-db01.tail7bceb8.ts.net/jplee/Orca-Custom-Plugin.git
  ```

### 2. 카탈로그 등록 (PC당 최초 1회)

```powershell
orca plugin catalog add https://mazeline-db01.tail7bceb8.ts.net/jplee/Orca-Custom-Plugin.git --json
# 출력된 --approve <cat1-...> 지문을 확인하고 같은 명령에 붙여 승인
```

### 3. 플러그인 설치 · 업데이트 · 제거

```powershell
# 개별 플러그인 설치 (예: UpscaleCanva)
orca plugin install jplee.upscale-canva --json
# 출력된 권한 목록과 --approve <ap1-...> 지문을 확인하고 승인

# 특정 플러그인 업데이트
orca plugin update jplee.upscale-canva --json

# 설치된 모든 플러그인 일괄 업데이트
orca plugin update --all --json

# 설치된 플러그인 목록 / 상태 확인
orca plugin list --json

# 플러그인 제거
orca plugin uninstall <plugin-key> --json
```

---

## 저장소 구조

```text
OrcaCustomPlugins/
├── README.md                  # 플러그인 팩 전체 소개 및 공통 설치·배포 가이드 (현재 문서)
├── orca-catalog.json          # Orca Catalog v2 매니페스트 (릴리스 커밋·해시·권한 메타데이터)
└── OrcaUpscaleCanva/          # 개별 플러그인 디렉터리
    ├── README.md              # 해당 플러그인 전용 상세 문서
    ├── orca-plugin.json       # Orca Plugin Manifest v2
    └── ...
```

---

## 새 플러그인 추가 및 배포 워크플로

이 저장소에 새 플러그인을 개발하거나 기존 플러그인을 업데이트할 때는 아래 순서를 따릅니다.

1. **디렉터리 구성**: 루트 아래 새 폴더(예: `OrcaMyTool/`)에 `orca-plugin.json` (Manifest v2)과 전용 `README.md`를 작성합니다.
   - 공식 카탈로그 예약 규칙상 플러그인 `id`는 `orca-`로 시작할 수 없습니다.
2. **로컬 개발 로드 (선택)**:
   ```powershell
   orca plugin dev load .\<PluginFolder> --json
   ```
3. **검증 및 테스트**:
   ```powershell
   orca plugin validate .\<PluginFolder> --json
   orca plugin test .\<PluginFolder> --json
   orca plugin check .\<PluginFolder> --json
   ```
4. **플러그인 변경 커밋 후 릴리스 엔트리 생성**:
   ```powershell
   orca plugin release-entry .\<PluginFolder> --json
   ```
5. **카탈로그 갱신 및 검증**:
   - 출력된 `entry`를 루트의 [`orca-catalog.json`](./orca-catalog.json) 해당 플러그인의 `releases` 배열 맨 앞에 추가합니다.
   - 카탈로그 무결성을 검증합니다.
     ```powershell
     orca plugin validate .\orca-catalog.json --json
     ```
6. **커밋 & 푸시**: `orca-catalog.json`과 문서 변경을 `main`에 푸시하면 다른 PC에서 `orca plugin install` / `orca plugin update`로 즉시 반영됩니다.

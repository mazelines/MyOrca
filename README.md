# MazeLine Orca Custom Plugins

Orca에서 에이전트에게 작업을 맡기고, 봇의 진행 상황을 확인하고, Unreal Engine 코드를 탐색하거나 이미지를 편집할 수 있는 플러그인 모음입니다. [GitHub에서 내려받아](https://github.com/mazelines/MyOrca) 필요한 플러그인만 골라 설치하세요.

| 하고 싶은 일 | 플러그인과 사용 예시 | 배포 버전 | 최소 Orca |
| --- | --- | --- | --- |
| 프로젝트별로 열린 세션을 골라 작업 순서와 목표 전달하기 | [Agent Goal Designer](#agentgoaldistributeengine) | `0.3.0` | `1.4.328` |
| 여러 봇이 주고받은 요청과 막힌 작업 찾기 | [OrcaBotsDoingGraph](#orcabotsdoinggraph) | `0.4.1` | `1.4.325` |
| 레이어·색상·구도를 편집하고 원본과 비교하기 | [ImageSmartEditor](#imagesmarteditor) | `0.1.5` | `1.4.291` |
| 로컬 NVIDIA GPU로 이미지를 2배 확대하기 | [UpscaleCanva](#upscalecanva) | `0.7.1` | `1.4.291` |
| Unreal Engine C++ 함수의 호출 경로와 블루프린트 참조 찾기 | [UnrealCodeGraph](#unrealcodegraph) | `0.1.0` | `1.4.291` |

[최근 변경 사항](#최근-변경-사항) · [Codex·Claude Code에 설치 맡기기](#에이전트에게-설치-맡기기) · [직접 설치하기](#직접-설치하기) · [업데이트와 관리](#업데이트와-관리) · [개발판](#개발판) · [재배포 허락](#재배포-허락) · [기여하기](#기여하기)

## 최근 변경 사항

**2027년 1월 2일 · Agent Goal Designer 0.3.0**에서 스크린샷을 작업 목표에 붙여넣고 해당 위치를 가리키며 지시할 수 있습니다. [이미지 두 장을 첨부한 화면](./docs/screenshots/goal-images.png)에서 입력 예시를 확인하세요.

업데이트 후에는 다음 세 가지 동작을 확인하세요.

| 실행한 작업 | 결과 | 사용자가 확인할 사항 |
| --- | --- | --- |
| [Goal 문서 저장](#agentgoaldistributeengine) | 로컬 Git 작업공간에서 저장한 `.agoal` 하나만 스테이징합니다. 첨부 이미지도 들어갑니다. | 커밋·푸시는 별도로 진행합니다. 파일을 다시 열면 수신 세션을 다시 고릅니다. |
| [봇에게 위임](#orcabotsdoinggraph) | 보내는 봇이 지시를 받으면 파란 점선이 표시됩니다. | 실제 요청으로 이어졌는지 **지시 추적**에서 확인합니다. |
| [배경 제거](#imagesmarteditor) | 0크레딧 견적이면 이미지가 외부 서비스로 전송될 수 있습니다. | 외부로 보낼 수 없는 이미지는 실행 전 처리 위치를 확인합니다. |

<details>
<summary><strong>플러그인 5종의 릴리스 33건과 개발판 변경 이력</strong> · 2026년 12월 24일 ~ 2027년 1월 2일</summary>

### Agent Goal Designer

| 날짜 | 버전 | 변경 내용 |
| --- | --- | --- |
| 1월 2일 | `0.3.0` | 작업 목표에 이미지 붙여넣기, 파일 선택, 드롭, 확대·삭제를 추가했습니다. 이미지가 세션별 트리와 함께 저장되며 전달 전에 파일을 다시 확인합니다. |
| 1월 2일 | `0.2.1` | 자동 저장 뒤 파일 수정 시각이 바뀌지 않아도 **Ctrl+S**로 스테이징됩니다. 폴더로 연 Git 루트도 지원하고 결과를 로그에 남깁니다. |
| 1월 1일 | `0.2.0` | 명시적 저장 훅으로 **Ctrl+S**에도 자동 스테이징을 적용했습니다. 세션과 탭 사이에서 선택한 노드와 연결을 복사할 수 있습니다. |
| 1월 1일 | `0.1.5` | **프로젝트에 저장**에서 자동 커밋·푸시를 제거했습니다. 원격 저장소 없이도 저장할 수 있고, 스테이징에 실패해도 로컬 파일을 유지합니다. |
| 1월 1일 | `0.1.4` | 다시 열 때 등록한 프로젝트가 사라지는 문제를 고쳤습니다. 명시적으로 등록을 해제한 목록도 보존합니다. |
| 1월 1일 | `0.1.3` | Ctrl 다중 선택, 점선 영역 선택, 그룹 이동과 한 번에 되돌리기를 추가했습니다. |
| 12월 31일 | `0.1.2` | 프로젝트와 열린 세션을 캔버스에 연결하고, 8종의 노드로 세션별 또는 프로젝트 공통 Goal을 설계하는 편집기를 등록했습니다. |

### 봇과 코드 탐색

| 날짜 | 플러그인 · 버전 | 변경 내용 |
| --- | --- | --- |
| 12월 31일 | OrcaBotsDoingGraph `0.4.1` | Orca가 패널 응답을 거부해 그래프가 비거나 전송한 위임이 미확인으로 남던 문제를 고쳤습니다. 큰 응답을 분할하고 오류 코드를 표시합니다. |
| 12월 31일 | OrcaBotsDoingGraph `0.4.0` | 위임 추적과 실패 알림, 담당 봇 추천, 템플릿, 여러 단계의 작업 흐름, 오래된 대기 정리를 추가했습니다. |
| 12월 31일 | OrcaBotsDoingGraph `0.3.0` | 카드를 직접 배치하고 핀을 다른 카드로 끌어 위임할 수 있습니다. |
| 12월 31일 | OrcaBotsDoingGraph `0.2.0` | 워커 배정 현황과 **내가 볼 것** 필터를 추가했습니다. 그래프에서 변경된 부분만 갱신합니다. |
| 12월 29일 | OrcaBotsDoingGraph `0.1.1` · `0.1.2` | 봇을 열 때 사이드바가 사라지거나 폭을 바꿀 때 확대·이동 상태가 초기화되던 문제를 고쳤습니다. |
| 12월 29일 | OrcaBotsDoingGraph `0.1.0` | 봇 세션과 진행 중인 작업, 봇 사이의 요청을 실시간으로 표시하는 그래프를 추가했습니다. |
| 12월 29일 · 31일 | UnrealCodeGraph `0.1.0` | C++ 탐색기와 읽기 전용 MCP를 추가하고 31일에 카탈로그에 등록했습니다. 로컬 분석 엔진, 호출 그래프, 두 인덱스 비교와 블루프린트 참조 탐색을 지원합니다. |

### 이미지와 3D

| 날짜 | 플러그인 · 버전 | 변경 내용 |
| --- | --- | --- |
| 12월 29일 | [Orca 3D Pose](#orca-3d-pose) M2 | 기본 마네킹, 로컬 FBX 등록, 전신 IK·FK, 카메라 조작과 PNG 내보내기를 추가했습니다. 개발 폴더에서 로드합니다. |
| 12월 27일 | UpscaleCanva `0.7.0` · `0.7.1` | 외부 개발 폴더 의존성을 없애고 자체 런타임을 설치하도록 변경했습니다. CUDA 진단을 가볍게 만들고 새 PC에서 PowerShell이 설치 인자를 전달하지 못하던 오류를 수정했습니다. |
| 12월 26일 | UpscaleCanva `0.6.2` · `0.6.3` | CUDA 진단을 백그라운드로 옮겨 기동 지연으로 새 탭 메뉴가 사라지던 문제를 고쳤습니다. 진단 제한 시간을 120초로 늘리고 재시도를 추가했습니다. |
| 12월 25일 | UpscaleCanva `0.6.1` | 새 탭에서 큰 이미지가 `message too large`로 거부되면 전송 단위를 줄여 재시도합니다. |
| 12월 25일 | UpscaleCanva `0.6.0` | 열린 화면 수 조회, 런타임 상태 캐시, 탭 복귀 시 동기화와 MCP 미연결 세션용 CLI를 추가했습니다. |
| 12월 25일 | UpscaleCanva `0.5.0` | 탭 바의 **+** 메뉴에서 작업실을 열 수 있습니다. |
| 12월 25일 | UpscaleCanva `0.4.0` · `0.4.1` | 대기·시작 알림을 추가하고 패널에서 GPU 동시 처리 수를 1~8로 조절할 수 있게 했습니다. |
| 12월 25일 | UpscaleCanva `0.2.0` · `0.3.0` | 별도 포트가 필요 없는 stdio MCP로 전환했습니다. 워커가 병렬 GPU 대기열을 관리하고 비동기 요청에 작업 ID를 반환합니다. |
| 12월 24일 | UpscaleCanva `0.1.0` | 사이드바와 에이전트용 MCP를 갖춘 첫 플러그인을 등록했습니다. |
| 12월 25~26일 | ImageSmartEditor `0.1.5` | 알파를 보존하는 TGA 저장과 큰 이미지의 무손실 압축을 추가했습니다. 26일에 `main`으로 병합했습니다. |
| 12월 25일 | ImageSmartEditor `0.1.3` · `0.1.4` | Higgsfield와 로컬 BiRefNet 배경 제거를 추가했습니다. 견적이 유료이거나 확인되지 않거나 업로드 후 바뀌면 로컬에서 처리합니다. |
| 12월 25일 | ImageSmartEditor `0.1.2` | 레이어별 레벨·곡선 편집과 RGB 히스토그램을 추가하고 CPU와 CUDA에 같은 색 변환을 적용했습니다. |
| 12월 25일 | ImageSmartEditor `0.1.0` · `0.1.1` | 레이어 편집, 펜 입력과 UpscaleCanva 전송을 추가했습니다. 브러시 사용 시 캔버스에 원형 팁만 표시합니다. |

12월 30일에 카탈로그의 플러그인 다운로드 경로를 갱신했습니다. 31일에는 GitHub 기준 설치·업데이트 안내, Codex와 Claude Code용 설치 요청문, 플러그인별 화면과 재배포·기여 안내를 정리했습니다.

</details>

## 설치 방법

Orca 데스크톱과 Git을 설치하고 Orca를 실행하세요. 다섯 플러그인을 모두 쓰려면 **Windows x64와 Orca 1.4.328 이상**을 권장합니다. UpscaleCanva에는 CUDA를 지원하는 NVIDIA GPU와 드라이버가 필요합니다. UpscaleCanva와 UnrealCodeGraph의 MCP를 사용하려면 Orca를 실행하는 PC에서 `node` 명령도 사용할 수 있어야 합니다.

### 에이전트에게 설치 맡기기

Orca를 실행한 PC에서 **로컬 터미널을 사용할 수 있는 Codex 또는 Claude Code**를 열고, 아래 요청문 중 하나를 채팅에 붙여넣으세요. 저장소를 미리 내려받을 필요는 없습니다.

**원하는 플러그인만 설치하기**

아래 예시는 UnrealCodeGraph 한 개를 설치합니다. 다른 플러그인을 원하면 첫 줄의 폴더 이름을 바꾸세요. 여러 개는 쉼표로 구분하면 됩니다.

```text
이 PC의 Orca에 UnrealCodeGraph 플러그인을 설치해 줘.
https://github.com/mazelines/MyOrca.git 저장소의 main 브랜치를 사용해 줘.
먼저 orca plugin list --json으로 기존 설치와 개발판을 확인하고 중복 설치는 건너뛰어 줘.
요청한 플러그인 폴더 안에서 orca plugin validate . --json을 실행하고
검증을 통과하면 같은 폴더에서 orca plugin install . --json으로 설치해 줘.
승인이 필요하면 플러그인 이름, 버전, 요청 권한을 설명하고 내 동의를 기다려 줘.
설치 후 목록을 다시 확인하고 설치된 버전, 상태, 새 탭에서 여는 방법을 알려 줘.
```

| 플러그인 | 요청문에 넣을 폴더 이름 |
| --- | --- |
| Agent Goal Designer | `AgentGoalDistributeEngine` |
| OrcaBotsDoingGraph | `OrcaBotsDoingGraph` |
| ImageSmartEditor | `OrcaImageSmartEditor` |
| UpscaleCanva | `OrcaUpscaleCanva` |
| UnrealCodeGraph | `UnrealCodeGraph` |

**다섯 개 모두 설치하기**

```text
https://github.com/mazelines/MyOrca.git 저장소의 main 브랜치를 이 PC에 받아서
AgentGoalDistributeEngine, OrcaBotsDoingGraph, OrcaImageSmartEditor,
OrcaUpscaleCanva, UnrealCodeGraph 다섯 개를 Orca에 설치해 줘.
먼저 orca plugin list --json으로 기존 설치와 개발판을 확인하고 중복 설치는 건너뛰어 줘.
각 플러그인 폴더에서 orca plugin validate . --json을 실행하고
검증을 통과한 플러그인만 orca plugin install . --json으로 설치해 줘.
승인이 필요한 항목은 이름, 버전, 요청 권한을 모아서 보여 주고 내가 동의한 것만 진행해 줘.
추가 엔진이나 AI 모델은 필요한 용량과 설치 위치를 알려 주고 내 동의를 받은 뒤 내려받아 줘.
마지막으로 설치 목록을 다시 조회해서 플러그인별 버전, 상태, 건너뛴 이유와 남은 설정을 정리해 줘.
```

폴더에서 설치하면 게시자는 `local`로 표시됩니다. `trusted-worker`는 현재 사용자 계정의 권한으로 코드를 실행하므로 출처와 요청 권한을 확인하고 승인하세요.

설치 후에는 Orca 탭 바의 `+` 버튼으로 플러그인을 엽니다. 처음 쓰는 PC에서는 [UpscaleCanva의 AI 런타임](#upscalecanva)과 [UnrealCodeGraph의 분석 엔진](#unrealcodegraph)을 추가로 설치해야 합니다.

### 직접 설치하기

#### 1. GitHub에서 내려받기

PowerShell에서 저장소를 복제하고 폴더로 이동합니다. 이미 복제했다면 기존 `MyOrca` 폴더에서 시작하세요.

```powershell
git clone https://github.com/mazelines/MyOrca.git
Set-Location .\MyOrca
```

#### 2. 필요한 플러그인 설치하기

아래에서 **원하는 줄만** 실행하세요. 같은 플러그인을 개발 폴더에서 사용 중이라면 먼저 작업을 저장하고 [개발판을 해제](#업데이트와-관리)하세요.

```powershell
orca plugin install .\AgentGoalDistributeEngine --json
orca plugin install .\OrcaBotsDoingGraph --json
orca plugin install .\OrcaImageSmartEditor --json
orca plugin install .\OrcaUpscaleCanva --json
orca plugin install .\UnrealCodeGraph --json
```

`approval_required`가 나오면 게시자 `local`, 설치할 폴더, 버전과 요청 권한을 확인하세요. `trusted-worker`는 현재 사용자 계정의 권한으로 플러그인 코드를 실행합니다. 동의하면 응답의 `error.data.command`에 표시된 `--approve` 포함 명령을 실행하세요.

#### 3. Orca에서 열기

**Settings → Plugins**에서 활성화 상태를 확인하고 탭 바의 `+` 버튼을 누릅니다. 메뉴에 플러그인이 보이지 않으면 `orca plugin list --json`에서 설치된 플러그인의 키와 상태를 확인하세요.

## 플러그인 사용법

아래 캡처는 예제 프로젝트, 가상 세션, 샘플 이미지를 사용했습니다. 실제 프로젝트명과 GPU 상태는 PC마다 다릅니다.

### AgentGoalDistributeEngine

**+ → Agent Goal Designer**에서 `.agoal` 문서를 만듭니다. 기본 그래프는 **Pro-Develop** 뒤에 **Testing**과 **Code-Review**를 나란히 두고, 두 결과를 **Improvement**로 모읍니다.

1. **프로젝트 → ＋ 등록**을 누릅니다. Windows에서는 왼쪽 프로젝트 이름 옆에 나타나는 민트색 손잡이를 **프로젝트** 노드로 끌어 놓습니다. 프로젝트 이름으로 검색한 뒤 경로를 확인해 등록해도 됩니다.
2. **열린 세션 → 특정 세션 1개**에서 담당 채팅을 고릅니다. 세션마다 다른 트리를 만들 수 있습니다. **프로젝트 전체**는 해당 프로젝트의 여러 워크트리에 열린 대상 채팅에 같은 지시문을 보냅니다.
3. **작업 목표**를 쓰고 노드를 연결합니다. 출력 포트에서 빈 곳으로 선을 끌어 놓으면 [노드 목록](./AgentGoalDistributeEngine/assets/connect.png)이 열립니다. **Alt + 연결선 클릭**으로 선을 끊고, **Shift + 입력 포트 드래그**로 들어오는 선을 한꺼번에 옮깁니다.
4. **지시문 보기**에서 내용을 미리 읽습니다. 실제로 보낼 때는 **Goal 전달**에서 수신자와 지시문을 확인하고 전송을 확정합니다.

**여러 노드를 함께 옮기려면** Ctrl을 누르고 노드를 하나씩 클릭하거나 빈 곳에서 드래그하세요. 점선 사각형 안에 있거나 테두리에 닿은 노드가 선택됩니다. 선택한 노드 하나를 끌면 모두 함께 이동하고, **Ctrl+Z** 한 번으로 이동을 되돌릴 수 있습니다.

![Agent Goal Designer에서 예제 프로젝트의 개발 세션을 선택하고 테스트와 코드 리뷰를 연결한 화면](./AgentGoalDistributeEngine/assets/routing.png)

#### Ctrl+V로 노드 또는 이미지 붙여넣기

| 붙여넣을 곳 | 사용 방법 |
| --- | --- |
| 다른 세션이나 탭의 **캔버스** | 목표 노드를 선택하고 **Ctrl+C**로 복사한 뒤 붙여넣습니다. 선택한 노드 사이의 연결과 상대 위치가 유지됩니다. 대상 세션의 작업 목표, 첨부 이미지와 수신자는 그대로입니다. |
| **작업 목표** 입력란 | 스크린샷을 붙여넣으면 커서 위치에 `[Image #1]`이 들어갑니다. 이미지 버튼이나 드래그로도 추가할 수 있습니다. 썸네일을 눌러 확대하고 **×**로 삭제하세요. |

![작업 목표의 Image #1과 Image #2에 각각 대응하는 두 개의 썸네일](./docs/screenshots/goal-images.png)

PNG·JPEG·WebP를 목표당 **최대 8장** 첨부할 수 있습니다. 한 장당 원본은 32MB까지이며, 큰 이미지는 압축하거나 축소합니다. 문서 전체에서 인코딩한 이미지의 합계는 3.5MiB까지입니다. **이미지도 `.agoal`에 포함되므로 커밋 전에 캡처 내용을 확인하세요.**

현재 Orca의 `agent send`는 텍스트만 받습니다. **지시문 보기**나 **Goal 전달**을 열면 이 PC의 임시 폴더에 이미지가 준비되고 지시문에 파일 경로가 포함됩니다. 수신 에이전트가 이 경로를 읽을 수 있어야 합니다. 다른 PC에서 사용할 때는 그 PC에서 `.agoal`을 열어 지시문을 다시 만드세요.

#### 저장 위치와 Git 동작

- **Ctrl+S**는 열어 둔 문서에 프로젝트 등록 목록, 기본 목표와 세션별 트리를 저장합니다. 캔버스에서 선택한 프로젝트와 관계없이 실제 파일이 속한 로컬 Git 작업공간에서 해당 파일만 스테이징합니다. 자동 저장만으로는 스테이징하지 않습니다. 이미 자동 저장된 상태에서 **Ctrl+S**를 눌러도 기존 스테이징 내용이 갱신됩니다.
- **프로젝트에 저장**은 선택한 프로젝트의 `AgentGoals/workflow.agoal`을 기본 경로로 사용합니다. 같은 이름이 있으면 **덮어쓰기**, **다른 이름으로 저장**, **저장 안 함** 중에서 선택합니다. Git이 없는 폴더에도 저장할 수 있습니다.
- **다시 구성하기**는 작업 목표와 수신자를 유지하고 현재 트리만 기본 노드 4개로 되돌립니다. 문서를 닫았다 다시 열면 등록 프로젝트는 복원되지만 수신자와 전송 승인은 초기화됩니다.

저장 시 자동 커밋이나 푸시는 수행하지 않습니다. 직접 진행하거나 에이전트에게 요청하세요. **Push** 노드는 Goal을 전달받은 에이전트에게 저장소 반영을 지시하는 단계입니다. [노드 8종과 저장 훅 권한 자세히 보기](./AgentGoalDistributeEngine/README.md)

### OrcaBotsDoingGraph

Windows에서 **+ → OrcaBotsDoingGraph** 또는 오른쪽 사이드바로 엽니다. 카드 하나가 봇 세션 하나이며, 화살표는 요청을 보낸 쪽에서 받은 쪽으로 향합니다.

1. **내가 볼 것**을 눌러 확인이 필요한 작업, 차단된 세션, 24시간 이상 응답을 기다린 요청을 모아 봅니다.
2. 수신 카드의 상세 화면에서 요청 제목과 대기 사유를 확인합니다. 그룹과 기간으로 범위를 좁힐 수 있습니다.
3. 일을 맡길 때는 카드 옆 핀을 다른 봇 카드로 끕니다. 종류, 제목, 내용을 작성하고 **보내기**를 누르면 출발 카드의 봇에게 위임을 지시합니다.
4. **지시 추적**에서 실제 위임 여부를 확인합니다. 파란 점선은 위임 지시, 노란 점선은 응답 대기, 자홍색 점선은 24시간 이상 대기를 뜻합니다. **오래된 대기 정리**에서 재촉, 취소 요청, 숨기기를 선택할 수 있습니다.

여러 봇에게 순서대로 맡길 때는 위임 창에서 **흐름에 추가**로 최대 10단계를 구성하고 **지시 추적 → 흐름 실행**을 확정하세요. 선행 단계의 회신이 모두 기록되면 다음 단계가 시작됩니다. 결과 품질은 직접 확인해야 합니다. **흐름 중지** 후에도 이미 전달된 요청은 별도로 취소를 요청해야 합니다.

![가상 봇 두 그룹의 작업 진행률과 세션 간 요청을 표시한 OrcaBotsDoingGraph 데모](./docs/screenshots/bots-doing-graph.png)

저장소를 내려받았다면 [데모 파일](./OrcaBotsDoingGraph/panel/index.html)을 브라우저에서 열어 실제 채팅에 접근하지 않고 조작을 연습할 수 있습니다. [연결선 색상과 위임 상태 읽기](./OrcaBotsDoingGraph/README.md)

### ImageSmartEditor

1. **+ → ImageSmartEditor 작업실 → 예제로 시작**을 선택합니다. 직접 편집할 이미지는 끌어 놓거나 이미지 또는 파일 경로를 **Ctrl+V**로 붙여넣습니다.
2. 오른쪽에서 레이어를 고르고 **색 보정 → 기본**에서 밝기와 대비를 조절합니다. **Ctrl+L**로 레벨, **Ctrl+M**으로 곡선을 엽니다. **결과 비교**를 켜고 세로선을 움직이면 원본과 작업본을 같은 위치에서 비교할 수 있습니다.
3. PNG, JPG, WebP, TGA 중 하나를 고르고 **저장**을 누릅니다. 보이는 레이어를 합친 결과가 저장됩니다. TGA는 내보내기만 지원합니다.
4. 확대까지 하려면 아래 [UpscaleCanva](#upscalecanva)의 런타임을 먼저 준비하고 편집기에서 **UpscaleCanva**를 누릅니다. 현재 작업본을 합친 PNG가 공유 대기열에 한 번 등록됩니다. 이후 수정한 내용은 다시 전송해야 합니다.

![ImageSmartEditor에서 노을 사진의 원본과 색온도를 조정한 결과를 세로선으로 비교하는 화면](./OrcaImageSmartEditor/assets/comparison.png)

**배경 제거**는 Higgsfield CLI 견적이 유료이거나 확인되지 않으면 로컬 BiRefNet으로 전환합니다. 0크레딧 견적을 받고 실행하면 이미지가 Higgsfield에 업로드됩니다. 업로드 후 견적이 바뀌면 유료 작업을 요청하지 않고 로컬로 전환하지만, 이미 전송한 파일은 서비스에 남을 수 있습니다. [배경 제거 설정과 저장 옵션](./OrcaImageSmartEditor/README.md)

### UpscaleCanva

1. **+ → UpscaleCanva 작업실** 또는 오른쪽 사이드바에서 엽니다. 처음에는 **로컬 AI 런타임 자동 설치**를 눌러 Python, CUDA용 PyTorch와 Real-ESRGAN 모델을 준비합니다. 설치에 약 8~12GB의 디스크 여유 공간이 필요합니다.
2. PNG, JPEG, WebP를 끌어 놓거나 클립보드 이미지를 **Ctrl+V**로 붙여넣습니다. 한 번에 최대 8장, 한 장당 최대 32MB, 1,600만 픽셀까지 지원합니다.
3. **기본 2배** 또는 **애니메이션 선화**를 선택하고 **AI 2배 확대하기**를 누릅니다. 모델별 차이가 궁금하면 **두 모델 비교**로 원본 한 장에서 두 결과를 만드세요.
4. **작업 내역**에서 원본과 결과를 확인하고 **PNG 다운로드**를 누릅니다.

![UpscaleCanva 작업실에서 예제 이미지를 추가하고 애니메이션 선화 모델을 선택한 화면](./docs/screenshots/upscale-canva.png)

모든 작업실 탭과 사이드바, `upscale-canva` MCP가 같은 GPU 대기열을 사용합니다. **처리 설정**에서 동시 처리 수를 1~8로 조절하세요. 봇에서 `wait: false`로 작업을 맡기면 반환된 작업 ID로 `get_upscale_job`을 조회할 수 있습니다.

런타임은 기본적으로 `%LOCALAPPDATA%\OrcaUpscaleCanva`에서 관리합니다. MCP가 연결되지 않은 기존 세션에서는 PowerShell로 GPU 준비 상태와 열린 화면 수를 확인할 수 있습니다. [모델 선택, 병렬 처리와 봇 호출 방법](./OrcaUpscaleCanva/README.md)

```powershell
& "$env:LOCALAPPDATA\OrcaUpscaleCanva\upscale-canva.cmd" status --json
```

### UnrealCodeGraph

Windows x64와 Orca 1.4.291 이상, `tar.exe`가 필요합니다. 봇과 세션에서 읽기 전용 MCP를 쓰려면 `node`도 실행할 수 있어야 합니다.

1. **+ → UnrealCodeGraph** 또는 오른쪽 사이드바의 분기 아이콘을 엽니다. 엔진이 없는 PC에서는 **로컬 엔진 설치**를 누릅니다.
2. **Movement.cpp 체험**에서 `SimulateMovement`를 검색해 호출 그래프와 소스 위치를 확인합니다. 예제는 Unreal Engine 설치 없이 실행됩니다.
3. **인덱스 추가**로 프로젝트의 `.uproject`, `.uplugin`, C++ 파일이나 폴더를 고릅니다. 코드가 바뀌면 **갱신**을 누릅니다. 두 버전에 서로 다른 라벨을 붙이면 같은 DB에서 **코드 비교**를 할 수 있습니다.
4. **Ctrl+K**로 심볼을 찾고 **단계 탐색**으로 호출 그래프를 최대 4단계까지 펼칩니다. **블루프린트 검사**에서는 지원되는 쿠킹 전 UE5 `.uasset`의 함수 참조를 골라 C++에서 검색합니다.

![UnrealCodeGraph에서 SimulateMovement의 호출자와 호출 대상, Movement.cpp 정의 위치를 펼친 화면](./UnrealCodeGraph/assets/graph.png)

로컬 엔진과 기본 인덱스는 `%LOCALAPPDATA%\OrcaUnrealCodeGraph`에 보관합니다. 읽기 전용 `unreal-code-graph` MCP는 기본 `workspace.db`의 모든 라벨을 조회합니다. 화면에서 **DB 열기**로 다른 파일을 선택해도 MCP의 대상은 유지됩니다. [사이드바 화면](./UnrealCodeGraph/assets/sidebar.png) · [인덱스와 읽기 전용 MCP 설정](./UnrealCodeGraph/README.md)

## 업데이트와 관리

열어 둔 문서를 저장하고 `orca plugin list --json`으로 설치 출처와 키를 확인하세요. **Agent Goal Designer**를 예로 들면 설치 방식에 따라 다음과 같이 업데이트합니다.

| 설치 방식 | 업데이트 방법 |
| --- | --- |
| GitHub에서 받은 폴더 | `MyOrca` 폴더에서 `git pull --ff-only`를 실행하고 `orca plugin install .\AgentGoalDistributeEngine --json`으로 다시 설치합니다. |
| 기존 카탈로그 | 목록에 있는 키로 `orca plugin update jplee.agent-goal-distribute-engine --json`을 실행합니다. |
| 개발 폴더 | 소스 변경 시 자동으로 다시 로드됩니다. 정식 설치로 전환할 때는 아래 명령으로 개발판을 먼저 해제합니다. |

**저장 훅 권한**은 Agent Goal Designer 0.2.0부터 필요합니다. 텍스트 파일을 직접 저장할 때 Orca가 파일 경로와 본문을 워커에 전달합니다. 워커는 `.agoal`에만 작업공간 조회와 스테이징을 시도합니다. 저장은 됐지만 Git 변경 사항이 보이지 않으면 아래 로그에서 처리 결과를 확인하세요.

업데이트 후 **Settings → Plugins**에서 버전과 실행 상태를 확인하세요. 기존 세션에서 UpscaleCanva나 UnrealCodeGraph 도구가 보이지 않으면 **Settings → MCP servers**에서 해당 워크스페이스의 연결을 확인하세요.

아래 명령은 폴더에서 설치한 예입니다. 다른 설치 방식이나 플러그인은 목록에 표시된 키로 바꿔 실행하세요.

| 작업 | 명령 |
| --- | --- |
| 실행 로그 확인 | `orca plugin logs local.agent-goal-distribute-engine --json` |
| 일시 중지 | `orca plugin disable local.agent-goal-distribute-engine --json` |
| 다시 활성화 | `orca plugin enable local.agent-goal-distribute-engine --json` |
| 개발 폴더 등록 해제 | `orca plugin dev unload local.agent-goal-distribute-engine --json` |

제거 전에는 보관할 문서와 설정을 백업하세요. `orca plugin uninstall local.agent-goal-distribute-engine --json`은 해당 플러그인의 전용 저장소도 삭제합니다.

## 개발판

Orca 3D Pose는 개발 폴더에서 직접 로드합니다. [GitHub에서 내려받은](#1-github에서-내려받기) 저장소 루트에서 아래 명령을 실행하고 게시자 `local`, 폴더 경로와 권한을 확인하세요. 개발판은 소스 파일을 수정하면 다시 로드됩니다.

### Orca 3D Pose

```powershell
orca plugin dev load .\Orca3DPosePlugin\pose --json
```

Orca 1.4.248 이상에서 **Orca 3D Pose** 사이드바를 열고 마네킹을 추가합니다.

1. **전신 IK**에서 손목과 발목을 끌어 자세를 잡습니다. **Shift**를 누른 채 끌면 깊이 방향으로 움직입니다. **위치 고정**으로 움직이지 않을 관절을 지정합니다.
2. **FK 회전**에서 관절을 골라 축별 각도를 조절합니다. **Ctrl+Z**로 되돌리고 **Ctrl+Y**로 다시 적용합니다.
3. 빈 곳을 끌어 카메라를 돌리고 휠로 확대합니다. **PNG 저장**으로 관절 표시를 뺀 이미지를 내보냅니다.

![Orca 3D Pose에서 마네킹의 전신 IK 관절을 선택해 자세를 조정하는 화면](./Orca3DPosePlugin/verification/pose-ik.png)

사이드바는 임시 장면입니다. 나중에 다시 편집할 장면은 `.orcapose` 문서에서 작업하고 **Ctrl+S**로 저장하세요. 문서에는 FBX 모델을 식별하는 해시만 들어가므로 다른 PC에서는 같은 원본 파일을 다시 등록해야 합니다. [모델 등록과 카메라 조작법](./Orca3DPosePlugin/pose/README.md)

<details>
<summary>개발자용 진단 도구 · M0 Probe</summary>

[Windows용 M0 Probe](./Orca3DPosePlugin/m0-probe/README.md)는 WebGL, 로컬 저장소와 Orca CLI 연동을 점검하는 임시 도구입니다. Orca 3D Pose 사용에는 설치할 필요가 없습니다. 아래는 브라우저 테스트 환경의 예시입니다.

![M0 Probe의 WebGL과 저장소 등 항목별 진단 화면](./docs/screenshots/m0-probe.png)

</details>

## 재배포 허락

MazeLine이 이 저장소에 직접 작성하고 권리를 보유한 플러그인 코드와 문서는 **원본과 수정본 모두 재배포할 수 있습니다.** 받는 사람이 출처와 변경 이력을 확인할 수 있도록 원본 프로젝트 이름, 버전, 수정 사항을 함께 알려 주시면 감사하겠습니다.

별도 라이선스가 있는 파일은 해당 조건을 따르고 저작권 및 라이선스 고지를 유지해 주세요. [OrcaBotsDoingGraph](./OrcaBotsDoingGraph/LICENSE), [UnrealCodeGraph](./UnrealCodeGraph/LICENSE), [Three.js](./Orca3DPosePlugin/pose/vendor/LICENSE), [fflate](./Orca3DPosePlugin/pose/vendor/fflate-LICENSE.txt)의 라이선스를 각 경로에서 확인할 수 있습니다.

외부에서 내려받는 분석 엔진, AI 모델, 런타임이나 사용자가 가져온 이미지와 FBX를 함께 배포하려면 각 권리자와 배포처의 조건을 별도로 확인하세요.

## 기여하기

사용 중 막힌 부분, 자주 반복하는 작업, 더 나은 기본 설정을 알려 주세요. 문서 오탈자, 사용 예시, 화면 개선, 새 노드 템플릿과 테스트도 환영합니다.

- **버그 제보**는 [이슈](https://github.com/mazelines/MyOrca/issues)에 운영체제, Orca와 플러그인 버전, 재현 순서, 기대한 결과와 실제 결과를 적어 주세요. 로그와 캡처에서는 대화 내용, 개인 파일 경로, 인증 정보를 가려 주세요.
- **기능 제안**은 어떤 작업을 어떤 순서로 하고 싶은지 예시를 하나 적어 주세요. 기존 흐름에서 어느 단계가 불편한지도 알려 주시면 도움이 됩니다.
- **코드와 문서**는 작업 브랜치에서 수정한 뒤 `main`을 대상으로 [Pull Request](https://github.com/mazelines/MyOrca/pulls)를 열어 주세요. 변경 이유, 확인 방법, 테스트 결과를 적고 화면이 달라졌다면 전후 캡처를 첨부해 주세요.

### 변경 사항 검증

새 플러그인은 전용 폴더에 `orca-plugin.json`과 사용 안내서 `README.md`를 함께 둡니다. 저장소 루트에서 변경한 폴더를 대상으로 검증합니다. 아래는 Agent Goal Designer의 예입니다.

```powershell
orca plugin validate .\AgentGoalDistributeEngine --json
orca plugin test .\AgentGoalDistributeEngine --json
orca plugin check .\AgentGoalDistributeEngine --json
```

Goal 저장을 수정했다면 임시 Git 저장소에서 파일 하나만 스테이징되는지 확인하세요. 이미지 테스트에는 Playwright와 Chromium이 필요합니다. 실제 세션에 메시지를 보내지 않고 모의 채팅으로 전달까지 확인합니다.

```powershell
node .\AgentGoalDistributeEngine\tests\project.mjs
node .\AgentGoalDistributeEngine\tests\editor-save.mjs
node .\AgentGoalDistributeEngine\tests\images.cjs
```

사용 방법이나 화면이 달라지면 해당 플러그인의 안내서와 이 문서의 예제도 함께 갱신해 주세요.

# MazeLine Orca Custom Plugins

Orca에서 에이전트에게 작업을 맡기고, 봇의 진행 상황을 확인하고, Unreal Engine 코드를 탐색하거나 이미지를 편집할 수 있는 플러그인 모음입니다. [GitHub에서 내려받아](https://github.com/mazelines/MyOrca) 필요한 플러그인만 골라 설치하세요.

| 하고 싶은 일 | 플러그인과 사용 예시 | 배포 버전 | 최소 Orca |
| --- | --- | --- | --- |
| 프로젝트별로 열린 세션을 골라 작업 순서와 목표 전달하기 | [Agent Goal Designer](#agentgoaldistributeengine) | `0.3.0` | `1.4.328` |
| 여러 봇이 주고받은 요청과 막힌 작업 찾기 | [OrcaBotsDoingGraph](#orcabotsdoinggraph) | `0.4.1` | `1.4.325` |
| 레이어·색상·구도를 편집하고 원본과 비교하기 | [ImageSmartEditor](#imagesmarteditor) | `0.1.5` | `1.4.291` |
| 로컬 NVIDIA GPU로 이미지를 2배 확대하기 | [UpscaleCanva](#upscalecanva) | `0.7.1` | `1.4.291` |
| Unreal Engine C++ 함수의 호출 경로와 블루프린트 참조 찾기 | [UnrealCodeGraph](#unrealcodegraph) | `0.1.0` | `1.4.291` |

[Codex·Claude Code에 설치 맡기기](#에이전트에게-설치-맡기기) · [직접 설치하기](#직접-설치하기) · [업데이트와 관리](#업데이트와-관리) · [개발판](#개발판) · [재배포 허락](#재배포-허락) · [기여하기](#기여하기)

## 설치 방법

Orca 데스크톱과 Git을 설치하고 Orca를 실행하세요. 다섯 플러그인을 모두 쓰려면 **Windows x64와 Orca 1.4.328 이상**을 권장합니다. UpscaleCanva에는 CUDA를 지원하는 NVIDIA GPU와 드라이버도 필요합니다.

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

1. **프로젝트 → ＋ 등록**을 누릅니다. Windows에서는 왼쪽 프로젝트 이름 옆에 나타나는 민트색 손잡이를 **프로젝트** 노드로 끌어 놓습니다. 이름이나 경로로 검색해도 됩니다.
2. **열린 세션 → 특정 세션 1개**에서 담당 채팅을 고릅니다. 세션마다 다른 트리를 만들 수 있습니다. **프로젝트 전체**는 해당 프로젝트의 여러 워크트리에 열린 대상 채팅에 같은 지시문을 보냅니다.
3. **작업 목표**를 쓰고 노드를 연결합니다. 출력 포트에서 빈 곳으로 선을 끌어 놓으면 [노드 목록](./AgentGoalDistributeEngine/assets/connect.png)이 열립니다. **Alt + 연결선 클릭**으로 선을 끊고, **Shift + 입력 포트 드래그**로 들어오는 선을 한꺼번에 옮깁니다.
4. **지시문 보기**에서 내용을 미리 읽습니다. 실제로 보낼 때는 **Goal 전달**에서 수신자와 지시문을 확인하고 전송을 확정합니다.

**여러 노드를 함께 옮기려면** Ctrl을 누르고 노드를 하나씩 클릭하거나 빈 곳에서 드래그하세요. 점선 사각형 안에 있거나 테두리에 닿은 노드가 선택됩니다. 선택한 노드 하나를 끌면 모두 함께 이동하고, **Ctrl+Z** 한 번으로 이동을 되돌릴 수 있습니다.

**Ctrl+C**로 목표 노드를 복사한 뒤 다른 세션이나 탭의 캔버스에서 **Ctrl+V**로 붙여넣으세요. 선택한 노드끼리의 연결과 상대 위치는 유지되고, 대상 세션의 작업 목표와 수신자는 그대로입니다.

**작업 목표** 입력란에 **Ctrl+V**로 스크린샷을 붙여넣으세요. 썸네일을 눌러 확대하거나 ×로 삭제할 수 있습니다. 이미지는 `.agoal` 안에 저장되며, Goal을 전달할 때는 에이전트가 열 수 있도록 이 PC의 임시 이미지 경로가 지시문에 포함됩니다.

![Agent Goal Designer에서 예제 프로젝트의 개발 세션을 선택하고 테스트와 코드 리뷰를 연결한 화면](./AgentGoalDistributeEngine/assets/routing.png)

**Ctrl+S**로 프로젝트 등록 정보와 트리를 저장하면 로컬 Git 작업공간에서 실제 저장한 `.agoal` 파일만 스테이징합니다. 파일을 다시 열면 프로젝트가 복원되고, 수신 세션은 직접 선택합니다. **프로젝트에 저장**은 선택한 프로젝트의 `AgentGoals/workflow.agoal`을 기본 경로로 사용합니다. 같은 이름이 있으면 덮어쓰기, 다른 이름으로 저장, 저장 안 함 중에서 선택합니다. 커밋과 푸시는 직접 진행하거나 에이전트에게 요청하세요. [노드 8종과 저장 훅 권한 자세히 보기](./AgentGoalDistributeEngine/README.md)

### OrcaBotsDoingGraph

Windows에서 **+ → OrcaBotsDoingGraph** 또는 오른쪽 사이드바로 엽니다. 카드 하나가 봇 세션 하나이며, 화살표는 요청을 보낸 쪽에서 받은 쪽으로 향합니다.

1. **내가 볼 것**을 눌러 확인이 필요한 작업, 차단된 세션, 24시간 이상 응답을 기다린 요청을 모아 봅니다.
2. 수신 카드의 상세 화면에서 요청 제목과 대기 사유를 확인합니다. 그룹과 기간으로 범위를 좁힐 수 있습니다.
3. 일을 맡길 때는 카드 옆 핀을 다른 봇 카드로 끕니다. 종류, 제목, 내용을 작성하고 **보내기**를 누르면 출발 카드의 봇에게 위임을 지시합니다.

![가상 봇 두 그룹의 작업 진행률과 세션 간 요청을 표시한 OrcaBotsDoingGraph 데모](./docs/screenshots/bots-doing-graph.png)

저장소를 내려받았다면 [데모 파일](./OrcaBotsDoingGraph/panel/index.html)을 브라우저에서 열어 실제 채팅에 접근하지 않고 조작을 연습할 수 있습니다. [연결선 색상과 위임 상태 읽기](./OrcaBotsDoingGraph/README.md)

### ImageSmartEditor

1. **+ → ImageSmartEditor 작업실 → 예제로 시작**을 선택하거나 편집할 이미지를 끌어 놓습니다.
2. 오른쪽에서 레이어를 고르고 **색 보정 → 기본**에서 밝기와 대비를 조절합니다. **결과 비교**를 켜고 세로선을 움직이면 왼쪽 원본과 오른쪽 작업본을 같은 위치에서 비교할 수 있습니다.
3. 오른쪽 위에서 PNG, JPG, WebP, TGA 중 하나를 고르고 **저장**을 누릅니다. 보이는 레이어를 합친 결과가 저장됩니다.

![ImageSmartEditor에서 노을 사진의 원본과 색온도를 조정한 결과를 세로선으로 비교하는 화면](./OrcaImageSmartEditor/assets/comparison.png)

**배경 제거**에서 Higgsfield를 사용하면 이미지가 외부 서비스로 전송됩니다. 외부 전송이 어려운 자료라면 먼저 [로컬 배경 제거 설정과 저장 옵션](./OrcaImageSmartEditor/README.md)을 확인하세요.

### UpscaleCanva

1. **+ → UpscaleCanva 작업실** 또는 오른쪽 사이드바에서 엽니다. 처음에는 **로컬 AI 런타임 자동 설치**를 눌러 Python, CUDA용 PyTorch와 Real-ESRGAN 모델을 준비합니다. 설치에 약 8~12GB의 디스크 여유 공간이 필요합니다.
2. PNG, JPEG, WebP를 한 번에 최대 8장까지 끌어 놓습니다. 한 장당 최대 32MB, 1,600만 픽셀까지 지원합니다.
3. **기본 2배** 또는 **애니메이션 선화**를 선택하고 **AI 2배 확대하기**를 누릅니다. 모델별 차이가 궁금하면 **두 모델 비교**로 원본 한 장에서 두 결과를 만드세요.
4. **작업 내역**에서 원본과 결과를 확인하고 **PNG 다운로드**를 누릅니다.

![UpscaleCanva 작업실에서 예제 이미지를 추가하고 애니메이션 선화 모델을 선택한 화면](./docs/screenshots/upscale-canva.png)

`upscale-canva` MCP로 세션이나 봇이 요청한 작업도 같은 GPU 대기열에 표시됩니다. [모델 선택, 병렬 처리와 봇 호출 방법](./OrcaUpscaleCanva/README.md)

### UnrealCodeGraph

Windows x64와 Orca 1.4.291 이상, `tar.exe`가 필요합니다. 봇과 세션에서 읽기 전용 MCP를 쓰려면 `node`도 실행할 수 있어야 합니다.

1. **+ → UnrealCodeGraph** 또는 오른쪽 사이드바의 분기 아이콘을 엽니다. 엔진이 없는 PC에서는 **로컬 엔진 설치**를 누릅니다.
2. **Movement.cpp 체험**에서 `SimulateMovement`를 검색해 호출 그래프와 소스 위치를 확인합니다. 예제는 Unreal Engine 설치 없이 실행됩니다.
3. **인덱스 추가**로 프로젝트의 `.uproject`나 소스 폴더를 고릅니다. 코드가 바뀌면 **갱신**을 누릅니다.

![UnrealCodeGraph에서 SimulateMovement의 호출자와 호출 대상, Movement.cpp 정의 위치를 펼친 화면](./UnrealCodeGraph/assets/graph.png)

로컬 엔진과 기본 인덱스는 `%LOCALAPPDATA%\OrcaUnrealCodeGraph`에 보관합니다. [사이드바 화면](./UnrealCodeGraph/assets/sidebar.png) · [인덱스와 읽기 전용 MCP 설정](./UnrealCodeGraph/README.md)

## 업데이트와 관리

GitHub에서 복제한 `MyOrca` 폴더에서 `git pull --ff-only`로 최신 변경 사항을 받은 뒤, [설치 방법](#설치-방법)의 해당 플러그인 설치 명령을 다시 실행하세요. 업데이트 전후 버전은 **Settings → Plugins**에서 확인할 수 있습니다.

아래는 폴더에서 설치한 Agent Goal Designer를 관리하는 예입니다. 다른 플러그인은 설치 목록에 표시된 키를 사용하세요.

| 작업 | 명령 |
| --- | --- |
| 설치 목록과 실행 상태 확인 | `orca plugin list --json` |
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

Orca 1.4.248 이상에서 **Orca 3D Pose** 사이드바를 열고 마네킹을 추가합니다. **전신 IK**에서 손목과 발목을 끌어 자세를 잡고 **위치 고정**으로 움직이지 않을 관절을 지정합니다. **PNG 저장**으로 관절 표시를 뺀 이미지를 내보냅니다.

![Orca 3D Pose에서 마네킹의 전신 IK 관절을 선택해 자세를 조정하는 화면](./Orca3DPosePlugin/verification/pose-ik.png)

사이드바는 임시 장면입니다. 나중에 다시 편집할 장면은 `.orcapose` 문서에서 작업하고 **Ctrl+S**로 저장하세요. 직접 등록한 FBX 모델을 다른 PC에서 쓰려면 같은 원본 파일을 다시 등록해야 합니다. [모델 등록과 카메라 조작법](./Orca3DPosePlugin/pose/README.md)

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

사용 방법이나 화면이 달라지면 해당 플러그인의 안내서와 이 문서의 예제도 함께 갱신해 주세요.

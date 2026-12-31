# UnrealCodeGraph for Orca

Orca의 **+ → UnrealCodeGraph**에서 Unreal Engine C++ 선언과 호출 경로를 탐색합니다. 사이드바에서도 같은 기본 인덱스를 조회할 수 있습니다. [Naotsun19B/UnrealCodeGraph v0.1.0](https://github.com/Naotsun19B/UnrealCodeGraph/releases/tag/v0.1.0)의 UI를 Orca용으로 수정하고 원본 Windows 분석 엔진을 연결했습니다.

![예제에서 SimulateMovement의 호출자와 호출 대상, 소스 정의를 검색한 화면](assets/graph.png)

## 시작하기

Windows x64, Orca 1.4.291 이상, Windows 내장 `tar.exe`가 필요합니다. 봇 MCP는 PATH에서 `node`를 실행합니다. 개발과 테스트에는 Node.js 22 이상을 권장합니다.

GitHub에서 저장소를 복제했다면 [플러그인 폴더에서 설치](../README.md#설치-방법)하세요. 이미 MazeLine 카탈로그를 등록한 PC에서는 아래 명령으로 설치할 수 있습니다.

```powershell
orca plugin install jplee.unreal-code-graph --catalog "MazeLine Orca Custom Plugins" --json
```

Orca가 `approval_required`를 반환하면 게시자 `jplee`, MazeLine Gitea 저장소와 [요청 권한](#권한과-로컬-데이터)을 확인하고 동의하는 경우 출력된 `--approve` 명령을 실행합니다. 이후에는 `orca plugin update jplee.unreal-code-graph --json`으로 업데이트합니다.

개발판에서 전환한다면 설치가 끝난 뒤 `orca plugin dev unload local.unreal-code-graph --json`으로 개발 폴더를 해제하세요. 기존 로컬 엔진과 기본 인덱스 DB를 그대로 사용합니다.

### 첫 탐색

1. 탭 바의 **+ → UnrealCodeGraph** 또는 오른쪽 사이드바의 분기 아이콘을 엽니다. 좁은 패널에서는 왼쪽 위 `☰` 버튼을 눌러 인덱스와 검색 기록을 봅니다.
2. 엔진이 없는 PC에서는 **로컬 엔진 설치**를 누릅니다. [공식 Windows x64 ZIP](https://github.com/Naotsun19B/UnrealCodeGraph/releases/download/v0.1.0/UnrealCodeGraph-0.1.0-windows-x64.zip) 약 30.5 MiB를 받고 SHA-256을 확인합니다. 별도 컴파일이나 서버 실행은 필요하지 않습니다.
3. 빈 DB에서 **Movement.cpp 체험**을 누릅니다. 예제는 Unreal Engine 설치 없이 실행할 수 있습니다. 가운데 `SimulateMovement`는 10행 정의, `TickComponent` 아래 위치는 19행 호출부를 보여 줍니다. 함수 이름으로 다른 심볼을 탐색합니다.
4. **인덱스 추가**에서 현재 Orca 워크스페이스를 선택하거나 신뢰하는 로컬 `.uproject`, `.uplugin`, C++ 파일 또는 폴더를 지정합니다. 버전마다 다른 라벨을 지정합니다. 폴더는 절대 경로를 입력해도 됩니다.
5. 소스가 바뀌면 **갱신**을 누릅니다. **관리**에서 변경 확인, 라벨 변경, 인덱스 삭제가 가능합니다. 인덱스 삭제 시 라벨을 다시 입력해야 하며 프로젝트 파일은 그대로 유지됩니다.

## 탐색

| 기능 | 사용 방법 |
|---|---|
| 선언 | `Ctrl+K`로 검색창을 선택하고 `AActor::BeginPlay`처럼 입력합니다. 여러 정의가 있으면 서명으로 구분합니다. |
| 호출 · 연관 | 호출 위치, 상속과 델리게이트 등 구문 기반 후보를 확인합니다. 동명 함수와 조건부 컴파일에 주의하세요. |
| 호출 그래프 | 드래그로 이동하고 `Ctrl+휠`로 확대합니다. **단계 탐색**은 최대 4단계까지 펼칩니다. SVG와 PNG는 Orca 저장 대화상자를 사용합니다. |
| 비교 | 같은 DB 안의 서로 다른 라벨 두 개를 선택하고 심볼을 검색합니다. **코드 비교**로 양쪽 발췌문을 봅니다. |
| 블루프린트 | **블루프린트 검사**로 지원되는 쿠킹 전 UE5 `.uasset`을 열고 직렬화된 함수 참조를 골라 C++에서 검색합니다. |
| 소스 | 위치를 눌러 미리 보고 헤더와 구현 파일 전환, 매크로 확장, 경로 및 코드 복사를 사용합니다. Orca는 현재 로컬 워크스페이스 안의 파일을 엽니다. 외부 파일에는 VS Code, Rider, Visual Studio를 선택하세요. |
| 이동 | `Alt+←/→`는 검색 기록을 이동합니다. `F3`와 `Shift+F3`는 다음 및 이전 결과를 표시합니다. `?`로 단축키를 확인합니다. |

[좁은 사이드바에서 실행한 예제 화면](assets/sidebar.png) · 설정에서 한국어, 영어, 일본어와 테마, 소스 편집기를 선택할 수 있습니다.

분석 결과는 정적 후보입니다. 실행 중 실제 대상이나 API 제거 여부를 단정하기 전에 소스와 빌드 구성을 확인하세요. 원본의 Clang 심층 분석 명령과 지원 범위는 [CLI 및 MCP 참조](https://github.com/Naotsun19B/UnrealCodeGraph/blob/v0.1.0/REFERENCE.md)에 있습니다.

## 봇과 세션에서 조회하기

엔진 설치 후 Orca **Settings → MCP servers**에서 대상 워크스페이스의 `unreal-code-graph` 활성화 상태를 확인합니다. 설치 전에 시작한 세션에서는 MCP 재연결이 필요할 수 있습니다. 기본 DB를 사용하는 탭과 사이드바, 봇은 같은 라벨을 조회합니다. 다른 화면에서 DB를 갱신하면 **목록 새로고침**이 강조됩니다.

- **공유 범위**는 `%LOCALAPPDATA%\OrcaUnrealCodeGraph\workspace.db`의 모든 라벨입니다. **DB 열기**로 다른 DB를 선택해도 MCP가 조회하는 DB는 바뀌지 않습니다. 신뢰 범위가 다른 프로젝트는 별도 DB로 분리하세요.
- **읽기 전용 도구**는 `inspect`, `query`, `compare`, `explore`, `trace`, `unit`, `path`입니다. 인덱스 생성 및 수정은 UI나 CLI에서 수행합니다. 일부 도구는 Clang 분석 결과가 필요합니다.
- **코드 공유**에 유의하세요. MCP 결과의 경로, 서명과 요청한 소스 일부가 세션의 모델에 전달될 수 있습니다.

예제 인덱스를 만든 뒤 봇에게 “UnrealCodeGraph의 Movement 라벨에서 SimulateMovement를 호출하는 곳을 찾아 파일과 줄 번호를 알려줘”라고 요청할 수 있습니다. `inspect` 입력 예시는 아래와 같습니다.

```json
{"items":[{"label":"Movement","name":"SimulateMovement","calls":true}]}
```

같은 DB에서 CLI로 라벨과 선언을 확인할 수도 있습니다.

```powershell
$base = Join-Path $env:LOCALAPPDATA 'OrcaUnrealCodeGraph'
$ucg = Join-Path $base '0.1.0\bin\ucg.exe'
$db = Join-Path $base 'workspace.db'
& $ucg --db $db list
& $ucg --db $db query Movement SimulateMovement
```

## 권한과 로컬 데이터

- `trusted-worker`는 사용자 계정 권한으로 Node.js 워커와 검증된 원본 엔진을 실행합니다. `settings:own`은 UI 설정을 저장하고 `workspace:read`는 현재 폴더를 찾습니다. `workspace:write`는 사용자가 선택한 검색 결과를 Orca의 `editor.open`으로 엽니다.
- 원본 엔진의 전체 기능을 사용하기 위해 각 뷰가 `ucg-desktop.exe --no-browser` 세션을 사용합니다. 엔진은 `127.0.0.1`의 임시 포트를 사용합니다. 워커에만 세션 URL과 토큰을 두고, 화면은 Orca의 요청 브리지를 통해 통신합니다. MCP는 표준 입출력을 사용합니다.
- `.ucgraph`는 탐색기를 여는 텍스트 템플릿입니다. 프로젝트와 DB 위치를 파일 내용에서 가져오지 않습니다. 탭의 검색 상태는 지원되는 Orca 버전에서 뷰 상태로 보관합니다. 엔진은 화면을 닫은 후 유휴 시간이 지나면 종료됩니다.
- 원본 분석 엔진과 예제 파일은 `%LOCALAPPDATA%\OrcaUnrealCodeGraph\0.1.0`에, 검색 기록과 최근 DB 경로는 같은 기본 폴더의 `profile\.unrealcodegraph`에 저장됩니다. 플러그인을 제거해도 이 폴더는 유지됩니다.
- 오프라인 설치는 공식 ZIP을 `%LOCALAPPDATA%\OrcaUnrealCodeGraph\UnrealCodeGraph-0.1.0-windows-x64.zip`에 놓고 **로컬 엔진 설치**를 누릅니다. ZIP의 SHA-256은 `5f515be10f9272d3bd3a5682f445681d720a686abfc9709a2833bee0d421b97c`입니다. 검증에 실패하면 다운로드 파일을 확인하세요.

## 로컬 설치와 개발

카탈로그에 접근할 수 없다면 저장소를 복제한 뒤 루트에서 `orca plugin install .\UnrealCodeGraph --json`으로 로컬 사본을 설치할 수 있습니다. 소스 편집 시 자동으로 다시 로드하려면 `orca plugin dev load .\UnrealCodeGraph --json`을 사용하세요. 이 두 방식의 게시자는 `local`입니다. 카탈로그판과 중복 로드하지 마세요.

### 테스트

저장소 루트에서 실행합니다.

```powershell
orca plugin validate .\UnrealCodeGraph --json
orca plugin test .\UnrealCodeGraph --json
orca plugin check .\UnrealCodeGraph --json
node .\UnrealCodeGraph\tests\panel.mjs
node .\UnrealCodeGraph\tests\smoke.mjs
```

`smoke.mjs`는 Windows 임시 디렉터리에 엔진을 설치해 두 뷰, 소스 위치, 버전 비교, 인덱스 관리, 합성 UE5 블루프린트 참조와 MCP 표준 입출력을 검사합니다. 인수로 공식 ZIP 경로를 주면 다운로드를 생략합니다. Orca 호스트 호출은 테스트 대역을 사용합니다. 실제 프로젝트나 편집기에서 저장한 에셋과의 호환성은 별도로 확인하세요.

## 출처 및 라이선스

[UnrealCodeGraph 원본 소스](https://github.com/Naotsun19B/UnrealCodeGraph/tree/59ea6219ea9ca8c77310d63d56ad3d35a31fcd74/desktop)의 HTML, CSS, 탐색·그래프·코드 표시 스크립트와 영어·일본어 문구를 수정했습니다. 원본 저작권 및 MIT 허가문은 [LICENSE](LICENSE)에 있습니다. 원본 엔진은 배포본의 `THIRD_PARTY_NOTICES.txt`와 `licenses` 디렉터리를 유지합니다.

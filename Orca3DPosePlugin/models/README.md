# 관절식 마네킹 · 두 번째 버전

두 모델 모두 빈 장면에서 [제작 스크립트](../tools/build_mannequins.py)로 만든 독립 자산이다. 제공받은 여성 모델은 체형과 관절 구조를 살펴보는 데만 사용했다. 제작 과정은 원본 파일을 읽지 않으며 원본 메시, 리그, 재질, 포즈를 포함하지 않는다.

| 모델 | Blender | 편집기 자산 | 높이 | 삼각형 수 |
|---|---|---|---|---|
| 여성 · 아이보리 | [원본](Female_Mannequin.blend) | [GLB](../pose/models/female.glb) | 약 1.70 m | 210,304 |
| 남성 · 블루 그레이 | [원본](Male_Mannequin.blend) | [GLB](../pose/models/male.glb) | 약 1.84 m | 210,560 |

여성은 어깨 폭과 허리·골반의 곡선을, 남성은 쇄골·흉곽과 상완, 대퇴의 단면을 다르게 설계했다. 두 모델의 공통 기준은 몸통의 굽힘을 위한 분할선과 어두운 관절, 황동색 축이다.

## 편집과 재생성

각 모델은 메시 81개와 회전 기준점 17개로 구성된다. Blender Outliner에서 Empty를 선택해 로컬 회전을 조절한다. Pelvis → Spine → ChestPivot → NeckPivot → HeadPivot, ChestPivot → Shoulder → Elbow → Wrist, Pelvis → Hip → Knee → Ankle 순서이며 팔다리는 _L과 _R로 구분한다. 스킨 변형이나 IK 없이 부품 단위로 회전한다. 손가락은 손목에 고정된다.

Blender 4.5.9에서 프로젝트 루트를 작업 경로로 두고 blender -b --factory-startup --disable-autoexec -P tools/build_mannequins.py -- female 또는 마지막 인자를 male로 바꿔 실행한다. 해당 모델의 .blend와 .glb 두 파일을 덮어쓰므로 수작업 변경분은 별도 보관한다.

[정면 비교](../verification/mannequins.png) · [편집기 기능 시험](../verification/stage-smoke.html)


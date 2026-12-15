# Quarry 개발 원칙

Quarry는 macOS와 Windows에서 여러 DB를 오가며 매일 쓰는 데스크톱 도구다.
변경의 출발점은 사용자가 하려는 일이다. 판단이 충돌하면 데이터와 실행 대상의 정확성, 작업의 연속성을 먼저 지킨다.

## 아홉 가지 대원칙

1. **Seamless Minimalism** — 조작할 때 필요한 정보만 드러낸다. 같은 문제는 한 곳에서 설명한다.
2. **Data First** — 데이터가 중심이다. 열 너비는 내용에 맞추고, 긴 이름도 서로 구별할 수 있게 표시한다.
3. **Preserve Context** — 탭과 보기를 오가도 초안, 선택, 포커스와 스크롤이 이어져야 한다.
4. **Predictable Behavior** — 화면에서 확인한 연결, DB, 명령과 범위가 실제 실행에 그대로 쓰여야 한다.
5. **Data Integrity** — 원본 값과 정밀도를 보존한다. 다른 사람이 바꾼 데이터를 조용히 덮어쓰지 않는다.
6. **Keyboard First** — 반복 업무는 키보드만으로 끝낼 수 있게 한다. 취소한 뒤에도 바로 다음 작업을 이어갈 수 있어야 한다.
7. **Performance by Default** — 입력과 탐색 중 불필요한 DB 왕복, 렌더링, 메모리 사용을 줄인다. 효과는 측정해서 확인한다.
8. **Earn Every Feature** — 실제 업무에서 이득을 보이는 기능을 남긴다. 추가한 기능은 다시 써 보고 축소와 제거도 검토한다.
9. **Dogfood Everything** — 사용자에게 보이는 변화는 직접 써 보고, 사용자가 받은 결과까지 확인한다.

## 작업에 맞는 스킬

지금 필요한 판단에 해당하는 스킬만 읽는다. 복합 작업은 단계가 바뀔 때 필요한 스킬을 더한다. 화면이 달라지면 디자인도 함께 검토한다.

| 판단할 문제 | 스킬 |
| --- | --- |
| 어떤 불편을 풀고 무엇을 남길까? | [quarry-product](.agents/skills/quarry-product/SKILL.md) |
| 얼마나 보여 주고 어떻게 강조할까? | [quarry-design](.agents/skills/quarry-design/SKILL.md) |
| 다음 입력은 어디로 가고 무엇이 복원될까? | [quarry-experience](.agents/skills/quarry-experience/SKILL.md) |
| 무엇을 읽고 바꾸고 내보내며 어떤 값이 보존될까? | [quarry-data-integrity](.agents/skills/quarry-data-integrity/SKILL.md) |
| 어느 계층에서 처리하고 비용을 어떻게 검증할까? | [quarry-engineering](.agents/skills/quarry-engineering/SKILL.md) |
| 직접 쓰며 무엇을 발견하고 다음 회차에 다시 평가할까? | [quarry-dogfooding](.agents/skills/quarry-dogfooding/SKILL.md) |
| 설치본과 업데이트를 어떻게 검증하고 배포할까? | [quarry-release](.agents/skills/quarry-release/SKILL.md) |

## 검증과 학습

- [개발·검증 절차](docs/development.md)에서 영향받는 경로를 고른다. DB 쓰기 시험은 격리한 데모 데이터로 진행하고 직접 만든 항목만 정리한다.
- 결과는 재현한 업무, 확인한 환경과 실제 변화, 남은 한계로 설명한다. 모의 응답, 실DB, 설치본에서 확인한 범위를 구분한다.
- 재현 가능한 결함은 가까운 회귀 테스트에 남긴다. 여러 작업의 판단을 바꿀 교훈만 해당 스킬에 반영한다. 명령과 세부 사양은 원래 문서에서 관리한다.

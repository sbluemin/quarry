# Quarry 개발 메모

## 구성

| 경로 | 책임 |
| --- | --- |
| `src-tauri/src/model.rs`, `src/core.ts` | 연결, 요청, 결과의 직렬화 계약. Rust의 snake_case는 IPC에서 camelCase로 변환됩니다. |
| `src-tauri/src/lib.rs` | Tauri 명령, 요청별 취소 핸들, 시간 제한, 드라이버 분기, 네이티브 저장 대화상자 |
| `src-tauri/src/store.rs` | 앱 데이터 디렉터리의 연결 목록과 macOS Keychain. 사용자 비밀번호는 프로필 직렬화에서 분리합니다. |
| `src-tauri/src/guard.rs` | 요청 한도, 읽기 전용 검사, 명령 확인. 판별이 불가능한 명령은 확인 대상으로 분류합니다. |
| `src-tauri/src/drivers/sql.rs` | MySQL·MariaDB·SQL Server의 공통 동작과 방언별 식별자, 바인딩, 원본 비교 |
| `src-tauri/src/drivers/sql/` | mysql_async와 tiberius의 연결, 메타데이터, 타입 변환, 트랜잭션 |
| `src-tauri/src/drivers/redis/` | 노드별 SCAN, 자료형별 조회, 변경 스크립트, 콘솔 파서 |
| `src-tauri/src/drivers/mongo.rs` | BSON과 Extended JSON의 왕복, 명령과 집계 분류, 문서 충돌 감지 |
| `src/main.tsx`, `src/Explorer.tsx` | 앱 상태, 탐색 트리, 탭, 실행 기록과 저장한 쿼리 |
| `src/themes.css`, `src/assist/highlight.css`, `src/editor.css` | Modern 2026 테마의 공통 색상, 쿼리 구문 강조, 편집기와 자동 완성 |
| `src/Titlebar.tsx`, `src/shell.css`, `src-tauri/tauri.conf.json` | 창 제어 영역, 탭과 사이드바 배치, 반투명 배경 |
| `src/Switcher.tsx`, `src/PageFind.tsx` | 열린 탭과 저장 쿼리 검색, 페이지 내 셀 찾기 |
| `src/Workspace.tsx`, `src/Editor.tsx` | 탭별 작업, CodeMirror, 선택 실행, 자동 완성, 정렬 |
| `src/assist/` | 연결과 DB별 메타데이터, SQL 별칭과 템플릿, MongoDB·Redis 제안, 구문 강조 |
| `src/Grid.tsx`, `src/EditDialog.tsx` | 가상 스크롤 표, 셀 작업, 상세 보기, 그룹별 차트, 변경 폼 |
| `src/Connection.tsx` | 엔진별 연결 설정, 인증 정보 변경, 테스트와 저장 |

## Modern 2026 테마

Microsoft의 [2026 Dark](https://github.com/microsoft/vscode/blob/main/extensions/theme-defaults/themes/2026-dark.json)와 [2026 Light](https://github.com/microsoft/vscode/blob/main/extensions/theme-defaults/themes/2026-light.json) 색상, [VS Code의 2026 UI 개편](https://code.visualstudio.com/blogs/2026/10/15/modern-ui)에서 소개한 연결형 탭과 조밀한 화면 구성을 기준으로 삼았습니다. 설정값은 기존 `dark`와 `light`를 그대로 사용합니다. 기본 배경과 편집기 구문 색상은 공식 테마를 따르고, 데이터 표의 줄무늬, 상태 배지와 셀 선택은 데이터베이스 작업에 맞게 구성했습니다. 설정 미리보기는 편집기와 같은 색상 변수를 사용합니다.

- 창 배경색을 비교할 때는 불투명으로 설정합니다. 반투명 창은 macOS가 합성하는 배경에 따라 보이는 색이 달라집니다.
- `src/Grid.tsx`의 `ROW_HEIGHT`와 `HEADER_HEIGHT`는 가상 스크롤과 CSS에서 함께 사용합니다. 높이를 바꾸면 키보드 이동, 범위 선택, 고정 머리글을 함께 확인합니다.

## 변경 시 지켜야 할 동작

- macOS는 Tauri의 Overlay 제목 표시줄과 Sidebar 효과를 사용합니다. 기본 창 버튼을 위해 왼쪽 94px을 비웁니다. 44px 높이의 제목 표시줄에서 창 버튼과 로고의 중심은 위에서 22pt입니다. `tao` 0.38은 버튼 높이에 `trafficLightPosition.y`를 더해 제목 표시줄 높이를 정합니다. 이 Mac의 버튼 높이는 14pt, 하단 여백은 9pt이므로 y를 24로 설정했습니다. 창 뒤가 비치려면 문서 루트의 배경은 비워 두고 작업 영역에만 불투명 배경을 칠해야 합니다. 투명도 줄이기는 해당 미디어 기능을 모르는 WebKit에서도 기본 배경이 표시되도록 `@media (prefers-reduced-transparency: reduce)`에서 적용합니다.
- 활성 상태는 배경색과 글자 굵기로 구분합니다. 한쪽 가장자리에 강조선을 넣지 않습니다. 키보드로 이동할 때는 포커스를 받은 컨트롤 전체에 얇은 윤곽선을 표시합니다.
- `public/theme.js`가 첫 화면을 그리기 전에 기존 다크 설정을 복원합니다. 설치본은 Tauri가 `index.html`의 `#startup-theme`에 부여한 스타일 nonce를 CodeMirror에도 전달합니다. 이를 변경할 때는 설치본에서 줄 번호와 SQL 본문 정렬, 하단 상태 표시줄을 확인하세요.

- 콘솔은 탐색기에서 읽은 현재 프로필과 DB의 객체 목록을 공유합니다. SQL은 해당 목록에 있는 객체에만 `describe`를 사용하고, 탐색기를 새로고침하면 새 객체로 교체됩니다. MongoDB는 프로필별 최대 64개 컬렉션에서 각각 최대 256개 필드의 이름과 자료형을 메모리에만 보관합니다. Redis는 탐색기에서 SCAN으로 가져온 범위에 한정합니다.
- `dev/assist.e2e.mjs`는 실제 DB에서 SQL JOIN 별칭과 자료형, 스니펫 이동, 작은 창의 수동 호출, MongoDB 문서 필드, 두 Redis 구성의 HSCAN을 확인합니다. `QUARRY_SNAPSHOTS=1 npx playwright test dev/assist.e2e.mjs`로 화면을 /tmp에 저장할 수 있습니다.
- 드라이버는 개별 요청의 수명 안에서만 세션을 사용합니다. 세션 풀을 도입한다면 트랜잭션, 읽기 전용 모드, 선택 DB와 인증 정보가 다른 탭에 전달되지 않도록 초기화가 필요합니다.
- UI에서 전달하는 연결 ID로 Rust가 프로필과 비밀번호를 가져옵니다. 연결 테스트에서 저장된 비밀번호를 재사용하기 전에 대상 호스트, 계정, TLS 설정이 동일한지 검사합니다.
- 콘솔 변경 확인이 필요한 경우 Rust에서 `QUARRY_CONFIRM_REQUIRED`를 반환합니다. UI는 확인받은 쿼리 문자열로만 다시 요청합니다. 읽기 전용인 경우 확인 여부와 무관하게 거부합니다.
- 구조화된 SQL 변경 요청은 `key`에 복합 키 전체, `original`에 조회했던 원본 행, `data`에 바뀐 열만 전달합니다. MongoDB는 `key.original`에 원본 문서를 보냅니다. Redis는 키 타입과 존재 여부를 확인하며 원본 값의 동시 변경 검사는 제공하지 않습니다.
- Redis Cluster의 키 목록 커서는 노드 위치와 SCAN 커서로 구성됩니다. Docker Desktop에서 호스트와 클러스터가 같은 주소로 노드를 찾도록 세 노드가 하나의 네트워크 네임스페이스를 공유합니다. 데모에는 복제 노드가 없습니다.
- 재현 가능한 빌드를 위해 `package-lock.json`과 `src-tauri/Cargo.lock`을 함께 관리합니다. 외부 배포 전에는 정식 서명·공증, 라이선스 고지, 키체인 접근 및 배포 환경별 TLS 검증을 별도로 진행하세요.

## 회귀 테스트

```sh
source "$HOME/.cargo/env"
npm ci
npm run demo
npm run build
npm test
npm run test:rust
npm run test:ui
cargo fmt --manifest-path src-tauri/Cargo.toml --check
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
npm run package
```

Rust 통합 테스트는 개발용 Docker 주소에만 접속합니다. 임시 테이블, 키와 문서는 테스트 고유 ID로 생성합니다. 키체인 테스트는 임시 프로필과 무작위 비밀번호로 저장·조회·제거를 확인합니다.

Playwright 시나리오는 `dev/*.e2e.mjs`에 있습니다. `dev/ui-fixture.mjs`와 `src-tauri/examples/ui_test_bridge.rs`는 표준 입출력으로 실제 Rust 요청을 전달합니다. 테스트 브리지는 앱 번들에 포함되지 않습니다. 기본적으로 localhost의 1420 포트를 사용합니다. 개발 서버가 이미 열려 있다면 같은 프로젝트인지 확인하세요.

2026년 12월 12일 이 Mac에서 Rust 18개, 프런트엔드 단위 테스트 32개, 브라우저 통합 테스트 30개가 통과했습니다. 여섯 가지 Docker 연결에서 표의 조회 조건을 콘솔로 넘겨 결과를 비교했습니다. 카본 다크 테마 복원, 셀 범위 복사, 저장한 쿼리 다시 열기, 편집 취소, SQL 문장 선택도 검증했습니다. 설치한 앱에서 MySQL 데모의 10만 원 초과 결제 완료 주문 29건을 조회하고 콘솔로 옮겨 실행했습니다. 행을 편집하는 동안 ⌘Q를 눌러 작업을 계속하면 바꾼 값이 유지되는지 확인하고 저장 없이 되돌렸습니다. 쿼리 어시스트는 별도 macOS 테스트 빌드에서 ⌘J를 누르고 orders 별칭의 total_krw를 Tab으로 완성한 뒤 JOIN 결과 29건을 확인했습니다. 테스트 범위에는 운영 DB의 사용자별 ACL, 대규모 동시 접속, 장애 조치, 상용 배포 환경은 포함되지 않습니다.

2026년 12월 13일 열 너비 자동 맞춤 변경 후 프런트엔드 단위 테스트 32개와 브라우저 통합 테스트 32개를 통과했습니다. `dev/grid.e2e.mjs`에서 customers 표의 창 크기별 열 너비, 수동 조절과 복원, 33열 결과의 마지막 행에만 긴 한글이 있는 경우를 확인합니다.

2026년 12월 13일 상단 셸 통합 후 Rust 18개, 프런트엔드 단위 테스트 32개, 브라우저 통합 테스트 37개가 통과했습니다. `dev/shell.e2e.mjs`는 1024×680 창에서 탭 11개 전환, 사이드바 표시, 배경 설정 복원과 투명도 줄이기를 검사합니다. 별도 macOS 빌드에서 MySQL 주문 조회, 날짜 표시, 반투명 배경, 빠른 전환과 상단 더블클릭으로 창 확대·복원을 확인했습니다. 문서의 화면 이미지는 브라우저에서 캡처해 OS 창 제어 버튼과 창 뒤의 실제 배경은 포함하지 않습니다.

`dev/caption.e2e.mjs`는 macOS 창 버튼 여백과 Windows 창 제어 호출을 브라우저에서 모의 검증합니다. Windows용 네이티브 빌드와 테스트는 수행하지 않았습니다. 현재 설치 대상은 macOS이며, Windows 배포에는 키체인 의존성 등을 별도로 이식해야 합니다.

2026년 12월 13일 Modern 2026 개편 후 Rust 18개, 프런트엔드 단위 테스트 32개, 브라우저 통합 테스트 38개를 통과했습니다. `dev/theme.e2e.mjs`는 기본 색상, 주요 요소의 명암비, 미리보기, 탭과 본문의 유지 및 재시작 후 설정 복원을 검증합니다. macOS 테스트 앱에서 MySQL 주문 표를 열고 설정에서 다크로 전환해 100행을 조회한 뒤 빠른 전환으로 라이트로 돌아와 쿼리와 결과가 유지되는지 확인했습니다.

2026년 12월 13일 선택 표시와 창 버튼 정렬 변경 후 Rust 18개, 프런트엔드 단위 테스트 32개, 브라우저 통합 테스트 40개를 통과했습니다. `dev/focus.e2e.mjs`는 두 테마에서 탭, 탐색기, 도구 모음, 표의 선택 표시와 키보드 이동을 검사합니다. 별도 AppKit 테스트 창에서 너비를 1480, 1024, 1920, 1480pt 순서로 바꿔도 세 버튼의 중심이 모두 상단에서 22pt에 유지됐습니다.

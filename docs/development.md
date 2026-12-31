# Quarry 개발 메모

[제품 대원칙과 작업별 스킬](../AGENTS.md)은 저장소 안에서 함께 관리합니다. Codex에서 작업 목적을 설명하거나 스킬을 직접 지정할 수 있습니다.

> $quarry-dogfooding 주문 검색부터 고객 이름 내보내기까지 두 회차로 개선해 줘. 두 번째 회차에는 첫 변경을 계속 쓸 가치가 있는지 판단해 줘.

## 개발과 검증

Node.js 26과 npm, Rust stable을 사용합니다. 아래 명령은 저장소 루트에서 실행합니다. 로컬 DB 통합 테스트는 Docker Desktop, 브라우저 회귀 테스트는 Google Chrome이 필요합니다. 앱을 빌드할 때는 데모 DB를 생략할 수 있습니다.

- **Windows 11**에서는 Visual Studio Build Tools의 C++ 데스크톱 개발 도구, Windows 11 SDK, WebView2 Runtime을 준비합니다. ARM64에서는 MSVC ARM64와 C++ Clang Compiler for Windows도 설치하세요. Rustup에서 프로세서에 맞는 MSVC 툴체인을 사용합니다. PowerShell 실행 정책으로 `npm.ps1`이 차단되면 `npm.cmd`로 실행하세요.
- **macOS**에서는 Xcode 명령줄 도구를 설치하세요. 별도 셸에서 Cargo를 직접 사용하려면 `source "$HOME/.cargo/env"`를 실행합니다.

```sh
npm ci
npm run demo
npm start
```

PostgreSQL 데모는 호스트의 `127.0.0.1:15432`에서 `quarry_demo`로 연결합니다. 기존 데모를 유지하면서 PostgreSQL만 준비하려면 아래 명령으로 새 서비스와 해당 시드만 실행합니다. 시작할 DB로 `mysql`, `mariadb`, `postgresql`, `sqlserver`, `mongodb`, `redis`를 지정할 수 있습니다. `redis`는 단일 서버와 클러스터를 같이 준비합니다.

```sh
npm run demo -- postgresql
```

데모 환경은 Docker Compose 프로젝트 `quarry-dev`로 구동됩니다. 앱의 시작 화면에서 **로컬 Docker 데모 열기**를 누르거나 환경 설정에서 **Docker 데모 연결 추가**를 선택하세요. DB 포트는 호스트의 127.0.0.1에만 게시합니다. 로컬 개발 전용 고정 계정과 인증 없는 Redis를 사용하므로 여기에 업무 데이터를 넣거나 포트를 외부로 전달하지 마세요. SQL Server는 `linux/amd64` 에뮬레이션과 Developer 에디션을 사용하며 Compose에 `ACCEPT_EULA=Y`가 설정되어 있습니다.

| 명령 | 용도 |
| --- | --- |
| `docker compose ps` | 서비스 상태 확인 |
| `npm run demo:stop` | 데이터 볼륨을 유지하고 컨테이너 중지 |
| `docker compose up -d` | 저장된 데이터로 다시 시작 |
| `npm run demo` | 시작 및 예제 데이터 준비. MongoDB의 데모 ID는 다시 채워집니다. |
| `npm test` | 데이터 변환과 필터 단위 테스트 |
| `npm run test:rust` | Rust 단위 테스트와 실제 DB·OS 자격 증명 통합 테스트 |
| `npm run test:ui` | Chrome에서 UI와 Rust 드라이버를 연결해 시나리오 검증 |
| `npm run package` | Windows NSIS 설치 파일 또는 macOS 앱 빌드 |
| `npm run test:mcp` | 패키징한 앱과 공식 SDK의 연결 확인 (자동 협상, 최신 버전 고정, 구버전) |
| `npm run demo:open` | 빌드한 앱으로 데모 연결을 추가하고 orders 열기 |

Windows 설치 파일은 `src-tauri/target/release/bundle/nsis/`에, macOS 앱은 `src-tauri/target/release/bundle/macos/Quarry.app`에 생성됩니다. 기존 앱을 종료한 뒤 Finder에서 새 앱을 사용자 응용 프로그램 폴더로 복사할 수 있습니다. 로컬 임시 서명이며 Apple Developer ID 서명이나 공증은 포함되지 않습니다.

UI 테스트는 테스트 프로세스와 Rust 예제를 표준 입출력으로 연결합니다. 테스트마다 임시 연결 목록을 사용하고 Docker 데모 주소만 허용합니다. 선택 행과 페이지 내보내기는 메모리에서 검사하고, 전체 내보내기는 Rust가 임시 디렉터리에 작성해 검증합니다. 설치본에서도 macOS 저장 대화상자를 통해 주문 100행을 CSV로 저장한 뒤 행 수와 한글 값을 확인했습니다.

## GitHub 릴리스

[Quarry CI](https://github.com/sbluemin/quarry/actions/workflows/ci.yml)는 `main`에 대한 PR과 푸시에서 버전 일치, 프런트엔드 테스트와 빌드, Rust 포맷·Clippy·테스트, MCP 연결을 검사합니다. Docker와 OS 자격 증명 저장소가 필요한 테스트는 [로컬 회귀 테스트 절차](#회귀-테스트)를 따릅니다. `main` 푸시만으로 릴리스가 게시되지는 않습니다.

1. `npm run release:version`으로 버전을 확인합니다. 다음 버전으로 올릴 때는 예를 들어 `npm run release:version -- 0.1.1`을 실행합니다. npm·Cargo·Tauri 설정과 잠금 파일이 함께 갱신됩니다.
2. [첫 릴리스 안내](releases/v0.1.0.md)를 참고해 `docs/releases/v0.1.1.md`를 작성합니다. 변경을 `main`에 반영하고 CI 결과를 확인합니다.
3. [Release Quarry](https://github.com/sbluemin/quarry/actions/workflows/release.yml)의 **Run workflow**에서 `main`을 선택합니다. `publish_tag`가 비어 있으면 빌드와 검증만 진행하며 결과물을 7일간 보관합니다. 정식 게시할 때는 앱 버전과 일치하는 태그를 입력합니다. CLI에서는 `gh workflow run release.yml --ref main -f publish_tag=v0.1.1`을 실행합니다.
4. 워크플로는 macOS Apple Silicon 앱과 Windows x64·ARM64 설치 파일을 새로 빌드합니다. 압축을 해제하거나 설치한 뒤 버전, 아키텍처, MCP 통신과 macOS 서명을 확인합니다. 세 빌드와 체크섬 검증 후 업데이트 파일에 서명하고 서명과 버전을 검증합니다. 모두 통과하면 해당 커밋에 태그를 만들고 정식 릴리스를 Latest로 게시합니다.

기존 방식대로 `main`에 포함된 커밋의 `vX.Y.Z` 태그를 직접 푸시해도 같은 검증과 게시가 진행됩니다. 이미 게시한 버전은 덮어쓰지 말고 새 버전으로 올리세요.

다운로드한 ZIP이나 설치 파일은 Windows PowerShell의 `Get-FileHash -Algorithm SHA256 파일명` 또는 macOS의 `shasum -a 256 파일명`으로 해시를 계산한 뒤 릴리스의 `SHA256SUMS`와 비교하세요.

### 앱 내 업데이트

- `src-tauri/src/updates/`가 인증 없이 GitHub의 `/repos/sbluemin/quarry/releases/latest`를 조회합니다. 현재 버전보다 높은 `vX.Y.Z` 정식 버전만 제안합니다. 설치 요청에서 다시 조회한 태그로 `latest.json`과 배포 파일 경로를 고정합니다. 앱 외부에서 받은 URL, 임의의 실행 파일 또는 다른 플랫폼의 서명은 허용하지 않습니다.
- 수동 설치용 macOS ZIP과 자동 업데이트용 `.app.tar.gz`는 같은 앱에서 만듭니다. Windows는 설치에 사용한 NSIS 파일을 그대로 서명합니다. `dev/updater-release.mjs`가 각 패키지의 서명과 버전·파일명을 검증하고 세 플랫폼의 서명을 `latest.json`에 담습니다. `SHA256SUMS`에는 이 파일도 포함합니다.
- 게시할 때만 GitHub Actions의 `QUARRY_UPDATER_PRIVATE_KEY` 비밀값이 서명 단계에 전달됩니다. 개인키는 저장소 외부에 권한을 제한해 보관하고 별도 백업을 유지하세요. `src-tauri/tauri.conf.json`에는 공개키만 들어갑니다. 기존 앱은 기존 키로 서명한 패키지만 신뢰하므로 키를 교체할 때는 새 공개키를 포함한 전환 버전을 기존 키로 먼저 서명해 배포해야 합니다.
- `node --test dev/check-updater-release.mjs`는 임시 키로 패키지 바꿔치기, 서명 메타데이터 변경, 바이트 변조를 검증합니다. `npm run test:ui -- updater.e2e.mjs`는 GitHub와 설치 호출만 모의합니다. 실제 교체 검증은 별도 식별자와 테스트 키를 쓰는 설치본에서 수행하세요. 개발용 실행 파일에서는 설치가 차단됩니다.

## 구성

| 경로 | 책임 |
| --- | --- |
| `src-tauri/src/model.rs`, `src/core.ts` | 연결, 요청, 결과의 직렬화 계약. Rust의 snake_case는 IPC에서 camelCase로 변환됩니다. |
| `src-tauri/src/lib.rs` | Tauri 명령, 요청별 취소 핸들, 시간 제한, 드라이버 분기, 네이티브 저장 대화상자 |
| `src-tauri/src/store.rs` | 앱 데이터 디렉터리의 연결 목록과 macOS 키체인 또는 Windows 자격 증명 관리자. 사용자 비밀번호는 프로필 직렬화에서 분리합니다. |
| `src-tauri/src/mcp/`, `src/McpDialog.tsx` | [MCP](mcp.md) 표준 입출력과 선택적 HTTPS, 연결 및 구조 탐색, 쿼리 실행과 연동 가이드 |
| `src-tauri/src/guard.rs` | 요청 한도, 읽기 전용 검사, 명령 확인. 판별이 불가능한 명령은 확인 대상으로 분류합니다. |
| `src-tauri/src/drivers/sql.rs` | MySQL·MariaDB·PostgreSQL·SQL Server의 공통 동작과 방언별 식별자, 바인딩, 원본 비교 |
| `src-tauri/src/drivers/sql/postgres.rs` | PostgreSQL 스키마·키 조회, 단일 문장의 열 타입, 원본 정밀도를 유지하는 텍스트 스트림, 트랜잭션 안의 매개변수 바인딩 |
| `src-tauri/src/drivers/sql/` | mysql_async와 tiberius의 연결, 메타데이터, 타입 변환, 트랜잭션 |
| `src-tauri/src/drivers/redis/` | 노드별 SCAN, 자료형별 조회, 변경 스크립트, 콘솔 파서 |
| `src-tauri/src/drivers/mongo.rs` | BSON과 Extended JSON의 왕복, 명령과 집계 분류, 문서 충돌 감지 |
| `src/main.tsx`, `src/Explorer.tsx` | 앱 상태, 탐색 트리, 탭, 실행 기록과 저장한 쿼리 |
| `src/sections.ts`, `src/useSections.ts`, `src/SectionControls.tsx`, `src/sectionDrag.ts` | 로컬 섹션, 연결 순서와 DB 바로가기, 메뉴와 드래그 |
| `src/themes.css`, `src/assist/highlight.css`, `src/editor.css` | Modern 2026 테마의 공통 색상, 쿼리 구문 강조, 편집기와 자동 완성 |
| `src/Titlebar.tsx`, `src/shell.css`, `src-tauri/tauri.conf.json` | 창 제어 영역, 탭과 사이드바 배치, 반투명 배경 |
| `src/TabMenu.tsx`, `src/tabActions.ts` | 탭 정렬, 고정, 일괄 닫기 보호 |
| `src/ConsolePane.tsx`, `src/SidebarResize.tsx`, `src/motion.css` | 패널 크기 조절과 화면 전환, 동작 줄이기 |
| `src/grid-summary.ts`, `src/formatJson.ts` | 선택 범위 수치 집계와 숫자 원문을 유지하는 JSON 정렬 |
| `src/Switcher.tsx`, `src/SnippetList.tsx`, `src/PageFind.tsx` | 열린 탭과 저장 쿼리 검색, 셀·열 이름·JSON 찾기 |
| `src/browsePosition.ts`, `src/RecentFilters.tsx` | 결과의 식별자 기반 선택 복원과 탭별 필터 기록 |
| `src/ChartRows.tsx`, `src/JsonResult.tsx` | 집계별 원본 행 탐색과 개별 문서 찾기·복사 |
| `src/Workspace.tsx`, `src/Editor.tsx` | 탭별 작업, CodeMirror, 선택 실행, 자동 완성, 정렬 |
| `src/assist/` | 연결과 DB별 메타데이터, SQL 별칭과 템플릿, MongoDB·Redis 제안, 구문 강조 |
| `src/Grid.tsx`, `src/EditDialog.tsx` | 가상 스크롤 표, 셀 작업, 그룹별 차트, 변경 폼 |
| `src/Inspector.tsx`, `src/FullValue.tsx` | 행 상세 검색, 원문 보기와 셀 복귀 |
| `src/rowSnapshot.ts`, `src/RowCompare.tsx` | 비교 기준 한 행의 값, 필드와 중첩 경로 대조, 선택한 값의 JSON 복사 |
| `src/Connection.tsx` | 엔진별 연결 설정, 인증 정보 변경, 테스트와 저장 |

## Modern 2026 테마

Microsoft의 [2026 Dark](https://github.com/microsoft/vscode/blob/main/extensions/theme-defaults/themes/2026-dark.json)와 [2026 Light](https://github.com/microsoft/vscode/blob/main/extensions/theme-defaults/themes/2026-light.json) 색상, [VS Code의 2026 UI 개편](https://code.visualstudio.com/blogs/2026/10/15/modern-ui)에서 소개한 연결형 탭과 조밀한 화면 구성을 기준으로 삼았습니다. 설정값은 기존 `dark`와 `light`를 그대로 사용합니다. 기본 배경과 편집기 구문 색상은 공식 테마를 따르고, 데이터 표의 줄무늬, 상태 배지와 셀 선택은 데이터베이스 작업에 맞게 구성했습니다. 설정 미리보기는 편집기와 같은 색상 변수를 사용합니다.

- 창 배경색을 비교할 때는 불투명으로 설정합니다. 반투명 창은 운영체제가 합성하는 배경에 따라 보이는 색이 달라집니다.
- `src/Grid.tsx`의 `ROW_HEIGHT`와 `HEADER_HEIGHT`는 가상 스크롤과 CSS에서 함께 사용합니다. 높이를 바꾸면 키보드 이동, 범위 선택, 고정 머리글을 함께 확인합니다.

## 변경 시 지켜야 할 동작

- macOS는 Tauri의 Overlay 제목 표시줄과 Sidebar 효과를 사용합니다. 기본 창 버튼을 위해 왼쪽 94px을 비웁니다. 44px 높이의 제목 표시줄에서 창 버튼과 로고의 중심은 위에서 22pt입니다. `tao` 0.38은 버튼 높이에 `trafficLightPosition.y`를 더해 제목 표시줄 높이를 정합니다. 이 Mac의 버튼 높이는 14pt, 하단 여백은 9pt이므로 y를 24로 설정했습니다. 창 뒤가 비치려면 문서 루트의 배경은 비워 두고 작업 영역에만 불투명 배경을 칠해야 합니다. 투명도 줄이기는 해당 미디어 기능을 모르는 WebKit에서도 기본 배경이 표시되도록 `@media (prefers-reduced-transparency: reduce)`에서 적용합니다.
- Windows는 `src-tauri/tauri.windows.conf.json`에서 기본 프레임을 제거하고 Acrylic을 사용합니다. 화면 작업 영역보다 창이 클 때는 최대화해서 표시합니다. Windows의 종료 확인창은 `rfd`의 `common-controls-v6` 기능이 있어야 사용자 지정 버튼을 구분합니다.
- `src/platform.ts`에서 단축키와 자격 증명 저장소 이름을 선택합니다. Windows에서는 `Ctrl+Enter`와 `Ctrl+Shift+L` 등 표시 문구와 실제 동작을 함께 확인하세요.
- 활성 상태는 배경색과 글자 굵기로 구분합니다. 한쪽 가장자리에 강조선을 넣지 않습니다. 키보드로 이동할 때는 포커스를 받은 컨트롤 전체에 얇은 윤곽선을 표시합니다.
- `public/theme.js`가 첫 화면을 그리기 전에 기존 다크 설정을 복원합니다. 설치본은 Tauri가 `index.html`의 `#startup-theme`에 부여한 스타일 nonce를 CodeMirror에도 전달합니다. 이를 변경할 때는 설치본에서 줄 번호와 SQL 본문 정렬, 하단 상태 표시줄을 확인하세요.

- 콘솔은 탐색기에서 읽은 현재 프로필과 DB의 객체 목록을 공유합니다. SQL은 해당 목록에 있는 객체에만 `describe`를 사용하고, 탐색기를 새로고침하면 새 객체로 교체됩니다. MongoDB는 프로필별 최대 64개 컬렉션에서 각각 최대 256개 필드의 이름과 자료형을 메모리에만 보관합니다. Redis는 탐색기에서 SCAN으로 가져온 범위에 한정합니다.
- 표 필터는 콘솔과 같은 CodeMirror 편집기를 한 줄로 사용합니다. `WHERE`와 `FILTER`의 제안은 해당 탭에서 불러온 열 정보로만 만듭니다. `dev/filter-assist.e2e.mjs`는 제안 중 DB 요청이 없는지, 제안 선택과 필터 적용이 분리되는지, 긴 조건과 탭 전환 후에도 편집 상태가 유지되는지 확인합니다.
- `dev/assist.e2e.mjs`는 실제 DB에서 SQL JOIN 별칭과 자료형, 열 정보 응답이 늦을 때의 연속 입력, 스니펫 이동, 작은 창의 수동 호출, MongoDB 문서 필드, 두 Redis 구성의 HSCAN을 확인합니다. `QUARRY_SNAPSHOTS=1 npx playwright test assist.e2e.mjs`로 필터와 콘솔 화면을 /tmp에 저장할 수 있습니다.
- 드라이버는 개별 요청의 수명 안에서만 세션을 사용합니다. 세션 풀을 도입한다면 트랜잭션, 읽기 전용 모드, 선택 DB와 인증 정보가 다른 탭에 전달되지 않도록 초기화가 필요합니다.
- UI에서 전달하는 연결 ID로 Rust가 프로필과 비밀번호를 가져옵니다. 연결 테스트에서 저장된 비밀번호를 재사용하기 전에 대상 호스트, 계정, TLS 설정이 동일한지 검사합니다.
- 콘솔 변경 확인이 필요한 경우 Rust에서 `QUARRY_CONFIRM_REQUIRED`를 반환합니다. UI는 확인받은 쿼리 문자열로만 다시 요청합니다. 읽기 전용인 경우 확인 여부와 무관하게 거부합니다.
- 구조화된 SQL 변경 요청은 `key`에 복합 키 전체, `original`에 조회했던 원본 행, `data`에 바뀐 열만 전달합니다. MongoDB는 `key.original`에 원본 문서를 보냅니다. Redis는 작업에 따라 원래 값, 키 타입, 만료 시각과 목록 위치를 대조합니다. 큰 목록 등에서 대조 범위가 제한되는 조건은 [Redis 편집 안내](guide.ko.md#redis)를 따릅니다.
- Redis Cluster의 키 목록 커서는 노드 위치와 SCAN 커서로 구성됩니다. Docker Desktop에서 호스트와 클러스터가 같은 주소로 노드를 찾도록 세 노드가 하나의 네트워크 네임스페이스를 공유합니다. 데모에는 복제 노드가 없습니다.
- 재현 가능한 빌드를 위해 `package-lock.json`과 `src-tauri/Cargo.lock`을 함께 관리합니다. 외부 배포 전에는 정식 서명·공증, 라이선스 고지, 키체인 접근 및 배포 환경별 TLS 검증을 별도로 진행하세요.

## 작업 영역 상태와 전환

- 탭 순서를 바꿀 때 Workspace의 키는 바꾸지 않습니다. 일괄 닫기 대상은 `closableTabs`로 계산합니다. 닫은 탭은 메모리에 최대 10개만 두고 결과 데이터와 실행 요청은 보관하지 않습니다.
- 콘솔은 실행 시점의 명령, 편집기 원문, 행 제한을 함께 보관합니다. 확인 후에도 같은 요청을 사용하고, 실행 대기 중에는 내보내기와 표 조작을 막습니다. SQL 결과 집합은 첫 응답과 같은 구조의 `extraResults` 배열로 확장합니다.
- 표·JSON·차트는 처음 선택할 때 마운트하고 같은 응답에서 다시 볼 때 상태를 보존합니다. 새 응답은 `outputId`로 분리합니다. 결과별 차트 설정은 열 이름·타입·동일 이름의 등장 순서로 다시 연결합니다.
- 애니메이션은 화면 단위로 적용합니다. 가상화한 행과 셀에는 적용하지 않습니다. 시스템의 `prefers-reduced-motion` 또는 앱의 `reduceMotion` 중 하나라도 켜지면 전환 효과를 끕니다.
- `dev/navigation.e2e.mjs`는 탭 순서와 미저장 탭 보호, 복구, 복사, 시스템과 앱의 동작 줄이기를 검증합니다. `dev/workbench-panels.e2e.mjs`는 확대·복원, 실행 오류, 확인 대기 중 편집, 보기 전환, 셀 검색을 다룹니다.

- 전체 내보내기는 `src/ExportDialog.tsx`와 `src-tauri/src/export.rs`가 처리합니다. SQL과 MongoDB는 한 번 연 커서에서 읽습니다. MongoDB CSV는 나중에 등장하는 필드를 반영하려고 임시 파일에 수집하므로 여유 공간이 필요합니다. 열 16,384개 또는 열 이름 합계 16 MiB를 넘으면 JSON을 사용하세요. Redis는 읽는 동안 키가 바뀌면 일관된 스냅샷을 보장하지 않습니다.
- `dev/conflict.e2e.mjs`와 `dev/redis.e2e.mjs`는 편집 도중 별도 세션에서 값을 바꾸고, 충돌 검토 중 다시 바뀐 값과 TTL까지 확인합니다. `run`은 수정 충돌에만 `QUARRY_EDIT_CONFLICT`와 현재 값을 반환합니다. 일반 오류와 MCP 오류에는 이 값이 포함되지 않습니다.
- `dev/results.e2e.mjs`, `dev/multi-results.e2e.mjs`, `dev/search-feedback.e2e.mjs`에서 필터·검색·차트·다중 결과·저장 범위를 확인합니다. `src-tauri/tests/export.rs`에서 실제 파일과 취소 동작을 검사합니다.
- `dev/browse-pages.e2e.mjs`는 직접 이동, 페이지 크기 변경, 앞뒤 페이지 단축키, 넓은 표, 숫자 찾기, 전체 건수와 내보내기, Redis 인덱스와 점수순을 검증합니다. 표의 행 번호는 필터와 정렬을 적용한 결과에서 1부터 세고, Redis 리스트의 인덱스는 0부터 셉니다. 표 조회와 전체 건수 조회는 서로 다른 요청으로 취소합니다.
- `dev/workflow-review.e2e.mjs`는 선택 영역과 집계 파일의 열·값, 페이지별 검색, 외래 키 이동, 중첩 문서와 숫자 표시를 확인합니다. 탭 전환 검사는 첫 프레임에서 마지막 행이 보이는지도 확인합니다. 숨겨진 표의 크기와 스크롤 위치는 일시적으로 0이 되므로 이때의 측정값은 저장하지 않습니다.
- `dev/sections.e2e.mjs`와 `dev/feedback.e2e.mjs`는 섹션 편집·이동, 여러 섹션의 DB 바로가기, 좁은 탐색기의 키보드 경로, 콘솔 연결, 재시작 동작을 확인합니다. `sourceSections.v1`에는 섹션 구성과 연결 ID, 바로가기의 DB 이름만 기록합니다. 연결을 제거하거나 접속 대상을 바꾸면 이전 바로가기를 정리합니다.
- 단축키로 찾기를 열면 새 입력이 들어오기 전에 기존 검색어를 선택해야 합니다. `dev/feedback.e2e.mjs`는 ⌘F와 ⌘K 직후 첫 부분을 입력하고 다음 프레임에 나머지를 입력해, 지연된 전체 선택이 앞부분을 덮어쓰지 않는지 검사합니다.
- `dev/row-compare.e2e.mjs`는 연결 간 비교, 쿼리 재실행 전후의 값, 검색 중 복사 범위, 큰 본문과 키보드 복귀를 확인합니다. 기준 행은 원본 탭이 닫힐 때 해제합니다. 비교를 위해 DB 요청을 보내거나 기준을 디스크에 저장하지 않습니다.
- `dev/fieldwork.e2e.mjs`와 `dev/compare.e2e.mjs`는 비교 탭, 열 고정, 새로고침 후 선택 복귀, 차트의 집계 원본, JSON 찾기와 최근 필터를 검증합니다. 필터 원문과 선택 위치는 탭에 두고, 데모 재개용 저장값에는 필터 적용 여부만 추가합니다.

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
npm run test:mcp
```

Rust 통합 테스트는 개발용 Docker 주소에만 접속합니다. 임시 테이블, 키와 문서는 테스트 고유 ID로 생성합니다. 자격 증명 테스트는 임시 프로필과 무작위 비밀번호로 저장·조회·제거를 확인합니다.

Playwright 시나리오는 `dev/*.e2e.mjs`에 있습니다. `dev/ui-fixture.mjs`와 `src-tauri/examples/ui_test_bridge.rs`는 표준 입출력으로 실제 Rust 요청을 전달합니다. 테스트 브리지는 앱 번들에 포함되지 않습니다. 기본적으로 localhost의 1420 포트를 사용합니다. 개발 서버가 이미 열려 있다면 같은 프로젝트인지 확인하세요.

macOS에서 WebKit의 클릭과 키보드 포커스까지 확인하려면 `npx playwright install webkit`을 한 번 실행하고 `QUARRY_WEBKIT=1 npm run test:ui`를 실행하세요. 시스템 투명도 설정 전환을 모의하는 한 건은 Chrome DevTools Protocol이 필요해 Chrome에서만 실행합니다.

2026년 12월 12일 이 Mac에서 Rust 18개, 프런트엔드 단위 테스트 32개, 브라우저 통합 테스트 30개가 통과했습니다. 여섯 가지 Docker 연결에서 표의 조회 조건을 콘솔로 넘겨 결과를 비교했습니다. 카본 다크 테마 복원, 셀 범위 복사, 저장한 쿼리 다시 열기, 편집 취소, SQL 문장 선택도 검증했습니다. 설치한 앱에서 MySQL 데모의 10만 원 초과 결제 완료 주문 29건을 조회하고 콘솔로 옮겨 실행했습니다. 행을 편집하는 동안 ⌘Q를 눌러 작업을 계속하면 바꾼 값이 유지되는지 확인하고 저장 없이 되돌렸습니다. 쿼리 어시스트는 별도 macOS 테스트 빌드에서 ⌘J를 누르고 orders 별칭의 total_krw를 Tab으로 완성한 뒤 JOIN 결과 29건을 확인했습니다. 테스트 범위에는 운영 DB의 사용자별 ACL, 대규모 동시 접속, 장애 조치, 상용 배포 환경은 포함되지 않습니다.

2026년 12월 13일 열 너비 자동 맞춤 변경 후 프런트엔드 단위 테스트 32개와 브라우저 통합 테스트 32개를 통과했습니다. `dev/grid.e2e.mjs`에서 customers 표의 창 크기별 열 너비, 수동 조절과 복원, 33열 결과의 마지막 행에만 긴 한글이 있는 경우를 확인합니다.

2026년 12월 13일 상단 셸 통합 후 Rust 18개, 프런트엔드 단위 테스트 32개, 브라우저 통합 테스트 37개가 통과했습니다. `dev/shell.e2e.mjs`는 1024×680 창에서 탭 11개 전환, 사이드바 표시, 배경 설정 복원과 투명도 줄이기를 검사합니다. 별도 macOS 빌드에서 MySQL 주문 조회, 날짜 표시, 반투명 배경, 빠른 전환과 상단 더블클릭으로 창 확대·복원을 확인했습니다. 문서의 화면 이미지는 브라우저에서 캡처해 OS 창 제어 버튼과 창 뒤의 실제 배경은 포함하지 않습니다.

`dev/caption.e2e.mjs`는 macOS 창 버튼 여백과 Windows 창 제어 호출, Ctrl 단축키 표시, 자격 증명 안내를 브라우저에서 모의 검증합니다.

2026년 12월 13일 Modern 2026 개편 후 Rust 18개, 프런트엔드 단위 테스트 32개, 브라우저 통합 테스트 38개를 통과했습니다. `dev/theme.e2e.mjs`는 기본 색상, 주요 요소의 명암비, 미리보기, 탭과 본문의 유지 및 재시작 후 설정 복원을 검증합니다. macOS 테스트 앱에서 MySQL 주문 표를 열고 설정에서 다크로 전환해 100행을 조회한 뒤 빠른 전환으로 라이트로 돌아와 쿼리와 결과가 유지되는지 확인했습니다.

2026년 12월 13일 선택 표시와 창 버튼 정렬 변경 후 Rust 18개, 프런트엔드 단위 테스트 32개, 브라우저 통합 테스트 40개를 통과했습니다. `dev/focus.e2e.mjs`는 두 테마에서 탭, 탐색기, 도구 모음, 표의 선택 표시와 키보드 이동을 검사합니다. 별도 AppKit 테스트 창에서 너비를 1480, 1024, 1920, 1480pt 순서로 바꿔도 세 버튼의 중심이 모두 상단에서 22pt에 유지됐습니다.

## Windows 설치본 검증

2026년 12월 13일 Windows 11 Pro ARM64 VM에서 Rust MSVC, Visual Studio Build Tools 2022, Windows SDK 10.0.26100, Clang과 Node.js 26으로 두 설치 파일을 빌드했습니다. ARM64는 네이티브로, x64는 Windows on Arm의 x64 에뮬레이션으로 실행했습니다. Intel·AMD PC와 GitHub 호스팅 러너에서의 실행은 별도 확인 대상입니다.

- `npm.cmd ci` 후 `npm.cmd run package`를 실행합니다. ARM64 호스트에서 x64용 파일도 만들려면 MSVC x64 도구를 설치하고 `rustup target add x86_64-pc-windows-msvc` 후 `npm.cmd run package -- --target x86_64-pc-windows-msvc`를 실행합니다. 두 번째 설치 파일은 `src-tauri/target/x86_64-pc-windows-msvc/release/bundle/nsis/`에 생성됩니다.
- 설치한 앱의 기본 경로는 `%LOCALAPPDATA%\Quarry\dbtool.exe`입니다. 설치 프로그램 자체와 앱의 아키텍처는 서로 다를 수 있습니다. 릴리스 워크플로는 설치 후 앱의 PE 헤더를 검사합니다. PowerShell에서는 `npm.cmd run test:mcp -- "$env:LOCALAPPDATA\Quarry\dbtool.exe"`로 설치본을 검증합니다.
- 이번 테스트에서는 호스트의 Docker 데모 포트를 해당 VM의 루프백 주소에만 임시로 연결했습니다. Windows에서 Rust 테스트 31개와 프런트엔드 단위 테스트 32개가 통과했습니다. 두 설치본 모두 공식 MCP SDK의 세 가지 협상 방식과 실제 DB 목록 조회, 저장한 읽기 전용 프로필을 통한 쿼리 실행에 성공했습니다.
- 두 설치본에서 MySQL, MariaDB, SQL Server, MongoDB 주문 데이터와 Redis 단일 서버·클러스터의 해시 값을 확인했습니다. ARM64에서는 임시 상품 한 건을 추가·수정·삭제한 뒤 DB에서 삭제를 확인했습니다. SQL 자동 완성과 구문 강조, JOIN 결과 29행, 한글을 포함한 CSV 저장, 앱 재실행 후 자격 증명 복원과 삭제를 검증했습니다. [주문 표](windows-light-grid.png)와 [SQL 콘솔](windows-dark-console.png)은 설치본의 WebView2 화면입니다.
- 창 제어 회귀 테스트는 최대화와 복원, 최소화 후 복원과 Alt+F4, 최소화 상태의 시스템 닫기, 미저장 종료창의 두 선택지까지 확인합니다. Windows 자동화에서는 프로세스 ID와 창 클래스 `Tauri Window`를 함께 확인하세요. 최소화하면 프로세스의 `MainWindowHandle`이 내부 이벤트 처리 창을 가리킬 수 있습니다.

- 앱에서 설치를 선택하고 최신 태그·파일·서명·버전 검증과 작업 상태 재확인, 취소 가능 구간이 끝나면 해당 실행 파일의 `--mcp` 서버들이 스스로 종료합니다. macOS는 실행 경로별 파일 잠금, Windows는 실행 파일 옆의 임시 파일을 사용합니다. Rust 테스트는 대기 중인 세 연결, 즉시 재접속, 다른 경로의 복사본과 설치 잠금 해제 후 재접속을 검사합니다.
- Windows에서는 Restart Manager로 점유를 다시 조회합니다. 현재 앱 및 Windows on Arm의 x64 변환 서비스 `XtaCache` 외에 다른 창 등 점유자가 남으면 강제 종료 없이 설치를 중단해야 합니다. 확인·취소·검증 실패 시 기존 연결의 `ping` 응답과 미저장 작업을 확인하세요.
- 앱이 NSIS에 `/UPDATE /QUARRYMCP`와 설치 경로를 넘기면 설치 프로그램도 종료 신호를 유지하고 파일 교체 전에 점유를 재확인합니다. `dev/check-windows-update.ps1`은 이때 다시 연결한 서버 3개가 종료되고 설치가 끝나는지 검사합니다. 기존 `/UPDATE` 단독 경로에서는 계속 점유한 서버를 보호하고 1.5초 뒤 종료한 서버는 기다립니다. v0.8.0의 앱은 설치 프로그램을 시작하기 전에 점유를 검사하므로 첫 업데이트 때 직접 연결을 끊어야 할 수 있습니다.

## 2026년 12월 13일 작업 영역 개선 검증

- macOS에서 프런트엔드 단위 테스트 37개, Rust 테스트 31개, 배포용 프런트엔드와 Rust 브리지를 사용한 Playwright 통합 테스트 57개가 통과했습니다. 통합 테스트에는 Docker 데모 6개 연결, 지연 응답 재현, 두 테마와 동작 줄이기 검증이 포함됩니다.
- macOS 설치본에서 MariaDB 고객 표를 콘솔로 열어 실행했습니다. 결과를 확대했다가 Esc를 누르면 편집기가 다시 포커스를 받고, 닫은 콘솔을 다시 열면 SQL이 복원되며 실행 대기 상태가 됩니다. 패키지의 MCP 연결 테스트 3가지도 통과했습니다.
- Windows 11 ARM64 VM에서 x64와 ARM64 설치 파일을 차례로 설치했습니다. 각 설치본의 WebView2에서 MySQL 주문 금액 두 건의 합계 152,000과 평균 76,000, 행 상세 이동, 탭 고정, 30행 콘솔 결과, 셀 전체 일치 검색, 닫은 콘솔 복구, 표·JSON·차트 전환과 동작 줄이기를 확인했습니다. x64 실행은 Windows의 에뮬레이션을 사용했습니다.

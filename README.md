# Quarry

Rust와 Tauri 2를 사용하는 macOS 및 Windows용 데이터베이스 클라이언트입니다. 한국어 UI, 키보드 단축키, 테이블과 문서 편집, 쿼리 콘솔을 제공합니다. DB 연결은 앱 내부의 Rust 드라이버가 직접 처리합니다. 설치형 앱에는 별도 HTTP 서버나 외부 서비스가 필요하지 않습니다.

![Dark Modern 2026에서 MySQL 주문 테이블을 조회하는 SQL 콘솔](docs/modern-dark-console.png)

## 바로 사용하기

[최신 정식 릴리스 다운로드](https://github.com/sbluemin/quarry/releases/latest) · [변경 내역](https://github.com/sbluemin/quarry/releases) · [CI 결과](https://github.com/sbluemin/quarry/actions/workflows/ci.yml)

- **Windows 11**에서 설정 → 시스템 → 정보의 시스템 종류를 확인하세요. Intel·AMD PC는 x64, Windows on Arm은 ARM64용 `-setup.exe`를 실행한 뒤 시작 메뉴에서 Quarry를 엽니다. 설치는 현재 사용자 계정에 적용됩니다. Windows 설치 파일은 코드 서명되지 않았습니다.
- **macOS 13 이상**에서는 Apple Silicon용 ZIP을 풀고 `Quarry.app`을 응용 프로그램 폴더에 복사해 실행합니다. 앱은 임시 서명되어 있으며 Apple Developer ID 서명과 공증은 포함되지 않습니다.
- 직접 빌드하려면 [개발과 검증](#개발과-검증)을 참고하세요. 이 문서의 ⌘ 단축키는 Windows에서 Ctrl을 사용합니다. 예를 들어 쿼리 실행은 **Ctrl+Enter**, SQL 문장 선택은 **Ctrl+Shift+L**입니다.

Windows 11 설치본에서 촬영한 [라이트 테마 주문 표](docs/windows-light-grid.png)와 [다크 테마 쿼리 콘솔](docs/windows-dark-console.png)을 확인할 수 있습니다.

왼쪽 하단의 달·해 아이콘으로 **Dark Modern 2026**과 **Light Modern 2026**을 전환합니다. [환경 설정(⌘ ,) → 화면 테마](docs/modern-settings.png)에서 구문 강조를 미리 보거나 **⌘P**로 전환할 테마 이름을 검색할 수 있습니다. 열린 탭과 쿼리 결과는 유지되며, 앱을 다시 열면 마지막 테마가 적용됩니다.

| 테마 | 표 | 쿼리 편집기 |
| --- | --- | --- |
| Dark Modern 2026 | [주문 표](docs/modern-dark-grid.png) | [SQL 콘솔](docs/modern-dark-console.png) |
| Light Modern 2026 | [주문 표](docs/modern-light-grid.png) | [SQL 콘솔](docs/modern-light-console.png) |

[다크](docs/focus-dark.png)와 [라이트](docs/focus-light.png) 모두 현재 탭과 연결을 배경색과 글자 굵기로 표시합니다. 표에서 여러 셀을 선택하면 현재 셀의 배경이 더 진해집니다.

상단의 빈 곳을 드래그하면 창이 이동하고, 더블클릭하면 창 크기가 전환됩니다. [여러 탭을 연 작은 창](docs/shell-narrow.png)에서는 탭 위에서 스크롤하거나 **⌘P**로 원하는 탭을 찾을 수 있습니다.

상단과 왼쪽 사이드바는 기본으로 반투명합니다. **환경 설정(⌘ ,) → 상단과 사이드바 배경**에서 불투명으로 바꿀 수 있습니다. 표와 쿼리 편집기는 항상 불투명합니다. 시스템의 투명도 줄이기 설정을 우선하며, 실제 배경 효과는 창 뒤에 있는 화면에 따라 달라집니다.

**환경 설정 → 화면 전환**은 기본적으로 시스템의 동작 줄이기 설정을 따릅니다. 앱에서만 전환 효과를 끄려면 **동작 줄이기**를 선택하세요.

### 연결과 조회

1. 시작 화면에서 엔진을 고르거나 **연결 추가**를 누른 뒤 호스트, 포트, 계정과 기본 DB를 설정합니다. MongoDB의 인증 DB와 Redis의 DB 번호를 지정할 수 있습니다. 호스트에는 URI 대신 주소를 입력합니다.
2. **연결 테스트**에서 버전과 응답 시간을 확인하고 저장합니다. 새 업무용 연결은 읽기 전용으로 시작합니다. 연결별 색상은 탭 아이콘에 표시됩니다.
3. 탐색기에서 연결과 DB를 펼치고 테이블·컬렉션·키를 클릭합니다. **⌘K**로 연결과 이미 불러온 객체를 찾습니다. 예를 들어 주문 테이블을 연 뒤에는 `mysql orders`로 찾아 Enter를 눌러 돌아올 수 있습니다. 검색어를 입력할 때 다른 서버에 접속하지 않습니다. **모두 접기**로 목록을 정리하고 **현재 탭 위치 찾기**로 작업 중인 객체를 다시 펼칠 수 있습니다.
4. **⌘L**로 표 필터에 조건을 입력합니다. 제안이 뜨면 **Tab**으로 완성하고 **Enter**로 조회합니다. **Esc**는 제안 목록을 닫고, 목록이 닫혀 있으면 마지막으로 적용한 조건을 복구합니다. 열 제목은 오름차순, 내림차순, 정렬 해제 순으로 동작합니다. **⌘F**는 현재 페이지 안에서 값을 찾아 해당 셀로 이동합니다. **대소문자 구분**과 **셀 전체 일치**를 조합할 수 있습니다. Enter와 Shift+Enter로 다음·이전 항목을 찾습니다.
5. 더블클릭으로 [행 상세](docs/inspect.png)를 열고 필드명이나 값을 검색합니다. 마우스로 드래그하거나 Shift와 방향키로 여러 셀을 선택하고 **⌘C**로 스프레드시트에 붙일 수 있는 탭 구분 텍스트를 복사합니다. 행 번호를 클릭하면 한 행 전체가 선택됩니다. 열 너비는 [열 제목과 현재 페이지 값에 맞춰 자동 조절](docs/customers-fit.png)됩니다. 긴 텍스트는 최대 340px까지 표시합니다. 열 경계를 드래그해 넓히거나 더블클릭해 자동 너비로 되돌릴 수 있습니다. 셀을 우클릭하면 값이나 행 JSON을 복사하거나 해당 값으로 필터링할 수 있습니다.
6. **콘솔 열기**는 [SQL](docs/filtered.png)과 [MongoDB](docs/mongo.png)에서 조회한 페이지의 조건, 정렬, 범위를 반영합니다. Redis는 키 유형에 맞는 [조회 명령](docs/redis-cluster.png)을 가져옵니다. 해시와 집합의 SCAN 커서는 배치를 가리키므로 화면에서 나눠 본 행과 콘솔 배치는 다를 수 있습니다. 콘솔에서 쿼리를 편집하면 결과에 이전 실행 표시가 붙습니다. **실행문 보기**로 어떤 명령의 결과인지 확인할 수 있습니다. 결과는 표, JSON, [차트](docs/chart.png)로 살펴보고 현재 페이지를 CSV 또는 JSON으로 내보낼 수 있습니다.
7. **⌘S**로 이름을 붙여 저장합니다. 같은 탭에서 다시 저장하면 기존 항목이 갱신됩니다. **⌘P**로 탭, 저장한 쿼리의 이름과 본문, 앱 동작을 찾습니다. 저장한 쿼리가 이미 열려 있으면 그 탭으로 이동합니다.
8. 수정할 때 대상 연결과 계정을 확인하고 쓰기 가능한 연결에서 한 행을 선택하세요. **변경 비교**에서 [원래 값과 저장할 값](docs/compare.png)을 확인한 다음 저장하거나 되돌릴 수 있습니다. 여러 행을 선택한 상태에서는 수정과 삭제가 비활성화됩니다. SQL 행 수정·삭제에는 기본 키가 필요합니다.

### 작업 중 자주 쓰는 기능

- **탭**을 드래그해 순서를 바꿉니다. 우클릭이나 Shift+F10으로 고정하거나 여러 탭을 닫습니다. 일괄 닫기는 고정한 탭, 미저장 탭과 실행 중인 콘솔을 유지합니다. **⇧⌘T**로 이번 세션에서 닫은 탭을 최근 10개까지 다시 엽니다. 표는 새로 조회하며 콘솔의 쿼리는 직접 실행합니다. 명시적으로 버린 변경은 복구되지 않습니다.
- **Shift + 열 제목 클릭**으로 현재 페이지의 한 열을 선택합니다. 여러 셀을 선택한 뒤 하단의 [선택 범위 통계](docs/selection-stats.png)를 누르면 숫자 개수와 합계, 평균, 최솟값, 최댓값을 각각 복사할 수 있습니다. 평균이 반올림되면 ≈ 기호가 붙습니다.
- **행 상세**의 이전·다음 버튼으로 필드 검색을 유지하면서 다른 행을 살펴봅니다. 긴 필드는 전체 보기에서 줄 바꿈, JSON 정렬, 원문 복사를 사용할 수 있습니다.
- **편집기와 사이드바**의 구분선을 끌거나 방향키로 크기를 조절합니다. 더블클릭하면 기본 크기로 돌아갑니다. 콘솔의 **결과 확대**를 누르고 Esc로 편집기를 복원합니다. 같은 결과에서 표, JSON, 차트를 전환하면 보던 위치와 차트 설정이 유지됩니다.
- **[실행 기록](docs/console-history.png)**에서 연결명, DB, 쿼리 본문을 공백으로 구분해 검색합니다. ↓와 Enter로 콘솔에 열거나 복사 버튼으로 쿼리 원문을 가져옵니다.

### 단축키

| 단축키 | 동작 |
| --- | --- |
| ⌘ N / ⌘ T | 새 연결 / 새 콘솔 |
| ⌘ K / ⌘ B | 탐색기 검색 / 사이드바 토글 |
| ⌘ P / ⌘ 1~9 | 빠른 전환 / 탭 번호로 전환 |
| ⌘ L / ⌘ F | 표 필터 / 현재 페이지 또는 SQL 편집기에서 찾기 |
| ⌘ J 또는 Ctrl Space | 표 필터 또는 콘솔에서 어시스트 열기 |
| ↑ ↓ / Tab 또는 Enter / Esc | 제안 이동 / 적용 / 닫기 |
| Tab / ⇧ Tab | 템플릿의 다음 / 이전 입력 위치로 이동 |
| ⇧ ⌘ L / ⌘ Enter | 커서가 놓인 SQL 문장 선택 / 선택 영역 또는 전체 실행 |
| ⌘ S | 쿼리 저장 또는 갱신 |
| ⌘ R / ⌘ W | 테이블 새로고침 / 탭 닫기 |
| ⇧ ⌘ T | 닫은 탭 다시 열기 |
| 방향키 / Enter | 셀 이동 / 행 상세 |
| ⌘ A / ⇧ Space | 표에서 현재 페이지 전체 / 현재 행 선택 |
| ⌘ C / ⇧ ⌘ C | 선택 영역 복사 / 열 이름과 함께 복사 |
| ⌘ , | 테마, 투명도, 화면 전환, 쿼리 어시스트, 기본 페이지 크기 설정 |

## MCP로 AI 도구 연결하기

1. **⌘P → MCP 연결 가이드**를 엽니다. 왼쪽 MCP 아이콘과 환경 설정에서도 열 수 있습니다. [다크 화면](docs/mcp-dark.png) · [라이트 화면](docs/mcp-light.png)
2. **Codex**, **VS Code**, **기타 (JSON)** 중 하나를 선택합니다. Codex와 VS Code는 파일 경로도 복사할 수 있습니다.
   - 기존 JSON에 서버 목록이 있다면 **기존 servers에 추가** 또는 **기존 mcpServers에 추가**를 선택하세요. 해당 목록 안에 넣을 `"quarry"` 항목만 복사됩니다.
3. **설정 복사**를 눌러 안내된 파일에 붙여넣고 저장합니다. Codex에 `[mcp_servers.quarry]`가 이미 있다면 그 블록만 교체하세요.
4. 가이드의 두 번째 단계에 따라 서버를 시작하거나 도구를 재시작합니다. **질문 복사**를 눌러 새 대화에 붙여넣고 사용 가능한 DB와 읽기 전용 여부를 확인하세요.

클라이언트가 설치된 앱을 `--mcp`로 실행해 표준 입출력으로 통신합니다. Quarry 창이 닫혀 있어도 동작합니다. 앱을 옮긴 경우 설정을 다시 복사하세요. 연결을 해제할 때는 AI 도구에서 `quarry` 서버를 제거하고 도구를 재시작합니다.

**접근 범위**는 Quarry에 저장된 모든 연결입니다. 조회 결과는 마스킹 없이 AI 도구에 전달됩니다. 쓰기 가능한 연결은 AI 도구에서 `execute`를 허용하면 별도의 앱 확인창 없이 DDL·DML을 실행합니다. 변경을 원치 않는 연결은 읽기 전용으로 두고 DB 계정 권한도 확인하세요.

[지원 도구와 사용 예시, 검증 결과](docs/mcp.md)

## 쿼리 어시스트와 구문 강조

표 필터와 콘솔에서 입력을 시작하거나 **⌘J**로 현재 위치에 맞는 제안을 확인하세요. 방향키로 고르고 **Tab** 또는 **Enter**로 입력합니다. **Esc**로 목록을 닫거나 **⌘Enter**로 바로 실행할 수 있습니다. 자동 표시를 끄려면 **환경 설정 → 쿼리 어시스트 → 수동 호출만**을 선택하세요.

- **[표 필터](docs/filter-assist.png)**에서 `id is not`까지 입력하고 **Tab**을 누르면 `id is not NULL`이 됩니다. **Enter**로 조회하세요. SQL의 `WHERE`는 현재 표의 열·자료형과 조건 연산자, 함수를 제안합니다. MongoDB의 `FILTER`는 불러온 문서의 필드와 조건 연산자를 제안합니다. 제안을 만들 때 DB를 추가로 조회하지 않습니다.
- **SQL**에서 `SELECT * FROM ord`까지 입력하면 테이블을 제안합니다. `SELECT * FROM orders o WHERE o.`에서는 별칭에 해당하는 열과 자료형, 기본 키 표시를 볼 수 있습니다. JOIN으로 여러 테이블을 연결한 경우에도 별칭별로 구분합니다. SQL Server는 `dbo.`처럼 스키마를 입력할 수 있습니다.
- **조회 템플릿**은 빈 SQL 콘솔에서 ⌘J를 눌러 `SELECT … FROM` 또는 `SELECT … GROUP BY`를 고릅니다. Tab으로 테이블 이름과 행 제한 등 입력 위치를 옮깁니다. SQL Server의 조회 제한은 TOP, MySQL·MariaDB는 LIMIT을 사용합니다.
- **[MongoDB](docs/assist-mongo.png)** 콘솔에서 `fi`를 입력해 find 템플릿을 적용하고 컬렉션을 고르세요. Tab으로 filter 안에 들어가 필드를 입력하거나 조건식에서 `$g`로 `$gt`, `$gte` 등을 찾을 수 있습니다. 필드는 이 연결에서 표로 열거나 find로 조회한 최근 문서의 최상위 필드에 한정됩니다.
- **[Redis 단독·클러스터](docs/assist-redis.png)** 콘솔에서 `HSCAN `을 입력하면 탐색기에 불러온 해시 키만 제안합니다. 키와 커서를 입력하면 MATCH, COUNT 등 다음에 쓸 수 있는 옵션이 표시됩니다.

[Dark Modern 2026 자동완성](docs/assist.png) · [Light Modern 2026 자동완성](docs/assist-light.png) · [SQL 구문 강조와 실행 결과](docs/highlight.png)

입력 중인 쿼리를 외부 AI 서비스로 보내거나 자동 실행하지 않습니다. 현재 연결의 탐색기 목록을 사용하며 필요한 SQL 열 정보만 DB에 별도로 요청합니다. 열 구조를 바꿨거나 권한 문제를 해결한 뒤에는 탐색기에서 해당 DB 목록을 새로고침하세요. 구문 강조는 잘못된 쿼리도 색상으로 표시할 수 있으므로 실행 전에는 대상과 조건을 확인하세요.

## DB별 작업 예시

| 엔진 | 탐색·조작 | 로컬 데모 포트 |
| --- | --- | --- |
| MySQL 8.4 | 테이블·뷰, 열·기본 키·NULL·자동 생성 정보, 행 편집, SQL | 13306 |
| MariaDB 11.4 | MySQL과 공통 데이터 그리드, MariaDB SQL 문법 | 13307 |
| SQL Server 2022 Developer | DB·스키마별 탐색, 행 편집, T-SQL, SQL 계정 | 11433 |
| Redis 7.4 Standalone | DB 번호, SCAN 패턴, 키 생성·변경·삭제, TTL | 16379 |
| Redis 7.4 Cluster | 3개 프라이머리의 SCAN과 슬롯 기반 명령 라우팅, DB 0 | 17000–17002 |
| MongoDB 8 | 문서와 인덱스 조회, 필터, Extended JSON 편집, 집계 | 27018 |

데모 DB 이름은 `quarry_demo`입니다. Redis는 DB 0을 사용합니다. 아래 예시는 해당 엔진의 **콘솔**에서 각각 실행합니다.

### SQL

`orders` 테이블 필터에는 `status = 'paid' AND total_krw >= 50000`처럼 WHERE 뒤 조건만 넣습니다. 아래 문장은 세 SQL 엔진에서 실행할 수 있습니다.

```sql
SELECT status, COUNT(*) AS order_count, SUM(total_krw) AS total
FROM orders
GROUP BY status
ORDER BY total DESC;
```

SQL 표 편집은 파라미터 바인딩을 사용합니다. 수정·삭제 직전에 같은 트랜잭션에서 행을 잠그고 원본과 비교합니다. 동시 변경이 감지되면 새로고침 후 다시 편집하세요. MySQL과 MariaDB에서 이 검사는 트랜잭션을 지원하는 테이블에 적용됩니다. 삽입 시 기본값, NULL, 빈 문자열을 구분합니다.

### MongoDB

표 필터에는 `{"customer.city":"서울","total":{"$gte":30000}}`처럼 JSON 객체를 넣습니다. 콘솔은 MongoDB 명령 객체를 받습니다. 예를 들어 다음 집계는 전체 컬렉션을 상태별로 그룹화합니다.

```json
{
  "aggregate": "orders",
  "pipeline": [
    { "$group": { "_id": "$status", "count": { "$sum": 1 } } },
    { "$sort": { "count": -1 } }
  ]
}
```

문서 편집은 전체 문서를 교체합니다. `_id`를 유지하고 `$oid`, `$numberLong`, `$numberDecimal` 등 Extended JSON 표기를 사용하세요. 수정·삭제는 원본 문서가 일치하는 경우에만 진행합니다.

### Redis

DB를 펼쳐 `inventory:*` 패턴으로 검색한 뒤 해시 필드를 수정하거나 만료 시간을 변경합니다. DB 행의 **+** 버튼을 눌러 새 키를 생성할 수 있습니다. 콘솔에는 아래 명령을 한 번에 하나씩 입력합니다.

```text
HGETALL inventory:SKU-104
ZRANGE leaderboard:products 0 9 WITHSCORES
TTL session:1001
XRANGE events:orders - + COUNT 10
```

String, Hash, List, Set, Sorted Set, Stream을 지원합니다. Set과 Stream은 그리드에서 요소를 추가할 수 있습니다. 개별 요소 삭제 등은 콘솔을 사용하세요. 키 생성·편집·TTL 변경은 단일 키 Lua 스크립트를 사용하므로 EVAL 권한이 필요합니다. Cluster 탐색은 서버가 알려 준 각 노드 주소로 접속할 수 있어야 합니다. 콘솔의 SCAN 계열 결과는 키나 필드·값으로 나눠 표시합니다. 다음 커서와 현재 응답의 표시 제한을 구분하세요. 키 목록은 SCAN 기반이므로 스캔 도중 바뀐 키는 중복되거나 빠질 수 있습니다.

## 결과 범위와 운영 시 주의점

- 표의 기본 페이지는 100행이며 25~1,000행까지 선택할 수 있습니다. [차트](docs/chart.png)는 현재 페이지의 그룹별 개수나 합계 중 상위 30개를 표시합니다. CSV·JSON 내보내기도 현재 결과 범위만 포함합니다. 전체 기준의 분석은 SQL 집계나 MongoDB 파이프라인을 사용하세요.
- CSV는 UTF-8 BOM을 붙이고 스프레드시트 수식으로 해석될 수 있는 문자열 앞에 작은따옴표를 넣습니다. 원본 타입과 중첩 문서를 보존하려면 JSON을 권장합니다. SQL의 큰 정수와 정밀 소수는 정밀도 보존을 위해 문자열로 표시될 수 있습니다.
- 작업마다 새 세션을 사용합니다. 실행 간 트랜잭션, 임시 테이블, 세션 변수, Redis 구독은 유지되지 않습니다. SQL 콘솔은 첫 결과 집합을 표시합니다. SQL Server의 GO 같은 클라이언트 전용 배치 구분자는 제거하세요.
- 대기 한도는 콘솔 120초, 나머지 요청 30초입니다. **대기 취소**와 시간 초과는 서버 작업의 롤백을 보장하지 않습니다. 변경 명령은 결과 확인 후 재시도하세요.
- SQL 결과와 Redis 응답은 약 16 MiB, MongoDB 문서 목록은 32 MiB, Redis 문자열 탐색은 8 MiB를 기준으로 제한합니다. UTF-8이 아닌 Redis 키 이름은 탐색에서 제외됩니다. 큰 값은 조회 열이나 범위를 줄이세요.
- 읽기 전용과 변경 확인은 실수 방지 기능입니다. 파서가 안전한 조회로 판단하지 못한 쿼리는 차단하거나 확인을 요청합니다. 함수 호출 등 모든 부작용을 판별할 수 없으므로 운영 DB는 최소 권한 계정을 사용하고 TLS 인증서를 검증하세요.
- 비밀번호는 Windows 자격 증명 관리자 또는 macOS 키체인에 저장합니다. Windows에서는 UTF-8 기준 2,560바이트까지 저장됩니다. 계정, 주소, TLS 설정을 바꾸면 비밀번호를 다시 입력해야 합니다.
- 연결 목록은 Windows의 `%APPDATA%\dev.sbluemin.quarry\connections.json` 또는 macOS의 `~/Library/Application Support/dev.sbluemin.quarry/connections.json`에 보관합니다.
- 저장한 쿼리와 환경 설정은 해당 기기의 WebView 로컬 저장소에 남습니다. 비밀 값이 든 쿼리는 저장하지 마세요. 콘솔 실행 기록은 세션 내 성공한 최근 100건까지 유지합니다. 미저장 쿼리가 있으면 앱 종료나 연결 대상 변경 전에 알려 줍니다. 강제 종료 후 초안 복구 기능은 없으므로 중요한 쿼리는 저장하세요. 연결 삭제 시 연결에 저장한 쿼리도 삭제됩니다.
- 현재는 직접 접속을 지원합니다. SSH 터널 자동 구성, Windows 통합 인증, MongoDB SRV URI, 전체 DB 덤프 및 복원은 지원 범위에 포함되지 않습니다.

## 개발과 검증

Node.js 26과 npm, Rust stable을 사용합니다. 로컬 DB 통합 테스트는 Docker Desktop, 브라우저 회귀 테스트는 Google Chrome이 필요합니다. 앱을 빌드할 때는 데모 DB를 생략할 수 있습니다.

- **Windows 11**에서는 Visual Studio Build Tools의 C++ 데스크톱 개발 도구, Windows 11 SDK, WebView2 Runtime을 준비합니다. ARM64에서는 MSVC ARM64와 C++ Clang Compiler for Windows도 설치하세요. Rustup에서 프로세서에 맞는 MSVC 툴체인을 사용합니다. PowerShell 실행 정책으로 `npm.ps1`이 차단되면 `npm.cmd`로 실행하세요.
- **macOS**에서는 Xcode 명령줄 도구를 설치하세요. 별도 셸에서 Cargo를 직접 사용하려면 `source "$HOME/.cargo/env"`를 실행합니다.

```sh
npm ci
npm run demo
npm start
```

데모 환경은 Docker Compose 프로젝트 `quarry-dev`로 구동됩니다. 앱의 시작 화면 또는 환경 설정에서 **Docker 데모 연결 추가**를 선택하세요. DB 포트는 호스트의 127.0.0.1에만 게시합니다. 로컬 개발 전용 고정 계정과 인증 없는 Redis를 사용하므로 여기에 업무 데이터를 넣거나 포트를 외부로 전달하지 마세요. SQL Server는 `linux/amd64` 에뮬레이션과 Developer 에디션을 사용하며 Compose에 `ACCEPT_EULA=Y`가 설정되어 있습니다.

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

UI 테스트는 테스트 프로세스와 Rust 예제를 표준 입출력으로 연결합니다. 테스트마다 임시 연결 목록을 사용하고 Docker 데모 주소만 허용합니다. 파일 내보내기는 생성된 내용을 메모리에서 검사합니다. 설치본에서도 macOS 저장 대화상자를 통해 주문 100행을 CSV로 저장한 뒤 행 수와 한글 값을 확인했습니다. 신규 엔진 추가나 UI 수정 전에는 [개발 메모](docs/development.md)를 참고하세요.

## GitHub 릴리스

[Quarry CI](https://github.com/sbluemin/quarry/actions/workflows/ci.yml)는 `main`에 대한 PR과 푸시에서 버전 일치, 프런트엔드 테스트와 빌드, Rust 포맷·Clippy·테스트, MCP 연결을 검사합니다. Docker와 OS 자격 증명 저장소가 필요한 테스트는 [로컬 회귀 테스트 절차](docs/development.md#회귀-테스트)를 따릅니다. `main` 푸시만으로 릴리스가 게시되지는 않습니다.

1. `npm run release:version`으로 버전을 확인합니다. 다음 버전으로 올릴 때는 예를 들어 `npm run release:version -- 0.1.1`을 실행합니다. npm·Cargo·Tauri 설정과 잠금 파일이 함께 갱신됩니다.
2. [첫 릴리스 안내](docs/releases/v0.1.0.md)를 참고해 `docs/releases/v0.1.1.md`를 작성합니다. 변경을 `main`에 반영하고 CI 결과를 확인합니다.
3. [Release Quarry](https://github.com/sbluemin/quarry/actions/workflows/release.yml)의 **Run workflow**에서 `main`을 선택합니다. `publish_tag`가 비어 있으면 빌드와 검증만 진행하며 결과물을 7일간 보관합니다. 정식 게시할 때는 앱 버전과 일치하는 태그를 입력합니다. CLI에서는 `gh workflow run release.yml --ref main -f publish_tag=v0.1.1`을 실행합니다.
4. 워크플로는 macOS Apple Silicon 앱과 Windows x64·ARM64 설치 파일을 새로 빌드합니다. 압축을 해제하거나 설치한 뒤 버전, 아키텍처, MCP 통신과 macOS 서명을 확인합니다. 세 빌드와 체크섬 검증이 모두 통과하면 해당 커밋에 태그를 만들고 정식 릴리스를 게시합니다.

기존 방식대로 `main`에 포함된 커밋의 `vX.Y.Z` 태그를 직접 푸시해도 같은 검증과 게시가 진행됩니다. 이미 게시한 버전은 덮어쓰지 말고 새 버전으로 올리세요.

다운로드한 ZIP이나 설치 파일은 Windows PowerShell의 `Get-FileHash -Algorithm SHA256 파일명` 또는 macOS의 `shasum -a 256 파일명`으로 해시를 계산한 뒤 릴리스의 `SHA256SUMS`와 비교하세요.

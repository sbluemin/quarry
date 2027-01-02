# Quarry MCP

[연결 가이드](guide.ko.md#mcp로-ai-도구-연결하기) · [다크](mcp-dark.png) · [라이트](mcp-light.png)

앱에서 업데이트를 설치하면 v0.8.1부터 해당 설치본의 모든 MCP 세션이 종료됩니다. 진행 중인 명령을 먼저 마치세요. 클라이언트 앱은 계속 실행됩니다. 업데이트 후 자동으로 연결되지 않으면 해당 서버를 다시 연결하세요.

## 동작 방식

기본 연결은 [MCP 2026-07-28](https://modelcontextprotocol.io/specification/2026-07-28)의 로컬 [stdio](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/stdio) 서버입니다. AI 도구가 앱 실행 파일에 `--mcp` 인수를 전달합니다. 별도 서비스 등록이나 포트 설정은 필요 없습니다. 최신 클라이언트는 `server/discover` 또는 버전 정보가 포함된 요청으로 시작합니다. `initialize`를 사용하는 2025-11-25 등 기존 클라이언트도 지원합니다.

- 클라이언트 설정에는 실행 경로와 인수만 들어갑니다. 비밀번호는 앱과 같은 macOS 키체인 또는 Windows 자격 증명 관리자에서 읽습니다. 연결을 수정하거나 삭제하면 다음 호출부터 반영됩니다.
- 서버를 등록하면 저장된 연결이 모두 대상입니다. 반환 데이터는 마스킹하지 않습니다. AI 도구의 승인 설정과 전송 대상, DB 계정 권한을 확인하세요. 읽기 전용 연결에서는 `execute`가 차단됩니다. SQL 함수 등의 부작용은 DB 자체 권한으로 통제하세요.
- 모델에 전달되는 고정 도구 목록과 서버 정보는 1시간 동안 비공개 캐시가 가능합니다. DB 결과와 연결 목록은 요청마다 읽습니다. 실행 간 DB 세션, 트랜잭션, 임시 테이블은 유지되지 않습니다.

## 같은 네트워크의 다른 기기

1. **MCP 연결 가이드 → 다른 기기**에서 상대 기기와 같은 사설 IPv4 네트워크를 확인하고 **켜기**를 누릅니다. 기본은 꺼짐입니다. 방화벽이 묻는다면 신뢰하는 사설 네트워크에서만 허용하세요. 공용 Wi-Fi, 포트 전달, 외부 프록시와 터널을 사용하지 마세요.
2. **주소 복사**로 받은 HTTPS 주소를 다른 기기의 Streamable HTTP 클라이언트에 등록합니다. **인증서 복사**로 받은 PEM 전체를 신뢰할 수 있는 경로로 전달해 다른 기기에서 `quarry.pem`으로 저장합니다. 해당 클라이언트에서만 이 인증서를 신뢰하세요. 인증서 검증을 끄거나 시스템 전체의 루트로 추가하지 마세요.
3. **토큰 복사**로 받은 비밀값을 별도의 안전한 경로로 전달합니다. 클라이언트의 비밀 저장소에 넣고 모든 요청에 `Authorization: Bearer <토큰>`을 보냅니다. 화면 공유, 클립보드 동기화와 기록에 유의하고 사용 후 클립보드를 비우세요. 토큰이 노출되면 즉시 끄세요.
4. 공식 SDK로 확인하려면 다른 기기의 빈 폴더에 **예제 복사** 결과를 `check.mjs`로 저장합니다. Node.js 26에서 `npm install @modelcontextprotocol/client@2.5.0`을 실행합니다. 해당 프로세스의 `NODE_EXTRA_CA_CERTS`에는 PEM의 절대 경로를, `QUARRY_TOKEN`에는 토큰만 지정합니다. `node check.mjs`를 실행하면 도구 5개와 저장된 연결 수가 표시됩니다. 아래는 macOS zsh에서 토큰을 기록에 남기지 않는 예입니다.

```sh
read -rs 'token?Quarry token: '
echo
NODE_EXTRA_CA_CERTS="$PWD/quarry.pem" QUARRY_TOKEN="$token" node check.mjs
unset token
```

Windows PowerShell 7에서도 현재 셸에서만 지정할 수 있습니다.

```powershell
$env:NODE_EXTRA_CA_CERTS = (Resolve-Path ./quarry.pem).Path
$env:QUARRY_TOKEN = Read-Host 'Quarry token' -MaskInput
try { node check.mjs } finally { Remove-Item Env:QUARRY_TOKEN, Env:NODE_EXTRA_CA_CERTS }
```

가이드를 닫아도 계속 실행됩니다. **끄기**, 앱 종료, 업데이트 설치 또는 선택한 주소·서브넷이 사라지면 연결이 종료됩니다. 이미 실행된 변경은 자동으로 되돌아가지 않습니다. 다시 켜면 주소를 확인하고 새 인증서와 토큰으로 교체하세요. 인증서와 헤더를 지정할 수 없는 클라이언트에서는 이 연결을 사용할 수 없습니다.

선택한 인터페이스의 주소 하나에 임시 포트를 열고 TCP 원본 주소를 실제 넷마스크와 비교합니다. 같은 사설 주소 대역이어도 서브넷이 다르면 차단합니다. 공유기에서 원본 주소를 변환하면 실제 기기를 구별할 수 없으므로 전달 규칙을 만들지 마세요. TLS는 클라이언트와 Quarry 사이를 보호합니다. Quarry와 DB 사이의 TLS는 각 연결 설정을 따릅니다. 토큰을 가진 기기는 모든 저장된 연결에서 원문을 받고 쓰기 가능한 DB를 변경할 수 있습니다.

[2026-07-28 Streamable HTTP](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http)와 [2025-11-25](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports)를 지원합니다. 단일 `POST /mcp`, JSON 응답, 알림 202를 사용합니다. 별도 세션이나 SSE 스트림은 열지 않습니다. 서버 주소와 일치하지 않는 Host 또는 Origin은 403, 인증 오류는 401입니다.

## Windows에서 연결

Quarry를 실행한 Windows 계정으로 AI 도구를 엽니다. Quarry의 **Ctrl+P → MCP 연결 가이드**에서 도구를 고릅니다. 기존 JSON의 서버 목록에 추가할 때는 **기존 servers에 추가** 또는 **기존 mcpServers에 추가**를 선택한 뒤 **설정 복사**를 누릅니다. Codex는 기본 설정 파일 `%USERPROFILE%\.codex\config.toml`에, VS Code는 프로젝트의 `.vscode\mcp.json`에 추가합니다. 복사한 설정에는 실행 파일의 실제 경로가 들어갑니다. TOML과 JSON에서 역슬래시가 두 번 표시되므로 그대로 붙여 넣으세요. 설정을 저장한 뒤 두 번째 단계의 **질문 복사**로 연결을 확인합니다.

## 실행 중인 창 제어

같은 컴퓨터에서 **MCP 연결 가이드 → 이번 실행 동안 로컬 AI의 창 제어 허용**을 켠 뒤 가이드를 닫으세요. 같은 설치본의 로컬 stdio 클라이언트가 이 창을 공유합니다. 신뢰하는 클라이언트만 연결하세요. 한 번에 한 창과 한 요청만 허용합니다. 앱을 닫거나 스위치를 끄면 제어가 종료됩니다. LAN과 테스트용 `--demo-dir`에는 기존 다섯 도구만 있습니다. 앱을 업데이트한 뒤 도구가 보이지 않으면 MCP 클라이언트를 다시 연결하세요.

예를 들어 Local MySQL 주문을 결제 완료, 금액 내림차순으로 한 번 조회하고 표에 포커스를 둡니다.

```json
{"steps":[["open","Local MySQL","orders"],["filter","status = 'paid'"],["sort","total_krw","desc"],["focus","grid"]]}
```

이어서 `{"steps":[["inspect",1]]}`로 현재 페이지 첫 행의 상세를 엽니다. 두 호출 사이에 사람이 탭을 전환할 수 있으면 이전 응답의 `tab`을 다음 요청의 최상위 `tab`에 넣으세요. 활성 탭이 달라지면 실행하지 않습니다.

| 스텝 | 동작 |
| --- | --- |
| `state`, `tabs`, `selection` | 활성 탭, 열린 탭 목록, 선택 위치와 열을 확인합니다. 원문 행이나 콘솔 본문은 응답에 넣지 않습니다. |
| `open 연결 객체 [DB 스키마]`, `switch 탭ID`, `close` | ID 또는 고유한 연결 이름을 사용합니다. 독립 탭을 열거나 기존 탭으로 이동합니다. 닫기는 마지막에만 가능하며 고정, 실행 중, 초안이 남은 탭은 보호합니다. |
| `filter 조건`, `sort 열 [asc 또는 desc]`, `page next 또는 prev` | 연속 조건과 정렬은 마지막 값으로 합칩니다. 빈 문자열로 필터를 지웁니다. Redis 키에는 필터와 정렬을 적용할 수 없습니다. |
| `find 검색어`, `select 행 [열]`, `inspect [행]`, `chart`, `focus grid 또는 editor` | 화면의 현재 결과를 사용합니다. 페이지 안에서 행과 열은 1부터 셉니다. |
| `console 연결 [DB]`, `edit 명령`, `run` | 새 콘솔을 열고 빈 임시 콘솔에만 입력합니다. 이 도구로 입력한 뒤 바뀌지 않은 본문만 실행합니다. 읽기 전용 검사와 변경 확인을 거칩니다. 확인이 필요하면 사람이 창에서 결정합니다. |
| `copy`, `export` | 선택한 한 셀을 시스템 클립보드에 씁니다. 클립보드 권한에 따라 거부될 수 있습니다. 내보내기는 마지막에 대화상자를 열고 범위와 저장은 사람에게 맡깁니다. |

최대 24단계, 요청 인수 32 KiB입니다. 실패 시 1부터 세는 `step`과 오류를 돌려줍니다. 한 조회로 합친 조건에서 DB가 원인을 구분하지 않으면 해당 묶음의 조건도 함께 확인하세요. Esc, 키 입력, 클릭, 휠 또는 창 포커스 이탈로 진행 중인 단계를 중단합니다. 이미 DB에 전달된 명령은 되돌릴 수 없으므로 재시도 전에 상태를 확인하세요. 가상 커서는 실제 포인터와 독립적이며 빠르게 끝난 조작은 화면에 잠시 더 표시됩니다.

## 도구

| 도구 | 용도 |
| --- | --- |
| `quarry_use` | 허용한 로컬 창에서 [여러 단계 실행](#실행-중인-창-제어) |
| `list_databases` | 연결 ID, 이름, 기본 DB, 접근 모드, 접근 가능한 DB, 엔진별 구문과 대표 명령을 조회합니다. `offline: true`로 DB 접속을 생략하거나 `connection`으로 한 곳만 선택합니다. |
| `list_objects` | 테이블·뷰·컬렉션·키를 찾습니다. `filter`는 이름 부분 일치이며 Redis는 `inventory:*` 같은 패턴입니다. |
| `describe` | `objects`에 최대 12개 이름을 지정합니다. SQL 열과 키, MongoDB 인덱스 및 중첩 필드 표본, Redis 타입·크기·TTL을 조회합니다. `schema`를 생략하면 PostgreSQL은 `public`, SQL Server는 `dbo`를 사용합니다. |
| `query` | 단일 읽기를 실행합니다. `compareWith`에 추가 연결을 최대 5개 지정하면 동일한 쿼리를 병렬 실행합니다. |
| `execute` | 쓰기가 가능한 연결 한 곳에서 SQL DDL·DML, MongoDB 변경 명령, Redis 쓰기 명령을 실행합니다. 기본적으로 SQL 한 문장만 허용합니다. |

`connection`은 ID 또는 중복되지 않는 연결 이름입니다. `database`를 생략하면 기본 DB를 사용합니다. Redis DB 번호는 문자열입니다. 권한과 버전에 따라 실제 DB에서 허용하는 구문이 달라집니다. 특정 연결의 목록 조회가 실패해도 다른 연결의 결과는 반환됩니다.

두 목록 도구는 `nextCursor`가 있으면 동일한 인수에 `cursor`를 추가해 이어서 호출합니다. Redis Cluster에서는 각 기본 노드를 순회합니다. SCAN 순서는 보장되지 않으며 빈 페이지가 반환될 수 있습니다. `ttl: -1`은 만료 예정이 없는 키입니다. MongoDB 필드는 최대 5개 문서의 표본이며 `items[].sku`는 배열 안의 필드입니다.

## 예시

다음은 Docker 데모에서 사용하는 `query`의 인수입니다. SQL 네 연결에서 동일한 집계를 비교합니다.

```json
{
  "connection": "Local MySQL",
  "compareWith": ["Local MariaDB", "Local PostgreSQL", "Local SQL Server"],
  "query": "SELECT COUNT(*) AS n, SUM(total_krw) AS total FROM orders WHERE status='paid' AND total_krw>100000"
}
```

PostgreSQL에서 `describe`에 스키마와 테이블을 따로 지정할 수 있습니다. SQL을 실행할 때는 `FROM "public"."orders"`처럼 대상 스키마를 명시하세요.

```json
{
  "connection": "Local PostgreSQL",
  "database": "quarry_demo",
  "schema": "public",
  "objects": ["orders", "order_items"]
}
```

MongoDB는 명령 이름을 첫 번째 키로 둔 객체 또는 Extended JSON 문자열을 받습니다.

```json
{
  "connection": "Local MongoDB",
  "query": {
    "find": "orders",
    "projection": { "_id": 0, "customer.name": 1, "total": 1 },
    "sort": { "total": -1 },
    "limit": 3
  }
}
```

Redis에서는 CLI 형식을 사용합니다.

```json
{
  "connection": "Local Redis Cluster",
  "query": "HGETALL inventory:SKU-104"
}
```

조회 기본값은 25행, 최대 500행입니다. `limit`은 반환 결과만 제한하며 변경 건수를 제한하지 않습니다. 행은 열 이름을 한 번만 보내며 응답 본문은 약 32 KiB의 예산을 적용합니다. 비교 조회는 예산을 나눠 씁니다. 더 읽으려면 정렬 기준을 정하고 쿼리에 범위나 다음 페이지 조건을 직접 지정하세요. 큰 정수와 정밀 소수는 문자열일 수 있습니다.

변경은 개별 호출로 나누는 편이 좋습니다. 승인한 SQL 배치나 파서가 해석할 수 없는 방언에만 `allowBatch: true`를 지정하세요. 배치 중간의 실패나 취소, 시간 초과 시 일부 변경이 반영됐을 수 있으므로 재실행 전에 결과를 확인하세요. SQL은 첫 결과 집합을 반환하며 Redis의 HSET은 새로 추가한 필드 수를 반환합니다.

## 2026년 12월 13일 평가

각 회차에 대화 맥락을 물려받지 않은 GPT-6.3 Low 에이전트 두 명을 새로 투입했습니다. 업무 시나리오와 MCP 연동 설정, 범용 클라이언트 실행법만 전달했습니다. 스키마와 도구 사용법은 MCP에서 발견하도록 했습니다. 테스트 범위는 이 Mac의 Docker 데모 6개 연결입니다.

| 회차 | 도구 호출 | 수행 및 확인 | 반영한 개선 |
| --- | ---: | --- | --- |
| 1 | 63 | SQL 3종 집계, MySQL 테이블 생성·변경·삭제, MongoDB 집계와 문서 변경, 두 Redis의 해시·TTL 검증 | SQL 결과에 연결 ID, DB, 열 타입, 빈 열의 대체 이름을 추가했습니다. 병렬 비교를 지원하고 Redis SCAN 초과분은 다음 페이지에서 이어 읽게 했습니다. |
| 2 | 75 | SQL Server·MariaDB 한글/NULL 처리, Redis 전체 키 페이지 대조, MongoDB 고유 인덱스와 중복 삽입 오류 검증 | MongoDB 중첩 필드, 명령 객체 입력, 정밀도 손실 없는 정수 합계 통일, 공통 쓰기 성공 표시를 적용했습니다. |
| 3 | 62 | 설치본에서 SQL 3종 한글 및 세미콜론 포함 값, DDL·DML과 결과 제한, MongoDB 상품별 수량 집계, Redis 재고와 만료 비교 | 최종 62회 모두 성공했습니다. 임시 객체를 삭제한 뒤 별도로 여섯 연결을 다시 조회해 정리 상태를 확인했습니다. |

총 200회는 목록 11회, 객체 탐색 51회, 구조 확인 13회, 조회 59회, 변경 66회입니다. 도구 정의 조회 8회는 따로 셌습니다. 성공 응답 198회, 의도한 거부 2회였습니다. Redis Cluster의 DB 1 접근과 MongoDB 고유 키 중복 삽입이 거부됐습니다.

- 세 SQL 엔진 모두 10만 원을 초과한 `paid` 주문이 29건, 합계 4,189,500원이었습니다. 전체 주문은 256건, 23,035,400원이었습니다.
- Redis 두 구성에서 한 페이지에 한 키씩 수집한 12개 키가 각 구성의 큰 페이지 결과와 일치했습니다.
- MongoDB 주문 168건에서 수량 기준 상위 상품은 KR-0011 48개, KR-0001 및 KR-0002 각 47개였습니다.

### 응답 크기와 속도

설치된 앱, 공식 TypeScript 클라이언트 2.5.0, 최신 프로토콜, 로컬 Docker에서 기존 stdio 연결로 각 요청을 11번 반복한 중앙값입니다. 모델의 추론 시간과 프로세스 시작 시간은 제외했습니다. 원격 DB에서 같은 지연 시간을 보장하지 않습니다.

| 요청 | 중앙값 |
| --- | ---: |
| 6개 연결의 DB 목록 | 11.1 ms |
| SQL 3종 주문 수·금액 합계 병렬 비교 | 9.6 ms |
| MySQL 주문 25행 조회 | 3.1 ms |
| Redis Cluster 단일 키 조회 | 2.9 ms |

MySQL의 `SELECT * FROM orders ORDER BY id` 첫 25행을 같은 순서로 직렬화했습니다. `o200k_base` 기준으로 열 이름을 행마다 반복한 JSON은 1,516토큰, 열과 행을 분리한 MCP 결과 본문은 965토큰이었습니다. 이 표본에서는 36.3% 줄었습니다. 실제 과금 토큰은 모델과 클라이언트의 메시지 구성에 따라 달라집니다.

### 검증 재실행

- Rust의 `https_sdk` 테스트는 임시 프로필과 루프백 HTTPS에서 공식 SDK를 실행합니다. `QUARRY_LAN_DEMO=1`이면 PostgreSQL 데모 주문 수도 조회합니다.

- `npm run demo`로 로컬 Docker 데이터를 준비합니다. `npm run test:rust`는 두 프로토콜과 드라이버, 읽기 전용 변경 반영, DB별 임시 객체를 검사합니다.
- `npm run test:ui`는 가이드 진입, 설정 세 형식, 한글과 공백이 포함된 Windows 경로, 클립보드 접근이 거부됐을 때의 수동 선택과 포커스 복원을 확인합니다.
- `npm run package` 후 `npm run test:mcp`로 macOS 앱 번들 또는 Windows 릴리스 실행 파일을 검사합니다. Windows 설치본은 `npm run test:mcp -- "설치한 실행 파일의 전체 경로"`로 지정할 수 있습니다. 공식 SDK의 자동 협상, 2026-07-28 직접 지정, 2025-11-25 호환 연결에서 목록과 도구 호출을 검증합니다. 테스트는 `--mcp --demo-dir`로 임시 폴더를 지정하며 이 모드에서는 고정 데모 연결에만 접속할 수 있습니다.

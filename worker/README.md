# 키움 동기화 워커 (worker/)

일반-시스템 계좌의 키움 REST API 잔고·예수금·당일 체결을 읽어 StockDash DB에 반영하는 상시 프로세스입니다.

- 키움 REST API는 **등록된 고정 IP에서만** 호출할 수 있습니다. 그래서 워커는 웹앱(Vercel)과 분리해 고정 IP 서버에서 실행합니다. **웹앱에는 키움 키를 두지 않습니다.**
- 워커는 키를 **환경변수로만** 읽습니다. 키·시크릿·토큰은 로그에 마스킹되고 DB에 저장되지 않습니다.
- 주문 API 코드는 들어 있지만 **기본값으로 꺼져 있습니다** (`ORDER_EXECUTION_ENABLED=false`). 동기화는 주문을 보내지 않으며, 이번 단계에서는 켜지 않습니다.
- 상태 화면은 웹앱 `/broker`(키움 연동)입니다. 마지막 동기화 시각, 실패 내역, 모의/실전 표시, 잔고 대조, 주문 초안을 보여 줍니다.

```
[고정 IP 서버]                          [Vercel]
 worker (npm run worker)  ── SQL ──▶  Postgres (DATABASE_URL)  ◀── SQL ──  웹앱 /broker
   │ KIWOOM_APP_KEY/SECRET                                                (키움 키 없음)
   ▼
 api.kiwoom.com (실전) / mockapi.kiwoom.com (모의, KRX만)
```

## 하는 일

| 시점 (KST, 가정값 `연동 가정값 v2`) | 동작 |
| --- | --- |
| 평일 09:00–15:30, `SYNC_INTERVAL_MIN`(기본 10분)마다 | 장중 동기화 |
| 평일 15:45, 18:15 | 장 마감 후 동기화 (종가 단일가 후, 시간외 단일가 후) |
| 평일 18:20 이후 1회 | 강한종목 후보의 외국인 5일 순매수 조회 |
| `/broker`의 "지금 동기화 요청" | 30초 안에 수동 동기화 (요일 무관) |

한 번의 동기화는 다음 순서로 진행됩니다.

1. 토큰: `/oauth2/token`. 만료 10분 전에 재발급하고, 키움이 토큰을 거부하면(8005) 한 번 재발급합니다. 종료할 때 `/oauth2/revoke`.
2. 예수금 `kt00001` → 잔고 `kt00018`(연속조회 `cont-yn`/`next-key`) → 당일 체결 `ka10076`.
3. 일반-시스템 원화 잔고 반영: 평가금액 = 추정예탁자산, 현금 = D+2 추정예수금.
4. 체결 반영. 주문별 누적 체결 중 아직 반영하지 않은 부분만 적용합니다(재실행해도 중복 없음).
   - 매수 체결:
     - 같은 종목의 **실행 대기 계획서**가 있으면 그 계획서로 포지션을 만듭니다(손절가·목표가 승계). 계획서는 체결됨으로 바뀝니다.
     - 계획서가 없으면 **계획 없는 포지션**(손절가 없음)이 만들어지고 경고가 뜹니다.
   - 매도 체결: 오래된 포지션부터 부분·전량 청산하고 **매매일지**에 기록합니다. 태그는 `키움 자동`이고, 사유·복기는 비워 두니 직접 채웁니다.
   - 수수료·세금은 체결 데이터(`tdy_trde_cmsn`, `tdy_trde_tax`)를 따릅니다. 값이 없으면 설정의 수수료·매도세율로 추정하고 `추정`(태그 `비용 추정`)으로 표시합니다.
5. 대조 경고(`/broker`, `src/lib/alerts`): 앱에 없는 보유(계획 없는 매수), 수량 불일치, 앱에만 있는 포지션, 손절가 미설정, 계획 없는 매수.
6. 멈춤 감지: 장중 30분, 마감 동기화 후 30분, 워커 신호 5분(모두 가정값)이 지나도 성공한 동기화가 없으면 `brokerSyncStale` 알림 이벤트가 생깁니다.

호출 제한은 요청 간 최소 간격(`KIWOOM_MIN_INTERVAL_MS`, 기본 250ms, 가정값)과 직렬 처리로 지킵니다. HTTP 429나 1700(허용 요청 초과), 5xx, 네트워크 오류는 지수 백오프로 재시도합니다(`KIWOOM_MAX_RETRIES`, 기본 3). 단, **주문은 재시도하지 않습니다.** 시간 초과가 나도 거래소에 주문이 도착했을 수 있기 때문입니다.

### 강한종목 외국인 순매수

장 마감 후 그날 기록된 강한종목 후보(`strong_snapshots`)만 종목당 1회 `ka10059`(종목별 투자자)로 조회해, 최근 5거래일 합계를 `stock_foreign_flows`에 저장합니다. 이미 조회한 종목은 다시 묻지 않습니다.

- 한 번에 최대 80종목, 연속 3회 실패하면 중단, 30분 뒤 재시도, 하루 최대 3회입니다(가정값). 호출 간격 제한은 위와 같습니다.
- 5거래일 중 하루라도 값이 없으면 저장값은 미확인입니다(0으로 치지 않음).
- 수동 실행: `npm run -s worker -- flows`
- `ka10059`의 필드 이름은 실제 응답으로 확인하지 못했습니다. 배포 후 `npm run -s worker -- check` 출력에서 날짜(`dt`)와 외국인(`frgnr_invsr`) 필드를 한 번 확인하세요. 이름이 다르면 값은 미확인으로 남습니다.

### 미국 주식

모의투자는 KRX만 지원합니다. 키움 REST의 해외주식 잔고·체결 TR은 공식 가이드에서 확인하지 못했습니다(자료마다 다름). 그래서 미국 잔고는 **동기화하지 않고** `/broker`에 "미지원"으로 표시합니다. 설정의 USD 잔고는 수기 입력값을 그대로 둡니다. 공식 가이드에서 해외주식 TR을 확인하면 `worker/kiwoom/tr.ts`에 추가합니다.

## 1. 서버 준비

- 고정 공인 IP가 있는 리눅스 서버 1대. 예: 클라우드 VM에 고정(Elastic/Static) IP를 붙이거나, 고정 IP 회선의 미니 PC.
- Node.js 20 이상, git.
- 서버 시간대는 상관없습니다(워커가 KST로 계산). 단 NTP 시간 동기화는 켜 두세요.

```bash
sudo useradd --system --create-home --home-dir /opt/stockdash stockdash
sudo -u stockdash git clone https://github.com/thdxg/stockdash.git /opt/stockdash
cd /opt/stockdash && sudo -u stockdash npm ci
```

업데이트할 때: `cd /opt/stockdash && sudo -u stockdash git pull && sudo -u stockdash npm ci && sudo systemctl restart stockdash-worker`

## 2. 키움 IP 등록과 키 발급

1. 키움 REST API 포털(openapi.kiwoom.com)에서 API 사용을 신청하고 **모의투자**용 앱키·시크릿을 먼저 발급받습니다.
2. 서버의 공인 IP를 확인합니다(`curl -s https://api.ipify.org`). 이 IP를 포털의 **허용 IP**로 등록합니다.
3. 서버에서 연결을 점검합니다(DB 없이 읽기만 합니다).

```bash
cd /opt/stockdash
set -a; . /etc/stockdash/worker.env; set +a
npm run -s worker -- check
```

`check`는 토큰 발급, 예수금·잔고·당일 체결 조회를 한 번 하고 결과와 **응답 필드 이름**을 출력합니다. 필드 매핑은 `worker/kiwoom/tr.ts` 한 파일에 모여 있습니다. 개발 환경에서는 키움 가이드에 접속할 수 없어 공개 자료로 작성했으므로, 출력된 필드 이름을 공식 가이드와 한 번 대조하세요. 매핑되지 않은 값은 0이 아니라 미확인으로 처리됩니다.

## 3. 환경변수

`worker/deploy/worker.env.example`을 `/etc/stockdash/worker.env`로 복사해 채웁니다.

| 변수 | 필수 | 설명 |
| --- | --- | --- |
| `KIWOOM_MODE` | 예 | `mock`(모의투자) 또는 `real`(실전). **실전 전환은 이 한 줄**(+ 실전 키·계좌) |
| `KIWOOM_APP_KEY`, `KIWOOM_APP_SECRET` | 예 | 해당 모드의 앱키·시크릿 |
| `KIWOOM_ACCOUNT` | 예 | 앱키에 연결된 계좌번호(화면에는 끝 4자리만 표시) |
| `DATABASE_URL` | 예 | 웹앱과 같은 Postgres. 표는 처음 접속할 때 자동 생성(스키마 v16) |
| `SYNC_INTERVAL_MIN` | 아니오 | 장중 간격(분), 기본 10 (가정값) |
| `KIWOOM_MIN_INTERVAL_MS`, `KIWOOM_MAX_RETRIES`, `KIWOOM_TIMEOUT_MS` | 아니오 | 호출 간격 250ms, 재시도 3회, 시간 초과 15초 (가정값) |
| `ORDER_EXECUTION_ENABLED` | 아니오 | 기본 `false`. **이번 단계에서는 켜지 않습니다** |
| `WORKER_NAME`, `LOG_LEVEL` | 아니오 | 화면에 보일 워커 이름, 로그 수준(`debug`면 호출마다 기록) |

```bash
sudo mkdir -p /etc/stockdash
sudo cp /opt/stockdash/worker/deploy/worker.env.example /etc/stockdash/worker.env
sudo chown stockdash:stockdash /etc/stockdash/worker.env && sudo chmod 600 /etc/stockdash/worker.env
sudo -e /etc/stockdash/worker.env
```

## 4. 상시 실행

**systemd (권장)**

```bash
sudo cp /opt/stockdash/worker/deploy/stockdash-worker.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now stockdash-worker
journalctl -u stockdash-worker -f      # JSON 한 줄 로그
```

**pm2**

```bash
cd /opt/stockdash
set -a; . /etc/stockdash/worker.env; set +a
pm2 start worker/deploy/ecosystem.config.cjs && pm2 save && pm2 startup
```

종료 신호(SIGTERM)를 받으면 진행 중인 호출을 마치고 토큰을 폐기한 뒤 끝납니다. 비정상 종료되면 30초 뒤 다시 시작됩니다.

## 5. 모의투자로 전체 흐름 검증 → 실전 전환

1. `KIWOOM_MODE=mock`으로 시작합니다. 웹앱의 실제 데이터와 섞이지 않게 하려면 **별도 DB에서 검증하는 것을 권장**합니다(Neon 브랜치 등). 같은 DB를 쓸 때도 모의 데이터는 `broker_mode='mock'`으로 표시되고, 모의 동기화는 모의 포지션만 건드립니다.
2. `/plans`에서 일반-시스템 계획서를 실행 대기로 만들고, `/broker`의 주문 초안을 복사해 **모의투자 HTS/MTS**에서 직접 주문합니다.
3. 장중 동기화(또는 "지금 동기화 요청") 뒤 다음을 확인합니다.
   - 포지션이 계획서에서 생성되고, 계획서가 체결됨으로 바뀌었는지
   - 일부 매도 후 매매일지에 `키움 자동` 기록이 생겼는지, 비용이 체결 기준인지 추정인지
   - 계획 없이 산 종목에 "앱에 없는 보유 / 손절가 미설정" 경고가 뜨는지
   - 워커를 멈추고 30분 뒤 "동기화 멈춤"이 표시되는지
4. 실전 전환
   1. `/broker` → **모의 데이터 정리**: 모의 포지션·일지를 지우고, 계획서를 실행 대기로 되돌리고, 모의 전 원화 잔고를 복원합니다.
   2. `worker.env`에서 `KIWOOM_MODE=real`과 실전 앱키·시크릿·계좌를 넣습니다(실전 키도 같은 IP로 등록).
   3. `sudo systemctl restart stockdash-worker`

   실전 모드는 모의 데이터가 남아 있으면 동기화를 거부하고 실패 내역에 이유를 남깁니다.

## 키 보관 주의사항

- 키·시크릿은 `/etc/stockdash/worker.env`(권한 600, 서비스 계정 소유)에만 둡니다. 저장소, 이슈, 채팅, Vercel 환경변수, DB에 넣지 마세요. `.env*` 파일은 `.gitignore`에 있습니다.
- 앱키는 등록한 IP에서만 동작하지만, 유출되면 그 서버에서 주문할 수 있습니다. 유출이 의심되면 포털에서 즉시 **재발급(폐기)**하세요.
- 서버 접속은 SSH 키로만 하고 비밀번호 로그인은 끕니다. 방화벽에서 들어오는 포트는 SSH만 엽니다(워커는 서버를 열지 않습니다).
- `DATABASE_URL`도 비밀입니다. 가능하면 워커 전용 DB 계정을 만들어 쓰세요.
- 로그(`LOG_LEVEL=debug` 포함)에는 키·토큰이 기록되지 않습니다(`worker/log.ts`). 그래도 로그를 외부로 보낼 때는 한 번 확인하세요.
- 실전 전환 후에도 `ORDER_EXECUTION_ENABLED`는 별도 결정 전까지 `false`로 둡니다.

## 개발과 점검

```bash
npx tsx scripts/check-broker.ts      # 순수 규칙: 일정, 멈춤 판정, 호가단위, 체결 차액, 알림
npx tsx scripts/e2e-broker.ts        # 가짜 키움 서버 + 임베디드 DB로 동기화 전체 흐름
npx tsx worker/dev/fake-kiwoom.ts 8787   # 수동 실험용 가짜 서버 (KIWOOM_BASE_URL=http://127.0.0.1:8787)
```

가짜 서버는 문서상 응답 형식(0으로 채운 숫자 문자열, 부호 붙은 가격, `A` 접두 코드, 연속조회, 429, 토큰 거부)을 흉내 낼 뿐, 키움 모의투자가 아닙니다. `KIWOOM_BASE_URL`은 `http://127.0.0.1`/`localhost`만 허용해서, 실제 키가 다른 곳으로 가지 않게 막습니다.

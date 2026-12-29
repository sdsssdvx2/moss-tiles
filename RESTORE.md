# 혼자 되살리기 (Claude 없이)

저장소만 남았을 때 이 봇을 다시 세우는 순서입니다. 2026-12-24에 빈 리눅스 환경에서 연습하고 적었습니다. **[해 봄]**은 그때 직접 돌려 본 것, **[글만]**은 코드와 문서를 읽고 적은 것이라 실제로는 해 보지 않은 단계입니다. 이 저장소는 공개이므로 비밀값, 계정 번호, D1 번호, 사이트 주소는 여기에 적지 않습니다.

## 1. 내 컴퓨터에서 띄워 보기 (운영에 닿지 않음)

준비물: Node.js 20 이상(연습은 22, 자동 배포는 26), git.

```
npm install --no-audit --no-fund
npm test
node backtest/run.mjs --research --fixtures --export /tmp/import.json
npx -y wrangler@4.152.0 d1 migrations apply DB --local
npx -y wrangler@4.152.0 dev --local --port 8787 --var OWNER_PASSWORD:<로컬용 비밀번호>
```

**[해 봄]** 결과와 막힌 곳:

- 시험 349개가 모두 통과했습니다. `npm install`을 빼면 `trading-signals`가 없어 `core.test.mjs`가 실패합니다.
- 연구 명령은 가짜 시세로 돌았고 저장소 파일을 하나도 바꾸지 않았습니다.
- `wrangler.jsonc`의 `__D1_DATABASE_ID__`는 로컬에서는 그대로 둬도 됩니다. 사이트는 3초쯤 뒤에 떴고 로그인, 첫 화면, `/api/overview`가 응답했습니다. 브라우저에서는 `127.0.0.1` 말고 `http://localhost:8787`로 엽니다(로그인 쿠키가 보안 쿠키).
- 자료가 비어 있으면 `/health`가 `ok:false`인 것이 정상입니다.
- 로컬에서는 10분 크론이 저절로 돌지 않습니다. `http://localhost:8787/cdn-cgi/handler/scheduled`를 열면 한 번 돕니다.

`--fixtures`를 빼면 실제 시세를 받고 판정 장부(`backtest/*.json`)를 고칩니다. 연습할 때는 꼭 붙입니다.

## 2. 저장소에 없는 것

| 무엇 | 지금 있는 곳 | 되살리는 길 |
|---|---|---|
| 가상 장부(체결·평가·단계), 가족 구성원 설정, 알림 설정 | D1 `family-invest-paper-v2-db` | 장부 파일(아래 명령). 화면에는 내보내기 단추가 없습니다. 파일이 없으면 장부는 처음부터 다시 쌓입니다 |
| 시세 | 같은 D1 | 장부 파일에 같이 들어 있습니다. 없어도 크론이 조금씩 다시 모읍니다 |
| 주간 연구 결과와 판정 장부 | 이 저장소 `backtest/` | 저장소만 있으면 됩니다. Worker가 6시간마다 스스로 읽습니다 |
| 비밀값 | Cloudflare Worker Secret, GitHub Actions Secret | 다시 볼 수 없습니다. 3절에서 새로 넣습니다 |

**평소에 해 둘 것:** 한 달에 한 번 장부를 파일로 받아 Cloudflare 밖의 **공개되지 않는 곳**에 둡니다. 가족 설정이 들어 있으니 이 저장소에는 올리지 않습니다(`ledger-backups/`와 `moss-ledger-*`는 git이 무시합니다). Node 22.13 이상이 필요하고, 처음 한 번은 `npx -y wrangler@4.152.0 login`을 합니다.

```
node tools/ledger.mjs export --remote
node tools/ledger.mjs check <파일>
```

- `export`는 운영 D1을 읽기만 합니다. 내보내는 동안에는 봇이 D1을 못 쓰니, 10분 크론이 막 돈 뒤에 하는 것이 좋습니다.
- `check`는 DB에 닿지 않습니다. 파일을 메모리 안의 빈 DB에 되살려 모든 값을 견주고, 모의 장부를 처음부터 다시 돌려 체결의 수량과 가격이 같은지 봅니다.
- 로그인 기록, 텔레그램 웹훅 비밀, 로그인 알림, 화면용 임시 사본, 자료 출처별 성공·오류 횟수는 일부러 뺍니다. 목록과 까닭은 `tools/ledger-tables.mjs`에 있고 내보낼 때도 나옵니다.

2026-12-24에 지어낸 5주치 장부로 로컬 D1에서 내보내기와 되살리기를 했습니다 **[해 봄]**. 같은 날 운영 D1에서 내보내고(약 20초), 그 파일을 윈도의 빈 로컬 D1에 되살려 값이 모두 같은 것과 모의 장부 34개의 체결이 같게 다시 나오는 것도 봤습니다 **[해 봄]**. 이 파일을 8만 줄씩 세 번에 나눠 로컬 D1에 넣는 것도 했습니다 **[해 봄]**. 새 운영 D1에 `--remote`로 되살리는 것은 해 보지 않았습니다 **[글만]**.

## 3. 새 Cloudflare에 다시 세우기 [글만]

1. `npx -y wrangler@4.152.0 login` 뒤 `npx -y wrangler@4.152.0 d1 create family-invest-paper-v2-db`로 D1을 만듭니다. 화면에 나온 번호는 `wrangler.jsonc`에 적지 **않습니다**. 거기 있는 `__D1_DATABASE_ID__`는 배포 때 자동으로 바뀝니다.
2. 장부 파일이 있으면 배포하기 전에 먼저 되살립니다: `node tools/ledger.mjs restore <파일> --remote`. 표까지 만들어 주고, 4번의 배포는 이미 만든 표를 건너뜁니다. 줄이 하나라도 있는 DB에는 넣지 않고 멈춥니다. 배포를 먼저 하면 크론이 줄을 만들어 비어 있지 않게 됩니다. **무료 요금제에서는 하루에 다 못 넣습니다**: 하루 10만 줄까지만 쓸 수 있고(색인도 셈, 넘으면 한국 시각 오전 9시까지 그 계정의 모든 D1이 읽기도 쓰기도 막힘), 2026-12-24 장부는 약 23만 줄입니다. 그래서 한 번에 6만 줄씩(나머지는 같은 계정의 다른 DB 몫) 나흘에 걸쳐 넣습니다. 나오는 안내대로 다음 날 오전 9시 뒤에 같은 명령을 다시 실행하면 이어서 넣고, 끝나면 "모든 줄과 값이 파일과 같습니다"가 나옵니다. 그때까지 배포하지 않습니다. 오늘 쓴 줄 수는 `ledger-backups/restore-writes.json`에 적어 두어 같은 날 다시 실행해도 더 넣지 않습니다(다른 컴퓨터에서 쓴 것은 모릅니다). 유료 요금제면 `--writes 1000000`으로 한 번에 넣습니다.
3. GitHub 저장소의 Settings → Secrets and variables → Actions에 넣습니다.

   | 이름 | 어디에 | 무엇 |
   |---|---|---|
   | `CLOUDFLARE_API_TOKEN` | Secrets | Cloudflare에서 만든 API 토큰. 권한은 Workers Scripts 편집, D1 편집, Workers AI 읽기, Account Settings 읽기 |
   | `CF_ACCOUNT_ID` | Secrets(Variables에는 넣지 않음) | Cloudflare 계정 번호 |
   | `D1_ID` | Secrets(Variables에는 넣지 않음) | 1번에서 나온 번호 |
   | `DEPLOY_ENABLED` | Variables | `true` |

   `DEPLOY_ENABLED`가 `true`가 아니면 배포가 **오류 없이 건너뛰어집니다**. 두 번호를 Variables에 넣으면 공개 실행 기록에 그대로 남습니다.
4. Actions → `deploy` → Run workflow. 시험, 표 만들기, 배포가 차례로 돕니다.
5. Worker 비밀값을 넣습니다: `npx -y wrangler@4.152.0 secret put <이름> --name family-invest-paper-v2`.

   | 이름 | 없으면 |
   |---|---|
   | `OWNER_PASSWORD` | 로그인할 수 없습니다(필수) |
   | `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` | 알림이 안 옵니다 |
   | `KRX_AUTH_KEY`, `DATA_GO_KR_KEY` | 공식 시세 대신 네이버 시세를 씁니다. KRX 공식 API는 코드에 2027-01-29에 끝난다고 적혀 있습니다(`src/jobs/collect.js`) |
   | `DART_API_KEY` | 공시를 안 읽습니다 |
   | `EXPORT_TOKEN`, `IMPORT_TOKEN`, `INGEST_TOKEN` | 기계용 API만 꺼집니다 |

6. 10분 뒤 `GET /health`를 봅니다. 처음에는 시세를 채우는 동안 경고가 나올 수 있습니다. 장부를 되살렸다면 다시 로그인하고, 봇에 "오늘", "조용히"라고 말하는 기능을 쓰던 경우 웹훅을 다시 걸어야 합니다(로그인한 채로 `POST /api/notify/hook`, 본문 `{"on":true}`).
7. 저장소 이름이나 계정이 바뀌었다면 `wrangler.jsonc`의 `RESEARCH_URL`을 새 주소로 고칩니다.
8. Actions에서 `weekly`가 켜져 있는지 봅니다. 저장소를 복제(포크)하면 예약 실행이 꺼진 채로 옵니다.

## 4. Claude에게 맡기던 일을 혼자 하기

| 맡기던 일 | 혼자 하는 법 |
|---|---|
| 배포가 잘못됐을 때 | 문제 커밋을 `git revert`해 `main`에 올리면 다시 배포됩니다. 급하면 Cloudflare 대시보드 → Worker → Deployments → Rollback [글만] |
| 배포만 실패하고 봇은 돌 때 | API 토큰 만료부터 봅니다. 새 토큰을 `CLOUDFLARE_API_TOKEN`에 넣고 `deploy`를 다시 돌립니다 |
| 주간 연구가 멈췄을 때 | Actions → `weekly` → Run workflow |
| 지난 7일 안으로 데이터 되돌리기 | **이 저장소 폴더 밖에서** `npx -y wrangler@4.152.0 d1 time-travel restore family-invest-paper-v2-db --timestamp <ISO 시각>`(폴더 안에서는 `wrangler.jsonc`의 `__D1_DATABASE_ID__`를 번호로 써서 실패합니다). 운영 전체를 덮는 마지막 수단입니다 [글만] |

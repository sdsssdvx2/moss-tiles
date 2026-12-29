# AGENTS.md — moss-tiles

이 문서는 2026-12-12 기준 코드·워크플로·설정을 읽고 적었다. 확인하지 못한 것은 '확인 못 함'으로 표시했다.

## 1. 이 저장소가 하는 일

가족용 모의투자(가상 장부 전용) 봇이다. Cloudflare Worker `family-invest-paper-v2`가 10분마다 국내 ETF·코인 시세를 모으고(업비트, KRX, 네이버 등 `src/data/`), 여러 전략의 가상 체결·평가·단계 판정을 하고(`src/jobs/`, `src/strategies/`, `src/core/`), Workers AI로 판단·읽기 전용 Q&A를 하며(`src/jobs/ai.js`, `src/jobs/ask.js`), 텔레그램으로 요약·경보를 보낸다(`src/jobs/notify.js`). 비밀번호로 여는 대시보드가 있다(`src/ui/dashboard.js`, `src/auth.js`). 매주 GitHub Actions가 오프라인 백테스트(`backtest/run.mjs --research`)를 돌려 `backtest/results/import.json`을 커밋하고, Worker가 이를 스스로 읽어 반영한다(`.github/workflows/weekly.yml`, `src/jobs/research-pull.js`). 실제 주문 코드나 증권사·거래소 주문 키는 없다고 적혀 있다(`README.md`, `wrangler.jsonc` 주석, `package.json` description).

## 2. 운영 브랜치와 배포 방식

- 기본 브랜치이자 운영 브랜치: `main` (GitHub 저장소 설정 `default_branch`, 공개 저장소).
- `deploy` 워크플로(`.github/workflows/deploy.yml`): `main`에 push하면서 바뀐 파일이 `src/**`, `migrations/**`, `wrangler.jsonc`, `.github/workflows/deploy.yml` 중 하나일 때, 또는 수동 실행(workflow_dispatch) 때 돈다. 단위 테스트 → `wrangler.jsonc`의 `__D1_DATABASE_ID__`를 `secrets.D1_ID`로 바꾼 `wrangler.deploy.jsonc` 생성 → `wrangler@4.152.0 d1 migrations apply DB --remote` → `wrangler@4.152.0 deploy`. 저장소 변수 `DEPLOY_ENABLED`가 `true`가 아니면 잡을 건너뛴다(번호를 조건에 쓰면 공개 실행 기록에 값이 남아 2026-12-29에 바꿈).
- `weekly` 워크플로(`.github/workflows/weekly.yml`): 매주 토 20:17 UTC(일 05:17 KST) 또는 수동 실행. 단위 테스트 → 백테스트 연구 → 결과 파일을 `moss-bot` 이름으로 `main`에 직접 커밋·push(`contents: write`).
- 운영 Worker는 `RESEARCH_URL`(이 저장소 `main`의 `backtest/results/import.json` raw 주소)을 6시간마다 읽어 새 결과를 반영한다(`wrangler.jsonc` vars, `src/jobs/research-pull.js`). 그래서 `main`의 `backtest/results/import.json`이 바뀌면 배포 없이도 운영 상태가 바뀐다.
- Cron 트리거: `*/10 * * * *` 하나(`wrangler.jsonc`).
- 이 문서 같은 PR은 `main`으로 올린다. 루트의 `AGENTS.md`는 `deploy.yml`의 paths에 없으므로 병합해도 배포가 돌지 않는다.

## 3. 로컬에서 시험 돌리는 명령

`package.json` scripts와 워크플로 단계 기준.

```
npm install --no-audit --no-fund   # 워크플로와 같은 설치 (devDependency: trading-signals)
npm test                           # node --test test/*.test.mjs
npm run research                   # node backtest/run.mjs --research --export backtest/results/import.json
```

- `npm run research`는 업비트·네이버 공개 시세를 네트워크로 받고 `backtest/trials.json`, `backtest/candidates.json` 등 커밋되는 파일을 고친다(`backtest/run.mjs`, `weekly.yml`의 커밋 대상). `--fixtures`를 붙이면 테스트용 가짜 데이터로 돌고 그 파일들은 쓰지 않는다(`backtest/run.mjs` 95·133·349·516행 부근).
- 로컬 `wrangler dev` 명령은 scripts에 없다. 띄우는 명령, 저장소에 없는 것, 새 계정에 다시 세우는 순서는 [`RESTORE.md`](RESTORE.md)에 있다(2026-12-24 로컬에서 띄워 봄).
- Node 20 이상(`package.json` engines), 워크플로는 Node 26.
- 2026-12-24 `eeb953f`, 리눅스 Node 22: `npm install` 뒤 `npm test` 349개 통과.

## 4. 건드리면 안 되는 것

- `main`에 `src/**`·`migrations/**`·`wrangler.jsonc`·`deploy.yml`을 바꿔 push = 운영 배포 + 원격 D1 마이그레이션 적용(`deploy.yml`).
- `main`의 `backtest/results/import.json` 변경 = 운영 Worker가 6시간 안에 가져감(`src/jobs/research-pull.js`).
- `backtest/candidates.json`, `backtest/holdout.json`, `backtest/trials.json`은 사전 등록 후보 판정 장부다. weekly 잡이 판정 기록을 남기려고 실패해도 커밋하도록 돼 있다(`weekly.yml` 주석, `backtest/CANDIDATES-PREREG.md`). 손으로 고치거나 로컬 연구 결과를 커밋하면 판정 기록이 바뀐다.
- 운영 데이터 삭제: `POST /api/admin/reset-sleeve`는 공격형 슬롯의 `runs`·`equity`·`fills`를 지운다("주인 결정만", `src/worker.js` 155행 부근). `POST /api/import`(`IMPORT_TOKEN`)·`POST /api/ingest`(`INGEST_TOKEN`)는 운영 D1에 연구 결과·데이터를 넣는다(`src/worker.js`). `node backtest/run.mjs --push <주소>`는 `IMPORT_TOKEN`으로 운영 Worker에 올린다(`backtest/run.mjs`).
- 표나 칸을 더하는 마이그레이션은 `tools/ledger-tables.mjs`에도 적는다(담거나, 까닭과 함께 뺀다). 안 적으면 `test/ledger-export-20261224.test.mjs`가 실패해 배포가 멈춘다. `node tools/ledger.mjs restore … --remote --overwrite`는 운영 장부를 지우고 바꾸므로 사람이 정한다.
- 텔레그램 발송: `POST /api/admin/test-telegram`, `/api/notify/test`, Cron 알림(`src/worker.js`, `src/jobs/notify.js`).
- 과금 가능성: Workers AI는 무료 한도(하루 10k neurons) 안으로 계산돼 있다(`wrangler.jsonc` 주석). `AI_ENDPOINT`+`AI_API_KEY`+`AI_MODEL`을 넣으면 외부 OpenAI 호환 API를 쓰며 "paid later"라고 적혀 있다(`src/jobs/ai.js`, `src/jobs/ask.js`). `LLM_ENDPOINT`·`LLM_API_KEY`·`LLM_MODEL`을 넣으면 백테스트가 외부 LLM을 부른다(`backtest/llm-ideas.mjs`). 계정의 Cloudflare 요금제는 확인 못 함.
- `wrangler.jsonc` 주석: 옛 Worker `family-invest-krx-paper-…`와 그 D1은 대체용으로 손대지 않고 둔다.
- 비밀값은 이 저장소에 없다고 적혀 있다(`wrangler.jsonc` 주석, `deploy.yml` 주석). 공개 저장소이므로 무엇도 커밋하지 않는다.

## 5. 되돌리는 방법

- 코드: 문제 커밋을 `git revert` 해 `main`에 push하면, 바뀐 파일이 `deploy.yml` paths에 걸릴 때 이전 코드로 다시 배포된다(`deploy.yml`). 수동 실행(workflow_dispatch)으로도 현재 `main`을 다시 배포할 수 있다.
- D1 마이그레이션: down 스크립트 없음(`migrations/0001~0003`). 확인 못 함.
- 연구 결과: `backtest/results/import.json`을 이전 커밋으로 되돌려 `main`에 올리면 Worker가 다시 읽는다. 이미 반영된 결과가 되돌려지는지는 `src/jobs/research-import.js`를 더 봐야 하며 확인 못 함.
- weekly 잡은 판정 장부를 artifact `candidates-ledger`(90일 보관)로도 올린다(`weekly.yml`).
- 운영에서 실제로 쓴 되돌리기는 `git revert` → `main` push → Actions `deploy` 재배포다(병합 커밋은 `git revert -m 1`; 2026-12 운영 기록). Cloudflare 대시보드의 Worker 버전 되돌리기·D1 time-travel은 써 본 기록이 없다(확인 못 함).

## 6. 환경 변수·시크릿 이름

GitHub Actions

| 이름 | 종류 | 어디서 쓰는지 |
|---|---|---|
| `CLOUDFLARE_API_TOKEN` | secret | D1 마이그레이션·배포 단계(`deploy.yml`) |
| `CF_ACCOUNT_ID` | secret | `CLOUDFLARE_ACCOUNT_ID`로 전달(`deploy.yml`) |
| `D1_ID` | secret | `wrangler.deploy.jsonc`의 D1 ID(`deploy.yml`) |
| `DEPLOY_ENABLED` | variable | `true`일 때만 배포 작업이 돈다(`deploy.yml`). 두 번호는 변수로 두지 않는다 — 공개 실행 기록에 남는다 |

Worker 바인딩·vars (`wrangler.jsonc`)

| 이름 | 어디서 쓰는지 |
|---|---|
| `DB` (D1), `AI` (Workers AI) | 전체 / AI 판단·Q&A |
| `COLLECT_ENABLED`, `ALLOW_UNOFFICIAL_NAVER`, `DATA_TASKS_PER_TICK`, `KRX_BACKFILL_YEARS`, `CRYPTO_BACKFILL_DAYS` | 시세 수집(`src/jobs/collect.js`, `src/api.js`) |
| `NEWS_VETO_PROVIDER` | 뉴스 거부권(`src/jobs/paper.js`) |
| `AI_PROVIDER`, `AI_MODEL`, `AI_FALLBACK_MODELS`, `AI_SAMPLES`, `AI_CROSS_MODEL`, `AI_CROSS_MODE`, `ASK_DAILY_MAX` | AI 판단·Q&A(`src/jobs/ai.js`, `src/jobs/ask.js`) |
| `LOG_TICKS` | 틱 로그(`src/worker.js`) |
| `MARKET_SIGNALS_ENABLED`, `MARKET_SIGNALS_JSON` | 코인 시장 신호(`src/data/market-signals.js`) |
| `RESEARCH_URL` | 주간 연구 결과 읽기(`src/jobs/research-pull.js`) |

코드에서 읽지만 `wrangler.jsonc`에 값이 없는 것(Worker 비밀값 또는 선택 변수)

| 이름 | 어디서 쓰는지 |
|---|---|
| `OWNER_PASSWORD` | 로그인(`src/auth.js`), 필수 |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` | 텔레그램(`src/jobs/notify.js` 등) |
| `KRX_AUTH_KEY`, `DATA_GO_KR_KEY` | 시세 데이터(`src/data/krx.js`, `src/jobs/collect.js`) |
| `DART_API_KEY` | 공시(`src/data/feeds.js`) |
| `EXPORT_TOKEN`, `IMPORT_TOKEN`, `INGEST_TOKEN` | 기계용 API `/api/signals`, `/api/import`·`/api/research-state`, `/api/ingest`(`src/worker.js`) |
| `AI_ENDPOINT`, `AI_API_KEY` | 외부 OpenAI 호환 AI(`src/jobs/ai.js`, `src/jobs/ask.js`) |
| `GROQ_API_KEY` | Cloudflare 무료 몫이 끝난 날 똑같은 모델을 Groq로 부를 때(없으면 쉬었다 다시, `src/jobs/ai.js`) |
| `FAMILY_FOLLOW` | `off`면 가족 계좌가 따를 전략을 저절로 정하지 않음(`src/jobs/lifecycle.js`) |
| `KRX_OPENAPI_END` | KRX 공식 API가 끝나는 날을 바꿀 때(없으면 코드의 날짜, `src/jobs/collect.js`) |
| `FEEDS_ENABLED`, `ALLOC_JSON`, `GATES_JSON`, `KRX_NAV_BACKFILL_YEARS`, `PAPER_STEPS_PER_TICK`, `OVERVIEW_CACHE_IN_TICK`, `D1_READ_SOFT`, `D1_READ_HARD` | 동작 조절(`src/jobs/*.js`, `src/worker.js`) |

로컬 백테스트: `IMPORT_TOKEN`(`--push`), `MOSS_SYNTHETIC`, `LLM_ENDPOINT`, `LLM_API_KEY`, `LLM_MODEL` (`backtest/run.mjs`, `backtest/llm-ideas.mjs`).

## 7. 지금 실패 중인 워크플로·눈에 띄는 문제

- 실패 중인 워크플로 없음: `deploy` 최근 실행 2026-12-06 14:01 UTC 성공, `weekly` 최근 실행 2026-12-06 01:40 UTC(schedule) 성공하고 `weekly 2026-12-06` 커밋을 남김(Actions API, 커밋 기록).
- `wrangler.jsonc` 맨 위 `$schema`는 `node_modules/wrangler/...`를 가리키지만 `package.json`에 wrangler가 없다(배포는 `npx -y wrangler@4.152.0`). 배포 단계는 이 줄을 지우고 쓰므로(`deploy.yml`) 동작 문제는 아니다.
- 워크플로가 `npm ci`가 아니라 `npm install`을 써서 `package-lock.json`과 다른 판이 설치될 수 있다(`deploy.yml`, `weekly.yml`).

## 8. 사람 손이 남는 곳

- **Cloudflare 배포 토큰 만료**: `CLOUDFLARE_API_TOKEN`(GitHub Secret)의 만료일은 대시보드 로그인으로만 볼 수 있어 아직 못 봤다. 만료되면 운영 Worker는 그대로 돌고 `deploy` 잡만 실패한다 — 그때 사람이 새 토큰을 만들어 Secret을 바꾼다.
- **크론 한도**: 계정이 Workers Free라 크론 트리거가 계정 전체 5개까지다(2026-11-25에 6번째가 거절됨, 지금 3개 사용). 크론을 늘리는 변경은 사람이 다른 Worker 크론과 함께 정한다.
- **주인 결정만**: `POST /api/admin/reset-sleeve`(운영 장부 지움), 사전 등록 후보 장부(`backtest/candidates.json` 등) 손 수정, 가상 장부를 실제 주문으로 바꾸는 일(이 저장소에는 주문 코드·키가 없다)은 사람이 정한다.
- **주간 연구 멈춤 감시**: `weekly`가 매주 커밋을 남겨 60일 무활동 꺼짐은 안 걸린다. 잡이 실패하면 Worker는 옛 연구 결과로 계속 돌고, 결과가 9일 넘게 안 들어오면 Worker 자기 점검(`src/jobs/selfcheck.js`, 6시간마다)이 텔레그램으로 알린다 — 사람은 Actions에서 weekly를 다시 돌리면 된다. 같은 자기 점검이 무료 AI 36시간 연속 실패(`ai:okAt`, 2026-12-13)도 알리고 `/health`에는 `ai:fail:<h>h`로 뜬다.

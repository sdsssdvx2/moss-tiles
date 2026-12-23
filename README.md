# moss-tiles

가족용 **모의투자(가짜 돈) 연구실**. 실제 주문 코드·증권사/거래소 키는 없다.

- 운영: Cloudflare Worker `family-invest-paper-v2`(10분 크론, D1) — `main`에 `src/**` 등이 바뀌면 시험 통과 뒤 저절로 배포(`.github/workflows/deploy.yml`).
- 주간 연구: GitHub Actions `weekly`(일요일 05:17 KST) → `backtest/results/import.json` 커밋 → Worker가 스스로 가져감.
- 알림: 텔레그램 봇(하루 한 줄 08:40 · 월요일 결론 · 고장/보안만). 봇에 `오늘`·`조용히`·`자세히`·`도움말`.
- 멈춤 감시: `/health`(서버 아침 건강 보고가 읽음) + Worker 자기 점검(6시간마다 텔레그램).
- 구조·명령·되돌리기·건드리면 안 되는 것: [`AGENTS.md`](AGENTS.md).
- 계정을 잃었을 때 혼자 다시 세우기: [`RESTORE.md`](RESTORE.md).

Paper only — no broker or exchange order code.

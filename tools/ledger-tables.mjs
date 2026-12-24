// 가상 장부 파일에 담는 표와 칸, 일부러 빼는 것과 그 까닭.
// migrations/ 에 표나 칸을 더하면 여기에도 적는다. 안 적으면 test/ledger-export-20261224.test.mjs 가 실패하고 내보내기도 멈춘다.

export const TABLES = {
  runs: ['id', 'strategy_id', 'mode', 'engine', 'state', 'start_after', 'last_t', 'updated_at'],
  fills: ['run_id', 't', 'seq', 'sym', 'side', 'qty', 'price', 'gross', 'fee', 'tax', 'pnl', 'reason', 'cash', 'phase'],
  equity: ['run_id', 't', 'equity', 'cash', 'invested', 'bench'],
  lifecycle: ['strategy_id', 'family', 'version', 'stage', 'label', 'summary', 'checks', 'paper_since', 'promoted_t', 'updated_at'],
  allocations: ['t', 'weights', 'notes'],
  live_budgets: ['strategy_id', 'frac', 'budget_krw', 'step', 'status', 'note', 'updated_at'],
  backtests: ['strategy_id', 'kind', 'source', 'created_at', 'summary', 'curve'],
  events: ['id', 't', 'kind', 'strategy_id', 'message', 'notified'],
  kv: ['k', 'v', 'updated_at'],
  // 체결을 다시 돌려 보려면 그때 쓴 시세와 신호가 있어야 한다. 새로 받은 시세는 값이 달라져 있을 수 있다(수정 주가).
  candles: ['market', 'tf', 'sym', 't', 'o', 'h', 'l', 'c', 'v', 'src'],
  signals: ['sym', 't', 'kind', 'value', 'note'],
  feed_items: ['source', 't', 'sym', 'type', 'payload', 'fetched_at'],
  ai_audit: ['id', 't', 'model', 'prompt', 'response', 'ok', 'note'],
};

/** 통째로 빼는 표. */
export const LEFT_OUT_TABLES = {
  owner_sessions: '로그인 기록. 새 DB에서는 다시 로그인하면 된다',
  login_rate_limits: '로그인 잠금 기록. 새로 시작해도 된다',
  data_health: '자료 출처별 성공·오류 횟수. 돌기 시작하면 다시 차고, 오류 글에 주소가 섞일 수 있다',
  d1_migrations: 'wrangler가 관리하는 표. 적용한 마이그레이션 이름만 파일 머리에 적는다',
};

/** 담는 표에서 빼는 줄. */
export const LEFT_OUT_ROWS = [
  { table: 'kv', what: "'tg:hook'", why: '텔레그램 웹훅 비밀. 웹훅을 다시 걸면(/api/notify/hook) 새로 생긴다', test: (r) => r.k === 'tg:hook' },
  { table: 'kv', what: "'auth:'로 시작하는 것", why: '로그인한 기기 기록', test: (r) => r.k.startsWith('auth:') },
  { table: 'kv', what: "'overview:'로 시작하는 것", why: '화면용 임시 사본. 저절로 다시 만들어진다', test: (r) => r.k.startsWith('overview:') },
  { table: 'events', what: "kind가 'security'인 것", why: '로그인 알림. 기기와 위치가 적혀 있다', test: (r) => r.kind === 'security' },
];

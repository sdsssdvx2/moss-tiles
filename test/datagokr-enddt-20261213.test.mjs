// #F-026 (12-13): data.go.kr 기간 조회의 endBasDt가 미포함이어도 마지막 날(toT)이 빠지지 않는지.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchDataGoKrHistory } from '../src/data/krx.js';
import { dayT } from '../src/core/calendar.js';

const item = (d, c) => ({ basDt: d, srtnCd: '069500', mkp: c, hipr: c + 10, lopr: c - 10, clpr: c, trqu: 100 });
test('endBasDt는 toT 다음 날로 보내고, 결과는 fromT~toT만', async () => {
  let seen;
  const fetcher = async (url) => {
    seen = new URL(url);
    const end = seen.searchParams.get('endBasDt');
    const all = ['20261208', '20261209', '20261210', '20261211'].filter((d) => d < end).map((d, i) => item(d, 100 + i));
    return { ok: true, json: async () => ({ response: { header: { resultCode: '00' }, body: { items: { item: all } } } }) };
  };
  const bars = await fetchDataGoKrHistory(fetcher, 'k', '069500', true, dayT('20261209'), dayT('20261210'));
  assert.equal(seen.searchParams.get('beginBasDt'), '20261209');
  assert.equal(seen.searchParams.get('endBasDt'), '20261211');
  assert.deepEqual(bars.map((b) => b.t), [dayT('20261209'), dayT('20261210')]);
  assert.ok(seen.pathname.endsWith('/getETFPriceInfo_V2'));
});

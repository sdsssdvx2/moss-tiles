// 시험을 다른 날짜의 시계로 돌리기: FAKE_NOW=2027-01-03T05:20:00+09:00 node --import "$PWD/test/fake-clock.mjs" --test test/*.test.mjs
const Real = Date;
const offset = Real.parse(process.env.FAKE_NOW || '') - Real.now();
if (!Number.isFinite(offset)) throw new Error('FAKE_NOW 가 날짜가 아님');
globalThis.Date = class Date extends Real {
  constructor(...a) { if (a.length) super(...a); else super(Real.now() + offset); }
  static now() { return Real.now() + offset; }
};

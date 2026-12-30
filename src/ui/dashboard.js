// Owner-only dashboard (mobile-first). Self-contained HTML/CSS/JS, no external assets.
// Palette (validated with the dataviz validator, light + dark):
//   strategy line  #5B4FD6 / dark #8478EE   (solid)
//   benchmark line #B0782A / dark #B98436   (dashed = secondary encoding)
//   Korean convention for P&L text: 상승 빨강 #C8322F, 하락 파랑 #2563C9 (always with +/- sign)

import { SOURCE_NAMES } from './words.js';

const CSS = `
:root{--bg:#F6F3EC;--card:#FFFFFF;--ink:#1E1B2E;--ink2:#4A4658;--muted:#7D7889;--line:#E7E1D5;--brand:#5B4FD6;--brand-soft:#ECE9FC;--bench:#B0782A;--up:#C8322F;--down:#2563C9;--ok:#1F8A5B;--warn:#B26A00;--bad:#B4232C;--chip:#F1EDE4;--shadow:0 1px 2px rgba(30,27,46,.06),0 4px 16px rgba(30,27,46,.05)}
@media (prefers-color-scheme:dark){:root{--bg:#141320;--card:#1D1B2B;--ink:#F1EFF8;--ink2:#C9C5D6;--muted:#9590A6;--line:#2E2B40;--brand:#8478EE;--brand-soft:#2A2650;--bench:#B98436;--up:#F0625D;--down:#5B95F0;--ok:#4CC08A;--warn:#E3A33A;--bad:#F06A6A;--chip:#26233A;--shadow:none}}
*{box-sizing:border-box}html,body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.55 -apple-system,BlinkMacSystemFont,"Apple SD Gothic Neo","Pretendard","Noto Sans KR","Malgun Gothic",sans-serif;-webkit-font-smoothing:antialiased}
.wrap{max-width:860px;margin:0 auto;padding:12px 14px 80px}
header{display:flex;align-items:center;gap:10px;padding:6px 0 10px}
.logo{width:34px;height:34px;border-radius:10px;background:var(--brand);display:grid;place-items:center;color:#fff;font-weight:800;font-size:15px;letter-spacing:-.5px}
h1{font-size:18px;margin:0;letter-spacing:-.3px}.sub{font-size:12px;color:var(--muted)}
.paper-badge{margin-left:auto;font-size:11px;font-weight:700;color:var(--brand);background:var(--brand-soft);padding:5px 9px;border-radius:999px;white-space:nowrap}
nav{display:flex;gap:6px;overflow-x:auto;padding:4px 0 10px;position:sticky;top:0;background:var(--bg);z-index:5}
nav button{border:1px solid var(--line);background:var(--card);color:var(--ink2);padding:8px 13px;border-radius:999px;font:inherit;font-size:13px;font-weight:600;white-space:nowrap;cursor:pointer}
nav button.on{background:var(--ink);color:var(--bg);border-color:var(--ink)}
.card{background:var(--card);border-radius:16px;box-shadow:var(--shadow);border:1px solid var(--line);padding:14px;margin:10px 0}
.hero{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}.hero .k{font-size:11px;color:var(--muted)}.hero .v{font-size:20px;font-weight:800;letter-spacing:-.4px}
.notice{font-size:12.5px;color:var(--ink2);background:var(--chip);border-radius:12px;padding:10px 12px;margin:8px 0}
.card.faq{padding:10px 14px}.card.faq .name{font-size:14px}
details.fold{background:var(--card);border-radius:16px;box-shadow:var(--shadow);border:1px solid var(--line);margin:10px 0;padding:0 14px}details.fold>summary{cursor:pointer;font-weight:700;padding:12px 0;font-size:14.5px}details.fold[open]>summary{border-bottom:1px dashed var(--line)}details.fold .card{box-shadow:none}
.subnav{display:flex;gap:6px;flex-wrap:wrap;margin:8px 0}.subnav button{background:var(--chip);border:1px solid var(--line);border-radius:999px;padding:6px 12px;font:inherit;font-size:13px;font-weight:650;color:var(--ink2);cursor:pointer}.subnav button.on{background:var(--brand-soft);color:var(--brand);border-color:var(--brand)}
.strat{cursor:pointer}.row{display:flex;align-items:center;gap:8px}.grow{flex:1;min-width:0}
.name{font-weight:700;font-size:15px;line-height:1.3}.meta{font-size:12px;color:var(--muted)}
.badge{display:inline-flex;align-items:center;gap:4px;font-size:11.5px;font-weight:700;padding:3px 8px;border-radius:999px;white-space:nowrap}
.b-benchmark{background:var(--chip);color:var(--ink2)}.b-backtest,.b-bt_failed{background:#F3E6D2;color:#7A4B0E}.b-paper{background:var(--brand-soft);color:var(--brand)}
.b-live_candidate{background:#DCF3E8;color:#13603F}.b-halted{background:#FBE0E0;color:var(--bad)}.b-retired{background:var(--chip);color:var(--muted)}
@media (prefers-color-scheme:dark){.b-backtest,.b-bt_failed{background:#3A2E1C;color:#E8B66A}.b-live_candidate{background:#173A2B;color:#6FD7A6}.b-halted{background:#3D1E22;color:#F08A8A}}
.tag{font-size:11px;color:var(--muted);border:1px solid var(--line);border-radius:6px;padding:1px 6px;white-space:nowrap;display:inline-block;margin:2px 2px 0 0}
.num{font-variant-numeric:tabular-nums}.up{color:var(--up)}.down{color:var(--down)}
.stats{display:grid;grid-template-columns:repeat(4,1fr);gap:6px;margin-top:10px}.stats div{background:var(--chip);border-radius:10px;padding:6px 8px}.stats .k{font-size:10.5px;color:var(--muted)}.stats .v{font-size:14px;font-weight:700}
.legend{display:flex;gap:14px;font-size:12px;color:var(--ink2);margin:6px 0 2px}.legend i{display:inline-block;width:18px;height:0;border-top:2px solid var(--brand);vertical-align:middle;margin-right:5px}.legend i.b{border-top:2px dashed var(--bench)}
.chart{position:relative}.chart svg{display:block;width:100%;height:auto;overflow:visible}.tip{position:absolute;pointer-events:none;background:var(--ink);color:var(--bg);font-size:12px;padding:6px 8px;border-radius:8px;white-space:nowrap;transform:translate(-50%,-110%);display:none}
table{width:100%;border-collapse:collapse;font-size:13px}th{font-size:11px;color:var(--muted);font-weight:600;text-align:left;padding:6px 4px;border-bottom:1px solid var(--line)}td{padding:7px 4px;border-bottom:1px solid var(--line);vertical-align:top}td.r,th.r{text-align:right}table:has(th) td.num{white-space:nowrap}
.reason{font-size:12.5px;color:var(--ink2)}.side{font-weight:800;font-size:12px}.buy{color:var(--up)}.sell{color:var(--down)}
.checks li{list-style:none;margin:3px 0;font-size:13px}.checks{padding:0;margin:6px 0}.ck{display:inline-block;width:18px;font-weight:800}.ck.ok{color:var(--ok)}.ck.no{color:var(--bad)}
.detail{display:none;margin-top:12px;border-top:1px dashed var(--line);padding-top:10px}.open .detail{display:block}
h3{font-size:13px;margin:14px 0 6px;color:var(--ink2);letter-spacing:-.2px}
.bar{height:8px;background:var(--chip);border-radius:99px;overflow:hidden}.bar>span{display:block;height:100%;border-radius:99px;background:var(--brand)}
.pipe{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}.lane{background:var(--chip);border-radius:14px;padding:10px;min-height:120px}.lane h4{margin:0 0 8px;font-size:12.5px}.lane .step{font-size:10.5px;color:var(--muted);font-weight:700}
.chip{display:block;background:var(--card);border:1px solid var(--line);border-radius:10px;padding:6px 8px;margin:5px 0;font-size:12px;font-weight:600;line-height:1.3}.chip small{display:block;font-weight:500;color:var(--muted)}
.returnlane{margin-top:8px;border:2px dashed var(--line);border-radius:14px;padding:10px}
.empty{color:var(--muted);font-size:13px;padding:8px 0}
footer{font-size:11.5px;color:var(--muted);margin-top:24px;line-height:1.6}
button.ghost{background:none;border:1px solid var(--line);color:var(--ink2);border-radius:10px;padding:6px 10px;font:inherit;font-size:12px;cursor:pointer}
.mbar{display:flex;gap:6px;overflow-x:auto;padding:2px 0 4px;scrollbar-width:none}.mbar::-webkit-scrollbar{display:none}.mbar .m{flex:0 0 auto;background:var(--card);border:1px solid var(--line);border-radius:12px;padding:6px 10px;min-width:92px}.mbar .m .k{font-size:10.5px;color:var(--muted);white-space:nowrap}.mbar .m .v{font-size:14px;font-weight:800;white-space:nowrap}.mbar .m.hot{border-color:var(--warn)}.mbar .m.hot .v{color:var(--warn)}
.mgrid{display:grid;grid-template-columns:repeat(2,1fr);gap:6px}.mgrid div{background:var(--chip);border-radius:10px;padding:7px 9px}.mgrid .k{font-size:11px;color:var(--muted)}.mgrid .v{font-size:15px;font-weight:700}.mgrid .s{font-size:11px;color:var(--muted)}
.banner{display:none;font-size:13px;background:#FFF1D6;color:#7A4B0E;border:1px solid #F0D29A;border-radius:12px;padding:10px 12px;margin:6px 0}.banner.on{display:block;position:sticky;top:50px;z-index:4;box-shadow:var(--shadow)}.banner button{margin-left:6px}
@media (prefers-color-scheme:dark){.banner{background:#3A2E1C;color:#E8B66A;border-color:#5A4526}}
.ask{display:flex;gap:6px;margin-top:8px}.ask input,.fam input[type=text],.fam input[type=number]{flex:1;min-width:0;font:inherit;font-size:15px;color:var(--ink);background:var(--card);border:1px solid var(--line);border-radius:10px;padding:9px 11px;min-height:42px}
.qchips{display:flex;gap:6px;flex-wrap:wrap;margin-top:8px}.qchips button{border:1px solid var(--line);background:var(--chip);color:var(--ink2);border-radius:999px;padding:6px 11px;font:inherit;font-size:12.5px;cursor:pointer}
.chat{display:grid;gap:8px;margin-top:10px}.msg{border-radius:14px;padding:9px 12px;font-size:14px;white-space:pre-wrap;line-height:1.55}.msg.q{background:var(--brand-soft);color:var(--ink);justify-self:end;max-width:88%}.msg.a{background:var(--chip);color:var(--ink);max-width:96%}.msg .meta{margin-top:4px}
.books{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin:8px 0}.books .bk{background:var(--chip);border-radius:12px;padding:9px 10px;border:2px solid transparent}.books .bk.rec{border-color:var(--ok)}.books .bk .t{font-size:12.5px;font-weight:800}.books .bk .v{font-size:13px;color:var(--ink2);margin-top:2px}
.fam .mrow{display:grid;grid-template-columns:1fr 110px;gap:6px;align-items:center;margin:8px 0}.fam .mrow input{width:100%}.fam .acts{display:flex;gap:6px;flex-wrap:wrap;margin:4px 0 12px}.fam label.s{font-size:11.5px;color:var(--muted);display:block;margin-bottom:2px}
button.danger{background:none;border:1px solid var(--bad);color:var(--bad);border-radius:10px;padding:6px 10px;font:inherit;font-size:12px;cursor:pointer}
@media (max-width:520px){.books{grid-template-columns:1fr}}
.famc .big{font-size:22px;font-weight:800;letter-spacing:-.4px;white-space:nowrap}.capbar{position:relative;margin-top:10px}.capbar .cap{position:absolute;top:-3px;width:2px;height:14px;margin-left:-1px;background:var(--ink);border-radius:1px}
.spin{display:inline-block;width:12px;height:12px;border:2px solid var(--line);border-top-color:var(--brand);border-radius:50%;animation:sp .8s linear infinite;vertical-align:-2px;margin-left:6px;visibility:hidden}.spin.on{visibility:visible}@keyframes sp{to{transform:rotate(360deg)}}
.glance{padding:4px 16px;word-break:keep-all;overflow-wrap:anywhere}.fgs{display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:10px;margin:8px 0 4px}.fg{min-width:0;border:1px solid var(--line);border-radius:12px;padding:10px 12px}.fh{display:flex;flex-wrap:wrap;align-items:baseline;gap:0 10px}.fg p{position:relative;margin:2px 0;padding-left:44px;font-size:14px;line-height:1.5}.fg p.meta{font-size:12px}.fg p>b{position:absolute;left:0;font-size:13px;line-height:21px;color:var(--muted)}.fh .big{font-size:20px;font-weight:800;letter-spacing:-.4px}.glance .g{padding:13px 0;border-top:1px solid var(--line)}.glance .g:first-of-type{border-top:0}.glance .q{font-size:12.5px;font-weight:700;color:var(--muted)}.glance .a{font-size:20px;font-weight:800;letter-spacing:-.4px;line-height:1.35;margin-top:1px}.glance .a i{display:inline-block;width:11px;height:11px;border-radius:50%;margin-right:8px;background:var(--muted)}.glance .a.ok i{background:var(--ok)}.glance .a.warn i{background:var(--warn)}.glance .a.bad i{background:var(--bad)}.glance .a.ok{color:var(--ok)}.glance .a.warn{color:var(--warn)}.glance .a.bad{color:var(--bad)}.glance ul{margin:4px 0 0;padding:0;list-style:none}.glance li{font-size:14.5px;color:var(--ink);padding:2px 0}.glance li.s{color:var(--ink2);font-size:13.5px}
.money{display:grid;grid-template-columns:auto minmax(0,1fr);gap:0 44px;padding:14px 0 16px;border-bottom:1px solid var(--line)}.money .real{border-left:1px solid var(--line);padding-left:44px}.money .real .mrows .k,.money .real .mrows .amt,.money .real .mrows .rt{text-align:left}.money .mh{font-size:14px;font-weight:800}.money .mh .meta{font-weight:500;margin-left:4px}.mrows{display:grid;grid-template-columns:auto auto auto;justify-content:start;align-items:baseline;gap:2px 18px}.mrows .k{font-size:11.5px;color:var(--muted);text-align:right;margin-top:6px}.mrows .who{font-size:14px;font-weight:700}.mrows .amt,.mrows .rt{font-size:25px;font-weight:800;letter-spacing:-.6px;line-height:1.35;text-align:right;white-space:nowrap}.mrows .none{color:var(--muted);font-size:17px}.trio{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:0 28px}.trio .g,.trio .g:first-of-type{border-top:0}.trio .a{font-size:17px}.glance .trio+.g{border-top:1px solid var(--line)}.wl{display:flex;flex-wrap:wrap;gap:0 14px;font-size:12px;color:var(--ink2)}.wl i{display:inline-block;width:18px;height:0;border-top:2px solid var(--brand);vertical-align:middle;margin-right:5px}.wl i.s{border-top:1px dotted var(--muted)}.wl i.b{border-top:2px dashed var(--bench)}
.lab .cmp{margin-top:8px;width:auto}.lab .cmp td,.lab .cmp th{padding-right:26px}.lab .cmp td:last-child,.lab .cmp th:last-child{padding-right:4px}.lab th button{font:inherit;font-size:11.5px;color:var(--ink2);background:none;border:0;padding:2px 0;cursor:pointer;white-space:nowrap}.lab th[aria-sort] button{color:var(--brand);font-weight:800}.lab td .meta{line-height:1.4}.lab td.num{white-space:nowrap}table.tight{width:auto}table.tight td,table.tight th{padding-right:18px}
@media (max-width:700px){.lab .cmp{width:100%}.lab .cmp td,.lab .cmp th{padding-right:8px}.money{grid-template-columns:1fr;gap:12px}.money .real{border-left:0;padding-left:0;border-top:1px solid var(--line);padding-top:12px}.mrows{gap:2px 14px}.mrows .amt,.mrows .rt{font-size:23px}.trio{grid-template-columns:1fr}.trio .g+.g{border-top:1px solid var(--line)}table.tight td,table.tight th{padding-right:10px}}
.skel{height:14px;border-radius:7px;background:linear-gradient(90deg,var(--chip),var(--line),var(--chip));background-size:200% 100%;animation:sk 1.2s ease-in-out infinite;margin:8px 0}@keyframes sk{to{background-position:-200% 0}}
.nf{display:grid;grid-template-columns:minmax(0,1fr);gap:12px;margin-top:6px}.nf .lbl{font-size:12.5px;font-weight:700;color:var(--ink2);margin-bottom:4px}
.nf select{font:inherit;font-size:15px;color:var(--ink);background:var(--card);border:1px solid var(--line);border-radius:10px;padding:8px 10px;min-height:42px}
.trow{display:flex;flex-wrap:wrap;gap:6px;align-items:center}.trow .t{display:inline-flex;gap:4px;align-items:center}
.opt{display:flex;gap:4px;background:var(--chip);border-radius:999px;padding:3px}.opt label{flex:1;text-align:center;cursor:pointer;font-size:12.5px;font-weight:650;padding:7px 4px;border-radius:999px;color:var(--ink2);word-break:keep-all}.opt input{position:absolute;opacity:0;width:1px;height:1px}.opt label:has(input:checked){background:var(--card);color:var(--ink);box-shadow:var(--shadow)}.opt label:has(input:focus-visible){outline:2px solid var(--brand)}.opt.long{border-radius:16px}.opt.long label{display:flex;align-items:center;justify-content:center;border-radius:13px;padding:8px 10px}
.crow{display:grid;gap:4px}.crow .n{font-size:13px;font-weight:650}
.sw{display:flex;gap:8px;align-items:center;font-size:13.5px;font-weight:600}.sw input{width:20px;height:20px}
button.pri{background:var(--brand);color:#fff;border:0;border-radius:10px;padding:10px 14px;font:inherit;font-weight:700;cursor:pointer;min-height:42px}
@media (max-width:520px){.stats{grid-template-columns:repeat(4,1fr);gap:4px}.stats div{padding:5px 6px}.stats .v{font-size:13px}.stats .k{font-size:9.5px;line-height:1.25}.pipe{grid-template-columns:1fr}.hero .v{font-size:17px}}
`;
// 2026-11-23 화면 테마: 기본은 밝게. 사용자가 고르면(밝게/어둡게/자동) 이 브라우저에 기억.
// 예전엔 PC가 어두운 모드면 저절로 검게 바뀌어 "가끔 이상한 검은 화면" 문의가 있었음.
function themed(css) {
  return css.replace(/@media \(prefers-color-scheme:dark\)\{((?:[^{}]+\{[^{}]*\})+)\}/g, (_, inner) => {
    const pre = (P) => inner.replace(/([^{}]+)\{([^{}]*)\}/g, (m, sel, body) => sel.split(',').map((x) => (x.trim().startsWith(':root') ? x.trim().replace(':root', P) : `${P} ${x.trim()}`)).join(',') + `{${body}}`);
    return `${pre('html[data-theme=dark]')}@media (prefers-color-scheme:dark){${pre('html[data-theme=auto]')}}`;
  }) + 'html[data-theme=dark]{color-scheme:dark}@media (prefers-color-scheme:dark){html[data-theme=auto]{color-scheme:dark}}';
}
const THEME_HEAD = `<script data-theme>(function(){var d=document.documentElement;if(!d)return;var t='light';try{t=localStorage.getItem('fip:theme')||'light'}catch(e){}if(!/^(light|dark|auto)$/.test(t))t='light';d.setAttribute('data-theme',t)})()</script>`;


const JS = String.raw`
const $=(s,r=document)=>r.querySelector(s);const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
// #F-021 ④ (2026-12-06): 출처 id·오류 코드는 저장값 그대로 두고, 화면에만 사람 말로(모르는 id·코드는 원래 값 그대로).
const SRCN=${JSON.stringify(SOURCE_NAMES)};
const srcName=id=>SRCN[id]||(String(id).startsWith('feed:newsletter:')?'뉴스레터('+String(id).slice(16)+')':String(id));
const HTTPW={301:'다른 주소로 보냄',302:'다른 주소로 보냄',303:'다른 주소로 보냄',307:'다른 주소로 보냄',308:'다른 주소로 보냄',400:'요청이 잘못됨',401:'로그인 필요',403:'접속 거부',404:'주소 없음',429:'요청이 너무 잦음',500:'내부 오류',502:'일시 장애',503:'일시 장애',504:'응답 시간 초과',520:'오류',522:'연결 시간 초과',524:'응답 시간 초과',525:'보안 연결 실패'};
const ORGW={BINANCE:'바이낸스',UPBIT:'업비트',BITHUMB:'빗썸',NEWS:'뉴스',NAVER:'네이버',COINBASE:'코인베이스',HYPERLIQUID:'Hyperliquid'};
const ERRW={RATE_LIMIT:'요청이 너무 잦아 잠시 거절됨',TIMEOUT:'응답 시간 초과',PARSE:'받은 자료를 읽지 못함',EMPTY:'받은 자료가 비어 있음'};
const errText=c=>String(c||'').split(/,\s*/).filter(Boolean).map(x=>{const s=x.includes(':')?x.split(':').pop():x;const m=s.match(/^([A-Z0-9]+)_HTTP_(\d{3})(?: to (\S+))?$/);if(m)return (ORGW[m[1]]||m[1])+' 서버 '+(HTTPW[m[2]]||'오류')+'('+m[2]+(m[3]?', '+m[3]:'')+')';const k=Object.keys(ERRW).find(k=>s.endsWith(k));if(!k)return x;const o=s.slice(0,-k.length).replace(/_$/,'');return (o&&ORGW[o]?ORGW[o]+' ':o?o+' ':'')+ERRW[k]}).join(', ');
const won=n=>n==null?'-':Math.round(n).toLocaleString('ko-KR')+'원';
const pct=(x,d=1)=>x==null||!isFinite(x)?'-':(x>=0?'+':'')+(x*100).toFixed(d)+'%';
const pabs=(x,d=1)=>x==null?'-':(x*100).toFixed(d)+'%';
const cls=x=>x>0?'up':x<0?'down':'';
const day=t=>{if(!t)return'-';const d=new Date((t+9*3600)*1000);return d.toISOString().slice(0,10)};
const kst=t=>{if(!t)return'-';const d=new Date((t+9*3600)*1000);return d.toISOString().slice(0,16).replace('T',' ')};
const STAGE_ORDER={live_candidate:0,paper:1,halted:2,bt_failed:3,backtest:4,benchmark:5,retired:6};
let DATA=null,TAB='rank';
function chart(curve,{h=170,mini=false}={}){
  if(!curve||curve.length<2)return '<div class="empty">아직 그래프를 그릴 만큼 기록이 없습니다.</div>';
  const W=600,H=h,pl=mini?2:44,pr=8,pt=8,pb=mini?4:22;const base=curve[0].e||1,bb=curve[0].b||1;
  const ys=curve.flatMap(p=>[p.e/base-1,p.b/bb-1]);let lo=Math.min(0,...ys),hi=Math.max(0,...ys);if(hi-lo<0.01){hi+=0.005;lo-=0.005}
  const x=i=>pl+(W-pl-pr)*i/(curve.length-1),y=v=>pt+(H-pt-pb)*(1-(v-lo)/(hi-lo));
  const path=k=>curve.map((p,i)=>(i?'L':'M')+x(i).toFixed(1)+' '+y(k==='e'?p.e/base-1:p.b/bb-1).toFixed(1)).join(' ');
  let g='';if(!mini){for(const v of [hi,(hi+lo)/2,lo]){g+='<line x1="'+pl+'" x2="'+(W-pr)+'" y1="'+y(v)+'" y2="'+y(v)+'" stroke="var(--line)" stroke-width="1"/><text x="'+(pl-6)+'" y="'+(y(v)+4)+'" font-size="11" text-anchor="end" fill="var(--muted)">'+pct(v,0)+'</text>'}
   g+='<line x1="'+pl+'" x2="'+(W-pr)+'" y1="'+y(0)+'" y2="'+y(0)+'" stroke="var(--muted)" stroke-width="1" stroke-dasharray="2 3"/>';
   g+='<text x="'+pl+'" y="'+(H-4)+'" font-size="11" fill="var(--muted)">'+day(curve[0].t)+'</text><text x="'+(W-pr)+'" y="'+(H-4)+'" font-size="11" text-anchor="end" fill="var(--muted)">'+day(curve[curve.length-1].t)+'</text>'}
  const id='c'+Math.random().toString(36).slice(2);
  return '<div class="chart" data-id="'+id+'"><svg viewBox="0 0 '+W+' '+H+'" role="img" aria-label="이 전략과 기준선의 수익률 추이">'+g+'<path d="'+path('b')+'" fill="none" stroke="var(--bench)" stroke-width="2" stroke-dasharray="5 4" stroke-linecap="round"/><path d="'+path('e')+'" fill="none" stroke="var(--brand)" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round"/>'+(mini?'':'<line class="xh" y1="'+pt+'" y2="'+(H-pb)+'" stroke="var(--ink2)" stroke-width="1" style="display:none"/><rect x="'+pl+'" y="0" width="'+(W-pl-pr)+'" height="'+H+'" fill="transparent" class="hit"/>')+'</svg><div class="tip"></div></div>';
}
function wireCharts(root,curves){root.querySelectorAll('.chart').forEach((el,i)=>{const c=curves[el.dataset.id],G=(c&&c.g)||{W:600,pl:44,pr:8};const hit=el.querySelector('.hit');if(!hit||!c)return;const svg=el.querySelector('svg'),tip=el.querySelector('.tip'),xh=el.querySelector('.xh');
 const mv=ev=>{const r=svg.getBoundingClientRect();const W=G.W,pl=G.pl,pr=G.pr;const px=(ev.clientX-r.left)/r.width*W;const i=Math.max(0,Math.min(c.length-1,Math.round((px-pl)/(W-pl-pr)*(c.length-1))));const p=c[i];const xx=pl+(W-pl-pr)*i/(c.length-1);
  xh.setAttribute('x1',xx);xh.setAttribute('x2',xx);xh.style.display='';tip.style.display='block';tip.style.left=(G.won?Math.max(28,Math.min(72,xx/W*100)):xx/W*100)+'%';tip.style.top='18px';
  if(G.won){tip.innerHTML=day(p.t)+'<br>내 계좌 '+won(p.e)+'<br>KODEX 200TR만 '+won(p.b);return}
  tip.innerHTML=day(p.t)+'<br>이 전략 '+pct(p.e/c[0].e-1)+' · 기준 '+pct(p.b/c[0].b-1)};
 hit.addEventListener('pointermove',mv);hit.addEventListener('pointerleave',()=>{tip.style.display='none';xh.style.display='none'})})}
const CURVES={};
function chartReg(curve,o){const s=chart(curve,o);const m=s.match(/data-id="(c[a-z0-9]+)"/);if(m)CURVES[m[1]]=curve;return s}
// 2026-12-25 #F-046 5: 날짜별 금액 그래프. 점선은 같은 돈으로 KODEX 200TR만 사서 들고 있었을 때. 가운데 줄 = 시작한 돈.
function wonChart(curve,start){const n=(curve||[]).length;if(n<2)return '<div class="empty">'+(n?'첫 기록이 '+dayK(curve[0].t)+'이라 그래프는 다음 거래일 기록부터 그려져요.':'그래프는 첫 거래일 기록부터 그려져요.')+'</div>';
  const c=curve.slice(),W=400,H=160,pl=74,pr=6,pt=10,pb=24;c.g={W,pl,pr,won:true};
  const v=c.flatMap(p=>[p.e,p.b]).concat(start);let lo=Math.min(...v),hi=Math.max(...v);const pad=Math.max((hi-lo)*.08,start*.002);lo-=pad;hi+=pad;
  const x=i=>pl+(W-pl-pr)*i/(n-1),y=q=>pt+(H-pt-pb)*(1-(q-lo)/(hi-lo)),path=k=>c.map((p,i)=>(i?'L':'M')+x(i).toFixed(1)+' '+y(p[k]).toFixed(1)).join(' ');
  const mx=Math.max(...v),mn=Math.min(...v),line=(q,d)=>'<line x1="'+pl+'" x2="'+(W-pr)+'" y1="'+y(q).toFixed(1)+'" y2="'+y(q).toFixed(1)+'" stroke="'+(d?'var(--muted)':'var(--line)')+'"'+(d?' stroke-dasharray="2 3"':'')+'/><text x="'+(pl-6)+'" y="'+(y(q)+4).toFixed(1)+'" font-size="13" text-anchor="end" fill="var(--muted)">'+Math.round(q).toLocaleString('ko-KR')+'</text>';
  let g=line(start,1);if(y(start)-y(mx)>16)g+=line(mx);if(y(mn)-y(start)>16)g+=line(mn);
  g+='<text x="'+pl+'" y="'+(H-4)+'" font-size="13" fill="var(--muted)">'+dayK(c[0].t)+'</text><text x="'+(W-pr)+'" y="'+(H-4)+'" font-size="13" text-anchor="end" fill="var(--muted)">'+dayK(c[n-1].t)+'</text>';
  const id='c'+Math.random().toString(36).slice(2);CURVES[id]=c;
  return '<div class="chart" data-id="'+id+'"><svg viewBox="0 0 '+W+' '+H+'" role="img" aria-label="날짜별 금액: 처음 '+won(c[0].e)+', 지금 '+won(c[n-1].e)+', KODEX 200TR만 샀다면 '+won(c[n-1].b)+'">'+g+'<path d="'+path('b')+'" fill="none" stroke="var(--bench)" stroke-width="1.8" stroke-dasharray="5 4"/><path d="'+path('e')+'" fill="none" stroke="var(--brand)" stroke-width="2.2" stroke-linejoin="round"/><line class="xh" y1="'+pt+'" y2="'+(H-pb)+'" stroke="var(--ink2)" style="display:none"/><rect x="'+pl+'" y="0" width="'+(W-pl-pr)+'" height="'+H+'" fill="transparent" class="hit"/></svg><div class="tip"></div></div>'}
const dayK=t=>{const d=new Date(t*1000);return (d.getUTCMonth()+1)+'월 '+d.getUTCDate()+'일'};
const rate=(now,start)=>{const x=start>0?now/start-1:0,r=Math.round(x*1e4)/100;return r===0?'0%':(r>0?'+':'−')+Math.abs(r).toFixed(2)+'%'};
function badge(s){return '<span class="badge b-'+s.stage+'">'+esc(s.label)+'</span>'}
function stratCard(s){
  const p=s.paper;const ret=p?p.ret:null,br=p?p.benchRet:null;
  const tags=[s.market==='krx'?'국내':'코인',s.timeframe==='1h'?'1시간봉':'일봉',s.cadence==='slow'?'느린 전략':'잦은 매매'];if(s.researchOnly)tags.push('연구용');if(s.simulationOnly)tags.push('모의 전용(선물 시뮬레이션)');if(s.sleeve==='aggressive')tags.push('고위험');if(s.generated)tags.push('자동 연구 변형');if(s.book==='growth')tags.push('공격 장부');if(s.closed)tags.push('종료(기록만)');if(s.profile)tags.push(s.profile+' 장부'+(s.paper?' · 가상 '+Math.round(s.paper.initial/10000)+'만 원':''));if(s.overlayOf)tags.push(s.id.includes('_aidisc_')?'공시 비교 장부':s.id.includes('_ainl_')?'뉴스레터 비교 장부':s.id.includes('_ai_')?'AI 비교 장부':'뉴스 거부권 비교 장부');if(s.aiSolo)tags.push('AI 단독 비교 장부');if(s.leverageCompare)tags.push('레버리지 '+s.leverageCompare+'배 비교');if(s.noBacktest)tags.push('과거 검증 불가');
  let h='<div class="card strat" data-id="'+esc(s.id)+'"><div class="row"><div class="grow"><div class="name">'+esc(s.name)+'</div><div class="meta">'+tags.map(t=>'<span class="tag">'+esc(t)+'</span>').join(' ')+'</div></div>'+badge(s)+'</div>';
  h+='<div class="stats"><div><div class="k">모의 수익</div><div class="v num '+cls(ret)+'">'+pct(ret)+'</div></div><div><div class="k">기준(그냥 보유)</div><div class="v num '+cls(br)+'">'+pct(br)+'</div></div><div><div class="k">고점 대비 지금</div><div class="v num">'+(p?(p.dd>0.0005?'-'+pabs(p.dd):'0%'):'-')+'</div></div><div><div class="k">체결</div><div class="v num">'+(p?p.fills+'회':'-')+'</div></div></div>';
  h+='<div style="margin-top:8px">'+chartReg(s.curve,{h:56,mini:true})+'</div>';
  h+='<div class="detail">'+detail(s)+'</div></div>';return h}
function detail(s){
  const p=s.paper;let h='<p class="reason">'+esc(s.description)+'</p><div class="notice">'+esc(s.summary)+'</div>';
  h+='<div class="legend"><span><i></i>이 전략</span><span><i class="b"></i>기준(그냥 사서 보유)</span></div>'+chartReg(s.curve,{h:190});
  if(p){h+='<h3>지금 가상 계좌</h3><table><tr><td>평가금액</td><td class="r num">'+won(p.equity)+'</td></tr><tr><td>현금</td><td class="r num">'+won(p.cash)+'</td></tr><tr><td>낸 수수료·세금</td><td class="r num">'+won(p.fees)+'</td></tr><tr><td>모의 시작</td><td class="r">'+day(p.startT)+'</td></tr></table>'}
  h+='<h3>들고 있는 것</h3>';
  h+=s.positions.length?'<table><tr><th>종목</th><th class="r">비중</th><th class="r">평가</th><th class="r">손익</th></tr>'+s.positions.map(x=>'<tr><td>'+esc(x.name)+'</td><td class="r num">'+pabs(x.weight,0)+'</td><td class="r num">'+won(x.value)+'</td><td class="r num '+cls(x.pnlPct)+'">'+pct(x.pnlPct)+'</td></tr>').join('')+'</table>':'<div class="empty">지금은 전부 현금입니다.</div>';
  if(s.pending.length)h+='<h3>다음 시가에 낼 가상 주문</h3>'+s.pending.map(o=>'<div class="reason"><span class="side '+(o.side==='BUY'?'buy':'sell')+'">'+(o.side==='BUY'?'매수':'매도')+'</span> '+esc(o.reason)+'</div>').join('');
  h+='<h3>최근 거래와 이유</h3>'+(s.recent.length?'<table>'+s.recent.map(f=>'<tr><td style="width:84px"><div class="meta">'+day(f.t)+'</div><span class="side '+(f.side==='BUY'?'buy':'sell')+'">'+(f.side==='BUY'?'매수':'매도')+'</span></td><td><b>'+esc(f.name)+'</b> <span class="meta num">'+won(f.price)+'</span><div class="reason">'+esc(f.reason)+'</div>'+(f.side==='SELL'?'<div class="meta num '+cls(f.pnl)+'">손익 '+won(f.pnl)+'</div>':'')+'</td></tr>').join('')+'</table>':'<div class="empty">아직 거래가 없습니다.</div>');
  const r=s.risk;h+='<h3>위험 관리 상태</h3>';
  if(p){const lim=r.maxDrawdownHalt||0;h+=lim?'<div class="meta">고점 대비 손실 '+pabs(p.dd)+' / 멈춤 기준 '+pabs(lim,0)+'</div><div class="bar"><span style="width:'+Math.min(100,p.dd/lim*100)+'%;background:'+(p.dd/lim>.7?'var(--bad)':'var(--brand)')+'"></span></div>':'<div class="meta">기준선은 멈추지 않습니다.</div>';if(p.halted)h+='<div class="notice">⛔ '+esc(p.haltReason)+'</div>'}
  h+='<div class="meta">한 종목 최대 '+pabs(r.maxPositionWeight,0)+' · 현금 최소 '+pabs(r.minCash,0)+' · 하루 손실 '+(r.dailyLossLimit?pabs(r.dailyLossLimit,0)+'이면 매수 중지':'제한 없음')+' · 주간 '+(r.weeklyLossLimit?pabs(r.weeklyLossLimit,0):'제한 없음')+'</div>';
  if(s.checks.length)h+='<h3>승격 체크리스트</h3><ul class="checks">'+s.checks.map(c=>'<li><span class="ck '+(c.ok?'ok':'no')+'">'+(c.ok?'✓':'✗')+'</span>['+esc(c.group)+'] '+esc(c.text)+'</li>').join('')+'</ul>';
  if(s.bt){const b=s.bt,ho=b.holdout||{};h+='<h3>과거 검증(백테스트)</h3><table><tr><td>기간</td><td class="r">'+(b.range?esc(b.range):'-')+' ('+(b.years?b.years.toFixed(1):'-')+'년)</td></tr><tr><td>끝까지 안 본 구간 수익</td><td class="r num '+cls(ho.totalReturn)+'">'+pct(ho.totalReturn)+' (기준 '+pct(ho.bench?.totalReturn)+')</td></tr><tr><td>비용 2배일 때</td><td class="r num">'+pct(b.holdout2x?.totalReturn)+'</td></tr><tr><td>최대 낙폭</td><td class="r num">'+pabs(ho.mdd)+' (기준 '+pabs(ho.bench?.mdd)+')</td></tr><tr><td>샤프(위험 대비 수익)</td><td class="r num">'+(ho.sharpe??0).toFixed(2)+'</td></tr><tr><td>전체 거래 수</td><td class="r num">'+esc(b.totalTrades??'-')+'</td></tr><tr><td>시도 횟수 보정 실력 확률</td><td class="r num">'+(b.dsr!=null?Math.round(b.dsr*100)+'%':'-')+' (시도 '+esc(b.trials||s.trials)+'번)</td></tr>'+(ho.riskMatched?'<tr><td>위험 맞춤 기준(지수 '+pabs(ho.riskMatched.weight,0)+' + 나머지 '+(ho.riskMatched.cash==='bond'?'단기채권':'현금')+')</td><td class="r num">'+pct(ho.riskMatched.totalReturn)+' · 낙폭 '+pabs(ho.riskMatched.mdd)+' · 샤프 '+(ho.riskMatched.sharpe??0).toFixed(2)+'</td></tr>':'')+(b.dsrLab!=null?'<tr><td>연구실 전체 시도 '+esc(b.labTrials)+'개 기준 실력 확률</td><td class="r num">'+Math.round(b.dsrLab*100)+'% (운만으로 최고 샤프 ≈ '+esc(b.luckSharpe)+')</td></tr>':'')+'<tr><td>출처</td><td class="r">'+(b.source==='worker'?'워커 자체 재검증':'PC 정밀 검증')+'</td></tr></table>';if(b.curve)h+='<div class="legend"><span><i></i>백테스트</span><span><i class="b"></i>기준</span></div>'+chartReg(b.curve.map(p=>({t:p.t,e:p.e,b:p.b})),{h:150})}
  return h}
// 2026-12-05 #F-023: 옛 큰 숫자 칸(전략 이름 + 24.8%)을 '맡겼으면 벌었을 돈'이나 '과거 최고 전략'으로 읽지 않게 —
// 무엇의 숫자인지(가짜 돈 모의 계좌·며칠째·거래 몇 번), 같은 판단의 배율만 다른 계좌는 한 묶음, 표본이 적으면 '아직 운', 기준까지 남은 것.
const RUNDAYS=p=>p&&p.startT?Math.max(0,Math.floor(((DATA.now||Date.now()/1000)-p.startT)/86400)):0;
function topAccount(){const S=DATA.strategies.filter(s=>s.paper&&!s.benchmarkOnly&&!s.sleeve&&!s.closed&&!s.memberKey&&!s.legacyFamily&&s.stage!=='retired');if(!S.length)return null;
  const best=S.slice().sort((a,b)=>b.paper.ret-a.paper.ret)[0];const grp=best.ruleGroup?DATA.strategies.filter(s=>s.paper&&s.ruleGroup===best.ruleGroup).sort((a,b)=>a.paper.ret-b.paper.ret):[best];
  return {best,grp}}
function untilLive(s){if(s.simulationOnly)return '이 계좌는 선물 시뮬레이션이라 실제 돈 연결 대상이 아니에요(비교용).';
  const C=(DATA.decision&&DATA.decision.candidates||[]).find(c=>c.id===s.id);if(C)return '실제 돈 기준까지: 미리 정한 기준 '+C.passed+'/'+C.total+'개 통과 — 남은 것: '+C.checks.filter(k=>!k.ok).map(k=>k.text).slice(0,2).join(' · ');
  return '실제 돈 기준까지: 과거 자료 검증부터 아직이에요.'}
function hero(){const S=DATA.strategies.filter(s=>s.paper);const cand=DATA.strategies.filter(s=>s.stage==='live_candidate').length;const halted=DATA.strategies.filter(s=>s.stage==='halted').length;
  const T=topAccount();let top='<div class="empty">아직 모의 계좌 기록이 없어요.</div>';
  if(T){const b=T.best,p=b.paper,d=RUNDAYS(p),n=p.fills||0,luck=d<30||n<10,nm=b.name.replace(/\s*\(.*\)$/,'');
    const lev=T.grp.length>1?'같은 판단에 배율만 다른 계좌 '+T.grp.length+'개를 한 묶음으로 봐요: '+T.grp.map(s=>esc((s.leverageCompare?s.leverageCompare+'배':s.dynamicLeverage?'자동 배수':(s.params&&s.params.leverage?s.params.leverage+'배':'')) || '-')+' '+pct(s.paper.ret)).join(' · '):'';
    top='<div class="k">지금 수익률이 가장 높은 모의 계좌</div><div class="v num"><span class="'+cls(p.ret)+'">'+pct(p.ret)+'</span> <span style="font-size:15px">· 가짜 돈 · '+d+'일 · 거래 '+n+'번'+(luck?' · 아직 운일 수 있음':'')+'</span></div><div class="meta"><b>'+esc(nm)+'</b></div>'+
      '<div class="meta">가짜 돈 '+manw(p.initial)+'으로 '+day(p.startT).slice(5)+'부터 굴린 모의 계좌예요. 같은 기간 그냥 들고 있었으면 '+pct(p.benchRet)+(b.simulationOnly&&p.ret>0&&p.benchRet<0?' (선물 모의는 값이 내리는 쪽에도 걸 수 있어요)':'')+'.</div>'+
      (luck?'<div class="meta">거래가 '+n+'번, '+d+'일뿐이라 실력인지 운인지 아직 몰라요(30일·거래 10번은 넘어야 봐요).</div>':'')+
      (lev?'<div class="meta">'+lev+'</div>':'')+'<div class="meta">'+esc(untilLive(b))+'</div>'+
      '<div class="meta">※ 실제로 맡겼을 때의 수익이나 과거 최고 기록이 아니라, '+day(p.startT).slice(5)+'부터 가짜 돈으로 굴린 결과예요.</div>'}
  // 2026-12-25 #F-046 3: 이 숫자(+40% 등)를 내 계좌로 읽지 않게 — '전략 시험 계좌' 묶음 안으로 옮기고 첫 줄에 다르다고 적는다. 설명은 펼치면 그대로 있다.
  const b=T&&T.best,held=b&&(b.positions||[]).length;
  return '<div class="card lab"><div class="name">전략 시험 계좌 <span class="meta">— 내 계좌와 달라요</span></div><div class="reason">규칙마다 가짜 돈 '+(b?manw(b.paper.initial):'1,000만 원')+'씩 따로 굴려 보는 시험이에요. 본인·어머니 돈과 섞이지 않아서, 여기 숫자가 올라도 본인·어머니 계좌 금액은 바뀌지 않아요.</div>'+
    (b&&b.paper.ret>0?'<div class="reason">지금 1등 <b>'+esc(labName(b))+'</b>의 <b class="num '+cls(b.paper.ret)+'">'+pct(b.paper.ret)+'</b>는 '+(b.paper.fills?'가짜 돈으로 '+b.paper.fills+'번 거래한 결과':'거래 없이 난 값')+(held?'예요('+manw(b.paper.initial)+' → '+manw(b.paper.equity)+'). 아직 안 팔아서 앞으로 줄어들 수 있고, '+RUNDAYS(b.paper)+'일뿐이라 운일 수도 있어요.':'이에요.')+(b.stage==='bt_failed'?' 과거 검증은 못 넘었어요.':'')+'</div>':'')+
    labTable()+'<details data-k="top1" style="margin-top:8px"><summary class="meta" style="cursor:pointer">1등 계좌 자세히 — 언제부터 · 배율별 · 실제 돈 기준까지</summary><div class="hero" style="margin-top:6px"><div style="grid-column:1/-1">'+top+'</div>'+(cand?'<div><div class="k">3단계(운영 점검 통과·실력 증명 아님)</div><div class="v num">'+cand+'개</div></div>':'')+(halted?'<div><div class="k">멈춘 전략</div><div class="v num">'+halted+'개</div></div>':'')+'</div></details></div>'}
// 전략 견줌표: 수익률·최대 손실·거래 수로 정렬. 아직 한 번도 안 산 계좌는 늘 뒤로(0%가 좋은 성적처럼 앞에 서지 않게).
let LSORT='ret',LALL=false;const LTOP=8;
const labName=s=>String(s.name||'').replace(/^레버리지 비교: /,'').replace(/ \((모의 전용|A|C|ETF|비트)[^)]*\)$/,'');
function labRows(){const v={ret:s=>-s.paper.ret,mdd:s=>s.paper.mdd??s.paper.dd??0,fills:s=>-(s.paper.fills||0)}[LSORT];
  return DATA.strategies.filter(s=>s.paper&&!s.memberKey&&!s.closed&&s.stage!=='retired').sort((a,b)=>(a.paper.fills?0:1)-(b.paper.fills?0:1)||v(a)-v(b)||b.paper.ret-a.paper.ret)}
function labTable(){const R=labRows();if(!R.length)return '';const th=(k,t)=>'<th class="r"'+(LSORT===k?' aria-sort="'+(k==='mdd'?'ascending':'descending')+'"':'')+'><button type="button" data-lsort="'+k+'">'+t+(LSORT===k?' ▼':'')+'</button></th>';
  const row=s=>{const p=s.paper,m=p.mdd??p.dd;return '<tr><td>'+esc(labName(s))+'<div class="meta">'+(s.market==='krx'?'국내':'코인')+' · '+RUNDAYS(p)+'일'+(s.benchmarkOnly?' · 비교용':s.simulationOnly?' · 선물 모의':'')+(s.stage==='bt_failed'?' · 과거 검증 못 넘음':'')+'</div></td><td class="r num '+cls(p.ret)+'"><b>'+pct(p.ret)+'</b></td><td class="r num">'+(s.benchmarkOnly?'<span class="meta">—</span>':pct(p.benchRet))+'</td><td class="r num">'+(m>=5e-4?'-'+pabs(m):'0%')+'</td><td class="r num">'+(p.fills||0)+'번</td></tr>'};
  return '<table class="cmp"><tr><th>전략</th>'+th('ret','수익률')+'<th class="r">그냥 보유</th>'+th('mdd','최대 손실')+th('fills','거래')+'</tr>'+(LALL?R:R.slice(0,LTOP)).map(row).join('')+'</table>'+(R.length>LTOP?'<button type="button" class="ghost" id="lall" style="margin-top:8px">'+(LALL?'위 '+LTOP+'개만 보기':'나머지 '+(R.length-LTOP)+'개도 보기')+'</button>':'')}
function pace(){const S=DATA.strategies.filter(s=>s.paper&&!s.benchmarkOnly&&s.stage!=='retired');if(!S.length)return '';
  const days=m=>Math.max(0,...S.filter(s=>s.market===m&&s.timeframe==='1d').map(s=>(s.curve||[]).length));
  const idle=S.filter(s=>!(s.positions||[]).some(p=>p.sym!=='153130')).length;
  return '<div class="notice"><b>왜 숫자가 잘 안 바뀌나요?</b> 모의투자 시작 후 국내 '+days('krx')+'거래일 · 코인 '+days('crypto')+'일째입니다. 국내 일봉은 <b>다음 날 아침 8:40 무렵</b> 반영되고, ETF 추세 전략은 <b>매주 마지막 거래일에만</b> 판단합니다. 지금은 비교용을 뺀 가짜 돈 계좌 '+S.length+'개 중 <b>'+idle+'개가 현금·단기채권만</b> 들고 있습니다(하락장에서는 사지 않는 규칙). 모의 검증 통과에는 최소 20거래일과 <b>실제 조정(체결이 난 날) 12회 이상</b>이 필요합니다(주 1회 판단 전략은 보통 몇 달).</div>'}
// 2026-12-06 #F-021 ③: 계좌·전략 수는 이 한 곳에서만 세고, 화면의 모든 문장이 여기서 숫자를 가져간다(23·28·32가 따로 보이던 것).
function counts(){const S=DATA.strategies.filter(s=>s.paper&&s.stage!=='retired'&&!s.closed);const st=S.filter(s=>!s.benchmarkOnly&&!s.memberKey&&!s.legacyFamily);
  return {all:S.length,acc:st.length,strat:new Set(st.map(s=>s.ruleGroup||s.id)).size,grp:st.filter(s=>s.ruleGroup).length,fam:S.filter(s=>s.memberKey&&!s.benchmarkOnly).length,bench:S.filter(s=>s.benchmarkOnly).length}}
function countLine(){const c=counts(),old=DATA.strategies.filter(s=>s.legacyFamily&&s.paper&&!s.closed).length;return '가짜 돈 계좌 '+c.all+'개 = 전략 '+c.strat+'개'+(c.grp>1?'(배율만 다른 BTC 선물 계좌 '+c.grp+'개를 1개로 셈 — 계좌로는 '+c.acc+'개)':'')+' + 가족 장부 '+c.fam+'개 + 비교용 그냥 보유·적립 '+c.bench+'개'+(old?' + 옛 PC 봇 규칙 '+old+'개':'')}
// 2026-12-06 #F-021 ③: 화면에만 쓰는 말 바꾸기(서버 자료·id·텔레그램 글은 그대로). 알파벳 이름표(A.·E.…)를 떼고,
// "(A와 같은 …)"은 그 전략 이름으로, 빗썸 경보 단계 DANGER·WARNING과 '백테스트 미통과'는 쉬운 말로. 값만 바꾸고 키는 안 건드림.
let PLAIN=t=>t;
function plainData(d){if(!d||!Array.isArray(d.strategies))return d;const L={};
  d.strategies.forEach(s=>{const m=/^([A-Z])\. (.+)$/.exec(s.name||'');if(m){const b=m[2].replace(/\s*\(.*\)$/,'').replace(/ v\d+$/,'');if(!L[m[1]]||b.length<L[m[1]].length)L[m[1]]=b}});
  const ks=Object.keys(L).join('');const re=ks?new RegExp('(^|[\\s\'"‘“(\\[:·,/])(['+ks+'])\\. (?=[가-힣A-Za-z])','g'):null;
  PLAIN=t=>{if(typeof t!=='string')return t;if(ks)t=t.replace(new RegExp('\\((['+ks+'])와 같은','g'),(x,l)=>'('+L[l]+' 전략과 같은').replace(re,'$1');
    return t.replace(/백테스트 미통과/g,'과거 검증 못 넘음').replace(/\bDANGER\b/g,'위험').replace(/\bWARNING\b/g,'경고')};
  const w=v=>typeof v==='string'?PLAIN(v):Array.isArray(v)?v.map(w):v&&typeof v==='object'?Object.fromEntries(Object.entries(v).map(([k,x])=>[k,w(x)])):v;
  return w(d)}
// 2026-12-22: 맨 위 세 칸 — 지금 상태 · 오늘 바뀐 것 · 할 일. 판정은 서버(src/jobs/glance.js), 여기서는 '이 화면의 자료가 믿을 만큼 새것인가'만 더 본다.
// 30분 넘은 자료거나 서버에 못 닿으면 '할 일 없음'을 지우고 '확인하지 못했어요'로 바꾼다(열어 둔 화면이 옛 초록불을 계속 보이지 않게).
const GLANCE_OLD=30*60;
function glanceView(D,nowS,fails){const at=D.cachedAt||D.now||0,G=D.glance,old=nowS-at>=GLANCE_OLD;
  if(!G||old||fails>0)return {level:'unknown',state:'지금 상태를 확인하지 못했어요',stateLines:[at?'마지막으로 확인한 때: '+kst(at)+' (한국 시간)':'아직 받은 자료가 없어요'],changes:G&&!old?G.changes||[]:[],todo:'아직 알 수 없어요',todoLines:[fails>0?'서버에 닿지 않아요. 저절로 다시 해 봐요. 한참 이러면 서버를 봐야 해요':'화면 맨 아래 [새로고침]을 눌러 보세요'],notes:[]};
  return G}
// 2026-12-23 #F-030 6: 가족 계좌는 사람마다 따로(지금 얼마 · 산 것 · 다음). 두 사람을 더한 숫자는 안 쓴다. 글은 서버(src/jobs/family-view.js).
function famLinked(){return (DATA.familyNow||[]).filter(r=>r.linked)}
// 2026-12-24 (듀엣 시안 PR 39에서): 금액을 이름 바로 옆에, 산 것·까닭·다음을 그 사람 칸 안에. 보이던 글은 빼지 않는다.
function famGlance(){const R=famLinked();if(!R.length)return '';
  const same=R.every(r=>r.why===R[0].why); // 까닭이 같으면 예전처럼 아래 한 줄로(두 번 되풀이하지 않게)
  const one=r=>{const cash=r.equity-r.held.reduce((a,h)=>a+h.value,0),s=(DATA.strategies||[]).find(x=>x.id===r.id),o=r.order;
    const when=o?esc(o.dayText)+' 아침 값으로'+(o.waiting?' <span class="meta">시세 기다리는 중</span>':''):'다음 거래일 아침에';
    return '<div class="fg"><div class="fh"><b>'+esc(r.label)+'</b><span class="meta">가짜 돈 '+esc(r.budgetText)+'으로 시작 · '+(r.diff?'<span class="num '+cls(r.diff)+'">'+(r.diff>0?'+':'−')+won(Math.abs(r.diff))+'</span>':'그대로')+'</span></div>'
      +(s?wonChart(s.curve,r.budget):'')
      +'<p><b>산 것</b> '+(r.held.length?r.held.map(h=>esc(h.name)+' '+h.qty+'주 <span class="num">'+won(h.value)+'</span>').join('<br>')+'<br><span class="meta">남은 현금 <span class="num">'+won(cash)+'</span></span>':esc(r.bought))+'</p>'
      +(r.why&&!same?'<p><b>왜</b> '+esc(r.why)+'</p>':'')
      +(r.next?'<p><b>예정</b> '+((r.orders||[]).length?when+'<br>'+r.orders.map(esc).join('<br>')+(o&&o.waiting?'<br><span class="meta">그날 시세가 들어오면 산 것으로 기록돼요(보통 다음 날 아침)</span>':''):esc(r.next))+'</p>':'')+(r.note?'<p class="meta">'+esc(r.note)+'</p>':'')+'</div>'};
  const re=R.map(r=>r.rebalance).find(Boolean),plan=re?(re.waiting?'다음에 살 것·팔 것은 '+esc(re.decideText)+' 시세로 정해요':'다음에 살 것·팔 것을 정하는 날은 '+esc(re.decideText)+'이고, 바꿀 것이 있으면 '+esc(re.tradeText)+' 아침 값으로 사고팔아요'):'';
  return '<div class="g"><div class="q">가족 계좌</div>'+(R.some(r=>{const s=(DATA.strategies||[]).find(x=>x.id===r.id);return s&&(s.curve||[]).length>1})?'<div class="wl"><span><i></i>내 계좌</span><span><i class="b"></i>같은 돈으로 KODEX 200TR만 샀다면</span><span><i class="s"></i>시작한 돈</span></div>':'')+'<div class="fgs">'+R.map(one).join('')+'</div>'+(same&&R[0].why?'<div class="reason" style="margin-top:6px">'+esc(R[0].why)+'</div>':'')+(plan?'<div class="reason">'+plan+'</div>':'')+'</div>'}
// 2026-12-25 #F-046 2: 맨 위 큰 숫자 — 가상 돈(사람마다 지금 얼마·수익률) | 진짜 돈. 두 사람을 더하지 않고, 진짜 돈 수익률은 넣기 전에는 지어내지 않는다.
function moneyTop(){const R=DATA.familyNow||[],n=(DATA.decision||{}).nearest,ok=DATA.decision&&DATA.decision.verdict==='ready';if(!R.length)return '';
  const last=Math.max(0,...R.map(r=>(((DATA.strategies||[]).find(s=>s.id===r.id)||{}).paper||{}).lastT||0));
  const old=last?Math.floor(((DATA.now||0)-last)/86400):0;
  return '<div class="money"><div><div class="mh">가상 돈 <span class="meta">'+(last?dayK(last)+' 장 마감 값':'첫 거래일을 기다려요')+'</span>'+(last&&old>=6?' <span style="color:var(--warn,#A35B00)">'+old+'일 전 값이에요</span>':'')+'</div><div class="mrows"><span class="k"></span><span class="k">지금 얼마</span><span class="k">수익률</span>'
    +R.map(r=>'<span class="who">'+esc(r.label)+'</span><span class="amt num">'+won(r.equity)+'</span><span class="rt num '+(rate(r.equity,r.budget)==='0%'?'':cls(r.diff))+'">'+rate(r.equity,r.budget)+'</span>').join('')+'</div></div>'
    +'<div class="real"><div class="mh">진짜 돈</div><div class="mrows" style="grid-template-columns:auto auto"><span class="k">지금 얼마</span><span class="k">수익률</span><span class="amt num">0원</span><span class="rt none">아직 없음</span></div><div class="meta">아직 안 넣었어요'+(ok?'. 넣어도 되는 기준을 넘은 전략이 나왔어요':n&&n.total?'. 넣어도 되는 조건 '+n.total+'개 중 '+n.passed+'개 통과':'')+'</div></div></div>'}
// 사고판 기록(가족 계좌만). 날짜 = 그 값으로 사고판 거래일.
function tradeCard(){const F=famLinked(),T=(DATA.familyToday||{}).recent||{};if(!F.length)return '';
  const L=F.flatMap(r=>(T[r.id]||[]).map(f=>({...f,who:r.label}))).sort((a,b)=>b.t-a.t),o=F.map(r=>r.order).find(Boolean);
  const row=f=>'<tr><td class="num">'+dayK(f.t)+'</td><td style="white-space:nowrap">'+esc(f.who)+'</td><td><span class="side '+(f.side==='BUY'?'buy':'sell')+'">'+(f.side==='BUY'?'샀음':'팔았음')+'</span> '+esc(f.name)+' '+f.qty+'주</td><td class="r num">'+won(f.price*f.qty)+(f.side==='SELL'&&f.pnl!=null?'<div class="num '+cls(f.pnl)+'">'+(f.pnl>0?'+':f.pnl<0?'−':'')+won(Math.abs(f.pnl))+'</div>':'')+'</td></tr>',tb=a=>'<table class="tight"><tr><th>날짜</th><th>누구</th><th>무엇을</th><th class="r">금액</th></tr>'+a.map(row).join('')+'</table>';
  return '<div class="card"><div class="name">사고판 기록</div>'+(L.length?tb(L.slice(0,6))+(L.length>6?'<details data-k="trades"><summary class="meta" style="cursor:pointer">그 전 '+(L.length-6)+'건</summary>'+tb(L.slice(6))+'</details>':''):'<div class="reason">아직 없어요.'+(o?' 첫 기록은 '+esc(o.dayText)+' 아침 값으로 들어와요.':'')+'</div>')+'</div>'}
function newsLine(){const n=DATA.news;if(!n)return [];const k=n.at?kst(n.at):'';return [n.at?'뉴스 제목은 '+(+k.slice(5,7))+'월 '+(+k.slice(8,10))+'일 '+k.slice(11)+'에 받았어요(지금은 '+n.everyH+'시간마다)'+(n.failing?'. 그 뒤로는 못 받아 저절로 다시 받아요':''):'뉴스 제목은 아직 못 받았어요(저절로 다시 받아요)']}
function learnCard(){const L=DATA.learn||[];return L.length?'<details data-k="learn" class="fold"><summary>어떻게 배우나 <span class="meta">— 규칙을 시험해 통과한 것만 써요</span></summary><ul style="margin:0 0 12px 18px;padding:0">'+L.map(x=>'<li class="reason" style="margin:4px 0">'+esc(x)+'</li>').join('')+'</ul></details>':''}
function glanceCard(){const G=glanceView(DATA,Date.now()/1000,FAILS);
  const bad=G.level==='act',warnS=G.level==='watch'||G.level==='wait'||G.level==='unknown'||(G.level==='look'&&(G.stateLines||[]).length),li=(L,c)=>(L||[]).length?'<ul>'+L.map(x=>'<li'+(c?' class="s"':'')+'>'+esc(x)+'</li>').join('')+'</ul>':'';
  const row=(q,c,a,body)=>'<div class="g"><div class="q">'+q+'</div>'+(a?'<div class="a '+c+'"><i aria-hidden="true"></i>'+esc(a)+'</div>':'')+body+'</div>';
  const todo=row('할 일',bad?'bad':G.level==='ok'?'ok':'warn',G.todo,li(G.todoLines,G.level==='ok'||G.level==='watch')),first=['act','look','unknown'].includes(G.level); // 고칠 것·볼 것이 있을 때만 할 일이 앞으로
  return '<section class="card glance" id="glance" data-level="'+esc(G.level)+'" aria-label="한눈에 보기">'
    +moneyTop()+'<div class="trio">'+row('지금 상태',bad?'bad':warnS?'warn':'ok',G.state,li(G.stateLines)+li(['가짜 돈으로만 연습하는 중이에요. 실제 돈은 들어가 있지 않아요'].concat(newsLine(),G.notes||[]),1))
    +(first?todo:'')+row('오늘 바뀐 것','','',li((G.changes||[]).length?G.changes:['아직 확인하지 못했어요']))+(first?'':todo)+'</div>'
    +famGlance()+'</section>'}
// 2026-12-05 #F-021: 맨 위에 지금 상태를 사람 말 세 줄로 + '실제 돈' 자리 + 옛 주식봇(PC)이 어디로 갔는지.
function statusCard(){const D=DATA.decision,M=((DATA.members||{}).members)||[],F=famSig();const L=[];
  const fam=M.map(m=>({m,s:famBook(m)})).filter(x=>x.s&&x.s.paper);const names=M.map(m=>esc(m.label)+' '+Math.round(m.budgetKrw/10000)+'만').join('·');
  const FL=famLinked();if(FL.length)L.push('<b>가족 가상 계좌</b>: '+FL.map(r=>esc(r.label)+' '+won(r.equity)+' ('+esc(r.bought)+')').join(' · ')+'. '+[...new Set(FL.map(r=>esc(r.why)))].filter(Boolean).join(' / ')+'. (자세히는 [가족] 탭)');
  else if(fam.length&&fam.every(x=>!x.s.paper.fills&&!(x.s.positions||[]).length)){
    const why=x=>{const b=(x.checks||[]).filter(c=>!c.ok);return b.length?esc(x.name.replace('KODEX ',''))+' — '+b.map(c=>esc((FBAD[c.key]||pct)(c.value))).join(', '):''};
    const ws=F?F.syms.map(why).filter(Boolean):[];
    L.push('<b>가족 가상 계좌('+names+' 원)가 그대로인 까닭</b>: 가족 규칙은 사는 조건 5개(최근 오름세·덜 흔들림 등)가 모두 맞는 날에만 사는데, 아직 그런 날이 없어 한 번도 산 적이 없어요.'+(ws.length?' '+esc(famWhen(F))+' 안 맞는 조건: '+ws.join(' / ')+'.':'')+' (자세히는 [가족] 탭)')}
  else if(fam.length)L.push('<b>가족 가상 계좌</b>: '+fam.map(x=>esc(x.m.label)+' '+won(x.s.paper.equity)+' <span class="num '+cls(x.s.paper.ret)+'">'+pct(x.s.paper.ret)+'</span>').join(' · ')+' (정해진 가족 규칙대로 사고팔아요).');
  const CN=counts(),nRun=CN.strat,nGrp=CN.grp;
  if(D){const n=D.nearest;L.push('<b>실제 돈을 넣어도 된다고 판정된 전략: '+(D.passedCount||0)+'개</b> ('+nRun+'개 전략을 가짜 돈으로 시험 중'+(nGrp>1?' — 배율만 다른 BTC 선물 계좌 '+nGrp+'개는 1개로 셈':'')+').'+(n?' 가장 가까운 후보는 '+esc(n.name.replace(/\s*\(.*\)$/,''))+' — 미리 정한 기준 '+n.total+'개 중 '+n.passed+'개 통과, 실제로 사고판 날은 12번이 필요한데 지금 '+(n.rebalances||0)+'번.':'')+' 다음 판정은 '+esc(D.nextCheckText)+' 아침'+(D.earliestText?', 빨라도 '+esc(D.earliestText)+'쯤':'')+'.'+(D.earliestNote?' '+esc(D.earliestNote):''))}
  L.push('<b>그동안 매일 하는 일</b>: 10분마다 시세·뉴스를 모으고, 가짜 돈 계좌들이 하루 한 번(국내는 다음 날 아침 8:40쯤, 코인은 매일) 각자 규칙대로 사고팔고, 6시간마다 기준을 다시 재요. 월요일 아침 8:40엔 결론을 텔레그램으로 보내고, 일요일 새벽엔 새 후보 전략을 과거 자료로 검증해요.');
  const one=D&&D.verdict==='ready'?'기준을 넘은 전략이 나왔어요. 아직은 모두 가짜 돈이에요.':'한 줄로: 지금은 모두 가짜 돈이고, 실제 돈을 넣을 단계는 아직 아니에요.';
  return '<details data-k="status" class="fold"><summary>지금 상태 자세히 <span class="meta">— 왜 그대로인지 · 무엇을 기다리는지 · 낱말 풀이</span></summary><div class="reason" style="font-weight:700;margin:8px 0 4px">'+one+'</div><ul style="margin:0 0 0 18px;padding:0">'+L.map(x=>'<li class="reason" style="margin:4px 0">'+x+'</li>').join('')+'</ul><div style="padding-bottom:12px">'+glossary()+'</div></details>'}
function glossary(){const G=[['가짜 돈(모의)','실제 돈 없이 장부에만 적으며 사고파는 연습'],['ETF·KODEX·TR','여러 주식을 한 묶음으로 사고파는 상품 · KODEX는 상품 회사 이름 · TR은 배당을 다시 넣어 굴린다는 뜻'],['과거 검증(백테스트)','옛 시세에 규칙을 대 보고 결과를 재 보는 것'],['체결·거래','가짜 주문이 실제로 사고팔린 것(한 번 = 한 주문)'],['낙폭','가장 높았던 때보다 얼마나 내려갔는지'],['선물·레버리지(배)','값이 오르거나 내리는 쪽에 걸 수 있는 계약 · 2배면 오르내림이 두 배로(잃는 것도 두 배)'],['%p','퍼센트끼리의 차이(10%와 15%는 5%p)'],['샤프','흔들림에 비해 얼마나 꾸준히 벌었는지(클수록 좋음)'],['김프','국내 거래소 코인값이 해외보다 비싼 정도'],['장부','가짜 돈 계좌 하나(전략마다 1,000만 원씩 따로)'],['기준선','비교하려고 규칙 없이 그냥 사서 들고 있는 계좌'],['모의 검증·운영 점검','과거 검증을 넘은 전략이 가짜 돈으로 실제 시장에서도 똑같이 움직이는지 보는 단계'],['증거금·청산','선물에서 맡겨 두는 돈 · 값이 반대로 크게 움직이면 그 돈을 모두 잃고 강제로 끝나는 것'],['펀딩비','선물을 들고 있는 동안 8시간마다 주고받는 작은 수수료'],['미결제약정','아직 정리되지 않은 선물 계약의 총액(시장에 걸린 판돈 크기)']];
  return '<details data-k="gloss" style="margin-top:8px"><summary style="cursor:pointer;font-weight:700">📖 낱말 풀이 — 모르는 말이 나오면 여기를 눌러 보세요</summary>'+G.map(g=>'<div class="meta"><b>'+g[0]+'</b>: '+g[1]+'</div>').join('')+'</details>'}
// 2026-12-06 #F-021 ③: 두 물음의 답은 한 줄로 늘 보이게, 나머지는 '자세히' 안으로(첫 화면 줄이기).
function realMoneyCard(){const ok=DATA.decision&&DATA.decision.verdict==='ready';
  return '<div class="card faq"><div class="name">실제 돈은 어디서 켜나요?</div>'+
  '<div class="reason"><b>지금: 꺼져 있어요.</b> 이 연구실에는 증권사·거래소로 주문을 보내는 기능이 아예 없어요(가짜 돈만). 미리 정한 기준을 모두 넘은 전략이 나와야 켤 수 있어요'+(ok?' — <b>지금 그 단계예요.</b>':' — 지금은 0개.')+'</div>'+(DATA.realProgress?'<div class="reason"><b>지금 어디까지:</b> '+esc(DATA.realProgress)+'</div>':'')+
  '<details data-k="realmoney"><summary class="meta" style="cursor:pointer">자세히: 켜지는 조건 · 그때 하는 일 · 처음 금액</summary>'+
  '<div class="reason"><b>켜지는 조건</b>: 가짜 돈 계좌가 미리 정한 기준(처음 보는 자료에서 12번 이상 사고팔기, 같은 비율로 그냥 들고 있는 것보다 나음, 손실 한도 안 등)을 모두 넘어야 해요. 그러면 아래 결론이 "연결해도 되는 단계"로 바뀌어요.</div>'+
  '<div class="reason"><b>그때 하는 일</b>: 본인이 실거래용 계좌를 열고 입금하는 것이 곧 시작 신호예요(따로 묻지 않아요). 그 뒤 주문 기능을 만들어 처음 2주는 주문서만 기록하고, 아주 적은 돈부터 시작해요. 지금은 켤 단추가 없어요.</div>'+
  '<div class="reason"><b>처음 금액</b>: 통과한 전략 하나당 국내 3만 원·코인 2만 원부터예요([가족] 탭 성향의 투자 상한 안에서). 공격형 슬롯·선물 시뮬레이션·AI 단독 같은 연구용 계좌는 실제 돈 대상이 아니에요(가짜 돈으로만 시험).</div></details></div>'}
function oldBotCard(){return '<details data-k="oldbot" class="fold"><summary>예전 주식봇(PC 화면)은요?</summary><div style="padding:8px 0 12px"><div class="reason"><b>사이트</b>: 이 연구실로 합쳐졌어요. PC 프로그램은 없앤 게 아니라 <b>PC에 꺼 둔 채 보관</b> 중이고, 옛 클라우드 화면은 11월 23일부터 새 자료가 없어요. 그 화면의 <b>계좌 카드</b>와 <b>"왜 안 샀는지"</b>는 <a href="#" data-go="family">[가족] 탭</a>으로 옮겼어요.</div><div class="reason"><b>지금 모으는 것</b>: 코인 시세 1시간마다 · 국내 ETF 시세 하루 한 번(장 마감 뒤) · 뉴스 제목 1시간마다(장 서는 날 8~16시, 그 밖 3시간마다) · 공시·뉴스레터·세계 지표 12시간마다 → AI가 6시간마다 읽고 판단해요.</div><div class="reason"><b>없는 것</b>: 국내 장중 실시간 시세(무료 공식 자료가 없고, 지금 전략은 하루 한 번 값으로 정해요)와 실제 주문(가짜 돈 시험 단계라 일부러 안 만들었어요).</div></div></details>'}
function conclusionCard(){const D=DATA.decision;if(!D)return '<div class="card" style="border:2px solid var(--brand)"><div class="name" style="font-size:17px">결론을 계산하는 중이에요.</div><div class="meta">6시간 안에 첫 자동 결정이 나와요. 실제 돈은 연결되어 있지 않아요.</div></div>';
  const ok=D.verdict==='ready';
  let h='<div class="card" style="border:2px solid '+(ok?'var(--ok)':'var(--brand)')+'"><div class="meta">AI 연구실의 결론 · '+kst(D.at)+' 계산(6시간마다 다시 계산해요)</div><div class="name" style="font-size:19px;margin:4px 0 8px">'+esc(D.headline)+'</div>';
  if(!ok&&D.earliestText)h+='<div class="meta">빨라도 '+esc(D.earliestText)+'쯤</div>';
  // 2026-12-06 #F-021 ③: 까닭 목록·연결 문구·두 장부 줄은 위 '지금 상태'와 겹쳐서 '자세히' 안으로.
  h+='<details data-k="concl" style="margin-top:8px"><summary class="meta" style="cursor:pointer">자세히: 왜 이렇게 판단했나 · 미리 정한 기준과 숫자</summary>';
  h+='<ul style="margin:8px 0 8px 18px;padding:0">'+D.reasons.map(r=>'<li class="reason">'+esc(r)+'</li>').join('')+'</ul>';
  h+='<div class="notice" style="font-weight:700">'+esc(D.connect.text)+'</div>';
  h+=booksRow(D);
  h+='<div class="meta">※ '+esc(D.disclaimer)+' 지금은 가상 돈으로만 시험 중이에요.</div>';
  h+='<h3>자동 결정 기준 (결과를 보기 전에 고정)</h3><ul class="checks">'+D.criteria.map(c=>'<li>· '+esc(c)+'</li>').join('')+'</ul><div class="meta">'+esc(D.leveragePolicy)+'</div>';
  if(D.selected.length)h+='<h3>선발된 전략</h3>'+D.selected.map(x=>'<div class="reason"><b>'+esc(x.name)+'</b> · 시작 금액 '+won(x.startKrw)+' · '+x.leverage+'배 (낙폭 한도로 계산한 허용치 '+x.leverageCalc+'배, 원칙상 1배) — '+esc(x.why)+'</div>').join('');
  h+='<h3>후보별 기준 통과 현황</h3><div class="meta">거래가 한 번도 없는 계좌는 "모의 수익이 기준 이상"·"최대 낙폭이 한도 안" 두 칸이 저절로 맞아요(실력과는 상관없음). 수명주기 단계(1·2·3단계)는 과거 검증을 넘었는지로 나뉘고, 이 6개는 실제 돈 판정용이라 따로예요.</div>'+(D.candidates.length?D.candidates.map(c=>'<div style="margin:6px 0"><b style="font-size:13px">'+esc(c.name)+'</b> <span class="meta">기준 '+c.total+'개 중 '+c.passed+'개 통과</span><ul class="checks">'+c.checks.map(k=>'<li><span class="ck '+(k.ok?'ok':'no')+'">'+(k.ok?'✓':'✗')+'</span>'+esc(k.text)+'</li>').join('')+'</ul></div>').join(''):'<div class="empty">후보 없음</div>');
  if(D.excluded.length)h+='<h3>선발 대상이 아닌 장부</h3><div class="meta">'+D.excluded.map(x=>esc(x.name)+' ('+esc(x.why)+')').join(' · ')+'</div>';
  const L=DATA.decisionLog||[];h+='<h3>자동 결정 기록</h3>'+(L.length?L.map(c=>'<div class="reason">'+kst(c.t)+' · '+esc(c.text)+'</div>').join(''):'<div class="empty">아직 바뀐 결정이 없어요(선발 0개 유지).</div>');
  h+='</details>';
  h+='<div class="meta" style="margin-top:10px">궁금한 점은 물어보세요 (읽기 전용 · 아무것도 바뀌지 않아요)</div>'+askBox('top');
  return h+'</div>'}
function bookLine(b){if(!b)return'-';if(b.selected&&b.selected.length)return '뽑힌 전략: '+b.selected.map(x=>esc(x.name.replace(/\s*\(.*\)$/,''))+' · '+(x.ownLeverage?'배수는 장부가 스스로 조절':x.leverage+'배')+(x.simOnly?' (시뮬레이션, 연결 대상 아님)':'')).join(', ');
  const n=b.nearest;const ns=n&&DATA.strategies.find(s=>s.id===n.id),np=ns&&ns.paper;return '기준을 넘은 전략 '+b.passedCount+'개'+(n?' · 가장 가까운 후보: '+esc(n.name.replace(/\s*\(.*\)$/,''))+' ('+n.passed+'/'+n.total+' 통과, 가짜 돈 모의 수익 '+pct(n.paperRet)+(np?' · '+RUNDAYS(np)+'일째 · 거래 '+(np.fills||0)+'번':'')+')':'')}
function booksRow(D){const B=D.books;if(!B)return'';const rec=(D.recommend||{}).book;
  return '<div class="books"><div class="bk'+(rec==='safe'?' rec':'')+'"><div class="t">🛡️ 안전 장부 · 1배만'+(rec==='safe'?' · 지금 따르는 쪽':'')+'</div><div class="v">'+bookLine(B.safe)+'</div></div><div class="bk'+(rec==='growth'?' rec':'')+'"><div class="t">🚀 공격 장부 · 배수 자동 조절'+(rec==='growth'?' · 함께 써도 되는 단계':'')+'</div><div class="v">'+bookLine(B.growth)+'</div></div></div><div class="meta">두 장부 모두 가상 돈으로 계속 굴리고, 어느 쪽을 권할지는 숫자로 자동 선택해요. 기준 v'+(D.criteriaVersion||'-')+' · <a href="#" data-go="rules" style="color:var(--brand)">기준 보기</a></div>'}
const QS=['왜 지금 안 사?','최근에 뭘 왜 샀어?','기준이 뭐야?','레버리지 왜 1배야?','공격 장부는 뭐야?','AI는 뭘 보고 판단해?','기준이 바뀌면 어떻게 돼?'];
let CHAT=[];try{CHAT=JSON.parse(sessionStorage.getItem('fip:chat')||'[]')}catch(e){}
function askBox(id){return '<form class="ask" data-ask="'+id+'"><input type="text" maxlength="300" placeholder="예: 왜 지금 안 사?" aria-label="연구실에게 질문" autocomplete="off"><button class="pri" type="submit">묻기</button></form>'+(id==='top'?'<div class="qchips">'+QS.slice(0,3).map(q=>'<button type="button" data-q="'+esc(q)+'">'+esc(q)+'</button>').join('')+'</div><div class="chat" data-chat="top">'+chatHtml(1)+'</div>':'')}
function chatHtml(lastN){const L=lastN?CHAT.slice(-lastN*2):CHAT;return L.map(m=>'<div class="msg '+m.r+'">'+esc(m.t)+(m.r==='a'&&m.s?'<div class="meta">'+(m.s==='ai'?'AI 답변'+(m.m?' · '+esc(m.m):''):'기록으로 만든 답변(AI 없이)')+'</div>':'')+'</div>').join('')}
let ASKING=false;
async function doAsk(q){q=String(q||'').trim();if(q.length<2||ASKING)return;ASKING=true;CHAT.push({r:'q',t:q});CHAT.push({r:'a',t:'답을 만드는 중이에요…'});paintChat();
  try{const r=await postJson('/api/ask',{q});CHAT[CHAT.length-1]={r:'a',t:PLAIN(r.answer),s:r.source,m:r.model}}catch(e){CHAT[CHAT.length-1]={r:'a',t:'답하지 못했어요: '+e.message}}
  ASKING=false;CHAT=CHAT.slice(-40);try{sessionStorage.setItem('fip:chat',JSON.stringify(CHAT))}catch(e){}paintChat()}
function paintChat(){document.querySelectorAll('[data-chat]').forEach(el=>{el.innerHTML=chatHtml(el.dataset.chat==='top'?1:0)})}
function wireAsk(root){root.querySelectorAll('form[data-ask]').forEach(f=>f.addEventListener('submit',e=>{e.preventDefault();const i=f.querySelector('input');const q=i.value;i.value='';doAsk(q)}));
  root.querySelectorAll('[data-q]').forEach(b=>b.addEventListener('click',()=>doAsk(b.dataset.q)));
  root.querySelectorAll('[data-go]').forEach(a=>a.addEventListener('click',e=>{e.preventDefault();TAB=a.dataset.go;render();window.scrollTo(0,0)}))}
function viewRules(){const C=DATA.criteria;if(!C)return '<div class="card"><div class="empty">기준을 불러오는 중이에요.</div></div>';const D=DATA.decision;
  let h='<div class="card" style="border:2px solid var(--brand)"><h3 style="margin-top:0">연구실에게 물어보기</h3><div class="notice">연구실이 저장해 둔 기록(결론·기준·가족 설정·AI 점수)만으로 답해요. <b>읽기 전용</b>이라 무엇을 물어도 설정이나 장부가 바뀌지 않아요. 투자 조언은 하지 않아요.'+(DATA.ask&&DATA.ask.ai?'':' (지금은 AI가 꺼져 있어 기록으로 만든 답만 나와요.)')+'</div>'+askBox('full')+'<div class="qchips">'+QS.map(q=>'<button type="button" data-q="'+esc(q)+'">'+esc(q)+'</button>').join('')+'</div><div class="chat" data-chat="full">'+chatHtml(0)+'</div></div>';
  h+='<div class="card"><h3 style="margin-top:0">지금 적용 중인 기준 · v'+C.version+'</h3><!-- 지문 '+esc(C.hash)+' --><div class="notice">목표: '+esc(C.goal)+(D&&D.criteriaVersion?' · 마지막 결정('+kst(D.at)+')은 기준 v'+D.criteriaVersion+'로 내렸어요.':'')+'</div>';
  for(const s of C.plain)h+='<h3>'+esc(s.title)+'</h3><ul class="checks">'+s.lines.map(l=>'<li>· '+esc(l)+(l.indexOf('÷')>=0&&l.indexOf('배수')>=0?'<div class="meta">쉽게 말해: 예전에 크게 잃어 본 전략일수록, 요즘 값이 많이 흔들릴수록 배수가 작아져요. 두 계산 중 더 조심스러운(작은) 쪽을 써요. 예) 잃어도 되는 폭 20%, 지금까지 가장 크게 잃은 폭 10%면 20 ÷ (1.5 × 10) ≈ 1.3배.</div>':'')+'</li>').join('')+'</ul>';
  h+='</div><div class="card"><h3 style="margin-top:0">기준 변경 이력</h3>'+C.history.slice().reverse().map(x=>'<div class="reason" style="margin:6px 0"><b>v'+x.version+'</b> · '+esc(x.date)+' — '+esc(x.text)+'</div>').join('');
  h+='<h3>자동으로 감지한 변경 (값이 달라진 때)</h3>'+(C.log&&C.log.length?C.log.map(x=>'<div class="reason" style="margin:6px 0">'+kst(x.t)+' · '+esc(x.text)+'</div>').join(''):'<div class="empty">아직 기록이 없어요. 다음 전체 평가(6시간 안) 때 첫 기록이 생겨요.</div>');
  const L=DATA.decisionLog||[];h+='<h3>자동 결정 기록 (전략을 넣고 뺀 때)</h3>'+(L.length?L.map(c=>'<div class="reason">'+kst(c.t)+' · '+esc(c.text)+'</div>').join(''):'<div class="empty">아직 바뀐 결정이 없어요.</div>');
  return h+'</div>'}
// ---- 2026-11-27 #F-016: 가족 장부 사람별 카드(PC 봇 계좌 화면에서 옮김) + 마지막 종가 기준 판단 근거 ----
const FCK={above60:v=>'60일 평균보다 '+pct(v),trend:v=>'20일 평균이 60일 평균보다 '+pct(v),mom:v=>'60일 '+pct(v),vol:v=>'하루 평균 '+pabs(v,2)+' 움직임',jump:v=>'전날보다 '+pct(v)};
const FBAD={mom:v=>'60일 수익률 '+pct(v)+'(+2.5% 넘어야)',vol:v=>'변동성 '+pabs(v,2)+'(3.5% 이하여야)',above60:v=>'60일 평균보다 '+pct(v),trend:v=>'20일 평균이 60일 평균 아래',jump:v=>'전날 '+pct(v)+'(±6% 안이어야)'};
function famBad(x,max){const o=['mom','vol','above60','trend','jump'];const b=(x.checks||[]).filter(c=>!c.ok).sort((a,c)=>o.indexOf(a.key)-o.indexOf(c.key));return b.slice(0,max).map(c=>(FBAD[c.key]||pct)(c.value)).join(' · ')+(b.length>max?' 외 '+(b.length-max)+'개(전부는 [가족] 탭 「사는 조건 하나씩 보기」)':'')}
const manw=n=>n==null?'-':n>=10000?(Math.round(n/1000)/10).toLocaleString('ko-KR')+'만 원':Math.round(n).toLocaleString('ko-KR')+'원';
function famSig(){const F=DATA.familyToday;return F&&Array.isArray(F.syms)&&F.syms.length?F:null}
function famVerdict(x,held,top,room){if(!x.checks||!x.checks.length)return ['판단할 자료 부족',''];
  if(held)return x.sig==='SELL'?['파는 조건 — 다음 거래일 시가에 팖','sell']:['계속 보유(더 사지는 않음)',''];
  if(x.sig==='BUY')return room!=null&&room<=0.02?['사는 조건 맞음 — 투자 상한이 차서 안 삼','']:top?['사는 조건 맞음 — 다음 거래일 시가에 삼','buy']:['사는 조건 맞음 — 같은 날엔 점수 높은 한 종목만 사서 이번엔 안 삼',''];
  if(x.sig==='WAIT')return ['오늘은 보류(전날 ±6% 넘게 움직임)',''];
  return ['안 삼 — '+famBad(x,2),'']}
function famTop(F,held){const b=F.syms.filter(x=>x.sig==='BUY'&&!(held&&held.has(x.sym))).sort((a,c)=>c.score-a.score);return b.length?b[0].sym:null}
function famWhen(F){const t=F.syms.map(x=>x.t).filter(Boolean);return t.length?day(Math.max.apply(null,t)).slice(5)+' 종가 기준':'종가 기준'}
function famBook(m){return DATA.strategies.find(s=>s.id===m.bookId)}
function famCard(m,F){const s=famBook(m),p=s&&s.paper;let h='<div class="card famc"><div class="row"><div class="grow"><div class="name">'+esc(m.label)+' 장부</div><div class="meta">가상 돈 · 실제 주문 없음</div></div>';
  if(!p)return h+'</div><div class="empty">새 장부가 다음 거래일부터 시작해요.</div></div>';
  const inv=p.equity>0?Math.max(0,Math.min(1,(p.equity-p.cash)/p.equity)):0,cap=s.risk&&s.risk.minCash!=null?1-s.risk.minCash:null;
  h+='<div style="text-align:right"><div class="big num">'+won(p.equity)+'</div><div class="num '+cls(p.ret)+'" style="font-weight:700">'+pct(p.ret)+' ('+(p.equity-p.initial>=0?'+':'')+Math.round(p.equity-p.initial).toLocaleString('ko-KR')+'원)</div></div></div>';
  if(p.halted)h+='<div class="notice">⛔ 위험중단: '+esc(p.haltReason||'고점 대비 손실 한도')+' — 20거래일 쉬고 처음부터 다시 시작해요.</div>';
  h+='<div class="capbar" aria-label="투자 비율 '+pabs(inv,0)+', 상한 '+pabs(cap,0)+'"><div class="bar"><span style="width:'+(inv*100).toFixed(1)+'%"></span></div>'+(cap!=null?'<i class="cap" style="left:'+(cap*100).toFixed(1)+'%"></i>':'')+'</div>';
  h+='<div class="meta" style="margin-top:4px">투자 비율 <b>'+pabs(inv,0)+'</b>'+(cap!=null?' · 상한 '+pabs(cap,0)+'(나머지는 늘 현금)':'')+'</div>';
  h+='<div class="stats"><div><div class="k">원금</div><div class="v num">'+manw(p.initial)+'</div></div><div><div class="k">현금</div><div class="v num">'+manw(p.cash)+'</div></div><div><div class="k">보유</div><div class="v num">'+(s.positions||[]).length+'종목</div></div><div><div class="k">가상 거래</div><div class="v num">'+(p.fills||0)+'번</div></div></div>';
  h+='<div class="meta" style="margin-top:6px">같은 기간('+day(p.startT)+'부터) KODEX 200TR을 그냥 들고 있었으면 <b class="'+cls(p.benchRet)+'">'+pct(p.benchRet)+'</b></div>';
  if((s.positions||[]).length)h+='<h3>보유</h3><table>'+s.positions.map(x=>'<tr><td>'+esc(x.name)+'</td><td class="r num">'+won(x.value)+'</td><td class="r num">'+pabs(x.weight,0)+'</td><td class="r num '+cls(x.pnlPct)+'">'+pct(x.pnlPct)+'</td></tr>').join('')+'</table>';
  const held=new Set((s.positions||[]).map(x=>x.sym));
  const N=famLinked().find(r=>r.id===s.id);
  if(N){h+='<h3>따르는 전략</h3><div class="reason"><b>'+esc(N.follow.name||'없음 — 현금으로 기다림')+'</b>'+(N.follow.plain?' — '+esc(N.follow.plain):'')+'</div><div class="reason"><b>왜</b> '+esc(N.why)+'</div>'+(N.next?'<div class="reason"><b>다음</b> '+esc(N.next)+'</div>':'')+(N.follow.sinceText?'<div class="meta">'+esc(N.follow.sinceText)+'부터 따라요 · 단기채권 몫은 사지 않고 현금으로 둬요</div>':'')}
  else if(F){const top=famTop(F,held),room=cap!=null?Math.min(s.risk.maxPositionWeight??1,cap-inv):null;h+='<h3>최근 판단 <span class="s">'+esc(famWhen(F))+'</span></h3>'+F.syms.map(x=>{const v=famVerdict(x,held.has(x.sym),x.sym===top&&!p.halted,room);return '<div class="reason"><b>'+esc(x.name)+'</b> — <span class="'+v[1]+'">'+esc(p.halted&&!held.has(x.sym)?'위험중단 중이라 안 삼':v[0])+'</span></div>'}).join('')}
  if((s.pending||[]).length)h+='<h3>다음 거래일 시가 주문(가상)</h3>'+s.pending.map(o=>'<div class="reason"><span class="side '+(o.side==='BUY'?'buy':'sell')+'">'+(o.side==='BUY'?'삼':'팖')+'</span> '+esc(((s.universe||[]).find(u=>u.sym===o.sym)||{}).name||o.sym)+' '+esc(N?String(o.reason||'').replace(/^[^:]{2,30}: /,''):o.reason||'')+'</div>').join('');
  const rec=(F&&F.recent&&F.recent[s.id])||s.recent||[];const buyNow=!!(F&&!p.halted&&F.syms.some(x=>x.sig==='BUY'&&!held.has(x.sym)));
  h+='<h3>최근 가상 주문</h3>'+(rec.length?'<table>'+rec.slice(0,5).map(f=>'<tr><td class="meta num" style="width:84px">'+day(f.t).slice(5)+'</td><td><span class="side '+(f.side==='BUY'?'buy':'sell')+'">'+(f.side==='BUY'?'삼':'팖')+'</span> '+esc(f.name)+'</td><td class="r num">'+won(f.price*f.qty)+'</td></tr>').join('')+'</table>':'<div class="empty">'+(!p.fills&&!(s.pending||[]).length&&!buyNow?N?'아직 없어요.':'아직 없어요 — 사는 조건이 맞은 날이 없었어요.':'최근 기록에 없어요.')+'</div>');
  return h+'</div>'}
function famRules(F){if(!F)return '<div class="card"><h3 style="margin-top:0">사는 조건 하나씩 보기</h3><div class="empty">판단 근거를 불러오는 중이에요(다음 갱신 때 나타나요).</div></div>';
  let h='<div class="card"><h3 style="margin-top:0">사는 조건 하나씩 보기 <span class="s">'+esc(famWhen(F))+' · 가족 장부 모두 같은 규칙</span></h3><div class="meta">다섯 개가 <b>모두</b> 맞는 날에만 다음 거래일 시가에 삽니다. 하루 한 종목만, 이미 가진 종목은 더 안 사고, 판 뒤 10거래일 안에는 같은 종목을 다시 안 삽니다. 장부가 실제로 쓰는 계산과 같은 함수예요.</div>';
  for(const x of F.syms){h+='<div style="margin-top:10px"><div class="name" style="font-size:14px">'+esc(x.name)+(x.close?' <span class="meta num">'+Math.round(x.close).toLocaleString('ko-KR')+'원</span>':'')+'</div>';
    if(!x.checks||!x.checks.length){h+='<div class="empty">'+esc(x.reason||'자료 부족')+'</div></div>';continue}
    h+='<ul class="checks">'+x.checks.map(c=>'<li><span class="ck '+(c.ok?'ok':'no')+'">'+(c.ok?'✓':'✗')+'</span>'+esc(c.need)+' <span class="meta num">('+esc((FCK[c.key]||pct)(c.value))+')</span></li>').join('')+'</ul></div>'}
  return h+'</div>'}
function followCard(){const H=DATA.followHistory||[];return '<div class="card"><h3 style="margin-top:0">따르는 전략은 어떻게 정하나</h3><div class="reason">과거 검증을 통과해 가짜 돈으로 시험 중인 국내 전략(비교·연구용은 빼고) 중 실력 확률이 가장 높은 하나를 따라요. 수익이 좋아 보인다고 갈아타지 않고, 그 전략이 탈락하거나 멈출 때만 팔고 바꿔요. 통과한 것이 없으면 현금으로 기다려요.</div>'+(H.length?'<h3>바뀐 기록</h3>'+H.map(x=>'<div class="reason"><b>'+esc(x.day)+'</b> '+esc(x.name)+' <span class="meta">'+esc(x.why)+'</span></div>').join(''):'')+'</div>'}
function famNow(){const M=DATA.members,F=famSig();if(!M||!M.members||!M.members.length)return '';
  const rows=M.members.map(m=>{const s=famBook(m),p=s&&s.paper;if(!p)return '<div class="reason"><b>'+esc(m.label)+'</b> — 다음 거래일부터 시작</div>';const inv=p.equity>0?(p.equity-p.cash)/p.equity:0;return '<div class="reason"><b>'+esc(m.label)+'</b> 가상 '+won(p.equity)+' <span class="num '+cls(p.ret)+'">'+pct(p.ret)+'</span> · 투자 '+pabs(inv,0)+' · 같은 기간 KODEX 200TR 그냥 보유 <span class="num '+cls(p.benchRet)+'">'+pct(p.benchRet)+'</span></div>'}).join('');
  let why='';if(F){const top=famTop(F);why='<div class="meta" style="margin-top:4px">'+esc(famWhen(F))+': '+F.syms.map(x=>esc(x.name)+' '+(x.sig==='BUY'?(x.sym===top?'사는 조건 맞음':'조건 맞음(한 종목만 삼)'):x.sig==='WAIT'?'보류':'안 삼('+esc(famBad(x,1)||x.reason||'')+')')).join(' · ')+'</div>'}
  return '<div class="card"><div class="row"><div class="grow"><div class="name">가족 장부 지금</div></div><button class="ghost" type="button" data-gotab="family">자세히</button></div>'+rows+why+'</div>'}
function viewFamily(){const M=DATA.members;if(!M)return '<div class="card"><div class="empty">가족 설정을 불러오는 중이에요.</div></div>';const P=M.profiles||{};
  const st=id=>DATA.strategies.find(s=>s.id===id);
  const popt=(cur)=>Object.entries(P).map(([k,v])=>'<label><input type="radio" name="profile" value="'+k+'"'+(k===cur?' checked':'')+'>'+esc(v.label)+'</label>').join('');
  let h=M.members.map(m=>famCard(m,famSig())).join('')+(famLinked().length?followCard():famRules(famSig()))+'<div class="card fam"><h3 style="margin-top:0">가족 구성원과 금액 (가상 돈)</h3><div class="notice">여기서 바꾸는 것은 <b>가상 장부</b>뿐이에요. 금액이나 성향을 바꾸면 그 사람의 <b>새 장부가 다음 거래일부터</b> 새 금액으로 시작하고, 이전 장부는 기록으로 남아요. 이름만 바꾸면 장부는 그대로예요. 투자 한도 같은 세부 숫자는 성향에 따라 시스템이 정해요.</div><div id="fmsg" class="meta" role="status"></div>';
  for(const m of M.members){const s=st(m.bookId),p=s&&s.paper;
    h+='<form data-mkey="'+esc(m.key)+'" style="border-top:1px dashed var(--line);padding-top:8px;margin-top:8px"><div class="mrow"><div><label class="s">이름</label><input type="text" name="label" maxlength="'+M.limits.nameMax+'" value="'+esc(m.label)+'" required></div><div><label class="s">금액(만 원)</label><input type="number" name="man" min="'+(M.limits.minKrw/10000)+'" max="'+(M.limits.maxKrw/10000)+'" step="1" value="'+(m.budgetKrw/10000)+'" required inputmode="numeric"></div></div><div class="opt" role="radiogroup" aria-label="성향">'+popt(m.profile)+'</div>';
    h+='<div class="meta" style="margin-top:6px">'+(p?'지금 장부: 가상 '+won(p.equity)+' ('+pct(p.ret)+') · '+day(p.startT)+' 시작':'새 장부가 다음 거래일부터 시작해요')+' · 투자 상한 '+pabs((P[m.profile]||{}).maxTotal,0)+' · 공격 장부 몫 상한 '+pabs((P[m.profile]||{}).growthMaxShare,0)+'</div><div class="acts"><button class="pri" type="submit">저장</button>'+(M.members.length>1?'<button class="danger" type="button" data-rm="'+esc(m.key)+'" data-name="'+esc(m.label)+'">빼기</button>':'')+'</div></form>'}
  h+='</div><div class="card fam"><h3 style="margin-top:0">구성원 추가</h3>'+(M.members.length>=M.limits.maxActive?'<div class="empty">구성원은 '+M.limits.maxActive+'명까지예요.</div>':'<form id="fadd"><div class="mrow"><div><label class="s">이름</label><input type="text" name="label" maxlength="'+M.limits.nameMax+'" placeholder="예: 아버지" required></div><div><label class="s">금액(만 원)</label><input type="number" name="man" min="'+(M.limits.minKrw/10000)+'" max="'+(M.limits.maxKrw/10000)+'" step="1" value="10" required inputmode="numeric"></div></div><div class="opt" role="radiogroup" aria-label="성향">'+popt('careful')+'</div><div class="meta" style="margin-top:6px">고르지 않으면 "조심"이에요. 나중에 바꿀 수 있어요.</div><div class="acts"><button class="pri" type="submit">추가</button></div></form>')+'</div>';
  if(M.past&&M.past.length)h+='<div class="card"><h3 style="margin-top:0">지난 장부 (기록만 남음)</h3><table><tr><th>누구</th><th class="r">금액</th><th class="r">기간</th><th class="r">가상 수익</th></tr>'+M.past.map(b=>{const s=st(b.bookId),p=s&&s.paper;return '<tr><td>'+esc(b.label)+'</td><td class="r num">'+won(b.budgetKrw)+'</td><td class="r meta">'+(b.from?day(b.from):'처음')+' ~ '+day(b.to)+'</td><td class="r num '+cls(p?p.ret:0)+'">'+(p?pct(p.ret):'-')+'</td></tr>'}).join('')+'</table></div>';
  h+='<div class="card"><h3 style="margin-top:0">변경 기록</h3>'+(M.log&&M.log.length?M.log.map(x=>'<div class="reason">'+kst(x.t)+' · '+esc(x.text)+'</div>').join(''):'<div class="empty">아직 바꾼 적이 없어요.</div>')+'</div>';
  return h}
async function memberOp(op){const m=$('#fmsg');if(m)m.textContent='저장하는 중…';try{const r=await postJson('/api/members',{op});DATA.members=r.view;NDIRTY=false;await load(true);const m2=$('#fmsg');if(m2)m2.textContent='저장했어요 ✓ '+r.entry.text}catch(e){const m2=$('#fmsg');if(m2)m2.textContent='저장하지 못했어요: '+e.message}}
function wireFamily(root){const val=f=>({label:f.label.value.trim(),budgetKrw:Math.round(Number(f.man.value))*10000,profile:(f.querySelector('input[name=profile]:checked')||{}).value});
  root.querySelectorAll('form[data-mkey]').forEach(f=>{f.addEventListener('input',()=>{NDIRTY=true});f.addEventListener('submit',e=>{e.preventDefault();memberOp({type:'update',key:f.dataset.mkey,...val(f)})})});
  const a=$('#fadd',root);if(a){a.addEventListener('input',()=>{NDIRTY=true});a.addEventListener('submit',e=>{e.preventDefault();memberOp({type:'add',...val(a)})})}
  root.querySelectorAll('[data-rm]').forEach(b=>b.addEventListener('click',()=>{if(b.dataset.armed){memberOp({type:'remove',key:b.dataset.rm})}else{b.dataset.armed='1';b.textContent=b.dataset.name+' 빼기: 한 번 더 누르면 확정';setTimeout(()=>{if(b.isConnected){delete b.dataset.armed;b.textContent='빼기'}},5000)}}))}
function freshCard(){const H=DATA.honesty||{};const S=DATA.strategies.filter(s=>s.fresh&&s.fresh.days>0&&s.stage!=='retired');if(!S.length)return '';
  const rows=[...S].sort((a,b)=>(b.benchmarkOnly?1:0)-(a.benchmarkOnly?1:0)||(b.fresh.ret-a.fresh.ret));
  const seen=new Set(),prev=[];for(const s of rows){if(s.benchmarkOnly)continue;if(s.ruleGroup){if(seen.has(s.ruleGroup))continue;seen.add(s.ruleGroup)}prev.push(s);if(prev.length>=3)break}const grpN=rows.filter(s=>s.ruleGroup).length;
  const tr=s=>{const f=s.fresh;const vsRm=f.ret-f.rmRet;return '<tr><td>'+esc(s.name)+'<div class="meta">'+day(f.from)+'부터 '+f.days+(s.timeframe==='1h'||s.market==='crypto'?'일':'거래일')+' · 평균 투자 '+pabs(f.exposure,0)+'</div></td><td class="r num '+cls(f.ret)+'">'+pct(f.ret)+'</td><td class="r num">'+pct(f.benchRet)+'</td><td class="r num">'+pct(f.rmRet)+'<div class="meta '+cls(vsRm)+'">'+(Math.abs(vsRm)<0.0005?'같음':pct(vsRm)+'p')+'</div></td><td class="r num">'+f.rebalances+'회</td></tr>'};
  return '<div class="card" style="border:2px solid var(--brand)"><h3 style="margin-top:0">진짜 처음 보는 자료: 모의 기록 ('+day(H.freshFrom)+' 이후)</h3><div class="notice">과거 검증(백테스트)은 설계하는 사람이 이미 지나간 시기라 아무리 조심해도 "본 자료"입니다. <b>이 표만 미래를 미리 보지 않은 결과</b>입니다. 기간이 짧아서 아직 실력을 말할 수 없습니다(몇 달~몇 년 필요). <b>같은 투자비율 기준</b> = 그 장부가 평균적으로 투자한 비율만큼만 지수를 그냥 들고 나머지는 현금인 경우.'+(H.labTrials?' 연구실 전체 시도 <b>'+H.labTrials+'개</b>(과거 검증에서 시험해 본 규칙·변형 모두) → 실력이 없어도 그중 최고 과거 샤프는 운만으로 약 <b>'+H.luckSharpe+'</b>까지 나옵니다.':'')+'</div><details data-k="fresh"><summary class="meta" style="cursor:pointer">모의 계좌 '+rows.length+'개 모두 보기 (전략·가족·그냥 보유 기준 계좌 포함 · 아래는 3개 미리 보기)</summary><table><tr><th>장부</th><th class="r">모의 수익</th><th class="r">그냥 보유</th><th class="r">같은 투자비율 기준</th><th class="r">실제 조정</th></tr>'+rows.map(tr).join('')+'</table></details><table>'+prev.map(tr).join('')+'</table>'+(grpN>1?'<div class="meta">미리 보기에는 같은 판단에 배율만 다른 BTC 선물 계좌 '+grpN+'개 중 가장 높은 1개만 넣었어요.</div>':'')+'</div>'}
function aiCard(){const G=DATA.aiCompare||[];if(!G.some(g=>g.rows.length))return '';const C=DATA.aiConsistency;
  let h='<div class="card"><h3 style="margin-top:0">AI 판단 공정 비교 (모의, 공통 기간)</h3><div class="notice">같은 종목·같은 판단 주기·같은 위험 한도·같은 비용으로 규칙만 / 규칙+AI 비중 조절 / 규칙+뉴스 거부권 / AI 단독을 비교합니다. 모두 기록이 있는 날부터 계산합니다.'+(C?' 같은 질문을 두 번 했을 때 AI 점수 차이 평균 <b>'+C.meanAbsDiff+'</b>(0~2), 방향 일치 <b>'+Math.round((C.signAgree||0)*100)+'%</b>, 거부권 일치 '+(C.vetoAgree!=null?Math.round(C.vetoAgree*100)+'%':'-')+' (최근 '+C.n+'회).':'')+'</div>';
  for(const g of G){if(!g.rows.length)continue;h+='<h3>'+esc(g.label)+' · '+day(g.from)+'부터</h3><table><tr><th>장부</th><th class="r">수익</th><th class="r">최대 낙폭</th><th class="r">체결</th></tr>'+g.rows.map(r=>'<tr><td>'+esc(r.name)+'</td><td class="r num '+cls(r.ret)+'">'+pct(r.ret)+'</td><td class="r num">'+pabs(r.mdd)+'</td><td class="r num">'+(r.fills??'-')+'</td></tr>').join('')+'</table>'}
  const SC=DATA.aiScorecard,X=DATA.aiCross;h+='<h3>AI 성적표 (스스로 고치기)</h3>'+(SC&&SC.n?'<div class="reason">지난 판단 '+SC.n+'개를 '+SC.horizonDays+'일 뒤 실제 가격과 비교: 방향이 맞은 비율 <b>'+(SC.hit==null?'-':Math.round(SC.hit*100)+'%')+'</b> (50%면 동전 던지기) · 점수 평균 '+SC.meanScore+' · 실제 평균 '+pct(SC.meanRet)+(SC.note?' · <b>'+esc(SC.note)+'</b>':'')+'. 이 성적을 다음 판단 때 AI에게 알려 줘서 스스로 고치게 해요.'+(SC.trust==null?' 가중치는 채점 40개가 쌓인 뒤부터 계산해요(지금은 기록만).':' 신뢰 가중치 '+SC.trust+' (기록만, 장부에는 아직 안 씀).')+'</div>':'<div class="empty">AI 판단은 7일 뒤에 채점돼요. '+(SC&&SC.prev&&SC.prev.n?'지금 AI는 바꾼 지 얼마 안 돼 아직 채점 전이에요.':'아직 채점된 판단이 없어요.')+'</div>');
  const AL=DATA.aiLast,AM=DATA.aiModels||[];if(AL)h+='<div class="meta">'+(AL.ok?'지금 점수를 낸 모델: <b>'+esc(AL.model)+'</b> ('+kst(AL.t)+')'+(AL.cross?' · 견줘 본 모델: '+esc(AL.cross):AL.crossSkipped?' · 견줘 볼 모델은 이번에 답이 없었음':''):'<b>AI 답을 못 받아 쉬는 중</b> ('+kst(AL.t)+'). 1시간 뒤부터 다시 물어요(계속 안 되면 간격을 늘려요). 그동안 비교 장부는 새로 사는 양을 절반으로 줄이거나 쉬고, 다른 낮은 모델로 대신 정하지 않아요')+'</div>';
  if(AM.length>1)h+='<div class="meta">모델을 바꾼 날: '+AM.slice(1).map(m=>day(m.t)+' '+esc(m.model)).join(', ')+' — 그 앞뒤 성적은 따로 봐야 해요</div>';
  if(X&&X.n)h+='<div class="meta">다른 무료 AI 모델과 교차 판단 '+X.n+'회: 방향 일치 '+Math.round((X.signAgree||0)*100)+'%. '+(X.record?'기록만 하고 점수는 안 바꿔요.':'엇갈린 종목은 점수를 절반으로 줄여요.')+'</div>';
  if(SC&&SC.prev&&SC.prev.n){const p=SC.prev,q=p.same||{};h+='<div class="meta">바꾸기 전 성적('+esc(p.model)+' 중심, 못 받은 날은 작은 모델이 섞임): 판단 '+p.n+'개, 방향이 맞은 비율 '+(p.hit==null?'-':Math.round(p.hit*100)+'%')+(q.nDir?' · 바꾼 뒤 같은 글을 읽은 '+q.n+'개만 보면 '+Math.round(q.hit*100)+'%':'')+'</div>'}
  return h+'</div>'}
function levCard(){const L=DATA.leverage;const live=DATA.strategies.filter(s=>s.leverageCompare&&s.paper).sort((a,b)=>a.leverageCompare-b.leverageCompare);if(!L&&!live.length)return '';
  let h='<div class="card" style="border:2px solid var(--bad)"><h3 style="margin-top:0">⚠️ 레버리지 배수 비교 (모의 전용 · 선물 시뮬레이션)</h3><div class="notice">같은 BTC 추세 규칙을 1·2·3배로. 가격이 증거금 한도를 넘으면 <b>강제 청산 = 그 증거금 전액 손실</b>로 처리합니다. 펀딩비(8시간 0.01%, 실제 2019~2026 평균과 비슷), 수수료 0.05%, 미끄러짐 0.05%, 최소 주문 0.001 BTC 반영. 실제 선물 거래 기능은 없습니다.</div>';
  if(live.length)h+='<h3>모의 장부 (처음 보는 자료)</h3><table><tr><th>배수</th><th class="r">모의 수익</th><th class="r">고점 대비</th><th class="r">청산</th></tr>'+live.map(s=>'<tr><td>'+s.leverageCompare+'배</td><td class="r num '+cls(s.paper.ret)+'">'+pct(s.paper.ret)+'</td><td class="r num">'+pabs(s.paper.dd)+'</td><td class="r num">'+s.paper.liquidations+'회</td></tr>').join('')+'</table>';
  const lrow=r=>'<tr><td>'+esc(r.label)+'<div class="meta">'+esc(r.period)+(r.skipped?' · 최소 주문 미달로 못 산 진입 '+r.skipped+'번':'')+'</div></td><td class="r num '+cls(r.totalReturn)+'">'+pct(r.totalReturn,0)+'<div class="meta">'+pct(r.cagr)+'/년</div></td><td class="r num">'+pabs(r.mdd)+'</td><td class="r num">'+(r.liquidations??'-')+'회</td><td class="r num">'+(r.costShare>1?'이익보다 큼':pabs(r.costShare))+'</td></tr>';const lhead='<table><tr><th>조건</th><th class="r">수익(연)</th><th class="r">최대 낙폭</th><th class="r">청산</th><th class="r">비용이 먹은 몫</th></tr>';
  if(L&&L.rows){const keep=L.rows.filter(r=>/보존/.test(r.period||'')),rest=L.rows.filter(r=>!/보존/.test(r.period||''));
    h+='<h3>과거 자료로 계산한 가상 결과 '+esc(L.range||'')+'</h3><div class="meta">실제로 번 돈이 아니라 옛 시세에 규칙을 대 본 계산이에요. 규칙을 만들 때 보지 않고 남겨 둔 구간(보존 구간)만 먼저 보여 줘요.</div>'+(keep.length?lhead+keep.map(lrow).join('')+'</table>':'')+(rest.length?'<details data-k="levall"><summary class="meta" style="cursor:pointer">전체 기간 숫자 보기('+rest.length+'줄 — 규칙을 만들 때 이미 본 2018~2024년 상승장이 섞여 크게 부풀려진 숫자)</summary>'+lhead+rest.map(lrow).join('')+'</table></details>':'')+(L.note?'<div class="meta">'+esc(L.note)+'</div>':'')}
  return h+'</div>'}
// 주간 성과표(매주 월요일 08:40 자동 갱신, 보여 주기만 — 선발 기준과 무관)
function weeklyCard(){const W=DATA.weeklyScorecard||[];if(!W.length)return '<div class="card"><h3 style="margin-top:0">주간 성과표</h3><div class="empty">매주 월요일 08:40에 첫 표가 생겨요.</div></div>';const c=W[W.length-1];const BK={safe:'안전',growth:'공격',research:'연구',family:'가족',bench:'기준선'};let h='<div class="card"><h3 style="margin-top:0">주간 성과표 <span class="s">'+esc(c.week)+' 기준 · 매주 월요일 자동 갱신 · 가상 돈</span></h3><div class="meta">이 표는 '+esc(c.week)+' 월요일 아침에 찍어 둔 숫자예요(다음 표는 '+esc(nextMon(c.week))+'). 그래서 위 「처음 보는 자료」 표(오늘까지)와 숫자가 달라요. <b>시작부터</b> = 모의 시작일부터 '+esc(c.week)+'까지 · <b>이번 주</b> = 그 앞 한 주 · <b>기준선</b> = 같은 기간 그냥 들고 있었을 때.</div><table><tr><th>장부</th><th>구분</th><th>시작부터</th><th>이번 주</th><th>기준선</th><th>단계</th></tr>';for(const r of c.rows)h+='<tr><td>'+esc(r.name)+(r.halted?' ⛔':'')+'</td><td>'+esc(BK[r.book]||r.book)+'</td><td class="num">'+pct(r.ret)+'</td><td class="num">'+(r.weekRet==null?'첫 주':pct(r.weekRet))+'</td><td class="num">'+pct(r.bench)+'</td><td>'+esc(r.label)+'</td></tr>';h+='</table>';if(W.length>1)h+='<p class="s">지난 표: '+W.slice(0,-1).reverse().map(x=>esc(x.week)).join(' · ')+' (최근 12주 보관)</p>';return h+'</div>'}
function viewRank(){return glanceCard()+tradeCard()+restOfRank()}
function restOfRank(){const sorted=[...DATA.strategies].sort((a,b)=>(STAGE_ORDER[a.stage]-STAGE_ORDER[b.stage])||((b.paper?.ret??-9)-(a.paper?.ret??-9)));
  const main=sorted.filter(s=>s.sleeve!=='aggressive'),agg=sorted.filter(s=>s.sleeve==='aggressive');
  const sl=DATA.sleeve||{};const sleeveHead='<div class="card" style="border:2px solid var(--bad)"><div class="row"><div class="grow"><div class="name">⚠️ 고위험(잃어도 되는 돈만) · 공격형 슬롯</div><div class="meta">슬롯 전체가 '+pabs(sl.maxTotalLoss??0.3,0)+' 잃으면 모두 멈추고 자동으로 다시 채우지 않습니다. 실제 돈 연결 대상이 아니에요(가짜 돈으로만 시험).</div></div><div class="num '+cls(sl.ret)+'" style="font-weight:800">'+pct(sl.ret)+'</div></div>'+(sl.stopped?'<div class="notice">⛔ '+esc(sl.stopped)+'</div>':'')+'</div>';
  // 2026-12-06 #F-021 ③: 첫 화면은 '지금 상태 · 두 물음 · 결론 · 가장 높은 모의 계좌'까지만 펼침. 나머지(주간 성과표·계좌 카드 전부·코인 시장 신호)는 접어 둠.
  // 가족 장부 요약(famNow)은 '지금 상태' 첫 줄·[가족] 탭과 겹쳐서 뺌.
  const W=DATA.weeklyScorecard||[];const MS=DATA.marketSignals;
  return statusCard()+realMoneyCard()+oldBotCard()+conclusionCard()+hero()+learnCard()+
    '<details data-k="weekly" class="fold"><summary>📊 주간 성과표 <span class="meta">— 매주 월요일 아침에 새로 찍어요'+(W.length?' · 지난 표 '+esc(String(W[W.length-1].week||'')):'')+'</span></summary>'+weeklyCard()+'</details>'+
    '<details data-k="allacc" class="fold"><summary>📋 가짜 돈 계좌 전부 보기 <span class="meta">— '+countLine()+'</span></summary>'+rankList(main,agg,sleeveHead)+'</details>'+
    (MS&&MS.enabled?'<details data-k="mkt" class="fold"><summary>🌡️ 코인 시장 신호 <span class="meta">— 지금: '+esc(mkPlain(mkState(MS.guard)[0]))+'</span></summary>'+marketBar()+'</details>':'')}
function mkPlain(t){const m=/^새 매수 ×([\d.]+)$/.exec(t);return m?'코인을 새로 살 때 평소의 ×'+m[1]+'만':t==='새 매수 보류'?'코인 새로 사기 잠시 멈춤':t}
function rankList(main,agg,sleeveHead){return freshCard()+'<div class="notice">모든 숫자는 <b>가상 돈</b>(전략마다 따로 1,000만 원, 가족 장부는 '+esc(((DATA.members||{}).members||[]).map(m=>m.label+' '+Math.round(m.budgetKrw/10000)+'만').join('·')||'본인 10만·어머니 100만')+' 원)으로 한 모의투자입니다. 구성원·금액은 [가족] 탭에서 바꿀 수 있습니다. 실제 주문은 하지 않습니다. 카드를 누르면 자세한 내용(이유·보유·위험)이 보입니다. 카드마다 <b>기준(그냥 보유)</b> 숫자가 다른 것은 계좌마다 시작한 날과 비교 종목이 달라서예요(그 계좌를 시작한 날 종가부터 비교 종목을 그냥 들고 있었다고 친 값). 그래서 그냥 보유 계좌 자신의 수익과도 조금 달라요 — 그 계좌는 실제로 산 날의 가격과 수수료로 계산해요.</div>'+pace()+aiCard()+main.map(stratCard).join('')+(agg.length?sleeveHead+agg.map(stratCard).join(''):'')+levCard()}
function viewLife(){const col=(stages)=>DATA.strategies.filter(s=>stages.includes(s.stage));const chip=s=>'<span class="chip">'+esc(s.name)+'<small>'+esc(s.label)+(s.paper?' · '+pct(s.paper.ret):'')+'</small></span>';
  let h='<div class="card"><h3 style="margin-top:0">전략 수명주기</h3><div class="pipe"><div class="lane"><div class="step">1단계</div><h4>백테스트</h4>'+col(['backtest','bt_failed']).map(chip).join('')+'</div><div class="lane"><div class="step">2단계</div><h4>모의 검증</h4>'+col(['paper']).map(chip).join('')+'</div><div class="lane"><div class="step">3단계</div><h4>운영 점검 통과</h4>'+(col(['live_candidate']).map(chip).join('')||'<div class="empty">아직 없음</div>')+'</div></div>';
  h+='<div class="returnlane"><h4 style="margin:0 0 6px;font-size:12.5px">⛔ 중단 → 모의 복귀</h4>'+(col(['halted']).map(chip).join('')||'<div class="empty">없음</div>')+'</div>';
  const others=col(['benchmark','retired']);if(others.length)h+='<h3>비교 기준 · 대체된 버전</h3>'+others.map(chip).join('');
  h+='</div><div class="card"><h3 style="margin-top:0">각 단계의 뜻</h3><p class="reason">과거 검증을 못 넘은 전략도 가짜 돈 계좌는 계속 굴러가요(그래서 1단계에도 모의 수익이 보여요). 실제 돈 후보가 되려면 단계를 차례로 넘어야 해요.</p><p class="reason">단계와 [결론]의 "기준 6개 중 몇 개 통과"는 서로 다른 잣대예요. 2단계(모의 검증)는 과거 검증을 넘었다는 뜻이고, 6개 기준은 실제 돈 판정용이라 가짜 돈 기록이 쌓여야 채워져요. 그래서 2단계인데 6개 중 2개뿐일 수 있어요.</p><p class="reason"><b>백테스트</b>: 몇 년치 과거 데이터로, 마지막 25%는 끝까지 안 보고 남겨 둔 뒤 한 번만 시험합니다. 수수료 2배에서도 벌어야 하고, 여러 번 시도한 만큼 더 강한 증거를 요구합니다.</p><p class="reason"><b>모의 검증</b>: 가상 돈으로 실제 시장에서 2주~1개월 돌려 "백테스트와 똑같이 움직이는지"(체결 일치, 오류 없음)를 확인합니다. 이 짧은 기간은 실력 증명이 아닙니다.</p><p class="reason"><b>운영 점검 통과(실력 증명 아님)</b>: 과거 검증 기준을 넘고, 모의 장부가 백테스트와 똑같이 움직이며, 실제 조정이 12번 이상 일어났다는 뜻입니다. <b>돈을 벌 실력이 있다는 증명은 아닙니다.</b> 그건 몇 달~몇 년의 처음 보는 자료로만 알 수 있습니다. 이 프로그램에는 실제 주문 기능이 <b>없습니다</b>.</p><p class="reason"><b>중단 → 모의 복귀</b>: 손실 한도·연속 손실 같은 자동 중단 규칙에 걸리면 후보에서 내려와 모의 검증을 처음부터 다시 합니다. 개선판은 새 이름(예: _v2)으로 1단계부터 다시 시작합니다.</p></div>';return h}
function viewAlloc(){const A=DATA.allocation;const name=id=>DATA.strategies.find(s=>s.id===id)?.name||id;
  if(!A.length)return '<div class="card"><h3 style="margin-top:0">전략 운용 매니저</h3><div class="empty">첫 배분은 일주일에 한 번 계산됩니다. 아직 기록이 없습니다.</div><p class="reason">몇 번 졌다고 전략을 바꾸지 않고, <b>최근 90일(최소 60일)</b>의 위험 대비 성과로 예산을 나눕니다. 파이프라인을 통과한 전략만 받을 수 있고, 한 전략 최대 40%, 기준선(적립식)에 최소 20%, 한 번에 ±10%p까지만 일주일에 한 번 바꿉니다.</p></div>';
  const cur=A[0];const onlyBench=Object.keys(cur.weights).every(id=>(DATA.strategies.find(s=>s.id===id)||{}).benchmarkOnly);let h='<div class="card"><h3 style="margin-top:0">전략 운용 매니저 · '+day(cur.t)+'</h3><div class="meta">가짜 돈 예산을 전략들에 어떻게 나눌지 일주일에 한 번 정하는 칸이에요(기준을 넘은 전략과 비교용 계좌만 받을 수 있어요).'+(onlyBench?' <b>아직 기준을 넘은 전략이 없어서</b> 비교용 계좌(규칙 없이 그냥 사서 모으기)에만 나눠 둔 상태예요.':'')+'</div>'+Object.entries(cur.weights).sort((a,b)=>b[1]-a[1]).map(([id,w])=>'<div style="margin:8px 0"><div class="row"><div class="grow" style="font-size:13px;font-weight:600">'+esc(name(id))+'</div><div class="num" style="font-weight:700">'+pabs(w,0)+'</div></div><div class="bar"><span style="width:'+(w*100)+'%"></span></div><div class="meta">'+esc(cur.notes[id]||'')+'</div></div>').join('')+'</div>';
  h+='<div class="card"><h3 style="margin-top:0">배분 기록</h3><table><tr><th>날짜</th><th>배분</th></tr>'+A.map(a=>'<tr><td class="num">'+day(a.t)+'</td><td class="reason">'+Object.entries(a.weights).map(([id,w])=>esc(name(id))+' '+pabs(w,0)).join(' · ')+'</td></tr>').join('')+'</table></div>';return h}

const FG_KO={'Extreme Fear':'극단적 공포','Fear':'공포','Neutral':'중립','Greed':'탐욕','Extreme Greed':'극단적 탐욕'};
const LV_KO={close:'청산 전용',block:'새로 안 삼',half:'새 매수 절반'};
const usd=x=>x==null?'-':'$'+(x>=1e9?(x/1e9).toFixed(2)+'B':x>=1e6?(x/1e6).toFixed(1)+'M':Math.round(x).toLocaleString('en-US'));
const pp=(x,d=2)=>x==null||!isFinite(x)?'-':(x>=0?'+':'')+(x*100).toFixed(d)+'%';
const krw=x=>x?Math.round(x).toLocaleString('ko-KR')+'원':'-';
function mkHealth(g,now){if(!g.at)return '<span class="ck no">✗</span>';const okLast=(g.at||0)>=(g.tried||0);const fresh=now-g.at<3*g.everyMin*60;if(okLast&&fresh&&!g.errors.length)return '<span class="ck ok">✓</span>';if(okLast&&fresh)return '<span class="ck" style="color:var(--warn)">△</span>';return '<span class="ck no">✗</span>'}
function mkItems(M){const p=M.premium||{},d=M.derivs||{},c=M.config,fg=M.fearGreed,liq=d.liq,hl=d.hl||{};
  return [
   ['김프(USDT 기준)',pp(p.premUsdt),p.premUsdt!=null&&p.premUsdt>c.premHalf,'테더값 차이를 뺀 코인값 차이 · 3% 넘으면 절반, 5% 넘으면 보류'],
   ['테더 김프',pp(p.tether),p.tether!=null&&p.tether>c.tetherMax,'달러 코인(테더)이 국내에서 비싼 정도 · 업비트 USDT '+krw(p.upbitUsdt)],
   ['BTC 김프',pp(p.kimchi),false,'흔히 말하는 김프 · 환율 '+krw(p.fx)+' 기준(참고)'],
   ['코인베이스 프리미엄',pp(p.coinbase,3),p.coinbase!=null&&p.coinbase<c.coinbaseMin,'미국 매수세(+)/매도세(-)'],
   ['빗썸 USDT',krw(p.bithumbUsdt),false,'테더 김프 '+pp(p.tetherBithumb)],
   ['거래소 가격 차이',p.foreignDev==null?'-':pp(p.foreignDev),(p.foreignDev>c.priceDevMax)||(p.krDev>c.priceDevMax),'해외 '+(p.foreignN||0)+'곳 · 업비트↔빗썸 '+pp(p.krDev)],
   ['미결제약정',usd(d.oi&&d.oi.totalUsd),false,'24시간 '+pp(d.oi&&d.oi.chg24h,1)+' · OKX BTC+ETH (기록만)'],
   ['펀딩비 BTC',d.funding&&d.funding.BTC!=null?pp(d.funding.BTC,3):'-',false,'8시간 · OKX / Hyperliquid '+(hl.BTC&&hl.BTC.funding8h!=null?pp(hl.BTC.funding8h,3):'-')+' (기록만)'],
   ['롱숏 비율',d.ls&&d.ls.BTC!=null?d.ls.BTC.toFixed(2):'-',false,'BTC 계정 기준(1 넘으면 롱 많음)'],
   ['강제청산 롱 비중',liq&&liq.longShare!=null?Math.round(liq.longShare*100)+'%':'-',false,liq?usd(liq.usd)+' · 최근 '+(liq.hours<1?Math.round(liq.hours*60)+'분':liq.hours.toFixed(1)+'시간')+' 표본(OKX, 기록만)':'-'],
   ['공포·탐욕',fg?fg.value+'':'-',false,fg?(FG_KO[fg.label]||fg.label)+' (참고만, 매매에 안 씀)':'-'],
  ]}
// 2026-12-13 #F-025 (계획-참고처대조 ②): 숫자마다 '짧은 뜻 → 연구실이 그래서 하는 일'(화면 글만 — 기준값은 설정 c 그대로 읽음)
function mkMean(k,c){const dr=c&&c.derivRules?'규칙 켜짐(새 매수 조절)':'아직 기록만(처음 90일)';const M={
  '김프(USDT 기준)':['높으면 국내에서 코인을 사려는 사람이 몰림(과열)',pp(c.premHalf,0)+' 넘으면 새 매수 절반, '+pp(c.premHold,0)+' 넘으면 보류'],
  '테더 김프':['높으면 국내에서 달러 코인(테더)을 사려는 수요가 몰림(과열 신호)',pp(c.tetherMax,0)+' 넘으면 새 매수 절반'],
  'BTC 김프':['흔히 말하는 김프 — 환율 차이까지 섞인 값','참고만'],
  '코인베이스 프리미엄':['+면 미국에서 사는 쪽이, −면 파는 쪽이 셈',pp(c.coinbaseMin,1)+'보다 낮으면 새 매수 절반'],
  '빗썸 USDT':['빗썸의 달러 코인 값','참고만'],
  '거래소 가격 차이':['거래소끼리 값이 벌어지면 어딘가 이상하다는 뜻',pp(c.priceDevMax,0)+' 넘으면 새 매수 보류'],
  '미결제약정':['선물에 걸린 판돈 크기 — 빨리 늘면 큰 흔들림이 올 수 있음',dr],
  '펀딩비 BTC':['+면 오른다는 쪽(롱)이, −면 내린다는 쪽이 몰림',dr],
  '롱숏 비율':['1보다 크면 오른다고 건 계정이 더 많음',dr],
  '강제청산 롱 비중':['높으면 오른다고 건 사람들이 강제로 털리는 중(급락 때 큼)',dr],
  '공포·탐욕':['0 = 극단적 공포 ~ 100 = 극단적 탐욕','참고만(매매에 안 씀)']};return M[k]||null}
function mkNow(g){g=g||{};const n=Object.keys(g.coins||{}).length;return (g.damp?'🌡️ 시장 전체: '+g.damp.reason+' → 코인 전략의 새 매수를 '+(g.damp.factor===0?'보류':'×'+g.damp.factor)+'.':'✓ 시장 전체: 김프·거래소 가격 차이 이상 없음 → 새 매수량 그대로.')+(g.altHold?' ⚠️ '+g.altHold+' → 알트코인 새 매수 보류(비트·이더는 그대로).':'')+(n?' 🛡️ 우리 코인 중 '+n+'개는 경보·공지로 새로 안 삼.':'')}
function mkState(g){if(!g)return ['확인 중',''];if(g.damp&&g.damp.factor===0)return ['새 매수 보류','hot'];if(g.damp)return ['새 매수 ×'+g.damp.factor,'hot'];if(g.altHold)return ['알트 보류','hot'];return ['평소','']}
function marketBar(){const M=DATA.marketSignals;if(!M||!M.enabled)return '';const st=mkState(M.guard);const show=['김프(USDT 기준)','테더 김프','코인베이스 프리미엄','미결제약정','강제청산 롱 비중','공포·탐욕'];
  return '<div class="mbar" id="mbar" title="누르면 자세히"><div class="m '+st[1]+'"><div class="k">코인 시장 신호</div><div class="v"'+(st[1]?'':' style="color:var(--ok)"')+'>'+esc(st[0])+'</div></div>'+mkItems(M).filter(x=>show.includes(x[0])).map(x=>'<div class="m'+(x[2]?' hot':'')+'"><div class="k">'+esc(x[0])+'</div><div class="v num">'+esc(x[1])+'</div></div>').join('')+'</div>'
    +'<div class="meta" style="margin:4px 0 2px"><b>지금 연구실이 한 일:</b> '+esc(mkNow(M.guard))+'</div><div class="meta mkmean">'+mkItems(M).filter(x=>show.includes(x[0])).map(x=>{const m=mkMean(x[0],M.config||{});return m?'· <b>'+esc(x[0])+' '+esc(x[1])+'</b> — '+esc(m[0])+' · 연구실: '+esc(m[1]):''}).filter(Boolean).join('<br>')+'</div>'}
function marketCard(){const M=DATA.marketSignals;if(!M)return '';if(!M.enabled)return '<div class="card"><h3 style="margin-top:0">코인 시장 신호</h3><div class="empty">꺼져 있음 (MARKET_SIGNALS_ENABLED=false)</div></div>';
  const g=M.guard||{coins:{},damp:null,altHold:null,warnings:[]},c=M.config;const coins=Object.entries(g.coins||{});
  let h='<div class="card"><h3 style="margin-top:0">코인 시장 신호 <span class="meta">(사고를 피하는 문지기 · 이것으로 사지 않음)</span></h3>';
  h+='<div class="notice">'+(g.damp?'🌡️ <b>'+esc(g.damp.reason)+'</b> → 코인 전략의 새 매수를 <b>'+(g.damp.factor===0?'보류':'×'+g.damp.factor)+'</b>합니다.':'✓ 시장 전체: 김프·가격 차이 이상 없음 → 새 매수량 그대로.')+'<br>'+(g.altHold?'⚠️ <b>'+esc(g.altHold)+'</b> → 알트코인 새 매수 보류 (비트·이더는 그대로).<br>':'')+(coins.length?'🛡️ 우리 코인 중 <b>'+coins.length+'개</b>에 제한이 걸려 있습니다. 자동으로 팔지는 않고, 공격형 슬롯만 다음 판단 때 정리합니다.':'🛡️ 우리 전략이 다루는 코인에는 경보·공지 제한이 없습니다.')+'</div>';
  if(coins.length)h+='<table>'+coins.map(([s,x])=>'<tr><td><b>'+esc(s.replace('KRW-',''))+'</b><div class="meta">'+esc(LV_KO[x.level]||x.level)+'</div></td><td class="reason">'+esc(x.why)+'</td></tr>').join('')+'</table>';
  if(g.frozen&&g.frozen.length)h+='<div class="notice">🧊 업비트 목록에서 사라진 코인: '+esc(g.frozen.join(', '))+' — 자동 청산하지 않습니다. 직접 확인하세요.</div>';
  h+='<div class="mgrid" style="margin-top:8px">'+mkItems(M).map(x=>'<div'+(x[2]?' style="outline:2px solid var(--warn)"':'')+'><div class="k">'+esc(x[0])+(x[2]?' ⚠️':'')+'</div><div class="v num">'+esc(x[1])+'</div><div class="s">'+esc(x[3])+'</div>'+(()=>{const m=mkMean(x[0],c||{});return m?'<div class="s">뜻: '+esc(m[0])+' · 연구실: '+esc(m[1])+'</div>':''})()+'</div>').join('')+'</div>';
  h+='<h3>규칙 (임시 기준, 설정으로 조정)</h3><div class="meta">· 업비트 투자유의·거래지원 종료·유의 촉구 → 청산 전용(새로 안 삼)<br>· 업비트 주의(거래량 급증·소수 계정 집중), 빗썸 경고·위험, 입출금 중단('+c.suspendHours+'시간), 신규 상장('+c.listingDays+'일), 바이낸스 상장폐지 공지 → 새로 안 삼<br>· 업비트 주의(입금량 급증·해외 가격 차이) → 새 매수 절반 (비트·이더는 경고만)<br>· 김프(USDT 기준) '+pp(c.premHalf,0)+' 초과 절반, '+pp(c.premHold,0)+' 초과 보류 · 거래소 가격 차이 '+pp(c.priceDevMax,0)+' 초과 보류 · 테더 김프 '+pp(c.tetherMax,0)+' 초과 절반 · 코인베이스 프리미엄 '+pp(c.coinbaseMin,1)+' 미만 절반<br>· 펀딩비·미결제약정·청산·롱숏은 '+(c.derivRules?'<b>규칙 켜짐</b>':'처음 90일 <b>기록만</b>')+' · 공포·탐욕은 참고만</div>';
  if(g.warnings&&g.warnings.length)h+='<h3>참고 경고 (효과 없음)</h3><div class="meta">'+g.warnings.map(esc).join('<br>')+'</div>';
  h+='<h3>업비트 공지 (공식 텔레그램)'+(M.noticesOk?'':' ⚠️ 데이터 없음')+'</h3>'+(M.notices.length?M.notices.map(n=>'<div class="reason">'+kst(n.t)+' <span class="tag">'+esc({close:'청산 전용',suspend:'입출금 중단',listing:'신규 상장'}[n.rule]||n.rule)+'</span> '+esc(n.title)+'</div>').join(''):'<div class="empty">최근 관련 공지 없음</div>');
  h+='<h3>업비트 유의·주의 종목 ('+M.flagCount+'개)</h3>'+(M.flags.length?'<div class="meta">'+M.flags.map(f=>(f.relevant?'<b>':'')+esc(f.sym.replace('KRW-',''))+(f.warning?' 투자유의':'')+(f.caution.length?' 주의':'')+(f.missing?' 정보없음':'')+(f.relevant?'</b>':'')).join(' · ')+'</div><div class="meta">굵은 글씨 = 우리 전략이 다루는 코인</div>':'<div class="empty">없음</div>');
  h+='<h3>빗썸 경고·위험 / 입출금 중단</h3><div class="meta">'+(M.bithumbWarnings.length?M.bithumbWarnings.map(w=>esc(w.sym.replace('KRW-',''))+' '+esc(w.step)).join(' · '):'경고·위험 없음')+'<br>입출금 중단 '+M.walletCount+'개 중 우리 코인 '+M.wallet.length+'개'+(M.wallet.length?': '+M.wallet.map(w=>esc(w.sym.replace('KRW-',''))).join(', '):'')+'</div>';
  h+='<h3>최근 상장폐지 공지 (바이낸스 현물)</h3>'+(M.delist.length?M.delist.map(d=>'<div class="reason">'+day(d.t)+' '+esc(d.coins.join(', '))+'</div>').join(''):'<div class="empty">최근 2주 없음</div>');
  h+='<h3>출처 상태</h3><table><tr><th></th><th>신호</th><th>주기</th><th>마지막 성공</th></tr>'+M.groups.map(x=>'<tr><td>'+mkHealth(x,DATA.now)+'</td><td>'+esc(x.name)+(x.errors.length?'<div class="meta">일부 출처 실패: '+esc(errText(x.errors.join(', ')))+'</div>':'')+'</td><td class="meta">'+(x.everyMin>=60?x.everyMin/60+'시간':x.everyMin+'분')+'</td><td class="meta">'+kst(x.at)+'</td></tr>').join('')+'</table>';
  h+='<div class="meta" style="margin-top:6px">✓ 정상 · △ 일부 출처 실패 · ✗ 실패 또는 오래됨. 업비트 공지 게시판과 CNN 공포탐욕은 자동 접속을 막아 쓰지 않습니다(업비트 공지는 공식 텔레그램으로 대신). 입출금 상태는 업비트가 공개하지 않아 빗썸 공개 정보로 대신합니다. <a href="/probe">출처 접속 시험 페이지(기술용)</a></div></div>';return h}
function viewData(){const d=DATA.data;const st=h=>{const ok=(h.last_ok||0)>=(h.last_err||0);return '<span class="ck '+(ok?'ok':'no')+'">'+(ok?'✓':'✗')+'</span>'};
  let h='<div class="card" id="ncard">'+(NS?notifyCard(NS):'<h3 style="margin-top:0">알림 설정 (텔레그램)</h3><div class="skel"></div><div class="skel" style="width:60%"></div>')+'</div>'+marketCard()+'<div class="card"><h3 style="margin-top:0">시세 수집 상태</h3><table><tr><th>구분</th><th>마지막 완성 봉</th><th class="r">범위</th></tr><tr><td>국내 일봉</td><td>'+day(d.ready.krx)+'</td><td class="r meta">'+d.coverage.krx.symbols+'종목 · '+day(d.coverage.krx.from)+'~</td></tr><tr><td>코인 일봉</td><td>'+day(d.ready.crypto1d)+'</td><td class="r meta">'+d.coverage.crypto1d.symbols+'종목 · '+day(d.coverage.crypto1d.from)+'~</td></tr><tr><td>코인 1시간봉</td><td>'+kst(d.ready.crypto1h)+'</td><td class="r meta">'+d.coverage.crypto1h.symbols+'종목</td></tr></table>';
  h+='<h3>출처별 상태</h3><table><tr><th></th><th>출처</th><th>마지막 성공</th><th>마지막 오류</th></tr>'+d.health.map(x=>{const ok=(x.last_ok||0)>=(x.last_err||0);return '<tr><td>'+st(x)+'</td><td>'+esc(srcName(x.source))+'</td><td class="meta">'+kst(x.last_ok)+'</td><td class="meta">'+(x.last_err?kst(x.last_err)+'<br>'+esc(errText(x.err))+(ok?' · 그 뒤 다시 정상':''):'-')+'</td></tr>'}).join('')+'</table><details data-k="srcraw"><summary class="meta" style="cursor:pointer">원래 이름·오류 코드 보기(고칠 때 쓰는 기술 정보)</summary><div class="meta">'+d.health.map(x=>esc(x.source)+(x.err?' — '+esc(x.err):'')).join('<br>')+'</div></details>';
  h+='<h3>연결된 데이터</h3><ul class="checks"><li><span class="ck '+(d.sources.krxKey?'ok':'no')+'">'+(d.sources.krxKey?'✓':'–')+'</span>KRX 공식 API 키</li><li><span class="ck '+(d.sources.dataGoKr?'ok':'no')+'">'+(d.sources.dataGoKr?'✓':'–')+'</span>공공데이터포털 키</li><li><span class="ck '+(d.sources.naver?'ok':'no')+'">'+(d.sources.naver?'✓':'–')+'</span>네이버 공개 차트(비공식, 예비용)</li><li><span class="ck ok">✓</span>업비트 공개 시세(키 없음)</li><li><span class="ck '+(d.sources.telegram?'ok':'no')+'">'+(d.sources.telegram?'✓':'–')+'</span>텔레그램 알림 '+(d.sources.telegram?'<button class="ghost" id="tg">테스트 보내기</button>':'(텔레그램-연결.cmd 로 설정)')+'</li><li><span class="ck ok">✓</span>뉴스 거부권: '+esc(d.sources.newsVeto==='none'?'꺼짐(항상 "거부 없음")':d.sources.newsVeto==='ai'?(d.sources.ai?'AI가 판단(비교 장부에서만 적용)':'AI 연결 대기 중'):d.sources.newsVeto)+'</li></ul>';
  h+='<h3>뉴스·지표 피드</h3><table><tr><th></th><th>피드</th><th class="r">최근 3일</th></tr>'+d.feeds.map(f=>{const c=d.feedCounts.find(x=>x.source===f.id);const hh=d.health.find(x=>x.source==='feed:'+f.id);const ok=f.enabled&&hh&&(hh.last_ok||0)>=(hh.last_err||0);return '<tr><td><span class="ck '+(ok?'ok':'no')+'">'+(f.enabled?(ok?'✓':'✗'):'–')+'</span></td><td>'+esc(f.name)+(f.enabled?'':' <span class="meta">('+esc(f.needs)+' 키 필요)</span>')+(hh&&hh.err&&!ok?'<div class="meta">'+esc(errText(hh.err))+'</div>':'')+'</td><td class="r num">'+(c?c.n+'건':'-')+'</td></tr>'}).join('')+'</table>';
  h+='<div class="notice">AI 판단: '+(d.sources.ai?'켜짐 (Cloudflare의 무료 AI) — 하루 4번(6시간마다) 뉴스·지표를 읽고 점수를 매기며, AI 비교 장부에서만 새로 사는 양을 0.5~1배로 조절합니다.':'<b>꺼짐</b> — AI 연결이 아직 배포되지 않아 "AI 판단" 장부는 규칙 전략과 똑같이 움직입니다(효과 없음).')+(d.aiAudit.length?'<br>최근 호출: '+d.aiAudit.map(a=>kst(a.t)+(a.ok?' 성공':' 실패('+esc(errText(a.note||''))+')')).join(', '):'')+(d.sources.ai?'<br><span class="meta">쓰는 모델: '+esc(String(d.sources.ai).split('/').pop())+'</span>':'')+'</div>';h+=(d.research?'<div class="notice">주간 자동 연구: '+(!d.research.url?'<b>꺼짐</b> (연구 서버 주소가 아직 설정되지 않음)':d.research.last?'마지막 반영 '+kst(d.research.last.at)+' — 과거 검증 '+d.research.last.backtests+'개, 새로 만든 변형 '+d.research.last.variants+'개':'켜짐 — 첫 결과 기다리는 중 (매주 일요일 새벽 실행)')+(d.research.error?' · 최근 확인 오류: '+esc(errText(d.research.error)):'')+'</div>':'');
  if(d.universe.length)h+='<div class="meta">코인 수집 대상: '+d.universe.map(u=>esc(u.name)).join(', ')+'</div>';
  const a=DATA.assumptions;h+='</div><div class="card"><h3 style="margin-top:0">비용 가정</h3><table><tr><td>국내 수수료</td><td class="r num">'+pabs(a.krxCommission,3)+' (매수·매도 각각)</td></tr><tr><td>국내 주식 매도세</td><td class="r num">'+pabs(a.krxSellTaxStock,2)+'</td></tr><tr><td>국내 ETF 매도세</td><td class="r num">'+pabs(a.krxSellTaxEtf,2)+' ⚠️</td></tr><tr><td>업비트 수수료</td><td class="r num">'+pabs(a.upbitFee,2)+' · 최소 '+won(a.upbitMinOrder)+'</td></tr><tr><td>미끄러짐(불리한 체결)</td><td class="r num">국내 '+pabs(a.slippage.krx,2)+' · 코인 '+pabs(a.slippage.crypto,2)+'</td></tr>'+(a.dist?'<tr><td>ETF 분배금</td><td class="r">'+day(a.dist.from)+' 분배락부터 지급일에 받은 것으로 셈(세금 '+pabs(a.dist.tax,1)+' 뺌) · 그 전 것은 안 셈<div class="meta">자료: ETFro(KG제로인)'+(a.dist.ok?' · 마지막 확인 '+kst(a.dist.ok):' · 아직 못 받음')+'</div></td></tr>':'')+'</table><div class="notice">⚠️ '+esc(a.etfTaxNote)+'</div></div>';return h}
// ---- 알림 설정 (owner-only; POST JSON same-origin) ----
let NS=null;const TIMES=[];for(let i=0;i<144;i++)TIMES.push(String(Math.floor(i/6)).padStart(2,'0')+':'+String(i%6*10).padStart(2,'0'));
const tsel=(name,v,label)=>'<select name="'+name+'" aria-label="'+label+'">'+TIMES.map(t=>'<option'+(t===v?' selected':'')+'>'+t+'</option>').join('')+'</select>';
const CATS=[['lifecycle','승격·중단','전략이 실거래 후보가 되거나 멈출 때'],['crypto','코인 위험 신호','청산 전용·알트 보류 같은 경보'],['data','데이터 오류','시세·지표 수집이 실패할 때']];
const MODES=[['instant','즉시'],['summary','요약에 포함'],['off','끄기']];
function notifyCard(n){const s=n.settings;const times=s.summaryTimes.length?s.summaryTimes:[];
  let h='<h3 style="margin-top:0">알림 설정 (텔레그램)</h3>';
  h+='<div class="meta">'+(n.telegram?'<span class="ck ok">✓</span>텔레그램 연결됨':'<span class="ck no">–</span>텔레그램 미연결 — 배포 스크립트의 텔레그램 연결을 먼저 하세요')+'</div>';
  h+='<div class="meta">다음 요약: '+(n.next.length?esc(n.next[0].at)+(n.next[0].deferred?' (방해 금지 뒤)':''):'없음')+(n.queued?' · 요약 대기 중 알림 '+n.queued+'건':'')+'</div>';
  h+='<form class="nf" id="nform"><div><div class="lbl">알림 방식 <span class="meta">(봇에 "조용히"·"자세히"라고 보내도 바뀌어요)</span></div><div class="opt long"><label><input type="radio" name="style" value="simple"'+(s.style==='simple'?' checked':'')+'>간단히 — 하루 한 통(가족 계좌 가상 수익률·들고 있는 것) + 월요일 결론 + 고장·보안</label><label><input type="radio" name="style" value="detail"'+(s.style!=='simple'?' checked':'')+'>자세히 — 장부별 숫자와 아래 알림 전부</label></div>'+(s.style==='simple'?'<div class="meta">간단히일 때는 아래 "일이 생겼을 때 알림"은 쓰지 않아요(연구실 [기록] 탭에서 봐요).</div>':'')+'</div><div><div class="lbl">하루 요약 시각<span class="meta">(한국 시간 · 10분 단위 · 최대 4개)</span></div><div class="trow" id="tlist">'+times.map((t,i)=>'<span class="t">'+tsel('time',t,'요약 시각 '+(i+1))+'<button type="button" class="ghost" data-rm="'+i+'" aria-label="이 시각 빼기">×</button></span>').join('')+(times.length<4?'<button type="button" class="ghost" id="tadd">+ 시각 추가</button>':'')+'</div>'+(times.length?'':'<div class="meta">하루 요약을 보내지 않습니다.</div>')+'</div>';
  h+='<div><div class="lbl">요약 보내는 날</div><div class="opt"><label><input type="radio" name="days" value="weekdays"'+(s.summaryDays==='weekdays'?' checked':'')+'>평일만</label><label><input type="radio" name="days" value="daily"'+(s.summaryDays==='daily'?' checked':'')+'>매일</label></div></div>';
  h+='<div><div class="lbl">일이 생겼을 때 알림</div><div style="display:grid;gap:10px">'+CATS.map(([k,name,sub])=>'<div class="crow"><div class="n">'+name+' <span class="meta">'+sub+'</span></div><div class="opt">'+MODES.map(([m,lab])=>'<label><input type="radio" name="ev_'+k+'" value="'+m+'"'+(s.events[k]===m?' checked':'')+'>'+lab+'</label>').join('')+'</div></div>').join('')+'</div></div>';
  h+='<div><label class="sw"><input type="checkbox" name="quiet"'+(s.quiet.enabled?' checked':'')+'>방해 금지 시간</label><div class="trow" style="margin-top:6px">'+tsel('qs',s.quiet.start,'방해 금지 시작')+'<span class="meta">부터</span>'+tsel('qe',s.quiet.end,'방해 금지 끝')+'<span class="meta">까지</span></div><div class="meta">이 시간에 생긴 즉시 알림은 다음 하루 요약에 함께 보냅니다. 요약 시각이 이 시간에 걸리면 끝나는 시각에 보냅니다.</div></div>';
  h+='<div class="trow"><button class="pri" type="submit">저장</button><button type="button" class="ghost" id="ntest"'+(n.telegram?'':' disabled')+'>테스트 보내기</button><button type="button" class="ghost" id="nsum"'+(n.telegram?'':' disabled')+'>요약 미리보기 보내기</button><span class="meta" id="nmsg" role="status"></span></div></form>';
  return h}
function readForm(f){const fd=new FormData(f);const ev={};CATS.forEach(([k])=>ev[k]=fd.get('ev_'+k));
  return {summaryTimes:fd.getAll('time'),summaryDays:fd.get('days'),events:ev,quiet:{enabled:fd.get('quiet')==='on',start:fd.get('qs'),end:fd.get('qe')},style:fd.get('style')||undefined}}
async function postJson(url,body){const r=await fetch(url,{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify(body)});let d=null;try{d=await r.json()}catch(e){}if(!r.ok)throw new Error((d&&d.error)||('서버 응답 '+r.status));return d}
function wireNotify(){const c=$('#ncard');if(!c||!NS)return;c.innerHTML=notifyCard(NS);const f=$('#nform');const msg=t=>{$('#nmsg').textContent=t};
  f.addEventListener('input',()=>{NDIRTY=true});f.addEventListener('change',()=>{NDIRTY=true});
  const redraw=(s)=>{NS={...NS,settings:s};wireNotify();NDIRTY=true};
  const add=$('#tadd');if(add)add.addEventListener('click',()=>{const s=readForm(f);const t=['08:40','16:00','12:00','20:00','09:00'].find(x=>!s.summaryTimes.includes(x))||'12:10';s.summaryTimes.push(t);redraw(s)});
  f.querySelectorAll('[data-rm]').forEach(b=>b.addEventListener('click',()=>{const s=readForm(f);s.summaryTimes.splice(+b.dataset.rm,1);redraw(s)}));
  f.addEventListener('submit',async e=>{e.preventDefault();const btn=f.querySelector('button[type=submit]');btn.disabled=true;msg('저장하는 중…');
    try{const r=await postJson('/api/notify/settings',{settings:readForm(f)});NS=r.status;NDIRTY=false;wireNotify();$('#nmsg').textContent='저장했어요 ✓'}catch(err){msg(err.message)}finally{btn.disabled=false}});
  const t=$('#ntest');if(t)t.addEventListener('click',async()=>{msg('보내는 중…');try{const r=await postJson('/api/notify/test',{mode:'test'});msg(r.sent?'보냄 ✓':(r.error||'보내지 못했어요'))}catch(err){msg(err.message)}});
  const sm=$('#nsum');if(sm)sm.addEventListener('click',async()=>{msg('보내는 중…');try{const r=await postJson('/api/notify/test',{mode:'summary'});msg(r.sent?'요약 미리보기를 보냈어요 ✓':(r.error||'보내지 못했어요'))}catch(err){msg(err.message)}})}
async function loadNotify(){if(NS){wireNotify();return}try{const r=await fetch('/api/notify/settings',{cache:'no-store',credentials:'same-origin'});if(!r.ok)throw new Error('서버 응답 '+r.status);NS=await r.json();if(TAB==='data')wireNotify()}
  catch(e){const c=$('#ncard');if(c)c.innerHTML='<h3 style="margin-top:0">알림 설정 (텔레그램)</h3><div class="empty">설정을 불러오지 못했습니다. ('+esc(e.message)+') <button class="ghost" id="nretry">다시</button></div>';const b=$('#nretry');if(b)b.addEventListener('click',()=>{NS=null;loadNotify()})}}
function nextMon(w){const d=new Date(String(w)+'T00:00:00Z');if(isNaN(d))return '다음 월요일';d.setUTCDate(d.getUTCDate()+7);return d.toISOString().slice(0,10)+' 아침'}
function logRuns(E){const hot=e=>/^🌡️ 코인 시장 (신호\(|과열·이상 신호 해제)/.test(e.message||'');const out=[];for(let i=0;i<E.length;){if(!hot(E[i])){out.push({e:E[i]});i++;continue}let j=i;while(j<E.length&&hot(E[j]))j++;const run=E.slice(i,j);if(run.length>=3)out.push({run});else run.forEach(e=>out.push({e}));i=j}return out}
function viewLog(){const row=e=>'<tr><td class="meta num" style="width:110px">'+kst(e.t)+'</td><td class="reason">'+esc(e.message)+'</td></tr>';
  let firstRun=true;const grp=(r,k)=>{const isNow=firstRun;firstRun=false;const on=r.filter(e=>!/해제/.test(e.message)),off=r.length-on.length;const by={};on.forEach(e=>{const m=(e.message||'').match(/신호\((.*)\)\s*→/);if(!m)return;m[1].split(/,\s*/).forEach(part=>{const q=part.match(/^(.+?)\s*([+-][\d.]+)%$/);if(!q)return;(by[q[1]]=by[q[1]]||[]).push(parseFloat(q[2]))})});const act=((on[0]||{}).message||'').split('→').pop().trim();const what=Object.keys(by).map(k=>{const a=by[k],lo=Math.min(...a),hi=Math.max(...a);return esc(k)+' '+(lo===hi?pct(lo/100):pct(lo/100)+'~'+pct(hi/100))});const last=r[0];
    return '<tr><td class="meta num" style="width:110px">'+kst(r[r.length-1].t)+'<br>~ '+kst(last.t)+'</td><td class="reason">🌡️ 코인 시장 과열 신호가 <b>'+on.length+'번 켜지고 '+off+'번 꺼졌어요</b>'+(what.length?' ('+what.join(' · ')+')':'')+' — 기준선 근처에서 오르내려 생긴 반복이에요. 켜져 있는 동안은 코인 전략이 새로 사는 양만 줄이거나 멈춰요(이미 가진 것을 팔지는 않아요).<br>'+(isNow?'지금':'이 묶음 끝')+': '+(/해제/.test(last.message)?'꺼짐(새 매수량 원래대로)':'켜짐('+esc(act||'새 매수 줄임')+')')+'<details data-k="log'+k+'"><summary class="meta" style="cursor:pointer">하나씩 보기('+r.length+'줄)</summary><table>'+r.map(row).join('')+'</table></details></td></tr>'};
  return '<div class="card"><h3 style="margin-top:0">최근 기록</h3>'+(DATA.events.length?'<table>'+logRuns(DATA.events).map(x=>x.run?grp(x.run,x.run[0].t):row(x.e)).join('')+'</table>':'<div class="empty">아직 기록이 없습니다.</div>')+'</div>'}
// 2026-12-25 #F-046: 화면 말은 사용자 말대로 하나로('가짜 돈'·'실제 돈'이 섞여 있었음)
const sayMoney=h=>String(h).replace(/가짜 돈/g,'가상 돈').replace(/실제 돈/g,'진짜 돈');
function render(){for(const k in CURVES)delete CURVES[k];const v=(MORE.includes(TAB)?subNav():'')+{rank:viewRank,rules:viewRules,family:viewFamily,life:viewLife,alloc:viewAlloc,data:viewData,log:viewLog,more:viewMore}[TAB]();const m=$('#main');m.innerHTML=sayMoney(v);wireCharts(m,CURVES);
  const mb=$('#mbar');if(mb)mb.addEventListener('click',()=>{TAB='data';render();window.scrollTo(0,0)});
  const tg=$('#tg');if(tg)tg.addEventListener('click',async()=>{try{const r=await fetch('/api/admin/test-telegram',{method:'POST'});tg.textContent=(await r.json()).sent?'보냄 ✓':'실패'}catch(e){tg.textContent='실패'}});
  if(TAB==='data')loadNotify();
  wireAsk(m);if(TAB==='family')wireFamily(m);
  m.querySelectorAll('[data-gotab]').forEach(b=>b.addEventListener('click',()=>{TAB=b.dataset.gotab;NDIRTY=false;safeRender();window.scrollTo(0,0)}));
  m.querySelectorAll('.strat').forEach(el=>el.addEventListener('click',e=>{if(e.target.closest('.detail'))return;el.classList.toggle('open');wireCharts(el,CURVES)}));
  m.querySelectorAll('[data-lsort]').forEach(b=>b.addEventListener('click',()=>{LSORT=b.dataset.lsort;safeRender()}));const la=$('#lall');if(la)la.addEventListener('click',()=>{LALL=!LALL;safeRender()});
  m.querySelectorAll('.subnav button').forEach(b=>b.addEventListener('click',()=>{TAB=b.dataset.sub;NDIRTY=false;safeRender();window.scrollTo(0,0)}));
  document.querySelectorAll('nav button').forEach(b=>b.classList.toggle('on',b.dataset.tab===TAB||(b.dataset.tab==='more'&&MORE.includes(TAB))))}
// 2026-12-06 #F-021 ③: 처음 보는 사람에게 필요 없는 탭 셋(수명주기·운용 매니저·데이터·비용)을 [자세히] 한 칸 아래로.
const MORE=['more','life','alloc','data'],SUBS=[['life','수명주기','전략이 1·2·3단계 중 어디까지 왔는지'],['alloc','운용 매니저','기준을 넘은 전략끼리 가짜 돈을 어떻게 나눌지(지금은 비교용만)'],['data','데이터·비용','시세·뉴스를 잘 모으고 있는지, 알림 설정, 무료 한도']];
function subNav(){return '<div class="subnav">'+SUBS.map(x=>'<button type="button" data-sub="'+x[0]+'"'+(TAB===x[0]?' class="on"':'')+'>'+x[1]+'</button>').join('')+'</div>'}
function viewMore(){return '<div class="card"><h3 style="margin-top:0">자세히</h3><div class="meta">연구실이 안에서 어떻게 돌아가는지 보는 곳이에요. 처음엔 안 봐도 돼요.</div>'+SUBS.map(x=>'<div class="reason" style="margin:8px 0"><b>'+x[1]+'</b> — '+x[2]+'</div>').join('')+'</div>'}
// ---- robust loading: friendly message + retry with backoff, keep last good data (memory + localStorage) ----
const LS='fip:overview:v1',REFRESH_MS=2*60*1000;let LOADING=false,FAILS=0,TIMER=null,LAST_TRY=0,STALE=false,NDIRTY=false;
function agoText(t){if(!t)return'';const m=Math.max(0,Math.round((Date.now()/1000-t)/60));return m<1?'방금':m<60?m+'분 전':Math.floor(m/60)+'시간 '+(m%60)+'분 전'}
function hhmm(t){return kst(t).slice(11,16)}
function setUpd(){if(!DATA){return}const g=$('#glance');if(g&&g.parentNode){g.outerHTML=sayMoney(glanceCard());const g2=$('#glance');if(g2)wireCharts(g2,CURVES)}const t=DATA.cachedAt||DATA.now;$('#upd').textContent='갱신 '+hhmm(t)+' ('+agoText(t)+')'+(STALE?' · 저장된 자료':'')+(DATA.market&&DATA.market.krxOpen?' · 국내장 열림':'')}
function banner(msg){const b=$('#banner');if(!msg){b.classList.remove('on');b.innerHTML='';return}b.innerHTML=esc(msg)+' <button class="ghost" id="retry">지금 다시</button>';b.classList.add('on');$('#retry').addEventListener('click',()=>load(true))}
function plan(ms){clearTimeout(TIMER);TIMER=null;if(document.visibilityState==='visible')TIMER=setTimeout(()=>load(),ms)}
function valid(d){return d&&typeof d==='object'&&Array.isArray(d.strategies)&&d.data&&d.market}
async function load(manual){if(LOADING)return;LOADING=true;LAST_TRY=Date.now();$('#spin').classList.add('on');
  try{const ctl=new AbortController();const to=setTimeout(()=>ctl.abort(),25000);let r;
    try{r=await fetch('/api/overview',{cache:'no-store',credentials:'same-origin',signal:ctl.signal})}finally{clearTimeout(to)}
    if(r.status===401){location.reload();return}
    const ct=r.headers.get('content-type')||'';if(!r.ok||ct.indexOf('json')<0)throw new Error(r.status===503||r.status>=520?'서버가 잠시 바쁩니다':'서버 응답 '+r.status);
    let d;try{d=await r.json()}catch(e){throw new Error('응답을 읽지 못했습니다')}
    if(!valid(d))throw new Error(d&&d.error?'서버 오류':'응답 형식이 올바르지 않습니다');
    DATA=plainData(d);STALE=false;FAILS=0;banner('');try{localStorage.setItem(LS,JSON.stringify(d))}catch(e){}
    if(!((TAB==='data'||TAB==='family')&&NDIRTY)&&!ASKING&&!(document.activeElement&&document.activeElement.closest&&document.activeElement.closest('form[data-ask]')&&document.activeElement.value))safeRender();setUpd();plan(REFRESH_MS)}
  catch(e){FAILS++;const wait=Math.min(120,5*Math.pow(2,FAILS-1));
    if(!DATA){try{const c=JSON.parse(localStorage.getItem(LS)||'null');if(valid(c)){DATA=plainData(c);STALE=true;safeRender();setUpd()}}catch(_){}}
    banner((e&&e.name==='AbortError'?'서버 응답이 너무 늦습니다':(e&&e.message)||'연결 문제')+'. '+wait+'초 뒤 자동으로 다시 시도합니다.'+(DATA?' 아래는 마지막으로 받은 자료입니다.':''));
    if(!DATA)$('#main').innerHTML='<div class="card"><div class="empty">아직 자료를 받지 못했습니다. 잠시 뒤 자동으로 다시 시도합니다.</div><div class="skel"></div><div class="skel" style="width:70%"></div></div>';
    if(DATA)setUpd();plan(wait*1000)}
  finally{LOADING=false;$('#spin').classList.remove('on')}}
function safeRender(){const open=[...document.querySelectorAll('.strat.open')].map(el=>el.dataset.id);const openD=[...document.querySelectorAll('details[data-k][open]')].map(el=>el.dataset.k);const y=window.scrollY;
  try{render();openD.forEach(k=>{const el=document.querySelector('details[data-k="'+CSS.escape(k)+'"]');if(el)el.open=true});open.forEach(id=>{const el=document.querySelector('.strat[data-id="'+CSS.escape(id)+'"]');if(el){el.classList.add('open');wireCharts(el,CURVES)}});window.scrollTo(0,y)}
  catch(e){$('#main').innerHTML='<div class="card"><div class="empty">화면을 그리는 중 문제가 생겼습니다. [새로고침]을 눌러 주세요.</div></div>'}}
document.querySelectorAll('nav button').forEach(b=>b.addEventListener('click',()=>{TAB=b.dataset.tab;NDIRTY=false;if(DATA)safeRender()}));
$('#refresh').addEventListener('click',()=>load(true));
const THEMES=['light','dark','auto'],TLABEL={light:'밝게',dark:'어둡게',auto:'자동'};function curTheme(){const d=document.documentElement;return(d&&d.getAttribute('data-theme'))||'light'}function showTheme(){const b=$('#theme');if(b)b.textContent='화면: '+TLABEL[curTheme()]}showTheme();$('#theme').addEventListener('click',()=>{const n=THEMES[(THEMES.indexOf(curTheme())+1)%3];if(document.documentElement)document.documentElement.setAttribute('data-theme',n);try{localStorage.setItem('fip:theme',n)}catch(e){}showTheme();if(DATA)safeRender()});
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'){if(Date.now()-LAST_TRY>30000)load();else plan(REFRESH_MS)}else{clearTimeout(TIMER);TIMER=null}});
window.addEventListener('focus',()=>{if(Date.now()-LAST_TRY>30000)load()});
window.addEventListener('online',()=>load());
setInterval(setUpd,30000);
try{const c=JSON.parse(localStorage.getItem(LS)||'null');if(valid(c)){DATA=plainData(c);STALE=true;safeRender();setUpd()}}catch(e){}
load();
`;

export function dashboardHtml() {
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="color-scheme" content="light">${THEME_HEAD}<meta name="robots" content="noindex"><title>모의투자 연구실</title><style>${themed(CSS)}</style></head><body><div class="wrap">
<header><div class="logo">모의</div><div><h1>모의투자 연구실</h1><div class="sub"><span id="upd">불러오는 중…</span><span class="spin" id="spin" aria-hidden="true"></span></div></div><span class="paper-badge">가상 돈 · 실제 주문 없음</span></header>
<nav><button data-tab="rank" class="on">결론·순위</button><button data-tab="rules">기준·질문</button><button data-tab="family">가족</button><button data-tab="log">기록</button><button data-tab="more">자세히</button></nav>
<div class="banner" id="banner" role="alert"></div>
<main id="main"><div class="card"><div class="empty">불러오는 중…</div><div class="skel"></div><div class="skel" style="width:80%"></div><div class="skel" style="width:60%"></div></div></main>
<footer>이 화면은 학습·검증용 모의투자 기록입니다. 투자 권유가 아니며, 과거·모의 성과가 미래 수익을 보장하지 않습니다. 이 프로그램은 증권사·거래소에 주문을 보내는 기능이 없습니다.<br><button class="ghost" id="theme" aria-label="화면 밝기 바꾸기">밝게</button><button class="ghost" id="refresh">새로고침</button> <form method="post" action="/logout" style="display:inline"><button class="ghost">로그아웃</button></form></footer>
</div><script>${JS}</script></body></html>`;
}

export function loginHtml(msg) {
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light">${THEME_HEAD}<meta name="robots" content="noindex"><title>모의투자 연구실 · 로그인</title><style>${themed(CSS)}
.login{max-width:360px;margin:12vh auto;padding:0 16px}input{width:100%;font:inherit;padding:12px;border-radius:12px;border:1px solid var(--line);background:var(--card);color:var(--ink);margin:10px 0}.go{width:100%;padding:12px;border:0;border-radius:12px;background:var(--brand);color:#fff;font:inherit;font-weight:700;cursor:pointer}.err{color:var(--bad);font-size:13px}</style></head><body><div class="login">
<div class="row" style="margin-bottom:14px"><div class="logo">모의</div><div><h1>모의투자 연구실</h1><div class="sub">주인 전용 · 가상 돈 · 실제 주문 없음</div></div></div>
<form class="card" method="post" action="/login"><label for="pw" style="font-size:13px;font-weight:600">관리자 비밀번호</label><input id="pw" type="password" name="password" autocomplete="current-password" required autofocus>${msg ? `<div class="err">${msg.replace(/[<>&]/g, '')}</div>` : ''}<button class="go">들어가기</button></form>
</div></body></html>`;
}

'use strict';
// 用 cookie 里现成的 bd-web-sign-page-guard 构造 guard 头（浏览器已算好，不重新签名）
const crypto = require('crypto');
const DT = require('../lib/dtrait.js');
const HOME = 'https://www.douyin.com';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/155.0.0.0 Safari/537.36';
const PATH = '/aweme/v1/web/comment/publish';
const un = s => { try { return decodeURIComponent(String(s)); } catch (e) { return String(s); } };
function jarOf(raw) { const o = {}; for (const kv of String(raw).split(/;\s*/)) { const i = kv.indexOf('='); if (i > 0) o[kv.slice(0,i).trim()] = kv.slice(i+1).trim(); } return o; }
async function main() {
  const ck = process.env.DY_COOKIE; const j = jarOf(ck);
  const wsg = JSON.parse(un(Buffer.from(un(j['bd-web-sign-page-guard']), 'base64').toString('utf8')));
  console.log('wsg ts', wsg.timestamp, 'now', Math.floor(Date.now()/1000), 'delta', Math.floor(Date.now()/1000)-wsg.timestamp);
  // 现成 client-data
  const cdObj = { ts_sign: wsg.ts_sign, req_content: wsg.req_content, req_sign: wsg.req_sign,
    timestamp: wsg.timestamp };
  if (wsg.t_trust != null) cdObj.t_trust = wsg.t_trust;
  const clientData = Buffer.from(JSON.stringify(cdObj), 'utf8').toString('base64');
  const blob = DT.buildBlob(DT.profile(), 0);
  const dt = DT.buildSessionDtrait(PATH, blob);
  const ab = await import('../vendor/abogus.mjs');
  const ENV = { aid:6383, pageId:11881, userAgent:UA, platform:'Win32',
    screen:{width:2560,height:1440,availWidth:2560,availHeight:1440},
    viewport:{innerWidth:2560,innerHeight:1440,outerWidth:2560,outerHeight:1440},
    probe:1, track:8, random:[132,1,1,0,1], tampered:true, browser:'Chrome' };
  const fp = j.s_v_web_id||'', uifid = j.UIFID||'', ms = 'M'+crypto.randomBytes(75).toString('base64').slice(0,150);
  const sp = new URLSearchParams();
  const add=(k,v)=>sp.append(k,v);
  add('app_name','aweme');add('enter_from','video_detail');add('previous_page','video_detail');
  add('device_platform','webapp');add('aid','6383');add('channel','channel_pc_web');
  add('pc_client_type','1');add('pc_libra_divert','Windows');add('update_version_code','170400');
  add('support_h265','1');add('support_dash','1');add('version_code','170400');add('version_name','17.4.0');
  add('cookie_enabled','true');add('screen_width','2560');add('screen_height','1440');
  add('browser_language','zh-CN');add('browser_platform','Win32');add('browser_name','Chrome');
  add('browser_version','155.0.0.0');add('browser_online','true');add('engine_name','Blink');
  add('engine_version','155.0.0.0');add('os_name','Windows');add('os_version','10');
  add('cpu_core_num','20');add('device_memory','32');add('platform','PC');add('downlink','10');
  add('effective_type','4g');add('round_trip_time','50');add('webid','7716013904719234596');
  if(uifid)add('uifid',uifid);add('verifyFp',fp);add('fp',fp);add('msToken',ms);
  const data = { aweme_id: process.argv[2]||'7716375427962423994', comment_send_celltime:0,
    comment_video_celltime:0, one_level_comment_rank:-1, paste_edit_method:'non_paste',
    text: process.argv[3]||'拍得真不错', text_extra:'[]' };
  const bodyStr = Object.entries(data).map(([k,v])=>k+'='+encodeURIComponent(v)).join('&');
  add('a_bogus', ab.abogus(sp.toString(), bodyStr, {env:ENV}));
  const h = { cookie:ck, 'user-agent':UA, accept:'application/json, text/plain, */*',
    'accept-language':'zh-CN,zh;q=0.9', 'content-type':'application/x-www-form-urlencoded; charset=UTF-8',
    origin:HOME, referer:HOME+'/video/'+data.aweme_id, 'x-secsdk-csrf-token':'DOWNGRADE', uifid,
    'bd-ticket-guard-ree-public-key': wsg.ree_public_key,
    'bd-ticket-guard-version':'2', 'bd-ticket-guard-iteration-version':'1',
    'bd-ticket-guard-web-version': String(wsg.web_version||2),
    'bd-ticket-guard-web-sign-type': String(wsg.web_sign_type||1),
    'bd-ticket-guard-client-data': clientData, 'x-tt-session-dtrait': dt.header };
  const r = await fetch(HOME+PATH+'?'+sp.toString(), {method:'POST', headers:h, body:bodyStr});
  console.log('HTTP', r.status, 'guard', r.headers.get('bd-ticket-guard-result')); console.log('HEADERS', JSON.stringify([...r.headers.entries()]));
  console.log('body', (await r.text()).slice(0,300));
}
main().catch(e=>{console.error('ERR',e.message);process.exit(1)});

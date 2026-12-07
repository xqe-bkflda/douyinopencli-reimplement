'use strict';
/**
 * 用给定 cookie 实测发评论（纯 Node）。
 * 用法: node scripts/test_comment.js <aweme_id> "<text>"
 * 环境: DY_COOKIE=<cookie 原文>
 */
const crypto = require('crypto');
const C = require('../lib/sign_core.js');
const TG = require('../lib/ticket_guard.js');
const DT = require('../lib/dtrait.js');

const HOME = 'https://www.douyin.com';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 '
  + '(KHTML, like Gecko) Chrome/155.0.0.0 Safari/537.36';
const PR = DT.profile();

function jarOf(raw) {
  const o = {};
  for (const kv of String(raw).split(/;\s*/)) {
    const i = kv.indexOf('=');
    if (i > 0) o[kv.slice(0, i).trim()] = kv.slice(i + 1).trim();
  }
  return o;
}
const un = s => { try { return decodeURIComponent(String(s)); } catch (e) { return String(s); } };
const jget = (o, k) => { const v = o[k]; return v === undefined ? '' : v; };

async function fetchCert(ck) {
  const qs = 'aid=6383&type=trait&sdk_version=1.0.0.16&is_from_ttaccountsdk=1';
  const csrf = jget(jarOf(ck), 'passport_csrf_token') || jget(jarOf(ck), 'passport_csrf_token_default');
  const r = await fetch(HOME + '/passport/ticket_guard/get_client_cert/?' + qs, {
    method: 'POST',
    headers: {
      cookie: ck,
      'user-agent': UA,
      'content-type': 'application/x-www-form-urlencoded',
      origin: HOME,
      referer: HOME + '/',
      accept: 'application/json, text/plain, */*',
      'x-tt-passport-csrf-token': csrf,
    },
    body: 'server_data=1,aid=6383',
    redirect: 'manual',
  });
  const t = await r.text();
  let j = {};
  try { j = JSON.parse(t); } catch (e) { throw new Error('cert 非 JSON: ' + t.slice(0, 160)); }
  if (!(j.data || {}).server_cert) throw new Error('取证书失败: ' + t.slice(0, 220));
  return j.data.server_cert;
}

async function main() {
  const awemeId = process.argv[2];
  const text = process.argv[3] || '自动化测试回复，稍后删除';
  const ck = process.env.DY_COOKIE;
  if (!ck) throw new Error('缺 DY_COOKIE');
  const j = jarOf(ck);
  const PATH = '/aweme/v1/web/comment/publish';

  // 1) 自己的密钥对 + 服务端证书 → ecdh
  const kp = TG.generateKeyPair();
  const reePub = TG.reePublicKey(kp.privatePem);
  const cert = await fetchCert(ck);
  const ecdh = TG.deriveEcdhKey(kp.privatePem, cert);
  console.log('ecdh', ecdh.toString('base64'));

  // 2) ticket / ts_sign 来自 cookie
  const ticket = un(j.bd_ticket_guard_ticket);
  const tsSign = un(JSON.parse(un(j.bd_ticket_guard_tssign)).value);
  if (!ticket || !tsSign) throw new Error('cookie 缺 ticket 或 tssign');
  const tTrust = j._bd_ticket_crypt_cookie && un(j._bd_ticket_crypt_cookie) === ticket ? 1 : null;

  // 3) guard 六头
  const ts = Math.floor(Date.now() / 1000);
  const cd = TG.generateClientData(PATH, ticket, tsSign, kp.privatePem, ecdh, ts, tTrust);
  const guard = {
    'bd-ticket-guard-ree-public-key': reePub,
    'bd-ticket-guard-version': '2',
    'bd-ticket-guard-iteration-version': '1',
    'bd-ticket-guard-web-version': String(TG.ticketGuardVersion(tsSign)),
    'bd-ticket-guard-web-sign-type': '1',
    'bd-ticket-guard-client-data': cd.clientData,
  };

  // 4) dtrait 头（strict）
  const blob = DT.buildBlob(PR, 0);
  const dt = DT.buildSessionDtrait(PATH, blob, { sdkVersion: '1.0.0.16' });
  guard['x-tt-session-dtrait'] = dt.header;

  // 5) query（顺序照 cvcat publish_comment）
  const ab = await import('../vendor/abogus.mjs');
  const fp = j.s_v_web_id || '';
  const uifid = j.UIFID || j.UIFID_TEMP || '';
  const webid = (await (async () => {
    const sp = new URLSearchParams();
    for (const [k, v] of [['device_platform', 'webapp'], ['aid', '6383'], ['channel', 'channel_pc_web'],
      ['update_version_code', '170400'], ['pc_client_type', '1'], ['pc_libra_divert', 'Windows'],
      ['support_h265', '1'], ['support_dash', '1'], ['cpu_core_num', '20'], ['version_code', '170400'],
      ['version_name', '17.4.0'], ['cookie_enabled', 'true'], ['screen_width', '2560'],
      ['screen_height', '1440'], ['browser_language', 'zh-CN'], ['browser_platform', 'Win32'],
      ['browser_name', 'Chrome'], ['browser_version', '155.0.0.0'], ['browser_online', 'true'],
      ['engine_name', 'Blink'], ['engine_version', '155.0.0.0'], ['os_name', 'Windows'],
      ['os_version', '10'], ['device_memory', '32'], ['platform', 'PC'], ['downlink', '10'],
      ['effective_type', '4g'], ['round_trip_time', '0'], ['publish_video_strategy_type', '2']]) sp.set(k, v);
    sp.set('verifyFp', fp); sp.set('fp', fp);
    sp.set('a_bogus', ab.abogus(sp.toString(), '', {
      env: { aid: 6383, pageId: 11881, userAgent: UA, platform: 'Win32',
        screen: { width: 2560, height: 1440, availWidth: 2560, availHeight: 1440 },
        viewport: { innerWidth: 2560, innerHeight: 1440, outerWidth: 2560, outerHeight: 1440 },
        probe: 1, track: 8, random: [132, 1, 1, 0, 1], tampered: true, browser: 'Chrome' },
    }));
    const r = await fetch(HOME + '/aweme/v1/web/query/user?' + sp.toString(), {
      headers: { cookie: ck, 'user-agent': UA, accept: 'application/json, text/plain, */*',
        referer: HOME + '/discover' },
    });
    const t = await r.json().catch(() => ({}));
    return t.id || '';
  })());
  console.log('webid', webid);

  const sp = new URLSearchParams();
  const add = (k, v) => sp.append(k, v);
  add('app_name', 'aweme'); add('enter_from', 'video_detail'); add('previous_page', 'video_detail');
  add('device_platform', 'webapp'); add('aid', '6383'); add('channel', 'channel_pc_web');
  add('pc_client_type', '1'); add('pc_libra_divert', 'Windows'); add('update_version_code', '170400');
  add('support_h265', '1'); add('support_dash', '1'); add('version_code', '170400');
  add('version_name', '17.4.0'); add('cookie_enabled', 'true');
  add('screen_width', '2560'); add('screen_height', '1440');
  add('browser_language', 'zh-CN'); add('browser_platform', 'Win32'); add('browser_name', 'Chrome');
  add('browser_version', '155.0.0.0'); add('browser_online', 'true');
  add('engine_name', 'Blink'); add('engine_version', '155.0.0.0');
  add('os_name', 'Windows'); add('os_version', '10');
  add('cpu_core_num', '20'); add('device_memory', '32'); add('platform', 'PC');
  add('downlink', '10'); add('effective_type', '4g'); add('round_trip_time', '50');
  if (webid) add('webid', webid);
  if (uifid) add('uifid', uifid);
  add('verifyFp', fp); add('fp', fp);

  const data = {
    aweme_id: awemeId,
    comment_send_celltime: '0',
    comment_video_celltime: '0',
    one_level_comment_rank: '-1',
    paste_edit_method: 'non_paste',
    text,
    text_extra: '[]',
  };
  const bodyStr = Object.entries(data).map(([k, v]) => k + '=' + encodeURIComponent(v)).join('&');
  add('a_bogus', ab.abogus(sp.toString(), bodyStr, {
    env: { aid: 6383, pageId: 11881, userAgent: UA, platform: 'Win32',
      screen: { width: 2560, height: 1440, availWidth: 2560, availHeight: 1440 },
      viewport: { innerWidth: 2560, innerHeight: 1440, outerWidth: 2560, outerHeight: 1440 },
      probe: 1, track: 8, random: [132, 1, 1, 0, 1], tampered: true, browser: 'Chrome' },
  }));

  const url = HOME + PATH + '?' + sp.toString();
  const h = Object.assign({
    cookie: ck,
    'user-agent': UA,
    accept: 'application/json, text/plain, */*',
    'accept-language': 'zh-CN,zh;q=0.9',
    'content-type': 'application/x-www-form-urlencoded; charset=UTF-8',
    origin: HOME,
    referer: HOME + '/video/' + awemeId,
    'x-secsdk-csrf-token': 'DOWNGRADE',
    uifid,
  }, guard);
  const r = await fetch(url, { method: 'POST', headers: h, body: bodyStr });
  const t = await r.text();
  console.log('HTTP', r.status);
  console.log('guard-result', r.headers.get('bd-ticket-guard-result'));
  console.log('decision', r.headers.get('x-tt-verify-passport-decision'));
  console.log('body', t.slice(0, 600));
}

main().catch(e => { console.error('ERR', e.message); process.exit(1); });

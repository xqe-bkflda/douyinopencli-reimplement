'use strict';
/**
 * 登录态搜索（www.douyin.com）
 *
 * 与 aweme/post、aweme/detail 的 secsdk 签名不同，搜索系接口走的是
 * **bdms 的 a_bogus**（综合搜索风控只认它）。参数顺序、环境档位、UA
 * 三者必须与网页端一致，否则返回 `search_nil_type: "verify_check"`。
 *
 * 关键常量来自对网页端实发的截获（子域 www.douyin.com）：
 *   aid=6383  page_id=11881  version_code=170400  sdk 档位 probe=1 track=8
 *   其余环境字节 random=[132,1,1,0,1]（对应 L40/L41/L42 与 flags）
 */
const fs = require('fs');
const path = require('path');
const os = require('os');

const HOME = 'https://www.douyin.com';
const UA_SEARCH = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 '
  + '(KHTML, like Gecko) Chrome/155.0.0.0 Safari/537.36';

const ENV = {
  aid: 6383,
  pageId: 11881,
  userAgent: UA_SEARCH,
  platform: 'Win32',
  screen: { width: 2560, height: 1440, availWidth: 2560, availHeight: 1440 },
  viewport: { innerWidth: 2560, innerHeight: 1440, outerWidth: 2560, outerHeight: 1440 },
  probe: 1,
  track: 8,
  random: [132, 1, 1, 0, 1],
  tampered: true,
  browser: 'Chrome',
};

let _ab = null;
async function loadAb() {
  if (!_ab) _ab = await import('../vendor/abogus.mjs');
  return _ab;
}

function jar(ck) {
  const o = {};
  for (const kv of String(ck).split(/;\s*/)) {
    const i = kv.indexOf('=');
    if (i > 0) o[kv.slice(0, i).trim()] = kv.slice(i + 1).trim();
  }
  return o;
}

function stateDir() {
  const d = process.env.DY_HOME || path.join(os.homedir(), '.dy');
  try { fs.mkdirSync(d, { recursive: true }); } catch (e) {}
  return d;
}
function readCache(name, ttlMs) {
  try {
    const p = path.join(stateDir(), name);
    const j = JSON.parse(fs.readFileSync(p, 'utf8'));
    if (j && j.v && Date.now() - (j.t || 0) < ttlMs) return j.v;
  } catch (e) {}
  return null;
}
function writeCache(name, v) {
  try {
    fs.writeFileSync(path.join(stateDir(), name), JSON.stringify({ v, t: Date.now() }), { mode: 0o600 });
  } catch (e) {}
}

// 平台公共参数（顺序即网页端实发顺序，不可调换）
function platformParams() {
  return [
    ['device_platform', 'webapp'],
    ['aid', '6383'],
    ['channel', 'channel_pc_web'],
  ];
}
function platformTail() {
  return [
    ['update_version_code', '170400'],
    ['pc_client_type', '1'],
    ['pc_libra_divert', 'Windows'],
    ['support_h265', '1'],
    ['support_dash', '1'],
    ['cpu_core_num', '20'],
    ['version_code', '170400'],
    ['version_name', '17.4.0'],
    ['cookie_enabled', 'true'],
    ['screen_width', '2560'],
    ['screen_height', '1440'],
    ['browser_language', 'zh-CN'],
    ['browser_platform', 'Win32'],
    ['browser_name', 'Chrome'],
    ['browser_version', '155.0.0.0'],
    ['browser_online', 'true'],
    ['engine_name', 'Blink'],
    ['engine_version', '155.0.0.0'],
    ['os_name', 'Windows'],
    ['os_version', '10'],
    ['device_memory', '32'],
    ['platform', 'PC'],
    ['downlink', '10'],
    ['effective_type', '4g'],
    ['round_trip_time', '0'],
    ['publish_video_strategy_type', '2'],
  ];
}

function headers(ck, referer) {
  const j = jar(ck);
  const h = {
    cookie: ck,
    'user-agent': UA_SEARCH,
    accept: 'application/json, text/plain, */*',
    'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8,zh-TW;q=0.7,ja;q=0.6',
    'sec-ch-ua': '"Google Chrome";v="155", "Chromium";v="155", "Not(A:Brand";v="24"',
    'sec-ch-ua-mobile': '?0',
    'sec-ch-ua-platform': '"Windows"',
    'priority': 'u=1, i',
    'sec-fetch-dest': 'empty',
    'sec-fetch-mode': 'cors',
    'sec-fetch-site': 'same-origin',
    referer,
  };
  if (j.UIFID || j.UIFID_TEMP) h.uifid = j.UIFID || j.UIFID_TEMP;
  return h;
}

async function getJson(url, h) {
  const r = await fetch(url, { headers: h });
  const t = await r.text();
  let j = null;
  try { j = JSON.parse(t); } catch (e) {
    const err = new Error('HTTP ' + r.status + ': ' + t.slice(0, 140));
    err.http = r.status;
    throw err;
  }
  return { http: r.status, json: j };
}

// webid：随机值会被搜索静默拒绝，必须向服务端换真值
async function ensureWebid(ck) {
  const cached = readCache('webid.json', 12 * 3600e3);
  if (cached) return cached;
  const j = jar(ck);
  if (j.webid) { writeCache('webid.json', j.webid); return j.webid; }
  const ab = await loadAb();
  const sp = new URLSearchParams();
  for (const [k, v] of platformParams()) sp.set(k, v);
  for (const [k, v] of platformTail()) sp.set(k, v);
  sp.set('verifyFp', j.s_v_web_id || '');
  sp.set('fp', j.s_v_web_id || '');
  sp.set('a_bogus', ab.abogus(sp.toString(), '', { env: ENV }));
  const r = await getJson(HOME + '/aweme/v1/web/query/user?' + sp.toString(),
    Object.assign(headers(ck, HOME + '/discover'), { accept: 'application/json' }));
  const id = (r.json && r.json.id) || '';
  if (!/^\d{10,}$/.test(id)) throw new Error('换 webid 失败: ' + JSON.stringify(r.json).slice(0, 140));
  writeCache('webid.json', id);
  return id;
}

async function ensureMsToken() {
  const cached = readCache('mstoken.json', 20 * 60e3);
  if (cached) return cached;
  const ab = await loadAb();
  const t = await ab.getMsToken('', UA_SEARCH, '/web/common').catch(() => null);
  if (!t) throw new Error('取 msToken 失败');
  writeCache('mstoken.json', t);
  return t;
}

const KIND = {
  general: { api: '/aweme/v1/web/general/search/single/', channel: 'aweme_general', refer: 'general' },
  video: { api: '/aweme/v1/web/search/item/', channel: 'aweme_video_web', refer: 'video' },
  user: { api: '/aweme/v1/web/discover/search/', channel: 'aweme_user_web', refer: 'user' },
};

/**
 * 登录态搜索。
 * @param {string} ck cookie
 * @param {'general'|'video'|'user'} kind
 * @param {string} keyword
 * @param {number} count
 * @param {{offset?:number}} opts
 */
async function search(ck, kind, keyword, count = 10, opts = {}) {
  const cfg = KIND[kind] || KIND.general;
  const j = jar(ck);
  const ab = await loadAb();
  const [webid, msToken] = [await ensureWebid(ck), await ensureMsToken()];
  const fp = j.s_v_web_id || '';
  const offset = String(opts.offset || 0);

  const sp = new URLSearchParams();
  for (const [k, v] of platformParams()) sp.set(k, v);
  sp.set('search_channel', cfg.channel);
  if (kind === 'general') {
    sp.set('enable_history', '1');
    sp.set('filter_selected', '{"sort_type":"0","publish_time":"0","filter_duration":"","search_range":"","content_type":""}');
  }
  sp.set('keyword', keyword);
  sp.set('search_source', kind === 'user' ? 'normal_search' : 'tab_search');
  sp.set('query_correct_type', '1');
  sp.set('is_filter_search', '0');
  sp.set('from_group_id', '');
  sp.set('disable_rs', '0');
  sp.set('offset', offset);
  sp.set('count', String(count));
  sp.set('need_filter_settings', '1');
  sp.set('list_type', 'single');
  if (kind === 'general') sp.set('pc_search_top_1_params', '{"enable_ai_search_top_1":1}');
  sp.set('search_id', '');
  for (const [k, v] of platformTail()) sp.set(k, v);
  sp.set('webid', webid);
  sp.set('msToken', msToken);
  // verifyFp / fp 必须在 a_bogus 之前参与签名（评论接口相反）
  sp.set('verifyFp', fp);
  sp.set('fp', fp);
  sp.set('a_bogus', ab.abogus(sp.toString(), '', { env: ENV }));
  if (j.UIFID || j.UIFID_TEMP) sp.set('uifid', j.UIFID || j.UIFID_TEMP);

  const ref = HOME + '/search/' + encodeURIComponent(keyword) + '?type=' + cfg.refer;
  const r = await getJson(HOME + cfg.api + '?' + sp.toString(), headers(ck, ref));
  const d = r.json || {};
  const nil = (d.search_nil_info || {}).search_nil_type;
  if (nil === 'verify_check') {
    const e = new Error('搜索被风控要求人机验证（verify_check），稍后再试');
    e.code = 'verify_check';
    throw e;
  }
  return { d, nil, webid };
}

module.exports = { search, ensureWebid, ensureMsToken, UA_SEARCH, ENV };
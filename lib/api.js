// api.js — 接口层：登录（扫码/短信）、评论（发/删）、搜索、投稿、上传、读类
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');
const C = require('./sign_core.js');
const DT = require('./dtrait.js');

const HOME = 'https://www.douyin.com';
const B = 'https://creator.douyin.com';
const ECDH_KEY = () => process.env.DY_ECDH_KEY || '';  // 32字节 HKDF 密钥 base64
// 发评论用的 ticket-guard HMAC 密钥（HKDF(ECDH) 派生的固定值，浏览器抓包验证有效）
const COMMENT_ECDH_DEFAULT = 'aGZNFDjzin1iXs2h0nUR8Fql9m/WhtId49q45K9ZLVs=';

// abogus 是 ESM，动态 import 并缓存（CommonJS 里不能静态 import）
let _abogusPromise = null;
function abogusMod() {
  if (!_abogusPromise) _abogusPromise = import('../vendor/abogus.mjs');
  return _abogusPromise;
}
// 评论接口 a_bogus 环境档位：照 2026-12-07 真实浏览器抓包一比一复现。
// Via 浏览器 UA 伪装成 Windows 桌面 Chrome/148，但底层 platform 是 Linux+aarch64、
// 屏幕 381x845。搜索接口另用 search.js 里验证过的 155/Win32 档位，两者不可混用。
const COMMENT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/148.0.0.0 Safari/537.36';
const COMMENT_ENV = Object.assign({}, require('./search.js').ENV, {
  userAgent: COMMENT_UA,
  // platform 必须是 'Linux aarch64'：真实 a_bogus 长度 196，只有这个档位长度吻合（Win32 只有 180）
  platform: 'Linux aarch64',
  screen: { width: 381, height: 845, availWidth: 381, availHeight: 845 },
  viewport: { innerWidth: 381, innerHeight: 845, outerWidth: 381, outerHeight: 845 },
});

// ---------- 会话存取 ----------
function profilePath(dir) { return dir + '/profile.json'; }
function loadProfile(dir) { try { return JSON.parse(fs.readFileSync(profilePath(dir), 'utf8')); } catch (e) { return {}; } }
function saveProfile(dir, prof) { fs.writeFileSync(profilePath(dir), JSON.stringify(prof, null, 1)); }

// ---------- 签名材料持久化（一次导出，永久重签） ----------
// 浏览器里私钥 + ecdh_key 存在跨域存储桥；通过 dy-export-key.user.js 导出后
// 存到 ~/.dy/signing-key.json，之后纯 Node 每次发评论现场用 ecdh_key 重签，
// 不再依赖每日新曲奇，也不需要 DY_ECDH_KEY 环境变量。
function signingKeyPath(dir) { return path.join(dir || (process.env.DY_HOME || path.join(os.homedir(), '.dy')), 'signing-key.json'); }
function loadSigningKey(dir) { try { return JSON.parse(fs.readFileSync(signingKeyPath(dir), 'utf8')); } catch (e) { return {}; } }
function saveSigningKey(dir, obj) {
  const p = signingKeyPath(dir);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const prev = loadSigningKey(dir);
  const merged = Object.assign({}, prev, obj);
  fs.writeFileSync(p, JSON.stringify(merged, null, 1));
  try { fs.chmodSync(p, 0o600); } catch (e) {}
  return merged;
}
// 签名密钥来源优先级：环境变量 DY_ECDH_KEY > 会话 signing-key.json > 兼容旧默认值
function commentEcdhKey(dir) {
  if (process.env.DY_ECDH_KEY) return process.env.DY_ECDH_KEY;
  const sk = loadSigningKey(dir);
  if (sk.ecdh_key) return sk.ecdh_key;
  return COMMENT_ECDH_DEFAULT;
}
// 解析导出脚本的 JSON（可能是剪贴板全文、可能只含 ec_privateKey/ecdh_key）
function normalizeSigningKey(raw) {
  let o = raw;
  if (typeof raw === 'string') {
    try { o = JSON.parse(raw.replace(/^\s*```[\s\S]*?```\s*$/, '$&').trim()); }
    catch (e) { throw new Error('不是合法 JSON'); }
  }
  if (!o || typeof o !== 'object') throw new Error('密钥文件内容不是对象');
  const out = {};
  if (typeof o.ec_privateKey === 'string' && o.ec_privateKey.indexOf('PRIVATE KEY') >= 0) out.ec_privateKey = o.ec_privateKey;
  if (typeof o.ecdh_key === 'string' && o.ecdh_key.length >= 20) out.ecdh_key = o.ecdh_key;
  if (typeof o.host === 'string') out.host = o.host;
  if (!out.ecdh_key && !out.ec_privateKey) throw new Error('JSON 里既没有 ec_privateKey 也没有 ecdh_key');
  out.importedAt = new Date().toISOString();
  return out;
}

// ---------- 通用 cookie-jar 请求（redirect:manual，吸收 set-cookie） ----------
function makeJar() { return {}; }
function jarStr(jar) { return Object.entries(jar).map(([k, v]) => k + '=' + v).join('; '); }
function eatCookies(jar, res) {
  const sc = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
  for (const c of sc) { const kv = c.split(';')[0]; const i = kv.indexOf('='); if (i > 0) jar[kv.slice(0, i).trim()] = kv.slice(i + 1).trim(); }
}

async function rawFetch(url, opt = {}, jar) {
  const h = Object.assign({
    'User-Agent': C.UA, Referer: HOME + '/', 'Accept': 'application/json, text/plain, */*',
    'Accept-Language': 'zh-CN,zh;q=0.9',
  }, opt.headers || {});
  if (jar) h.Cookie = jarStr(jar);
  const r = await fetch(url, Object.assign({}, opt, { headers: h, redirect: 'manual' }));
  if (jar) eatCookies(jar, r);
  return r;
}

// ==================== 读类（www 域，需要 cookie） ====================
// 端点签名分两套，别混：
//   * X-Bogus —— profile/self、profile/other、comment/list、history 等
//   * x-secsdk-web-signature —— aweme/post、aweme/detail（2026 起强制）
//     算法：md5(`${uifid}_${ts}_${SALT}_${urlencode(query)}`)
//     query = 实际发出的参数（含 uifid 与 timestamp）。
//     签名 query 与实际 URL 必须逐字一致，否则 Sign Invalid / Uifid Not Found。
//     uifid 用 cookie 里的 UIFID 原值，截断或改写会被 Validate Error 拒。
async function wwwGet(ck, p, qs) {
  const u = HOME + p + '?' + qs;
  const sg = C.xBogus(u);
  const r = await rawFetch(u + '&X-Bogus=' + encodeURIComponent(sg), {}, parseJar(ck));
  const t = await r.text();
  try { return JSON.parse(t); } catch (e) {
    // 2026 起部分读接口已强制 x-secsdk-web-signature：X-Bogus 只拿到空体，改用 secsdk 重试一次
    const params = qsToParams(qs);
    if (params) { try { return await wwwGetSecsdk(ck, p, params); } catch (e2) {} }
    throw new Error('HTTP ' + r.status + ' 非JSON: ' + t.slice(0, 150));
  }
}

// 把 COMMON+业务参数 的 query 串拆成对象（只用于 secsdk 重签，保持前端参数顺序）
function qsToParams(qs) {
  const out = {};
  for (const kv of String(qs).split('&')) {
    if (!kv) continue;
    const i = kv.indexOf('=');
    const k = decodeURIComponent(i < 0 ? kv : kv.slice(0, i));
    const v = i < 0 ? '' : decodeURIComponent(kv.slice(i + 1));
    out[k] = v;
  }
  return Object.keys(out).length ? out : null;
}

// secsdk 签名读：query = COMMON + params + uifid + timestamp（顺序按插入顺序，和前端一致）
const COMMON_PARAMS = { device_platform: 'webapp', aid: '6383', channel: 'channel_pc_web',
  version_code: '170400', version_name: '17.4.0' };
async function wwwGetSecsdk(ck, p, params) {
  const jar = parseJar(ck);
  const uifid = jar.UIFID || jar.UIFID_TEMP || jar.uifid || '';
  if (!uifid) throw new Error('cookie 缺 UIFID，无法生成 x-secsdk-web-signature');
  const ts = String(Math.floor(Date.now() / 1000));
  const full = Object.assign({}, COMMON_PARAMS, params, { uifid: uifid, timestamp: ts });
  const encoded = Object.entries(full)
    .map(([k, v]) => encodeURIComponent(k) + '=' + encodeURIComponent(v)).join('&');
  const sig = crypto.createHash('md5')
    .update(`${uifid}_${ts}_${C.CONST_MD5}_${encoded}`).digest('hex');
  const u = HOME + p + '?' + encoded + '&x-secsdk-web-signature=' + sig;
  const h = { 'User-Agent': C.UA, Referer: HOME + '/', Accept: 'application/json, text/plain, */*',
    'x-secsdk-web-signature': sig, 'x-secsdk-csrf-token': 'DOWNGRADE', uifid: uifid };
  const r = await rawFetch(u, { headers: h }, jar);
  const t = await r.text();
  try { return JSON.parse(t); } catch (e) { throw new Error('HTTP ' + r.status + ' 非JSON: ' + t.slice(0, 150)); }
}
function parseJar(ck) { const j = {}; C.parseCookie(ck).constructor === Object && Object.entries(C.parseCookie(ck)).forEach(([k, v]) => j[k] = v); return j; }

// 免登录读（评论列表/详情等公开接口可无登录态）
async function publicGet(ck, p, qs) {
  const u = HOME + p + '?' + qs;
  const sg = C.xBogus(u);
  const opt = { headers: {} };
  if (ck) opt.headers.Cookie = ck;
  const r = await rawFetch(u + '&X-Bogus=' + encodeURIComponent(sg), opt, null);
  const t = await r.text();
  try { return JSON.parse(t); } catch (e) { throw new Error('HTTP ' + r.status + ': ' + t.slice(0, 120)); }
}

async function profileSelf(ck) {
  return (await wwwGet(ck, '/aweme/v1/web/user/profile/self/', C.COMMON)).user || {};
}
async function profileOther(ck, secUserId, userId) {
  const q = C.COMMON + (secUserId ? '&sec_user_id=' + secUserId : '') + (userId ? '&user_id=' + userId : '');
  return (await wwwGet(ck, '/aweme/v1/web/user/profile/other/', q)).user || {};
}
async function userPosts(ck, secUserId, cursor = 0, count = 18) {
  return wwwGetSecsdk(ck, '/aweme/v1/web/aweme/post/',
    { sec_user_id: secUserId, max_cursor: String(cursor), count: String(count) });
}
async function userLikes(ck, secUserId, cursor = 0, count = 18) {
  return wwwGet(ck, '/aweme/v1/web/aweme/favorite/', `${C.COMMON}&sec_user_id=${secUserId}&max_cursor=${cursor}&count=${count}`);
}
async function followingList(ck, userId, secUserId, cursor = 0, count = 20) {
  return wwwGet(ck, '/aweme/v1/web/user/following/list/', `${C.COMMON}&user_id=${userId}&sec_user_id=${secUserId}&offset=${cursor}&min_time=0&max_time=0&count=${count}&source_type=2`);
}
async function awemeDetail(ck, awemeId) {
  return wwwGetSecsdk(ck, '/aweme/v1/web/aweme/detail/', { aweme_id: awemeId });
}
async function historyRead(ck, cursor = 0, count = 10) {
  return wwwGet(ck, '/aweme/v1/web/history/read/', `${C.COMMON}&cursor=${cursor}&count=${count}`);
}
async function commentList(ck, awemeId, cursor = 0, count = 20) {
  return wwwGet(ck, '/aweme/v1/web/comment/list/', `${C.COMMON}&aweme_id=${awemeId}&cursor=${cursor}&count=${count}&item_type=0`);
}
async function commentReplyList(ck, awemeId, commentId, cursor = 0, count = 20) {
  return wwwGet(ck, '/aweme/v1/web/comment/list/reply/', `${C.COMMON}&aweme_id=${awemeId}&comment_id=${commentId}&cursor=${cursor}&count=${count}&item_type=0`);
}

// ==================== 写操作节流 ====================
// 抖音对写接口敏感：连发会触发风控。所有写请求之间强制至少间隔 WRITE_COOLDOWN_MS。
const WRITE_COOLDOWN_MS = 1000;
let lastWriteAt = 0;
async function writeCooldown() {
  const wait = WRITE_COOLDOWN_MS - (Date.now() - lastWriteAt);
  if (wait > 0) await new Promise(s => setTimeout(s, wait));
  lastWriteAt = Date.now();
}

// ==================== 评论发布 / 回复 / 删除 ====================
// 发评论参数集来自 2026-12-07 浏览器成功抓包 + 纯 Node 全动态重放验证（status_code 0）。
// 要点：query 用 a_bogus（不是 X-Bogus）；uid=md5(数字uid) 在 a_bogus 之后追加；
//       client-data 用 ticket,path 模式 + aes_sign_safari；dtrait 必须现算；uifid 只在 header + query。
let _uidCache = null;  // 数字 uid 很少变，取一次缓存
function commentUid(ck) {
  if (_uidCache) return _uidCache;
  // 优先从 cookie 里找明确的 uid 键
  for (const k of ['uid', 'UserID', 'uid_tt', 'passport_uid']) {
    const v = C.get(ck, k);
    if (/^\d{6,25}$/.test(v || '')) return (_uidCache = v);
  }
  return null;
}
async function resolveCommentUid(ck) {
  let n = commentUid(ck);
  // 优先从会话签名材料读缓存的数字 uid（ck 里常只有 hex 的 uid_tt，没有纯数字 uid）
  if (!n) { try { const sk = loadSigningKey(); if (sk.uid && /^\d{6,25}$/.test(String(sk.uid))) n = String(sk.uid); } catch (e) {} }
  // 最后才查 profileSelf（写疲劳风控下会返回空），成功后缓存下来避免下次再抖
  if (!n) {
    try {
      const u = await profileSelf(ck);
      if (u && u.uid) {
        n = String(u.uid);
        try { saveSigningKey(null, { uid: n }); } catch (e) {}
      }
    } catch (e) {}
  }
  if (!n) throw new Error('无法确定当前账号 uid（发评论需要 uid=md5(数字uid)）；可执行 dy login set-uid <数字uid> 手动设置');
  return crypto.createHash('md5').update(String(n)).digest('hex');
}
function genMsToken(n = 150) {
  const a = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_';
  let m = ''; for (let i = 0; i < n; i++) m += a[Math.floor(Math.random() * a.length)];
  return m;
}
async function postComment(ck, awemeId, text, verifyTicket, replyCid) {
  await writeCooldown();
  const PATH = '/aweme/v1/web/comment/publish';
  const un = C.un;
  const ui = C.get(ck, 'UIFID');
  const TK = un(C.get(ck, 'bd_ticket_guard_ticket'));
  const pkRaw = C.get(ck, 'bd_ticket_guard_pubKey');
  const tsRaw = C.get(ck, 'bd_ticket_guard_tssign');
  if (!TK || !pkRaw || !tsRaw) throw new Error('cookie 缺 bd_ticket_guard_ticket / pubKey / tssign');
  const PUB = JSON.parse(un(pkRaw)).value;
  const TS = JSON.parse(un(tsRaw)).value;
  let AES = '';
  try { AES = JSON.parse(un(Buffer.from(un(C.get(ck, 'bd-web-sign-page-guard')), 'base64').toString())).aes_sign_safari || ''; } catch (e) {}
  if (!ui) throw new Error('cookie 缺 UIFID');

  // webid 从 web_sign_token JWT 的 payload.id 取；没有就走 query/user 现取（search.js 已实现）
  let WEBID = '';
  try {
    const jwt = C.get(ck, 'web_sign_token');
    if (jwt) WEBID = String(JSON.parse(Buffer.from(jwt.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString()).id || '');
  } catch (e) {}
  if (!WEBID) { try { WEBID = String(await require('./search.js').ensureWebid(ck)); } catch (e) {} }
  // 真实抓包不带 uid 参数，此处不再强制解析 uid（也避免触发额外的 profileSelf 请求）
  const FP = C.get(ck, 's_v_web_id') || '';
  const ts = Math.floor(Date.now() / 1000);
  const key = commentEcdhKey();
  const reqSign = crypto.createHmac('sha256', Buffer.from(key, 'base64'))
    .update(`ticket=${TK}&path=${PATH}&timestamp=${ts}`).digest('base64');
  const clientData = Buffer.from(JSON.stringify({
    ts_sign: TS, req_content: 'ticket,path,timestamp', req_sign: reqSign,
    aes_sign_safari: AES, timestamp: ts, t_trust: 1,
  })).toString('base64');

  // query 顺序严格照 2026-12-07 Via 真实抓包一比一复现：
  //   ...round_trip_time=0&webid=..&uifid=..&msToken=..&a_bogus=..&verifyFp=..&fp=..
  // 参与 a_bogus 签名的是 a_bogus 之前的全部参数（含 msToken），
  // verifyFp/fp 在 a_bogus 之后追加、不参与签名。
  const cellSend = String(Math.floor(Math.random() * 9000) + 100);
  const cellVideo = String(Math.floor(Math.random() * 18000) + 100);
  const P = [
    ['app_name', 'aweme'], ['enter_from', 'video_detail'], ['previous_page', 'video_detail'],
    ['device_platform', 'webapp'], ['aid', '6383'], ['channel', 'channel_pc_web'],
    ['pc_client_type', '1'], ['pc_libra_divert', 'Linux'], ['update_version_code', '170400'],
    ['support_h265', '1'], ['support_dash', '1'], ['version_code', '170400'], ['version_name', '17.4.0'],
    ['cookie_enabled', 'true'],
    ['screen_width', '381'], ['screen_height', '845'], ['browser_language', 'zh-CN'],
    ['browser_platform', 'Linux+aarch64'], ['browser_name', 'Chrome'], ['browser_version', '148.0.0.0'],
    ['browser_online', 'true'], ['engine_name', 'Blink'], ['engine_version', '148.0.0.0'],
    ['os_name', 'Windows'], ['os_version', '10'], ['cpu_core_num', '8'], ['device_memory', '8'],
    ['platform', 'PC'], ['downlink', '10'], ['effective_type', '4g'], ['round_trip_time', '0'],
    ['webid', WEBID], ['uifid', ui], ['msToken', genMsToken()],
  ];
  const f = new URLSearchParams({
    aweme_id: String(awemeId), comment_send_celltime: cellSend,
    comment_video_celltime: cellVideo, one_level_comment_rank: '-1',
    paste_edit_method: 'non_paste', text, text_extra: '[]',
  });
  if (replyCid) f.set('reply_id', String(replyCid));
  const bodyStr = f.toString();

  const sp = new URLSearchParams(P);
  const ab = await abogusMod();
  sp.append('a_bogus', ab.abogus(sp.toString(), bodyStr, { env: COMMENT_ENV }));
  // 真实抓包里 verifyFp/fp 在 a_bogus 之后追加、不参与签名；没有 uid 参数。
  if (FP) { sp.append('verifyFp', FP); sp.append('fp', FP); }
  const u = HOME + PATH + '?' + sp.toString();
  const h = {
    Accept: 'application/json, text/plain, */*',
    'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
    uifid: ui,
    'bd-ticket-guard-ree-public-key': PUB,
    'bd-ticket-guard-web-version': '2',
    'bd-ticket-guard-web-sign-type': '1',
    'bd-ticket-guard-version': '2',
    'bd-ticket-guard-client-data': clientData,
    'x-tt-session-dtrait': DT.buildSessionDtrait(PATH, DT.buildBlob(DT.profile(), 0)).header,
    'x-secsdk-csrf-token': 'DOWNGRADE',
    Cookie: ck, 'User-Agent': COMMENT_UA,
    Origin: HOME, Referer: HOME + '/video/' + String(awemeId),
  };
  if (verifyTicket) { h['x-tt-verify-passport-ticket'] = verifyTicket; h['x-tt-verify-ticket'] = verifyTicket; }
  const r = await fetch(u, { method: 'POST', headers: h, body: f.toString() });
  const t = await r.text();
  let j = {}; try { j = JSON.parse(t); } catch (e) {}
  const guardHeaders = {};
  for (const [k, v] of r.headers.entries()) if (k.startsWith('bd-ticket-guard') || k.startsWith('bd-tt') || k === 'x-tt-logid') guardHeaders[k] = v;
  return { http: r.status, sc: j.status_code, cid: (j.comment || {}).cid || null,
    needVerify: !!r.headers.get('x-tt-verify-passport-decision'), guard: r.headers.get('bd-ticket-guard-result') || '-', guardHeaders, raw: t.slice(0, 200) };
}
async function deleteComment(ck, cid) {
  await writeCooldown();
  const PATH = '/aweme/v1/web/comment/delete';
  const ui = C.get(ck, 'UIFID');
  let u = HOME + PATH + '?' + C.COMMON;
  if (ui) u += '&uifid=' + encodeURIComponent(ui);
  u += '&X-Bogus=' + encodeURIComponent(C.xBogus(u));
  const h = Object.assign({}, C.guardHeaders(ck, PATH, ECDH_KEY()), {
    Cookie: ck, 'User-Agent': C.UA, accept: 'application/json',
    'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
    'x-secsdk-csrf-token': 'DOWNGRADE', Origin: HOME, Referer: HOME + '/',
  });
  if (ui) h.uifid = ui;
  const r = await fetch(u, { method: 'POST', headers: h, body: new URLSearchParams({ cid: String(cid), channel_id: '0', app_name: 'aweme' }).toString() });
  const t = await r.text();
  let j = {}; try { j = JSON.parse(t); } catch (e) {}
  return { http: r.status, sc: j.status_code, raw: t.slice(0, 150) };
}

// ==================== 搜索 ====================
// so.douyin.com 免登录搜索（风控不碰，直接搜）
async function searchSo(keyword, limit = 10) {
  const u = 'https://so.douyin.com/s?keyword=' + encodeURIComponent(keyword)
    + '&query_correct_type=1&traffic_source=CS1111&original_source=6&in_tfs=XM&in_ogs=6'
    + '&search_entrance=xiaomi&enter_method=normal_search&app_theme=light'
    + '&innerWidth=390&innerHeight=844&reloadNavStart=' + Date.now()
    + '&is_no_width_reload=1&reload_from=abnormal_wh_1';
  const r = await rawFetch(u, { headers: { 'User-Agent': C.UA_M, Cookie: 'douyin_search_screen=390*844' } }, null);
  const arr = C.parseBusinessData(await r.text());
  const out = [];
  for (const it of arr) {
    const a = (it.data || {}).aweme_info;
    if (a && a.aweme_id) out.push({ id: a.aweme_id, desc: (a.desc || '').slice(0, 40), author: ((a.author || {}).nickname || '') });
  }
  return out.slice(0, limit);
}
// www 域搜索（登录态）：搜索系接口用 bdms 的 a_bogus，不能用 X-Bogus / secsdk。
// 参数顺序、环境档位、UA 必须与网页端一致，细节见 lib/search.js 顶部注释。
async function searchWww(ck, kind, keyword, count = 10) {
  const S = require('./search.js');
  const k = kind === 'image-text' ? 'general' : kind;
  const { d, nil } = await S.search(ck, k, keyword, count);
  let items = [];
  if (k === 'user') {
    items = (d.user_list || []).filter(x => x.user_info).map(x => x.user_info);
  } else {
    items = (d.data || d.aweme_list || []).filter(x => x.aweme_info).map(x => x.aweme_info);
    if (kind === 'image-text') items = items.filter(i => i.aweme_type === 68 || i.images);
  }
  if (nil === 'verify_check' && items.length === 0) {
    const e = new Error('verify_check');
    e.code = 'verify_check';
    throw e;
  }
  return items;
}
// secsdk 盐自检：服务端对错误盐返回 403 "Blocked by ArgusSecurityPlugin Sign Invalid"
async function saltCheck(salt) {
  const uifid = 'f670781d5233033367a4d99498ef';
  const ts = String(Math.floor(Date.now() / 1000));
  const q = { aweme_id: '7625457437764955791', aid: '6383', uifid, timestamp: ts };
  const enc = Object.entries(q).map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&');
  const crypto = require('crypto');
  const sig = crypto.createHash('md5').update(`${uifid}_${ts}_${salt}_${enc}`).digest('hex');
  const url = HOME + '/aweme/v1/web/aweme/detail/?' + enc + '&x-secsdk-web-signature=' + sig;
  const r = await rawFetch(url, { headers: { Referer: HOME + '/', 'User-Agent': C.UA, Cookie: `uifid=${uifid}; passport_csrf_token=${uifid}` } }, null);
  const t = await r.text();
  const invalid = /Sign Invalid|ArgusSecurityPlugin/i.test(t);
  return { salt, httpStatus: r.status, valid: r.status === 200 && !invalid, body: t.slice(0, 120) };
}
function wwwGetNoSign(ck, p, qs) {
  // 搜索类绝不能加签名 — sync fetch wrapper
  return (async () => {
    const r = await rawFetch(HOME + p + '?' + qs, { headers: { Cookie: ck, Referer: HOME + '/' } }, null);
    const t = await r.text();
    try { return JSON.parse(t); } catch (e) { throw new Error('HTTP ' + r.status + ': ' + t.slice(0, 120)); }
  })();
}

// ==================== 登录：扫码 ====================
async function loginQrGenerate(dir) {
  const jar = C.parseCookie(''); // fresh
  const fp = C.genFp(); jar['s_v_web_id'] = fp;
  const q = new URLSearchParams({ aid: '6383', app_name: 'douyin_web', device_platform: 'webapp', language: 'zh',
    next: HOME + '/', need_short_url: 'true', need_logo: 'false', is_new_login: '1',
    fp, verifyFp: fp, passport_jssdk_version: '3.4.25', passport_jssdk_type: 'normal', is_from_ttaccountsdk: '1' });
  const r = await rawFetch(HOME + '/passport/web/get_qrcode/?' + q, {}, jar);
  const d = JSON.parse(await r.text());
  if (!d.data || !d.data.qrcode) throw new Error('拿二维码失败: ' + JSON.stringify(d).slice(0, 200));
  const prof = loadProfile(dir);
  prof.qr = { token: d.data.token, expire: d.data.expire_time, jar };
  saveProfile(dir, prof);
  return { token: d.data.token, expire: d.data.expire_time, pngB64: d.data.qrcode };
}
async function loginQrPoll(dir, token, onStatus) {
  const prof = loadProfile(dir);
  const jar = prof.qr ? prof.qr.jar : {};
  for (let i = 0; i < 40; i++) {
    const fp = jar['s_v_web_id'] || '';
    const q = new URLSearchParams({ aid: '6383', app_name: 'douyin_web', device_platform: 'webapp', language: 'zh',
      next: HOME + '/', need_short_url: 'true', need_logo: 'false', is_new_login: '1',
      fp, verifyFp: fp, passport_jssdk_version: '3.4.25', passport_jssdk_type: 'normal',
      is_from_ttaccountsdk: '1', token });
    const r = await rawFetch(HOME + '/passport/web/check_qrconnect/?' + q, {}, jar);
    let d = {}; try { d = JSON.parse(await r.text()); } catch (e) {}
    const st = d.data && d.data.status;
    if (onStatus) onStatus(st, d.data && d.data.error_code, d.data && d.data.desc);
    if (st === 'confirmed') {
      const prof2 = loadProfile(dir);
      prof2.cookie = jarStr(jar);
      delete prof2.qr;
      saveProfile(dir, prof2);
      return { ok: true, cookieLen: Object.keys(jar).length };
    }
    if (st === 'expired') return { ok: false, reason: 'expired' };
    await new Promise(s => setTimeout(s, 2000));
  }
  return { ok: false, reason: 'timeout' };
}

// ==================== 登录：手机号短信 ====================
async function smsSend(ck, mobile) {
  const r = await rawFetch(HOME + '/passport/web/send_code/', {
    method: 'POST',
    headers: { Cookie: ck, 'Content-Type': 'application/x-www-form-urlencoded',
      'x-tt-passport-verify-portrait': '', Origin: HOME, Referer: HOME + '/' },
    body: new URLSearchParams(C.wrapMix({ aid: 6383, type: 22, mobile }, ['type'])).toString(),
  }, null);
  const j = JSON.parse(await r.text());
  return { http: r.status, ok: j.status_code === 0 || (j.data && j.data.mobile_ticket), mobile_ticket: (j.data || {}).mobile_ticket, raw: j };
}
async function smsVerify(ck, code, mobileTicket, mobile) {
  const r = await rawFetch(HOME + '/passport/web/mobile/check_code/', {
    method: 'POST',
    headers: { Cookie: ck, 'Content-Type': 'application/x-www-form-urlencoded',
      'x-tt-passport-verify-portrait': '', Origin: HOME, Referer: HOME + '/' },
    body: new URLSearchParams(C.wrapMix({ aid: 6383, code, mobile_ticket: mobileTicket, mobile, type: 22 }, ['type', 'code'])).toString(),
  }, null);
  const j = JSON.parse(await r.text());
  return { http: r.status, ok: !!(j.data && j.data.ticket), ticket: (j.data || {}).ticket, raw: j };
}

// ==================== 创作者中心：视频上传 + 投稿 ====================
function signV4(ak, sk, tok, method, qs, bodyHash) {
  const REGION = 'cn-north-1', SVC = 'vod', HOST = 'vod.bytedanceapi.com';
  const amz = new Date().toISOString().replace(/[:-]|\.\d{3}/g, '').slice(0, 15) + 'Z';
  const day = amz.slice(0, 8), scope = `${day}/${REGION}/${SVC}/aws4_request`;
  const shd = 'host;x-amz-content-sha256;x-amz-date;x-amz-security-token';
  const canon = [method, '/', qs, `host:${HOST}\nx-amz-content-sha256:${bodyHash}\nx-amz-date:${amz}\nx-amz-security-token:${tok}`, '', shd, bodyHash].join('\n');
  const str = `AWS4-HMAC-SHA256\n${amz}\n${scope}\n${sha(canon)}`;
  let k = crypto.createHmac('sha256', Buffer.concat([Buffer.from('AWS4'), Buffer.from(sk)])).update(day).digest();
  k = crypto.createHmac('sha256', k).update(REGION).digest();
  k = crypto.createHmac('sha256', k).update(SVC).digest();
  k = crypto.createHmac('sha256', k).update('aws4_request').digest();
  return { amz, auth: `AWS4-HMAC-SHA256 Credential=${ak}/${scope}, SignedHeaders=${shd}, Signature=${crypto.createHmac('sha256', k).update(str).digest('hex')}` };
}
const sha = d => crypto.createHash('sha256').update(d).digest('hex');
const enc = s => encodeURIComponent(s).replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());
const cqs = p => p.map(([k, v]) => [enc(k), enc(v)]).sort((a, b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0).map(([k, v]) => `${k}=${v}`).join('&');

async function videoUpload(ck, filePath, space = 'creator', userId = '') {
  const buf = fs.readFileSync(filePath);
  const crcHex = ((zlib.crc32 ? zlib.crc32(buf) : 0) >>> 0).toString(16).padStart(8, '0');
  const r0 = await rawFetch(B + '/web/api/media/upload/auth/v5/', { headers: { accept: 'application/json', cookie: ck, referer: B + '/creator-micro/content/upload' } }, null);
  const j0 = await r0.json();
  if (j0.status_code !== 0) throw new Error('取鉴权失败 ' + JSON.stringify(j0).slice(0, 150));
  const a = JSON.parse(j0.auth);
  const ak = a.AccessKeyID, sk = a.SecretAccessKey, tok = a.SessionToken;
  const HOST = 'vod.bytedanceapi.com';
  const q1 = cqs([['Action', 'ApplyUploadInner'], ['Version', '2020-11-19'], ['SpaceName', space], ['FileType', 'video'],
    ['IsInner', '1'], ['FileSize', String(buf.length)]].concat(userId ? [['UserId', String(userId)]] : []));
  const s1 = signV4(ak, sk, tok, 'GET', q1, sha(''));
  const r1 = await fetch(`https://${HOST}/?${q1}`, { headers: { host: HOST, 'x-amz-date': s1.amz, 'x-amz-security-token': tok, 'x-amz-content-sha256': sha(''), authorization: s1.auth, accept: 'application/json' } });
  const j1 = await r1.json();
  if (j1.ResponseMetadata && j1.ResponseMetadata.Error) throw new Error('申请失败 ' + JSON.stringify(j1.ResponseMetadata.Error));
  const node = j1.Result.InnerUploadAddress.UploadNodes[0];
  const st = node.StoreInfos[0];
  const r2 = await fetch(`https://${node.UploadHost}/upload/v1/${st.StoreUri}`, { method: 'POST',
    headers: { Authorization: st.Auth, 'Content-Type': 'application/octet-stream', 'content-crc32': crcHex }, body: buf });
  const j2 = await r2.json();
  if (j2.code !== 2000) throw new Error('上传失败 ' + JSON.stringify(j2).slice(0, 200));
  const q3 = cqs([['Action', 'CommitUploadInner'], ['Version', '2020-11-19'], ['SpaceName', space]]);
  const body = JSON.stringify({ SessionKey: node.SessionKey, Functions: [{ name: 'GetMeta' }, { name: 'Snapshot', input: { SnapshotTime: 0 } }] });
  const s3 = signV4(ak, sk, tok, 'POST', q3, sha(Buffer.from(body)));
  const r3 = await fetch(`https://${HOST}/?${q3}`, { method: 'POST',
    headers: { host: HOST, 'x-amz-date': s3.amz, 'x-amz-security-token': tok, 'x-amz-content-sha256': sha(Buffer.from(body)), authorization: s3.auth, 'content-type': 'application/json' }, body });
  const j3 = await r3.json();
  if (j3.ResponseMetadata && j3.ResponseMetadata.Error) throw new Error('提交失败 ' + JSON.stringify(j3.ResponseMetadata.Error));
  const res = j3.Result.Results[0];
  return { vid: res.Vid, meta: res.VideoMeta || null };
}

// qs.stringify 展开式 body（前端真实形态）
function qsExpand(o, pre) {
  const out = [];
  for (const k of Object.keys(o)) {
    const v = o[k];
    if (v === undefined || v === null) continue;
    const key = pre ? pre + '[' + k + ']' : k;
    if (typeof v === 'object' && !Array.isArray(v)) out.push(qsExpand(v, key));
    else out.push(encodeURIComponent(key) + '=' + encodeURIComponent(v));
  }
  return out.filter(Boolean).join('&');
}

async function publishWork(ck, vid, text, title) {
  await writeCooldown();
  const P = '/web/api/media/aweme/create/';
  const s = C.aidSign(P, 2906, null, 'creator.douyin.com');
  const item = { common: { video_id: vid, text, text_extra: [] }, cover: {}, visibility_type: 0 };
  const body = qsExpand({ item }, '');
  const H = Object.assign({}, C.guardHeaders(ck, '/web/api/media/aweme/create', ECDH_KEY()), {
    Cookie: ck, 'User-Agent': C.UA, Accept: 'application/json, text/plain, */*',
    'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
    'x-tt-passport-aid-sign': s.sign, 'x-secsdk-csrf-token': 'DOWNGRADE',
    Origin: B, Referer: B + '/creator-micro/content/upload?enter_from=dou_web',
    'Accept-Language': 'zh-CN,zh;q=0.9',
  });
  const url = B + P + '?aid=2906&is_vcd=1&app_name=aweme_creator_platform&device_platform=web&ts=' + s.ts;
  const r = await fetch(url, { method: 'POST', headers: H, body });
  const t = await r.text();
  let j = {}; try { j = JSON.parse(t); } catch (e) {}
  const dec = r.headers.get('x-tt-verify-passport-decision');
  return { http: r.status, sc: j.status_code, awemeId: (j.aweme || {}).aweme_id || null, needVerify: !!dec, decision: dec, raw: t.slice(0, 300) };
}

module.exports = {
  loadProfile, saveProfile, makeJar, jarStr, eatCookies, rawFetch,
  signingKeyPath, loadSigningKey, saveSigningKey, normalizeSigningKey, commentEcdhKey,
  wwwGet, wwwGetSecsdk, publicGet, parseJar,
  profileSelf, profileOther, userPosts, userLikes, followingList, awemeDetail, historyRead, commentList, commentReplyList,
  postComment, deleteComment, searchSo, searchWww,
  loginQrGenerate, loginQrPoll, smsSend, smsVerify,
  videoUpload, publishWork, qsExpand, saltCheck, writeCooldown, WRITE_COOLDOWN_MS,
};

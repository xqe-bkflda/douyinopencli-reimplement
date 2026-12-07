'use strict';
/**
 * passport —— 扫码登录 + ticket-guard 自举（纯 Node，零浏览器）
 *
 * 关键点：公钥必须在**取二维码之前**通过 Cookie `bd_ticket_guard_client_data`
 * 交给服务端，否则扫码成功也拿不到 ticket/ts_sign，后续写接口全部做不了。
 *
 * 流程：
 *   1. 本地生成 P-256 密钥对 → 写 client_data Cookie
 *   2. POST /passport/ticket_guard/get_client_cert/ 取服务端证书 → 派生 ecdhKey
 *   3. GET  /passport/web/get_qrcode/            （带 client_data + dtrait 头）
 *   4. GET  /passport/web/check_qrconnect/       轮询
 *      → 响应头 bd-ticket-guard-server-data 里带 ticket / ts_sign / client_cert
 */
const crypto = require('crypto');
const TG = require('./ticket_guard.js');
const DT = require('./dtrait.js');

const HOME = 'https://www.douyin.com';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/155.0.0.0 Safari/537.36';

/** 本地生成 s_v_web_id（fp） */
function genFp() {
  const hex = n => Array.from({ length: n }, () => '0123456789ABCDEF'[Math.floor(Math.random() * 16)]).join('');
  return `verify_${hex(16)}_${hex(8)}_${hex(8)}_${hex(8)}_${hex(8)}_${hex(8)}`;
}

function cookieStr(jar) {
  return Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; ');
}

function eatCookies(jar, res) {
  const sc = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
  for (const c of sc) {
    const kv = c.split(';')[0];
    const i = kv.indexOf('=');
    if (i > 0) {
      const name = kv.slice(0, i).trim();
      const val = kv.slice(i + 1).trim();
      // 服务端用 name=; Max-Age=0 表示删除，浏览器不会发空值
      if (val === '') delete jar[name];
      else jar[name] = val;
    }
  }
}

/** passport 请求头（顺序照 2026-08-22 登录实录） */
function passportHeaders(jar, api, dtrait) {
  const h = {
    'web-sdk-version': '1',
    'sec-ch-ua-platform': '"Windows"',
    'referer': HOME + '/',
    'sec-ch-ua': '"Chromium";v="155", "Not;A=Brand";v="99", "Google Chrome";v="155"',
    'sec-ch-ua-mobile': '?0',
    'user-agent': UA,
    'accept': 'application/json, text/javascript',
  };
  if (dtrait) h['x-tt-session-dtrait'] = dtrait;
  const csrf = jar['passport_csrf_token'] || jar['passport_csrf_token_default'] || '';
  h['x-tt-passport-csrf-token'] = csrf;
  if (jar['biz_trace_id']) h['x-tt-passport-trace-id'] = jar['biz_trace_id'];
  return h;
}

/** 生成 x-tt-session-dtrait（按 path 现算） */
function dtraitHeader(path, blob) {
  try {
    return DT.buildSessionDtrait(path, blob).header;
  } catch (e) {
    return '';
  }
}

/**
 * 取服务端 ecies 证书。
 * body 用逗号连接：server_data=1,aid=6383（对齐 SDK 的 zero.js `tu`）。
 */
async function fetchServerCert(jar, aBogusFn) {
  const query = { aid: '6383', type: 'trait', sdk_version: '1.0.0.16', is_from_ttaccountsdk: '1' };
  let qs = Object.entries(query).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
  if (aBogusFn) {
    try { qs += '&a_bogus=' + encodeURIComponent(aBogusFn(qs)); } catch (e) {}
  }
  const url = `${HOME}${TG.CLIENT_CERT_API}?${qs}`;
  const h = passportHeaders(jar, TG.CLIENT_CERT_API, '');
  h['content-type'] = 'application/x-www-form-urlencoded';
  h['origin'] = HOME;
  h['accept'] = 'application/json';
  h['referer'] = HOME + '/';
  const res = await fetch(url, {
    method: 'POST',
    headers: Object.assign(h, { Cookie: cookieStr(jar) }),
    body: `server_data=1,aid=6383`,
    redirect: 'manual',
  });
  eatCookies(jar, res);
  const t = await res.text();
  let j = {};
  try { j = JSON.parse(t); } catch (e) { throw new Error('get_client_cert 非 JSON: ' + t.slice(0, 150)); }
  if (j.message !== 'success' || !(j.data || {}).server_cert) {
    throw new Error('取服务端证书失败: ' + t.slice(0, 200));
  }
  return { cert: j.data.server_cert, sn: j.data.server_sn };
}

/**
 * 准备登录用的 bootstrap：密钥对 + client_data cookie + ecdhKey。
 * @returns {{jar:object, privatePem:string, ecdhKey:Buffer, blob:string, cert:string}}
 */
async function bootstrap(opts = {}) {
  const jar = opts.jar || {};
  const blob = opts.blob || DT.buildBlob();
  const kp = TG.generateKeyPair();
  // 公钥必须先给服务端
  jar[TG.CLIENT_DATA_COOKIE] = TG.buildClientDataCookie(kp.privatePem);
  jar[TG.CLIENT_WEB_DOMAIN_COOKIE] = '2';
  if (!jar['s_v_web_id']) jar['s_v_web_id'] = opts.fp || genFp();
  if (!jar['biz_trace_id']) jar['biz_trace_id'] = crypto.randomBytes(4).toString('hex');

  let cert = '', ecdhKey = null;
  try {
    const r = await fetchServerCert(jar, opts.aBogus);
    cert = r.cert;
    ecdhKey = TG.deriveEcdhKey(kp.privatePem, cert);
  } catch (e) {
    if (opts.strict) throw e;
    ecdhKey = null;
  }
  return { jar, privatePem: kp.privatePem, ecdhKey, blob, cert };
}

/** 取二维码 */
async function getQrcode(jar, blob, aBogusFn) {
  const q = new URLSearchParams({
    aid: '6383', app_name: 'douyin_web', device_platform: 'webapp', language: 'zh',
    next: HOME + '/', need_short_url: 'true', need_logo: 'false', is_new_login: '1',
    fp: jar['s_v_web_id'] || '', verifyFp: jar['s_v_web_id'] || '',
    passport_jssdk_version: '3.4.25', passport_jssdk_type: 'normal',
    is_from_ttaccountsdk: '1',
  });
  const api = '/passport/web/get_qrcode/';
  const h = passportHeaders(jar, api, dtraitHeader(api, blob));
  const res = await fetch(`${HOME}${api}?${q}`, {
    headers: Object.assign(h, { Cookie: cookieStr(jar) }),
    redirect: 'manual',
  });
  eatCookies(jar, res);
  const t = await res.text();
  let d = {};
  try { d = JSON.parse(t); } catch (e) { throw new Error('get_qrcode 非 JSON: ' + t.slice(0, 200)); }
  if (!d.data || !d.data.qrcode) {
    throw new Error('拿二维码失败: ' + JSON.stringify({ code: d.error_code, msg: d.message || d.desc }).slice(0, 200));
  }
  // 服务端可能在这里就下发 ticket
  const sd = TG.parseServerData(res.headers, jar);
  return { token: d.data.token, expire: d.data.expire_time, qrcode: d.data.qrcode, serverData: sd };
}

/** 轮询扫码状态 */
async function pollQrcode(jar, blob, token, onStatus) {
  const api = '/passport/web/check_qrconnect/';
  for (let i = 0; i < 60; i++) {
    const q = new URLSearchParams({
      aid: '6383', app_name: 'douyin_web', device_platform: 'webapp', language: 'zh',
      next: HOME + '/', need_short_url: 'true', need_logo: 'false', is_new_login: '1',
      fp: jar['s_v_web_id'] || '', verifyFp: jar['s_v_web_id'] || '',
      passport_jssdk_version: '3.4.25', passport_jssdk_type: 'normal',
      is_from_ttaccountsdk: '1', token,
    });
    const h = passportHeaders(jar, api, dtraitHeader(api, blob));
    const res = await fetch(`${HOME}${api}?${q}`, {
      headers: Object.assign(h, { Cookie: cookieStr(jar) }),
      redirect: 'manual',
    });
    eatCookies(jar, res);
    const t = await res.text();
    let d = {};
    try { d = JSON.parse(t); } catch (e) {}
    const st = d.data && d.data.status;
    const sd = TG.parseServerData(res.headers, jar);
    if (onStatus) onStatus(st, d.data && d.data.error_code, d.data && d.data.desc, sd);
    if (st === 'confirmed') {
      return { ok: true, jar, serverData: sd };
    }
    if (st === 'expired') return { ok: false, reason: 'expired', jar };
    // error_code 7 = 访问太频繁，退避重试
    await new Promise(s => setTimeout(s, 2000));
  }
  return { ok: false, reason: 'timeout', jar };
}

module.exports = {
  bootstrap, getQrcode, pollQrcode, fetchServerCert,
  passportHeaders, dtraitHeader, genFp, cookieStr, eatCookies,
  HOME, UA,
};

// sign_core.js — 签名核心库（无浏览器，纯 node）
// 提取自：load_sdk.js（X-Bogus 离线 VM）、final.js（ECDH+HKDF）、flow.js（page-guard 六头）、
//         passport_sign.js（aid-sign）、dsign.py（secsdk md5）、xor.js（mix_mode 混淆）
const crypto = require('crypto');
const vm = require('vm');
const fs = require('fs');
const path = require('path');

// ---------- 常量 ----------
// secsdk web-signature 内置盐（32 位大写 hex）。
// 已知有效值来自 yt-dlp PR #17826（viking1304，2026-10）与 dy-cli 的 _SEC_SALT。
// 若抖音轮换该盐：设 DY_SEC_SALT=<新值> 覆盖，或用 `dy salt check` 验证当前值是否仍被服务端接受。
const CONST_MD5_DEFAULT = "A96D855A08C0A9707F8BEF0D9A527E4E";
const CONST_MD5 = (process.env.DY_SEC_SALT || CONST_MD5_DEFAULT).trim();
const APPKEY_CREATOR = 'e0f82475ab9dbf5717d18b4a9c0d7fd0';
const APPKEY_MAIN = 'e1bd35ec9db7b8d846de66ed140b1ad9';
const COMMON = "device_platform=webapp&aid=6383&channel=channel_pc_web&version_code=170400&version_name=17.4.0";
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/153.0.0.0 Safari/537.36';
const UA_M = 'Mozilla/5.0 (Linux; Android 13; SM-S9080) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36';

// ---------- cookie 工具 ----------
function parseCookie(raw) {
  raw = String(raw || '').replace(/[\r\n]+/g, ' ').trim();
  const m = {};
  raw.split(';').forEach(p => { const i = p.indexOf('='); if (i > 0) m[p.slice(0, i).trim()] = p.slice(i + 1).trim(); });
  return m;
}
const get = (ck, k) => { const m = ck.match(new RegExp('(?:^|;\\s*)' + k + '=([^;]*)')); return m ? m[1] : ''; };
const un = v => { try { return decodeURIComponent(v); } catch (e) { return v; } };

// ---------- X-Bogus（VM 跑 webmssdk，一次加载缓存） ----------
let _ac = null;
function acrawler() {
  if (_ac) return _ac;
  const src = fs.readFileSync(path.join(__dirname, 'webmssdk.es5.js'), 'utf8');
  const s = {
    document: { referrer: 'https://www.douyin.com/', cookie: '',
      createElement: () => ({ style: {}, getContext: () => null, setAttribute: () => {}, appendChild: () => {} }),
      addEventListener: () => {}, removeEventListener: () => {},
      documentElement: { style: {}, getAttribute: () => null, setAttribute: () => {} },
      body: { appendChild: () => {}, style: {} }, head: { appendChild: () => {} },
      location: { href: 'https://www.douyin.com/' }, getElementsByTagName: () => [], querySelector: () => null },
    navigator: { userAgent: UA, platform: 'Win32', language: 'zh-CN', languages: ['zh-CN', 'zh'],
      hardwareConcurrency: 8, deviceMemory: 8, webdriver: false, plugins: { length: 0 }, mimeTypes: { length: 0 }, vendor: 'Google Inc.' },
    location: { href: 'https://www.douyin.com/', protocol: 'https:', host: 'www.douyin.com', hostname: 'www.douyin.com',
      pathname: '/', search: '', hash: '', origin: 'https://www.douyin.com' },
    screen: { width: 1920, height: 1080, availWidth: 1920, availHeight: 1080, colorDepth: 24, pixelDepth: 24 },
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {}, clear: () => {}, key: () => null, length: 0 },
    sessionStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {}, clear: () => {}, key: () => null, length: 0 },
    history: { pushState: () => {}, replaceState: () => {}, length: 1 },
    addEventListener: () => {}, removeEventListener: () => {},
    setTimeout, clearTimeout, setInterval, clearInterval, console, Math, Date, JSON, Reflect, Proxy, Symbol, Promise,
    Array, Object, String, Number, Boolean, RegExp, Error, TypeError, parseInt, parseFloat, isNaN, isFinite,
    decodeURIComponent, encodeURIComponent, decodeURI, encodeURI, escape, unescape,
    atob: s => Buffer.from(s, 'base64').toString('binary'),
    btoa: s => Buffer.from(s, 'binary').toString('base64'),
    performance: { now: () => Date.now(), timeOrigin: Date.now() },
    crypto: { getRandomValues: a => { for (let i = 0; i < a.length; i++) a[i] = Math.floor(Math.random() * 256); return a; } },
    Request: class { constructor(u) { this.url = u; } },
    Response: class { constructor(b) { this.body = b; } },
    Headers: class { },
    fetch: () => Promise.reject(new Error('no network')),
    XMLHttpRequest: function () { this.open = () => {}; this.send = () => {}; this.setRequestHeader = () => {}; this.addEventListener = () => {}; this.abort = () => {}; return this; },
    MutationObserver: function () { this.observe = () => {}; this.disconnect = () => {}; return this; },
    Image: function () { this.src = ''; return this; },
    URL, URLSearchParams, TextEncoder, TextDecoder,
  };
  s.window = s; s.self = s; s.globalThis = s; s.global = s; s.top = s; s.parent = s; s.frames = s;
  const ctx = vm.createContext(s);
  vm.runInContext(src, ctx, { timeout: 30000, filename: 'webmssdk.es5.js' });
  _ac = s.byted_acrawler;
  if (!_ac || typeof _ac.frontierSign !== 'function') throw new Error('webmssdk 加载失败，frontierSign 不可用');
  return _ac;
}
function xBogus(url) { return acrawler().frontierSign(url)['X-Bogus']; }

// ---------- secsdk web-signature（MD5，纯算） ----------
function secsdkSign(query, uifid, ts) {
  ts = ts || Math.floor(Date.now() / 1000);
  const tail = query + '&uifid=' + uifid + '&timestamp=' + ts;
  const sig = crypto.createHash('md5').update(`${uifid}_${ts}_${CONST_MD5}_${tail}`).digest('hex');
  return { tail, sig, ts };
}

// ---------- passport aid-sign（创作者中心域） ----------
function hmacHex(key, msg) { return crypto.createHmac('sha256', key).update(msg).digest('hex'); }
function derive(tsStr, appKey) {
  const oHex = hmacHex(Buffer.from(tsStr, 'utf8'), Buffer.from(appKey, 'utf8'));
  return hmacHex(Buffer.from(oHex, 'utf8'), Buffer.from([1])).slice(0, 32);
}
function aidSign(pathRaw, aid, appKey, hostname) {
  const p = String(pathRaw).split('?')[0];
  const host = hostname || 'creator.douyin.com';
  const pp = (p.indexOf('/passport') === 0 || host.indexOf('sso') === -1) ? p : ('/passport/sso' + p);
  const now = new Date();
  const ts = String(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 12, 0, 0, 0) / 1000);
  const p32 = derive(ts, appKey || APPKEY_CREATOR);
  const sign = hmacHex(Buffer.from(p32, 'utf8'), Buffer.from(`aid=${aid}&path=${pp}&ts=${ts}`, 'utf8'));
  return { sign, ts, path: pp };
}

// ---------- ticket-guard 六头（HMAC 路径签名） ----------
// ecdhKeyB64: HKDF(ECDH) 32字节密钥的 base64（来自跨域存储 s_sdk_sign_data_key/web_protect 的 ecdh_key 字段）
function guardHeaders(ck, reqPath, ecdhKeyB64) {
  const TK = un(get(ck, 'bd_ticket_guard_ticket'));
  const pkRaw = get(ck, 'bd_ticket_guard_pubKey');
  const tsRaw = get(ck, 'bd_ticket_guard_tssign');
  if (!TK || !pkRaw || !tsRaw) throw new Error('cookie 缺 bd_ticket_guard_ticket / pubKey / tssign');
  const PUB = JSON.parse(un(pkRaw)).value;
  const TS = JSON.parse(un(tsRaw)).value;
  const ts = Math.floor(Date.now() / 1000);
  let AES = '';
  try { AES = JSON.parse(Buffer.from(un(get(ck, 'bd-web-sign-page-guard')), 'base64').toString()).aes_sign_safari || ''; } catch (e) {}
  const o = { ts_sign: TS, req_content: 'ticket,path,timestamp',
    req_sign: crypto.createHmac('sha256', Buffer.from(ecdhKeyB64, 'base64')).update(`ticket=${TK}&path=${reqPath}&timestamp=${ts}`).digest('base64'),
    timestamp: ts, t_trust: 1 };
  if (AES) o.aes_sign_safari = AES;
  return { 'bd-ticket-guard-ree-public-key': PUB, 'bd-ticket-guard-web-version': '2', 'bd-ticket-guard-web-sign-type': '1',
    'bd-ticket-guard-version': '2', 'bd-ticket-guard-iteration-version': '1',
    'bd-ticket-guard-client-data': Buffer.from(JSON.stringify(o)).toString('base64') };
}

// ---------- 自建密钥模式（final.js 的 keys()，ECDH 用 cookie pubKey 作对方公钥） ----------
function selfKeys(privB64, certB64, peerPubB64) {
  const priv = crypto.createPrivateKey({ key: Buffer.from(privB64, 'base64'), format: 'der', type: 'pkcs8' });
  const jwk = priv.export({ format: 'jwk' });
  const pub = Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, 'base64url'), Buffer.from(jwk.y, 'base64url')]);
  const ecdh = crypto.createECDH('prime256v1'); ecdh.setPrivateKey(Buffer.from(jwk.d, 'base64url'));
  let peer = null;
  if (peerPubB64) peer = Buffer.from(peerPubB64, 'base64');
  if (!peer && certB64) {
    const pem = "-----BEGIN CERTIFICATE-----\n" + certB64.match(/.{1,64}/g).join("\n") + "\n-----END CERTIFICATE-----\n";
    const spki = new crypto.X509Certificate(pem).publicKey.export({ format: 'der', type: 'spki' });
    peer = spki.subarray(spki.length - 65);
  }
  if (!peer || peer.length !== 65 || peer[0] !== 4) throw new Error('ECDH 对方公钥缺失或格式错');
  const raw = ecdh.computeSecret(peer);
  const hk = Buffer.from(crypto.hkdfSync('sha256', raw, Buffer.alloc(0), Buffer.alloc(0), 32));
  return { pubB64: pub.toString('base64'), key: hk };
}

// ---------- 短信二次验证混淆（XOR5→hex 不补零） ----------
function mitm(s) {
  const b = Buffer.from(String(s), 'utf8');
  let o = '';
  for (const x of b) o += (5 ^ x).toString(16);
  return o;
}
function wrapMix(obj, fields) {
  const out = Object.assign({ mix_mode: 0 }, obj);
  let m = 0;
  for (const f of fields) { if (out[f] !== undefined) { out[f] = mitm(out[f]); m |= 1; } }
  out.mix_mode = m;
  return out;
}
function genFp() {
  const t = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'.split('');
  const r = [];
  for (let i = 0; i < 36; i++) r.push(t[Math.floor(Math.random() * t.length)]);
  r[8] = r[13] = r[18] = r[23] = '_'; r[14] = '4';
  return 'verify_' + Date.now().toString(36) + '_' + r.join('');
}

// ---------- 免登录搜索解析（so.douyin.com business_data 括号配对） ----------
function parseBusinessData(html) {
  const key = '"business_data":';
  let best = null, i = html.indexOf(key);
  while (i > 0) { const j = html.indexOf('[', i); if (j > 0 && (!best || j > best)) best = j; i = html.indexOf(key, i + 1); }
  if (!best) return [];
  let depth = 0, end = -1, inStr = false, esc = false;
  for (let k = best; k < html.length; k++) {
    const c = html[k];
    if (esc) { esc = false; continue; }
    if (c === '\\') { esc = true; continue; }
    if (c === '"') { inStr = !inStr; continue; }
    if (inStr) continue;
    if (c === '[') depth++;
    else if (c === ']') { depth--; if (depth === 0) { end = k + 1; break; } }
  }
  return JSON.parse(html.slice(best, end));
}

module.exports = {
  CONST_MD5, APPKEY_CREATOR, APPKEY_MAIN, COMMON, UA, UA_M,
  parseCookie, get, un, acrawler, xBogus, secsdkSign,
  aidSign, guardHeaders, selfKeys, mitm, wrapMix, genFp, parseBusinessData,
};

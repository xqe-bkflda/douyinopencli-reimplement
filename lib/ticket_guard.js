'use strict';
/**
 * ticket-guard —— 抖音网页端写接口票据体系（纯 Node，零浏览器）
 *
 * 服务端在登录响应里下发 ticket / ts_sign / client_cert，
 * 客户端把自己的 P-256 公钥通过 Cookie `bd_ticket_guard_client_data` 交给服务端。
 * 之后每次写请求都要带六个 bd-ticket-guard-* 头，其中 client-data 是
 *   base64(JSON{ts_sign, req_content:"ticket,path,timestamp", req_sign, timestamp, t_trust})
 * req_sign = base64(HMAC-SHA256(ecdhKey, "ticket={ticket}&path={path}&timestamp={ts}"))
 * ecdhKey  = HKDF-SHA256(ECDH(客户端私钥, 服务端证书公钥), 空盐, 空信息, 32B)
 *
 * 参考：/tmp/dysearch/cvcat/utils/bd_ticket.py 与 utils/passport.py（Python 实现）。
 */
const crypto = require('crypto');

const CLIENT_DATA_COOKIE = 'bd_ticket_guard_client_data';
const CLIENT_WEB_DOMAIN_COOKIE = 'bd_ticket_guard_client_web_domain';
const SERVER_DATA_COOKIE = 'bd_ticket_guard_server_data';
const CLIENT_CERT_API = '/passport/ticket_guard/get_client_cert/';

// P-256 SubjectPublicKeyInfo 前缀，其后是 64 字节裸公钥点 (X||Y)
const P256_SPKI_PREFIX = Buffer.from('3059301306072a8648ce3d020106082a8648ce3d03010703420004', 'hex');

/** 生成 P-256 密钥对。返回 { privatePem, publicPem, reePublicKey } */
function generateKeyPair() {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', {
    namedCurve: 'prime256v1',
  });
  const privatePem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const publicPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
  return { privatePem, publicPem, reePublicKey: reePublicKey(privatePem) };
}

/**
 * 公钥点（未压缩，65 字节带 0x04 前缀）的 base64。
 * 服务端要的是这个裸点，不是 PEM。
 */
function reePublicKey(privatePem) {
  const der = crypto.createPublicKey(privatePem).export({ type: 'spki', format: 'der' });
  const idx = der.indexOf(P256_SPKI_PREFIX);
  if (idx < 0) throw new Error('P-256 SPKI 前缀未找到');
  return Buffer.concat([Buffer.from([0x04]), der.subarray(idx + P256_SPKI_PREFIX.length, idx + P256_SPKI_PREFIX.length + 64)])
    .toString('base64');
}

/**
 * `bd_ticket_guard_client_data` Cookie 的值。
 * 键序照 passport zero.js 原样：version, iteration-version, ree-public-key, web-version。
 */
function buildClientDataCookie(privatePem) {
  const payload = {
    'bd-ticket-guard-version': 2,
    'bd-ticket-guard-iteration-version': 1,
    'bd-ticket-guard-ree-public-key': reePublicKey(privatePem),
    'bd-ticket-guard-web-version': 2,
  };
  const raw = JSON.stringify(payload);
  return encodeURIComponent(Buffer.from(raw, 'utf8').toString('base64'));
}

/**
 * 从服务端证书里取公钥。
 * 服务端有两种下发格式：
 *   - `pub.<base64 裸公钥点>`（65 字节，含 0x04 前缀）
 *   - 完整 X.509 证书（base64 DER 或 PEM）
 * @returns {{point: Buffer, key: crypto.KeyObject}}
 */
function serverPubKey(serverCert) {
  const cert = String(serverCert || '').trim();
  if (cert.startsWith('pub.')) {
    const point = Buffer.from(cert.slice(4), 'base64');
    return { point, key: pointToPublicKey(point) };
  }
  // 完整证书：优先用 X509Certificate 直接取公钥
  if (cert.includes('-----BEGIN')) {
    return fromCertPem(cert);
  }
  // 裸 base64 的 X.509 DER
  const der = Buffer.from(cert.replace(/\s+/g, ''), 'base64');
  const pem = '-----BEGIN CERTIFICATE-----\n'
    + der.toString('base64').match(/.{1,64}/g).join('\n')
    + '\n-----END CERTIFICATE-----\n';
  return fromCertPem(pem);
}

/** 从 X.509 证书里取 P-256 公钥点 */
function fromCertPem(pem) {
  const x = new crypto.X509Certificate(pem);
  const key = x.publicKey;
  const spki = key.export({ type: 'spki', format: 'der' });
  const idx = spki.indexOf(P256_SPKI_PREFIX);
  if (idx < 0) throw new Error('服务端证书的公钥不是 P-256');
  return {
    point: Buffer.concat([Buffer.from([0x04]), spki.subarray(idx + P256_SPKI_PREFIX.length, idx + P256_SPKI_PREFIX.length + 64)]),
    key,
  };
}

/** 65 字节裸公钥点 → KeyObject */
function pointToPublicKey(point) {
  const raw = Buffer.concat([P256_SPKI_PREFIX, point]);
  return crypto.createPublicKey({ key: raw, format: 'der', type: 'spki' });
}

/** HKDF-SHA256（空盐空信息 → 32 字节） */
function hkdfSha256(ikm, length = 32) {
  const salt = Buffer.alloc(32, 0);
  const prk = crypto.createHmac('sha256', salt).update(ikm).digest();
  let okm = Buffer.alloc(0), block = Buffer.alloc(0), counter = 1;
  while (okm.length < length) {
    block = crypto.createHmac('sha256', prk).update(Buffer.concat([block, Buffer.alloc(0), Buffer.from([counter])])).digest();
    okm = Buffer.concat([okm, block]);
    counter++;
  }
  return okm.subarray(0, length);
}

/**
 * ECDH(客户端私钥, 服务端证书公钥) → HKDF-SHA256 → 32 字节会话密钥。
 * @returns {Buffer}
 */
function deriveEcdhKey(privatePem, serverCert) {
  const { key } = serverPubKey(serverCert);
  const shared = crypto.diffieHellman({
    privateKey: crypto.createPrivateKey(privatePem),
    publicKey: key,
  });
  return hkdfSha256(shared, 32);
}

/**
 * 生成 bd-ticket-guard-client-data。
 * @returns {{clientData:string, algoType:'hmac'|'ecdsa'}}
 */
function generateClientData(reqPath, ticket, tsSign, privatePem, ecdhKey, timestamp, tTrust) {
  const ts = timestamp || Math.floor(Date.now() / 1000);
  const signStr = `ticket=${ticket}&path=${reqPath}&timestamp=${ts}`;
  let reqSign, algoType;
  if (ecdhKey) {
    reqSign = crypto.createHmac('sha256', ecdhKey).update(signStr, 'utf8').digest('base64');
    algoType = 'hmac';
  } else {
    // 兜底：直接用 EC 私钥做 ECDSA-SHA256（DER）
    const sig = crypto.sign('sha256', Buffer.from(signStr, 'utf8'), {
      key: crypto.createPrivateKey(privatePem), dsaEncoding: 'der',
    });
    reqSign = sig.toString('base64');
    algoType = 'ecdsa';
  }
  const p = {
    ts_sign: tsSign,
    req_content: 'ticket,path,timestamp',
    req_sign: reqSign,
    timestamp: ts,
  };
  if (tTrust !== undefined && tTrust !== null) p.t_trust = Number(tTrust);
  return {
    clientData: Buffer.from(JSON.stringify(p), 'utf8').toString('base64'),
    algoType, timestamp: ts, reqSign,
  };
}

/** web-version 由 ts_sign 前缀决定：ts.1 → 1，其余 → 2 */
function ticketGuardVersion(tsSign) {
  return String(tsSign || '').startsWith('ts.1') ? 1 : 2;
}

/**
 * 解析服务端下发的 ticket 信息。
 * 渠道：响应头 `bd-ticket-guard-server-data`，或同名 Cookie。
 */
function parseServerData(headers, cookies) {
  const get = (h, n) => {
    if (!h) return '';
    if (typeof h.get === 'function') return h.get(n) || '';
    const k = Object.keys(h).find(x => x.toLowerCase() === n.toLowerCase());
    return k ? h[k] : '';
  };
  let raw = get(headers, 'bd-ticket-guard-server-data');
  if (!raw && cookies) raw = cookies[SERVER_DATA_COOKIE] || '';
  if (!raw) return null;
  raw = decodeURIComponent(raw);
  let info;
  try { info = JSON.parse(Buffer.from(raw, 'base64').toString('utf8')); } catch (e) { return null; }
  if (!info || !info.ticket) return null;
  return {
    ticket: info.ticket || '',
    ts_sign: info.ts_sign || '',
    client_cert: info.client_cert || '',
    create_time: info.create_time,
    log_id: info.log_id || '',
  };
}

/** 从响应里取 sec_ts（get_sec_ts 接口/响应头 `bd-ticket-guard-sec-ts`） */
function parseSecTs(headers) {
  if (!headers) return '';
  const get = (n) => (typeof headers.get === 'function' ? headers.get(n) : headers[n]) || '';
  return get('bd-ticket-guard-sec-ts') || '';
}

/**
 * 构造 `bd_ticket_guard_client_data_v2` Cookie。
 * req_sign = base64(HMAC-SHA256(ecdhKey, "sec_ts=" + sec_ts))
 */
function buildClientDataV2Cookie(privatePem, secTs, serverCert, tsSign) {
  const ecdhKey = deriveEcdhKey(privatePem, serverCert);
  const reqSign = crypto.createHmac('sha256', ecdhKey).update(`sec_ts=${secTs}`, 'utf8').digest('base64');
  const payload = { ree_public_key: reePublicKey(privatePem) };
  if (tsSign) payload.ts_sign = tsSign;
  payload.req_content = 'sec_ts';
  payload.req_sign = reqSign;
  payload.sec_ts = secTs;
  return encodeURIComponent(Buffer.from(JSON.stringify(payload), 'utf8').toString('base64'));
}

module.exports = {
  generateKeyPair, reePublicKey, buildClientDataCookie, buildClientDataV2Cookie,
  serverPubKey, serverPubPoint: serverPubKey, hkdfSha256, deriveEcdhKey, generateClientData, ticketGuardVersion,
  parseServerData, parseSecTs,
  CLIENT_DATA_COOKIE, CLIENT_WEB_DOMAIN_COOKIE, SERVER_DATA_COOKIE, CLIENT_CERT_API,
};

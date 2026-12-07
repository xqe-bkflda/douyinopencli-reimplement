#!/usr/bin/env node
/**
 * dy — 抖音命令行（网页端接口，无浏览器，纯 node）
 *
 * 登录:
 *   dy login qr                     生成二维码（PNG 落盘，agent 展示给用户）
 *   dy login poll [--timeout 秒]    轮询扫码结果，成功自动存会话
 *   dy login sms <手机号>           发送短信验证码
 *   dy login check <验证码>         校验验证码（产出二次验证票，写会话）
 *   dy login import <cookie文件>    导入现有 cookie
 *   dy login import-key <导出json>  导入浏览器导出的私钥/ecdh_key（一次导入，永久重签）
 *   dy login status                 查登录态
 *
 * 读:
 *   dy me                           我的资料
 *   dy me posts [条数]              我的视频列表
 *   dy profile <sec_uid>            他人资料
 *   dy posts <sec_uid> [--all]      他人主页作品
 *   dy detail <视频id>              视频详情
 *   dy history [条数]               观看历史
 *   dy comments <视频id> [条数]     评论列表
 *   dy replies <视频id> <评论id>    回复列表
 *
 * 搜索:
 *   dy search <关键词> [条数]       搜索（有 cookie 走登录态，无 cookie 回落 so.douyin）
 *   dy search www <类型> <关键词>   指定类型登录态搜索 video|user|general|image-text
 *
 * 写（纯 Node，签名材料来自会话，DY_ECDH_KEY 可覆盖）:
 *   dy comment <视频id> "<内容>" [验证票]          发评论
 *   dy reply <视频id> <评论cid> "<内容>" [验证票]  回复评论
 *   dy comment del <cid>                          删评论
 *
 * 投稿:
 *   dy upload <视频路径>            上传视频拿 vid
 *   dy publish <vid> "<文案>" [标题] 投稿
 *
 * 编排:
 *   dy flow mine                    我的视频 → 各自的评论
 *   dy flow reply <视频id> <cid> "<内容>" [验证票]
 *   dy flow batch "<关键词>" <条数> "<内容>" [验证票]   搜索→逐条评论
 *
 * 自动回复（纯 Node，签名材料来自会话）:
 *   dy flow auto-init              检查签名材料是否就绪
 *   dy flow auto-reply [条数] "<内容>" [--dry-run]   自动回复我视频下的评论（去重+节流）
 *
 * 环境:
 *   DY_HOME      会话目录（默认 ~/.dy）
 *   DY_ECDH_KEY  HKDF 密钥 base64（可选，覆盖会话里的 ecdh_key）
 *   DY_COOKIE    直接传 cookie 串（优先于会话文件）
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const C = require('../lib/sign_core.js');
const api = require('../lib/api.js');

const HOME_DIR = process.env.DY_HOME || path.join(os.homedir(), '.dy');
fs.mkdirSync(HOME_DIR, { recursive: true });
const OUT = o => console.log(JSON.stringify(o, null, process.stdout.isTTY ? 1 : 0));

function cookieOf() {
  if (process.env.DY_COOKIE) return process.env.DY_COOKIE;
  const prof = api.loadProfile(HOME_DIR);
  return prof.cookie || '';
}
function keyOf() {
  const k = process.env.DY_ECDH_KEY || '';
  if (!k) throw new Error('写操作需要 DY_ECDH_KEY（32字节 HKDF 密钥 base64，跨域存储 s_sdk_sign_data_key/web_protect.ecdh_key）');
  return k;
}
const HELP = `dy — 抖音命令行（网页端接口，无浏览器，纯 node）

登录:  login qr | poll | sms <手机号> | check <验证码> [mobile_ticket] | import <cookie文件> | import-key <导出json> | set-uid <数字uid> | status
读:    me | me posts [n] | profile <sec_uid> | posts <sec_uid> [n] | detail <视频id>
       history [n] | comments <视频id> [n] | replies <视频id> <cid> [n]
搜索:  search <关键词> [n]              有 cookie 走登录态综合搜索，否则免登录（so.douyin）
       search www <video|user|general|image-text> <关键词> [n]   登录态
写:    comment <视频id> "<内容>" [验证票] | reply <视频id> <cid> "<内容>" [验证票] | comment del <cid>
投稿:  upload <视频路径> | publish <vid> "<文案>" [标题]
编排:  flow mine | flow reply <视频id> <cid> "<内容>" | flow batch "<关键词>" <条数> "<内容>"
       flow auto-init                  检查签名材料是否就绪
诊断:  salt [候选盐]                   校验 secsdk 内置盐是否仍被服务端接受

环境:  DY_HOME=~/.dy  DY_ECDH_KEY=<可选覆盖>  DY_COOKIE=  DY_MOBILE=  DY_SEC_SALT=

详细说明见 README.md 与 skills/douyin-open-cli/。
`;

async function main() {
  const [cmd, sub, ...rest] = process.argv.slice(2);
  try {
    if (!cmd || cmd === '--help' || cmd === '-h' || cmd === 'help') {
      console.log(HELP);
      return;
    }
    // ============ 登录 ============
    if (cmd === 'login') {
      if (sub === 'qr') {
        const r = await api.loginQrGenerate(HOME_DIR);
        fs.writeFileSync(path.join(HOME_DIR, 'qr.png'), Buffer.from(r.pngB64, 'base64'));
        OUT({ ok: true, token: r.token, expire: r.expire, qrPng: path.join(HOME_DIR, 'qr.png'),
          hint: '用抖音 App 扫这个二维码，然后执行 dy login poll' });
      } else if (sub === 'poll') {
        const prof = api.loadProfile(HOME_DIR);
        if (!prof.qr || !prof.qr.token) throw new Error('先执行 dy login qr 生成二维码');
        const r = await api.loginQrPoll(HOME_DIR, prof.qr.token, (st, err, desc) => {
          if (st) process.stderr.write(`  status=${st} err=${err || '-'} ${desc || ''}\n`);
        });
        OUT(r.ok ? { ok: true, cookieKeys: r.cookieLen, profile: path.join(HOME_DIR, 'profile.json') } : r);
      } else if (sub === 'sms') {
        const ck = cookieOf(); if (!ck) throw new Error('无登录态：先 login qr 或 login import');
        const r = await api.smsSend(ck, sub && rest[0] ? sub : rest[0]);
        OUT(r);
      } else if (sub === 'check') {
        const ck = cookieOf(); if (!ck) throw new Error('无登录态');
        const code = rest[0]; const mt = rest[1] || api.loadProfile(HOME_DIR).mobile_ticket || '';
        const mobile = process.env.DY_MOBILE || '';
        if (!mobile) throw new Error('需要 DY_MOBILE 环境变量（登录手机号）');
        const r = await api.smsVerify(ck, code, mt, mobile);
        if (r.ticket) { const prof = api.loadProfile(HOME_DIR); prof.verifyTicket = r.ticket; api.saveProfile(HOME_DIR, prof); }
        OUT(r);
      } else if (sub === 'import') {
        const raw = fs.readFileSync(rest[0], 'utf8').replace(/\s+/g, ' ').trim();
        const prof = api.loadProfile(HOME_DIR); prof.cookie = raw; api.saveProfile(HOME_DIR, prof);
        OUT({ ok: true, keys: raw.split(';').length });
      } else if (sub === 'import-key') {
        const raw = fs.readFileSync(rest[0], 'utf8').trim();
        const norm = api.normalizeSigningKey(raw);
        const saved = api.saveSigningKey(HOME_DIR, norm);
        OUT({ ok: true, path: api.signingKeyPath(HOME_DIR),
          ecdhKey: !!saved.ecdh_key, privateKey: !!saved.ec_privateKey, importedAt: saved.importedAt });
      } else if (sub === 'set-uid') {
        const uid = String(rest[0] || '').trim();
        if (!/^\d{6,25}$/.test(uid)) return OUT({ error: 'uid 必须是 6-25 位数字' });
        api.saveSigningKey(HOME_DIR, { uid });
        OUT({ ok: true, uid });
      } else if (sub === 'status') {
        const ck = cookieOf();
        if (!ck) return OUT({ loggedIn: false });
        try { const u = await api.profileSelf(ck); OUT({ loggedIn: !!u.nickname, nickname: u.nickname, uid: u.uid, followerCount: u.follower_count, awemeCount: u.aweme_count }); }
        catch (e) { OUT({ loggedIn: false, err: e.message.slice(0, 120) }); }
      } else OUT({ usage: 'dy login qr|poll|sms|check|import|import-key|set-uid|status' });

    // ============ 读 ============
    } else if (cmd === 'me') {
      const ck = cookieOf();
      if (sub === 'posts') {
        const prof = api.loadProfile(HOME_DIR);
        const n = parseInt(rest[0] || '10', 10);
        const self = await api.profileSelf(ck);
        const d = await api.userPosts(ck, self.sec_uid, 0, n);
        OUT({ total: (d.aweme_list || []).length, hasMore: d.has_more,
          items: (d.aweme_list || []).map(x => ({ id: x.aweme_id, desc: (x.desc || '').slice(0, 30), digg: (x.statistics || {}).digg_count, comments: (x.statistics || {}).comment_count })) });
      } else {
        const u = await api.profileSelf(ck);
        OUT({ nickname: u.nickname, uid: u.uid, secUid: u.sec_uid, followerCount: u.follower_count,
          followingCount: u.following_count, awemeCount: u.aweme_count, totalFavorited: u.total_favorited });
      }
    } else if (cmd === 'profile') {
      OUT(await api.profileOther(cookieOf(), sub));
    } else if (cmd === 'posts') {
      const d = await api.userPosts(cookieOf(), sub, 0, parseInt(rest[0] || '18', 10));
      OUT({ hasMore: d.has_more, items: (d.aweme_list || []).map(x => ({ id: x.aweme_id, desc: (x.desc || '').slice(0, 40), digg: (x.statistics || {}).digg_count })) });
    } else if (cmd === 'detail') {
      const d = await api.awemeDetail(cookieOf(), sub);
      const a = d.aweme_detail || {};
      OUT({ id: a.aweme_id, desc: a.desc, author: (a.author || {}).nickname, digg: (a.statistics || {}).digg_count, comments: (a.statistics || {}).comment_count });
    } else if (cmd === 'history') {
      const n = parseInt(sub || '10', 10);
      const d = await api.historyRead(cookieOf(), 0, n);
      // 2026 接口返回 aweme_list（旧版是 data[].aweme_info），两种都兼容
      const raw = Array.isArray(d.aweme_list) ? d.aweme_list : (d.data || []).map(x => x.aweme_info || {});
      OUT(raw.slice(0, n).map(x => ({ id: x.aweme_id, desc: (x.desc || '').slice(0, 30), author: ((x.author || {}).nickname || '') })));
    } else if (cmd === 'comments') {
      const d = await api.commentList(cookieOf(), sub, 0, parseInt(rest[0] || '20', 10));
      OUT({ total: d.total, items: (d.comments || []).slice(0, parseInt(rest[0] || '20', 10)).map(c => ({ cid: c.cid, user: (c.user || {}).nickname, text: (c.text || '').slice(0, 40) })) });
    } else if (cmd === 'replies') {
      const d = await api.commentReplyList(cookieOf(), sub, rest[0], 0, parseInt(rest[1] || '20', 10));
      OUT({ total: d.total, items: (d.comments || []).map(c => ({ cid: c.cid, user: (c.user || {}).nickname, text: (c.text || '').slice(0, 40) })) });

    // ============ 搜索 ============
    } else if (cmd === 'search') {
      if (sub === 'www') {
        // 登录态搜索；命中 verify_check（账号/IP 风控窗口）时自动回落到免登录 so.douyin
        try {
          const items = await api.searchWww(cookieOf(), rest[0], rest[1], parseInt(rest[2] || '10', 10));
          OUT({ source: 'www', total: items.length, items: items.map(x => x.aweme_id ? ({ id: x.aweme_id, desc: (x.desc || '').slice(0, 40), author: (x.author || {}).nickname })
            : ({ uid: x.uid, secUid: x.sec_uid, nickname: x.nickname, followerCount: x.follower_count })) });
        } catch (e) {
          if (e.code !== 'verify_check') throw e;
          const kw = rest[1] || '';
          OUT({ source: 'so-fallback', note: 'www 搜索处于风控窗口，已回落免登录搜索（仅视频结果）', items: await api.searchSo(kw, parseInt(rest[2] || '10', 10)) });
        }
      } else {
        // 有 cookie 就优先走登录态综合搜索（结果更全、更稳），没有才回落免登录
        if (!sub) { OUT({ error: '缺少关键词', usage: 'dy search <关键词> [条数]' }); return; }
        const kw = sub, n = parseInt(rest[0] || '10', 10);
        const ck = process.env.DY_COOKIE || cookieOf();
        if (!ck) { OUT(await api.searchSo(kw, n)); return; }
        try {
          const items = await api.searchWww(ck, 'general', kw, n);
          OUT({ source: 'www', total: items.length, items: items.map(x => ({ id: x.aweme_id, desc: (x.desc || '').slice(0, 40), author: (x.author || {}).nickname })) });
        } catch (e) {
          if (e.code !== 'verify_check') throw e;
          OUT({ source: 'so-fallback', note: 'www 搜索处于风控窗口，已回落免登录搜索', items: await api.searchSo(kw, n) });
        }
      }

    // ============ 诊断 ============
    } else if (cmd === 'salt') {
      // 校验 secsdk 内置盐是否仍被服务端接受（盐轮换时用来验证候选值）
      const salt = sub || rest[0] || C.CONST_MD5;
      const r = await api.saltCheck(salt);
      OUT({ ...r, current: C.CONST_MD5, envOverride: process.env.DY_SEC_SALT || null });

    // ============ 写 ============
    } else if (cmd === 'comment') {
      if (sub === 'del') {
        const r = await api.deleteComment(cookieOf(), rest[0]);
        OUT(r.sc === 0 ? { ok: true } : r);
      } else {
        const prof = api.loadProfile(HOME_DIR);
        const vt = rest[1] || prof.verifyTicket || '';
        const r = await api.postComment(cookieOf(), sub, rest[0], vt, null);
        OUT(r.cid ? { ok: true, cid: r.cid, video: 'https://www.douyin.com/video/' + sub } : r);
      }
    } else if (cmd === 'reply') {
      const prof = api.loadProfile(HOME_DIR);
      const vt = rest[2] || prof.verifyTicket || '';
      const r = await api.postComment(cookieOf(), sub, rest[1], vt, rest[0]);
      OUT(r.cid ? { ok: true, cid: r.cid } : r);

    // ============ 投稿 ============
    } else if (cmd === 'upload') {
      const r = await api.videoUpload(cookieOf(), sub);
      OUT({ ok: true, vid: r.vid });
    } else if (cmd === 'publish') {
      keyOf();
      const prof = api.loadProfile(HOME_DIR);
      const vt = rest[3] || prof.verifyTicket || '';
      const r = await api.publishWork(cookieOf(), sub, rest[0] || '', rest[1] || rest[0] || '');
      OUT(r.awemeId ? { ok: true, awemeId: r.awemeId } : r);

    // ============ 编排 ============
    } else if (cmd === 'flow') {
      const prof = api.loadProfile(HOME_DIR);
      const vtDefault = prof.verifyTicket || '';
      if (sub === 'mine') {
        const ck = cookieOf();
        const self = await api.profileSelf(ck);
        const d = await api.userPosts(ck, self.sec_uid, 0, 10);
        for (const v of (d.aweme_list || [])) {
          const c = await api.commentList(ck, v.aweme_id, 0, 5);
          console.log('▶', v.aweme_id, '|', (v.desc || '').slice(0, 26), '| 评论', c.total);
          for (const cm of (c.comments || [])) console.log('   cid', cm.cid, '|', (cm.user || {}).nickname, '|', (cm.text || '').slice(0, 24));
        }
      } else if (sub === 'reply') {
        const r = await api.postComment(cookieOf(), rest[0], rest[2], rest[3] || vtDefault, rest[1]);
        OUT(r.cid ? { ok: true, cid: r.cid } : r);
      } else if (sub === 'batch') {
        const kw = rest[0], n = parseInt(rest[1] || '3', 10), text = rest[2], vt = rest[3] || vtDefault;
        const ids = await api.searchSo(kw, n);
        console.error(`搜到 ${ids.length} 条，开始逐条评论`);
        let ok = 0, fail = 0;
        for (const v of ids) {
          const r = await api.postComment(cookieOf(), v.id, text, vt, null);
          if (r.cid) { ok++; console.log('✅', v.id, '→', r.cid, '|', v.desc.slice(0, 20)); }
          else { fail++; console.log('✗', v.id, 'sc', r.sc, r.needVerify ? '(需二验)' : '', r.raw.slice(0, 50)); }
          await new Promise(s => setTimeout(s, 3000));
        }
        OUT({ done: true, ok, fail });
      } else if (sub === 'auto-reply') {
        // 自动回复自己视频下的评论：读我作品 → 读评论 → 跳过自己/已回复 → 逐条回复（去重+节流+冷却）
        const fs = require('fs');
        const path = require('path');
        const dry = rest.includes('--dry-run');
        const args = rest.filter(x => x && x !== '--dry-run');
        const limitNum = parseInt(args.find(x => /^\d+$/.test(x)) || '5', 10);
        const text = args.find(x => !/^\d+$/.test(x)) || '谢谢支持';
        const donePath = path.join(HOME_DIR, 'replied.json');
        let done = {};
        try { done = JSON.parse(fs.readFileSync(donePath, 'utf8')); } catch (e) {}
        const markDone = (cid) => {
          done[cid] = Date.now();
          const keys = Object.keys(done);
          if (keys.length > 5000) for (const k of keys.slice(0, keys.length - 5000)) delete done[k];
          try { fs.mkdirSync(HOME_DIR, { recursive: true }); fs.writeFileSync(donePath, JSON.stringify(done)); } catch (e) {}
        };
        const ck = cookieOf();
        const self = await api.profileSelf(ck);
        const myUid = String(self.uid || '');
        const myName = self.nickname || '';
        const posts = await api.userPosts(ck, self.sec_uid, 0, 20);
        const videos = (posts.aweme_list || []).slice(0, 20);
        console.error(`自动回复：${videos.length} 个作品，文案「${text}」${dry ? '（dry-run 只列出不发送）' : ''}`);
        let ok = 0, skip = 0, fail = 0, scanned = 0;
        const targets = [];
        for (const v of videos) {
          let c;
          try { c = await api.commentList(ck, v.aweme_id, 0, 30); } catch (e) { continue; }
          for (const cm of (c.comments || [])) {
            scanned++;
            const cid = String(cm.cid || '');
            const cu = String(((cm.user || {}).uid) || '');
            const cn = (cm.user || {}).nickname || '';
            if (!cid || done[cid]) { skip++; continue; }
            if (myUid && cu === myUid) { skip++; continue; }
            if (myName && cn === myName) { skip++; continue; }
            targets.push({ aweme_id: v.aweme_id, cid, user: cn, text: (cm.text || '').slice(0, 20) });
          }
        }
        if (dry) {
          for (const t of targets.slice(0, limitNum)) console.log('▶', t.aweme_id, t.cid, t.user, '|', t.text);
          OUT({ dryRun: true, scanned, pending: targets.length, wouldReply: Math.min(limitNum, targets.length), targets: targets.slice(0, limitNum) });
        } else {
          for (const t of targets.slice(0, limitNum)) {
            try {
              const r = await api.postComment(ck, t.aweme_id, text, vtDefault, t.cid);
              if (r.cid) { ok++; markDone(t.cid); console.log('✅', t.cid, t.user, '→', r.cid); }
              else { fail++; console.log('✗', t.cid, 'sc', r.sc, r.needVerify ? '(需二验)' : '', (r.raw || '').slice(0, 60)); }
            } catch (e) { fail++; console.log('✗', t.cid, e.message); }
            await new Promise(s => setTimeout(s, 2800));
          }
          OUT({ done: true, scanned, ok, skip, fail, replied: ok });
        }
      } else if (sub === 'auto-init') {
        const sk = api.loadSigningKey(HOME_DIR);
        const key = process.env.DY_ECDH_KEY || sk.ecdh_key || '';
        const keyOk = /^[A-Za-z0-9+/]{43}=$/.test(key);
        OUT({
          ok: !!key,
          ecdhKeySet: !!key,
          ecdhKeyFormatOk: keyOk,
          hasPrivateKey: !!sk.ec_privateKey,
          signingKeyPath: api.signingKeyPath(HOME_DIR),
          hint: key
            ? '签名材料已就绪，纯 Node 发评论可用。私钥/ecdh_key 存在会话里，之后不需要浏览器。'
            : '先登录并在浏览器装 dy-export-key.user.js，点「导出密钥」把 JSON 存成文件，再执行 dy login import-key <文件>。',
        });
      } else OUT({ usage: 'dy flow mine|reply|batch|auto-init' });

    } else OUT({ usage: '见 dy.js 文件头注释；dy login|me|profile|posts|detail|history|comments|replies|search|comment|reply|upload|publish|flow' });
  } catch (e) {
    OUT({ error: e.message });
    process.exitCode = 1;
  }
}
main();

/* ============================================================================
 * Bilibili 关注清理 —— Playwright 驱动真实前台 Chrome 全自动执行
 *
 * 用法（在本目录下）：
 *   node run.mjs classify    读取关注 + 分类 → 保存 matches.json + 打印清单（只读，安全）
 *   node run.mjs unfollow    按 matches.json 取关（带随机延时，-412 风控自动暂停可续跑）
 *
 * 特性：
 *   - headless:false → 会打开一个【真实可见的 Chrome 窗口】
 *   - 持久化登录（profile 目录），第一次运行需扫码登录一次，之后复用
 *   - 全部请求走浏览器上下文 cookie，跟手动操作完全等价
 * ============================================================================ */
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const ROOT = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const PROFILE_DIR = path.join(ROOT, 'profile');
const VMID = 7714341;
const CHECK_ARCHIVES = true;
const ARCHIVE_COUNT = 6;

const sleep = ms => new Promise(r => setTimeout(r, ms));
const jitter = (a, b) => a + Math.random() * (b - a);

/* ---------------- WBI 签名（Node 版） ---------------- */
const MIXIN_TAB = [46,47,18,2,53,8,23,32,15,50,10,31,58,3,45,35,27,43,5,49,33,9,42,19,29,28,14,39,12,38,41,13,37,48,7,16,24,55,40,61,26,17,0,1,60,51,30,4,22,25,54,21,56,59,6,63,57,62,11,36,20,34,44,52];
const getMixinKey = orig => MIXIN_TAB.map(n => orig[n]).join('').slice(0, 32);
const md5 = s => crypto.createHash('md5').update(s, 'utf8').digest('hex');
function encWbi(params, img_key, sub_key) {
  const mixin_key = getMixinKey(img_key + sub_key);
  params.wts = Math.floor(Date.now() / 1000);
  const qs = Object.keys(params).sort()
    .filter(k => k !== 'w_rid')
    .map(k => {
      let v = params[k];
      if (typeof v === 'string' && /[^\w!$&'()*+,.\-:=?@\[\]~]/.test(v)) v = '';
      return `${encodeURIComponent(k)}=${encodeURIComponent(v)}`;
    }).join('&');
  return `${qs}&w_rid=${md5(qs + mixin_key)}`;
}

/* ---------------- 分类关键词（宽泛标准） ---------------- */
const R_DANCE  = /舞见|宅舞|舞蹈|跳舞|翻跳|编舞|街舞|爵士|中国舞|拉丁|韩舞|女团舞|手势舞|古典舞|舞力|dance|dancer|舞蹈区/i;
const R_COS    = /cosplay|coser|出cos|接cos|漫展|c服|cos正片|c圈/i;
const R_BEAUTY = /颜值|写真|美图|美女|女神|性感|福利|图包|写真集|纯欲|御姐|甜妹|软妹|萌妹|模特|出片|美妆|仿妆/i;

/* ---------------- 浏览器与登录 ---------------- */
async function openBrowser() {
  const ctx = await chromium.launchPersistentContext(PROFILE_DIR, {
    headless: false,                 // 前台可见窗口（用户要求不走后台）
    channel: 'chrome',
    viewport: null,
    args: ['--start-maximized', '--disable-blink-features=AutomationControlled'],
  });
  const page = ctx.pages()[0] || await ctx.newPage();
  return { ctx, page };
}

async function ensureLogin(ctx, page) {
  const isLogin = async () => {
    try {
      const r = await ctx.request.get('https://api.bilibili.com/x/web-interface/nav');
      const j = await r.json();
      return !!(j.code === 0 && j.data && j.data.isLogin);
    } catch { return false; }
  };
  let logged = await isLogin();
  if (!logged) {
    console.log('>>> 未登录：请在弹出的 Chrome 窗口里用手机扫码登录（或账号密码），脚本会自动继续…');
    await page.goto('https://passport.bilibili.com/login', { waitUntil: 'domcontentloaded' });
    const deadline = Date.now() + 10 * 60 * 1000;
    while (!logged && Date.now() < deadline) {
      await sleep(3000);
      logged = await isLogin();
    }
    if (!logged) throw new Error('等待登录超时（10 分钟）');
  }
  const r = await ctx.request.get('https://api.bilibili.com/x/web-interface/nav');
  const j = await r.json();
  console.log('>>> 登录成功:', j.data.uname, 'UID=' + j.data.mid);
}

async function getWbiKeys(ctx) {
  const r = await ctx.request.get('https://api.bilibili.com/x/web-interface/nav');
  const j = await r.json();
  if (!(j.data && j.data.wbi_img)) throw new Error('nav 未返回 wbi_img');
  const img = j.data.wbi_img.img_url, sub = j.data.wbi_img.sub_url;
  return { img_key: img.slice(img.lastIndexOf('/') + 1, img.lastIndexOf('.')), sub_key: sub.slice(sub.lastIndexOf('/') + 1, sub.lastIndexOf('.')) };
}

/* ---------------- 读取关注列表 ---------------- */
async function fetchAllFollowings(ctx) {
  const all = [];
  let pn = 1, total = Infinity;
  while (all.length < total) {
    const r = await ctx.request.get(`https://api.bilibili.com/x/relation/followings?vmid=${VMID}&pn=${pn}&ps=50&order=desc`);
    const j = await r.json();
    if (j.code === -101) throw new Error('未登录！');
    if (j.code !== 0) throw new Error(`followings 接口失败: ${j.code} ${j.message}`);
    total = j.data.total;
    all.push(...j.data.list);
    console.log(`  已读取 ${all.length}/${total}`);
    if (all.length >= total) break;
    pn++;
    await sleep(jitter(250, 550));
  }
  return all;
}

/* ---------------- 单人近期投稿（WBI） ---------------- */
async function getArchives(ctx, wbi, mid) {
  const q = encWbi({ mid, pn: 1, ps: ARCHIVE_COUNT, order: 'pubdate', platform: 'web' }, wbi.img_key, wbi.sub_key);
  const r = await ctx.request.get(`https://api.bilibili.com/x/space/wbi/arc/search?${q}`, {
    headers: { Referer: `https://space.bilibili.com/${mid}/` },
  });
  const j = await r.json();
  if (j.code === 0 && j.data && j.data.list && j.data.list.vlist) return j.data.list.vlist;
  return [];
}

/* ---------------- 分类主流程 ---------------- */
async function classify() {
  const { ctx, page } = await openBrowser();
  try {
    await page.goto('https://www.bilibili.com/', { waitUntil: 'domcontentloaded' });
    await ensureLogin(ctx, page);

    console.log('>>> 读取关注列表…');
    const list = await fetchAllFollowings(ctx);
    fs.writeFileSync(path.join(ROOT, 'followings.json'), JSON.stringify(list, null, 2));

    const matches = [];
    const seen = new Set();
    const add = (u, reason) => {
      if (seen.has(u.mid)) return;
      seen.add(u.mid);
      matches.push({ mid: u.mid, uname: u.uname, sign: u.sign || '', reason });
    };

    // 第一遍：昵称/签名/认证/直播间标题 关键词
    for (const u of list) {
      const hay = [u.uname, u.sign || '', (u.official && u.official.title) || '', (u.live_room && u.live_room.title) || ''].join(' ');
      if (R_DANCE.test(hay)) add(u, '舞见/舞蹈');
      else if (R_COS.test(hay)) add(u, 'cosplay');
      else if (R_BEAUTY.test(hay)) add(u, '美女/颜值');
    }
    console.log(`>>> 关键词命中 ${matches.length} 人`);

    // 第二遍：未命中者查近期投稿分区（舞蹈129 / 时尚155 / 美妆157）
    if (CHECK_ARCHIVES) {
      const wbi = await getWbiKeys(ctx);
      const rest = list.filter(u => !seen.has(u.mid));
      console.log(`>>> 分区检查其余 ${rest.length} 人…`);
      let i = 0;
      for (const u of rest) {
        i++;
        try {
          const v = await getArchives(ctx, wbi, u.mid);
          const typeids = v.map(x => x.typeid);
          const titles = v.map(x => x.title || '').join(' ');
          if (typeids.includes(129)) add(u, '投稿舞蹈区');
          else if (R_COS.test(titles) || typeids.includes(155) || typeids.includes(157) || R_BEAUTY.test(titles))
            add(u, R_COS.test(titles) ? '投稿含cos' : '时尚/美妆区');
        } catch { /* 单个用户失败跳过 */ }
        await sleep(jitter(180, 420));
        if (i % 50 === 0) console.log(`    分区 ${i}/${rest.length} 命中 ${matches.length}`);
      }
    }

    fs.writeFileSync(path.join(ROOT, 'matches.json'), JSON.stringify(matches, null, 2));
    console.log('\n' + '='.repeat(60));
    console.log(`命中总数: ${matches.length} 人（已保存 matches.json）`);
    matches.forEach((m, idx) => console.log(`${String(idx + 1).padStart(3)}. [${m.reason}] ${m.uname} (mid=${m.mid}) ${(m.sign || '').slice(0, 40)}`));
    console.log('\n>>> 下一步：运行  node run.mjs unfollow  执行取关');
  } finally {
    await ctx.close();
  }
}

/* ---------------- 取关（限频感知，自动分批+冷却） ----------------
 * 经验结论（来自本次实践）：
 *   - B 站 /x/relation/modify 接口存在"每时间窗口约 100 次"的取关配额，
 *     超过即返回 -352（限频）。间隔快慢（300ms 或 1.2s）不影响配额，只影响触发快慢。
 *   - 冷却 15~20 分钟后配额重置，可一次清空 100+。
 *   - 冷却后单批上限设为 BATCH_LIMIT（默认 90），留余量避免擦线触发。
 *
 * 用法：
 *   node run.mjs unfollow         单批手动模式：跑一批即停（熔断退出），适合手动控制
 *   node run.mjs unfollow --auto  全自动模式：自动分批，批间自动冷却，直到清空 matches.json
 * 参数（改这里即可调整策略）：
 *   BATCH_LIMIT / COOLDOWN_MS / INTERVAL_MS / CONSEC_FAIL_STOP
 * ------------------------------------------------------------------ */
const BATCH_LIMIT = 90;                        // 每批最多取关数（配额约100，留余量）
const COOLDOWN_MS = 15 * 60 * 1000;            // 批间冷却时长（验证过：冷却后一次可清空100+）
const INTERVAL_MS = [300, 600];                // 请求间隔随机区间
const CONSEC_FAIL_STOP = 5;                    // 连续失败熔断阈值

async function unfollow(opts = {}) {
  const matches = JSON.parse(fs.readFileSync(path.join(ROOT, 'matches.json'), 'utf8'));
  if (!matches.length) { console.log('matches.json 为空'); return; }
  const auto = !!opts.auto;
  console.log(`>>> 待取关 ${matches.length} 人`);
  if (auto) console.log(`   --auto 模式：每批≤${BATCH_LIMIT}，批间冷却 ${COOLDOWN_MS / 60000} 分钟，自动续跑直至清空`);

  const { ctx, page } = await openBrowser();
  try {
    await page.goto('https://www.bilibili.com/', { waitUntil: 'domcontentloaded' });
    await ensureLogin(ctx, page);

    // 在页面内发请求（page.evaluate 里的 fetch）：带真实浏览器指纹/cookie/Origin，
    // 与手动点击"取消关注"等价，避免被接口风控以非浏览器特征拒绝。
    // 注意：B 站已废弃 /x/relation/unfollow（404），现役取关接口为 /x/relation/modify，参数 act=2(取关) re_type=1。
    let ok = 0, fail = 0, consecFail = 0;
    let batchCount = 0;
    const doneMids = new Set();
    const cooldown = async why => {
      console.log(`\n>>> ${why}，冷却 ${COOLDOWN_MS / 60000} 分钟后自动继续…（已成功 ${ok}，失败 ${fail}，剩余 ${matches.length - doneMids.size}）`);
      await sleep(COOLDOWN_MS);
      consecFail = 0;
      batchCount = 0;
      console.log(`>>> 冷却结束，继续取关…`);
    };

    for (const x of matches) {
      if (auto && batchCount >= BATCH_LIMIT) await cooldown(`已达单批上限 ${BATCH_LIMIT} 次`);

      try {
        const res = await page.evaluate(async fid => {
          const csrf = (document.cookie.match(/bili_jct=([^;]+)/) || [])[1] || '';
          const body = new URLSearchParams();
          body.append('fid', fid);
          body.append('act', '2');
          body.append('re_type', '1');
          body.append('csrf', csrf);
          const r = await fetch('https://api.bilibili.com/x/relation/modify', {
            method: 'POST',
            credentials: 'include',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: body.toString(),
          });
          return { status: r.status, body: await r.text() };
        }, x.mid);
        let j;
        try { j = JSON.parse(res.body); }
        catch { fail++; console.warn(`非JSON响应 ${x.uname} (${x.mid}) status=${res.status} body=${res.body.slice(0, 80)}`); await sleep(jitter(INTERVAL_MS[0], INTERVAL_MS[1])); continue; }
        if (j.code === 0) { ok++; consecFail = 0; doneMids.add(x.mid); batchCount++; }
        else {
          fail++;
          consecFail++;
          console.warn(`取关失败 [${j.code}] ${x.uname} (${x.mid}): ${j.message}`);
          if (j.code === -412) {
            console.error('>>> 触发风控 -412，需长时间冷却（建议 1~2 小时）');
            if (auto) await cooldown('触发 -412');
            else break;
          }
          if (consecFail >= CONSEC_FAIL_STOP) {
            if (auto) await cooldown(`连续 ${consecFail} 次失败（-352 限频未解除）`);
            else { console.error(`>>> 连续 ${consecFail} 次失败，自动暂停（已取关不会重复，冷却后重跑续跑）`); break; }
          }
        }
      } catch (e) { fail++; console.warn(`请求异常 ${x.uname}: ${e.message}`); }
      await sleep(jitter(INTERVAL_MS[0], INTERVAL_MS[1]));
      if ((ok + fail) % 50 === 0) console.log(`    进度 ${ok + fail}/${matches.length}（成功${ok} 失败${fail}）`);
    }
    console.log(`\n>>> 取关完成：成功 ${ok}，失败 ${fail}`);
    const remain = matches.filter(m => !doneMids.has(m.mid));
    fs.writeFileSync(path.join(ROOT, 'matches.json'), JSON.stringify(remain, null, 2));
    if (remain.length) console.log(`  已更新 matches.json：剩余待取关 ${remain.length} 人（下次运行 node run.mjs unfollow --auto 续跑）`);
    else console.log(`  matches.json 已清空：本次清单全部处理完毕`);
  } finally {
    await ctx.close();
  }
}

/* ---------------- 入口 ---------------- */
const cmd = process.argv[2];
const auto = process.argv.includes('--auto');
if (cmd === 'classify') classify().catch(e => { console.error('出错:', e.message); process.exit(1); });
else if (cmd === 'unfollow') unfollow({ auto }).catch(e => { console.error('出错:', e.message); process.exit(1); });
else console.log('用法: node run.mjs classify | unfollow [--auto]');

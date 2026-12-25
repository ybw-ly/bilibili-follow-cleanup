/* ============================================================================
 * 给指定 up 主视频挨个投币
 *
 * 用法:
 *   node coin_all.mjs <up主mid> [每视频投币数1~2] [最多投N个视频,0=全部]
 *   例: node coin_all.mjs 546195 2 30
 *
 * 流程:
 *   1. Playwright 打开 up 主空间页 → 滚动加载收集视频 bvid（DOM 抓取）
 *   2. 校验登录态（SESSDATA / bili_jct / buvid3，buvid3 缺失会被风控）
 *   3. 逐个视频：先查 archive/coins 跳过已投的 → coin/add 投币
 *   4. 串行 + 随机间隔（避开 34004 投币间隔限制），断点续跑，结果落盘
 *
 * 接口依据: https://github.com/pskdje/bilibili-API-collect/blob/main/docs/video/action.md
 *   投币 POST /x/web-interface/coin/add
 *     bvid + multiply(≤2) + select_like(0/1) + csrf(bili_jct)
 *     返回码: 0成功 / -101未登录 / -104硬币不足 / -111csrf失败 / -403账号异常
 *            34002不能给自己投 / 34004间隔太短 / 34005已投或超上限
 *   查已投 GET /x/web-interface/archive/coins?bvid=xxx → data.multiply(0=未投)
 *
 * 注意:
 *   - 投币消耗自己账号的硬币（账号资产），先确认硬币够
 *   - 批量投币有风控风险，建议 MAX_VIDEOS 别太大 + 间隔别改太短
 * ============================================================================ */
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PROFILE_DIR = path.join(ROOT, 'profile');
const RESULT = path.join(ROOT, 'coin_result.json');

/* ===== 配置 ===== */
const MID = Number(process.argv[2] || 0);          // up 主 mid（必填）
const MULTIPLY = Math.min(2, Math.max(1, Number(process.argv[3] || 1))); // 每视频投币数 1~2
const MAX_VIDEOS = Number(process.argv[4] || 0);   // 最多投 N 个视频，0=全部
const SELECT_LIKE = 0;                             // 是否同时点赞（1=点，默认不点，少一个风控面）
const MIN_INTERVAL = 4000;                         // 投币间隔下限(ms)
const MAX_INTERVAL = 7000;                         // 投币间隔上限(ms)

const sleep = ms => new Promise(r => setTimeout(r, ms));
const jitter = (a, b) => a + Math.random() * (b - a);

/* ---- 抓取 up 主空间页视频列表（滚动加载） ---- */
async function collectVideos(page, mid) {
  await page.goto(`https://space.bilibili.com/${mid}/video`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await sleep(5000);

  const seen = new Map();   // bvid -> title
  let noNew = 0;
  while (true) {
    const items = await page.evaluate(() => {
      const out = [];
      const nodes = document.querySelectorAll('.small-item, .v-item, .bili-video-card, a[href*="/video/BV"]');
      nodes.forEach(n => {
        let href = n.getAttribute('href') || (n.closest && n.closest('a[href*="/video/BV"]')?.getAttribute('href')) || '';
        const m = href.match(/\/video\/(BV[0-9A-Za-z]+)/);
        if (!m) return;
        let title = n.getAttribute('title') || '';
        if (!title) {
          const t = n.querySelector?.('.title, .bili-video-card__info--tit')?.textContent?.trim();
          if (t) title = t;
        }
        if (!title) title = n.textContent?.replace(/\s+/g, ' ').trim().slice(0, 40) || '';
        out.push({ bvid: m[1], title });
      });
      return out;
    });

    let added = 0;
    for (const it of items) {
      if (!seen.has(it.bvid)) { seen.set(it.bvid, it.title || ''); added++; }
    }
    console.log(`  [列表] 已收集 ${seen.size} 个视频（本轮 +${added}）`);
    if (MAX_VIDEOS && seen.size >= MAX_VIDEOS) break;
    if (added === 0) { noNew++; if (noNew >= 3) break; } else { noNew = 0; }

    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await sleep(jitter(1800, 3000));
  }
  return [...seen.entries()].map(([bvid, title]) => ({ bvid, title })).slice(0, MAX_VIDEOS || undefined);
}

/* ---- 查询某视频是否已投过（data.multiply > 0 表示已投） ---- */
async function hasCoined(page, bvid) {
  const text = await page.evaluate(async (bvid) => {
    const r = await fetch(`https://api.bilibili.com/x/web-interface/archive/coins?bvid=${bvid}`, { credentials: 'include' });
    return await r.text();
  }, bvid);
  try {
    const j = JSON.parse(text);
    if (j.code === 0) return (j.data && j.data.multiply > 0) || false;
    return false; // 查询失败按未投处理，交给投币接口兜底
  } catch { return false; }
}

/* ---- 投币 ---- */
async function addCoin(page, { bvid, multiply, select_like }) {
  const text = await page.evaluate(async ({ bvid, multiply, select_like }) => {
    const csrf = (document.cookie.match(/bili_jct=([^;]+)/) || [])[1] || '';
    const body = new URLSearchParams();
    body.append('bvid', bvid);
    body.append('multiply', String(multiply));
    body.append('select_like', String(select_like));
    body.append('csrf', csrf);
    const r = await fetch('https://api.bilibili.com/x/web-interface/coin/add', {
      method: 'POST', credentials: 'include',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
    return await r.text();
  }, { bvid, multiply, select_like });
  try { return JSON.parse(text); } catch { return { code: -1, message: '非JSON响应' }; }
}

const CODE_MSG = {
  '0': '成功', '-101': '未登录', '-102': '账号封停', '-104': '硬币不足', '-111': 'csrf校验失败',
  '-400': '请求错误', '-403': '账号异常/风控', '10003': '稿件不存在', '34002': '不能给自己投币',
  '34003': '非法投币数量', '34004': '投币间隔太短', '34005': '已投过/超过上限',
};

async function main() {
  if (!MID) { console.error('用法: node coin_all.mjs <up主mid> [投币数1~2] [最多视频数,0=全部]'); process.exit(1); }
  console.log(`>>> 目标 up 主 mid=${MID}，每视频投 ${MULTIPLY} 币${MAX_VIDEOS ? `，最多 ${MAX_VIDEOS} 个视频` : '（全部视频）'}\n`);

  const ctx = await chromium.launchPersistentContext(PROFILE_DIR, {
    headless: false, channel: 'chrome', viewport: null,
    args: ['--start-maximized', '--disable-blink-features=AutomationControlled'],
  });
  const page = ctx.pages()[0] || await ctx.newPage();
  try {
    /* 1. 登录态检查 */
    await page.goto('https://www.bilibili.com', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await sleep(3000);
    const cookies = await ctx.cookies('https://www.bilibili.com');
    const c = n => cookies.find(x => x.name === n)?.value || '';
    const sess = c('SESSDATA'), jct = c('bili_jct'), buvid3 = c('buvid3');
    console.log(`>>> 登录态: SESSDATA ${sess ? '✓' : '✗'} | bili_jct ${jct ? '✓' : '✗'} | buvid3 ${buvid3 ? '✓' : '✗(缺失易风控)'}`);
    if (!sess || !jct) { console.error('!! 未登录，请在打开的浏览器里登录后重跑。'); process.exit(2); }
    if (!buvid3) console.warn('!! buvid3 缺失，投币可能触发风控（可访问 bilibili.com 自动生成后再试）');

    /* 2. 收集视频列表 */
    console.log('\n=== 收集视频列表 ===');
    const videos = await collectVideos(page, MID);
    console.log(`>>> 共收集 ${videos.length} 个视频\n`);
    if (!videos.length) { console.error('!! 未抓到视频，可能空间页结构变化或 mid 错误，中止。'); process.exit(2); }

    /* 3. 逐个投币 */
    console.log('=== 开始投币 ===');
    const ok = [], skip = [], fail = [];
    for (let i = 0; i < videos.length; i++) {
      const v = videos[i];
      console.log(`  [${i + 1}/${videos.length}] ${v.bvid} ${v.title ? '| ' + v.title : ''}`);

      /* 3a. 已投过则跳过 */
      const coined = await hasCoined(page, v.bvid);
      if (coined) {
        skip.push(v); console.log('      ↳ 已投过，跳过');
        continue;
      }

      /* 3b. 投币（34004 间隔太短时等更久重试一次） */
      let j = await addCoin(page, { bvid: v.bvid, multiply: MULTIPLY, select_like: SELECT_LIKE });
      if (j.code === 34004) {
        const w = jitter(15000, 25000);
        console.log(`      ↳ 投币间隔太短，等待 ${(w / 1000).toFixed(0)}s 重试`);
        await sleep(w);
        j = await addCoin(page, { bvid: v.bvid, multiply: MULTIPLY, select_like: SELECT_LIKE });
      }

      if (j.code === 0) {
        ok.push(v); console.log(`      ✓ 投币成功（${MULTIPLY} 币${j.data?.like ? '+赞' : ''}）`);
      } else if (j.code === 34005) {
        skip.push(v); console.log(`      ↳ 已投过（${CODE_MSG[j.code]}），跳过`);
      } else if (j.code === -104) {
        fail.push({ ...v, code: j.code, msg: CODE_MSG[j.code] });
        console.log(`      ✗ 硬币不足，停止后续投币`); break;
      } else if (j.code === -101 || j.code === -102 || j.code === -403) {
        fail.push({ ...v, code: j.code, msg: CODE_MSG[j.code] });
        console.log(`      ✗ ${CODE_MSG[j.code]}，停止`); break;
      } else {
        fail.push({ ...v, code: j.code, msg: j.message || CODE_MSG[j.code] });
        console.log(`      ✗ ${CODE_MSG[j.code] || ('code=' + j.code) + ' ' + (j.message || '')}`);
      }

      await sleep(jitter(MIN_INTERVAL, MAX_INTERVAL));
    }

    /* 4. 落盘 + 汇总 */
    fs.writeFileSync(RESULT, JSON.stringify({ mid: MID, multiply: MULTIPLY, ok, skip, fail }, null, 2));
    console.log('\n' + '='.repeat(60));
    console.log(`投币完成: 成功 ${ok.length} | 已投跳过 ${skip.length} | 失败 ${fail.length}`);
    if (ok.length) console.log('成功: ' + ok.map(v => v.bvid).join(' '));
    if (fail.length) console.log('失败: ' + fail.map(f => `${f.bvid}(${f.msg})`).join(' '));
  } finally {
    await ctx.close();
  }
}
main().catch(e => { console.error('出错:', e.message); process.exit(1); });

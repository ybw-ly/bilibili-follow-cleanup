// 动态+vlog 综合扫描：对当前仍关注的账号，同时抓 投稿标题 和 动态视频标题，
// 用扩展关键词（cos/舞蹈/颜值/旅拍/vlog/办卡/舰长 等隐性信号）判定
// 用法: node vlogscan.mjs <limit?>    limit 可选（抽样用）
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const PROFILE_DIR = path.join(ROOT, 'profile');
const VMID = 7714341;

const sleep = ms => new Promise(r => setTimeout(r, ms));
const jitter = (a, b) => a + Math.random() * (b - a);

// ---------------- 关键词 ----------------
const TARGET_TIDS = new Set([129, 155, 157]); // 舞蹈/时尚/美妆
const R_COS    = /cosplay|coser|集邮|c服|漫展|签售|正片|角色扮演|出[粉黑红蓝白紫绿金银灰黄青橙][\w]{1,3}发/;
const R_DANCE  = /宅舞|舞见|翻跳|跳支舞|编舞|直拍|应援|韩舞|女团舞|手势舞|KPOP|抖舞|路演/;
const R_BEAUTY = /写真|变装|换装|丝袜|黑丝|白丝|纯欲|御姐|颜值|福利|美妆|女仆|水手服|清凉|泳装|比基尼|沙滩|旅拍|男朋友视角|女友视角|高马尾|双马尾|黑长直/;
const R_VLOG   = /vlog|VLOG|日常|记录|plog|出差|旅行|度假/;
const R_DYN    = /办卡|舰长|上舰|提督|加v|私信领取|直播通知|开播通知|图包|直拍图|写真集|穿搭/;

function classifyText(title, typeid) {
  if (TARGET_TIDS.has(typeid)) return typeid === 129 ? 'DANCE' : 'BEAUTY';
  if (R_COS.test(title)) return 'COS';
  if (R_DANCE.test(title)) return 'DANCE';
  if (R_BEAUTY.test(title)) return 'BEAUTY';
  return null;
}

function classifyAll(archives, dynTitles) {
  // 投稿优先
  for (const a of archives) {
    const c = classifyText(a.title || '', a.typeid);
    if (c) return { cat: c, src: '投稿:' + (a.title || '') };
  }
  // 动态标题
  for (const t of dynTitles) {
    const c = classifyText(t, 0);
    if (c) return { cat: c, src: '动态:' + t };
    // 网红运营信号（办卡/舰长 等，强烈指向颜值/主播类）
    if (R_DYN.test(t)) return { cat: 'BEAUTY', src: '动态运营:' + t };
  }
  // vlog 信号（弱，需配合颜值词才判定）
  for (const t of dynTitles) {
    if (R_VLOG.test(t) && R_BEAUTY.test(t)) return { cat: 'BEAUTY', src: 'vlog:' + t };
  }
  return null;
}

// 官方号识别（官方/企业/游戏主站，不应删除）
const R_OFFICIAL = /_Official|官方|主站|官方账号|企业认证|蓝V|游戏官方|动漫官方|公司/i;

// ---------------- 主流程 ----------------
async function main() {
  const ctx = await chromium.launchPersistentContext(PROFILE_DIR, {
    headless: false, channel: 'chrome', viewport: null,
    args: ['--disable-blink-features=AutomationControlled'],
  });
  const page = ctx.pages()[0] || await ctx.newPage();
  try {
    await page.goto('https://www.bilibili.com/', { waitUntil: 'domcontentloaded' });
    await sleep(2500);

    // 拉当前关注列表
    const followings = [];
    let pn = 1, total = Infinity;
    while (followings.length < total) {
      const r = await ctx.request.get(`https://api.bilibili.com/x/relation/followings?vmid=${VMID}&pn=${pn}&ps=50&order=desc`);
      const j = await r.json();
      if (j.code !== 0) throw new Error('拉取关注列表失败: ' + j.message);
      total = j.data.total;
      followings.push(...j.data.list);
      if (followings.length >= total) break;
      pn++;
      await sleep(jitter(200, 400));
    }
    console.log(`>>> 当前关注 ${followings.length} 人`);

    const limit = process.argv[2] ? parseInt(process.argv[2]) : followings.length;
    const todo = followings.slice(0, limit);
    const hits = { DANCE: [], COS: [], BEAUTY: [] };
    const none = [];
    let i = 0;

    for (const u of todo) {
      i++;
      let archives = [];
      let dynTitles = [];

      // 拦截投稿接口
      let arc = null;
      const onArc = async resp => {
        const url = resp.url();
        if (url.includes('/x/space/wbi/arc/search') || url.includes('/x/space/arc/search')) {
          try { const j = await resp.json(); if (j?.data?.list?.vlist) arc = j.data.list.vlist; } catch {}
        }
      };
      // 拦截动态接口
      let dyn = null;
      const onDyn = async resp => {
        if (resp.url().includes('/x/polymer/web-dynamic/v1/feed/space')) {
          try { const j = await resp.json(); if (j?.data?.items?.length) dyn = j.data.items; } catch {}
        }
      };

      try {
        // 动态页（同时含动态 + 可能触发投稿）
        page.on('response', onArc); page.on('response', onDyn);
        await page.goto(`https://space.bilibili.com/${u.mid}/dynamic`, { waitUntil: 'domcontentloaded', timeout: 25000 });
        for (let w = 0; w < 10 && !(arc && dyn); w++) await sleep(400);
        page.off('response', onArc); page.off('response', onDyn);
      } catch {}
      if (!arc) {
        try {
          page.on('response', onArc);
          await page.goto(`https://space.bilibili.com/${u.mid}/video`, { waitUntil: 'domcontentloaded', timeout: 25000 });
          for (let w = 0; w < 8 && !arc; w++) await sleep(400);
          page.off('response', onArc);
        } catch {}
      }

      if (arc) archives = arc.slice(0, 8);
      if (dyn) {
        dynTitles = dyn.map(it => {
          const md = it.modules?.module_dynamic;
          const major = md?.major;
          const arch = major?.archive || major?.opus || {};
          const t = arch?.title || arch?.summary || md?.desc?.text || '';
          return typeof t === 'string' ? t : String(t || '');
        }).filter(t => t && t.trim());
      }

      // 官方号过滤：官方认证 或 昵称带官方特征，不删
      const official = (u.official_verify && u.official_verify.desc) || '';
      if (!R_OFFICIAL.test(u.uname) && !R_OFFICIAL.test(official)) {
        const result = classifyAll(archives, dynTitles);
        if (result) {
          hits[result.cat].push({ mid: u.mid, uname: u.uname, sign: u.sign || '', reason: result.cat, sample: result.src.slice(0, 50) });
        } else {
          none.push({ mid: u.mid, uname: u.uname, sign: u.sign || '', reason: 'NONE', dynSample: dynTitles.slice(0, 2) });
        }
      }

      await sleep(jitter(1000, 1800));
      if (i % 25 === 0) console.log(`  已扫 ${i}/${todo.length}  DANCE=${hits.DANCE.length} COS=${hits.COS.length} BEAUTY=${hits.BEAUTY.length} NONE=${none.length}`);
    }

    fs.writeFileSync(path.join(ROOT, 'vlogscan.json'), JSON.stringify({ DANCE: hits.DANCE, COS: hits.COS, BEAUTY: hits.BEAUTY, NONE: none }, null, 2));
    console.log('='.repeat(60));
    console.log(`动态+vlog 扫描完成（处理 ${i} 人）:`);
    console.log(`  DANCE: ${hits.DANCE.length}`);
    console.log(`  COS:   ${hits.COS.length}`);
    console.log(`  BEAUTY:${hits.BEAUTY.length}`);
    console.log(`  NONE:  ${none.length}`);
    ['DANCE', 'COS', 'BEAUTY'].forEach(k => {
      if (hits[k].length) {
        console.log(`  --- ${k}（最多15例）---`);
        hits[k].slice(0, 15).forEach(x => console.log(`   ${x.uname} | ${x.sample}`));
      }
    });
  } finally {
    await ctx.close();
  }
}
main().catch(e => { console.error('出错:', e.message); process.exit(1); });

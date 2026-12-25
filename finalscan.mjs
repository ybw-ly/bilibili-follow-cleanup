// 综合补扫：扩展分区表(加入199轻舞蹈/21原创) + 扩展关键词 + 动态标题，全维度判定
// 用法: node finalscan.mjs <limit?>
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const PROFILE_DIR = path.join(ROOT, 'profile');
const VMID = 7714341;

const sleep = ms => new Promise(r => setTimeout(r, ms));
const jitter = (a, b) => a + Math.random() * (b - a);

/* ---------------- 扩展目标分区 ----------------
 * 129 舞蹈 / 155 时尚 / 157 美妆  → 直接命中
 * 199 轻舞蹈·抖舞 / 21 原创(需配合关键词)  → 新增
 */
const HARD_TIDS = new Set([129, 155, 157, 199]);   // 直接命中
const SOFT_TIDS = new Set([21]);                    // 需配合关键词
/* 扩展关键词（含 21 原创区常见擦边词） */
const R_COS    = /cosplay|coser|集邮|c服|漫展|签售|正片|角色扮演|to签|寄拍|摄影会|约拍|妆造/i;
const R_DANCE  = /宅舞|舞见|翻跳|跳支舞|编舞|直拍|应援|韩舞|女团舞|手势舞|KPOP|抖舞|路演|up ?down|摆尾/i;
const R_BEAUTY = /写真|变装|换装|丝袜|黑丝|白丝|纯欲|御姐|颜值|福利|美妆|女仆|水手服|清凉|泳装|比基尼|沙滩|旅拍|擦边|腿|韵味|看脸|酒杯腿|妹妹|美人鱼|丝滑|坐胯/i;
const R_21HINT = /看脸|韵味|酒杯腿|妹妹|御姐|甜妹|抖舞|跳舞|跳舞的|爱跳舞|舞蹈|cover|腿|黑丝|丝/; // 原创区擦边/舞蹈辅助词

function classify(v, dynTitles) {
  const title = (v.title || '');
  const tid = v.typeid;
  if (HARD_TIDS.has(tid)) {
    if (tid === 129 || tid === 199) return { cat: 'DANCE', src: `投稿分区${tid}` };
    return { cat: 'BEAUTY', src: `投稿分区${tid}` };
  }
  if (SOFT_TIDS.has(tid) && R_21HINT.test(title)) {
    if (R_DANCE.test(title)) return { cat: 'DANCE', src: `原创区:${title.slice(0,20)}` };
    return { cat: 'BEAUTY', src: `原创区:${title.slice(0,20)}` };
  }
  if (R_COS.test(title)) return { cat: 'COS', src: title.slice(0, 25) };
  if (R_DANCE.test(title)) return { cat: 'DANCE', src: title.slice(0, 25) };
  if (R_BEAUTY.test(title)) return { cat: 'BEAUTY', src: title.slice(0, 25) };
  for (const t of dynTitles) {
    if (R_COS.test(t)) return { cat: 'COS', src: '动态:' + t.slice(0, 20) };
    if (R_DANCE.test(t)) return { cat: 'DANCE', src: '动态:' + t.slice(0, 20) };
    if (R_BEAUTY.test(t)) return { cat: 'BEAUTY', src: '动态:' + t.slice(0, 20) };
  }
  return null;
}

const R_OFFICIAL = /_Official|官方|主站|企业认证|游戏官方|动漫官方|公司/i;

async function main() {
  const ctx = await chromium.launchPersistentContext(PROFILE_DIR, {
    headless: false, channel: 'chrome', viewport: null,
    args: ['--disable-blink-features=AutomationControlled'],
  });
  const page = ctx.pages()[0] || await ctx.newPage();
  try {
    await page.goto('https://www.bilibili.com/', { waitUntil: 'domcontentloaded' });
    await sleep(2500);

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

      let arc = null;
      const onArc = async resp => {
        if (resp.url().includes('/x/space/wbi/arc/search') || resp.url().includes('/x/space/arc/search')) {
          try { const j = await resp.json(); if (j?.data?.list?.vlist) arc = j.data.list.vlist; } catch {}
        }
      };
      let dyn = null;
      const onDyn = async resp => {
        if (resp.url().includes('/x/polymer/web-dynamic/v1/feed/space')) {
          try { const j = await resp.json(); if (j?.data?.items?.length) dyn = j.data.items; } catch {}
        }
      };

      try {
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

      if (arc) archives = arc.slice(0, 10);
      if (dyn) {
        dynTitles = dyn.map(it => {
          const md = it.modules?.module_dynamic;
          const major = md?.major;
          const arch = major?.archive || major?.opus || {};
          const t = arch?.title || arch?.summary || md?.desc?.text || '';
          return typeof t === 'string' ? t : String(t || '');
        }).filter(t => t && t.trim());
      }

      const official = (u.official_verify && u.official_verify.desc) || '';
      if (!R_OFFICIAL.test(u.uname) && !R_OFFICIAL.test(official)) {
        let found = null;
        for (const a of archives) { const c = classify(a, dynTitles); if (c) { found = c; break; } }
        if (!found) found = classify({ title: '', typeid: 0 }, dynTitles);
        if (found) {
          hits[found.cat].push({ mid: u.mid, uname: u.uname, sign: u.sign || '', reason: found.cat, sample: found.src });
        } else {
          none.push({ mid: u.mid, uname: u.uname, sign: u.sign || '', reason: 'NONE' });
        }
      }

      await sleep(jitter(900, 1500));
      if (i % 25 === 0) console.log(`  已扫 ${i}/${todo.length}  DANCE=${hits.DANCE.length} COS=${hits.COS.length} BEAUTY=${hits.BEAUTY.length}`);
    }

    fs.writeFileSync(path.join(ROOT, 'finalscan.json'), JSON.stringify({ DANCE: hits.DANCE, COS: hits.COS, BEAUTY: hits.BEAUTY, NONE: none }, null, 2));
    console.log('='.repeat(60));
    console.log(`综合补扫完成（处理 ${i} 人）:`);
    console.log(`  DANCE: ${hits.DANCE.length}`);
    console.log(`  COS:   ${hits.COS.length}`);
    console.log(`  BEAUTY:${hits.BEAUTY.length}`);
    ['DANCE', 'COS', 'BEAUTY'].forEach(k => {
      if (hits[k].length) {
        console.log(`  --- ${k}（最多20例）---`);
        hits[k].slice(0, 20).forEach(x => console.log(`   ${x.uname} | ${x.sample}`));
      }
    });
  } finally { await ctx.close(); }
}
main().catch(e => { console.error('出错:', e.message); process.exit(1); });

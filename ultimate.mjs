// 终极综合扫描：吸收全部已知漏网经验，对当前全部关注重扫
// 维度：
//  1. 分区：129舞蹈/155时尚/157美妆/199轻舞蹈/255宅舞/21原创(配词)
//  2. 投稿标题关键词
//  3. 动态标题关键词（含圈内话术：to签/出角色/集邮/约拍/寄拍/正片等）
//  4. 签名关键词
// 用法: node ultimate.mjs <limit?>
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const PROFILE_DIR = path.join(ROOT, 'profile');
const VMID = 7714341;

const sleep = ms => new Promise(r => setTimeout(r, ms));
const jitter = (a, b) => a + Math.random() * (b - a);

/* ---- 分区 ---- */
const HARD_TIDS = new Set([129, 155, 157, 199, 255]); // 舞蹈/时尚/美妆/轻舞蹈/宅舞
const SOFT_TIDS = new Set([21]);                       // 原创需配词

/* ---- 关键词（综合全部经验，避免泛词误伤） ---- */
const R_COS    = /cosplay|coser|集邮|c服|漫展|签售|正片|角色扮演|to签|寄拍|摄影会|约拍|妆造|出[^\s]{0,3}角色|出片/i;
const R_DANCE  = /宅舞|舞见|翻跳|跳支舞|编舞|直拍|应援|韩舞|女团舞|手势舞|KPOP|抖舞|路演|up\s?down|摆尾|舞蹈区/i;
const R_BEAUTY = /写真|变装|换装|丝袜|黑丝|白丝|纯欲|御姐|颜值|福利|美妆|女仆|水手服|清凉|泳装|比基尼|沙滩|旅拍|擦边|韵味|看脸|酒杯腿|美人鱼|丝滑|坐胯|短裙|女团|嗨丝|肉腿/i;
const R_SIGN   = /cos|舞见|舞蹈|颜值|写真|漫展|coser|擦边|泳装|网红|模特|御姐|萌妹|甜妹/i;
const R_OFFICIAL = /_Official|官方|主站|企业认证|游戏官方|动漫官方|公司/i;

function classifyVideo(v) {
  const title = (v.title || '');
  const tid = v.typeid;
  if (HARD_TIDS.has(tid)) {
    if (tid === 129 || tid === 199 || tid === 255) return 'DANCE';
    return 'BEAUTY';
  }
  if (SOFT_TIDS.has(tid) && R_BEAUTY.test(title)) return 'BEAUTY';
  if (R_COS.test(title)) return 'COS';
  if (R_DANCE.test(title)) return 'DANCE';
  if (R_BEAUTY.test(title)) return 'BEAUTY';
  return null;
}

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
      let arc = null, dyn = null;

      const onArc = async resp => {
        if (resp.url().includes('/x/space/wbi/arc/search') || resp.url().includes('/x/space/arc/search')) {
          try { const j = await resp.json(); if (j?.data?.list?.vlist) arc = j.data.list.vlist; } catch {}
        }
      };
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
      const isOfficial = R_OFFICIAL.test(u.uname) || R_OFFICIAL.test(official);

      let cat = null, src = null;
      // 1. 签名（弱信号，仅强词）
      if (!isOfficial && R_SIGN.test(u.sign || '')) {
        const m = (u.sign || '').match(R_COS) || (u.sign || '').match(R_DANCE) || (u.sign || '').match(R_BEAUTY);
        if (m) { cat = R_COS.test(u.sign) ? 'COS' : (R_DANCE.test(u.sign) ? 'DANCE' : 'BEAUTY'); src = '签名:' + u.sign.slice(0, 20); }
      }
      // 2. 投稿
      if (!cat && !isOfficial) {
        for (const a of archives) { const c = classifyVideo(a); if (c) { cat = c; src = `投稿[分区${a.typeid}]:${a.title.slice(0, 20)}`; break; } }
      }
      // 3. 动态
      if (!cat && !isOfficial) {
        for (const t of dynTitles) {
          if (R_COS.test(t)) { cat = 'COS'; src = '动态:' + t.slice(0, 20); break; }
          if (R_DANCE.test(t)) { cat = 'DANCE'; src = '动态:' + t.slice(0, 20); break; }
          if (R_BEAUTY.test(t)) { cat = 'BEAUTY'; src = '动态:' + t.slice(0, 20); break; }
        }
      }

      if (cat) hits[cat].push({ mid: u.mid, uname: u.uname, sign: u.sign || '', reason: cat, sample: src });
      else none.push({ mid: u.mid, uname: u.uname, sign: u.sign || '', reason: 'NONE' });

      await sleep(jitter(900, 1500));
      if (i % 25 === 0) console.log(`  已扫 ${i}/${todo.length}  DANCE=${hits.DANCE.length} COS=${hits.COS.length} BEAUTY=${hits.BEAUTY.length}`);
    }

    fs.writeFileSync(path.join(ROOT, 'ultimate.json'), JSON.stringify({ DANCE: hits.DANCE, COS: hits.COS, BEAUTY: hits.BEAUTY, NONE: none }, null, 2));
    console.log('='.repeat(60));
    console.log(`终极扫描完成（处理 ${i} 人）:`);
    console.log(`  DANCE: ${hits.DANCE.length}`);
    console.log(`  COS:   ${hits.COS.length}`);
    console.log(`  BEAUTY:${hits.BEAUTY.length}`);
    ['DANCE', 'COS', 'BEAUTY'].forEach(k => {
      if (hits[k].length) {
        console.log(`  --- ${k}（最多25例）---`);
        hits[k].slice(0, 25).forEach(x => console.log(`   ${x.uname} | ${x.sample}`));
      }
    });
  } finally { await ctx.close(); }
}
main().catch(e => { console.error('出错:', e.message); process.exit(1); });

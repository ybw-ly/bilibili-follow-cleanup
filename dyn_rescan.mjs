/* ============================================================================
 * 动态层全量重扫（三层判定）：签名 → 投稿标题(30条) → 动态文本(滚动抓取)
 * 只收集命中，不取关（先展示名单等用户确认，符合既定流程）
 *
 * 特性：双页交错并行（2倍速）；断点续跑（每10人 checkpoint）；
 *       强词单发即中；弱词需 ≥2 条不同标题/动态命中才判定
 * 背景：思涼poi 漏网复盘 —— 签名无词、新10条标题软化、信号全在动态区
 *       （置顶签售行程 + 每条动态"一种很新的cosplay"），故新增动态层
 * 用法: node dyn_rescan.mjs
 * ============================================================================ */
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const PROFILE_DIR = path.join(ROOT, 'profile');
const VMID = 7714341;
const CKPT = path.join(ROOT, 'dyn_rescan_ckpt.json');
const OUT = path.join(ROOT, 'dyn_rescan_hits.json');
const FRESH = path.join(ROOT, 'fresh_following.json');
const OLD = path.join(ROOT, 'current_following.json');

const sleep = ms => new Promise(r => setTimeout(r, ms));
const jitter = (a, b) => a + Math.random() * (b - a);

/* 已取关名单（含本会话：思涼poi 2641500） */
const REMOVED = new Set([
  85122453, 291649149, 1198501323, 544214153,          // miss4
  3546591254285060, 191581, 121286338, 44364492,       // 批量1
  895617, 285099304, 4974304, 3461578053651308,        // 批量2
  2641500,                                              // 思涼poi
  2052138329, 3546595767355530, 3546810901597029, 1383020261, // 雯酱SAMA-/小狗耶鲁特/小椰抱枕ouo/吉香狗
  1395053138,                                              // 呆呆萱大王（tag Cosplay，用户确认取关）
]);
const KEEP_MIDS = new Set([9717562, 252061392, 7411635]); // 含 头发Hair(用户确认保留)
const FAMOUS_MIDS = new Set([
  546195, 703007996, 9614619, 27975004, 258150797, 1001901057, 2206456, 352610954, 72270557, 1467806687,
]);

/* ---- 签名层正则（含黑话） ---- */
const R_COS_S    = /cosplay|coser|cos|集邮|c服|漫展|签售|正片|角色扮演|to签|寄拍|摄影会|约拍|妆造|出片|场照|出[^\s]{0,3}角色|烤斯普雷/i;
const R_DANCE_S  = /舞见|宅舞|翻跳|跳支舞|编舞|直拍|应援|韩舞|女团舞|手势舞|KPOP|抖舞|路演|摆尾|舞蹈|舞担|舞区|摇一摇|一遍过/i;
const R_BEAUTY_S = /写真|变装|换装|丝袜|黑丝|白丝|纯欲|御姐|颜值|福利|美妆|女仆|水手服|清凉|泳装|比基尼|沙滩|旅拍|擦边|韵味|看脸|酒杯腿|美人鱼|坐胯|短裙|女团|嗨丝|肉腿|泳装照|女仆装|高p|纯欲系|清纯|门槛|口令|露脚|足控|助眠|ASMR|asmr/i;

/* ---- 标题/动态层正则 ---- */
const STRONG_T = /cosplay|coser|集邮|c服|漫展|签售|cos正片|角色扮演|to签|寄拍|摄影会|约拍|场照|烤斯普雷|写真|变装|换装|丝袜|黑丝|白丝|纯欲|御姐|颜值|女仆|水手服|泳装|比基尼|擦边|门槛|口令|露脚|足控|助眠|ASMR|asmr|宅舞|舞见|翻跳|编舞|韩舞|女团舞|手势舞|KPOP|抖舞|路演|chinajoy|CJ展|cj展|cj拍|cj现场|cj看到|cos\b/i;
const WEAK_T = /摇一摇|一遍过|出片|正片|直拍|摆尾|短裙|嗨丝|肉腿|女仆装|JK|jk/i;

function classify(sign, titles, dyns) {
  if (sign) {
    if (R_COS_S.test(sign)) return { cat: 'COS', src: '签名:' + sign.slice(0, 30) };
    if (R_DANCE_S.test(sign)) return { cat: 'DANCE', src: '签名:' + sign.slice(0, 30) };
    if (R_BEAUTY_S.test(sign)) return { cat: 'BEAUTY', src: '签名:' + sign.slice(0, 30) };
  }
  const hay = titles.join(' ');
  const m = hay.match(STRONG_T);
  if (m) return { cat: 'TITLE', src: '标题强词:' + m[0] };
  const tWeak = titles.filter(t => WEAK_T.test(t));
  if (tWeak.length >= 2) return { cat: 'TITLE', src: `标题弱词x${tWeak.length}:` + tWeak[0].slice(0, 25) };
  /* ---- 动态层（新增） ---- */
  if (dyns && dyns.length) {
    const dHit = dyns.find(d => STRONG_T.test(d));
    if (dHit) return { cat: 'DYN', src: '动态强词:' + (dHit.match(STRONG_T) || [''])[0] + ' | ' + dHit.slice(0, 40) };
    const dWeak = dyns.filter(d => WEAK_T.test(d));
    if (dWeak.length >= 2) return { cat: 'DYN', src: `动态弱词x${dWeak.length}:` + dWeak[0].slice(0, 30) };
  }
  return null;
}

/* 拉取最新关注快照（页面内 fetch）；失败回退旧快照 */
async function fetchFreshList(page) {
  const all = [];
  for (let pn = 1; pn <= 40; pn++) {
    try {
      const res = await page.evaluate(async ({ vmid, pn }) => {
        const r = await fetch(
          `https://api.bilibili.com/x/relation/followings?vmid=${vmid}&pn=${pn}&ps=24&order=desc&jsonp=jsonp`,
          { credentials: 'include' },
        );
        return { status: r.status, body: await r.text() };
      }, { vmid: VMID, pn });
      if (res.status !== 200) { console.warn(`  快照 pn=${pn} HTTP ${res.status}`); break; }
      const j = JSON.parse(res.body);
      const list = j?.data?.list || [];
      if (!list.length) break;
      all.push(...list);
      if (list.length < 24) break;
      await sleep(jitter(800, 1400));
    } catch (e) { console.warn(`  快照 pn=${pn} 失败: ${e.message}`); break; }
  }
  return all;
}

async function main() {
  let done = [], hits = [];
  try {
    const ck = JSON.parse(fs.readFileSync(CKPT, 'utf8'));
    done = ck.done || [];
    hits = ck.hits || [];
    console.log(`>>> 恢复进度: 已处理 ${done.length} 人, 累计命中 ${hits.length} 人`);
  } catch {}

  const ctx = await chromium.launchPersistentContext(PROFILE_DIR, {
    headless: false, channel: 'chrome', viewport: null,
    args: ['--start-maximized', '--disable-blink-features=AutomationControlled'],
  });
  const page1 = ctx.pages()[0] || await ctx.newPage();
  const pA = await ctx.newPage();
  const pB = await ctx.newPage();
  try {
    await page1.goto('https://www.bilibili.com', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await sleep(3000);

    let list = await fetchFreshList(page1);
    if (list.length < 100) {
      console.warn(`>>> 最新快照仅 ${list.length} 人，回退旧快照 current_following.json`);
      const old = JSON.parse(fs.readFileSync(OLD, 'utf8'));
      list = Array.isArray(old) ? old : (old.data || old.list || []);
    } else {
      fs.writeFileSync(FRESH, JSON.stringify(list, null, 2));
    }

    const todo = list.filter(u =>
      !REMOVED.has(u.mid) && !KEEP_MIDS.has(u.mid) && !FAMOUS_MIDS.has(u.mid) &&
      (u.official_verify?.type || -1) === -1 && !done.includes(u.mid),
    );
    console.log(`>>> 快照 ${list.length} 人, 需扫描 ${todo.length} 人 (已处理 ${done.length} 跳过)`);

    const probe = async (u, page) => {
      try {
        // 1. 投稿页：签名 + 标题(30)
        await page.goto(`https://space.bilibili.com/${u.mid}/video`, { waitUntil: 'domcontentloaded', timeout: 40000 });
        await sleep(jitter(2400, 3200));
        const info = await page.evaluate(() => {
          const signEl = document.querySelector('#h-sign, .h-sign, [class*="h-sign"]');
          const sign = signEl ? (signEl.textContent || '').trim().slice(0, 120) : '';
          const titles = [];
          const seen = new Set();
          document.querySelectorAll('.bili-video-card, .small-item, .video-card').forEach(el => {
            const te = el.querySelector('.bili-video-card__info--tit, .title, .info--title, [title]');
            const t = te ? (te.getAttribute('title') || te.textContent || '').trim() : '';
            if (t && !seen.has(t)) { seen.add(t); titles.push(t.slice(0, 55)); }
          });
          return { sign, titles: titles.slice(0, 30) };
        });
        // 2. 动态页：滚动抓文本
        await page.goto(`https://space.bilibili.com/${u.mid}/dynamic`, { waitUntil: 'domcontentloaded', timeout: 40000 });
        await sleep(2600);
        const texts = new Set();
        for (let r = 0; r < 6; r++) {
          await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
          await sleep(jitter(1200, 1700));
          const batch = await page.evaluate(() => {
            const out = [];
            const host = document.querySelector('bili-dyn-list');
            const root = host && host.shadowRoot ? host.shadowRoot : document;
            root.querySelectorAll('.bili-dyn-item').forEach(el => {
              const t = (el.innerText || '').replace(/\s+/g, ' ').trim();
              if (t) out.push(t.slice(0, 120));
            });
            return out;
          });
          batch.forEach(t => texts.add(t));
        }
        return { u, info: { ...info, dyns: [...texts].slice(0, 20) } };
      } catch (e) {
        return { u, info: null, err: e.message };
      }
    };

    const processOne = (r) => {
      const { u, info, err } = r;
      done.push(u.mid);
      if (err || !info) { console.log(`  ✗ 抓取失败 ${u.uname} (mid=${u.mid}): ${err || '无内容'}`); return; }
      const cls = classify(info.sign || u.sign || '', info.titles, info.dyns);
      if (cls) {
        const h = {
          mid: u.mid, name: u.uname,
          sign: (info.sign || u.sign || '').slice(0, 60),
          cat: cls.cat, src: cls.src,
          sample: info.titles[0] || '',
          dynSample: (info.dyns || []).find(d => STRONG_T.test(d)) || (info.dyns || [])[0] || '',
        };
        hits.push(h);
        console.log(`  [命中][${cls.cat}] ${u.uname} (mid=${u.mid}) | ${cls.src}`);
      } else {
        console.log(`  - ${u.uname} (mid=${u.mid}) 无特征`);
      }
      if (done.length % 10 === 0) {
        fs.writeFileSync(CKPT, JSON.stringify({ done, hits }, null, 2));
        fs.writeFileSync(OUT, JSON.stringify(hits, null, 2));
      }
    };

    let pending = null;
    for (let i = 0; i < todo.length; i++) {
      const cur = probe(todo[i], i % 2 === 0 ? pA : pB);
      if (pending) processOne(await pending);
      pending = cur;
    }
    if (pending) processOne(await pending);

    fs.writeFileSync(CKPT, JSON.stringify({ done, hits }, null, 2));
    fs.writeFileSync(OUT, JSON.stringify(hits, null, 2));
    console.log('\n' + '='.repeat(60));
    console.log(`动态层重扫完成: 扫描 ${done.length} 人, 命中 ${hits.length} 人`);
    hits.forEach((h, i) => console.log(`${i + 1}. [${h.cat}] ${h.name} (mid=${h.mid}) | ${h.src} | 例: ${h.sample || h.dynSample}`));
  } finally {
    await ctx.close();
  }
}
main().catch(e => { console.error('出错:', e.message); process.exit(1); });

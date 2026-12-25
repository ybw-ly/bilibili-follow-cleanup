/* ============================================================================
 * DOM 内容级按页扫描：进入关注管理页，逐页扫描 → 签名判定 + DOM 内容判定 → 取关 → 翻页
 *
 * 双页面设计：
 *   - page1: 保持关注页（翻页、取关 fetch）
 *   - page2: 临时空间页（打开账号 /video，DOM 读真实投稿标题，绕过 arc/search 412）
 *
 * 判定顺序（每账号）：
 *   1. 签名关键词（cos/舞/擦边等，累积版含 cos 裸词/烤斯普雷）→ 直接命中
 *   2. 签名无特征 → page2 打开空间页，DOM 读标题 → 标题关键词判定
 *   3. 命中 → page1 页面内 fetch /x/relation/modify 取关
 *
 * 特性：真分页（每页24人）天然低限频；断点续跑；死循环检测
 * 用法: node page_dom_scan.mjs
 * ============================================================================ */
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const PROFILE_DIR = path.join(ROOT, 'profile');
const VMID = 7714341;
const CKPT = path.join(ROOT, 'page_dom_ckpt.json');

const sleep = ms => new Promise(r => setTimeout(r, ms));
const jitter = (a, b) => a + Math.random() * (b - a);

/* ---- 签名关键词（累积版） ---- */
const R_COS    = /cosplay|coser|cos|集邮|c服|漫展|签售|正片|角色扮演|to签|寄拍|摄影会|约拍|妆造|出片|场照|出[^\s]{0,3}角色|烤斯普雷/i;
const R_DANCE  = /舞见|宅舞|翻跳|跳支舞|编舞|直拍|应援|韩舞|女团舞|手势舞|KPOP|抖舞|路演|摆尾|舞蹈|舞担|舞区/i;
const R_BEAUTY = /写真|变装|换装|丝袜|黑丝|白丝|纯欲|御姐|颜值|福利|美妆|女仆|水手服|清凉|泳装|比基尼|沙滩|旅拍|擦边|韵味|看脸|酒杯腿|美人鱼|坐胯|短裙|女团|嗨丝|肉腿|泳装照|女仆装|高p|纯欲系|清纯/i;

/* ---- 标题关键词（DOM 内容判断用，收紧版避免弹幕梗误伤） ---- */
/* 注意：'妆造'太泛(科普/美妆语境也有)，从标题判定移除，仅保留强 cos 信号 */
const R_COS_T    = /cosplay|coser|集邮|c服|漫展|签售|cos正片|角色扮演|to签|寄拍|摄影会|约拍|出[^\s]{0,3}角色|出片|场照|烤斯普雷|cos\b/i;
const R_DANCE_T  = /宅舞|舞见|翻跳|跳支舞|编舞|直拍|应援|韩舞|女团舞|手势舞|KPOP|抖舞|路演|摆尾|舞蹈区|抖舞/i;
const R_BEAUTY_T = /写真|变装|换装|丝袜|黑丝|白丝|纯欲|御姐|颜值|美妆|女仆|水手服|清凉|泳装|比基尼|沙滩|旅拍|擦边|韵味|酒杯腿|坐胯|短裙|嗨丝|肉腿|泳装照|女仆装/i;

/* 顶流/知名UP + 已核实非目标账号黑名单（绝不能误删） */
const FAMOUS_MIDS = new Set([
  546195,        // 老番茄
  703007996,     // 影视飓风
  9614619,       // 华农兄弟
  27975004,      // 半佛仙人
  258150797,     // 蕾丝
  1001901057,    // 敬汉卿
  2206456,       // 何同学
  352610954,     // 番茄与漫波(动漫剪辑UP，已误删一次)
  72270557,      // 芳斯塔芙(科普UP，妆造误判)
  1467806687,    // Starforged星辰铸造(周边制造商)
]);
const KEEP_MIDS = new Set([9717562, 252061392]); // 星际老男孩 / PoizonZ零零零
const R_OFFICIAL = /_Official|官方|主站|企业认证|游戏官方|动漫官方|公司|制造商|工作室/i;

function classifySign(sign) {
  if (!sign) return null;
  if (R_COS.test(sign)) return 'COS';
  if (R_DANCE.test(sign)) return 'DANCE';
  if (R_BEAUTY.test(sign)) return 'BEAUTY';
  return null;
}
function classifyTitles(titles) {
  const hay = titles.join(' ').slice(0, 3000);
  if (R_COS_T.test(hay)) return { cat: 'COS', src: '标题:' + hay.match(R_COS_T)[0] };
  if (R_DANCE_T.test(hay)) return { cat: 'DANCE', src: '标题:' + hay.match(R_DANCE_T)[0] };
  if (R_BEAUTY_T.test(hay)) return { cat: 'BEAUTY', src: '标题:' + hay.match(R_BEAUTY_T)[0] };
  return null;
}

async function main() {
  // checkpoint
  let processedPages = 0;
  let allHits = [];
  let processedMids = [];
  try {
    const ck = JSON.parse(fs.readFileSync(CKPT, 'utf8'));
    processedPages = ck.pages || 0;
    allHits = ck.hits || [];
    processedMids = ck.mids || [];
    console.log(`>>> 恢复进度: 已处理 ${processedPages} 页 / ${processedMids.length} 人, 累计命中 ${allHits.length} 人`);
  } catch {}

  const ctx = await chromium.launchPersistentContext(PROFILE_DIR, {
    headless: false, channel: 'chrome', viewport: null,
    args: ['--start-maximized', '--disable-blink-features=AutomationControlled'],
  });
  const page1 = ctx.pages()[0] || await ctx.newPage();
  const page2 = await ctx.newPage();   // 辅助空间页
  try {
    await page1.goto(`https://space.bilibili.com/${VMID}/relation/follow`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await sleep(6000);

    let pageNum = 0;
    let ok = 0, fail = 0;
    let prevMids = null, stallCount = 0;
    // 若已处理过，从记录的最大页开始（不跳页逻辑：全页走查，靠 mids 去重）
    let startPage = processedPages + 1;

    while (true) {
      pageNum++;
      if (pageNum < startPage) {
        // 快速翻页到续跑点，不做判定
        await gotoNext(page1);
        await sleep(jitter(1500, 2500));
        continue;
      }

      // 等本页卡片
      try { await page1.waitForSelector('.items .item', { timeout: 15000 }); } catch {}
      await sleep(1500);

      // 提取本页卡片
      const cards = await page1.evaluate(() => {
        const out = [];
        document.querySelectorAll('.items .item').forEach(c => {
          const name = c.querySelector('.relation-card-info__uname')?.textContent?.trim() || '';
          const sign = c.querySelector('.relation-card-info__sign')?.getAttribute('title') || c.querySelector('.relation-card-info__sign')?.textContent?.trim() || '';
          const avatar = c.querySelector('.relation-card-avatar');
          const mid = avatar ? (avatar.getAttribute('data-user-profile-id') || '') : '';
          const href = c.querySelector('a.relation-card-info__uname')?.getAttribute('href') || '';
          const midFromHref = mid || (href.match(/\/space\.bilibili\.com\/(\d+)/) || [])[1] || '';
          if (name && midFromHref) out.push({ name, sign, mid: Number(midFromHref) });
        });
        return out;
      });
      console.log(`\n第 ${pageNum} 页: ${cards.length} 张卡片`);

      // 死循环检测
      const curMids = cards.map(c => c.mid).join(',');
      if (prevMids === curMids) { if (++stallCount >= 2) { console.log('>>> 翻页无变化，判定到达真实末页，停止'); break; } }
      else stallCount = 0;
      prevMids = curMids;
      if (!cards.length) { console.log('>>> 本页无卡片，停止'); break; }

      // 逐个判定（跳过已处理 + 保留账号 + 顶流UP + 官方号）
      const todo = cards.filter(c => !KEEP_MIDS.has(c.mid) && !FAMOUS_MIDS.has(c.mid) && !processedMids.includes(c.mid));
      console.log(`  待判定 ${todo.length} 人（已处理 ${cards.length - todo.length} 跳过）`);
      const pageHits = [];
      for (const c of todo) {
        processedMids.push(c.mid);
        let cat = classifySign(c.sign);
        let src = cat ? '签名:' + c.sign.slice(0, 25) : null;

        // 签名无特征 → DOM 内容判定
        if (!cat) {
          try {
            await page2.goto(`https://space.bilibili.com/${c.mid}/video`, { waitUntil: 'domcontentloaded', timeout: 40000 });
            await sleep(jitter(3500, 5000));
            const titles = await page2.evaluate(() => {
              const out = [];
              const seen = new Set();
              document.querySelectorAll('.bili-video-card, .small-item, .video-card').forEach(el => {
                const te = el.querySelector('.bili-video-card__info--tit, .title, .info--title, [title]');
                const t = te ? (te.getAttribute('title') || te.textContent || '').trim() : '';
                if (t && !seen.has(t)) { seen.add(t); out.push(t.slice(0, 50)); }
              });
              if (!out.length) {
                document.querySelectorAll('[title]').forEach(el => {
                  const t = el.getAttribute('title');
                  if (t && t.length > 3 && t.length < 60 && !seen.has(t)) { seen.add(t); out.push(t.slice(0, 50)); }
                });
              }
              return out.slice(0, 10);
            });
            const r = classifyTitles(titles);
            if (r) { cat = r.cat; src = r.src + ' | 例:' + titles[0]; }
          } catch { /* 空间页失败跳过 */ }
        }

        if (cat) {
          pageHits.push({ mid: c.mid, name: c.name, sign: c.sign, cat, src });
          console.log(`  [命中][${cat}] ${c.name} (mid=${c.mid}) | ${src}`);
        }
        await sleep(jitter(300, 700));
      }

      // 取关命中
      for (const h of pageHits) {
        try {
          const res = await page1.evaluate(async mid => {
            const csrf = (document.cookie.match(/bili_jct=([^;]+)/) || [])[1] || '';
            const body = new URLSearchParams();
            body.append('fid', mid); body.append('act', '2'); body.append('re_type', '1'); body.append('csrf', csrf);
            const r = await fetch('https://api.bilibili.com/x/relation/modify', {
              method: 'POST', credentials: 'include',
              headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
              body: body.toString(),
            });
            return { status: r.status, body: await r.text() };
          }, h.mid);
          let j; try { j = JSON.parse(res.body); } catch { console.warn(`  非JSON ${h.name}`); fail++; await sleep(jitter(500, 1000)); continue; }
          if (j.code === 0) { ok++; allHits.push(h); console.log(`  ✓ 取关 ${h.name}`); }
          else { fail++; console.warn(`  ✗ ${h.name} [${j.code}] ${j.message}`); }
        } catch (e) { fail++; console.warn(`  ✗ ${h.name}: ${e.message}`); }
        await sleep(jitter(800, 1500));
      }

      // checkpoint
      fs.writeFileSync(CKPT, JSON.stringify({ pages: pageNum, hits: allHits, mids: processedMids }, null, 2));

      // 翻页
      if (!(await hasNext(page1))) { console.log('>>> 已到最后一页'); break; }
      await gotoNext(page1);
      await sleep(jitter(2500, 4500));
    }

    fs.writeFileSync(path.join(ROOT, 'page_dom_results.json'), JSON.stringify(allHits, null, 2));
    console.log('\n' + '='.repeat(60));
    console.log(`DOM按页扫描完成: 取关成功 ${ok}, 失败 ${fail}, 累计命中 ${allHits.length} 人`);
    allHits.forEach((h, i) => console.log(`${i + 1}. [${h.cat}] ${h.name} (mid=${h.mid}) | ${h.src}`));
  } finally {
    await ctx.close();
  }
}

async function hasNext(page) {
  return await page.evaluate(() => {
    const next = [...document.querySelectorAll('.be-pager-next, .pagination-next, button')].find(b => b.textContent.trim() === '下一页');
    if (!next) return false;
    return !next.classList.contains('disabled') && !next.getAttribute('aria-disabled');
  });
}
async function gotoNext(page) {
  const clicked = await page.evaluate(() => {
    const next = [...document.querySelectorAll('.be-pager-next, button, a')].find(b => b.textContent.trim() === '下一页');
    if (next) { next.click(); return true; }
    return false;
  });
  if (!clicked) {
    await page.evaluate(() => {
      const active = document.querySelector('.be-pager-item-active, [class*="active"]');
      if (active) {
        const num = Number(active.textContent.trim());
        const target = [...document.querySelectorAll('.be-pager-item, .pagination-item')].find(b => Number(b.textContent.trim()) === num + 1);
        if (target) target.click();
      }
    });
  }
}

main().catch(e => { console.error('出错:', e.message); process.exit(1); });

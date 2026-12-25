/* ============================================================================
 * 按页扫描+取关：进入关注管理页，逐页扫描卡片(昵称/签名) → 命中取关 → 翻页
 *
 * 设计要点（针对之前批量方案的改进）：
 *   - 真分页：每页 ~24 人，远低于 B 站限频窗口(~100)，翻页自然间隔 3~5 秒
 *   - 取关走页面内 fetch + /x/relation/modify（已验证方式，带 csrf + 浏览器指纹）
 *   - 断点续跑：记录已处理页数，中断后从下页续跑
 *   - 命中判定基于页面可见签名（cos/舞/颜值/擦边 等关键词）
 *
 * 用法: node page_scan.mjs
 * ============================================================================ */
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const PROFILE_DIR = path.join(ROOT, 'profile');
const VMID = 7714341;
const CKPT = path.join(ROOT, 'page_scan_ckpt.json');

const sleep = ms => new Promise(r => setTimeout(r, ms));
const jitter = (a, b) => a + Math.random() * (b - a);

/* ---- 签名关键词（累积全部经验，含 cos 裸词/烤斯普雷/擦边黑话） ---- */
const R_COS    = /cosplay|coser|cos|集邮|c服|漫展|签售|正片|角色扮演|to签|寄拍|摄影会|约拍|妆造|出片|场照|出[^\s]{0,3}角色|烤斯普雷/i;
const R_DANCE  = /舞见|宅舞|翻跳|跳支舞|编舞|直拍|应援|韩舞|女团舞|手势舞|KPOP|抖舞|路演|摆尾|舞蹈|舞担|舞区/i;
const R_BEAUTY = /写真|变装|换装|丝袜|黑丝|白丝|纯欲|御姐|颜值|福利|美妆|女仆|水手服|清凉|泳装|比基尼|沙滩|旅拍|擦边|韵味|看脸|酒杯腿|美人鱼|坐胯|短裙|女团|嗨丝|肉腿|泳装照|女仆装|高p|纯欲系/i;
/* 保留账号（用户明确要留的） */
const KEEP_MIDS = new Set([9717562, 252061392]); // 星际老男孩 / PoizonZ零零零

function classifySign(sign) {
  if (!sign) return null;
  if (R_COS.test(sign)) return 'COS';
  if (R_DANCE.test(sign)) return 'DANCE';
  if (R_BEAUTY.test(sign)) return 'BEAUTY';
  return null;
}

async function main() {
  // checkpoint
  let processedPages = 0;
  let allHits = [];
  try {
    const ck = JSON.parse(fs.readFileSync(CKPT, 'utf8'));
    processedPages = ck.pages || 0;
    allHits = ck.hits || [];
    console.log(`>>> 恢复进度: 已处理 ${processedPages} 页, 累计命中 ${allHits.length} 人`);
  } catch {}

  const ctx = await chromium.launchPersistentContext(PROFILE_DIR, {
    headless: false, channel: 'chrome', viewport: null,
    args: ['--start-maximized', '--disable-blink-features=AutomationControlled'],
  });
  const page = ctx.pages()[0] || await ctx.newPage();
  try {
    await page.goto(`https://space.bilibili.com/${VMID}/relation/follow`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await sleep(6000);

    let pageNum = 0;
    let ok = 0, fail = 0;
    let prevCardMids = null;   // 上一页卡片 mid 集合（检测死循环）
    let stallCount = 0;        // 连续无变化次数
    while (true) {
      pageNum++;
      if (pageNum <= processedPages) { console.log(`  (跳过第 ${pageNum} 页, 已处理)`); await gotoNext(page); if (!(await hasNext(page))) break; continue; }

      // 1. 等本页卡片渲染
      try { await page.waitForSelector('.items .item', { timeout: 15000 }); } catch {}
      await sleep(1500);

      // 2. 提取本页全部卡片（昵称/签名/mid）
      const cards = await page.evaluate(() => {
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

      // 死循环检测：本页卡片与上一页完全相同（翻页未生效）
      const curMids = cards.map(c => c.mid).join(',');
      if (prevCardMids === curMids) {
        stallCount++;
        if (stallCount >= 2) { console.log(`\n>>> 翻页无变化(${stallCount}次)，判定已到真实末页，停止`); break; }
      } else {
        stallCount = 0;
      }
      prevCardMids = curMids;
      if (!cards.length) { console.log('>>> 本页无卡片，停止'); break; }

      // 3. 判定命中
      const hits = cards.filter(c => !KEEP_MIDS.has(c.mid) && classifySign(c.sign));
      if (hits.length) {
        console.log(`  命中 ${hits.length} 人:`);
        hits.forEach(h => console.log(`    [${classifySign(h.sign)}] ${h.name} (mid=${h.mid}) | ${h.sign.slice(0, 40)}`));
      } else {
        console.log('  本页无命中');
      }

      // 4. 取关命中
      for (const h of hits) {
        const csrf = await page.evaluate(() => (document.cookie.match(/bili_jct=([^;]+)/) || [])[1] || '');
        if (!csrf) { console.error('  未找到 csrf'); break; }
        try {
          const res = await page.evaluate(async ({ mid, csrf }) => {
            const body = new URLSearchParams();
            body.append('fid', mid);
            body.append('act', '2');
            body.append('re_type', '1');
            body.append('csrf', csrf);
            const r = await fetch('https://api.bilibili.com/x/relation/modify', {
              method: 'POST', credentials: 'include',
              headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
              body: body.toString(),
            });
            return { status: r.status, body: await r.text() };
          }, { mid: h.mid, csrf });
          let j; try { j = JSON.parse(res.body); } catch { console.warn(`  非JSON ${h.name}`); fail++; await sleep(jitter(500, 1000)); continue; }
          if (j.code === 0) { ok++; allHits.push({ mid: h.mid, name: h.name, sign: h.sign, cat: classifySign(h.sign), page: pageNum }); console.log(`  ✓ 取关 ${h.name}`); }
          else { fail++; console.warn(`  ✗ ${h.name} [${j.code}] ${j.message}`); }
        } catch (e) { fail++; console.warn(`  ✗ ${h.name}: ${e.message}`); }
        await sleep(jitter(800, 1500));
      }

      // 5. 保存 checkpoint
      fs.writeFileSync(CKPT, JSON.stringify({ pages: pageNum, hits: allHits }, null, 2));

      // 6. 翻页
      if (!(await hasNext(page))) { console.log('\n>>> 已到最后一页'); break; }
      await gotoNext(page);
      await sleep(jitter(2500, 4500));
    }

    fs.writeFileSync(path.join(ROOT, 'page_scan_results.json'), JSON.stringify(allHits, null, 2));
    console.log('\n' + '='.repeat(60));
    console.log(`按页扫描完成: 取关成功 ${ok}, 失败 ${fail}, 累计命中 ${allHits.length} 人`);
    allHits.forEach((h, i) => console.log(`${i + 1}. [${h.cat}] ${h.name} (mid=${h.mid}) | ${h.sign.slice(0, 40)}`));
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
  // 优先点击"下一页"，否则找页码
  const clicked = await page.evaluate(() => {
    const next = [...document.querySelectorAll('.be-pager-next, button, a')].find(b => b.textContent.trim() === '下一页');
    if (next) { next.click(); return 'next'; }
    return null;
  });
  if (!clicked) {
    // 点击当前高亮页+1
    await page.evaluate(() => {
      const active = document.querySelector('.be-pager-item-active, .pagination-item-active, [class*="active"]');
      if (active) {
        const num = Number(active.textContent.trim());
        const target = [...document.querySelectorAll('.be-pager-item, .pagination-item')].find(b => Number(b.textContent.trim()) === num + 1);
        if (target) target.click();
      }
    });
  }
}

main().catch(e => { console.error('出错:', e.message); process.exit(1); });

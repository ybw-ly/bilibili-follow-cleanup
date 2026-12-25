/* ============================================================================
 * 探测 8 个漏网账号的完整数据（签名/标题30/tag/动态），落盘 probe_miss8.json
 * 目的：分析他们实际使用的关键词，指导"二游"关键词扩展（游戏名+任务名）
 * 只读不写，不取关
 * ============================================================================ */
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const PROFILE_DIR = path.join(ROOT, 'profile');
const OUT = path.join(ROOT, 'probe_miss8.json');

const TARGETS = [
  { mid: 3546923501881636, name: '柠檬鲨鲨鱼丶' },
  { mid: 382029901, name: 'i不见曦' },
  { mid: 3690976717572600, name: '加一粒芋圆yy' },
  { mid: 2783878, name: '夏紫嫣' },
  { mid: 33514201, name: '川野森奈Mona' },
  { mid: 34260416, name: 'Mercurius-i' },
  { mid: 15874940, name: '真妍子' },
  { mid: 632887, name: '伢伢gagako' },
];

const sleep = ms => new Promise(r => setTimeout(r, ms));
const jitter = (a, b) => a + Math.random() * (b - a);

async function main() {
  const ctx = await chromium.launchPersistentContext(PROFILE_DIR, {
    headless: false, channel: 'chrome', viewport: null,
    args: ['--start-maximized', '--disable-blink-features=AutomationControlled'],
  });
  const page = ctx.pages()[0] || await ctx.newPage();
  const results = [];
  try {
    await page.goto('https://www.bilibili.com', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await sleep(3000);

    for (const t of TARGETS) {
      const rec = { ...t, sign: '', titles: [], tags: [], tagByVideo: [], dyns: [] };
      console.log(`探测 ${t.name} (mid=${t.mid}) ...`);
      try {
        /* 1. 视频页：签名 + 标题 + bvid */
        await page.goto(`https://space.bilibili.com/${t.mid}/video`, { waitUntil: 'domcontentloaded', timeout: 45000 });
        await sleep(2400);
        const vinfo = await page.evaluate(() => {
          const signEl = document.querySelector('#h-sign, .h-sign, [class*="h-sign"]');
          const sign = signEl ? (signEl.textContent || '').trim().slice(0, 120) : '';
          const titles = []; const bvids = [];
          document.querySelectorAll('.bili-video-card, .small-item, .video-card').forEach(el => {
            const te = el.querySelector('.bili-video-card__info--tit, .title, .info--title, [title]');
            const t = te ? (te.getAttribute('title') || te.textContent || '').trim() : '';
            if (t && !titles.includes(t)) titles.push(t.slice(0, 55));
          });
          document.querySelectorAll('a[href*="/video/BV"]').forEach(a => {
            const mm = (a.getAttribute('href') || '').match(/\/video\/(BV[0-9A-Za-z]+)/);
            if (mm && !bvids.includes(mm[1]) && bvids.length < 8) bvids.push(mm[1]);
          });
          return { sign, titles: titles.slice(0, 30), bvids };
        });
        rec.sign = vinfo.sign;
        rec.titles = vinfo.titles;

        /* 2. tag：前 5 个视频完整标签 */
        const allTags = new Set();
        for (const bv of vinfo.bvids.slice(0, 5)) {
          const r = await page.evaluate(async (bv) => {
            const res = await fetch(`https://api.bilibili.com/x/tag/archive/tags?bvid=${bv}`, { credentials: 'include' });
            if (res.status !== 200) return { status: res.status, tags: [] };
            const j = await res.json();
            return { status: 200, tags: (j?.data || []).map(t => t.tag_name).filter(Boolean) };
          }, bv);
          if (r.status !== 200) { console.log(`  [tag接口] ${bv} HTTP ${r.status}`); continue; }
          rec.tagByVideo.push({ title: vinfo.titles[vinfo.bvids.indexOf(bv)] || bv, tags: r.tags });
          r.tags.forEach(x => allTags.add(x));
          await sleep(jitter(300, 600));
        }
        rec.tags = [...allTags];

        /* 3. 动态页 */
        await page.goto(`https://space.bilibili.com/${t.mid}/dynamic`, { waitUntil: 'domcontentloaded', timeout: 45000 });
        await sleep(2400);
        const texts = new Set();
        for (let r = 0; r < 5; r++) {
          await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
          await sleep(jitter(1100, 1500));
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
          batch.forEach(x => texts.add(x));
        }
        rec.dyns = [...texts].slice(0, 15);
        console.log(`  签名=${rec.sign ? rec.sign.slice(0, 30) : '(空)'} 标题${rec.titles.length}条 tag${rec.tags.length}个 动态${rec.dyns.length}条`);
      } catch (e) {
        rec.err = e.message;
        console.log(`  ✗ 失败: ${e.message}`);
      }
      results.push(rec);
      fs.writeFileSync(OUT, JSON.stringify(results, null, 2));
    }
    console.log(`\n探测完成, 已写 ${OUT}`);
  } finally {
    await ctx.close();
  }
}
main().catch(e => { console.error('出错:', e.message); process.exit(1); });

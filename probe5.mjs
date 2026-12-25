// 验证 DOM 能否抓到穿小林林的视频 bvid + 时长 + 标题
import { chromium } from 'playwright';
import path from 'node:path';

const ROOT = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const PROFILE_DIR = path.join(ROOT, 'profile');
const MID = 378106787;

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function main() {
  const ctx = await chromium.launchPersistentContext(PROFILE_DIR, {
    headless: false, channel: 'chrome', viewport: null,
    args: ['--disable-blink-features=AutomationControlled'],
  });
  const page = ctx.pages()[0] || await ctx.newPage();
  try {
    await page.goto(`https://space.bilibili.com/${MID}/video`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForTimeout(6000);
    const cards = await page.evaluate(() => {
      const out = [];
      // 遍历所有链接，找 /video/BV 或 /av 的
      document.querySelectorAll('a[href*="/video/BV"], a[href*="av"], a[href*="/video/"]').forEach(a => {
        const href = a.getAttribute('href') || '';
        const m = href.match(/(BV[0-9A-Za-z]{10}|av\d+)/);
        const bvid = m ? m[1] : '';
        // 找附近标题
        const title = a.getAttribute('title') || a.textContent.trim().slice(0, 50) || '';
        if (bvid && !out.some(x => x.bvid === bvid)) out.push({ bvid, title: title.slice(0, 40) });
      });
      // 抓时长文本
      const durations = [];
      document.querySelectorAll('[class*="duration"], [class*="play"]').forEach(el => {
        const t = el.textContent.trim();
        if (t && /^\d+[:：]?\d{2}$/.test(t)) durations.push(t);
      });
      return { cards: out.slice(0, 10), durations: durations.slice(0, 10) };
    });
    console.log('卡片:', JSON.stringify(cards.cards, null, 2));
    console.log('时长:', JSON.stringify(cards.durations));
  } finally {
    await ctx.close();
  }
}
main().catch(e => { console.error('出错:', e.message); process.exit(1); });

// 抓视频页面 DOM，读分区面包屑（确认 21/199 分区名）
import { chromium } from 'playwright';
import path from 'node:path';

const ROOT = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const PROFILE_DIR = path.join(ROOT, 'profile');
const VIDEOS = [
  { bvid: 'BV1hkby6WEfY', name: '一筒YTong(tid21)' },
  { bvid: 'BV1RybU6BEaP', name: '樱桃VL(tid199)' },
];
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function main() {
  const ctx = await chromium.launchPersistentContext(PROFILE_DIR, {
    headless: false, channel: 'chrome', viewport: null,
    args: ['--disable-blink-features=AutomationControlled'],
  });
  const page = ctx.pages()[0] || await ctx.newPage();
  try {
    for (const v of VIDEOS) {
      await page.goto(`https://www.bilibili.com/video/${v.bvid}`, { waitUntil: 'domcontentloaded', timeout: 40000 });
      await sleep(3500);
      const info = await page.evaluate(() => {
        // 分区面包屑常见位置
        const crumbs = document.querySelectorAll('.breadcrumb, [class*="crumb"], [class*="zone"] a, [class*="tag"] a');
        const out = [];
        crumbs.forEach(c => { const t = c.textContent.trim(); if (t && t.length < 15 && !out.includes(t)) out.push(t); });
        // 页面meta
        const og = document.querySelector('meta[property="og:description"]');
        const title = document.title.slice(0, 40);
        return { crumbs: out.slice(0, 10), title };
      });
      console.log(`\n${v.name} (${v.bvid}):`);
      console.log('  分区线索:', JSON.stringify(info.crumbs));
      console.log('  页面标题:', info.title);
      // 抓视频页所有链接中含"zone"的分区链接
      const zone = await page.evaluate(() => {
        const links = [];
        document.querySelectorAll('a[href*="zone"], a[href*="video?type"]').forEach(a => links.push(a.textContent.trim().slice(0, 15)));
        return [...new Set(links)].slice(0, 8);
      });
      if (zone.length) console.log('  分区链接:', JSON.stringify(zone));
      await sleep(1000);
    }
  } finally { await ctx.close(); }
}
main().catch(e => { console.error('出错:', e.message); process.exit(1); });

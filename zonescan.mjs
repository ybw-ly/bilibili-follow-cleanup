// 抓取 B 站完整分区表：访问分区页，拦截分区导航数据，汇总舞蹈/时尚/美妆类所有 tid
import { chromium } from 'playwright';
import path from 'node:path';

const ROOT = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const PROFILE_DIR = path.join(ROOT, 'profile');
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function main() {
  const ctx = await chromium.launchPersistentContext(PROFILE_DIR, {
    headless: false, channel: 'chrome', viewport: null,
    args: ['--disable-blink-features=AutomationControlled'],
  });
  const page = ctx.pages()[0] || await ctx.newPage();
  try {
    await page.goto('https://www.bilibili.com/', { waitUntil: 'domcontentloaded' });
    await sleep(2500);

    // 拦截分区相关接口
    const zoneData = {};
    page.on('response', async resp => {
      const u = resp.url();
      if (u.includes('/x/web-interface/zone') || u.includes('/x/web-interface/archive/type') || u.includes('category') || u.includes('/v/')) {
        try { const j = await resp.json(); zoneData[u.slice(0, 120)] = j; } catch {}
      }
    });

    // 访问舞蹈区，看页面分区导航
    await page.goto('https://www.bilibili.com/v/dance/', { waitUntil: 'domcontentloaded', timeout: 40000 });
    await sleep(3000);
    const danceNav = await page.evaluate(() => {
      const out = [];
      // 分区导航链接通常带 /v/dance/xxx 或 ?tid=
      document.querySelectorAll('a[href*="/v/dance"], a[href*="tid="]').forEach(a => {
        const t = a.textContent.trim();
        const h = a.getAttribute('href') || '';
        if (t && t.length < 15) out.push({ n: t, h: h.slice(0, 80) });
      });
      return out;
    });
    console.log('=== 舞蹈区导航 ===');
    [...new Set(danceNav.map(x => x.n + ' | ' + x.h))].slice(0, 30).forEach(x => console.log('  ' + x));

    // 时尚区
    await page.goto('https://www.bilibili.com/v/fashion/', { waitUntil: 'domcontentloaded', timeout: 40000 });
    await sleep(3000);
    const fashionNav = await page.evaluate(() => {
      const out = [];
      document.querySelectorAll('a[href*="/v/fashion"], a[href*="tid="]').forEach(a => {
        const t = a.textContent.trim();
        const h = a.getAttribute('href') || '';
        if (t && t.length < 15) out.push({ n: t, h: h.slice(0, 80) });
      });
      return out;
    });
    console.log('\n=== 时尚区导航 ===');
    [...new Set(fashionNav.map(x => x.n + ' | ' + x.h))].slice(0, 30).forEach(x => console.log('  ' + x));

    // 检查是否抓到了 zone 接口数据
    console.log('\n=== 拦截到的 zone/category 接口 ===');
    Object.keys(zoneData).forEach(k => console.log('  ' + k));
  } finally { await ctx.close(); }
}
main().catch(e => { console.error('出错:', e.message); process.exit(1); });

// 抓取 黑乐藤四郎_10W开to签 (mid=477483587) 的投稿+动态标题，判断类型
import { chromium } from 'playwright';
import path from 'node:path';

const ROOT = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const PROFILE_DIR = path.join(ROOT, 'profile');
const MID = 477483587;
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function main() {
  const ctx = await chromium.launchPersistentContext(PROFILE_DIR, {
    headless: false, channel: 'chrome', viewport: null,
    args: ['--disable-blink-features=AutomationControlled'],
  });
  const page = ctx.pages()[0] || await ctx.newPage();
  try {
    await page.goto('https://www.bilibili.com/', { waitUntil: 'domcontentloaded' });
    await sleep(2000);

    // 拦截投稿 + 动态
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

    // 动态页
    page.on('response', onArc); page.on('response', onDyn);
    await page.goto(`https://space.bilibili.com/${MID}/dynamic`, { waitUntil: 'domcontentloaded', timeout: 30000 });
    for (let w = 0; w < 10 && !(arc && dyn); w++) await sleep(400);
    page.off('response', onArc); page.off('response', onDyn);

    // 若投稿没抓到，去视频页
    if (!arc) {
      page.on('response', onArc);
      await page.goto(`https://space.bilibili.com/${MID}/video`, { waitUntil: 'domcontentloaded', timeout: 30000 });
      for (let w = 0; w < 8 && !arc; w++) await sleep(400);
      page.off('response', onArc);
    }

    console.log('=== 投稿（前10）===');
    if (arc && arc.length) arc.slice(0, 10).forEach(v => console.log(`  [分区${v.typeid}] ${v.title}`));
    else console.log('  (无投稿或无响应)');

    console.log('=== 动态标题（前12）===');
    if (dyn) {
      const titles = dyn.map(it => {
        const md = it.modules?.module_dynamic;
        const major = md?.major;
        const arch = major?.archive || major?.opus || {};
        const t = arch?.title || arch?.summary || md?.desc?.text || '';
        return typeof t === 'string' ? t : String(t || '');
      }).filter(t => t && t.trim());
      titles.slice(0, 12).forEach(t => console.log('  ·', t.slice(0, 60)));
    } else console.log('  (无动态响应)');

    // 页面可见文本（空间页简介区）
    const info = await page.evaluate(() => {
      const el = document.querySelector('.n-statistics, .h-msg, [class*="sign"], [class*="introduce"]');
      return el ? el.textContent.trim().slice(0, 200) : '';
    });
    console.log('空间页信息区:', info);
  } finally { await ctx.close(); }
}
main().catch(e => { console.error('出错:', e.message); process.exit(1); });

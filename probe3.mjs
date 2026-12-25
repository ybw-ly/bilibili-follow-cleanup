// 直接从空间页 DOM 抓取穿小林林的投稿标题+分区（绕过 WBI 接口，无 412 风险）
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
    // 等视频网格加载
    await page.waitForSelector('.bili-video-card, .grid-list, .small-item, [class*="video"], .list-container', { timeout: 30000 }).catch(() => {});
    await sleep(6000); // 再等渲染

    const items = await page.evaluate(() => {
      const out = [];
      // 空间页视频卡片常见选择器
      const cards = document.querySelectorAll('.bili-video-card, .video-card, .small-item, .bili-grid-card, .card-poster, li.video-item');
      cards.forEach(c => {
        const titleEl = c.querySelector('.bili-video-card__info--tit, .title, .info--title, h3, [title]');
        const title = titleEl ? (titleEl.getAttribute('title') || titleEl.textContent || '').trim() : '';
        const typeEl = c.querySelector('.bili-video-card__info--te, .type, .info--type, .tag');
        const type = typeEl ? typeEl.textContent.trim() : '';
        if (title) out.push({ title, type });
      });
      // 兜底：抓所有带分区名的元素
      if (!out.length) {
        document.querySelectorAll('[class*="info"]').forEach(el => {
          const t = el.textContent.trim();
          if (t && t.length < 100) out.push({ title: t.slice(0, 60), type: '' });
        });
      }
      return out;
    });

    console.log(`抓到 ${items.length} 条投稿信息:`);
    items.slice(0, 15).forEach((x, i) => console.log(`  ${i + 1}. [${x.type}] ${x.title}`));

    // 抓页面上的分区/标签栏文本
    const pageText = await page.evaluate(() => document.body.innerText.slice(0, 3000));
    console.log('\n--- 页面可见文本(前1200字) ---');
    console.log(pageText.slice(0, 1200));
  } finally {
    await ctx.close();
  }
}
main().catch(e => { console.error('出错:', e.message); process.exit(1); });

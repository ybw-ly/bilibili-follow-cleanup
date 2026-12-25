// DOM 实测 3 个账号：打开空间页读视频卡片标题（绕过 arc/search 412）
import { chromium } from 'playwright';
import path from 'node:path';

const ROOT = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const PROFILE_DIR = path.join(ROOT, 'profile');
const TARGETS = [
  { mid: 12567989, name: 'Yuu__kira玉米' },
  { mid: 22871593, name: '喜欢草莓的橘子可' },
  { mid: 211213409, name: '一朵喵小白白白白白' },
];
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

    for (const t of TARGETS) {
      console.log('\n======== ' + t.name + ' (mid=' + t.mid + ') ========');
      try {
        await page.goto(`https://space.bilibili.com/${t.mid}/video`, { waitUntil: 'domcontentloaded', timeout: 40000 });
        await sleep(5000);
        const cards = await page.evaluate(() => {
          const out = [];
          const seen = new Set();
          document.querySelectorAll('.bili-video-card, .small-item, .video-card, [title]').forEach(c => {
            const titleEl = c.querySelector('.bili-video-card__info--tit, .title, .info--title') || c;
            const title = titleEl.getAttribute('title') || titleEl.textContent || '';
            const t = title.trim();
            if (t && t.length > 3 && t.length < 60 && !seen.has(t)) { seen.add(t); out.push(t.slice(0, 50)); }
          });
          return out.slice(0, 15);
        });
        if (cards.length) { console.log('投稿标题(前15):'); cards.forEach((c, i) => console.log(`  ${i + 1}. ${c}`)); }
        else { console.log('(无卡片，页面文本:)' + await page.evaluate(() => document.body.innerText.slice(0, 300))); }
      } catch (e) { console.log('失败:', e.message); }
      await sleep(1200);
    }
  } finally { await ctx.close(); }
}
main().catch(e => { console.error('出错:', e.message); process.exit(1); });

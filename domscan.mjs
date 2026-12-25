// DOM 方式实测 5 个账号：打开空间页，从视频卡片 DOM 读取标题+分区标签（绕过 arc/search 接口 412）
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const PROFILE_DIR = path.join(ROOT, 'profile');
const TARGETS = [
  { mid: 620910446, name: 'yukiiizi' },
  { mid: 3494354666653806, name: '小熊裤衩子' },
  { mid: 195144938, name: '败犬Ayane' },
  { mid: 501192026, name: 'YC_屿川' },
  { mid: 662888392, name: '朱三岁的每日' },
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
        await sleep(5000); // 等 SPA 渲染视频网格

        // DOM 抓取：视频卡片标题 + 时长 + 播放量
        const cards = await page.evaluate(() => {
          const out = [];
          const seen = new Set();
          const cardSel = ['.bili-video-card', '.small-item', '.video-card', '.grid-list .video-card', '.list-container .item'];
          document.querySelectorAll(cardSel.join(',')).forEach(c => {
            const titleEl = c.querySelector('.bili-video-card__info--tit, .title, .info--title, [title]');
            const title = titleEl ? (titleEl.getAttribute('title') || titleEl.textContent || '').trim() : '';
            if (title && !seen.has(title)) {
              seen.add(title);
              out.push(title.slice(0, 60));
            }
          });
          // 兜底：抓所有带标题属性的元素
          if (!out.length) {
            document.querySelectorAll('[title]').forEach(el => {
              const t = el.getAttribute('title');
              if (t && t.length > 3 && t.length < 60 && !seen.has(t)) { seen.add(t); out.push(t); }
            });
          }
          return out.slice(0, 15);
        });

        if (cards.length) {
          console.log('投稿标题(前15):');
          cards.forEach((c, i) => console.log(`  ${i + 1}. ${c}`));
        } else {
          console.log('视频卡片: (空)');
          // 抓页面可见文本兜底
          const text = await page.evaluate(() => document.body.innerText.slice(0, 500));
          console.log('页面文本:', text.replace(/\n+/g, ' | ').slice(0, 300));
        }
      } catch (e) {
        console.log('页面加载失败:', e.message);
      }
      await sleep(1200);
    }
  } finally { await ctx.close(); }
}
main().catch(e => { console.error('出错:', e.message); process.exit(1); });

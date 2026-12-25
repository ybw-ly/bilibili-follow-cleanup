// 查看动态条目完整结构，找视频标题字段
import { chromium } from 'playwright';
import path from 'node:path';

const ROOT = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const PROFILE_DIR = path.join(ROOT, 'profile');
const MID = 13574291;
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
    let dyn = null;
    page.on('response', async resp => {
      if (resp.url().includes('/x/polymer/web-dynamic/v1/feed/space') && !dyn) {
        try { const j = await resp.json(); if (j?.data?.items?.length) dyn = j.data.items; } catch {}
      }
    });
    await page.goto(`https://space.bilibili.com/${MID}/dynamic`, { waitUntil: 'domcontentloaded', timeout: 30000 });
    for (let w = 0; w < 10 && !dyn; w++) await sleep(500);
    if (dyn) {
      const it = dyn[0];
      console.log('第一条款目完整结构:\n', JSON.stringify(it, null, 2).slice(0, 2500));
    } else console.log('未拦截到');
  } finally { await ctx.close(); }
}
main().catch(e => { console.error('出错:', e.message); process.exit(1); });

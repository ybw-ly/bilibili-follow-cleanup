// 打印 modules.dynamic 完整 keys + 递归找 title
import { chromium } from 'playwright';
import path from 'node:path';

const ROOT = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const PROFILE_DIR = path.join(ROOT, 'profile');
const MID = 13574291;
const sleep = ms => new Promise(r => setTimeout(r, ms));

// 递归收集所有 title 相关值
function collectTitle(obj, out, depth) {
  if (!obj || depth > 6) return;
  if (typeof obj === 'object') {
    for (const k of Object.keys(obj)) {
      if (k === 'title' && typeof obj[k] === 'string') out.push(obj[k]);
      else if (k === 'desc' && typeof obj[k] === 'string') out.push(obj[k]);
      else collectTitle(obj[k], out, depth + 1);
    }
  }
}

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
      // 递归找第一条的所有标题
      const titles = [];
      collectTitle(dyn[0], titles, 0);
      console.log('第一条所有 title/desc 字段:\n', JSON.stringify(titles, null, 2).slice(0, 800));
      // 打印 modules.dynamic 的 keys
      console.log('modules.dynamic keys:', Object.keys(dyn[0].modules?.dynamic || {}).join(','));
      console.log('modules keys:', Object.keys(dyn[0].modules || {}).join(','));
    } else console.log('未拦截到');
  } finally { await ctx.close(); }
}
main().catch(e => { console.error('出错:', e.message); process.exit(1); });

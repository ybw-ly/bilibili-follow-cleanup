// 验证 module_dynamic 路径提取动态视频标题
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
      console.log(`共 ${dyn.length} 条动态，module_dynamic 标题:`);
      for (const it of dyn) {
        const md = it.modules?.module_dynamic;
        const major = md?.major;
        const arch = major?.archive || major?.opus || major?.draw || {};
        const title = arch?.title || arch?.summary || md?.desc?.text || '';
        const cover = arch?.cover ? '有封面' : '';
        console.log(`  "${title.slice(0, 45)}" ${cover}`);
      }
    } else console.log('未拦截到');
  } finally { await ctx.close(); }
}
main().catch(e => { console.error('出错:', e.message); process.exit(1); });

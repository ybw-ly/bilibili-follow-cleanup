// 抓 vlist 完整字段，确认 21/199 分区名
import { chromium } from 'playwright';
import path from 'node:path';

const ROOT = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const PROFILE_DIR = path.join(ROOT, 'profile');
const TARGETS = [
  { mid: 3707001051810203, name: '一筒YTong' },
  { mid: 13350411, name: '樱桃VL' },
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
      let arc = null;
      const onArc = async resp => {
        if (resp.url().includes('/x/space/wbi/arc/search') || resp.url().includes('/x/space/arc/search')) {
          try { const j = await resp.json(); if (j?.data?.list?.vlist) arc = j.data.list.vlist; } catch {}
        }
      };
      page.on('response', onArc);
      try {
        await page.goto(`https://space.bilibili.com/${t.mid}/video`, { waitUntil: 'domcontentloaded', timeout: 30000 });
        for (let w = 0; w < 8 && !arc; w++) await sleep(400);
      } catch {}
      page.off('response', onArc);
      if (arc) {
        console.log(`\n${t.name}:`);
        arc.slice(0, 8).forEach(v => console.log(`  tid=${v.typeid} tname=${v.tname} | ${v.title.slice(0, 35)}`));
      }
      await sleep(800);
    }
  } finally { await ctx.close(); }
}
main().catch(e => { console.error('出错:', e.message); process.exit(1); });

// 确认分区 255 名称：抓视频页 DOM 面包屑
import { chromium } from 'playwright';
import path from 'node:path';

const ROOT = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const PROFILE_DIR = path.join(ROOT, 'profile');
const MID = 3546783386962886; // 是鸢就是鸟w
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
    let arc = null;
    const onArc = async resp => {
      if (resp.url().includes('/x/space/wbi/arc/search') || resp.url().includes('/x/space/arc/search')) {
        try { const j = await resp.json(); if (j?.data?.list?.vlist) arc = j.data.list.vlist; } catch {}
      }
    };
    page.on('response', onArc);
    try {
      await page.goto(`https://space.bilibili.com/${MID}/video`, { waitUntil: 'domcontentloaded', timeout: 30000 });
      for (let w = 0; w < 8 && !arc; w++) await sleep(400);
    } catch {}
    page.off('response', onArc);
    if (arc && arc.length) {
      const v = arc[0];
      console.log(`视频: tid=${v.typeid} bvid=${v.bvid} 标题="${v.title.slice(0,30)}"`);
      await page.goto(`https://www.bilibili.com/video/${v.bvid}`, { waitUntil: 'domcontentloaded', timeout: 40000 });
      await sleep(3500);
      const info = await page.evaluate(() => {
        const crumbs = [];
        document.querySelectorAll('.breadcrumb, [class*="crumb"] a, [class*="zone"] a, [class*="tag"] a').forEach(c => {
          const t = c.textContent.trim(); if (t && t.length < 15 && !crumbs.includes(t)) crumbs.push(t);
        });
        // 页面侧边栏分区信息
        const zone = [];
        document.querySelectorAll('a[href*="zone"], a[href*="/v/"]').forEach(a => {
          const t = a.textContent.trim(); if (t && t.length < 15 && !zone.includes(t)) zone.push(t);
        });
        return { crumbs: crumbs.slice(0, 10), zone: zone.slice(0, 10) };
      });
      console.log('面包屑:', JSON.stringify(info.crumbs));
      console.log('分区链接:', JSON.stringify(info.zone));
    } else console.log('未抓到投稿');
  } finally { await ctx.close(); }
}
main().catch(e => { console.error('出错:', e.message); process.exit(1); });

// 验证分区 21/199：抓取已知账号视频 bvid → view 接口拿 tname(分区名)
import { chromium } from 'playwright';
import path from 'node:path';

const ROOT = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const PROFILE_DIR = path.join(ROOT, 'profile');
const TARGETS = [
  { mid: 3707001051810203, name: '一筒YTong(分区21)' },
  { mid: 13350411, name: '樱桃VL(分区199)' },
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
      if (arc && arc.length) {
        const v = arc[0];
        console.log(`${t.name}: tid=${v.typeid} bvid=${v.bvid}`);
        // view 接口确认分区名
        const r = await ctx.request.get(`https://api.bilibili.com/x/web-interface/view?bvid=${v.bvid}`, {
          headers: { Referer: `https://space.bilibili.com/${t.mid}/video` },
        });
        const j = await r.json();
        if (j.code === 0 && j.data) {
          console.log(`  → view确认: tname="${j.data.tname}" tid=${j.data.tid} title="${j.data.title.slice(0,30)}"`);
        } else console.log(`  → view失败: code=${j.code}`);
      }
      await sleep(800);
    }
  } finally { await ctx.close(); }
}
main().catch(e => { console.error('出错:', e.message); process.exit(1); });

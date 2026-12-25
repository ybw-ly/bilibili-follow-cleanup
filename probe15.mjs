// 抓取 是鸢就是鸟w / Aqua-水淼 的投稿+动态标题，判断类型
import { chromium } from 'playwright';
import path from 'node:path';

const ROOT = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const PROFILE_DIR = path.join(ROOT, 'profile');
const TARGETS = [
  { mid: 3546783386962886, name: '是鸢就是鸟w' },
  { mid: 5230674, name: 'Aqua-水淼' },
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

      page.on('response', onArc); page.on('response', onDyn);
      try {
        await page.goto(`https://space.bilibili.com/${t.mid}/dynamic`, { waitUntil: 'domcontentloaded', timeout: 30000 });
        for (let w = 0; w < 10 && !(arc && dyn); w++) await sleep(400);
      } catch {}
      page.off('response', onArc); page.off('response', onDyn);
      if (!arc) {
        page.on('response', onArc);
        try {
          await page.goto(`https://space.bilibili.com/${t.mid}/video`, { waitUntil: 'domcontentloaded', timeout: 30000 });
          for (let w = 0; w < 8 && !arc; w++) await sleep(400);
        } catch {}
        page.off('response', onArc);
      }

      console.log('\n======== ' + t.name + ' (mid=' + t.mid + ') ========');
      if (arc && arc.length) {
        console.log('投稿（前12）:');
        arc.slice(0, 12).forEach(v => console.log(`  [分区${v.typeid}] ${v.title}`));
      } else console.log('投稿: (无响应或空)');
      if (dyn) {
        const titles = dyn.map(it => {
          const md = it.modules?.module_dynamic;
          const major = md?.major;
          const arch = major?.archive || major?.opus || {};
          const x = arch?.title || arch?.summary || md?.desc?.text || '';
          return typeof x === 'string' ? x : String(x || '');
        }).filter(x => x && x.trim());
        console.log('动态（前12）:');
        titles.slice(0, 12).forEach(x => console.log('  ·', x.slice(0, 55)));
      } else console.log('动态: (无响应)');
      await sleep(1200);
    }
  } finally { await ctx.close(); }
}
main().catch(e => { console.error('出错:', e.message); process.exit(1); });

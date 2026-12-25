// 验证：拦截空间动态页的 web-dynamic 接口，能否拿到动态视频标题
import { chromium } from 'playwright';
import path from 'node:path';

const ROOT = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const PROFILE_DIR = path.join(ROOT, 'profile');
const MID = 13574291; // 阿抽崽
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

    let dynCaptured = null;
    page.on('response', async resp => {
      const u = resp.url();
      if (u.includes('/x/polymer/web-dynamic/v1/feed/space')) {
        try {
          const j = await resp.json();
          if (j && j.data && Array.isArray(j.data.items)) dynCaptured = j.data.items;
        } catch {}
      }
    });
    await page.goto(`https://space.bilibili.com/${MID}/dynamic`, { waitUntil: 'domcontentloaded', timeout: 30000 });
    for (let w = 0; w < 10 && !dynCaptured; w++) await sleep(500);

    if (dynCaptured) {
      console.log('动态接口拦截成功, 条目数:', dynCaptured.length);
      console.log('第一条原始结构 keys:', Object.keys(dynCaptured[0] || {}).join(','));
      const vids = [];
      for (const it of dynCaptured) {
        const mod = it.modules || {};
        const title = (mod.dynamic && mod.dynamic.desc) || '';
        const type = it.type;
        if (type === 8) vids.push({ type, title, aid: (it.id_str || '') });
        else if (title) vids.push({ type, title });
      }
      console.log('视频动态(前10):');
      vids.slice(0, 10).forEach((v, i) => console.log(`  ${i + 1}. type=${v.type} ${v.title.slice(0, 50)}`));
      console.log('全部类型分布:', dynCaptured.map(x => x.type).join(','));
    } else {
      console.log('未拦截到 web-dynamic 响应');
      // 兜底：抓 DOM
      const dom = await page.evaluate(() => {
        const out = [];
        document.querySelectorAll('[class*="bili-dyn-video"], [class*="video-title"], [class*="dyn-card"], [class*="dyn-video"]').forEach(c => {
          const t = (c.getAttribute('title') || c.textContent || '').trim().slice(0, 50);
          if (t && t.length > 3 && !out.includes(t)) out.push(t);
        });
        return out.slice(0, 15);
      });
      console.log('DOM兜底抓取:', dom.length ? dom.join(' | ') : '(空)');
    }
  } finally {
    await ctx.close();
  }
}
main().catch(e => { console.error('出错:', e.message); process.exit(1); });

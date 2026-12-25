// 调查：简言啦噜噜噜噜噜、这也是阿抽 的内容类型（投稿 + 动态视频）
// 顺带测 B 站动态接口是否可用
import { chromium } from 'playwright';
import path from 'node:path';

const ROOT = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const PROFILE_DIR = path.join(ROOT, 'profile');
const sleep = ms => new Promise(r => setTimeout(r, ms));

const MIDS = [
  { mid: 0, name: '简言啦噜噜噜噜噜', placeholder: true },
  { mid: 0, name: '这也是阿抽', placeholder: true },
];

async function main() {
  const ctx = await chromium.launchPersistentContext(PROFILE_DIR, {
    headless: false, channel: 'chrome', viewport: null,
    args: ['--disable-blink-features=AutomationControlled'],
  });
  const page = ctx.pages()[0] || await ctx.newPage();
  try {
    await page.goto('https://www.bilibili.com/', { waitUntil: 'domcontentloaded' });
    await sleep(2500);

    // 先在 followings.json 里找这两个账号的 mid
    const fs = await import('node:fs');
    const list = JSON.parse(fs.readFileSync(path.join(ROOT, 'followings.json'), 'utf8'));
    const found = list.filter(u => u.uname.includes('简言') || u.uname.includes('阿抽'));
    console.log('关注列表中找到:', found.map(u => `${u.uname} (mid=${u.mid})`).join(', ') || '(无)');

    for (const u of found) {
      console.log(`\n======== ${u.uname} (mid=${u.mid}) ========`);
      // 投稿页 DOM
      try {
        await page.goto(`https://space.bilibili.com/${u.mid}/video`, { waitUntil: 'domcontentloaded', timeout: 30000 });
        await sleep(4000);
        const titles = await page.evaluate(() => {
          const out = [];
          document.querySelectorAll('.bili-video-card, .video-card, .small-item, [title]').forEach(c => {
            const t = c.getAttribute('title') || c.textContent.trim();
            if (t && t.length < 60 && !out.includes(t)) out.push(t);
          });
          return out.slice(0, 10);
        });
        console.log('投稿标题:', titles.length ? titles.join(' | ') : '(空)');
      } catch (e) { console.log('投稿页失败:', e.message); }

      // 动态页 DOM（看动态视频）
      try {
        await page.goto(`https://space.bilibili.com/${u.mid}/dynamic`, { waitUntil: 'domcontentloaded', timeout: 30000 });
        await sleep(4000);
        const dyn = await page.evaluate(() => {
          const out = [];
          document.querySelectorAll('.bili-dyn-item, .bili-dyn-card, [class*="dyn"]').forEach(c => {
            const t = c.textContent.trim().slice(0, 80);
            if (t && t.length > 5) out.push(t);
          });
          return out.slice(0, 12);
        });
        console.log('动态内容(前12):');
        dyn.forEach(d => console.log('  ·', d.slice(0, 60)));
        // 动态视频播放器标题
        const vids = await page.evaluate(() => {
          const out = [];
          document.querySelectorAll('[class*="video-title"], [class*="dyn-video"], [title]').forEach(c => {
            const t = c.getAttribute('title') || '';
            if (t && !out.includes(t)) out.push(t);
          });
          return out.slice(0, 8);
        });
        if (vids.length) console.log('动态视频标题:', vids.join(' | '));
      } catch (e) { console.log('动态页失败:', e.message); }
      await sleep(1500);
    }
  } finally {
    await ctx.close();
  }
}
main().catch(e => { console.error('出错:', e.message); process.exit(1); });

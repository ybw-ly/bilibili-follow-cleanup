// 探索 v2：打开空间主页，点击"关注"tab，分析关注列表卡片结构
import { chromium } from 'playwright';
import path from 'node:path';

const ROOT = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const PROFILE_DIR = path.join(ROOT, 'profile');
const VMID = 7714341;
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function main() {
  const ctx = await chromium.launchPersistentContext(PROFILE_DIR, {
    headless: false, channel: 'chrome', viewport: null,
    args: ['--start-maximized', '--disable-blink-features=AutomationControlled'],
  });
  const page = ctx.pages()[0] || await ctx.newPage();
  try {
    await page.goto(`https://space.bilibili.com/${VMID}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await sleep(6000);

    // 1. 找所有含"关注"文本的链接/标签
    const links = await page.evaluate(() => {
      const out = [];
      document.querySelectorAll('a, [class*="nav"] li, [class*="tab"] li').forEach(a => {
        const t = (a.textContent || '').trim();
        const h = a.getAttribute('href') || '';
        if (t.includes('关注') && t.length < 20) out.push({ t, h, cls: (a.className || '').toString().slice(0, 40) });
      });
      return out;
    });
    console.log('关注相关导航:', JSON.stringify(links));

    // 2. 尝试点击"关注"导航
    const clicked = await page.evaluate(() => {
      const els = [];
      document.querySelectorAll('a, [class*="nav"] li, [class*="tab"] li').forEach(a => {
        const t = (a.textContent || '').trim();
        if (t === '关注' || t.startsWith('关注')) els.push(a);
      });
      if (els.length) { els[0].click(); return true; }
      return false;
    });
    console.log('点击关注tab:', clicked);
    await sleep(6000);

    // 3. 当前URL
    console.log('当前URL:', page.url());

    // 4. 分析关注列表卡片
    const cards = await page.evaluate(() => {
      const out = [];
      // 关注卡片常见结构：含"取消关注/已关注"按钮的元素
      document.querySelectorAll('[class*="card"], [class*="item"], [class*="follow"]').forEach(c => {
        const text = c.textContent.trim().replace(/\n+/g, ' | ').slice(0, 150);
        const cls = (c.className || '').toString().slice(0, 50);
        // 只看含签名/昵称的卡片
        if ((c.querySelector('[class*="name"]') || c.querySelector('a[href*="space.bilibili.com/"]')) && text.length > 5) {
          out.push({ cls, text });
        }
      });
      return out.slice(0, 15);
    });
    console.log('\n关注卡片(前15):');
    cards.forEach((c, i) => console.log(`  ${i + 1}. [${c.cls}] ${c.text}`));

    // 5. 按钮状态
    const btns = await page.evaluate(() => {
      const out = [];
      document.querySelectorAll('button, [class*="btn"]').forEach(b => {
        const t = (b.textContent || '').trim();
        if (t.length <= 6) out.push(t);
      });
      return [...new Set(out)].slice(0, 15);
    });
    console.log('\n按钮文本:', JSON.stringify(btns));

    // 6. 有无翻页/加载更多
    const pager = await page.evaluate(() => {
      const out = { next: false, loadMore: false };
      if (document.querySelector('[class*="next"], .be-pager .next, [aria-label="下一页"]')) out.next = true;
      if (document.querySelector('[class*="load-more"], [class*="loading"]')) out.loadMore = true;
      return out;
    });
    console.log('翻页控件:', JSON.stringify(pager));
  } finally { await ctx.close(); }
}
main().catch(e => { console.error('出错:', e.message); process.exit(1); });

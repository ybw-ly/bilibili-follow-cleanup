// 探索关注管理页结构：卡片DOM、取关按钮、翻页/滚动机制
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
    // 打开关注管理页
    await page.goto(`https://space.bilibili.com/${VMID}/follow`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await sleep(6000);

    // 1. 页面URL与标题
    console.log('URL:', page.url());
    console.log('标题:', await page.title());

    // 2. 页面上所有按钮文本（找取关入口）
    const buttons = await page.evaluate(() => {
      const out = [];
      document.querySelectorAll('button, .btn, [class*="btn"]').forEach(b => {
        const t = (b.textContent || '').trim();
        if (t && t.length < 12) out.push({ t, cls: (b.className || '').slice(0, 60) });
      });
      return out.slice(0, 20);
    });
    console.log('\n按钮(前20):', JSON.stringify(buttons, null, 1));

    // 3. 卡片结构
    const cards = await page.evaluate(() => {
      const out = [];
      const sel = ['.v-card', '[class*="following"]', '[class*="fans"]', '[class*="list"] > li', '.space-follow-card', '[class*="card"]'];
      document.querySelectorAll(sel.join(',')).forEach(c => {
        const text = c.textContent.trim().slice(0, 120);
        const cls = (c.className || '').toString().slice(0, 50);
        if (text && text.length > 3) out.push({ cls, text });
      });
      return out.slice(0, 12);
    });
    console.log('\n卡片样本(前12):');
    cards.forEach((c, i) => console.log(`  ${i + 1}. [${c.cls}] ${c.text.replace(/\n+/g, ' | ')}`));

    // 4. 分页控件 / 滚动加载判断
    const pagination = await page.evaluate(() => {
      const out = { pager: [], scrollLoading: false };
      document.querySelectorAll('.be-pager, [class*="pager"], [class*="page"], [class*="next"]').forEach(p => {
        out.pager.push((p.textContent || '').trim().slice(0, 30));
      });
      // 观察有没有 "加载更多"
      document.querySelectorAll('[class*="load"], [class*="more"]').forEach(l => {
        const t = (l.textContent || '').trim();
        if (t) out.scrollLoading = true;
      });
      return out;
    });
    console.log('\n分页控件:', JSON.stringify(pagination));

    // 5. 页面里有多少个"已关注"按钮（待取关的候选）
    const followed = await page.evaluate(() => {
      let count = 0;
      const texts = [];
      document.querySelectorAll('button, [class*="btn"], [class*="follow"]').forEach(b => {
        const t = (b.textContent || '').trim();
        if (t === '已关注' || t === '已取消' || t === '关注') { count++; texts.push(t); }
      });
      return { count, texts: [...new Set(texts)] };
    });
    console.log('\n关注状态按钮:', JSON.stringify(followed));
  } finally { await ctx.close(); }
}
main().catch(e => { console.error('出错:', e.message); process.exit(1); });

// 探索 v3：精确抓取第一张关注卡片的完整 HTML，确认昵称/签名/取关按钮选择器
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
    await page.goto(`https://space.bilibili.com/${VMID}/relation/follow`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await sleep(6000);

    // 第一张卡片的完整 HTML
    const first = await page.evaluate(() => {
      const card = document.querySelector('.items .item, .relation-card, .items .relation-card');
      if (!card) return '(找不到卡片)';
      return card.outerHTML.slice(0, 1500);
    });
    console.log('第一张卡片 HTML:\n', first);

    // 卡片内所有按钮和链接
    const cardDetail = await page.evaluate(() => {
      const out = [];
      document.querySelectorAll('.items .item').forEach((c, i) => {
        if (i >= 3) return;
        const name = (c.querySelector('[class*="name"]')?.textContent || '').trim();
        const sign = (c.querySelector('[class*="sign"], [class*="desc"]')?.textContent || '').trim();
        const btn = c.querySelector('button, [class*="btn"], [class*="follow"]');
        const btnText = btn ? btn.textContent.trim() : '';
        const btnCls = btn ? (btn.className || '').toString().slice(0, 60) : '';
        const href = c.querySelector('a[href*="space.bilibili.com"]')?.getAttribute('href') || '';
        out.push({ i, name, sign: sign.slice(0, 40), btnText, btnCls, href });
      });
      return out;
    });
    console.log('\n前3张卡片详情:', JSON.stringify(cardDetail, null, 1));

    // 取关交互：点"已关注"按钮后会发生什么
    if (cardDetail.length) {
      const btn = await page.evaluate(() => {
        const card = document.querySelector('.items .item');
        const btn = card.querySelector('button, [class*="btn"]');
        if (btn) { btn.click(); return btn.textContent.trim(); }
        return null;
      });
      console.log('\n点击了按钮:', btn);
      await sleep(1500);
      // 是否有弹窗
      const modal = await page.evaluate(() => {
        const m = document.querySelector('[class*="modal"], [class*="dialog"], [class*="pop"], [role="dialog"]');
        return m ? m.textContent.trim().slice(0, 200) : '(无弹窗)';
      });
      console.log('弹窗内容:', modal);
      // 页面上的确认按钮
      const confirmBtn = await page.evaluate(() => {
        const btns = [];
        document.querySelectorAll('[class*="modal"] button, [class*="dialog"] button, [class*="pop"] button, [role="dialog"] button').forEach(b => btns.push(b.textContent.trim()));
        return btns;
      });
      console.log('弹窗按钮:', JSON.stringify(confirmBtn));
    }
  } finally { await ctx.close(); }
}
main().catch(e => { console.error('出错:', e.message); process.exit(1); });

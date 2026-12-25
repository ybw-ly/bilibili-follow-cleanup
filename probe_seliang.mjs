/* ============================================================================
 * 探针：思涼poi (mid=2641500)
 * 三层信号核查：签名 → 投稿标题 → 动态文本（滚动抓取）
 * 打印全部证据后取关，结果写 probe_seliang.json
 * 用法: node probe_seliang.mjs
 * ============================================================================ */
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const PROFILE_DIR = path.join(ROOT, 'profile');
const MID = 2641500;

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function main() {
  const ctx = await chromium.launchPersistentContext(PROFILE_DIR, {
    headless: false, channel: 'chrome', viewport: null,
    args: ['--start-maximized', '--disable-blink-features=AutomationControlled'],
  });
  const page = ctx.pages()[0] || await ctx.newPage();
  try {
    await page.goto('https://www.bilibili.com', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await sleep(3000);
    const csrf = await page.evaluate(() => (document.cookie.match(/bili_jct=([^;]+)/) || [])[1] || '');
    if (!csrf) { console.error('未找到 csrf，可能未登录'); return; }

    /* ---- 1. 投稿页：签名 + 标题 ---- */
    console.log('===== 1. 投稿页（签名+标题） =====');
    await page.goto(`https://space.bilibili.com/${MID}/video`, { waitUntil: 'domcontentloaded', timeout: 40000 });
    await sleep(4000);
    const info = await page.evaluate(() => {
      const signEl = document.querySelector('#h-sign, .h-sign, [class*="h-sign"]');
      const sign = signEl ? (signEl.textContent || '').trim().slice(0, 120) : '';
      const titles = [];
      const seen = new Set();
      document.querySelectorAll('.bili-video-card, .small-item, .video-card').forEach(el => {
        const te = el.querySelector('.bili-video-card__info--tit, .title, .info--title, [title]');
        const t = te ? (te.getAttribute('title') || te.textContent || '').trim() : '';
        if (t && !seen.has(t)) { seen.add(t); titles.push(t.slice(0, 55)); }
      });
      return { sign, titles: titles.slice(0, 10) };
    });
    console.log('签名:', info.sign || '(空)');
    info.titles.forEach((t, i) => console.log(`  ${i + 1}. ${t}`));

    /* ---- 2. 动态页：滚动抓文本（含 shadow DOM 穿透） ---- */
    console.log('\n===== 2. 动态页（滚动抓取） =====');
    await page.goto(`https://space.bilibili.com/${MID}/dynamic`, { waitUntil: 'domcontentloaded', timeout: 40000 });
    await sleep(3500);
    const texts = new Set();
    for (let r = 0; r < 8; r++) {
      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
      await sleep(1800);
      const batch = await page.evaluate(() => {
        const out = [];
        const host = document.querySelector('bili-dyn-list');
        const root = host && host.shadowRoot ? host.shadowRoot : document;
        root.querySelectorAll('.bili-dyn-item').forEach(el => {
          const t = (el.innerText || '').replace(/\s+/g, ' ').trim();
          if (t) out.push(t.slice(0, 120));
        });
        return out;
      });
      batch.forEach(t => texts.add(t));
    }
    const arr = [...texts].slice(0, 20);
    if (!arr.length) console.log('  (未抓到动态卡片文本)');
    arr.forEach((t, i) => console.log(`  ${i + 1}. ${t}`));

    /* ---- 3. 取关 ---- */
    const res = await page.evaluate(async ({ mid, csrf }) => {
      const body = new URLSearchParams();
      body.append('fid', mid); body.append('act', '2'); body.append('re_type', '1'); body.append('csrf', csrf);
      const r = await fetch('https://api.bilibili.com/x/relation/modify', {
        method: 'POST', credentials: 'include',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
      });
      return { status: r.status, body: await r.text() };
    }, { mid: MID, csrf });
    let j; try { j = JSON.parse(res.body); } catch { j = { code: -999 }; }
    console.log('\n===== 取关结果 =====');
    console.log(j.code === 0 ? '✓ 已取关 思涼poi' : `✗ 取关失败 [${j.code}] ${j.message}`);

    fs.writeFileSync(path.join(ROOT, 'probe_seliang.json'),
      JSON.stringify({ mid: MID, name: '思涼poi', sign: info.sign, titles: info.titles, dynamics: arr, unfollow: j }, null, 2));
  } finally {
    await ctx.close();
  }
}
main().catch(e => { console.error('出错:', e.message); process.exit(1); });

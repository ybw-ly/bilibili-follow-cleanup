/* ============================================================================
 * 4 个漏网账号探针：抓签名 + 投稿标题（DOM），打印漏网原因，并直接取关
 * 用法: node miss4_probe.mjs
 * ============================================================================ */
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const PROFILE_DIR = path.join(ROOT, 'profile');

const TARGETS = [
  { mid: 85122453,   name: '小暗DK' },
  { mid: 291649149,  name: '袅袅DwD' },
  { mid: 1198501323, name: '柠乐lumi' },
  { mid: 544214153,  name: '宫喜Gia喵酱' },
];

const sleep = ms => new Promise(r => setTimeout(r, ms));
const jitter = (a, b) => a + Math.random() * (b - a);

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
    if (!csrf) { console.error('未找到 csrf'); return; }

    const out = [];
    for (const t of TARGETS) {
      console.log(`\n========== ${t.name} (mid=${t.mid}) ==========`);
      let info = { sign: '', titles: [] };
      try {
        await page.goto(`https://space.bilibili.com/${t.mid}/video`, { waitUntil: 'domcontentloaded', timeout: 40000 });
        await sleep(jitter(3500, 4500));
        info = await page.evaluate(() => {
          const signEl = document.querySelector('#h-sign, .h-sign, [class*="h-sign"]');
          const sign = signEl ? (signEl.textContent || '').trim().slice(0, 120) : '';
          const titles = [];
          const seen = new Set();
          document.querySelectorAll('.bili-video-card, .small-item, .video-card').forEach(el => {
            const te = el.querySelector('.bili-video-card__info--tit, .title, .info--title, [title]');
            const x = te ? (te.getAttribute('title') || te.textContent || '').trim() : '';
            if (x && !seen.has(x)) { seen.add(x); titles.push(x.slice(0, 55)); }
          });
          if (!titles.length) {
            document.querySelectorAll('[title]').forEach(el => {
              const x = el.getAttribute('title');
              if (x && x.length > 3 && x.length < 60 && !seen.has(x)) { seen.add(x); titles.push(x.slice(0, 55)); }
            });
          }
          return { sign, titles: titles.slice(0, 10) };
        });
        console.log('签名:', info.sign || '(空)');
        info.titles.forEach((x, i) => console.log(`  ${i + 1}. ${x}`));
        out.push({ ...t, sign: info.sign, titles: info.titles });
      } catch (e) {
        console.log('抓取失败:', e.message);
        out.push({ ...t, err: e.message });
      }

      // 取关
      try {
        const res = await page.evaluate(async ({ mid, csrf }) => {
          const body = new URLSearchParams();
          body.append('fid', mid); body.append('act', '2'); body.append('re_type', '1'); body.append('csrf', csrf);
          const r = await fetch('https://api.bilibili.com/x/relation/modify', {
            method: 'POST', credentials: 'include',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: body.toString(),
          });
          return { status: r.status, body: await r.text() };
        }, { mid: t.mid, csrf });
        let j; try { j = JSON.parse(res.body); } catch { j = { code: -999 }; }
        console.log(j.code === 0 ? '  ✓ 已取关' : `  ✗ 取关失败 [${j.code}] ${j.message}`);
      } catch (e) { console.log('  ✗ 取关异常:', e.message); }
      await sleep(jitter(800, 1300));
    }
    fs.writeFileSync(path.join(ROOT, 'miss4_probe.json'), JSON.stringify(out, null, 2));
  } finally {
    await ctx.close();
  }
}
main().catch(e => { console.error('出错:', e.message); process.exit(1); });

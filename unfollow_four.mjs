/* ============================================================================
 * 批量取关：重扫命中的 4 个签名福利号（用户已确认）
 * 雯酱SAMA- 2052138329 / 小狗耶鲁特 3546595767355530
 * 小椰抱枕ouo 3546810901597029 / 吉香狗 1383020261
 * 结果写 unfollow_four_result.json
 * ============================================================================ */
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const PROFILE_DIR = path.join(ROOT, 'profile');

const TARGETS = [
  { mid: 2052138329, name: '雯酱SAMA-' },
  { mid: 3546595767355530, name: '小狗耶鲁特' },
  { mid: 3546810901597029, name: '小椰抱枕ouo' },
  { mid: 1383020261, name: '吉香狗' },
];

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function main() {
  // Preview stops before opening the browser, profile or network.
  const candidates = TARGETS
  const { createHash } = await import('node:crypto')
  const digest = createHash('sha256').update(JSON.stringify(candidates)).digest('hex').slice(0,16)
  if (!process.argv.includes('--apply') || !process.argv.includes('--confirm-list=' + digest)) {
    console.log(JSON.stringify({preview:true, count:candidates.length, digest, candidates}, null, 2))
    return
  }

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

    const results = [];
    for (const t of TARGETS) {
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
      console.log(`${j.code === 0 ? '✓ 已取关' : `✗ [${j.code}] ${j.message || ''}`} ${t.name} (mid=${t.mid})`);
      results.push({ mid: t.mid, name: t.name, code: j.code, message: j.message || '' });
      await sleep(1500);
    }
    fs.writeFileSync(path.join(ROOT, 'unfollow_four_result.json'), JSON.stringify(results, null, 2));
    const ok = results.filter(r => r.code === 0).length;
    console.log(`\n完成: ${ok}/${TARGETS.length} 取关成功`);
  } finally {
    await ctx.close();
  }
}
main().catch(e => { console.error('出错:', e.message); process.exit(1); });

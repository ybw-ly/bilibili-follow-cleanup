/* ============================================================================
 * 取关单个账号：呆呆萱大王 1395053138（用户确认，视频tag Cosplay 福利号）
 * 结果写 unfollow_daidaixuan_result.json
 * ============================================================================ */
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const PROFILE_DIR = path.join(ROOT, 'profile');

const TARGET = { mid: 1395053138, name: '呆呆萱大王' };

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function main() {
  // Preview stops before opening the browser, profile or network.
  const candidates = [TARGET]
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

    const res = await page.evaluate(async ({ mid, csrf }) => {
      const body = new URLSearchParams();
      body.append('fid', mid); body.append('act', '2'); body.append('re_type', '1'); body.append('csrf', csrf);
      const r = await fetch('https://api.bilibili.com/x/relation/modify', {
        method: 'POST', credentials: 'include',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
      });
      return { status: r.status, body: await r.text() };
    }, { mid: TARGET.mid, csrf });

    let j; try { j = JSON.parse(res.body); } catch { j = { code: -999 }; }
    const result = { mid: TARGET.mid, name: TARGET.name, code: j.code, message: j.message || '' };
    fs.writeFileSync(path.join(ROOT, 'unfollow_daidaixuan_result.json'), JSON.stringify([result], null, 2));
    if (j.code === 0) {
      console.log(`✓ 已取关 ${TARGET.name} (mid=${TARGET.mid})`);
    } else {
      console.log(`✗ [${j.code}] ${j.message || ''} ${TARGET.name} (mid=${TARGET.mid})`);
    }
  } finally {
    await ctx.close();
  }
}
main().catch(e => { console.error('出错:', e.message); process.exit(1); });

/* ============================================================================
 * 批量取关指定名单：页面内 fetch /x/relation/modify（act=2, re_type=1, csrf）
 * 用法: node unfollow_batch.mjs
 * ============================================================================ */
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const PROFILE_DIR = path.join(ROOT, 'profile');

/* ---- 待取关名单：5 个二次元手游/舞蹈扫描候选 + 3 个签名层 cos 活动号 ---- */
const TARGETS = [
  { mid: 3546591254285060, name: 'dirya_dirya',              note: 'cos活动号' },
  { mid: 191581,           name: 'cima',                     note: 'cos舞' },
  { mid: 121286338,        name: '瓦坎达king',               note: '舞见录播' },
  { mid: 44364492,         name: '走路摇ZLY老师的小粉丝',    note: 'coser搬运' },
  { mid: 895617,           name: 'CME6大神犬',               note: 'AI擦边待定' },
  { mid: 285099304,        name: '蛋菌dolly',                note: '签名cos' },
  { mid: 4974304,          name: '千夜未来Senyamiku',        note: '签名cos' },
  { mid: 3461578053651308, name: '蕾诺诺Rina_',              note: '签名cos' },
];

const sleep = ms => new Promise(r => setTimeout(r, ms));
const jitter = (a, b) => a + Math.random() * (b - a);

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
    await sleep(4000);
    const csrf = await page.evaluate(() => (document.cookie.match(/bili_jct=([^;]+)/) || [])[1] || '');
    if (!csrf) { console.error('未找到 csrf，可能未登录'); return; }
    console.log(`csrf ok，开始取关 ${TARGETS.length} 人`);

    let ok = 0, fail = 0;
    const results = [];
    for (const t of TARGETS) {
      try {
        const res = await page.evaluate(async ({ mid, csrf }) => {
          const body = new URLSearchParams();
          body.append('fid', mid);
          body.append('act', '2');
          body.append('re_type', '1');
          body.append('csrf', csrf);
          const r = await fetch('https://api.bilibili.com/x/relation/modify', {
            method: 'POST', credentials: 'include',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: body.toString(),
          });
          return { status: r.status, body: await r.text() };
        }, { mid: t.mid, csrf });
        let j; try { j = JSON.parse(res.body); } catch { j = { code: -999, message: '非JSON' }; }
        if (j.code === 0) { ok++; console.log(`  ✓ ${t.name} (${t.note})`); }
        else { fail++; console.warn(`  ✗ ${t.name} [${j.code}] ${j.message}`); }
        results.push({ ...t, code: j.code, msg: j.message });
      } catch (e) {
        fail++; console.warn(`  ✗ ${t.name}: ${e.message}`);
        results.push({ ...t, code: -1, msg: e.message });
      }
      await sleep(jitter(900, 1400));
    }

    fs.writeFileSync(path.join(ROOT, 'unfollow_batch_result.json'), JSON.stringify(results, null, 2));
    console.log(`\n完成: 成功 ${ok}, 失败 ${fail}`);
  } finally {
    await ctx.close();
  }
}
main().catch(e => { console.error('出错:', e.message); process.exit(1); });

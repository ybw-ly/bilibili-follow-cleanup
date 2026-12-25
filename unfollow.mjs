/* ============================================================================
 * 取关脚本（用户已确认名单）
 * 保留：小米白菜粥-呆呆 / 迪亚哥布兰度SBR / 吃蛋挞的折棒 / 恶海潮 /
 *       大主教的龙骑士 / 在下左手韩
 * 取关：其余 9 人
 * 方式：持久化 profile 复用登录态，调用 x/relation/modify (act=2) 取关，
 *       逐人校验返回 code===0，串行 + 随机间隔，防风控。
 * ============================================================================ */
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const PROFILE_DIR = path.join(ROOT, 'profile');
const RESULT = path.join(ROOT, 'unfollow_result.json');

const UNFOLLOW = [
  { mid: 3284752, name: '我王小桃要上一档' },
  { mid: 94660979, name: '语棃Laolou' },
  { mid: 382029901, name: 'i不见曦' },
  { mid: 3690976717572600, name: '加一粒芋圆yy' },
  { mid: 33514201, name: '川野森奈Mona' },
  { mid: 3546923501881636, name: '柠檬鲨鲨鱼丶' },
  { mid: 34260416, name: 'Mercurius-i' },
  { mid: 15874940, name: '真妍子' },
  { mid: 632887, name: '伢伢gagako' },
];

const sleep = ms => new Promise(r => setTimeout(r, ms));
const jitter = (a, b) => a + Math.random() * (b - a);

async function main() {
  // Preview stops before opening the browser, profile or network.
  const candidates = UNFOLLOW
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

  const ok = [], fail = [];
  try {
    await page.goto('https://www.bilibili.com', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await sleep(3000);

    /* 登录态检查 */
    const cookies = await ctx.cookies('https://www.bilibili.com');
    const sess = cookies.find(c => c.name === 'SESSDATA');
    const jct = cookies.find(c => c.name === 'bili_jct');
    const uname = await page.evaluate(() => {
      const el = document.querySelector('.header-login-entry .name, .right-entry__username, [class*="username"]');
      return el ? el.textContent.trim() : '';
    });
    console.log(`>>> 登录态: ${sess && sess.value ? 'SESSDATA ✓' : 'SESSDATA ✗'} | ${jct && jct.value ? 'bili_jct ✓' : 'bili_jct ✗'} | 用户名="${uname}"`);
    if (!sess || !sess.value) {
      console.error('!! 未检测到 SESSDATA，未登录，中止。请在打开的浏览器里手动登录后重跑。');
      await ctx.close();
      process.exit(2);
    }
    if (!jct || !jct.value) {
      console.error('!! 未检测到 bili_jct（CSRF token），无法取关，中止。');
      await ctx.close();
      process.exit(2);
    }

    console.log(`>>> 待取关 ${UNFOLLOW.length} 人: ${UNFOLLOW.map(u => u.name).join(' / ')}\n`);

    for (let i = 0; i < UNFOLLOW.length; i++) {
      const u = UNFOLLOW[i];
      try {
        const resp = await ctx.request.post('https://api.bilibili.com/x/relation/modify', {
          headers: {
            Referer: `https://space.bilibili.com/${u.mid}`,
            Origin: 'https://space.bilibili.com',
          },
          form: {
            fid: String(u.mid),
            act: '2',
            re_src: '11',
            csrf: jct.value,
          },
        });
        const j = await resp.json().catch(() => ({}));
        if (j.code === 0) {
          ok.push({ mid: u.mid, name: u.name, code: j.code });
          console.log(`  [${i + 1}/${UNFOLLOW.length}] ✓ 已取关 ${u.name} (mid=${u.mid})`);
        } else if (j.code === -101) {
          fail.push({ mid: u.mid, name: u.name, code: j.code, msg: '未登录' });
          console.log(`  [${i + 1}/${UNFOLLOW.length}] ✗ ${u.name}: code=${j.code} 未登录，停止`);
          break;
        } else if (j.code === -111) {
          fail.push({ mid: u.mid, name: u.name, code: j.code, msg: 'csrf 校验失败' });
          console.log(`  [${i + 1}/${UNFOLLOW.length}] ✗ ${u.name}: code=${j.code} csrf 校验失败，停止`);
          break;
        } else {
          fail.push({ mid: u.mid, name: u.name, code: j.code, msg: j.message || '' });
          console.log(`  [${i + 1}/${UNFOLLOW.length}] ✗ ${u.name}: code=${j.code} ${j.message || ''}`);
        }
      } catch (e) {
        fail.push({ mid: u.mid, name: u.name, code: -1, msg: e.message });
        console.log(`  [${i + 1}/${UNFOLLOW.length}] ✗ ${u.name}: 异常 ${e.message}`);
      }
      await sleep(jitter(1800, 3000));
    }

    fs.writeFileSync(RESULT, JSON.stringify({ ok, fail }, null, 2));
    console.log('\n' + '='.repeat(60));
    console.log(`取关完成: 成功 ${ok.length} 人, 失败 ${fail.length} 人 (详情见 unfollow_result.json)`);
    if (ok.length) console.log('成功名单: ' + ok.map(x => x.name).join(' / '));
    if (fail.length) console.log('失败名单: ' + fail.map(x => `${x.name}(${x.msg || x.code})`).join(' / '));
  } finally {
    await ctx.close();
  }
}
main().catch(e => { console.error('出错:', e.message); process.exit(1); });

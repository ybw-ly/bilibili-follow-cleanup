/* ============================================================================
 * 二次元手游 + 舞蹈 专项扫描：对当前全部关注，DOM 打开空间页读投稿标题
 * 关键词判定二次元手游内容/舞蹈内容（绕开 arc/search 412）
 * 用法: node game_dance_scan.mjs
 * ============================================================================ */
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const PROFILE_DIR = path.join(ROOT, 'profile');
const CKPT = path.join(ROOT, 'game_dance_ckpt.json');

const sleep = ms => new Promise(r => setTimeout(r, ms));
const jitter = (a, b) => a + Math.random() * (b - a);

/* ---- 二次元手游关键词（标题维度） ---- */
const R_GAME = /原神|崩坏|星穹铁道|崩铁|明日方舟|碧蓝航线|鸣潮|绝区零|FGO|Fate|尘白禁区|少女前线|深空之眼|战双|幻塔|公主连结|阴阳师|碧蓝档案|BA|无期迷途|重返未来|1999|鸣潮|尘白|星铁|原神启动|方舟|抽卡|体力|树脂|每日委托/i;
/* ---- 舞蹈关键词（标题维度，收紧版） ---- */
const R_DANCE = /宅舞|舞见|翻跳|跳支舞|编舞|直拍|应援|韩舞|女团舞|手势舞|KPOP|抖舞|路演|摆尾|舞蹈区|舞蹈/i;

const KEEP_MIDS = new Set([9717562, 252061392]);
const R_OFFICIAL = /_Official|官方|主站|企业认证|游戏官方|动漫官方|公司|制造商|工作室/i;

async function main() {
  let processed = 0;
  let gameHits = [];
  let danceHits = [];
  let doneMids = [];
  try {
    const ck = JSON.parse(fs.readFileSync(CKPT, 'utf8'));
    processed = ck.processed || 0;
    gameHits = ck.gameHits || [];
    danceHits = ck.danceHits || [];
    doneMids = ck.doneMids || [];
    console.log(`>>> 恢复进度: 已处理 ${processed} 人, 游戏命中 ${gameHits.length}, 舞蹈命中 ${danceHits.length}`);
  } catch {}

  const ctx = await chromium.launchPersistentContext(PROFILE_DIR, {
    headless: false, channel: 'chrome', viewport: null,
    args: ['--disable-blink-features=AutomationControlled'],
  });
  const page = ctx.pages()[0] || await ctx.newPage();
  try {
    const list = JSON.parse(fs.readFileSync(path.join(ROOT, 'current_following.json'), 'utf8'));
    console.log(`>>> 待扫描 ${list.length} 人`);
    const todo = list.filter(u => !doneMids.includes(u.mid) && !KEEP_MIDS.has(u.mid));

    for (const u of todo) {
      processed++;
      doneMids.push(u.mid);
      let titles = [];
      try {
        await page.goto(`https://space.bilibili.com/${u.mid}/video`, { waitUntil: 'domcontentloaded', timeout: 40000 });
        await sleep(jitter(3500, 5000));
        titles = await page.evaluate(() => {
          const out = [];
          const seen = new Set();
          document.querySelectorAll('.bili-video-card, .small-item, .video-card').forEach(el => {
            const te = el.querySelector('.bili-video-card__info--tit, .title, .info--title, [title]');
            const t = te ? (te.getAttribute('title') || te.textContent || '').trim() : '';
            if (t && !seen.has(t)) { seen.add(t); out.push(t.slice(0, 50)); }
          });
          if (!out.length) {
            document.querySelectorAll('[title]').forEach(el => {
              const t = el.getAttribute('title');
              if (t && t.length > 3 && t.length < 60 && !seen.has(t)) { seen.add(t); out.push(t.slice(0, 50)); }
            });
          }
          return out.slice(0, 10);
        });
      } catch { /* 单账号失败跳过 */ }

      const hay = titles.join(' ');
      const official = (u.official_verify && u.official_verify.desc) || '';
      const isOfficial = R_OFFICIAL.test(u.uname) || R_OFFICIAL.test(official);
      if (!isOfficial && titles.length) {
        // 二次元手游命中：至少2条标题含游戏词 或 1条强词（避免单条标题误伤）
        const gameMatches = titles.filter(t => R_GAME.test(t));
        if (gameMatches.length >= 2) {
          gameHits.push({ mid: u.mid, uname: u.uname, sign: u.sign || '', cat: '二次元手游', sample: gameMatches.slice(0, 3), reason: '标题' });
          console.log(`  [游戏] ${u.uname} (mid=${u.mid}) | ${gameMatches.slice(0, 2).join(' / ')}`);
        }
        // 舞蹈命中：至少2条标题含舞蹈词
        const danceMatches = titles.filter(t => R_DANCE.test(t));
        if (danceMatches.length >= 2) {
          danceHits.push({ mid: u.mid, uname: u.uname, sign: u.sign || '', cat: '舞蹈', sample: danceMatches.slice(0, 3), reason: '标题' });
          console.log(`  [舞蹈] ${u.uname} (mid=${u.mid}) | ${danceMatches.slice(0, 2).join(' / ')}`);
        }
      }

      // checkpoint
      if (processed % 30 === 0) {
        fs.writeFileSync(CKPT, JSON.stringify({ processed, gameHits, danceHits, doneMids }, null, 2));
        console.log(`  进度 ${processed}/${todo.length}  游戏命中 ${gameHits.length}  舞蹈命中 ${danceHits.length}`);
      }
      await sleep(jitter(700, 1300));
    }

    fs.writeFileSync(CKPT, JSON.stringify({ processed, gameHits, danceHits, doneMids }, null, 2));
    fs.writeFileSync(path.join(ROOT, 'game_dance_results.json'), JSON.stringify({ gameHits, danceHits }, null, 2));
    console.log('='.repeat(60));
    console.log(`专项扫描完成（处理 ${processed} 人）:`);
    console.log(`  二次元手游: ${gameHits.length} 人`);
    console.log(`  舞蹈: ${danceHits.length} 人`);
    console.log('--- 二次元手游命中 ---');
    gameHits.forEach(h => console.log(`  ${h.uname} (mid=${h.mid}) | ${h.sample.join(' / ')}`));
    console.log('--- 舞蹈命中 ---');
    danceHits.forEach(h => console.log(`  ${h.uname} (mid=${h.mid}) | ${h.sample.join(' / ')}`));
  } finally {
    await ctx.close();
  }
}
main().catch(e => { console.error('出错:', e.message); process.exit(1); });

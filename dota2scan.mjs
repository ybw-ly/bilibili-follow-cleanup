// Dota2 相关关注扫描：昵称/签名/认证 + 投稿标题 + 动态标题 里含 Dota2 特征的账号
// 用法: node dota2scan.mjs <limit?>
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const PROFILE_DIR = path.join(ROOT, 'profile');
const VMID = 7714341;

const sleep = ms => new Promise(r => setTimeout(r, ms));
const jitter = (a, b) => a + Math.random() * (b - a);

/* ---------------- Dota2 关键词 ----------------
 * 主信号：dota / 刀塔（直接命中）
 * 辅助：TI\d+ 国际邀请赛 / major 赛事 / 战队（需与 dota/刀塔 同现，或单独出现时谨慎）
 * 英雄名不用作判定（太泛，易误伤其他游戏）
 */
const R_DOTA_MAIN = /dota|刀塔/i;
const R_DOTA_TI   = /TI(?:1[0-9]|[2-9])\b|国际邀请赛|DOTA2/;
// 战队/选手（常见，需与主信号同现或独立出现的强特征）
const R_TEAM = /LGD|VG|iG|RNG|PSG|Aster|茶队|VG战队|EHOME|CDEC|NewBee|Team(?:Spirit|Secret|Liquid|LGD|Fnatic)/;

/* 判定：返回 {hit, source} 或 null */
function classifyAll({ uname, sign, official, archives, dynTitles }) {
  const hay = [uname, sign, official, ...archives.map(a => a.title || ''), ...dynTitles].join(' ');
  if (R_DOTA_MAIN.test(hay)) return { hit: true, source: 'dota/刀塔' };
  if (R_DOTA_TI.test(hay)) return { hit: true, source: 'TI赛事' };
  if (R_TEAM.test(hay) && (R_DOTA_MAIN.test(hay) || R_DOTA_TI.test(hay))) return { hit: true, source: '战队+主信号' };
  return null;
}

async function main() {
  const ctx = await chromium.launchPersistentContext(PROFILE_DIR, {
    headless: false, channel: 'chrome', viewport: null,
    args: ['--disable-blink-features=AutomationControlled'],
  });
  const page = ctx.pages()[0] || await ctx.newPage();
  try {
    await page.goto('https://www.bilibili.com/', { waitUntil: 'domcontentloaded' });
    await sleep(2500);

    // 拉当前关注列表
    const followings = [];
    let pn = 1, total = Infinity;
    while (followings.length < total) {
      const r = await ctx.request.get(`https://api.bilibili.com/x/relation/followings?vmid=${VMID}&pn=${pn}&ps=50&order=desc`);
      const j = await r.json();
      if (j.code !== 0) throw new Error('拉取关注列表失败: ' + j.message);
      total = j.data.total;
      followings.push(...j.data.list);
      if (followings.length >= total) break;
      pn++;
      await sleep(jitter(200, 400));
    }
    console.log(`>>> 当前关注 ${followings.length} 人`);

    const limit = process.argv[2] ? parseInt(process.argv[2]) : followings.length;
    const todo = followings.slice(0, limit);
    const hits = [];
    let i = 0;

    for (const u of todo) {
      i++;
      let archives = [];
      let dynTitles = [];

      let arc = null;
      const onArc = async resp => {
        const url = resp.url();
        if (url.includes('/x/space/wbi/arc/search') || url.includes('/x/space/arc/search')) {
          try { const j = await resp.json(); if (j?.data?.list?.vlist) arc = j.data.list.vlist; } catch {}
        }
      };
      let dyn = null;
      const onDyn = async resp => {
        if (resp.url().includes('/x/polymer/web-dynamic/v1/feed/space')) {
          try { const j = await resp.json(); if (j?.data?.items?.length) dyn = j.data.items; } catch {}
        }
      };

      try {
        page.on('response', onArc); page.on('response', onDyn);
        await page.goto(`https://space.bilibili.com/${u.mid}/dynamic`, { waitUntil: 'domcontentloaded', timeout: 25000 });
        for (let w = 0; w < 10 && !(arc && dyn); w++) await sleep(400);
        page.off('response', onArc); page.off('response', onDyn);
      } catch {}
      if (!arc) {
        try {
          page.on('response', onArc);
          await page.goto(`https://space.bilibili.com/${u.mid}/video`, { waitUntil: 'domcontentloaded', timeout: 25000 });
          for (let w = 0; w < 8 && !arc; w++) await sleep(400);
          page.off('response', onArc);
        } catch {}
      }

      if (arc) archives = arc.slice(0, 8);
      if (dyn) {
        dynTitles = dyn.map(it => {
          const md = it.modules?.module_dynamic;
          const major = md?.major;
          const arch = major?.archive || major?.opus || {};
          const t = arch?.title || arch?.summary || md?.desc?.text || '';
          return typeof t === 'string' ? t : String(t || '');
        }).filter(t => t && t.trim());
      }

      const official = (u.official_verify && u.official_verify.desc) || '';
      const r = classifyAll({ uname: u.uname, sign: u.sign || '', official, archives, dynTitles });
      if (r) {
        const sample = archives.map(a => a.title).find(t => t) || dynTitles[0] || '';
        hits.push({ mid: u.mid, uname: u.uname, sign: u.sign || '', official, reason: 'DOTA2', source: r.source, sample: sample.slice(0, 50) });
      }

      await sleep(jitter(800, 1400));
      if (i % 25 === 0) console.log(`  已扫 ${i}/${todo.length}  命中 ${hits.length}`);
    }

    fs.writeFileSync(path.join(ROOT, 'dota2scan.json'), JSON.stringify(hits, null, 2));
    console.log('='.repeat(60));
    console.log(`Dota2 扫描完成（处理 ${i} 人）: 命中 ${hits.length}`);
    hits.forEach((x, idx) => console.log(`${String(idx + 1).padStart(3)}. [${x.source}] ${x.uname} (mid=${x.mid}) | ${x.sample || x.sign || ''}`));
  } finally {
    await ctx.close();
  }
}
main().catch(e => { console.error('出错:', e.message); process.exit(1); });

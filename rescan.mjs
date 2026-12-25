// 全量重扫：用 DOM 方式（打开空间页读视频标题）对 vidsChecked=0 的账号重新判定
// 用法: node rescan.mjs <limit?>   limit 可选，仅处理前 N 个（用于抽样验证）
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const PROFILE_DIR = path.join(ROOT, 'profile');

const sleep = ms => new Promise(r => setTimeout(r, ms));
const jitter = (a, b) => a + Math.random() * (b - a);

// 目标：tagscan 里 vidsChecked=0 的账号
const tag = JSON.parse(fs.readFileSync(path.join(ROOT, 'tagscan.json'), 'utf8'));
const targets = (tag.NONE || []).filter(x => x.vidsChecked === 0);

// 标题判定关键词（穿小林林这类 8~25 秒短片向 cos/舞蹈号）
const R_COS    = /cos|出[^\s]{1,4}|集邮|c服|漫展|角色扮演|正片|签售|cosplay/i;
const R_DANCE  = /跳舞|舞蹈|舞见|宅舞|翻跳|跳支舞|cover|舞步|应援/i;
const R_BEAUTY = /写真|颜值|美图|变装|换装|丝袜|纯欲|御姐|萌妹|甜妹|魅力/i;

function classifyTitles(titles) {
  const hay = titles.join(' ').slice(0, 2000);
  if (R_DANCE.test(hay)) return 'DANCE';
  if (R_COS.test(hay)) return 'COS';
  if (R_BEAUTY.test(hay)) return 'BEAUTY';
  return null;
}

async function main() {
  const limit = process.argv[2] ? parseInt(process.argv[2]) : targets.length;
  const todo = targets.slice(0, limit);
  console.log(`>>> 待重扫 ${todo.length} 人（limit=${limit}, 共${targets.length}）`);

  const ctx = await chromium.launchPersistentContext(PROFILE_DIR, {
    headless: false, channel: 'chrome', viewport: null,
    args: ['--disable-blink-features=AutomationControlled'],
  });
  const page = ctx.pages()[0] || await ctx.newPage();
  try {
    await page.goto('https://www.bilibili.com/', { waitUntil: 'domcontentloaded' });
    await sleep(3000);

    const hits = { DANCE: [], COS: [], BEAUTY: [] };
    const none = [];
    let i = 0;
    for (const t of todo) {
      i++;
      let titles = [];
      try {
        await page.goto(`https://space.bilibili.com/${t.mid}/video`, { waitUntil: 'domcontentloaded', timeout: 30000 });
        await sleep(2200); // 等视频卡片渲染
        titles = await page.evaluate(() => {
          const out = [];
          document.querySelectorAll('.bili-video-card, .video-card, .small-item, li.video-item, [class*="video"] a').forEach(c => {
            const t = c.getAttribute('title') || (c.querySelector('[title]')?.getAttribute('title') || '');
            if (t && !out.includes(t)) out.push(t);
          });
          if (!out.length) {
            // 兜底：从正文提取疑似标题行
            document.querySelectorAll('h3, .title, .info--title, [title]').forEach(el => {
              const t = (el.getAttribute('title') || el.textContent || '').trim();
              if (t && t.length < 60 && !out.includes(t)) out.push(t);
            });
          }
          return out.slice(0, 10);
        });
      } catch { /* 单个失败跳过 */ }

      const cat = titles.length ? classifyTitles(titles) : null;
      if (cat) hits[cat].push({ mid: t.mid, uname: t.uname, sign: t.sign || '', reason: cat, sample: titles.slice(0, 3) });
      else none.push({ mid: t.mid, uname: t.uname, sign: t.sign || '', reason: 'NONE', titles: titles.slice(0, 3) });

      await sleep(jitter(900, 1600));
      if (i % 25 === 0) console.log(`  已扫 ${i}/${todo.length}  DANCE=${hits.DANCE.length} COS=${hits.COS.length} BEAUTY=${hits.BEAUTY.length} NONE=${none.length}`);
    }

    const result = { DANCE: hits.DANCE, COS: hits.COS, BEAUTY: hits.BEAUTY, NONE: none, processed: i };
    fs.writeFileSync(path.join(ROOT, 'rescan.json'), JSON.stringify(result, null, 2));
    console.log('='.repeat(60));
    console.log(`重扫完成（处理 ${i} 人）:`);
    console.log(`  DANCE: ${hits.DANCE.length}`);
    console.log(`  COS:   ${hits.COS.length}`);
    console.log(`  BEAUTY:${hits.BEAUTY.length}`);
    console.log(`  NONE:  ${none.length}`);
    ['DANCE', 'COS', 'BEAUTY'].forEach(k => {
      if (hits[k].length) {
        console.log(`  --- ${k} 例 ---`);
        hits[k].slice(0, 10).forEach(x => console.log(`   ${x.uname} | ${(x.sample || []).join(' / ')}`));
      }
    });
  } finally {
    await ctx.close();
  }
}
main().catch(e => { console.error('出错:', e.message); process.exit(1); });

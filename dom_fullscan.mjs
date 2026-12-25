// DOM 全量扫描：对当前全部关注逐个打开空间页，读视频卡片标题（绕过 arc/search 412）
// 判定：标题关键词（cos/舞蹈/擦边）+ 卡片分区标签
// 断点续跑：每处理 50 人保存进度，中断后从 checkpoint 续跑
// 用法: node dom_fullscan.mjs [limit]
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const PROFILE_DIR = path.join(ROOT, 'profile');
const VMID = 7714341;
const CKPT = path.join(ROOT, 'dom_fullscan_ckpt.json');

const sleep = ms => new Promise(r => setTimeout(r, ms));
const jitter = (a, b) => a + Math.random() * (b - a);

/* ---- 关键词（收紧版，避免弹幕梗/游戏号误伤） ---- */
const R_COS    = /cosplay|coser|集邮|c服|漫展|签售|正片|角色扮演|to签|寄拍|摄影会|约拍|妆造|出[^\s]{0,3}角色|出片|场照|签售会/i;
const R_DANCE  = /宅舞|舞见|翻跳|跳支舞|编舞|直拍|应援|韩舞|女团舞|手势舞|KPOP|抖舞|路演|up\s?down|摆尾|舞蹈区/i;
const R_BEAUTY = /写真|变装|换装|丝袜|黑丝|白丝|纯欲|御姐|颜值|福利|美妆|女仆|水手服|清凉|泳装|比基尼|沙滩|旅拍|擦边|韵味|看脸|酒杯腿|美人鱼|丝滑|坐胯|短裙|女团|嗨丝|肉腿|泳装照|女仆装/i;
const R_OFFICIAL = /_Official|官方|主站|企业认证|游戏官方|动漫官方|公司/i;

function classifyTitles(titles, zoneTexts) {
  const hay = titles.join(' ').slice(0, 3000);
  const zones = zoneTexts.join(' ');
  if (R_COS.test(hay)) return { cat: 'COS', src: '标题:' + hay.match(R_COS)[0] };
  if (R_DANCE.test(hay)) return { cat: 'DANCE', src: '标题:' + hay.match(R_DANCE)[0] };
  if (R_BEAUTY.test(hay)) return { cat: 'BEAUTY', src: '标题:' + hay.match(R_BEAUTY)[0] };
  // 分区标签辅助（如"宅舞""舞蹈"）
  if (/宅舞|舞蹈/.test(zones)) return { cat: 'DANCE', src: '分区:' + zones.match(/宅舞|舞蹈/)[0] };
  return null;
}

async function main() {
  // 加载 checkpoint
  let done = new Set();
  let hits = { DANCE: [], COS: [], BEAUTY: [] };
  try {
    const ck = JSON.parse(fs.readFileSync(CKPT, 'utf8'));
    done = new Set(ck.done || []);
    hits = ck.hits || hits;
    console.log(`>>> 恢复进度: 已处理 ${done.size} 人，命中 ${hits.DANCE.length + hits.COS.length + hits.BEAUTY.length} 人`);
  } catch {}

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
    const todo = followings.filter(u => !done.has(u.mid)).slice(0, limit);
    console.log(`>>> 待 DOM 扫描 ${todo.length} 人`);

    let processed = 0;
    for (const u of todo) {
      processed++;
      let cards = [];
      let zones = [];
      try {
        await page.goto(`https://space.bilibili.com/${u.mid}/video`, { waitUntil: 'domcontentloaded', timeout: 40000 });
        await sleep(jitter(4000, 5500)); // 等 SPA 渲染视频网格
        const data = await page.evaluate(() => {
          const titles = [];
          const zoneTexts = [];
          const seen = new Set();
          // 视频卡片标题
          document.querySelectorAll('.bili-video-card, .small-item, .video-card').forEach(c => {
            const titleEl = c.querySelector('.bili-video-card__info--tit, .title, .info--title, [title]');
            const title = titleEl ? (titleEl.getAttribute('title') || titleEl.textContent || '').trim() : '';
            if (title && !seen.has(title)) { seen.add(title); titles.push(title.slice(0, 50)); }
            // 卡片分区标签
            const zoneEl = c.querySelector('.bili-video-card__info--te, .type, [class*="zone"], [class*="tag"]');
            if (zoneEl) { const z = zoneEl.textContent.trim(); if (z) zoneTexts.push(z); }
          });
          // 兜底：所有带 title 属性的链接
          if (!titles.length) {
            document.querySelectorAll('[title]').forEach(el => {
              const t = el.getAttribute('title');
              if (t && t.length > 3 && t.length < 60 && !seen.has(t)) { seen.add(t); titles.push(t.slice(0, 50)); }
            });
          }
          return { titles: titles.slice(0, 12), zones: zoneTexts.slice(0, 5) };
        });
        cards = data.titles;
        zones = data.zones;
      } catch (e) {
        // 单账号失败跳过
      }

      const official = (u.official_verify && u.official_verify.desc) || '';
      const isOfficial = R_OFFICIAL.test(u.uname) || R_OFFICIAL.test(official);
      if (!isOfficial && cards.length) {
        const r = classifyTitles(cards, zones);
        if (r) {
          hits[r.cat].push({ mid: u.mid, uname: u.uname, sign: u.sign || '', reason: r.cat, sample: r.src, titles: cards.slice(0, 3) });
          console.log(`  命中[${r.cat}] ${u.uname} | ${r.src} | 例:${cards[0]}`);
        }
      }
      done.add(u.mid);

      // 每 50 人存 checkpoint
      if (processed % 50 === 0) {
        fs.writeFileSync(CKPT, JSON.stringify({ done: [...done], hits }, null, 2));
        console.log(`  进度 ${processed}/${todo.length}  累计命中 ${hits.DANCE.length + hits.COS.length + hits.BEAUTY.length}`);
      }
      await sleep(jitter(800, 1500));
    }

    // 最终保存
    fs.writeFileSync(path.join(ROOT, 'dom_fullscan.json'), JSON.stringify(hits, null, 2));
    console.log('='.repeat(60));
    console.log(`DOM 全量扫描完成（本轮处理 ${processed} 人）:`);
    console.log(`  DANCE: ${hits.DANCE.length}`);
    console.log(`  COS:   ${hits.COS.length}`);
    console.log(`  BEAUTY:${hits.BEAUTY.length}`);
    ['DANCE', 'COS', 'BEAUTY'].forEach(k => {
      if (hits[k].length) {
        console.log(`  --- ${k}（最多20例）---`);
        hits[k].slice(-20).forEach(x => console.log(`   ${x.uname} | ${x.sample} | ${x.titles[0]}`));
      }
    });
  } finally {
    await ctx.close();
  }
}
main().catch(e => { console.error('出错:', e.message); process.exit(1); });

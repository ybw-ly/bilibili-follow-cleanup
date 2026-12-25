/* ============================================================================
 * 关注分组脚本：把白名单/黑名单批量设为两个自定义关注分组
 *
 * 白名单 271 人 → 分组"白名单"
 * 黑名单 281 人 → 分组"黑名单"
 * 剩余(无法判别的少数) 用户手动处理
 *
 * 实现：复用 profile 登录态，调 B 站关注分组 API
 *   GET  /x/relation/tags         分组列表
 *   POST /x/relation/tag/create   创建分组 (tag, csrf)
 *   POST /x/relation/tags/addUsers 批量加用户 (fids, tagids, csrf)  每批≤20
 * ============================================================================ */
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const PROFILE_DIR = path.join(ROOT, 'profile');
const WL_FILE = path.join(ROOT, 'wl_final.json');
const BL_FILE = path.join(ROOT, 'bl_final.json');
const RESULT = path.join(ROOT, 'follow_group_result.json');

const WL_TAG = '白名单';
const BL_TAG = '黑名单';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const jitter = (a, b) => a + Math.random() * (b - a);

async function main() {
  const wl = JSON.parse(fs.readFileSync(WL_FILE, 'utf8'));
  const bl = JSON.parse(fs.readFileSync(BL_FILE, 'utf8'));
  console.log(`>>> 白名单 ${wl.length} 人 → 分组「${WL_TAG}」`);
  console.log(`>>> 黑名单 ${bl.length} 人 → 分组「${BL_TAG}」`);

  const ctx = await chromium.launchPersistentContext(PROFILE_DIR, {
    headless: false, channel: 'chrome', viewport: null,
    args: ['--start-maximized', '--disable-blink-features=AutomationControlled'],
  });
  const page = ctx.pages()[0] || await ctx.newPage();

  const report = { wlTag: null, blTag: null, added: { wl: 0, bl: 0 }, failed: [] };
  try {
    await page.goto('https://www.bilibili.com', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await sleep(3000);

    const cookies = await ctx.cookies('https://www.bilibili.com');
    const jct = cookies.find(c => c.name === 'bili_jct');
    if (!jct || !jct.value) {
      console.error('!! 未检测到 bili_jct，无法操作分组，中止。请在打开的浏览器里确认已登录。');
      await ctx.close(); process.exit(2);
    }
    console.log(`>>> 登录态 ✓ (bili_jct 就绪)\n`);

    /* 获取现有分组 */
    let tags = [];
    const r0 = await ctx.request.get('https://api.bilibili.com/x/relation/tags');
    const j0 = await r0.json().catch(() => ({}));
    if (j0.code === 0) tags = j0.data || [];

    /* 创建或复用分组 */
    const ensureTag = async (name) => {
      let t = tags.find(t => t.name === name);
      if (t) { console.log(`  复用分组「${name}」tagid=${t.tagid}`); return t.tagid; }
      const r = await ctx.request.post('https://api.bilibili.com/x/relation/tag/create', {
        headers: { Referer: 'https://space.bilibili.com/', Origin: 'https://space.bilibili.com' },
        form: { tag: name, csrf: jct.value },
      });
      const j = await r.json().catch(() => ({}));
      if (j.code !== 0) throw new Error(`创建分组「${name}」失败: code=${j.code} ${j.message || ''}`);
      const r2 = await ctx.request.get('https://api.bilibili.com/x/relation/tags');
      const j2 = await r2.json().catch(() => ({}));
      tags = (j2.data || tags);
      t = tags.find(t => t.name === name);
      if (!t) throw new Error(`创建后未找到分组「${name}」`);
      console.log(`  已创建分组「${name}」tagid=${t.tagid}`);
      return t.tagid;
    };

    /* 批量加用户（每批≤20，串行+间隔） */
    const addUsers = async (tagid, name, mids) => {
      let ok = 0;
      for (let i = 0; i < mids.length; i += 20) {
        const chunk = mids.slice(i, i + 20);
        const r = await ctx.request.post('https://api.bilibili.com/x/relation/tags/addUsers', {
          headers: { Referer: 'https://space.bilibili.com/', Origin: 'https://space.bilibili.com' },
          form: { fids: chunk.join(','), tagids: String(tagid), csrf: jct.value },
        });
        const j = await r.json().catch(() => ({}));
        if (j.code === 0) {
          ok += chunk.length;
          console.log(`  [${name}] 批次 ${i / 20 + 1}/${Math.ceil(mids.length / 20)}: +${chunk.length} 人 (累计 ${ok}/${mids.length})`);
        } else {
          report.failed.push({ group: name, mids: chunk, code: j.code, msg: j.message || '' });
          console.log(`  [${name}] 批次 ${i / 20 + 1} 失败: code=${j.code} ${j.message || ''}`);
        }
        await sleep(jitter(900, 1800));
      }
      return ok;
    };

    report.wlTag = await ensureTag(WL_TAG);
    report.blTag = await ensureTag(BL_TAG);

    report.added.wl = await addUsers(report.wlTag, WL_TAG, wl.map(x => x.mid));
    report.added.bl = await addUsers(report.blTag, BL_TAG, bl.map(x => x.mid));

    fs.writeFileSync(RESULT, JSON.stringify(report, null, 2));
    console.log('\n' + '='.repeat(60));
    console.log(`完成: 白名单组 +${report.added.wl} 人, 黑名单组 +${report.added.bl} 人`);
    if (report.failed.length) console.log(`失败批次: ${report.failed.length} (见 follow_group_result.json)`);
  } finally {
    await ctx.close();
  }
}
main().catch(e => { console.error('出错:', e.message); process.exit(1); });

// 合并 partA + partB 的可靠命中（DANCE/COS/BEAUTY），生成 deepscan_final.json
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const load = f => JSON.parse(fs.readFileSync(path.join(ROOT, f), 'utf8'));

const a = load('deepscan_a.json');
const b = load('deepscan_b.json');

const byMid = new Map();
const add = (u, cat, src) => {
  if (byMid.has(u.mid)) {
    const e = byMid.get(u.mid);
    e.reason = e.reason + '/' + cat;
    e.src = e.src + '+' + src;
  } else {
    byMid.set(u.mid, { mid: u.mid, uname: u.uname, sign: u.sign || '', reason: cat, src });
  }
};

['DANCE', 'COS', 'BEAUTY'].forEach(c => a[c].forEach(u => add(u, c, '签名')));
['DANCE', 'COS', 'BEAUTY'].forEach(c => b[c].forEach(u => add(u, c, '投稿')));

const final = [...byMid.values()];
fs.writeFileSync(path.join(ROOT, 'deepscan_final.json'), JSON.stringify(final, null, 2));

console.log('合并后总计:', final.length);
console.log('仅签名命中:', final.filter(x => x.src === '签名').length);
console.log('仅投稿命中:', final.filter(x => x.src === '投稿').length);
console.log('双来源命中:', final.filter(x => x.src.includes('+')).length);

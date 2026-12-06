/* Which inputs tell evolved foragers that a habitat is rich? (MVT cue, cycle 51)

     node tools/analyze_habitat_inputs.js runs/habitat-inputs [--poor 0.6] [--rich 1.6] [--tag clamp]

   Reads tools/habitat-inputs.js output. For each seed, the same animals (same uid, same network)
   were recorded feeding in a poor and a rich habitat. For each animal, its own network is run on
   its own recorded inputs and scored "leave" (throttle above 0.55, or head up: the cycle 41
   definition). The habitat gap is mean leave in rich minus poor, averaged over animals.
   Attribution: swap one group of inputs at a time between habitats, within the same animal (each
   rich sample takes that group's values from one of the animal's own poor samples, and vice versa).
   A group's contribution is the average of
     leave(rich) - leave(rich with the group from poor)   and   leave(poor with the group from rich) - leave(poor).
   Groups that carry the habitat signal remove the gap when swapped; groups that don't, change nothing.
   Reported per species as the mean over seeds with a 95% t-interval across seeds. */
const fs = require('fs'), path = require('path');
const dir = process.argv[2] || 'runs/habitat-inputs';
const opt = { poor:'0.6', rich:'1.6', tag:'' };
const v = process.argv.slice(3); for(let i=0;i<v.length;i+=2) opt[v[i].replace(/^--/,'')] = v[i+1];

const GROUPS = {
  'food direction': ['food ↺','food ↑'], 'food pull': ['food pull'], 'food here': ['food here'],
  'kin': ['kin ↺','kin ↑','kin near'], 'crowding': ['crowding'], 'energy': ['energy'],
  'age + can breed': ['age','can breed'], 'memory': ['memory 1','memory 2']
};
const SPECIES = ['agouti','howler','capybara','tapir'];
const T = [12.71,4.30,3.18,2.78,2.57,2.45,2.36,2.31,2.26,2.23];

function forward(w, x, NI, NH, NO){
  const hid = new Array(NH), out = new Array(NO), W1 = (NI+1)*NH;
  for(let h=0;h<NH;h++){ const r = h*(NI+1); let s = w[r+NI]; for(let i=0;i<NI;i++) s += w[r+i]*x[i]; hid[h] = Math.tanh(s); }
  for(let o=0;o<NO;o++){ const r = W1 + o*(NH+1); let s = w[r+NH]; for(let h=0;h<NH;h++) s += w[r+h]*hid[h]; out[o] = Math.tanh(s); }
  return out;
}
function rng(seed){ let s = seed >>> 0; return () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ t >>> 15, t | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0)/4294967296; }; }
const mean = a => a.reduce((s, x) => s + x, 0)/a.length;
function ci(a){ const m = mean(a); if(a.length < 2) return { m, lo:null, hi:null, n:a.length };
  const sd = Math.sqrt(a.reduce((s, x) => s + (x - m)*(x - m), 0)/(a.length - 1)), t = T[a.length - 2] || 2, e = t*sd/Math.sqrt(a.length);
  return { m, lo:m - e, hi:m + e, n:a.length }; }

const sfx = (opt.tag ? '-' + opt.tag : '') + '.json', fileRe = new RegExp('^s\\d+-g[\\d.]+' + sfx.replace(/[.-]/g, '\\$&') + '$');
const files = fs.readdirSync(dir).filter(f => fileRe.test(f));
const seeds = [...new Set(files.map(f => +/^s(\d+)/.exec(f)[1]))].sort();
const perSeed = {};   // sid -> [{seed, gap, contrib:{g:x}, inputs:{name:[poorMean, richMean]}, n}]
let checks = [];
seeds.forEach(seed => {
  const fp = path.join(dir, 's' + seed + '-g' + opt.poor + sfx), fr = path.join(dir, 's' + seed + '-g' + opt.rich + sfx);
  if(!fs.existsSync(fp) || !fs.existsSync(fr)) return;
  const P = JSON.parse(fs.readFileSync(fp, 'utf8')), R = JSON.parse(fs.readFileSync(fr, 'utf8'));
  const IN = P.meta.inputs, NI = IN.length, NH = P.meta.NH, NO = P.meta.NO, thr = P.meta.outputs.indexOf('throttle'), hd = P.meta.outputs.indexOf('head down');
  checks.push('seed ' + seed + ': switch fingerprints ' + P.meta.switchFp + ' / ' + R.meta.switchFp + (P.meta.switchFp === R.meta.switchFp ? ' (same history)' : ' (DIFFERENT: pairing invalid)') +
              ', mean foliage ' + P.meta.meanFoliage + ' vs ' + R.meta.meanFoliage);
  const leave = (w, x) => { const o = forward(w, x, NI, NH, NO); return (o[thr]+1)*0.5 > 0.55 || o[hd] <= 0 ? 1 : 0; };
  const byUid = (D) => { const o = {}; D.samples.forEach(s => { (o[s[0]] = o[s[0]] || { sid:s[1], xs:[] }).xs.push(s.slice(3)); }); return o; };
  const bp = byUid(P), br = byUid(R);
  let mismatch = 0;
  SPECIES.forEach(sid => {
    const uids = Object.keys(bp).filter(u => br[u] && bp[u].sid === sid);
    if(uids.length < 20) return;
    const rand = rng(seed*31 + sid.length);
    const gaps = [], contrib = {}; Object.keys(GROUPS).forEach(g => { contrib[g] = []; });
    const inMean = IN.map(() => [0, 0]); let np = 0, nr = 0;
    uids.forEach(u => {
      const w = P.weights[u];
      if(JSON.stringify(w) !== JSON.stringify(R.weights[u])){ mismatch++; return; }
      const xp = bp[u].xs, xr = br[u].xs;
      xp.forEach(x => { x.forEach((val, i) => { inMean[i][0] += val; }); np++; });
      xr.forEach(x => { x.forEach((val, i) => { inMean[i][1] += val; }); nr++; });
      const lp = mean(xp.map(x => leave(w, x))), lr = mean(xr.map(x => leave(w, x)));
      gaps.push(lr - lp);
      Object.keys(GROUPS).forEach(g => {
        const idx = GROUPS[g].map(n => IN.indexOf(n));
        const swap = (x, from) => { const y = x.slice(); idx.forEach(i => { y[i] = from[i]; }); return y; };
        const drop = lr - mean(xr.map(x => leave(w, swap(x, xp[Math.floor(rand()*xp.length)]))));
        const add = mean(xp.map(x => leave(w, swap(x, xr[Math.floor(rand()*xr.length)])))) - lp;
        contrib[g].push((drop + add)/2);
      });
    });
    const pp = (P.patches || {})[sid], pr = (R.patches || {})[sid], enough = pp && pr && pp.quit >= 20 && pr.quit >= 20;
    const row = { seed, n:gaps.length, gap:mean(gaps), contrib:{}, inputs:{},
                  gud:enough ? pr.gud - pp.gud : null, onFood:enough ? pr.onFood - pp.onFood : null };
    Object.keys(contrib).forEach(g => { row.contrib[g] = mean(contrib[g]); });
    IN.forEach((n, i) => { row.inputs[n] = [inMean[i][0]/np, inMean[i][1]/nr]; });
    (perSeed[sid] = perSeed[sid] || []).push(row);
  });
  if(mismatch) checks.push('seed ' + seed + ': ' + mismatch + ' uids with different weights in the two runs (skipped)');
});

const f3 = x => x == null ? '—' : (x >= 0 ? '+' : '') + x.toFixed(3);
const ciTxt = c => f3(c.m) + (c.lo != null ? ' (' + f3(c.lo) + ' to ' + f3(c.hi) + ')' : '');
const lines = [];
lines.push('Habitat cue attribution: growth ' + opt.poor + ' (poor) vs ' + opt.rich + ' (rich), same animals, ' + dir);
checks.forEach(c => lines.push('  ' + c));
SPECIES.forEach(sid => {
  const rows = perSeed[sid]; if(!rows) return;
  lines.push('');
  lines.push(sid + ': ' + rows.length + ' seeds, ' + rows.map(r => r.n).join('/') + ' paired animals');
  const gap = ci(rows.map(r => r.gap));
  lines.push('  leave on food, rich − poor: ' + ciTxt(gap) + ', ' + rows.filter(r => r.gap > 0).length + '/' + rows.length + ' seeds positive');
  [['quit-GUD', 'gud'], ['share of quits on food', 'onFood']].forEach(([lab, k]) => {
    const xs = rows.map(r => r[k]).filter(x => x != null);
    if(xs.length) lines.push('  behaviour, rich − poor ' + lab + ': ' + ciTxt(ci(xs)) + ', ' + xs.filter(x => x > 0).length + '/' + xs.length + ' seeds positive (≥ 20 quits in each habitat)');
  });
  lines.push('  contribution of each input group (swap between habitats, same animal):');
  const gs = Object.keys(GROUPS).map(g => ({ g, c:ci(rows.map(r => r.contrib[g])), pos:rows.filter(r => r.contrib[g] > 0).length }))
    .sort((p, q) => Math.abs(q.c.m) - Math.abs(p.c.m));
  gs.forEach(o => lines.push('    ' + o.g.padEnd(16) + ciTxt(o.c).padEnd(30) + ' ' + o.pos + '/' + rows.length + ' seeds positive' +
    (gap.m ? '   (' + Math.round(o.c.m/gap.m*100) + '% of gap)' : '')));
  lines.push('    sum of groups   ' + f3(mean(rows.map(r => Object.values(r.contrib).reduce((s, x) => s + x, 0)))));
  lines.push('  mean inputs while feeding, poor → rich (mean over seeds):');
  Object.keys(rows[0].inputs).forEach(n => {
    const pm = mean(rows.map(r => r.inputs[n][0])), rm = mean(rows.map(r => r.inputs[n][1]));
    if(Math.abs(pm) + Math.abs(rm) > 1e-6) lines.push('    ' + n.padEnd(12) + pm.toFixed(3) + ' → ' + rm.toFixed(3));
  });
});
const txt = lines.join('\n');
console.log(txt);
fs.writeFileSync(path.join(dir, 'attribution' + (opt.tag ? '-' + opt.tag : '') + '.txt'), txt + '\n');

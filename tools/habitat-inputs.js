/* Record what evolved herbivores sense while feeding, after a habitat switch (MVT cue follow-up).

     node tools/habitat-inputs.js --seed 1000 --to 1.6 [--evolve 1800] [--window 180] [--every 2] [--set '{"pullClamp":0.5}' --tag clamp] [--out runs/habitat-inputs]

   The cycle 33 transplant design in Brains mode: trait costs, caps x1.6, predators off, evolve at
   growth 1.0 for --evolve sim-s; then growth switches to --to, the standing food is rescaled to
   that level's equilibrium, and mutation stops. Two runs with the same seed and different --to
   share their whole history up to the switch, so every animal alive at the switch exists in both,
   with the same network: a matched pair of the same brain in a poor and a rich habitat.
   From 60 s after the switch for --window sim-s, every --every sim-s, the tool records the inputs of
   every brain herbivore that is feeding (head down on grazeable food, >= 0.15) and was alive at the
   switch. --set applies extra params at the switch (e.g. cycle 43's pullClamp), named by --tag in the file name.
   The patch log runs over the same window, so each file also holds the behaviour: quit-GUD and the share of quits
   made on grazeable food, per species. Writes <out>/s<seed>-g<to>[-<tag>].json:
   { meta, patches:{sid:{quit, gud, onFood}}, weights:{uid:[...]}, samples:[[uid, sid, t, ...inputs]] }.
   tools/analyze_habitat_inputs.js pairs the two habitats and asks which inputs carry the difference. */
const path = require('path');
const fs = require('fs');
const { chromium } = require('playwright');

const a = { seed:1000, to:1.6, evolve:1800, window:180, every:2, set:'{}', tag:'', out:'runs/habitat-inputs' };
const v = process.argv.slice(2);
for(let i=0;i<v.length;i+=2) a[v[i].replace(/^--/,'')] = isNaN(+v[i+1]) ? v[i+1] : +v[i+1];
const EQ = { 0.6:0.356, 1:0.437, 1.6:0.555 };   // cycle 32 equilibrium mean foliage per growth level

(async () => {
  fs.mkdirSync(a.out, { recursive:true });
  const b = await chromium.launch(); const p = await b.newPage(); const errs = [];
  p.on('pageerror', e => errs.push(String(e)));
  const three = path.join(__dirname, '..', 'runs', '.cache', 'three.min.js');
  await p.route(/three\.min\.js/, r => r.fulfill({ status:200, contentType:'text/javascript', body:fs.existsSync(three) ? fs.readFileSync(three, 'utf8') : '' }));
  await p.goto('file://' + path.resolve(__dirname, '..', 'index.html'));
  await p.waitForFunction(() => window.Vivarium);
  const res = await p.evaluate(async o => {
    const V = Vivarium, H = Ludus.brain.herbivore, I = H.I, DT = 1/30;
    const HERBS = ['agouti','howler','capybara','tapir'];
    V.setPaused(true); V.traitCosts(true); V.params.capScale = 1.6; V.params.predators = false; V.params.growth = 1.0;
    V.reset(o.seed); V.brainMode('brains');
    const run = async secs => { for(let t=0; t<secs; t+=10){ for(let i=0;i<Math.round(10/DT);i++) V.step(DT); await new Promise(r => setTimeout(r, 0)); } };
    await run(o.evolve);
    let h = 2166136261 >>> 0; const mix = x => { h ^= x; h = Math.imul(h, 16777619) >>> 0; };
    const atSwitch = {}, weights = {};
    V.animals().forEach(an => { if(an.dead) return; mix(an.uid); mix(Math.round(an.x*1000)); mix(Math.round(an.y*1000)); mix(Math.round(an.energy*1000));
      if(HERBS.indexOf(an.sid) >= 0 && an.genome.brain){ atSwitch[an.uid] = 1; weights[an.uid] = Array.from(an.genome.brain, w => +w.toFixed(6)); } });
    const switchFp = h.toString(16);
    V.params.growth = o.to; V.params.foliageTo = o.eq; V.params.mutationRate = 0; Object.assign(V.params, o.set);
    await run(60);
    V.patchLog(true);
    const samples = [], foliage = [];
    for(let t=0; t<o.window; t+=o.every){
      for(let i=0;i<Math.round(o.every/DT);i++) V.step(DT);
      const now = +V.stats().t.toFixed(1);
      foliage.push(V.stats().foliage);
      V.animals().forEach(an => {
        if(an.dead || !atSwitch[an.uid] || !an.bIn || !an.headDown || an.bIn[I.fHere] < 0.15) return;
        samples.push([an.uid, an.sid, now].concat(Array.from(an.bIn, x => +x.toFixed(4))));
      });
      await new Promise(r => setTimeout(r, 0));
    }
    const pl = V.patchLog(), patches = {};
    HERBS.forEach(sid => { const c = pl.by[sid + ':brain']; if(c && c.quit) patches[sid] = { quit:c.quit, gud:+(c.gud/c.quit).toFixed(4), onFood:+(c.onFood/c.quit).toFixed(4) }; });
    const used = {}; samples.forEach(s => { used[s[0]] = 1; });
    Object.keys(weights).forEach(u => { if(!used[u]) delete weights[u]; });
    return { patches, meta:{ seed:o.seed, to:o.to, set:o.set, evolve:o.evolve, window:o.window, every:o.every, switchFp, inputs:H.IN, NH:H.NH, NO:H.NO, outputs:H.OUT,
                    meanFoliage:+(foliage.reduce((s, x) => s + x, 0)/foliage.length).toFixed(4), manifest:V.manifest ? V.manifest() : null },
             weights, samples };
  }, { seed:a.seed, to:a.to, evolve:a.evolve, window:a.window, every:a.every, eq:EQ[a.to], set:JSON.parse(a.set) });
  const f = path.join(a.out, 's' + a.seed + '-g' + a.to + (a.tag ? '-' + a.tag : '') + '.json');
  fs.writeFileSync(f, JSON.stringify(res));
  console.log(f, 'switch fingerprint', res.meta.switchFp, 'samples', res.samples.length, 'animals', Object.keys(res.weights).length,
              'mean foliage', res.meta.meanFoliage, 'patches', JSON.stringify(res.patches), 'page errors', errs.length ? errs.join(' | ') : 'none');
  await b.close();
})();

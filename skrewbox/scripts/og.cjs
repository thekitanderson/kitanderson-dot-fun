// Regenerates public/og.jpg from the live shader. Run: npm run build && npx vite preview --port 4173, then: node scripts/og.cjs (needs playwright).
const { chromium } = require('playwright'); const path = require('path');
(async () => {
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
  const p = await b.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
  await p.goto('http://localhost:4173'); await p.waitForFunction(() => window.__skrew);
  await p.evaluate(() => document.fonts.ready);
  // play the demo so the liquid reacts to real bass, screwed so it's thick
  await p.evaluate(() => { window.__skrew.A.setFx('master', 0); window.__skrew.A.screwPreset(0, 0.75); });
  await p.addStyleTag({ content: `
    #app,#strobe{display:none!important} body.film #grain{opacity:.16}
    #og{position:fixed;inset:0;z-index:5;padding:64px 72px;display:flex;flex-direction:column;justify-content:space-between;
        background:linear-gradient(90deg,rgba(11,7,16,.72) 0%,rgba(11,7,16,.3) 50%,rgba(11,7,16,0) 80%)}
    #og svg{width:1010px;height:auto;overflow:visible;display:block;margin-left:-8px}
    #og .tag{font:800 52px/1.1 Archivo,sans-serif;color:#f3e9d2;letter-spacing:-.01em;text-shadow:0 2px 18px #000;max-width:960px}
    #og .tag em{font-style:normal;color:#ff7a00}
    #og .url{font:700 26px JetBrains Mono,monospace;color:#00e0c6;text-shadow:0 2px 10px #000}
    #og .by{font:800 30px Archivo,sans-serif;color:#f3e9d2}` });
  await p.evaluate(() => {
    const t = document.querySelector('.title svg').cloneNode(true);
    t.querySelector('#tg').id = 'og-tg'; t.querySelector('#melt').id = 'og-melt'; t.querySelector('#melt-turb').id = 'og-turb';
    const tx = t.querySelector('text'); tx.setAttribute('fill', 'url(#og-tg)'); tx.setAttribute('filter', 'url(#og-melt)'); tx.setAttribute('stroke-width', '4');
    const d = document.createElement('div'); d.id = 'og';
    d.innerHTML = '<div></div><div class="tag">Chop &amp; screw any track<br>in your browser. <em>Fuck fast. Go lean.</em></div><div class="url"><span class="by">by Kit Anderson</span> · kitanderson.fun</div>';
    d.firstChild.appendChild(t); document.body.appendChild(d);
  });
  for (const [i, wait] of [[1, 6500]]) {
    await p.waitForTimeout(wait);
    await p.screenshot({ path: path.join(__dirname, '..', 'public', 'og.jpg'), type: 'jpeg', quality: 86 });
  }
  await b.close();
})();

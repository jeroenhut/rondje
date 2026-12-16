/* Hardloper en fietser op de weg in de kop: benen, armen, trappers en wielen bewegen echt mee. */
(function () {
  const road = document.querySelector('.road');
  if (!road) return;
  const NS = 'http://www.w3.org/2000/svg';
  const el = (tag, attrs, parent) => { const e = document.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); parent.appendChild(e); return e; };
  const pt = (x, y, len, a) => [x + len * Math.sin(a), y + len * Math.cos(a)]; // hoek vanaf loodrecht omlaag, positief = naar voren
  const f = (n) => n.toFixed(2);
  const line = (...p) => 'M' + p.map((q) => f(q[0]) + ' ' + f(q[1])).join('L');
  const rad = (d) => d * Math.PI / 180;

  // Hardloper (kijkt naar rechts)
  const rs = road.querySelector('.runner svg');
  rs.setAttribute('viewBox', '0 0 24 26'); rs.innerHTML = '';
  const rLegB = el('path', {}, rs), rArmB = el('path', {}, rs), rBody = el('path', {}, rs), rLegF = el('path', {}, rs), rArmF = el('path', {}, rs);
  const rHead = el('circle', { r: 2.3, style: 'fill:currentColor' }, rs);
  rLegB.style.opacity = rArmB.style.opacity = '.6';
  function runner(t) {
    const ph = t * 2 * Math.PI * 1.5, bob = -0.7 * Math.abs(Math.cos(ph));
    const hip = [11, 14.2 + bob], sh = [13, 7.6 + bob];
    const leg = (p) => {
      const thigh = rad(32 * Math.sin(p) + 4);
      // knie het meest gebogen terwijl het been naar voren zwaait (dij beweegt naar voren: cos > 0); daarna strekt hij en duwt hij af naar achteren
      const bend = rad(12 + 85 * Math.max(0, Math.cos(p + 0.35)) ** 1.5);
      const knee = pt(hip[0], hip[1], 5.4, thigh), foot = pt(knee[0], knee[1], 5.4, thigh - bend);
      return line(hip, knee, foot);
    };
    const arm = (p) => {
      const up = rad(-40 * Math.sin(p) + 5), elbow = pt(sh[0], sh[1], 3.6, up), hand = pt(elbow[0], elbow[1], 3.4, up + rad(95));
      return line(sh, elbow, hand);
    };
    rLegF.setAttribute('d', leg(ph)); rLegB.setAttribute('d', leg(ph + Math.PI));
    rArmF.setAttribute('d', arm(ph)); rArmB.setAttribute('d', arm(ph + Math.PI));
    rBody.setAttribute('d', line(hip, sh));
    rHead.setAttribute('cx', 14.2); rHead.setAttribute('cy', 4.2 + bob);
  }

  // Fietser (racefiets, kijkt naar rechts)
  const bs = road.querySelector('.biker svg');
  bs.setAttribute('viewBox', '0 0 34 27'); bs.innerHTML = '';
  const RH = [7, 21], FH = [27, 21], BB = [16, 21], SEAT = [13.5, 12], HEAD = [24.5, 12];
  const wheel = (c) => { el('circle', { cx: c[0], cy: c[1], r: 5.2 }, bs); const g = el('g', {}, bs); for (let k = 0; k < 3; k++) el('path', { d: 'M0 -5L0 5', transform: 'rotate(' + k * 60 + ')', 'stroke-width': 0.8 }, g); return g; };
  const wR = wheel(RH), wF = wheel(FH);
  const bLegB = el('path', {}, bs); bLegB.style.opacity = '.6';
  el('path', { d: line(RH, BB, SEAT, RH) + line(SEAT, HEAD, BB) + line(HEAD, FH) + 'M12 11L15.5 11M24.5 12L25 9.5L27.5 9.5L28 11.5' }, bs);
  const crank = el('path', {}, bs), bLegF = el('path', {}, bs);
  const hip = [13.5, 10.6], shoulder = [21.5, 6], hands = [27.2, 10];
  el('path', { d: line(hip, shoulder, hands) }, bs);
  el('circle', { cx: 23.6, cy: 3.6, r: 2.2, style: 'fill:currentColor' }, bs);
  function legTo(p) {
    const L = 6.9, dx = p[0] - hip[0], dy = p[1] - hip[1], d = Math.min(Math.hypot(dx, dy), 2 * L - 0.01);
    const a = Math.atan2(dy, dx), b = Math.acos(d / (2 * L)), k = a - b; // knie naar voren/boven
    return line(hip, [hip[0] + L * Math.cos(k), hip[1] + L * Math.sin(k)], p);
  }
  function biker(t) {
    const a = t * 2 * Math.PI * 1.3, c = 2.6;
    const p1 = [BB[0] + c * Math.cos(a), BB[1] + c * Math.sin(a)], p2 = [BB[0] - c * Math.cos(a), BB[1] - c * Math.sin(a)];
    crank.setAttribute('d', line(p1, p2));
    bLegF.setAttribute('d', legTo(p1)); bLegB.setAttribute('d', legTo(p2));
    const w = (a * 180 / Math.PI * 1.9) % 360;
    wR.setAttribute('transform', 'translate(' + RH + ') rotate(' + f(w) + ')');
    wF.setAttribute('transform', 'translate(' + FH + ') rotate(' + f(w) + ')');
  }

  const still = matchMedia('(prefers-reduced-motion: reduce)');
  function frame(ms) { const t = ms / 1000; runner(t); biker(t); if (!still.matches) requestAnimationFrame(frame); }
  frame(300);
  if (!still.matches) requestAnimationFrame(frame);
})();

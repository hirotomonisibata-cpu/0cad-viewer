const font = '"Yu Gothic UI","Meiryo UI",system-ui,sans-serif';

function paintSky(ctx, w, h, dusk, accent) {
  const sky = ctx.createLinearGradient(0, 0, 0, h);
  const colors = dusk
    ? ['#070b19', '#202039', '#654858', '#de8654', '#ffcb89', '#241e32', '#080b17']
    : ['#050c1b', '#0b2345', '#245987', '#629fcb', '#c9eeff', '#21466c', '#060e1c'];
  [0, .32, .58, .74, .81, .88, 1].forEach((stop, i) => sky.addColorStop(stop, colors[i]));
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, h);

  // 横長の光を重ね、雲の縁を空に溶け込ませる。
  function haze(x, y, rx, ry, color) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(rx, ry);
    const glow = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    glow.addColorStop(0, color);
    glow.addColorStop(1, color.slice(0, 7) + '00');
    ctx.fillStyle = glow;
    ctx.fillRect(-1, -1, 2, 2);
    ctx.restore();
  }
  haze(w * .92, h * .76, w * .8, h * .48, dusk ? '#ffc07899' : '#a4eaff99');
  const count = Math.ceil(w / (h * .14));
  for (let i = 0; i <= count; i++) {
    const x = w * i / count;
    const y = h * (.815 + .009 * Math.sin(i * 2.3) + .006 * Math.cos(i));
    haze(x, y, h * .24, h * .04, dusk ? '#ffcd8bda' : '#e3f7ffda');
    haze(x, y + h * .045, h * .26, h * .05, dusk ? '#261f39dd' : '#16365bdd');
  }
  const shade = ctx.createLinearGradient(0, h * .81, 0, h);
  shade.addColorStop(0, '#060c1900');
  shade.addColorStop(1, '#060c19');
  ctx.fillStyle = shade;
  ctx.fillRect(0, h * .81, w, h * .19);

  const margin = Math.min(w, h) * .075;
  const size = Math.min(64, Math.min(w, h) * .135);
  ctx.fillStyle = '#f5faff';
  ctx.font = '300 ' + size + 'px ' + font;
  ctx.letterSpacing = size * .13 + 'px';
  ctx.fillText('0CAD', margin, margin + size);
  ctx.fillStyle = accent;
  ctx.fillRect(margin, margin + size * 1.24, size * 1.6, 1.5);
  ctx.font = '600 ' + size * .24 + 'px ' + font;
  ctx.letterSpacing = size * .08 + 'px';
  ctx.fillText('VIEWER', margin, margin + size * 1.68);
}

function drawFlight(ctx, w, h, dusk, time) {
  const unit = Math.min(w, h);
  const tracks = dusk ? [[6000, 2100, .43, .72], [6200, 5100, .32, .685]]
    : [[5800, 2000, .42, .75], [6000, 4000, .42, .67], [6200, 0, .42, .83]];
  const edge = [[3, 1.5], [-4, 7], [-6, 7], [-5, 2], [-9, 4], [-9, 1]];
  const span = w + unit * .14;
  const scale = unit / 360;
  const end = 1.18;
  for (const [period, offset, climb, altitude] of tracks) {
    const phase = (time + offset) / period;
    const cycle = Math.floor(phase);
    const u = phase - cycle;
    const t = end * u;
    const x = span * t - unit * .14;
    const base = h * altitude;
    const rise = h * climb;
    const y = base - rise * t * t;
    const angle = Math.atan2(-2 * rise * t, span);
    // 画面外で折り返す代わりに、前周期の雲を同じ形で引き継ぐ。
    if (cycle > 0) drawTrail(end, u * period);
    drawTrail(t, 0);
    if (x < -11 * scale || x > w + 11 * scale) continue;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.scale(scale, scale * (dusk ? .8 : 1));
    ctx.fillStyle = dusk ? '#151c31' : '#233f60';
    ctx.beginPath();
    ctx.moveTo(11, 0);
    for (const side of [-1, 1]) {
      if (side === 1) edge.reverse();
      for (const [px, py] of edge) ctx.lineTo(px, side * py);
    }
    edge.reverse();
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = dusk ? '#ffd497' : '#e3f6ff';
    ctx.lineWidth = .7;
    ctx.beginPath();
    ctx.moveTo(11, 0);
    ctx.lineTo(3, 1.5);
    ctx.lineTo(-4, 7);
    ctx.stroke();
    ctx.restore();

    function drawTrail(t, age) {
      if (!t || age >= 2200) return;
      const fade = age / 2200;
      const opacityFactor = 1 - fade * fade * (3 - 2 * fade);
      const x = span * t - unit * .14;
      const y = base - rise * t * t;
      const trail = ctx.createLinearGradient(-unit * .14, base, x, y);
      trail.addColorStop(0, dusk ? '#ffad6766' : '#d9f2ff66');
      trail.addColorStop(.7, dusk ? '#ffc17d' : '#f1faff');
      trail.addColorStop(1, '#fff8ee');
      ctx.fillStyle = trail;
      // 二次曲線の接線に機首を合わせ、後方ほど雲を太くする。
      for (const [width, opacity] of [[20, .09], [12, .17], [6, .35], [2.5, 1]]) {
        const spread = width * scale * (1 + fade);
        ctx.globalAlpha = opacity * opacityFactor;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.quadraticCurveTo(x - span * t / 2, base - spread * .4, -unit * .14, base - spread);
        ctx.lineTo(-unit * .14, base + spread);
        ctx.quadraticCurveTo(x - span * t / 2, base + spread * .4, x, y);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }
  }
}

export function startSplash(variant) {
  const dusk = (variant ?? (Math.random() < .5 ? 'dusk' : 'blue')) === 'dusk';
  const accent = dusk ? '#fdba74' : '#7dd3fc';
  const canvas = document.createElement('canvas');
  canvas.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;z-index:1000;transition:opacity 300ms';
  document.body.append(canvas);
  const ctx = canvas.getContext('2d');
  const background = document.createElement('canvas');
  const sky = background.getContext('2d');
  let w, h, frame, last;
  let elapsed = 0;
  let progress = 0;
  let status = '起動しています';
  let finished = false;

  function render() {
    ctx.drawImage(background, 0, 0, w, h);
    drawFlight(ctx, w, h, dusk, elapsed);
    const margin = Math.min(w, h) * .075;
    const length = w - margin * 2;
    const y = h - margin;
    ctx.font = '14px ' + font;
    ctx.fillStyle = '#f5faff';
    ctx.fillText(status, margin, y - 14, length - 54);
    ctx.textAlign = 'right';
    ctx.fillText(Math.round(progress * 100) + '%', w - margin, y - 14);
    ctx.textAlign = 'left';
    ctx.fillStyle = '#ffffff38';
    ctx.fillRect(margin, y, length, 2);
    ctx.fillStyle = accent;
    ctx.fillRect(margin, y, length * progress, 2);
  }

  function resize() {
    w = canvas.clientWidth;
    h = canvas.clientHeight;
    if (!w || !h) return;
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = background.width = Math.ceil(w * ratio);
    canvas.height = background.height = Math.ceil(h * ratio);
    ctx.scale(ratio, ratio);
    sky.scale(ratio, ratio);
    paintSky(sky, w, h, dusk, accent);
    render();
  }

  function animate(now) {
    if (last !== undefined) elapsed += now - last;
    last = now;
    render();
    frame = requestAnimationFrame(animate);
  }

  function visibility() {
    cancelAnimationFrame(frame);
    last = undefined;
    if (!document.hidden) frame = requestAnimationFrame(animate);
  }

  window.addEventListener('resize', resize);
  document.addEventListener('visibilitychange', visibility);
  resize();
  visibility();
  return {
    setProgress(p, text) {
      if (finished) return;
      progress = Math.max(0, Math.min(1, p));
      status = text;
    },
    finish() {
      if (finished) return;
      finished = true;
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', resize);
      document.removeEventListener('visibilitychange', visibility);
      render();
      canvas.style.opacity = '0';
      setTimeout(() => canvas.remove(), 300);
    }
  };
}

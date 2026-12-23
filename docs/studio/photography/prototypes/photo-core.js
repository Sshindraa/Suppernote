/* photo-core.js — mesure, correction classique et recadrage, entièrement sur l'appareil.
 * Prototype d'étude (lot E). Aucun réseau, aucun modèle, aucune invention de pixels :
 * chaque pixel de sortie est calculé à partir du pixel d'entrée et de ses voisins.
 * Seuils à étalonner sur de vraies photos de restaurants.
 */
const PhotoCore = (() => {
  const luma = (r, g, b) => 0.299 * r + 0.587 * g + 0.114 * b;

  function draw(img, maxSide) {
    const w = img.naturalWidth || img.width,
      h = img.naturalHeight || img.height;
    const s = Math.min(1, maxSide / Math.max(w, h));
    const c = document.createElement('canvas');
    c.width = Math.round(w * s);
    c.height = Math.round(h * s);
    c.getContext('2d', { willReadFrequently: true }).drawImage(img, 0, 0, c.width, c.height);
    return c;
  }
  const pixels = (c) => c.getContext('2d').getImageData(0, 0, c.width, c.height);

  /** Netteté : variance du laplacien, toujours mesurée sur une réduction à 512 px. */
  function sharpness(img) {
    const c = draw(img, 512),
      { data, width: w, height: h } = pixels(c);
    const g = new Float32Array(w * h);
    for (let i = 0; i < w * h; i++) g[i] = luma(data[4 * i], data[4 * i + 1], data[4 * i + 2]);
    // Maximum par tuiles : une faible profondeur de champ n'est pas un flou.
    const tiles = [];
    for (let ty = 0; ty < 4; ty++)
      for (let tx = 0; tx < 4; tx++) {
        let n = 0,
          s = 0,
          s2 = 0;
        for (let y = Math.max(1, (ty * h) >> 2); y < Math.min(h - 1, ((ty + 1) * h) >> 2); y++)
          for (let x = Math.max(1, (tx * w) >> 2); x < Math.min(w - 1, ((tx + 1) * w) >> 2); x++) {
            const i = y * w + x;
            const l = g[i - 1] + g[i + 1] + g[i - w] + g[i + w] - 4 * g[i];
            n++;
            s += l;
            s2 += l * l;
          }
        tiles.push(n ? s2 / n - (s / n) ** 2 : 0);
      }
    tiles.sort((a, b) => b - a);
    return Math.round((tiles[0] + tiles[1] + tiles[2]) / 3);
  }

  function measure(img) {
    const t0 = performance.now();
    const c = draw(img, 900),
      { data } = pixels(c);
    const n = data.length / 4,
      hist = new Uint32Array(256);
    let sum = 0,
      high = 0,
      low = 0;
    let wr = 0,
      wg = 0,
      wb = 0,
      wn = 0;
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i],
        g = data[i + 1],
        b = data[i + 2],
        y = luma(r, g, b) | 0;
      hist[y]++;
      sum += y;
      if (r > 250 && g > 250 && b > 250) high++;
      if (y < 6) low++;
      // « Blancs probables » : clairs et peu saturés (assiette, nappe).
      const max = Math.max(r, g, b),
        min = Math.min(r, g, b);
      if (y > 140 && y < 245 && (max - min) / (max || 1) < 0.18) {
        wr += r;
        wg += g;
        wb += b;
        wn++;
      }
    }
    const pct = (p) => {
      let acc = 0;
      for (let v = 0; v < 256; v++) {
        acc += hist[v];
        if (acc >= p * n) return v;
      }
      return 255;
    };
    const enoughWhite = wn > n * 0.02;
    const warmCast = enoughWhite ? (wr - wb) / wn / 255 : 0;
    const m = {
      width: img.naturalWidth || img.width,
      height: img.naturalHeight || img.height,
      meanLuma: Math.round(sum / n),
      p1: pct(0.005),
      p99: pct(0.995),
      clippedHigh: +(high / n).toFixed(3),
      clippedLow: +(low / n).toFixed(3),
      white: enoughWhite ? [wr / wn, wg / wn, wb / wn] : null,
      warmCast: +warmCast.toFixed(3),
      sharpness: sharpness(img),
    };
    m.ms = Math.round(performance.now() - t0);
    return m;
  }

  /** Diagnostic en français, sans jargon. */
  function diagnose(m) {
    const out = [];
    if (m.sharpness < 25) out.push({ code: 'floue', text: 'La photo est floue.', fixable: false });
    else if (m.sharpness < 120)
      out.push({ code: 'doute', text: 'Netteté à vérifier : regardez le détail.', fixable: false });
    if (m.clippedHigh > 0.06)
      out.push({
        code: 'reflet',
        text: 'Des zones blanches ont perdu tout détail.',
        fixable: false,
      });
    if (m.meanLuma < 70) out.push({ code: 'sombre', text: 'La scène est sombre.', fixable: true });
    if (m.warmCast > 0.06)
      out.push({ code: 'chaude', text: 'La lumière tire vers l’orange.', fixable: true });
    if (m.warmCast < -0.05)
      out.push({ code: 'froide', text: 'La lumière tire vers le bleu.', fixable: true });
    if (Math.max(m.width, m.height) < 1350)
      out.push({ code: 'petite', text: 'Image trop petite pour une publication.', fixable: false });
    return out;
  }

  /** Correction bornée et réversible : balance, exposition, netteté légère. */
  function correct(img, m = measure(img), maxSide = 1600, { ambiance = false } = {}) {
    const t0 = performance.now();
    const c = draw(img, maxSide),
      id = pixels(c),
      d = id.data;
    // Balance des blancs : l'assiette sert de référence, correction limitée à 60 % et ±10 %.
    let gr = 1,
      gg = 1,
      gb = 1;
    // Une photo d'ambiance (salle, façade, cuisine) garde sa lumière : sa chaleur est le sujet.
    if (!ambiance && m.white && Math.abs(m.warmCast) > 0.015) {
      const [r, g, b] = m.white,
        t = (r + g + b) / 3;
      const lim = (x) => Math.min(1.1, Math.max(0.9, 1 + (x - 1) * 0.6));
      gr = lim(t / r);
      gg = lim(t / g);
      gb = lim(t / b);
    }
    // Points noir et blanc prudents, puis gamma seulement si la scène est sombre.
    const lo = Math.min(m.p1, 18),
      hi = Math.max(m.p99, 232);
    const gamma =
      !ambiance && m.meanLuma < 105
        ? Math.max(0.78, Math.log(115 / 255) / Math.log(Math.max(30, m.meanLuma) / 255))
        : 1;
    const lut = [gr, gg, gb].map((gain) => {
      const t = new Uint8ClampedArray(256);
      for (let v = 0; v < 256; v++) {
        const x = Math.min(1, Math.max(0, (v * gain - lo) / (hi - lo)));
        t[v] = Math.pow(x, gamma) * 255;
      }
      return t;
    });
    for (let i = 0; i < d.length; i += 4) {
      d[i] = lut[0][d[i]];
      d[i + 1] = lut[1][d[i + 1]];
      d[i + 2] = lut[2][d[i + 2]];
    }
    // Netteté légère (masque 3x3), jamais sur une photo floue : elle ne rendrait pas le détail.
    if (m.sharpness >= 120) {
      const w = c.width,
        src = new Uint8ClampedArray(d);
      for (let y = 1; y < c.height - 1; y++)
        for (let x = 1; x < w - 1; x++)
          for (let k = 0; k < 3; k++) {
            const i = 4 * (y * w + x) + k;
            d[i] =
              src[i] +
              0.18 * (4 * src[i] - src[i - 4] - src[i + 4] - src[i - 4 * w] - src[i + 4 * w]);
          }
    }
    c.getContext('2d').putImageData(id, 0, 0);
    c.dataset.ms = Math.round(performance.now() - t0);
    c.dataset.ops = JSON.stringify({
      gains: [gr, gg, gb].map((v) => +v.toFixed(3)),
      noir: lo,
      blanc: hi,
      gamma: +gamma.toFixed(2),
    });
    return c;
  }

  /** Recadrage à un rapport donné autour d'un point focal (0-1). Renvoie aussi la surface conservée. */
  function crop(source, ratio, focus = [0.5, 0.5], outWidth = 600) {
    const w = source.naturalWidth || source.width,
      h = source.naturalHeight || source.height;
    let cw = w,
      ch = w / ratio;
    if (ch > h) {
      ch = h;
      cw = h * ratio;
    }
    const x = Math.min(w - cw, Math.max(0, focus[0] * w - cw / 2));
    const y = Math.min(h - ch, Math.max(0, focus[1] * h - ch / 2));
    const c = document.createElement('canvas');
    c.width = outWidth;
    c.height = Math.round(outWidth / ratio);
    c.getContext('2d').drawImage(source, x, y, cw, ch, 0, 0, c.width, c.height);
    c.dataset.kept = Math.round(((cw * ch) / (w * h)) * 100);
    return c;
  }

  /** Écart moyen par canal entre deux versions (0-255). Sous 4, la différence ne se voit guère. */
  function difference(a, b) {
    const x = pixels(draw(a, 128)).data,
      y = pixels(draw(b, 128)).data;
    let sum = 0;
    for (let i = 0; i < x.length; i += 4)
      sum += Math.abs(x[i] - y[i]) + Math.abs(x[i + 1] - y[i + 1]) + Math.abs(x[i + 2] - y[i + 2]);
    return +(sum / (x.length / 4) / 3).toFixed(2);
  }

  /** Une correction n'est proposée que si un défaut est mesuré. Seuils : hypothèses. */
  const needsCorrection = (m) =>
    m.meanLuma < 90 || m.warmCast > 0.04 || m.warmCast < -0.03 || m.p99 < 215;

  return { measure, diagnose, correct, crop, difference, needsCorrection };
})();
if (typeof module !== 'undefined') module.exports = PhotoCore;

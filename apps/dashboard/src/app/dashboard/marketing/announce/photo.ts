/**
 * Lecture d'une photo de plat, entièrement sur l'appareil : un conseil de prise de vue et une
 * correction de lumière réversible. Chaque pixel de sortie vient du pixel d'entrée : rien n'est
 * inventé. Seuils repris du prototype d'étude, à étalonner sur de vraies photos de restaurants.
 */

export type PhotoStats = {
  meanLuma: number;
  /** 0,5 % et 99,5 % des luminances : les points noir et blanc. */
  dark: number;
  bright: number;
  /** Part des pixels blancs sans plus aucun détail. */
  clipped: number;
  /** Teinte moyenne des zones claires et peu saturées (assiette, nappe), si elles existent. */
  white: [number, number, number] | null;
  /** Positif : la lumière tire vers l'orange ; négatif : vers le bleu. */
  cast: number;
  sharpness: number;
};

const luma = (r: number, g: number, b: number) => 0.299 * r + 0.587 * g + 0.114 * b;

/** Netteté : variance du laplacien, au plus fort de 16 tuiles (un fond flou n'est pas un défaut). */
function sharpness(data: Uint8ClampedArray, width: number, height: number) {
  const grey = new Float32Array(width * height);
  for (let i = 0; i < grey.length; i++)
    grey[i] = luma(data[4 * i], data[4 * i + 1], data[4 * i + 2]);
  const tiles: number[] = [];
  for (let ty = 0; ty < 4; ty++)
    for (let tx = 0; tx < 4; tx++) {
      let n = 0;
      let sum = 0;
      let squares = 0;
      for (
        let y = Math.max(1, (ty * height) >> 2);
        y < Math.min(height - 1, ((ty + 1) * height) >> 2);
        y++
      )
        for (
          let x = Math.max(1, (tx * width) >> 2);
          x < Math.min(width - 1, ((tx + 1) * width) >> 2);
          x++
        ) {
          const i = y * width + x;
          const l = grey[i - 1] + grey[i + 1] + grey[i - width] + grey[i + width] - 4 * grey[i];
          n++;
          sum += l;
          squares += l * l;
        }
      tiles.push(n ? squares / n - (sum / n) ** 2 : 0);
    }
  tiles.sort((a, b) => b - a);
  return (tiles[0] + tiles[1] + tiles[2]) / 3;
}

export function photoStats(data: Uint8ClampedArray, width: number, height: number): PhotoStats {
  const histogram = new Uint32Array(256);
  const total = data.length / 4;
  let sum = 0;
  let clipped = 0;
  let red = 0;
  let green = 0;
  let blue = 0;
  let whites = 0;
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const y = luma(r, g, b) | 0;
    histogram[y]++;
    sum += y;
    if (r > 250 && g > 250 && b > 250) clipped++;
    const max = Math.max(r, g, b);
    if (y > 140 && y < 245 && (max - Math.min(r, g, b)) / max < 0.18) {
      red += r;
      green += g;
      blue += b;
      whites++;
    }
  }
  const percentile = (share: number) => {
    let seen = 0;
    for (let value = 0; value < 256; value++) {
      seen += histogram[value];
      if (seen >= share * total) return value;
    }
    return 255;
  };
  const white: PhotoStats['white'] =
    whites > total * 0.02 ? [red / whites, green / whites, blue / whites] : null;
  return {
    meanLuma: sum / total,
    dark: percentile(0.005),
    bright: percentile(0.995),
    clipped: clipped / total,
    white,
    cast: white ? (white[0] - white[2]) / 255 : 0,
    sharpness: sharpness(data, width, height),
  };
}

/**
 * Éclaircit et rééquilibre `data` sur place, de façon bornée. `false` quand la photo n'en a pas
 * besoin ou que la différence ne se verrait pas.
 */
export function fixLight(data: Uint8ClampedArray, stats: PhotoStats): boolean {
  const { meanLuma, cast, white } = stats;
  if (meanLuma >= 90 && cast <= 0.04 && cast >= -0.03 && stats.bright >= 215) return false;

  // Balance des blancs : l'assiette sert de référence, à 60 % de l'écart et ±10 % au plus.
  let gains = [1, 1, 1];
  if (white && Math.abs(cast) > 0.015) {
    const grey = (white[0] + white[1] + white[2]) / 3;
    gains = white.map((channel) => Math.min(1.1, Math.max(0.9, 1 + (grey / channel - 1) * 0.6)));
  }
  const low = Math.min(stats.dark, 18);
  const high = Math.max(stats.bright, 232);
  const gamma =
    meanLuma < 105
      ? Math.max(0.78, Math.log(115 / 255) / Math.log(Math.max(30, meanLuma) / 255))
      : 1;
  const tables = gains.map((gain) => {
    const table = new Uint8ClampedArray(256);
    for (let value = 0; value < 256; value++)
      table[value] = Math.min(1, Math.max(0, (value * gain - low) / (high - low))) ** gamma * 255;
    return table;
  });
  let difference = 0;
  for (let i = 0; i < data.length; i += 4)
    for (let channel = 0; channel < 3; channel++) {
      const next = tables[channel][data[i + channel]];
      difference += Math.abs(next - data[i + channel]);
      data[i + channel] = next;
    }
  return difference / ((data.length / 4) * 3) >= 4;
}

/** Un seul conseil, le plus gênant d'abord. */
export function advice(stats: PhotoStats): string {
  if (stats.sharpness < 25)
    return 'La photo semble floue. Essuyez l’objectif, touchez le plat à l’écran, puis reprenez.';
  if (stats.clipped > 0.06)
    return 'Un reflet efface une partie de l’image. Tournez l’assiette d’un quart de tour.';
  if (stats.meanLuma < 70)
    return 'La photo est sombre. Pour la reprendre, approchez l’assiette de la fenêtre.';
  return '';
}

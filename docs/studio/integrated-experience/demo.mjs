// Photos de démonstration pour le banc, quand on n'a pas d'appareil sous la main.
import { momentNow, recognition } from './session.mjs';

export async function demoPhoto() {
  const [dish] = recognition(momentNow());
  // L'image synthétique fait 600 px : agrandie ici pour la démonstration seulement, et signalée comme telle.
  if (dish === 'tagliolini') {
    const source = await createImageBitmap(
      await (
        await fetch(new URL('photos-demo/tagliolini-synthetique.jpg', import.meta.url))
      ).blob(),
    );
    const big = Object.assign(document.createElement('canvas'), {
      width: source.width * 3,
      height: source.height * 3,
    });
    big.getContext('2d').drawImage(source, 0, 0, big.width, big.height);
    return new Promise((res) => big.toBlob(res, 'image/jpeg', 0.9));
  }
  // Un dessin, volontairement : il ne se fait pas passer pour un plat de la maison.
  const c = document.createElement('canvas');
  c.width = 2400;
  c.height = 1800;
  const x = c.getContext('2d');
  x.fillStyle = '#6d5137';
  x.fillRect(0, 0, 2400, 1800);
  x.fillStyle = '#e9e4d8';
  x.beginPath();
  x.arc(1200, 900, 720, 0, 7);
  x.fill();
  let s = 11;
  const rnd = () => (s = (s * 48271) % 2147483647) / 2147483647;
  const colours =
    dish === 'lentilles'
      ? ['#5b5a2e', '#73663a', '#8a4b2a', '#4c4a26']
      : ['#d98a2b', '#e6a83c', '#c9761f', '#5a7832'];
  for (let i = 0; i < 2600; i++) {
    x.fillStyle = colours[i % 4];
    const a = rnd() * 7,
      r = Math.sqrt(rnd()) * 520;
    x.beginPath();
    x.arc(1200 + r * Math.cos(a), 900 + r * Math.sin(a), 14 + rnd() * 20, 0, 7);
    x.fill();
  }
  x.fillStyle = '#444';
  x.font = '600 60px system-ui';
  x.textAlign = 'center';
  x.fillText('Dessin de démonstration', 1200, 1740);
  return new Promise((res) => c.toBlob(res, 'image/jpeg', 0.9));
}

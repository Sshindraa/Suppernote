/* Contrebalancement des positions. Fonction pure : même participant, même cas, même ordre.
 * Sur 6 cas, chaque variante occupe chaque position autant de fois, pour un participant ;
 * sur 6 participants, autant de fois aussi pour un même cas.
 */
const Balance = (() => {
  const THREE = [
    [0, 1, 2],
    [0, 2, 1],
    [1, 0, 2],
    [1, 2, 0],
    [2, 0, 1],
    [2, 1, 0],
  ];
  const rank = (participant, index) => {
    if (!Number.isInteger(participant) || participant < 1)
      throw new Error('numéro de participant invalide');
    return participant - 1 + index;
  };
  function order(participant, index, variants) {
    const n = rank(participant, index);
    if (variants.length === 2) return n % 2 ? [variants[1], variants[0]] : [...variants];
    if (variants.length === 3) return THREE[n % 6].map((i) => variants[i]);
    throw new Error('2 ou 3 variantes');
  }
  return { order };
})();
if (typeof module !== 'undefined') module.exports = Balance;

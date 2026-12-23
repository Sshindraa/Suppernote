/* Parcours du gérant. Tout l'état tient dans la page ; rien n'est enregistré ni envoyé. */
const depart = { gabarit: 'premier-jet', voix: null, allege: false };
const etat = {
  courant: { ...depart },
  offre: { ...DONNEES.offre },
  mot: '',
  objet: null,
  style: null,
  preference: { ordre: 'DEFAULT' },
  refus: [],
  message: '',
};
window.__etat = etat;
const $ = (s) => document.querySelector(s);
const cadre = $('#apercu');
let faits, composee;

function mesurer() {
  const d = cadre.contentDocument;
  if (!d?.body) return;
  cadre.style.height = '0px';
  cadre.style.height = d.documentElement.scrollHeight + 'px';
}
function composition() {
  const doc = new DOMParser().parseFromString(DONNEES.gabarits[etat.courant.gabarit], 'text/html');
  const r = Studio.composer(doc, {
    offre: etat.offre,
    maison: DONNEES.maison,
    ordre: etat.preference.ordre,
    voix: etat.courant.voix,
    allege: etat.courant.allege,
    mot: etat.mot,
  });
  return { doc, r };
}
function dessiner() {
  const { doc, r } = composition();
  faits = r.faits;
  composee = r.objet;
  $('#objet').textContent = etat.objet ?? r.objet;
  cadre.onload = () => {
    const d = cadre.contentDocument;
    d.__studio = doc.__studio;
    d.addEventListener('click', (e) => e.target.closest('a') && e.preventDefault());
    const ecarts = Studio.controler(d, r.objet);
    cadre.hidden = ecarts.length > 0;
    $('#bloque').hidden = ecarts.length === 0;
    $('#oui').disabled = ecarts.length > 0;
    window.__controle = ecarts;
    mesurer();
    d.fonts.ready.then(mesurer);
  };
  cadre.srcdoc = '<!DOCTYPE html>' + doc.documentElement.outerHTML;
  const ecarts = ecartsManuels(etat.mot, etat.objet);
  $('#notes').replaceChildren(
    ...[...r.notes, ...ecarts.map((e) => e.message)].map((t) =>
      Object.assign(document.createElement('p'), { className: 'ecart', textContent: t }),
    ),
  );
  $('#retour1').hidden = JSON.stringify(etat.courant) === JSON.stringify(depart);
}
const ecartsManuels = (mot, objet) => [
  ...(objet ? Studio.ecartsTexte(objet, faits, 'Votre objet') : []),
  ...(mot ? Studio.ecartsTexte(mot, faits) : []),
];

function voir(v) {
  document.querySelectorAll('[data-vue]').forEach((s) => (s.hidden = s.dataset.vue !== v));
}
function relire(message = '') {
  $('#message').textContent = message;
  voir('relire');
}

$('#corriger').onclick = () => voir('quoi');
document.querySelectorAll('[data-retour]').forEach((b) => (b.onclick = () => relire()));

// Le plat, le prix et ce qu'il couvre
$('#c-faits').onclick = () => {
  const o = etat.offre;
  $('#i-plat').value = o.plat;
  $('#i-prix').value =
    o.prixConfirme && o.prixCents != null ? String(o.prixCents / 100).replace('.', ',') : '';
  $('#i-type').value = o.type ?? '';
  $('#i-compo').value = o.composition ?? '';
  $('#i-groupe').value = o.groupeMin ?? '';
  champsType();
  voir('faits');
};
function champsType() {
  $('#l-compo').hidden = $('#i-type').value !== 'formule';
  $('#l-groupe').hidden = $('#i-type').value !== 'groupe';
}
$('#i-type').onchange = champsType;
$('#f-faits').onsubmit = (e) => {
  e.preventDefault();
  const plat = $('#i-plat').value.trim();
  if (!plat) return;
  const prix = $('#i-prix').value.trim().replace(',', '.'),
    type = $('#i-type').value || null;
  etat.offre = {
    ...etat.offre,
    plat,
    type,
    libelle: type === 'plat' ? 'Plat du jour' : type === 'formule' ? 'Formule déjeuner' : null,
    composition: type === 'formule' ? $('#i-compo').value.trim() : '',
    groupeMin: type === 'groupe' ? Number($('#i-groupe').value) || null : null,
    prixCents: prix === '' ? null : Math.round(Number(prix) * 100),
    prixConfirme: prix !== '',
  };
  dessiner();
  relire('C’est corrigé pour mardi. Le style ne change pas.');
};

// Le texte du gérant : jamais réécrit sans son geste
function montrerEcarts() {
  for (const [champ, zone, qui] of [
    ['#i-objet', '#e-objet', 'Votre objet'],
    ['#i-mot', '#e-mot', 'Votre mot'],
  ]) {
    const texte = $(champ).value,
      modifie = champ !== '#i-objet' || texte !== composee;
    $(zone).replaceChildren(
      ...(modifie ? Studio.ecartsTexte(texte, faits, qui) : []).map((e) => {
        const p = document.createElement('div');
        p.className = 'ecart';
        p.append(e.message);
        if (e.remplacement) {
          const b = Object.assign(document.createElement('button'), {
            type: 'button',
            textContent: `Remplacer par ${faits.prix}`,
          });
          b.onclick = () => {
            $(champ).value = e.remplacement;
            montrerEcarts();
          };
          p.append(b);
        }
        return p;
      }),
    );
  }
}
$('#c-mot').onclick = () => {
  $('#i-objet').value = etat.objet ?? composee;
  $('#i-mot').value = etat.mot;
  montrerEcarts();
  voir('mot');
};
$('#i-objet').oninput = $('#i-mot').oninput = montrerEcarts;
$('#f-mot').onsubmit = (e) => {
  e.preventDefault();
  const o = $('#i-objet').value;
  etat.objet = o.trim() && o !== composee ? o : null;
  etat.mot = $('#i-mot').value;
  dessiner();
  relire('Votre texte est gardé tel que vous l’avez écrit.');
};

// Ça ne nous ressemble pas : un seul écran, tout est facultatif
$('#c-style').onclick = () => {
  $('#i-refus').value = '';
  $('#i-photo').checked = false;
  voir('refus');
};
$('#f-refus').onsubmit = (e) => {
  e.preventDefault();
  const motif = $('#i-refus').value.trim(),
    photo = $('#i-photo').checked;
  const r = Studio.retoucher(etat.courant, motif, photo);
  etat.refus.push({ motif, lu: r.motif, photo });
  etat.courant = { gabarit: r.gabarit, voix: r.voix, allege: r.allege };
  dessiner();
  relire(r.message);
  $('main').scrollTop = 0;
};
$('#retour1').onclick = () => {
  etat.courant = { ...depart };
  dessiner();
  relire('Voici de nouveau la première proposition, avec vos corrections.');
};
$('#c-plat-photo').onclick = () => voir('plat-photo');

$('#oui').onclick = () => {
  $('#style').checked = JSON.stringify(etat.style) === JSON.stringify(etat.courant);
  voir('gardee');
};
$('#style').onchange = (e) => {
  etat.style = e.target.checked ? { ...etat.courant } : null;
};
addEventListener('resize', mesurer);
dessiner();

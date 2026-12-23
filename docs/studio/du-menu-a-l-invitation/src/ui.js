/* Parcours du gérant. Tout l'état tient dans la page ; rien n'est enregistré ni envoyé. Liaisons Connect simulées. */
const AUJOURDHUI = '2027-01-12';
const SERVICES = [
  { date: '2027-01-14', service: 'midi' },
  { date: '2027-01-14', service: 'soir' },
  { date: '2027-01-15', service: 'midi' },
  { date: '2027-01-19', service: 'midi' },
];
const $ = (s) => document.querySelector(s);
const el = (tag, props = {}, ...enfants) => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...enfants);
  return e;
};
const cadre = $('#apercu');
const params = new URLSearchParams(location.search);
const depart = { gabarit: 'premier-jet', voix: null, allege: false };

const etat = {
  maison: Studio.MAISONS[params.get('maison')] ? params.get('maison') : 'la-remise',
  connect: { 'la-remise': Studio.REMISE, 'le-comptoir': Studio.COMPTOIR },
  service: SERVICES[0],
  brouillons: {},
  courant: { ...depart },
  tout: false,
  gardes: {},
  message: '',
};
window.__etat = etat;
// Le brouillon de la semaine prochaine, préparé par l'équipe : il doit rester intact.
etat.brouillons['la-remise|2027-01-19|midi'] = Studio.depuisLigne(
  Studio.REMISE,
  {
    texte: 'Formule de la semaine prochaine, 21 €',
    plat: 'Formule de la semaine',
    prixCents: 2100,
    type: 'formule',
  },
  SERVICES[3],
);

const cle = (s = etat.service) => `${etat.maison}|${s.date}|${s.service}`;
const b = () => etat.brouillons[cle()] ?? null;
const poser = (x) => {
  etat.brouillons[cle()] = x;
  delete etat.gardes[cle()];
};
const connect = () => etat.connect[etat.maison];
const maison = () => Studio.MAISONS[etat.maison];
const prix = (c) => (c == null ? '' : Studio.formatPrice(c));
const jour = (s = etat.service) => Studio.formatDay(s.date, { weekday: 'long' });
const quand = (s = etat.service) => `${jour(s)} ${s.service}`;
const quandLong = (s) =>
  `${jour(s)} ${Number(s.date.slice(8))} ${s.service === 'midi' ? 'à midi' : 'au dîner'}`;
const PORTEE = { plat: 'le plat seul', formule: 'une formule', personne: 'un prix par personne' };

// Après un geste, la main suit la nouvelle vue : au clavier, la tabulation repart de ses commandes.
let geste = false;
addEventListener('click', () => (geste = true), true);
function voir(v) {
  document.querySelectorAll('[data-vue]').forEach((s) => (s.hidden = s.dataset.vue !== v));
  $('aside').scrollTop = 0;
  if (geste) $(`[data-vue="${v}"]`).focus({ preventScroll: true });
}

// --- L'aperçu, composé par le même moteur que le prototype « une invitation fidèle » -------------
function composition(offre, courant, mot) {
  const source = DONNEES.gabarits[etat.maison] ?? DONNEES.gabarits[courant.gabarit];
  const doc = new DOMParser().parseFromString(source, 'text/html');
  return {
    doc,
    r: Studio.composer(doc, {
      offre,
      maison: maison(),
      voix: courant.voix,
      allege: courant.allege,
      mot,
      contexte: { aujourdhui: AUJOURDHUI },
    }),
  };
}
function mesurer() {
  const d = cadre.contentDocument;
  if (!d?.body) return;
  cadre.style.height = '0px';
  cadre.style.height = d.documentElement.scrollHeight + 'px';
}
let faits, composee;
function dessiner() {
  const brouillon = b();
  const offre = brouillon?.offre ?? {
    ...etat.service,
    plat: `Votre plat de ${jour()}`,
    type: null,
    mention: null,
    prixCents: null,
    prixConfirme: false,
  };
  const { doc, r } = composition(offre, etat.courant, brouillon?.mot ?? '');
  faits = r.faits;
  composee = r.objet;
  $('.mail-boite').classList.toggle('attente', !brouillon);
  $('#attente').hidden = Boolean(brouillon);
  $('#objet').textContent = brouillon ? (brouillon.objet ?? r.objet) : '';
  $('#de').textContent = maison().nom;
  cadre.onload = () => {
    const d = cadre.contentDocument;
    d.__studio = doc.__studio;
    d.addEventListener('click', (e) => e.target.closest('a') && e.preventDefault());
    const ecarts = Studio.controler(d, r.objet);
    cadre.hidden = ecarts.length > 0;
    $('#bloque').hidden = ecarts.length === 0;
    window.__controle = ecarts;
    mesurer();
    d.fonts.ready.then(mesurer);
  };
  cadre.srcdoc = '<!DOCTYPE html>' + doc.documentElement.outerHTML;
}

// --- Choisir le plat -------------------------------------------------------------------------
const boutonPlat = (p, agir, avecCategorie) =>
  el(
    'button',
    { className: 'plat', type: 'button', onclick: agir },
    el(
      'span',
      {},
      p.nom,
      ...[
        avecCategorie
          ? [p.categorie, p.description].filter(Boolean).join(' · ')
          : Studio.mentionDe(p.description),
      ]
        .filter(Boolean)
        .map((t) => el('small', { textContent: t })),
    ),
    el('b', { textContent: prix(p.prixCents) }),
  );

function choisirPlat(p) {
  const ancien = b();
  const neuf = Studio.depuisPlat(connect(), p, etat.service);
  if (ancien) {
    neuf.mot = ancien.mot;
    neuf.objet = ancien.objet;
  }
  poser(neuf);
  relire();
}
const SOURCE = {
  ok: 'Depuis votre carte publiée. Un toucher confirme que vous le servez.',
  absente:
    'Votre site n’est pas encore publié : aucune carte à reprendre. Collez la ligne à annoncer.',
  masquee:
    'La carte est masquée sur votre site : elle n’est pas reprise. Collez la ligne à annoncer.',
  lien: 'Votre site renvoie vers un lien de menu. Studio ne l’ouvre pas. Collez la ligne à annoncer.',
  vide: 'Votre carte publiée est vide. Collez la ligne à annoncer.',
};
function choisir() {
  const c = Studio.cartePubliee(connect()),
    memes = new Set(c.plats.map((p) => p.nom).filter((n, i, t) => t.indexOf(n) !== i));
  $('#q-plat').textContent = `Quel plat ${quand()} ?`;
  $('#q-source').textContent = SOURCE[c.etat];
  const principaux = c.plats.filter((p) => p.categorie === 'Plats');
  const montres = etat.tout || !principaux.length ? c.plats : principaux;
  $('#q-plats').replaceChildren(
    ...montres.map((p) => boutonPlat(p, () => choisirPlat(p), etat.tout || memes.has(p.nom))),
  );
  $('#q-tout').hidden = montres.length === c.plats.length;
  $('#f-ligne').hidden = c.etat === 'ok';
  $('#q-coller').hidden = c.etat !== 'ok';
  voir('choisir');
  dessiner();
}
$('#q-tout').onclick = () => {
  etat.tout = true;
  choisir();
};
$('#q-coller').onclick = () => {
  $('#f-ligne').hidden = false;
  $('#q-coller').hidden = true;
  $('#i-ligne').focus();
};
function lu() {
  const l = Studio.lireLigne($('#i-ligne').value, etat.service);
  const repris = [
    l.plat && `Plat : ${l.plat}`,
    l.mention && `Avec : ${l.mention}`,
    l.prixCents != null &&
      l.type &&
      `Prix : ${prix(l.prixCents)}${PORTEE[l.type] ? `, ${PORTEE[l.type]}` : ''}`,
  ].filter(Boolean);
  $('#lu').replaceChildren(
    ...($('#i-ligne').value.trim()
      ? [
          ...repris.map((t) => el('p', { className: 'note', textContent: 'Repris. ' + t })),
          ...l.incertain.map((t) => el('p', { className: 'ecart', textContent: t })),
        ]
      : []),
  );
  return l;
}
$('#i-ligne').oninput = lu;
$('#f-ligne').onsubmit = (e) => {
  e.preventDefault();
  const x = Studio.depuisLigne(connect(), lu(), etat.service);
  if (!x) return;
  const ancien = b();
  if (ancien) {
    x.mot = ancien.mot;
    x.objet = ancien.objet;
  }
  poser(x);
  $('#i-ligne').value = '';
  $('#lu').replaceChildren();
  relire();
};

// --- Relire ------------------------------------------------------------------------------------
// Dit d'où vient le prix montré : recopié, corrigé ou précisé par le gérant.
function phrasePortee(x) {
  const { offre, source } = x;
  if (offre.prixCents == null) return 'Aucun prix sur cette invitation.';
  if (!offre.type)
    return `${prix(offre.prixCents)} n’est pas affiché : on ne sait pas ce que couvre ce prix.`;
  const affiche = prix(offre.prixCents) + (offre.mention ? ` · ${offre.mention}` : '');
  if (x.exception)
    return `${affiche} : corrigé par vous pour ${jour()} seulement, votre carte reste à ${prix(source.prixCents)}.`;
  if (offre.precise) return `${affiche} : ${PORTEE[offre.type]}, précisé par vous.`;
  const d =
    source.genre === 'ligne'
      ? 'de la ligne que vous avez collée'
      : Studio.encorePublie(x, connect())
        ? 'de votre carte publiée'
        : 'de votre carte quand vous l’avez choisi';
  return `Recopié ${d} : ${affiche}${offre.type === 'carte' ? '' : `, ${PORTEE[offre.type]}`}.`;
}
const action = (texte, agir, classe = '') =>
  el('button', { type: 'button', textContent: texte, onclick: agir, className: classe });
function carteEcart(x) {
  const e = Studio.ecart(x, connect());
  if (!e) return [];
  const garder = (texte) =>
    action(texte, () => {
      poser(Studio.garder(x, connect()));
      relire('Votre invitation est gardée telle quelle.');
    });
  const autre = action('Choisir un autre plat', () => {
    etat.tout = true;
    choisir();
  });
  const bloc = (texte, ...boutons) => [
    el('div', { className: 'ecart' }, el('p', { textContent: texte }), ...boutons),
  ];
  const tient = x.offre.prixCents != null ? prix(x.offre.prixCents) : 'sans prix';
  const mentions =
    e.avant == null
      ? []
      : [
          ['Avant', e.avant],
          ['Maintenant', e.plat.description],
        ].map(([quand, t]) =>
          el('p', { textContent: `${quand} : ${t ? `« ${t} »` : 'aucune mention'}` }),
        );
  const suivre = (texte) =>
    action(texte, () => {
      poser(Studio.reprendre(x, e.plat, connect()));
      relire('Repris de votre carte.');
    });
  if (e.genre === 'mention') {
    return bloc(
      'Votre carte publiée accompagne maintenant ce plat autrement.',
      ...mentions,
      suivre(
        !e.plat.description
          ? 'Retirer la mention'
          : x.offre.mention
            ? 'Remplacer la mention'
            : 'Ajouter la nouvelle mention',
      ),
      garder('Garder mon invitation'),
    );
  }
  if (e.genre === 'prix') {
    return bloc(
      e.exception
        ? `Votre carte affiche maintenant ${prix(e.plat.prixCents)}. ${maj(jour())} reste à ${tient}, comme vous l’avez choisi.`
        : `Votre carte publiée affiche maintenant ${prix(e.plat.prixCents)} pour ce plat. Votre invitation dit ${tient}.`,
      ...mentions,
      suivre(`Reprendre ${prix(e.plat.prixCents)}${mentions.length ? ' et la mention' : ''}`),
      garder(`Garder ${tient} pour ${jour()}`),
    );
  }
  if (e.genre === 'introuvable') {
    return bloc(
      `Votre carte publiée n’affiche plus « ${x.source.nom} » comme dans cette invitation. Le servez-vous toujours ${jour()} ?`,
      ...e.candidats.map((p) =>
        action(`C’est celui-ci : ${p.nom}, ${prix(p.prixCents)} (${p.categorie})`, () => {
          poser(Studio.rattacher(x, p, connect()));
          relire('Invitation reliée au plat que vous avez désigné.');
        }),
      ),
      garder('Oui, garder mon invitation'),
      autre,
    );
  }
  if (e.genre === 'portee')
    return bloc(
      `Votre carte décrit maintenant ce prix autrement : « ${e.plat.description || e.plat.categorie} ».`,
      action('Revoir ce que couvre le prix', () => couvre()),
      garder('Garder mon invitation'),
    );
  return bloc(
    'Votre carte n’est plus visible sur votre site.',
    garder('Garder mon invitation'),
    action('Coller une ligne', () => choisir()),
  );
}
const maj = (t) => t.charAt(0).toUpperCase() + t.slice(1);
function relire(message = '') {
  const x = b();
  if (!x) return choisir();
  const ecarts = carteEcart(x);
  $('#ecart').replaceChildren(...ecarts);
  $('#message').textContent = message;
  const demander = x.offre.prixCents != null && !x.offre.type;
  $('#portee').replaceChildren(
    ...(demander
      ? [
          el(
            'div',
            { className: 'ecart' },
            el('p', { textContent: phrasePortee(x) }),
            action('Préciser ce que couvre le prix', couvre),
          ),
        ]
      : [el('p', { className: 'note', id: 'couvre', textContent: phrasePortee(x) })]),
  );
  const manuels = [
    ...(x.objet ? Studio.ecartsTexte(x.objet, faitsDe(x), 'Votre objet') : []),
    ...(x.mot ? Studio.ecartsTexte(x.mot, faitsDe(x)) : []),
  ];
  $('#notes').replaceChildren(
    ...manuels.map((m) => el('p', { className: 'ecart', textContent: m.message })),
  );
  $('#oui').disabled = ecarts.length > 0;
  $('#retour1').hidden = JSON.stringify(etat.courant) === JSON.stringify(depart);
  voir('relire');
  dessiner();
}
const faitsDe = (x) => Studio.faitsPublies({ offre: x.offre, maison: maison() }).faits;
$('#oui').onclick = () => {
  etat.gardes[cle()] = true;
  $('#g-titre').textContent = `Gardée en brouillon pour ${quand()}.`;
  voir('gardee');
};
$('#g-revoir').onclick = () => relire();
$('#corriger').onclick = () => {
  $('#c-prix').textContent = `Le prix de ${jour()}`;
  $('#c-plat').textContent = `Le plat de ${jour()}`;
  $('#c-portee').hidden = b().offre.prixCents == null;
  voir('quoi');
};
document.querySelectorAll('[data-retour]').forEach((e) => (e.onclick = () => relire()));
$('#c-plat').onclick = () => choisir();
$('#c-prix').onclick = () => {
  const x = b();
  $('#l-prix').textContent = `Prix pour ${quand()} (vide pour ne pas l’afficher)`;
  $('#i-prix').value =
    x.offre.prixCents == null ? '' : String(x.offre.prixCents / 100).replace('.', ',');
  $('#n-prix').textContent =
    x.source.genre === 'carte'
      ? `Votre site reste à ${prix(x.source.prixCents)}.`
      : 'Votre site ne change pas.';
  $('#b-prix').textContent = `Mettre à jour ${jour()}`;
  voir('prix');
  $('#i-prix').select();
};
$('#f-prix').onsubmit = (e) => {
  e.preventDefault();
  const v = $('#i-prix').value.trim().replace(',', '.');
  poser(Studio.corrigerPrix(b(), v === '' ? null : Math.round(Number(v) * 100)));
  relire();
};
function couvre() {
  $('#q-couvre').textContent = `Que couvrent les ${prix(b().offre.prixCents)} ?`;
  voir('couvre');
}
$('#c-portee').onclick = couvre;
document.querySelectorAll('[data-couvre]').forEach(
  (e) =>
    (e.onclick = () => {
      poser(Studio.preciserPortee(b(), e.dataset.couvre));
      relire();
    }),
);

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
        const p = el('div', { className: 'ecart' }, e.message);
        if (e.remplacement)
          p.append(
            action(`Remplacer par ${faits.prix}`, () => {
              $(champ).value = e.remplacement;
              montrerEcarts();
            }),
          );
        return p;
      }),
    );
  }
}
$('#c-mot').onclick = () => {
  $('#i-objet').value = b().objet ?? composee;
  $('#i-mot').value = b().mot;
  montrerEcarts();
  voir('mot');
};
$('#i-objet').oninput = $('#i-mot').oninput = montrerEcarts;
$('#f-mot').onsubmit = (e) => {
  e.preventDefault();
  const o = $('#i-objet').value;
  poser({ ...b(), objet: o.trim() && o !== composee ? o : null, mot: $('#i-mot').value });
  relire('Votre texte est gardé tel que vous l’avez écrit.');
};
$('#c-style').onclick = () => {
  $('#i-refus').value = '';
  voir('refus');
};
$('#f-refus').onsubmit = (e) => {
  e.preventDefault();
  const r = Studio.retoucher(etat.courant, $('#i-refus').value.trim(), false);
  etat.courant = { gabarit: r.gabarit, voix: r.voix, allege: r.allege };
  relire(r.message);
  $('main').scrollTop = 0;
};
$('#retour1').onclick = () => {
  etat.courant = { ...depart };
  relire('Voici de nouveau la première proposition, avec vos corrections.');
};

// --- Service : déjà choisi, modifiable à la demande ------------------------------------------------
function studio() {
  $('#connect').hidden = true;
  $('#studio').hidden = false;
  $('#h-titre').textContent = `Votre invitation de ${quand()}`;
  $('#h-services').hidden = true;
  etat.tout = false;
  relire();
  $('main').scrollTop = 0;
}
$('#h-changer').onclick = () => {
  $('#h-services').replaceChildren(
    ...SERVICES.map((s) =>
      action(quandLong(s), () => {
        etat.service = s;
        studio();
      }),
    ),
  );
  $('#h-services').hidden = !$('#h-services').hidden;
};

// --- Connect (simulé) : l'éditeur montre le brouillon, l'annonce part du publié ---------------------
function ouvrirConnect() {
  $('#studio').hidden = true;
  $('#connect').hidden = false;
  const c = connect(),
    publies = Studio.cartePubliee(c).plats;
  $('#c-carte').replaceChildren(
    ...c.draft.menu.flatMap((cat) => [
      el('h2', { textContent: cat.name }),
      ...cat.dishes.map((d) => {
        // Le plat publié identique ou, à défaut, seul de ce nom dans cette rubrique. Jamais par la position.
        const memes = publies.filter((p) => p.categorie === cat.name && p.nom === d.name.trim());
        const p = memes.length === 1 ? memes[0] : null;
        const brouillonDiffere =
          p &&
          Studio.formatPrice(p.prixCents) !==
            Studio.formatPrice(Math.round(Number(d.price.replace(',', '.')) * 100));
        const texte = el(
          'span',
          {},
          `${d.name}, ${d.price} €`,
          el('small', {
            textContent: p
              ? brouillonDiffere
                ? `Publié : ${prix(p.prixCents)}`
                : d.description
              : 'Pas encore publié',
          }),
        );
        if (!p) return el('div', { className: 'ligne' }, texte);
        return el(
          'button',
          { className: 'ligne', type: 'button', onclick: () => annoncer(p) },
          texte,
          el('span', { className: 'annoncer', textContent: 'Annoncer ›' }),
        );
      }),
    ]),
  );
}
function annoncer(p) {
  $('#c-titre').textContent = [p.nom, prix(p.prixCents), Studio.mentionDe(p.description)]
    .filter(Boolean)
    .join(' · ');
  $('#c-publie').textContent = 'Tel que votre site le publie. Quand le servez-vous\u00a0?';
  $('#c-services').replaceChildren(
    ...SERVICES.slice(0, 3).map((s, i) =>
      action(
        `Je le sers ${quandLong(s)}`,
        () => {
          $('#c-annonce').close();
          etat.service = s;
          choisirDepuisConnect(p);
        },
        i === 0 ? 'principal' : '',
      ),
    ),
  );
  $('#c-annonce').showModal();
}
function choisirDepuisConnect(p) {
  studio();
  choisirPlat(p);
}
$('#c-fermer').onclick = () => $('#c-annonce').close();

// --- Banc de test (liaisons simulées) : publication, changement de service ou de maison --------------
addEventListener('message', (e) => {
  if (e.source !== window.parent || window.parent === window) return;
  const m = e.data;
  if (m.connect) etat.connect[m.connect.restaurantId] = m.connect;
  if (m.maison) {
    etat.maison = m.maison;
    etat.courant = { ...depart };
  }
  if (m.service != null) etat.service = SERVICES[m.service];
  if (m.vue === 'connect') ouvrirConnect();
  else studio();
});
addEventListener('resize', mesurer);
if (location.hash === '#connect') ouvrirConnect();
else studio();

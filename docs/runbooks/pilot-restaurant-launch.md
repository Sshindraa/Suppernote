# Mise en service d'un restaurant pilote

> Statut : `RUNBOOK` — rédigé le 8 décembre 2026, vérifié contre la production
> (`origin/main` `ccab5ba6`, #828 incluse). Public : l'équipe Suppernote **et** le gérant du
> restaurant, qui doit pouvoir suivre les lignes « Restaurant » seul.
> Ce document ne déclenche rien : aucune écriture en production, aucun e-mail, aucun appel.

**En une phrase :** les clients continuent d'appeler le numéro habituel du restaurant, l'appel est
renvoyé chez Suppernote, l'assistante répond, prend les réservations et passe au gérant les appels
qui le concernent.

## Préalables (nous, avant le jour J)

| À vérifier                            | Où                                                                       | Attendu                                                                                                                                       |
| ------------------------------------- | ------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Au moins un numéro libre dans le pool | `pnpm --filter @suppernote/api ops:phone-pool -- status` (lecture seule) | `FREE` ≥ 1. Un pool vide ne bloque pas l'inscription : le restaurant garde un numéro provisoire en `LINE_PENDING` et son espace reste bloqué. |
| Les appels peuvent être raccordés     | `.env` API de production                                                 | `TELNYX_CONNECTION_ID` présent (sinon le numéro est attribué mais les appels n'arrivent pas, et le pool ne peut pas être réapprovisionné)     |
| Les e-mails partent                   | Resend                                                                   | Clé active, adresse du gérant absente de la liste des suppressions                                                                            |
| Le rapport du soir tourne             | Worker `evening-report`                                                  | Actif par défaut (`EVENING_REPORTS_ENABLED` non désactivé)                                                                                    |

**Créneau :** entre 14 h et 17 h, jamais pendant un service (midi et soir, surtout le week-end) —
l'appel test et le test de recette doivent tomber dans un moment calme.

## 1. Checklist — 10 étapes

| #   | Étape                                                                                                                                             | Qui                             | Preuve que c'est fait                                                                                                                                                                                         | Durée                                                                     |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| 1   | Vérifier l'e-mail du gérant : adresse exacte, absente des adresses supprimées chez Resend, e-mail de test reçu.                                   | Nous                            | Resend affiche « Delivered » **et** le gérant confirme la réception.                                                                                                                                          | 5 min                                                                     |
| 2   | Vérifier qu'au moins un numéro est libre dans le pool.                                                                                            | Nous                            | `ops:phone-pool -- status` affiche `FREE` ≥ 1.                                                                                                                                                                | 2 min                                                                     |
| 3   | Créer son compte et compléter son espace : nom, adresse, téléphone de la ligne à renvoyer, e-mail et mobile du gérant, horaires, salle et règles. | Restaurant                      | Les trois étapes « Votre salle » sont à « Terminé » dans son espace.                                                                                                                                          | 20 à 30 min                                                               |
| 4   | Vérifier la ligne attribuée automatiquement et le raccordement technique (webhook Telnyx).                                                        | Nous                            | Badge « numéro attribué », aucune alerte « numéro non relié à l'application voix », badge « webhook vérifié ». S'il est en `LINE_PENDING` (pool vide, Telnyx indisponible), attribuer à la main dans l'admin. | 3 min                                                                     |
| 5   | Envoyer le mail de bienvenue au gérant (texte en section 3).                                                                                      | Nous                            | E-mail envoyé depuis Resend, statut « Delivered ».                                                                                                                                                            | 2 min                                                                     |
| 6   | Activer le renvoi **inconditionnel** de sa ligne vers le numéro Suppernote.                                                                       | Restaurant (avec son opérateur) | Message de confirmation de l'opérateur, puis un appel passé depuis un autre téléphone arrive chez Suppernote.                                                                                                 | 2 min au clavier ; **variable, 5 à 30 min** par le portail de l'opérateur |
| 7   | Marquer le renvoi comme configuré dans l'admin.                                                                                                   | Nous                            | Badge « renvoi opérateur confirmé ».                                                                                                                                                                          | 1 min                                                                     |
| 8   | Appel test : nous appelons le mobile du gérant, il entend l'assistante et confirme.                                                               | Nous + Restaurant               | Badge « appel test confirmé », puis bouton « Finaliser le pilote » (refusé s'il manque une étape).                                                                                                            | 5 min                                                                     |
| 9   | Démarrer l'essai de 14 jours sur la formule choisie (sans carte bancaire).                                                                        | Restaurant                      | Bandeau « Essai — 14 jours restants » ; e-mails de fin d'essai programmés (J-3 puis J-1).                                                                                                                     | 3 min                                                                     |
| 10  | Test de recette (les trois cases de la section 4), puis déclarer le restaurant prêt.                                                              | Nous                            | Les trois cases cochées, rapport du soir reçu le lendemain.                                                                                                                                                   | 20 min + une nuit                                                         |

Ordre de grandeur : **environ 40 min de travail actif chez nous**, **25 à 35 min chez le
restaurant**, plus l'attente de l'opérateur et une nuit pour le rapport. Les étapes « Nous » ne
concernent pas le gérant. Les durées sont des estimations de préparation, à corriger avec les
mesures du premier pilote ; seule l'étape opérateur est explicitement variable.

**Quatre pièges à connaître :**

- L'étape « Téléphone » de l'espace passe au vert **dès que le numéro est attribué**, pas quand le
  renvoi fonctionne. La seule preuve d'un renvoi actif est un appel réel depuis un autre téléphone.
- Ne jamais déclarer le restaurant prêt avant le rapport du soir du lendemain : c'est le seul test
  qui prouve que l'e-mail du gérant fonctionne vraiment. Ce rapport n'est envoyé que si l'essai est
  en cours (ou l'abonnement actif) : sans essai démarré, il n'y a pas de rapport, et le test de
  recette ne peut pas passer.
- L'essai est proposé dès que l'étape « Téléphone » est terminée — ce qui arrive dès l'attribution
  du numéro. Si le gérant le démarre tout de suite, les 14 jours courent : viser une mise en service
  sous 48 h.
- Le renvoi doit être **inconditionnel**. « Si occupé » ou « si pas de réponse » n'envoient chez
  nous que les appels déjà manqués : l'assistante ne répond pas à la place du restaurant.

## 2. Les trois points de blocage

### (a) Le gérant ne trouve pas son code USSD

1. **Dans son espace, étape « Téléphone »** : le code complet est affiché avec le numéro déjà
   rempli et un bouton pour le copier. Mobile : `**21*` + numéro + `#`. Ligne fixe : `*21*` + numéro
   au format `0X XX XX XX XX` + `#`.
2. **Rien ne se passe ou « code non reconnu »** : la ligne est souvent une ligne professionnelle
   dont l'opérateur n'accepte pas le code. Passer par l'espace client de l'opérateur → « Renvoi
   d'appel » → renvoi inconditionnel (ou « systématique », ou « tous les appels ») → saisir le
   numéro Suppernote. Si l'espace ne le propose pas : service client opérateur, demander
   « un renvoi inconditionnel vers un numéro fixe ».
3. **Ce qu'il ne faut pas faire** : un renvoi « si occupé » ou « si pas de réponse ». Le test de
   recette échouera, et le restaurant croira que l'assistante ne marche pas.

Annulation à tout moment, par le gérant : `##21#` sur un mobile, `#21#` sur une ligne fixe.

### (b) Son opérateur facture le renvoi

Certains opérateurs facturent le renvoi inconditionnel (au forfait ou à la minute). Ce coût est
chez l'opérateur : il n'est pas compris dans l'abonnement Suppernote, nous ne pouvons ni l'annuler
ni le rembourser. Ne rien promettre d'autre.

- **À lui faire demander** : le tarif exact du renvoi inconditionnel et s'il est inclus dans son
  offre professionnelle.
- **S'il accepte le coût** : on continue, rien d'autre à faire.
- **S'il refuse** : on publie le numéro Suppernote comme numéro de réservation (fiche Google, site,
  réseaux) et il garde le renvoi désactivé. Ses appels historiques continuent de sonner chez lui ;
  ceux qui composent le numéro Suppernote sont pris par l'assistante. C'est une dégradation : sa
  ligne principale n'est plus couverte.
- **S'il demande un geste commercial** : décision du responsable, ne rien accorder ni promettre avant.

### (c) Son adresse e-mail est invalide ou supprimée chez Resend

Symptôme : il ne reçoit rien — ni le mail de bienvenue, ni les relances J-3/J-1, ni le rapport du
soir.

1. **Vérifier l'adresse dans son espace** : Réglages → « Email du gérant ». Une faute de frappe et
   tout est perdu, y compris le rapport du soir.
2. **Vérifier chez Resend** : la liste des adresses supprimées. Si l'adresse y est, un envoi
   précédent a été rejeté (adresse inexistante, boîte pleine, plainte). Corriger l'adresse, puis
   retirer l'entrée de la liste.
3. **Prouver que ça passe** : envoyer un e-mail de test depuis Resend, vérifier « Delivered », et
   faire confirmer la réception par le gérant. Sans cette preuve, pas de mise en service.
4. **À savoir** : les e-mails de facturation (fin d'essai, suspension) retombent sur l'adresse du
   propriétaire du compte si celle du gérant est vide ; **le rapport du soir, lui, ne part que vers
   l'e-mail du gérant**. Une adresse vide ou morte supprime donc le rapport quotidien.

## 3. Mail de bienvenue au pilote (à envoyer le jour J)

**Quand :** après l'étape 4 (ligne attribuée) et avant l'étape 6. C'est cet e-mail qui déclenche le
geste du gérant.

**Objet :** Bienvenue chez Suppernote — il reste un réglage de 30 secondes sur votre téléphone

---

Bonjour,

Votre espace Suppernote est ouvert et votre numéro est prêt. Voici ce qui va se passer, et la seule
chose que nous attendons de vous.

**Ce qui va se passer**
Dès que le renvoi est actif, les appels de vos clients continuent d'arriver sur votre numéro
habituel : ils sont renvoyés chez Suppernote. L'assistante répond au nom de votre restaurant, prend
les réservations et vous passe les appels qui vous concernent — les groupes, les demandes
particulières. Chaque soir à 23 h, vous recevez un résumé de votre journée par e-mail — appels
décrochés, tables réservées, couverts — pendant l'essai puis votre abonnement.

**Ce que vous avez à faire : activer le renvoi d'appel**

1. Ouvrez votre espace, étape « Téléphone ». Le numéro Suppernote et le code à composer y sont
   affichés, déjà remplis, avec un bouton pour copier.
2. Composez ce code sur la ligne du restaurant, puis appuyez sur Appeler. Votre opérateur confirme
   l'activation. Si votre ligne refuse le code, activez le renvoi depuis l'espace client de votre
   opérateur : rubrique « Renvoi d'appel », renvoi inconditionnel (ou « systématique ») vers le
   numéro affiché dans votre espace. Il faut un renvoi inconditionnel : un renvoi « si occupé » ou
   « si pas de réponse » ne nous enverrait que les appels que vous avez déjà manqués.
3. Prévenez-nous quand c'est fait — bouton de confirmation dans votre espace (« J'ai composé le
   code » ou « J'ai activé le renvoi » selon votre ligne), ou simplement en répondant à cet e-mail.
   Nous vous appelons pour un test : vous entendrez l'assistante, puis nous vérifions ensemble
   qu'un appel venant de l'extérieur arrive bien.

**Votre essai**
L'essai dure 14 jours, sans carte bancaire. Nous vous prévenons avant la fin tant qu'aucune carte
n'est enregistrée ; pour continuer, il suffit d'ajouter un moyen de paiement dans Réglages →
Abonnement. Si vous ne continuez pas, l'assistante cesse de prendre les réservations et,
pendant 7 jours, les appels renvoyés vers Suppernote sont transférés vers votre ligne. Ensuite, vos
clients entendent un court message leur demandant de rappeler un peu plus tard. À tout moment, vous
pouvez annuler le renvoi (`##21#` sur un mobile, `#21#` sur une ligne fixe) : vos appels vous
reviennent directement.

**Nous joindre**
Répondez à cet e-mail ou écrivez-nous à hello@suppernote.com. C'est la même adresse pour une
question sur le renvoi, une réservation ou un imprévu.

À très vite,
L'équipe Suppernote
hello@suppernote.com

---

Personnalisation facultative : remplacer « votre restaurant » par son nom (une seule occurrence,
dans « Ce qui va se passer »). Rien d'autre à compléter — le numéro et le code sont dans son espace,
pas dans l'e-mail (ils changent d'un restaurant à l'autre et se recopient sans faute depuis l'espace).

## 4. Test de recette — avant de déclarer le restaurant prêt

- [ ] **1. L'appel arrive.** Depuis un mobile extérieur (ni la ligne du restaurant, ni un numéro
      Suppernote), appeler le numéro que les clients composent. L'assistante décroche et se
      présente au nom du restaurant.
- [ ] **2. Le transfert fonctionne.** Sur ce même appel, demander un cas qui doit remonter au
      gérant (une réservation de groupe au-dessus du seuil, ou « je voudrais parler au gérant »).
      Le téléphone du restaurant sonne, l'annonce « je vous mets en relation » est prononcée, et le
      gérant a l'appelant en ligne.
- [ ] **3. Le rapport du soir arrive.** Le lendemain matin, vérifier dans la boîte du gérant
      l'e-mail dont l'objet commence par le nom du restaurant suivi du résumé du jour
      (« … : 1 appel décroché aujourd'hui »), envoyé la veille à 23 h : au moins un appel compté,
      nom du restaurant correct. Le rapport n'est envoyé que si l'essai est en cours et si l'e-mail
      du gérant est valide.

Une case non cochée = restaurant pas prêt. On corrige, on refait le test, on ne déclare rien.

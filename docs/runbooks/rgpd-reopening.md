# Réouverture RGPD : effacement et opposition marketing

Statut au 03/12/2026 : **effacement et opposition ouverts en production** (décision de Hamza, après recette staging réussie sur `c65888c5`). Les deux blocs `location =` ci-dessous sont dans `infra/nginx/suppernote.conf` ; les catch-all `return 503` restent pour toute autre route. Retour arrière : retirer ces deux blocs, fusionner, le déploiement recharge Nginx. Les sections suivantes gardent l'historique de la fermeture.

## Pourquoi c'est fermé

Le 503 vient de Nginx, pas de l'API. Les routes `/api/rgpd/erase` et `/api/rgpd/withdraw-marketing` ne sont pas listées comme `location =` dans la configuration de production ; elles tombent dans le catch-all qui répond 503 :

- `infra/nginx/suppernote.conf`, serveur `suppernote.com` : `location ^~ /api/rgpd/ { return 503 }` (vers la ligne 150), et `location ^~ /api/proxy/api/rgpd/` (vers la ligne 114) côté dashboard.
- `infra/nginx/suppernote.conf`, serveur `api.suppernote.com` : même catch-all (vers la ligne 468).
- `infra/nginx/suppernote-staging.conf` : pas de catch-all. Le staging accepte déjà ces routes, ce qui permet la qualification ci-dessous.

Les journaux API ne montrent pas ces 503 : `access_log off` sur ces locations, et la requête n'atteint jamais l'API. Historique : réouverture partielle du 29/10 (PR #616), export et vérification d'identité seuls ouverts.

## Comportement de l’API

- **Export** (`POST /api/rgpd/export`) : le JSON comprend `giftCardsSent`, `giftCardsReceived`, `giftCardContributions` et `giftCardCheckouts`. Les fiches CRM et les variantes du numéro sont retrouvées comme pour l’effacement. Pour retrouver les données des cartes par e-mail, seule l’adresse courante avec une identité CRM vérifiée dans l’établissement de la carte, de sa contribution ou du checkout sert de preuve. Le rattachement du rôle d’expéditeur à une autre fiche fait foi. La comparaison ignore la casse. Une adresse de contact issue d’une réservation ne suffit pas. Les cartes contiennent les coordonnées du demandeur dans son rôle, avec les montants, dates et message de la carte. Pour les checkouts, seuls les champs du rôle identifié dans le payload sont repris. Un demandeur connu uniquement par ses cartes peut obtenir son export. Les coordonnées de tiers, codes cadeaux, références de paiement, commissions, photos et données techniques des checkouts sont exclus.
- **Effacement** (`apps/api/src/modules/rgpd/erasure.service.ts`) :
  - cartes cadeaux : noms, téléphones, e-mails et messages de l'expéditeur et du destinataire sont effacés ; montant, solde, code, statut et paiements restent ;
  - checkouts cadeaux : les champs personnels du `payload` sont retirés, chaque rôle est traité selon ses propres coordonnées. La correspondance d’e-mail est exacte et ignore la casse. Le montant, le `packSnapshot` et la référence de paiement sont conservés ;
  - contributions : nom, e-mail et message du contributeur sont effacés (correspondance par e-mail uniquement) ;
  - livraisons de cartes en `PENDING` des cartes concernées passent en `SKIPPED` (`lastErrorCode: RGPD_ERASURE`) ;
  - fidélité : la note libre de `LoyaltyGrant` est retirée ; la ligne reste rattachée à la fiche archivée, sans identité.
  - Le sujet connu seulement par ses cartes n'est plus traité comme introuvable (pas de 404).
- **Opposition** (`apps/api/src/modules/rgpd/marketing-withdrawal.service.ts`) : `POST /api/rgpd/withdraw-marketing` retire chaque fiche CRM du sujet sur **SMS, e-mail et WhatsApp**, comme un STOP. L'accord historique passe à false pour toutes les variantes du numéro (`+33…` et `06…`). Avant, seul l'accord historique changeait : les permissions par canal et le registre d'opposition n'étaient pas touchés.
- **503 applicatif** `MARKETING_OPTOUT_REGISTER_UNAVAILABLE` : il est voulu. Il se déclenche quand le registre ne peut pas garder l'opposition :
  - `MARKETING_OPTOUT_HASH_SECRET` absent (`SKIPPED_NO_KEY`) ;
  - erreur SQL pendant l'écriture du registre ;
  - pour l'effacement, une opposition connue qu'on ne peut pas préserver.
    Pour l’effacement, le 503 annule la transaction et la consommation du jeton. Le même jeton peut être rejoué tant qu’il est valide. Pour l’opposition, les retraits locaux déjà enregistrés protègent la fiche même si l’écriture du registre échoue. Après rétablissement du registre, recommencer l’opposition avec un nouveau jeton d’intention `export`.
- **Journaux** : les routes RGPD journalisent le type des erreurs. L’audit et l’événement d’effacement conservent le motif fixe `user_request` à la place du texte libre reçu.

## Reste à faire avant d’ouvrir

1. **Photo personnalisée** (`customImageUrl`) — traitement manuel ci-dessous. Le champ accepte une URL fournie par le client. Le PDF utilise cette URL en lecture via `GIFT_CARD_IMAGE_ORIGINS`. Le service de suppression des enregistrements vocaux travaille sur les clés de son propre stockage.
2. **Checkout encore ouvert** — le payload est purgé. Si le paiement arrive ensuite, la carte peut être créée sans nom. Pour les cas en cours, relever les références avant l’effacement et faire traiter l’intent encore ouvert par l’opérateur habilité. Solution proposée : programmer l’annulation du PaymentIntent sur le compte Stripe Connect de l’établissement après validation de l’effacement, avec reprise idempotente et rapprochement si le paiement a gagné la course. Une capture aboutie suit la procédure de paiement existante.
3. **Casse des e-mails** — corrigée pour expéditeur, destinataire, créateur et contributeur dans les checkouts. PostgreSQL compare le texte extrait du JSON en minuscules, avec égalité exacte.
4. **Sujet sans fiche CRM** — seul l’accord historique est retiré. Le registre est par restaurant et aucune fiche n’indique l’établissement.
5. **Qualification staging** — exécuter le plan ci-dessous après fusion et déploiement sur staging.
6. **Décisions de Hamza** — valider la base légale du registre, les rôles responsable ou sous-traitant, l’accord de traitement et le texte public. Décider ensuite de l’ouverture en production.

## Photo personnalisée — procédure manuelle

1. Avant l’effacement, relever dans le dossier RGPD à accès restreint les identifiants des cartes et checkouts concernés. Relever les URL personnalisées de `gift_cards.custom_image_url` et de `gift_card_checkouts.payload.customImageUrl`, et vérifier les références de paiement historiques concernées si elles portent aussi l’URL. Les identifiants restent nécessaires après l’effacement des liens avec la personne.
2. Après succès de l’effacement, vérifier le périmètre à partir des identifiants relevés. Retirer les références aux images sur les seules cartes et payloads concernés, en conservant les autres champs. Vérifier la tâche manuelle du checkout ouvert si l’image pourrait encore être recopiée.
3. Identifier le propriétaire de l’objet et la clé canonique chez l’hébergeur. Vérifier toutes les références au même objet, y compris les variantes d’URL (alias, URL signées, paramètres) dans les cartes et checkouts des autres établissements, ainsi que tout autre usage connu chez l’hébergeur. Une URL seule ne prouve ni la propriété ni l’usage exclusif.
4. Supprimer l’objet depuis le compte de l’hébergeur uniquement si l’autorisation et l’usage exclusif sont établis. Pour une image partagée, externe ou dont l’usage reste incertain, conserver l’objet et traiter la demande avec son propriétaire. Vérifier la disparition côté hébergeur et purger le cache si l’opérateur contrôle le CDN.
5. Consigner le résultat par référence interne dans le dossier restreint. Si une étape échoue, laisser la tâche ouverte et reprendre à l’étape en échec. Conserver temporairement les références nécessaires à la reprise dans le dossier, hors journaux techniques et tickets publics.

## Périmètre revu depuis le 19/11/2026

Le diff Prisma depuis le début du 19/11 ajoute uniquement `restaurants.closures`, un réglage d’établissement sans relation à une fiche client. La PR #803 lit et change le statut des `Message` existants. L’effacement anonymise déjà leur nom, téléphone et texte par numéro ou par appel. L’audit des modifications de réservation (#773) ajoute l’ancien horaire et le nombre de couverts, sans nouvelle copie de l’identité. Le contrôle n’a relevé aucune nouvelle table ni aucun nouveau champ personnel structuré à intégrer à l’effacement.

## Qualification PostgreSQL locale

Appliquer les migrations sur une base PostgreSQL jetable locale nommée `sokar_rgpd_erasure_*` et prendre cette même URL pour `DATABASE_URL` et `RGPD_ERASURE_TEST_DATABASE_URL`. Pour inclure le test PostgreSQL de vérification d’identité, appliquer aussi les migrations sur une seconde base locale `sokar_rgpd_audit_*` et renseigner `RGPD_AUDIT_TEST_DATABASE_URL`. Exécuter `pnpm --filter @suppernote/api exec vitest run src/modules/rgpd` avec un secret de vérification éphémère. Le test de panne SQL utilise un trigger sur la base jetable et vérifie le 503 applicatif, le rollback des données et du jeton, puis le succès avec le même jeton.

## Plan de qualification staging

Après fusion par Hamza, vérifier que le commit de la PR est bien déployé sur staging et que la CI est verte. Utiliser uniquement des fixtures identifiées dans deux établissements de recette sur staging. La clé du registre reste active.

### Jetons de recette sans SMS — option à faire valider par Hamza

Un opérateur habilité prépare dans la base staging une fixture `IdentityVerificationOtp` uniquement pour un sujet synthétique de recette qu’il a vérifié isolé des données réelles. Créer une ligne neuve par couple sujet/intention, avec `channel: 'sms'`, `destination` égale au sujet, `otpHash` égal au SHA‑256 d’un code aléatoire de six chiffres, `attempts: 0`, `consumedAt: null` et une expiration courte. Utiliser ensuite `POST /api/rgpd/confirm-verification` normalement avec le sujet, l’intention et le code fixture. L’API signe le jeton et consomme l’OTP comme d’habitude.

Préparer un jeton `export` pour l’opposition, puis un jeton `erase` séparé. Garder codes et jetons en mémoire ou en entrée standard, hors arguments shell, logs et rapports. Supprimer les seules lignes de fixture identifiées après la recette. Cette méthode passe par le code existant et ne requiert ni appel à `request-verification`, ni envoi Brevo, ni accès au secret de signature.

### Parcours à exécuter

1. Créer deux fiches CRM synthétiques pour le même téléphone sous ses formes `+33…` et `06…`, avec consentements historiques et adresses de test. Ajouter une carte offerte et une carte reçue, un checkout `PURCHASE` simulé payé avec un e-mail en casse différente, une contribution et une note de fidélité. Écrire ces fixtures directement, sans paiement ni notification. Pour la recette de rapprochement par e-mail, renseigner l’identité `EMAIL` vérifiée qui correspond à l’adresse courante sur le même établissement.
2. Avec le jeton `export`, appeler `withdraw-marketing`. Attendre 200, les consentements historiques à false et les permissions `OPTED_OUT` pour SMS, EMAIL et WHATSAPP sur chaque fiche. Vérifier le registre par établissement et canal avec adresse.
3. Avec le jeton `erase`, envoyer deux requêtes simultanées pour le même sujet et le même jeton. Attendre 200 et 401 `EXPIRED`. Un rejeu ultérieur de ce jeton doit aussi être refusé.
4. Vérifier les deux fiches archivées, les identités effacées, les cartes sans les coordonnées du sujet, le payload du checkout et la contribution purgés, la note de fidélité nulle, les montants et codes inchangés et les oppositions conservées. Pour le stockage, utiliser un objet synthétique dédié si Hamza souhaite qualifier la procédure manuelle.
5. La panne du registre se qualifie sur PostgreSQL local. Sur staging, contrôler l’absence du numéro, des e-mails, des noms synthétiques, des codes et des jetons dans les logs des requêtes. Consigner uniquement le verdict et les identifiants techniques nécessaires, puis retirer les fixtures.

### Historique de réservation après correction du téléphone

L’export et l’effacement personnels utilisent le numéro de la réservation. Si la réservation est
liée à une fiche, le numéro actuel de cette fiche doit aussi correspondre et le lien doit rester
dans le même établissement. Une réservation sans fiche peut toujours être traitée par son numéro.
Corriger le téléphone dans le CRM laisse le numéro historique et le lien de la réservation en
place. Un alias ancien, même vérifié à l’époque, ne suffit pas pour donner accès à la fiche.

Les réservations en contradiction restent hors du traitement automatique, quel que soit le numéro
présenté. En cas de demande les concernant, le support et le restaurant vérifient l’attribution
à partir d’éléments indépendants de la possession du numéro (preuve de réservation ou historique
de rectification vérifié). Un rapprochement par nom, par téléphone réattribué ou par une simple
modification du contact ne suffit pas. Documenter la décision et traiter uniquement les données
attribuées au demandeur. La confirmation publique rappelle la procédure manuelle à tous les demandeurs, y compris si aucun dossier ne nécessite de vérification supplémentaire.

## Diff Nginx pour une ouverture ultérieure décidée par Hamza

Ajouter les deux blocs exacts avant le catch-all de chacun des deux serveurs. Conserver tous les `return 503` des catch-all directs et du proxy dashboard.

```diff
--- a/infra/nginx/suppernote.conf
+++ b/infra/nginx/suppernote.conf
@@ -146,8 +146,20 @@
         proxy_pass http://sokar_api;
         include /etc/nginx/snippets/suppernote-proxy.conf;
     }

+    location = /api/rgpd/erase {
+        access_log off;
+        proxy_pass http://sokar_api;
+        include /etc/nginx/snippets/suppernote-proxy.conf;
+    }
+
+    location = /api/rgpd/withdraw-marketing {
+        access_log off;
+        proxy_pass http://sokar_api;
+        include /etc/nginx/snippets/suppernote-proxy.conf;
+    }
+
     location ^~ /api/rgpd/ {
         access_log off;
         default_type application/json;
         return 503 '{"error":"Service temporairement indisponible"}';
@@ -459,8 +471,20 @@
         include /etc/nginx/snippets/suppernote-proxy.conf;
     }

     location = /api/rgpd/privacy-policy {
+        access_log off;
+        proxy_pass http://sokar_api;
+        include /etc/nginx/snippets/suppernote-proxy.conf;
+    }
+
+    location = /api/rgpd/erase {
+        access_log off;
+        proxy_pass http://sokar_api;
+        include /etc/nginx/snippets/suppernote-proxy.conf;
+    }
+
+    location = /api/rgpd/withdraw-marketing {
         access_log off;
         proxy_pass http://sokar_api;
         include /etc/nginx/snippets/suppernote-proxy.conf;
     }
```

Après accord de Hamza, l’opérateur valide la syntaxe avec `nginx -t`, puis recharge Nginx. Le retour arrière consiste à retirer les quatre blocs ajoutés, valider la syntaxe et recharger Nginx.

## Parcours client « Gérer mes données » (10/12/2026)

Page Connect `/mes-donnees` (nginx `location = /mes-donnees` vers Connect, sans journal d'accès), liée depuis le pied de page Connect et les e-mails de confirmation de réservation. Décision de Hamza : le lien e-mail prouve assez pour l'opposition, pas pour l'effacement ni l'export.

- **Opposition** : numéro + e-mail → `request-verification` (`intent: withdraw_marketing`). Le lien part seulement si une réservation (`customerPhone` + `customerEmail`, casse ignorée) ou une fiche CRM (`phone` + `emailNormalized`) lie les deux ; la réponse est la même dans tous les cas. Le lien (30 min, usage unique, ligne `IdentityVerificationOtp` `channel: email`) porte le jeton dans le fragment `#t=` : ni numéro ni adresse dans l'URL, rien dans les journaux. La page le retire de l'adresse, `confirm-verification` le consomme et rend un jeton `proof: email`, accepté par `withdraw-marketing` seulement.
- **Effacement** : code SMS existant, puis confirmation explicite avant `POST /api/rgpd/erase`.
- **Risque accepté** : une réservation faite avec le numéro d'un tiers et sa propre adresse permet d'opposer ce tiers aux offres (pas d'effacement ni d'export).

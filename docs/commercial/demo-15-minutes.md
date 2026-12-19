# Démo de 15 minutes : une journée chez Chez Suppernote

Source unique : [`docs/release/readiness-client.md`](../release/readiness-client.md) (relevé du 10 décembre 2026).
Cette démo ne montre que des fonctions **Vendables**. Si le relevé change, relisez ce script avant la
prochaine démo.

Positionnement ([`brand.ts`](../../packages/shared/src/brand.ts)) : **le chef de rang digital de votre
restaurant**, avec le slogan « Il répond, il réserve, il organise votre salle. »
Suppernote reçoit les réservations de tous les canaux et les tient dans un seul carnet.
Ne dites jamais « assistant téléphonique ».

Le fil rouge : une journée de Chez Suppernote, bistrot lyonnais de 40 couverts, ouvert de 12 h à 22 h
(23 h le vendredi et le samedi). On suit une cliente, Mme Garnier, de son premier appel à sa troisième
visite.

## Avant la démo (la veille)

- Ouvrir le compte de démo Chez Suppernote (données de `pnpm db:seed`) et vérifier que le carnet du
  jour contient des réservations le midi et le soir.
- Créer la fiche de Mme Garnier avec deux visites passées. Utiliser **votre propre numéro**, jamais un
  numéro inventé.
- Faire une vraie réservation de test vers votre téléphone et garder le SMS de confirmation reçu.
  Pendant la démo, on montre ce SMS : on n'en envoie pas en direct.
- Vérifier que l'environnement de démo n'envoie pas de SMS par le compte de production (règles Brevo :
  confirmations seulement, consentement explicite, aucun test hors réservation).
- Ouvrir dans un onglet la page de réservation Connect du restaurant de démo, et dans un autre le site
  qui porte le widget.

## Déroulé

| Minute | Heure du service | Ce qu'on montre                                   | Fonction Vendable                                   |
| ------ | ---------------- | ------------------------------------------------- | --------------------------------------------------- |
| 0–1    | —                | L'ouverture                                       | —                                                   |
| 1–2    | 10 h 30          | Horaires et fermeture exceptionnelle              | Horaires et fermetures exceptionnelles              |
| 2–5    | 11 h 45          | Le téléphone sonne : l'équipe note la réservation | Carnet, création par l'équipe, confirmation par SMS |
| 5–7    | 12 h 30          | Une réservation arrive par le site                | Page Connect, widget, confirmation par e-mail       |
| 7–8    | 16 h             | Une cliente décale sa réservation                 | Modification et annulation par lien personnel       |
| 8–10   | 18 h 30          | Préparer le soir                                  | Planning, recherche toutes dates                    |
| 10–12  | 21 h 30          | Reconnaître une habituée                          | Fichier client, historique, badge VIP               |
| 12–14  | —                | Démarrer                                          | Abonnement, essai de 14 jours sans carte            |
| 14–15  | —                | Questions                                         | —                                                   |

### 0–1 : l'ouverture

> « Le téléphone sonne pendant le coup de feu, des réservations arrivent par votre site, d'autres
> sont notées sur un cahier. Suppernote met tout dans un seul carnet et confirme chaque réservation à
> votre client. Je vous montre une journée chez Chez Suppernote, un bistrot de 40 couverts à Lyon. »

Demandez tout de suite : « Aujourd'hui, comment prenez-vous vos réservations ? » Gardez la réponse :
elle sert aux objections.

### 1–2 : 10 h 30, avant l'ouverture

Montrez les horaires de la semaine et la durée d'un repas, puis ajoutez une fermeture exceptionnelle
sur une date où des réservations existent déjà : Suppernote les compte et renvoie vers le carnet.

> « Vous fermez un jour, vous l'indiquez une fois, et vous voyez tout de suite les clients à
> prévenir. »

Ne dites pas que la page de réservation en ligne masque les jours fermés : ce n'est pas prouvé.

### 2–5 : 11 h 45, le téléphone sonne

Le serveur décroche. Mme Garnier veut une table pour 4, ce soir à 20 h.

1. Ouvrez le carnet du jour, créez la réservation : nom, téléphone, 4 personnes, 20 h.
2. Montrez que la fiche de Mme Garnier est retrouvée : ses deux visites passées s'affichent.
3. Montrez le SMS de confirmation reçu la veille sur votre téléphone, avec son lien court.

> « Votre équipe garde le téléphone. Elle note la réservation dans le carnet, et votre client reçoit
> une confirmation par SMS avec un lien pour gérer sa réservation. »

Le téléphone est le premier canal, pas le seul : c'est le message de la minute suivante.

### 5–7 : 12 h 30, une réservation arrive par le site

1. Dans l'onglet Connect, réservez pour 2 personnes demain midi.
2. Revenez au carnet : la réservation y est déjà, à côté de celle prise au téléphone.
3. Montrez l'e-mail de confirmation.
4. Montrez le site qui porte le widget : c'est la même réservation, depuis le site du restaurant.

> « Téléphone, site, salle : un seul carnet. Votre équipe ne recopie rien. »

### 7–8 : 16 h, une cliente décale sa réservation

Depuis le lien personnel du SMS, modifiez la réservation de Mme Garnier : 20 h 30 au lieu de 20 h.
Revenez au carnet : l'heure a changé.

> « Votre client change ou annule lui-même, jusqu'à 2 heures avant. Après, il vous appelle : rien n'est
> facturé automatiquement. Une table annulée à temps, c'est une table que vous pouvez redonner. »

### 8–10 : 18 h 30, préparer le soir

1. Ouvrez le planning du soir : toutes les réservations à venir, quel que soit leur canal.
2. Un client appelle pour vérifier sa réservation d'un samedi dans trois semaines : retrouvez-la par
   son nom, sans savoir la date.

> « En un coup d'œil, vous savez qui vous attend ce soir, et vous retrouvez n'importe quelle réservation à venir. »

### 10–12 : 21 h 30, reconnaître une habituée

1. Ouvrez la fiche de Mme Garnier : coordonnées, historique de ses réservations, trois visites.
2. Marquez-la VIP. Revenez au carnet : le badge apparaît sur sa réservation.

> « La prochaine fois qu'elle réserve, le serveur voit tout de suite que c'est une habituée. C'est la
> base de la fidélité : reconnaître les gens. »

### 12–14 : démarrer

- **Essai de 14 jours, sans carte bancaire.** Pour continuer, une carte via Stripe avant la fin de
  l'essai.
- **Essential : 199 € par mois**, sans engagement : la résiliation prend effet à la fin du mois payé.
  TVA non applicable (art. 293 B du CGI) : le prix affiché est le prix payé.
- Recommandez **Essential**. Tout ce que vous venez de montrer y est inclus. Pro (299 €) et
  Multi-restaurant (299 € puis 99 € par adresse supplémentaire) existent au tarif public, mais ce qu'ils
  ajoutent n'est pas encore Vendable : ne les poussez pas.
- Ne proposez pas l'abonnement annuel : son paiement n'a jamais été vérifié à la main.

> « Essayez-le quatorze jours sur votre propre service. Si votre équipe ne l'utilise pas, vous n'avez
> rien payé. »

### 14–15 : questions

Les réponses sont dans [`objections.md`](./objections.md).

## Si on vous demande une fonction qui n'est pas dans la démo

Réponse unique : « Ce n'est pas dans l'offre aujourd'hui. Je ne vous promets pas de date. » Ne la montrez
pas, même si elle marche sur l'écran de démo.

| Ce qu'on peut vous demander                   | Pourquoi on ne le montre pas (relevé du 10/12)               |
| --------------------------------------------- | ------------------------------------------------------------ |
| Léa, la voix qui décroche le téléphone        | Pas encore d'appel réel de recette ; aucun numéro disponible |
| Plan de salle, Service Copilot                | Jamais utilisés pendant un vrai service                      |
| Liste d'attente                               | Aucune promotion observée en production                      |
| Réservation depuis ChatGPT ou Claude          | Aucun parcours réel en production                            |
| Plusieurs établissements dans un même compte  | Isolation entre établissements pas encore prouvée            |
| Cartes cadeaux, expériences, événements       | Pas encore ouverts                                           |
| Empreinte bancaire, acomptes                  | Coupés en production                                         |
| Campagnes, segments, avantages fidélité, avis | Coupés en production                                         |
| Connexion à votre caisse, import de tickets   | Aucun connecteur ; import jamais fait sur un vrai fichier    |
| Rapport du soir par e-mail                    | Livraison pas encore prouvée                                 |
| Export et effacement en libre-service (RGPD)  | Pas d'écran client ; voir les objections                     |

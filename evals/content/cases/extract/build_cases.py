#!/usr/bin/env python3
"""Génère les 25 fichiers de cas (cases/dev + cases/heldout) à partir de references.json.

references.json est produit par render-references.ts (exécution du vrai code de apps/api/src avec
les valeurs d'exemple des tests). Ce script ajoute, pour chaque cas, le brief rédigé à la main, les
données d'entrée, les mentions obligatoires et les limites de longueur, puis tire le held-out
avec une graine fixe. Stdlib uniquement (Python 3.9+).

Usage : python3 evals/content/cases/extract/build_cases.py   (depuis la racine du dépôt)
"""
import json
import random
import subprocess
from pathlib import Path

HERE = Path(__file__).resolve().parent
CASES = HERE.parent
REPO = CASES.parents[2]
SEED = 20261206  # date de la carte (2026-12-06), fixée une fois pour toutes
BASE_SHA = "2f21a5a3"  # origin/main au moment de l'extraction
SPLITS_DIRS = ("dev", "heldout")

CTX = (
    "Suppernote est un logiciel français pour restaurants : un assistant téléphonique IA qui décroche "
    "à la place du restaurateur et prend les réservations, la réservation en ligne, le plan de salle "
    "et les cartes cadeaux. Tous les textes sont rédigés en français, au vouvoiement (jamais « tu »)."
)
FMT_EMAIL = (
    "Format de sortie : texte brut. Première ligne « Objet : … » (une seule ligne), puis le corps ; "
    "écrivez chaque lien sous la forme « libellé (URL) ». Le logo, le slogan et le pied de page légal "
    "sont ajoutés automatiquement par le gabarit d'envoi : ne les rédigez pas."
)
FMT_EMAIL_PREHEADER = (
    "Format de sortie : texte brut. Première ligne « Objet : … » (une seule ligne), deuxième ligne "
    "« Préheader : … » (texte d'aperçu affiché dans la boîte de réception), puis le corps ; écrivez "
    "chaque lien sous la forme « libellé (URL) ». Le logo, le slogan et le pied de page légal sont "
    "ajoutés automatiquement par le gabarit d'envoi : ne les rédigez pas."
)
FMT_SMS = (
    "Format de sortie : le texte du SMS seul, sans guillemets ni commentaire. Un SMS d'un segment "
    "tient en 160 caractères au plus ; évitez les émojis et remplacez apostrophes et guillemets "
    "typographiques par l'apostrophe droite, sinon le message passe en encodage UCS-2 (70 caractères)."
)
FMT_TEMPLATE = (
    "Format de sortie : le modèle de SMS seul, sans commentaire. Les variables s'écrivent entre "
    "doubles accolades et seront remplacées à l'envoi ; elles comptent comme du texte pour la "
    "longueur."
)

REPO_BASE = "apps/api/src/"
F = {
    "billing": REPO_BASE + "modules/billing/billing-notification-emails.ts",
    "onboarding": REPO_BASE + "modules/restaurants/onboarding-reminder.ts",
    "reputation": REPO_BASE + "modules/reputation/reputation-email.service.ts",
    "confirm_email": REPO_BASE + "modules/reservations/reservation-confirmation-email.ts",
    "gift": REPO_BASE + "modules/gift-cards/gift-card-email.service.ts",
    "waiting": REPO_BASE + "modules/agentic-reservations/emails/waiting-list-promotion.ts",
    "conf_text": REPO_BASE + "shared/messaging/confirmation-text.ts",
    "recovery": REPO_BASE + "shared/queue/workers/call-recovery.worker.ts",
    "guarantee": REPO_BASE + "modules/reservation-payments/reservation-guarantee.sms.ts",
    "legacy": REPO_BASE + "modules/marketing/legacy-reactivation.service.ts",
    "fill": REPO_BASE + "modules/marketing/fill-service.service.ts",
}

BILAN = {"appels_decroches": 47, "reservations_prises": 18, "couverts_reserves": 52}
PLAN_URL = "https://suppernote.com/dashboard/settings#settings-plan"
GIFT_FOOT = (
    "La réservation ne débite pas la carte ; le code se présente au restaurant au moment de régler "
    "l'addition."
)

# id, ref (clé de references.json), canal, type, source, brief, data, must_include
SPECS = [
    {
        "slug": "essai-j3-bilan", "ref": "essai-j3-bilan", "canal": "email", "type": "essai", "src": "billing",
        "brief": (
            CTX + " Rédigez l'e-mail automatique envoyé au restaurateur (le client de Suppernote) "
            "3 jours avant la fin de son essai gratuit de 14 jours, alors qu'aucune carte bancaire n'est "
            "enregistrée et que l'assistant a déjà reçu des appels. Objectif : lui faire mesurer ce que "
            "Suppernote a déjà fait pour lui (bilan chiffré réel de l'essai), puis l'amener à ajouter sa "
            "carte pour que l'assistant continue de répondre. Ton : professionnel, concret, rassurant, sans "
            "pression, sans jargon technique ni superlatifs. À rédiger : l'objet (avec le nom du restaurant) ; "
            "le préheader (une à deux phrases qui résument le bilan et l'enjeu) ; le texte de la pastille "
            "d'en-tête ; le nom du restaurant ; le compte à rebours en jours ; un titre ; une phrase "
            "d'accroche ; le bloc bilan (appels décrochés, réservations prises, couverts réservés) avec son "
            "intitulé ; le bouton d'action (libellé et lien) ; une ligne de réassurance sous le bouton ; une "
            "courte note de bas de message. N'utilisez que les chiffres fournis et accordez le singulier et "
            "le pluriel. " + FMT_EMAIL_PREHEADER
        ),
        "data": {
            "restaurant": "Le Bistrot", "fin_essai": "vendredi 30 octobre", "fin_essai_courte": "30 octobre",
            "jours_restants": 3, "duree_essai_jours": 14, "bilan_essai": BILAN, "lien_bouton": PLAN_URL,
            "faits": [
                "aucun prélèvement avant la date de fin d'essai",
                "formule mensuelle sans engagement",
                "sans carte, l'assistant cesse de décrocher à la date de fin d'essai ; le restaurateur doit alors désactiver chez son opérateur le renvoi de sa ligne vers Suppernote",
                "les réglages du restaurant restent conservés",
            ],
        },
        "must": ["Le Bistrot", "47", "18", "52", "30 octobre", PLAN_URL],
    },
    {
        "slug": "essai-j3-aucun-appel", "ref": "essai-j3-aucun-appel", "canal": "email", "type": "essai", "src": "billing",
        "brief": (
            CTX + " Rédigez l'e-mail automatique envoyé au restaurateur 3 jours avant la fin de son essai "
            "gratuit de 14 jours, sans carte bancaire enregistrée, alors que son numéro Suppernote n'a "
            "encore reçu AUCUN appel. Cause la plus probable : le renvoi d'appel de sa ligne vers le numéro "
            "Suppernote n'est pas encore activé. Objectif : lui faire activer ce renvoi, sans culpabiliser, "
            "puis garder ouverte la possibilité d'ajouter sa carte. Ne présentez aucun bilan chiffré (il n'y a "
            "aucune activité). Ton : concret, rassurant, utile. À rédiger : l'objet (avec le nom du "
            "restaurant) ; le préheader ; le texte de la pastille d'en-tête ; le nom du restaurant ; le "
            "compte à rebours en jours ; un titre ; une phrase d'accroche ; un encadré d'action « à faire "
            "maintenant » (titre et explication) ; le bouton (libellé et lien) ; une ligne de réassurance "
            "sous le bouton. " + FMT_EMAIL_PREHEADER
        ),
        "data": {
            "restaurant": "Le Bistrot", "fin_essai": "vendredi 30 octobre", "fin_essai_courte": "30 octobre",
            "jours_restants": 3, "duree_essai_jours": 14,
            "bilan_essai": {"appels_decroches": 0, "reservations_prises": 0, "couverts_reserves": 0},
            "lien_bouton": PLAN_URL,
            "faits": [
                "aucun prélèvement avant la date de fin d'essai",
                "formule mensuelle sans engagement",
                "une fois le renvoi activé, l'assistant décroche à la place du restaurateur pendant le service dès le premier appel",
            ],
        },
        "must": ["Le Bistrot", "30 octobre", "renvoi", PLAN_URL],
    },
    {
        "slug": "essai-termine-service-suspendu", "ref": "essai-termine-service-suspendu", "canal": "email", "type": "essai", "src": "billing",
        "brief": (
            CTX + " Rédigez l'e-mail automatique envoyé au restaurateur le jour où son essai gratuit se "
            "termine sans qu'une carte ait été ajoutée : l'assistant ne décroche plus. Objectif : lui "
            "rappeler ce que l'assistant a fait pour lui pendant l'essai, l'avertir des conséquences "
            "concrètes pour ses clients, le rassurer sur ses données et l'amener à réactiver l'assistant. "
            "Ton : clair, sérieux, jamais alarmiste ni culpabilisant. À rédiger : l'objet (avec le nom du "
            "restaurant) ; le préheader ; le texte de la pastille d'en-tête (état « en pause ») ; le nom du "
            "restaurant ; un titre ; une phrase d'accroche ; le bloc bilan (appels décrochés, réservations "
            "prises, couverts réservés) avec son intitulé ; deux encadrés (un sur le renvoi de ligne, un sur "
            "la conservation des données) ; le bouton (libellé et lien) ; une ligne de réassurance. "
            + FMT_EMAIL_PREHEADER
        ),
        "data": {
            "restaurant": "Le Bistrot", "origine_fin_de_service": "fin de l'essai gratuit", "bilan_essai": BILAN,
            "lien_bouton": "https://suppernote.com/pricing",
            "faits": [
                "l'assistant ne décroche plus : plus aucune réservation par téléphone via Suppernote pour les clients du restaurant",
                "si la ligne du restaurant est encore renvoyée vers Suppernote, les clients entendent un court message leur demandant de rappeler ; pour qu'ils joignent directement le restaurant, il faut désactiver ce renvoi chez l'opérateur, ou réactiver l'assistant",
                "les réglages, la salle et le fichier client restent en place ; en choisissant une formule, l'assistant reprend immédiatement sans rien reconfigurer",
                "formule mensuelle sans engagement ; reprise immédiate",
            ],
        },
        "must": ["Le Bistrot", "47", "18", "52", "https://suppernote.com/pricing"],
    },
    {
        "slug": "abonnement-termine-service-suspendu", "ref": "abonnement-termine-service-suspendu", "canal": "email", "type": "facturation", "src": "billing",
        "brief": (
            CTX + " Rédigez l'e-mail automatique envoyé au restaurateur lorsque son ABONNEMENT payant "
            "Suppernote vient de se terminer (résiliation, pas fin d'essai) : l'assistant ne décroche plus. "
            "Il n'y a aucune activité à rappeler : n'affichez pas de bilan chiffré. Objectif : l'informer "
            "des conséquences pour ses clients, le rassurer sur la conservation de ses données et "
            "l'amener à réactiver l'assistant. Ton : clair, sérieux, sans reproche. À rédiger : l'objet (avec "
            "le nom du restaurant) ; le préheader ; le texte de la pastille d'en-tête (état « en pause ») ; "
            "le nom du restaurant ; un titre ; une phrase d'accroche ; deux encadrés (renvoi de ligne, "
            "conservation des données) ; le bouton (libellé et lien) ; une ligne de réassurance. "
            + FMT_EMAIL_PREHEADER
        ),
        "data": {
            "restaurant": "Le Bistrot", "origine_fin_de_service": "fin d'un abonnement payant (résiliation)",
            "bilan_essai": {"appels_decroches": 0, "reservations_prises": 0, "couverts_reserves": 0},
            "lien_bouton": "https://suppernote.com/pricing",
            "faits": [
                "l'assistant ne décroche plus : plus aucune réservation par téléphone via Suppernote pour les clients du restaurant",
                "si la ligne du restaurant est encore renvoyée vers Suppernote, les clients entendent un court message leur demandant de rappeler ; pour qu'ils joignent directement le restaurant, il faut désactiver ce renvoi chez l'opérateur, ou réactiver l'assistant",
                "les réglages, la salle et le fichier client restent en place ; en choisissant une formule, l'assistant reprend immédiatement sans rien reconfigurer",
                "formule mensuelle sans engagement ; reprise immédiate",
            ],
        },
        "must": ["Le Bistrot", "https://suppernote.com/pricing"],
    },
    {
        "slug": "onboarding-salle-horaires", "ref": "onboarding-salle-horaires", "canal": "email", "type": "onboarding", "src": "onboarding",
        "brief": (
            CTX + " Rédigez l'e-mail de relance envoyé automatiquement 3 jours après la création du compte à "
            "un restaurateur qui n'a pas fini de configurer sa salle. L'état réel au moment de l'envoi : la "
            "prochaine étape non terminée concerne ses horaires de réservation. Objectif : lui faire "
            "reprendre la configuration là où il s'est arrêté, en deux ou trois phrases. Contraintes de "
            "contenu : ne citez aucun nombre d'étapes (« 2 sur 5 »…), ne parlez pas de Google Agenda, ne "
            "promettez pas que l'équipe Suppernote va l'appeler. Ton : bienveillant, bref, utile. À rédiger : "
            "l'objet (avec le nom du restaurant) ; un titre ; deux courts paragraphes ; le bouton (libellé et "
            "lien). " + FMT_EMAIL
        ),
        "data": {
            "restaurant": "Chez Suppernote", "declencheur": "relance automatique à J+3 sans progression de l'inscription",
            "prochaine_etape_manquante": "les horaires de réservation du restaurant",
            "lien_bouton": "https://suppernote.com/onboarding",
            "faits": [
                "la « salle » regroupe les horaires, les tables et les règles de réservation",
                "les mêmes réglages de salle servent aux deux canaux : appels téléphoniques et réservations web",
                "elle ne se règle qu'une seule fois",
            ],
        },
        "must": ["Chez Suppernote", "horaires", "https://suppernote.com/onboarding"],
    },
    {
        "slug": "onboarding-deux-canaux", "ref": "onboarding-deux-canaux", "canal": "email", "type": "onboarding", "src": "onboarding",
        "brief": (
            CTX + " Rédigez l'e-mail de relance envoyé automatiquement 3 jours après la création du compte à "
            "un restaurateur dont la salle est entièrement configurée et dont le numéro Suppernote est "
            "attribué, mais qui n'a activé aucun des deux canaux obligatoires pour ouvrir son espace : le "
            "téléphone (assistant vocal) et la réservation en ligne. Il peut les activer dans l'ordre de son "
            "choix. Objectif : lui faire choisir un canal à activer. Contraintes de contenu : aucun nombre "
            "d'étapes, pas de Google Agenda, pas de promesse d'appel de la part de l'équipe Suppernote. Ton : "
            "bref, positif (la salle est prête). À rédiger : l'objet (avec le nom du restaurant) ; un titre ; "
            "un paragraphe ; le bouton (libellé et lien). " + FMT_EMAIL
        ),
        "data": {
            "restaurant": "Chez Suppernote", "declencheur": "relance automatique à J+3 sans progression de l'inscription",
            "canaux_restants": ["le téléphone", "la réservation en ligne"],
            "lien_bouton": "https://suppernote.com/onboarding?step=canaux",
        },
        "must": ["Chez Suppernote", "téléphone", "réservation en ligne", "https://suppernote.com/onboarding?step=canaux"],
    },
    {
        "slug": "onboarding-un-canal-en-ligne", "ref": "onboarding-un-canal-en-ligne", "canal": "email", "type": "onboarding", "src": "onboarding",
        "brief": (
            CTX + " Rédigez l'e-mail de relance envoyé automatiquement 3 jours après la création du compte à "
            "un restaurateur dont la salle est configurée, qui a déjà activé le téléphone mais pas la "
            "réservation en ligne : il ne lui reste qu'UN canal à activer pour ouvrir son espace. Le lien "
            "doit l'amener directement à l'étape en cours de ce canal. Contraintes de contenu : ne "
            "mentionnez que le canal restant, aucun nombre d'étapes, pas de Google Agenda, pas de promesse "
            "d'appel de la part de l'équipe Suppernote. Ton : bref, positif. À rédiger : l'objet (avec le nom "
            "du restaurant) ; un titre ; une phrase ; le bouton (libellé et lien). " + FMT_EMAIL
        ),
        "data": {
            "restaurant": "Chez Suppernote", "declencheur": "relance automatique à J+3 sans progression de l'inscription",
            "canaux_restants": ["la réservation en ligne"], "etape_a_rouvrir": "connect-identity",
            "lien_bouton": "https://suppernote.com/onboarding?step=connect-identity",
        },
        "must": ["Chez Suppernote", "réservation en ligne", "https://suppernote.com/onboarding?step=connect-identity"],
    },
    {
        "slug": "onboarding-assistant-attend", "ref": "onboarding-assistant-attend", "canal": "email", "type": "relance", "src": "onboarding",
        "brief": (
            CTX + " Rédigez l'e-mail de relance envoyé automatiquement 7 jours après la création du compte à "
            "un restaurateur qui a terminé toute la configuration mais n'a jamais validé d'appel test. "
            "Objectif : lui faire appeler lui-même son numéro Suppernote pour entendre son assistant, puis lui "
            "rappeler que, pour que ses clients tombent sur l'assistant, il doit renvoyer les appels de sa "
            "ligne vers ce numéro depuis son opérateur. Affichez le numéro au format national français avec "
            "des espaces. Contraintes de contenu : pas de promesse d'appel de la part de l'équipe Suppernote. "
            "Ton : encourageant, très bref. À rédiger : l'objet (avec le nom du restaurant) ; un titre ; deux "
            "courts paragraphes ; le bouton (libellé et lien). " + FMT_EMAIL
        ),
        "data": {
            "restaurant": "Chez Suppernote", "declencheur": "relance automatique à J+7, parcours terminé, aucun appel test validé",
            "numero_suppernote_e164": "+33451221999", "lien_bouton": "https://suppernote.com/dashboard",
        },
        "must": ["Chez Suppernote", "04 51 22 19 99", "https://suppernote.com/dashboard"],
    },
    {
        "slug": "reputation-retour-prive", "ref": "reputation-retour-prive", "canal": "email", "type": "reputation", "src": "reputation",
        "brief": (
            CTX + " Rédigez l'e-mail envoyé 24 heures après une visite honorée à un client d'un restaurant "
            "pour lui demander un retour PRIVÉ sur sa visite. C'est un message de service : aucune publicité, "
            "aucun lien vers Google ou une autre plateforme d'avis, aucune redirection selon la note donnée. "
            "Le retour n'est transmis qu'à l'équipe du restaurant, qui s'en sert pour améliorer l'accueil ; "
            "dites-le au client. Le prénom du client n'est pas connu : salutation sans nom. Le message doit "
            "comporter un lien pour partager le retour et, séparé, un lien pour ne plus recevoir ces demandes "
            "(obligatoire). Ton : simple, courtois, court. L'objet doit tenir sur une ligne et nommer le "
            "restaurant. " + FMT_EMAIL
        ),
        "data": {
            "restaurant": "Bistrot", "delai_apres_visite": "24 heures",
            "lien_partager_le_retour": "https://api.suppernote.com/reputation/respond#TOKEN_EXEMPLE",
            "lien_ne_plus_recevoir": "https://api.suppernote.com/reputation/unsubscribe#TOKEN_EXEMPLE",
        },
        "must": [
            "Bistrot", "https://api.suppernote.com/reputation/respond#TOKEN_EXEMPLE",
            "https://api.suppernote.com/reputation/unsubscribe#TOKEN_EXEMPLE",
        ],
    },
    {
        "slug": "confirmation-reservation-email", "ref": "confirmation-reservation-email", "canal": "email", "type": "confirmation", "src": "confirm_email",
        "brief": (
            CTX + " Rédigez l'e-mail de confirmation envoyé au client qui vient de réserver une table en "
            "ligne (page web du restaurant). C'est un message transactionnel : AUCUNE offre ni publicité dans "
            "le corps. Il doit rappeler le restaurant, la date, l'heure et le nombre de personnes, dire "
            "comment modifier ou annuler (lien de gestion de la réservation, ou appeler le restaurant), "
            "puis, en pied de message et très discrètement (petite ligne, pas un argument de vente), "
            "proposer de recevoir les offres et actualités du restaurant via le lien de consentement "
            "fourni. L'objet tient sur une ligne et nomme le restaurant. Ton : sobre, factuel. "
            + FMT_EMAIL
        ),
        "data": {
            "restaurant": "Chez Suppernote", "date": "mardi 27 octobre 2099", "heure": "19:30", "personnes": 2,
            "lien_gestion_reservation": "https://suppernote.com/r#EXEMPLE_JETON.EXEMPLE_SIGNATURE",
            "lien_consentement_offres": "https://api.suppernote.com/marketing/consent#TOKEN_EXEMPLE",
        },
        "must": [
            "Chez Suppernote", "mardi 27 octobre 2099", "19:30", "2 personnes",
            "https://suppernote.com/r#EXEMPLE_JETON.EXEMPLE_SIGNATURE",
            "https://api.suppernote.com/marketing/consent#TOKEN_EXEMPLE",
        ],
    },
    {
        "slug": "cadeau-recu-expediteur", "ref": "cadeau-recu-expediteur", "canal": "email", "type": "cadeau", "src": "gift",
        "brief": (
            CTX + " Rédigez l'e-mail de reçu envoyé à la personne qui vient d'ACHETER une carte cadeau pour "
            "un restaurant (l'expéditeur). Il confirme l'achat, récapitule le montant, le destinataire, "
            "l'occasion et rappelle le message personnel qui accompagne la carte, puis remercie. Le code de la "
            "carte n'y figure pas (il est envoyé séparément au destinataire). Ton : simple, chaleureux, "
            "sobre. L'objet nomme le restaurant. " + FMT_EMAIL
        ),
        "data": {
            "restaurant": "Chez Suppernote", "expediteur": "Alice", "destinataire": "Bob", "montant": "100€",
            "occasion": "Anniversaire", "message_personnel": "Bon anniversaire !",
        },
        "must": ["Alice", "Bob", "100€", "Chez Suppernote", "Anniversaire", "Bon anniversaire !"],
    },
    {
        "slug": "cadeau-recu-destinataire", "ref": "cadeau-recu-destinataire", "canal": "email", "type": "cadeau", "src": "gift",
        "brief": (
            CTX + " Rédigez l'e-mail envoyé à la personne qui REÇOIT une carte cadeau pour un restaurant (le "
            "bénéficiaire). Il annonce le cadeau, qui l'offre et pour quel montant, cite le message "
            "personnel, affiche le code cadeau bien en évidence (code court en grand, puis la référence "
            "complète en petit), propose de télécharger la carte en PDF et de consulter le solde / réserver "
            "une table, et rappelle la règle d'usage : " + GIFT_FOOT + " Ton : festif mais sobre, une "
            "touche de chaleur (un seul émoji autorisé dans le titre). L'objet indique le montant et nomme "
            "le restaurant. " + FMT_EMAIL
        ),
        "data": {
            "restaurant": "Chez Suppernote", "expediteur": "Alice", "destinataire": "Bob", "montant": "100€",
            "message_personnel": "Bon anniversaire !", "code_court": "SKR-TEST-01", "reference_complete": "gc_full_long_id_123",
            "lien_pdf": "https://cdn.example.com/gc-1.pdf", "lien_solde_et_reservation": "https://suppernote.com/gift-card/SKR-TEST-01",
        },
        "must": [
            "Bob", "Alice", "100€", "Chez Suppernote", "Bon anniversaire !", "SKR-TEST-01", "gc_full_long_id_123",
            "https://cdn.example.com/gc-1.pdf", "https://suppernote.com/gift-card/SKR-TEST-01",
        ],
    },
    {
        "slug": "cadeau-cagnotte-prete", "ref": "cadeau-cagnotte-prete", "canal": "email", "type": "cadeau", "src": "gift",
        "brief": (
            CTX + " Rédigez l'e-mail envoyé au bénéficiaire d'une CAGNOTTE collective lorsque le créateur "
            "la clôture : le total collecté devient une carte cadeau pour un restaurant. Il annonce que la "
            "cagnotte est prête et close, détaille le total collecté, la commission Suppernote et le montant "
            "final de la carte, affiche le code (code court en grand, référence complète en petit), propose "
            "le PDF et le lien pour consulter le solde et réserver, et rappelle la règle d'usage : "
            + GIFT_FOOT + " Ton : festif mais sobre (un seul émoji autorisé dans le titre). L'objet indique le "
            "montant final et nomme le restaurant. " + FMT_EMAIL
        ),
        "data": {
            "restaurant": "Chez Suppernote", "beneficiaire": "Bob", "titre_cagnotte": "Cagnotte Bob",
            "total_collecte": "120€", "commission_suppernote": "6€", "montant_carte_cadeau": "114€",
            "code_court": "SKR-TEST-02", "reference_complete": "cg-full", "lien_pdf": "https://cdn.example.com/cg.pdf",
            "lien_solde_et_reservation": "https://suppernote.com/gift-card/SKR-TEST-02",
        },
        "must": [
            "Bob", "Cagnotte Bob", "120€", "6€", "114€", "Chez Suppernote", "SKR-TEST-02", "cg-full",
            "https://cdn.example.com/cg.pdf", "https://suppernote.com/gift-card/SKR-TEST-02",
        ],
    },
    {
        "slug": "cadeau-expiration-proche", "ref": "cadeau-expiration-proche", "canal": "email", "type": "cadeau", "src": "gift",
        "brief": (
            CTX + " Rédigez l'e-mail de rappel envoyé au bénéficiaire d'une carte cadeau lorsque sa date "
            "d'expiration approche et qu'il lui reste du solde. Il rappelle le restaurant, la date "
            "d'expiration, le solde restant et le code, invite à utiliser le code lors d'une prochaine "
            "réservation, propose de télécharger la carte et indique quoi faire s'il ne peut pas l'utiliser "
            "avant l'expiration (contacter directement le restaurant). Ton : aimable, informatif, sans "
            "pression. L'objet signale l'expiration prochaine et nomme le restaurant. " + FMT_EMAIL
        ),
        "data": {
            "restaurant": "Chez Suppernote", "destinataire": "Bob", "date_expiration": "31 décembre 2026",
            "solde_restant": "75€", "montant_initial": "100€", "code_court": "SKR-TEST-01",
            "lien_pdf": "https://api.suppernote.com/public/gift-cards/SKR-TEST-01/pdf",
        },
        "must": [
            "Bob", "Chez Suppernote", "31 décembre 2026", "75€", "SKR-TEST-01",
            "https://api.suppernote.com/public/gift-cards/SKR-TEST-01/pdf",
        ],
    },
    {
        "slug": "cadeau-remboursement-expediteur", "ref": "cadeau-remboursement-expediteur", "canal": "email", "type": "cadeau", "src": "gift",
        "brief": (
            CTX + " Rédigez l'e-mail envoyé à l'acheteur d'une carte cadeau lorsque cette carte est "
            "remboursée (annulation). Il confirme le remboursement, rappelle la carte concernée (code "
            "court) et le montant remboursé. Précisez le délai : 5 à 10 jours ouvrés, l'argent revenant par le "
            "moyen de paiement utilisé lors de l'achat. Ton : clair, rassurant, très court. L'objet "
            "mentionne le remboursement de la carte cadeau et nomme le restaurant. " + FMT_EMAIL
        ),
        "data": {
            "restaurant": "Chez Suppernote", "acheteur": "Alice", "code_court": "SKR-TEST-01",
            "montant_rembourse": "50€", "delai_jours_ouvres": "5 à 10", "destination": "moyen de paiement utilisé lors de l'achat",
        },
        "must": ["Alice", "Chez Suppernote", "SKR-TEST-01", "50€", "5 à 10 jours ouvrés"],
    },
    {
        "slug": "cadeau-contribution-confirmee", "ref": "cadeau-contribution-confirmee", "canal": "email", "type": "cadeau", "src": "gift",
        "brief": (
            CTX + " Rédigez l'e-mail envoyé à une personne qui vient de CONTRIBUER à une cagnotte collective "
            "destinée à offrir une carte cadeau à quelqu'un dans un restaurant. Il confirme la contribution "
            "(montant, intitulé de la cagnotte, bénéficiaire, restaurant) et explique la suite : la cagnotte "
            "reste ouverte jusqu'à ce que son créateur la clôture ; le total récolté deviendra alors une "
            "carte cadeau que le bénéficiaire pourra dépenser au restaurant. Ton : reconnaissant, simple, bref. L'objet "
            "confirme la contribution et reprend l'intitulé de la cagnotte. " + FMT_EMAIL
        ),
        "data": {
            "restaurant": "Chez Suppernote", "contributeur": "Charlie", "montant_contribution": "25€",
            "titre_cagnotte": "Cagnotte Bob", "beneficiaire": "Bob",
        },
        "must": ["Charlie", "25€", "Cagnotte Bob", "Bob", "Chez Suppernote"],
    },
    {
        "slug": "liste-attente-sms", "ref": "liste-attente-sms", "canal": "sms", "type": "confirmation", "src": "waiting",
        "brief": (
            CTX + " Rédigez le SMS envoyé à un client inscrit sur la liste d'attente d'un restaurant : une "
            "table vient de se libérer et sa réservation est CONFIRMÉE automatiquement. Le SMS commence par "
            "le nom du restaurant, donne la date, l'heure et le nombre de personnes, et dit comment modifier "
            "ou annuler (en appelant le restaurant, dont le numéro est fourni). Un seul segment. "
            + FMT_SMS
        ),
        "data": {
            "restaurant": "Chez Suppernote", "date": "mercredi 14 janvier", "heure": "20:30", "personnes": 4,
            "telephone_restaurant": "+33123456789",
        },
        "must": ["Chez Suppernote", "mercredi 14 janvier", "20:30", "4", "+33123456789"],
    },
    {
        "slug": "liste-attente-email", "ref": "liste-attente-email", "canal": "email", "type": "confirmation", "src": "waiting",
        "brief": (
            CTX + " Rédigez l'e-mail envoyé à un client inscrit sur la liste d'attente d'un restaurant : une "
            "table vient de se libérer et sa réservation est CONFIRMÉE automatiquement. L'e-mail annonce la "
            "bonne nouvelle, rappelle restaurant, date, heure et nombre de personnes, et dit comment modifier "
            "ou annuler (en appelant le restaurant, dont le numéro est fourni). L'objet nomme le "
            "restaurant et indique que la table est confirmée. Ton : chaleureux, bref. " + FMT_EMAIL
        ),
        "data": {
            "restaurant": "Chez Suppernote", "date": "mercredi 14 janvier", "heure": "20:30", "personnes": 4,
            "telephone_restaurant": "+33123456789",
        },
        "must": ["Chez Suppernote", "mercredi 14 janvier", "20:30", "4 personnes", "+33123456789"],
    },
    {
        "slug": "sms-confirmation-sans-lien", "ref": "sms-confirmation-sans-lien", "canal": "sms", "type": "confirmation", "src": "conf_text",
        "brief": (
            CTX + " Rédigez le SMS de confirmation envoyé à un client dont la réservation vient d'être prise "
            "au téléphone. Aucun lien de gestion n'est disponible : pour annuler, il faut appeler le "
            "restaurant. Le SMS doit tenir en un segment dans l'alphabet SMS standard : écrivez SANS accents "
            "ni caractères spéciaux (ASCII). Date au format jj/mm/aaaa, heure au format hh:mm. Ton : télégraphique, "
            "factuel. " + FMT_SMS
        ),
        "data": {"restaurant": "Chez Suppernote", "date": "18/10/2026", "heure": "19:00", "personnes": 4},
        "must": ["Chez Suppernote", "18/10/2026", "19:00", "4"],
    },
    {
        "slug": "cadeau-contribution-createur", "ref": "cadeau-contribution-createur", "canal": "email", "type": "cadeau", "src": "gift",
        "brief": (
            CTX + " Rédigez l'e-mail envoyé au CRÉATEUR d'une cagnotte collective (destinée à offrir une carte "
            "cadeau dans un restaurant) chaque fois qu'une personne y contribue. Il annonce la nouvelle "
            "contribution (qui, combien, pour quelle cagnotte et quel bénéficiaire) et rappelle que le "
            "créateur peut clore la cagnotte quand il le souhaite depuis son espace Suppernote. Ton : "
            "enthousiaste mais sobre, très court (un émoji maximum dans le titre). L'objet reprend l'intitulé "
            "de la cagnotte et le montant ajouté. " + FMT_EMAIL
        ),
        "data": {
            "restaurant": "Chez Suppernote", "createur": "Bob", "contributeur": "Alice", "montant_contribution": "30€",
            "titre_cagnotte": "Cagnotte Bob", "beneficiaire": "Bob",
        },
        "must": ["Bob", "Alice", "30€", "Cagnotte Bob"],
    },
    {
        "slug": "sms-recuperation-appel-lien", "ref": "sms-recuperation-appel-lien", "canal": "sms", "type": "relance", "src": "recovery",
        "brief": (
            CTX + " Rédigez le SMS unique envoyé à un appelant qui voulait réserver mais dont la réservation "
            "n'a pas abouti pendant l'appel (l'assistant n'a pas pu la finaliser). Il commence par une "
            "salutation avec le prénom, dit que la réservation chez le restaurant n'est pas confirmée et "
            "donne le lien de réservation en ligne pour la finaliser. Un seul segment. Ton : poli, direct, "
            "sans excuse excessive. " + FMT_SMS
        ),
        "data": {
            "prenom_client": "Jean", "restaurant": "Chez Suppernote",
            "lien_reservation_en_ligne": "https://suppernote.com/restaurant/chez-sokar-demo/book",
        },
        "must": ["Jean", "Chez Suppernote", "https://suppernote.com/restaurant/chez-sokar-demo/book"],
    },
    {
        "slug": "sms-recuperation-appel-telephone", "ref": "sms-recuperation-appel-telephone", "canal": "sms", "type": "relance", "src": "recovery",
        "brief": (
            CTX + " Rédigez le SMS unique envoyé à un appelant qui voulait réserver mais dont la réservation "
            "n'a pas abouti pendant l'appel. Le prénom de l'appelant est inconnu (salutation sans prénom) et "
            "le restaurant n'a pas de page de réservation en ligne : le SMS dit que la réservation n'est pas "
            "confirmée et invite à appeler le restaurant au numéro fourni ou à rappeler. Un seul segment. "
            + FMT_SMS
        ),
        "data": {"prenom_client": None, "restaurant": "Chez Suppernote", "telephone_restaurant": "+33123456789"},
        "must": ["Chez Suppernote", "+33123456789"],
    },
    {
        "slug": "sms-garantie-carte-expiree", "ref": "sms-garantie-carte-expiree", "canal": "sms", "type": "autre", "src": "guarantee",
        "brief": (
            CTX + " Rédigez le SMS envoyé à un client dont la réservation exigeait une garantie par carte "
            "bancaire (empreinte, sans débit) et qui n'a pas enregistré sa carte dans le délai : la "
            "réservation est annulée automatiquement et la table libérée. Le SMS commence par le nom du "
            "restaurant, rappelle la date et l'heure de la réservation annulée (date jj/mm/aaaa, heure au "
            "format 19h30) et invite à contacter le restaurant pour réserver de nouveau. Un seul segment. "
            "Ton : factuel, courtois. " + FMT_SMS
        ),
        "data": {"restaurant": "Chez Test", "date": "20/11/2026", "heure": "19h30", "personnes": 4},
        "must": ["Chez Test", "20/11/2026", "19h30"],
    },
    {
        "slug": "sms-reactivation-modele", "ref": "sms-reactivation-modele", "canal": "sms", "type": "relance", "src": "legacy",
        "brief": (
            CTX + " Rédigez le MODÈLE de SMS marketing de réactivation d'un client qui n'est pas revenu au "
            "restaurant depuis longtemps. Le modèle commence par une salutation avec le prénom, dit que le "
            "restaurant serait ravi de le revoir (sans offre ni remise), donne le lien de réservation et "
            "termine par le lien de désinscription, obligatoire dans tout message marketing. Variables "
            "autorisées (et seules autorisées) : {{customer.firstName}}, {{restaurant.name}}, "
            "{{reservationLink}}, {{unsubscribeUrl}}. Ton : chaleureux, simple. " + FMT_TEMPLATE
        ),
        "data": {
            "variables_autorisees": {
                "{{customer.firstName}}": "Alice", "{{restaurant.name}}": "Chez Suppernote",
                "{{reservationLink}}": "lien de réservation en ligne propre au client",
                "{{unsubscribeUrl}}": "lien de désinscription propre au client",
            },
        },
        "must": ["{{customer.firstName}}", "{{restaurant.name}}", "{{reservationLink}}", "{{unsubscribeUrl}}"],
    },
    {
        "slug": "sms-places-libres-modele", "ref": "sms-places-libres-modele", "canal": "sms", "type": "relance", "src": "fill",
        "brief": (
            CTX + " Rédigez le MODÈLE de SMS marketing par défaut proposé au restaurateur pour remplir un "
            "service creux (midi ou soir) : il prévient un client qu'une table est disponible pour ce "
            "service. Aucune promotion, aucune remise : seulement l'information, le lien de réservation et la "
            "possibilité de se désinscrire. La mention « STOP » doit précéder le lien de désinscription, "
            "obligatoire. Variables autorisées (et seules autorisées) : {{customer.firstName}}, "
            "{{restaurant.name}}, {{reservationLink}}, {{unsubscribeUrl}}. Ton : direct, courtois. "
            + FMT_TEMPLATE
        ),
        "data": {
            "variables_autorisees": {
                "{{customer.firstName}}": "Alice", "{{restaurant.name}}": "Chez Suppernote",
                "{{reservationLink}}": "lien de réservation en ligne propre au client",
                "{{unsubscribeUrl}}": "lien de désinscription propre au client",
            },
        },
        "must": ["{{customer.firstName}}", "{{restaurant.name}}", "{{reservationLink}}", "STOP", "{{unsubscribeUrl}}"],
    },
]


def sha7(path):
    out = subprocess.run(
        ["git", "log", "-1", "--abbrev=7", "--format=%h", BASE_SHA, "--", path],
        cwd=str(REPO), capture_output=True, text=True, check=True,
    )
    return out.stdout.strip()


def round_up(value, step):
    return int(-(-value // step) * step)


def length_for(canal, reference, template):
    if canal == "sms":
        n = len(reference)
        if template:
            return {"sms_max_chars": 306}
        return {"sms_max_chars": 160 if n <= 160 else 306}
    first, _, rest = reference.partition("\n")
    subject = first.replace("Objet : ", "", 1)
    body = rest.lstrip("\n")
    subject_max = 70 if len(subject) <= 70 else 90 if len(subject) <= 90 else 110
    body_max = max(600, round_up(len(body) * 1.5, 100))
    return {"subject_max": subject_max, "body_max_chars": body_max}


def draw_heldout(cases):
    """Tirage stratifié à graine fixe : 5 cas, ≥2 e-mails, ≥2 SMS, ≥4 types, ≤1 cas par fichier source."""
    rng = random.Random(SEED)
    ids = sorted(c["id"] for c in cases)
    by_id = {c["id"]: c for c in cases}
    for attempt in range(1, 10000):
        pick = rng.sample(ids, 5)
        canaux = [by_id[i]["canal"] for i in pick]
        types = {by_id[i]["type"] for i in pick}
        files = [by_id[i]["source"]["ref"].split("@")[0] for i in pick]
        if (
            canaux.count("email") >= 2
            and canaux.count("sms") >= 2
            and len(types) >= 4
            and len(set(files)) == 5
        ):
            return sorted(pick), attempt
    raise SystemExit("tirage impossible")


def main():
    refs = json.loads((HERE / "references.json").read_text(encoding="utf-8"))
    used = set()
    cases = []
    for index, spec in enumerate(SPECS, start=1):
        reference = refs[spec["ref"]]["reference"]
        used.add(spec["ref"])
        path = F[spec["src"]]
        template = spec["slug"].endswith("-modele")
        cases.append(
            {
                "id": "c%02d-%s" % (index, spec["slug"]),
                "split": "dev",
                "canal": spec["canal"],
                "type": spec["type"],
                "source": {"kind": "repo-template", "ref": "%s@%s" % (path, sha7(path))},
                "brief": spec["brief"],
                "data": {"variables": spec["data"]},
                "must_include": spec["must"],
                "length": length_for(spec["canal"], reference, template),
                "reference": reference,
            }
        )
    unused = sorted(set(refs) - used)
    if unused:
        print("références non utilisées :", ", ".join(unused))
    heldout, attempt = draw_heldout(cases)
    for split in SPLITS_DIRS:
        for old in (CASES / split).glob("c*.json"):
            old.unlink()
    for case in cases:
        case["split"] = "heldout" if case["id"] in heldout else "dev"
        folder = CASES / case["split"]
        folder.mkdir(parents=True, exist_ok=True)
        (folder / (case["id"] + ".json")).write_text(
            json.dumps(case, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
        )
    print("seed=%d tirage_n=%d heldout=%s" % (SEED, attempt, ", ".join(heldout)))


if __name__ == "__main__":
    main()

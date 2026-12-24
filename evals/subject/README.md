# Évaluation de l'objet d'e-mail — harnais comparatif hors ligne

Mesure **l'objet** d'un e-mail Suppernote produit par un modèle (`genere`) contre
l'objet réellement livré par le code (`ref-code`). Le corps, les faits, les montants,
les dates, les liens et les CTA restent produits par le code : ce harnais ne les
évalue pas et ne les régénère pas.

Python 3, bibliothèque standard uniquement. Aucun appel modèle n'est fait par
`--inventory` ni par `--self-check`.

```sh
python3 evals/subject/run.py --inventory
python3 evals/subject/run.py --self-check --split dev
python3 evals/subject/run.py --self-check --split heldout
python3 -m unittest discover -s evals/subject/tests
```

Codes de sortie : `0` terminé, `1` fuite held-out, `2` configuration (plafond hors
bornes inclus), `3` campagne incomplète ou arrêtée — un rapport partiel est écrit, `4`
authentification / repli de modèle refusé.

## Corpus, exclusions et puissance

Le corpus est celui de `evals/content/cases` (25 cas) : **15 e-mails dev / 5 SMS dev**
et **3 e-mails held-out / 2 SMS held-out**. Le filtre e-mail est un comportement
technique du corpus, **pas une validation de sa taille pour la mesure réelle**.
Aucun cas n'est ajouté, aucun split n'est redistribué.

Le SMS est **non applicable**, jamais un FAIL : aucun SMS n'est généré, aucun objet de
référence SMS n'est fabriqué, aucun jugement SMS n'est demandé. L'inventaire les compte
à part (`non_applicable_by_canal`).

Deux constats mesurés sur ce corpus, à lire avant tout chiffre :

- `c01` et `c02` (dev) partagent le même objet de référence : ce sont deux variantes du
  même e-mail. Ils ne comptent donc pas comme deux observations indépendantes.
- **Le sujet held-out `c03` est identique à l'objet de référence dev `c04`.** Le
  held-out est donc bloqué (`--self-check --split heldout` sort en 1) tant que le lead
  n'a pas tranché : aucune mesure held-out n'est défendable sur cette paire.

## `ref-code`

Première ligne de la référence, préfixe `Objet : ` retiré et **rien d'autre** : pas de
`strip()`, pas de normalisation d'espaces. Une fixture e-mail sans cette première ligne
lève une erreur explicite (`FixtureError`) au chargement, jamais un objet vide.

## `genere`

Texte brut renvoyé par le modèle, sans réécriture après production. Le rapport conserve
un SHA-256 du texte brut et la vue privée (ci-dessous) comme objet affiché. Un objet
vide est une erreur d'appel (`AdapterError`), pas un FAIL.

## Prompt de génération

`prompts/baseline.md` ne contient que la consigne : une ligne ≤ 70 caractères, sans
préfixe ni guillemets, sans corps, sans lien ni CTA supplémentaire, chiffres et dates
seulement s'ils figurent dans `data`, rien d'inventé. **Aucun exemple tiré du corpus**,
aucun id, aucune référence. Le message utilisateur est un JSON `{brief, data}` déjà
passé par la vue privée.

## Vue privée (coordonnées et identifiants)

Appliquée de façon déterministe au brief, à `data` et aux deux objets, donc identique
pour les deux bras. Le nom de champ est comparé **par jetons** (camelCase séparé), pas
par sous-chaîne :

- jetons de contact (`telephone`, `tel`, `e164`, `email`, `mail`, `adresse`…) → `[coordonnée masquée]` ;
- jetons d'identifiant (`code`, `id`, `token`, `uuid`, `hash`, `reference_complete`) → `[identifiant masqué]` ;
- jetons de lien (`lien`, `url`, `link`, y compris `{{reservationLink}}`) et URL brutes → `[lien fourni]` ;
- téléphones, e-mails et jetons opaques présents dans les textes → marqueurs ci-dessus.

Ce choix corrige un faux positif vérifié : `prenom_client` contient la sous-chaîne
« lien » de « client » et était remplacé en bloc par `[lien fourni]`. Seul un jeton
entier déclenche désormais le masquage.

Motif vérifié : `c08` contient un numéro national fixe de fixture de test **non garanti
fictif au sens ARCEP** (voir `cases/INVENTORY.md`), et `c18` un numéro de test. Aucun
numéro de fixture n'est recopié dans ce dépôt ni dans un rapport. Les noms
(`Chez Suppernote`, `Le Bistrot`, `Alice`, `Bob`, `Charlie`) sont des noms de démo : ils
ne sont **pas** masqués, sinon le juge ne pourrait plus vérifier un détail pourtant
fourni et le bras code serait pénalisé à tort. `rubric.json` et `prompts/baseline.md`
sont alignés sur ce contrat (plus de `[nom masqué]` annoncé).

La transformation est la même pour les deux bras ; aucun texte brut n'est écrit dans le
rapport. Si un objet de référence contenait lui-même une donnée masquée, le harnais
s'arrête (`FixtureError`) au lieu de noter S2 sur une vue biaisée — ce cas ne se produit
sur aucune des 18 références e-mail actuelles.

## Juge

La campagne reçoit **deux objets distincts** : `execute_campaign(split, producer, judge=judge)`
génère avec `producer.generate` et note avec `judge.judge`. Le juge n'est jamais déduit du
producteur (aucun objet combiné hors des tests), la campagne n'appelle jamais
`producer.judge`, et `report.judge` porte le modèle du juge réellement utilisé. Seul le
producteur peut être facturé : `billable` et `max_output_tokens` sont lus sur lui.

Un appel de juge reçoit **l'objet + le même brief/data que la génération + S4/S5**.
Rien d'autre : ni identité de la passe, ni objet concurrent, ni référence complète, ni
métadonnée de bras. Même prompt et même nombre de jugements pour les deux bras
(`runs` répétitions indépendantes chacun).

Réponse attendue : JSON strict, sans Markdown, exactement
`{"S4_information_utile": {"verdict": "PASS|FAIL", "justification": "…"}, "S5_ton": {…}}`.
Une réponse invalide, vide ou hors forme produit `JUDGE_ERROR`, compté à part dans
`results.judge_errors` (+ `judge_errors_total`), **jamais converti en PASS ou FAIL**, sans
retry : la paire devient incomplète et sort des dénominateurs. Un `JUDGE_ERROR` ne
réécrit jamais le global ; `_global` exige exactement les cinq critères, sinon `None`.

Une erreur d'appel producteur est également une erreur technique, hors taux. Trois
erreurs de génération **ou** trois erreurs de juge consécutives arrêtent la campagne ;
une erreur d'authentification, un repli de modèle ou une erreur de configuration
l'arrêtent immédiatement. Tout message d'erreur fournisseur est expurgé
(`_redact_text`) avant d'être stocké : ni e-mail, ni téléphone, ni URL dans l'artefact.

## Critères

| Critère                | Méthode      | Règle                                                                                                                                                                                                       |
| ---------------------- | ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `S1_format`            | déterministe | une ligne non vide, ≤ 70 caractères, sans guillemets ni préfixe `Objet :`/`Subject :` ; apostrophes françaises autorisées ; le texte brut n'est pas réécrit                                                 |
| `S2_chiffres_fideles`  | déterministe | chaque nombre et chaque date complète de l'objet vient de `data` (le brief n'est jamais une source) ; une date recombinée échoue ; les fragments d'une date complète ne passent pas pour une date partielle |
| `S3_aucune_promesse`   | déterministe | aucun terme de `risky_claim_words` (`evals/content/rubric.json`) dans l'objet sans occurrence dans une valeur de `data`                                                                                     |
| `S4_information_utile` | juge         | au moins un détail spécifique exact de brief/data, ou l'action attendue identifiable ; le CTA complet n'est pas exigé                                                                                       |
| `S5_ton`               | juge         | professionnel et naturel, sans jargon ni superlatif creux                                                                                                                                                   |

**Global = les 5 critères PASS.** Un critère noté `JUDGE_ERROR` rend la paire
incomplète, elle sort des dénominateurs. Le rapport publie
`analysis.criteria_pass_rate[bras][critère] = {pass, total, rate}` et un tableau Markdown
par critère ; la ligne `global` est le PASS des cinq critères (`5/5`), pas un taux partiel.

Normalisations S2, explicites et testées : dates ISO `YYYY-MM-DD`, `DD/MM/YYYY`,
`DD-MM-YYYY`, `DD.MM.YYYY` et `jour mois-texte année` comparées à la même date
calendrier ; séparateurs de milliers (espace, espace insécable, point) et virgule
décimale normalisés en `Decimal`. Limite : contrôle des chiffres arabes et des dates
reconnues, pas la vérité sémantique d'une paraphrase ni les nombres en lettres.

Limite S3 : proxy purement lexical, la polarité et la portée ne sont pas vérifiées ; une
occurrence dans `data` suffit à « sourcer » le terme.

## Calibration observée (hors ligne, sans modèle)

`--self-check --split dev` : 14 références sur 15 passent S1–S3. **`c15` échoue S3**
parce que son objet livré « Remboursement carte cadeau Chez Suppernote » contient
`remboursement`, absent des valeurs de `data` (qui porte `montant_rembourse`,
`delai_jours_ouvres`, `destination`). C'est un faux positif du proxy lexical, pas un
défaut de la référence.

Sur le rejeu hors réseau (adaptateur synthétique étiqueté `offline_test_only`) le rapport
par critère donne, en 3 répétitions : `ref-code` S3 = 42/45 et 45/45 sur les quatre
autres ; `genere` 45/45 partout. Le global `ref-code` est donc 42/45 (93,3 %).

Conséquence à garder en tête : le plafond du bras code sur le critère global est
14/15 = 93,3 %, donc un Δ mesuré en faveur du modèle peut atteindre le seuil de
**10 points** sans qu'aucune différence réelle de qualité ne soit démontrée. Ne pas
« corriger » c15 en ajoutant un mot dans `data` : cela changerait le corpus et les splits.

## Anti-fuite

Avant tout appel :

1. l'auto-contrôle lit localement les `heldout` et refuse qu'un sujet held-out
   (normalisé, donc les sujets courts entiers aussi) apparaisse dans le prompt, la
   rubric, `run.py`, le README ou les tests (`static_materials`) ;
2. pour un run held-out, il refuse en plus qu'un sujet held-out soit déjà présent dans
   le matériel dev (référence, brief, data) — c'est ce qui bloque `c03` aujourd'hui.

Les répertoires de rapports (`results/`, `reports/`, et le répertoire de sortie passé à
la campagne) sont **exclus** du scan anti-fuite : un rapport antérieur (dev ou held-out)
peut citer un objet held-out et ne doit jamais déclencher un faux `LeakError` au run
suivant. Un fichier porteur du même sujet hors de ces répertoires déclenche toujours le
refus.

Aucun réglage ni exemple n'est tiré du held-out ; le harnais n'optimise rien après
lecture d'un résultat.

## Budget et appels

Le plafond est **1,00 € par campagne**, non relevable au-delà. `BudgetGuard` est un
coupe-circuit **pré-appel** : il réserve le maximum plausible (estimation token × facteur
de sécurité 5, minimum 1 centime, et 5 × le plus gros coût OpenRouter déjà observé),
refuse l'appel qui dépasserait le plafond, et engage la réservation entière si le coût
observé manque ou si l'appel échoue. Un appel non facturable (juge sur abonnement) ne
consomme pas le budget. Aucun fallback ni relance facturable : un repli de modèle
signalé par le fournisseur est une erreur, jamais un résultat.

Le coût OpenRouter réel (`usage.cost`) est conservé séparément de l'estimation ; sans
relevé complet, le coût facturé est **non vérifiable**, pas zéro.

## Held-out

Bloqué par défaut. `--measure --split heldout` exige :

- `--allow-heldout` (option explicite) ;
- `--dev-report` : un rapport JSON `mode=live`, `split=dev`, `campaign_complete=true`,
  même `config_fingerprint`, `runs=3`, `expected_pairs = 3 × inventory.applicable`
  (45 pour 15 cas dev), et `analysis.signal_sufficient=true` ;
- l'absence de conflit inter-splits ci-dessus.

Un rapport dev à 1 répétition (15 paires) est donc refusé (`HeldoutBlocked`), même si
`signal_sufficient` y était forcé. `signal_sufficient` n'est vrai que si toutes les
paires sont complètes, si |Δ| ≥ **10 points** et si l'intervalle à 95 % exclut zéro. La
limite de puissance (3 cas held-out) doit être écrite dans tout rapport held-out.

## Analyse

- Verdict seulement sur les paires **complètes** (5 critères connus des deux bras).
- `campaign_complete` vaut `complete_pairs == expected_pairs` et rien d'autre : une
  campagne interrompue ou partielle écrit un rapport marqué incomplet.
- `runs` et `expected_pairs` sont écrits dans le rapport ; le CLI avertit si `--runs`
  diffère de 3, et refuse (`code 2`, avant tout appel) une valeur inférieure à 1.
- Pas de différence mesurable sous **10 points** (seuil fixe, aucune option CLI ne peut
  l'abaisser).
- Au-delà : `Δ` par répétition (3 valeurs), écart-type, flips
  (`code PASS → modèle FAIL`, l'inverse), taux par critère (S1–S5 et `global` 5/5 limité
  aux paires complètes), et **bootstrap apparié par cas** : l'unité rééchantillonnée est
  le cas, pas la répétition (répétitions non indépendantes), 10 000 tirages, graine fixe
  `20261206`, intervalle percentile 95 %. Un écart n'est conclu que si l'intervalle
  exclut zéro.
- Arrêt propre : une campagne coupée (plafond, auth, repli, trois erreurs consécutives)
  écrit quand même un **rapport partiel** (paires déjà collectées + snapshot budget +
  erreurs) puis sort en `3` (incomplète), `4` (auth/repli) ou `2` (configuration).

## Rapports

Écrits par défaut dans `evals/subject/reports/` (`results/` reste accepté via
`--out-dir`), ignorés par git, et exclus du scan anti-fuite. Le nom porte le label et
l'horodatage : `<label>-AAAAMMJJ-HHMMSS.json` et `.report.md`.

## Ce qui reste à faire (carte suivante)

- Câbler et **vérifier en conditions réelles** les adaptateurs (`OpenRouterProducer`
  DeepSeek Flash, `HermesJudge` Terra) : le code est présent et testé hors ligne au
  niveau de ses constructeurs de payload/commande, mais aucun appel réseau n'a été fait
  ici (interdit sur cette carte).
- Trancher la paire `c03`/`c04` avant toute mesure held-out.
- Décider de la taille du corpus (15 e-mails dev est trop petit pour un Δ fiable).
- Produire le rapport dev complet, puis seulement ouvrir le held-out.

Aucune conclusion sur le taux d'ouverture n'est possible avec ce harnais : il ne mesure
pas les ouvertures.

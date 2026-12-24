# Evals de contenu — e-mails et SMS de cycle de vie

Python 3 (bibliothèque standard, sans installation de paquets). Depuis la racine du dépôt :

```sh
# 1 cas dev × 3 générations ; utilise les abonnements par défaut
pnpm evals -- --prompt prompts/baseline.md --label smoke-sub --cases c01

# Lot de 5 cas × 3 générations, puis reprise sur l'ensemble du split dev
python3 evals/content/run.py --prompt prompts/baseline.md --label baseline --limit 5
python3 evals/content/run.py --prompt prompts/baseline.md --label baseline --resume

python3 evals/content/check_leak.py --prompt prompts/baseline.md
python3 evals/content/check_references.py
python3 -m unittest discover evals/content/tests
```

`--runs 3` et `--split dev` sont les défauts ; autres splits : `heldout`, `all`. `--cases c01,c02` sélectionne des préfixes ou des identifiants. Codes de sortie : 0 boucle terminée (consulter les verdicts), 1 fuite, 2 configuration, 3 arrêt incomplet, 4 erreur d'authentification.

## Backends et modèles

| Backend      | Configuration                                                                                                       | Facturation                                                                    |
| ------------ | ------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `claude`     | `claude -p` sur l'abonnement Claude Code ; producteur `claude-haiku-5-5`, juge `claude-sonnet-5-5` si choisi        | 0 € à l'appel                                                                  |
| `hermes`     | `hermes -z --provider openai-codex` sur l'abonnement ChatGPT/Codex ; producteur `gpt-6.1-terra`, juge `gpt-6.2-sol` | 0 € à l'appel                                                                  |
| `openrouter` | POST direct à OpenRouter ; producteur `deepseek/deepseek-v4.1-flash-1017`, juge `openai/gpt-5-mini`                 | Au token, jamais par défaut : uniquement sur décision explicite du responsable |

- `--producer-backend auto` (défaut) sonde Claude en un appel court. Si indisponible, il passe à Hermes avec `--fallback-producer` (défaut `gpt-6.1-terra`). `--judge-backend` vaut `hermes` par défaut. Si l'OAuth Claude expire, renouveler la session Claude Code (`claude setup-token` pour le flux longue durée), sans modifier le harnais.
- `--producer` et `--judge` remplacent les modèles. `--provider`, `--producer-provider` et `--judge-provider` sélectionnent le provider Hermes ; seul `openai-codex` est autorisé via Hermes. Les variables de clés API listées dans `SCRUBBED_ENV`, dont `OPENROUTER_API_KEY`, sont retirées des sous-processus CLI. Un repli silencieux signalé par Hermes est rejeté.
- Le harnais refuse un juge identique au producteur. Claude/GPT est le couple d'abonnements privilégié. Terra/Sol (même famille, paliers distincts) figure comme dégradé. Pour le smoke facturé, DeepSeek produit, GPT-5 mini juge : familles distinctes sans dépendre de l'OAuth Claude. Pour changer le juge OpenRouter, passer `--judge`, par exemple `qwen/qwen3.8-flash`.
- OpenRouter utilise `OPENROUTER_API_KEY` dans l'environnement du process Python, ou le fichier local `~/.hermes/.env` si la variable est absente. Ne pas copier la clé dans la ligne de commande ou le dépôt.

```sh
# Rejeu facturé — uniquement si autorisé. Nouveau label pour une répétition indépendante.
pnpm evals -- --prompt prompts/baseline.md --label smoke --cases c01 \
  --producer-backend openrouter --judge-backend openrouter --max-cost-eur 0.1
```

OpenRouter envoie `max_tokens: 8192`. Avec DeepSeek Flash, un budget serré (environ 2 000 tokens ou moins lors des essais) peut être entièrement consommé par le raisonnement et renvoyer `content: null`. Ce cas est `errored`, pas un FAIL du message.

## Isolation et jugement

Le producteur ne reçoit que le prompt, le `brief`, les `data` et les contraintes de canal. Aucun `id`, `reference`, `must_include` ni autre cas. Claude reçoit un prompt système explicite et tourne sans outils ni sources de settings, en répertoire temporaire. Hermes tourne en répertoire temporaire avec `--ignore-user-config --ignore-rules --safe-mode -t ''`, mais conserve son prompt système de base : le fichier du harnais passe dans le message utilisateur. OpenRouter reçoit seulement les messages `system` et `user`, sans outil ni historique. Les CLI n'exposent pas de seed/température ; le harnais n'en fixe pas non plus pour OpenRouter. Mesurer la variance par répétition.

Le juge voit la sortie, le brief, les données et le texte des critères (dont les `must_include` pour M5), jamais la référence. Un JSON strict donne un `PASS` ou `FAIL` avec evidence par critère jugé. Après un seul retry pour JSON invalide, `JUDGE_ERROR` est compté à part, hors taux global. Un `JUDGE_ERROR` prime sur un obligatoire en échec : le run est enregistré `status=judge_error`, `verdict=JUDGE_ERROR`, sans score, et reste hors taux ; le critère en échec reste lisible dans `criteria`. Relancer avec `--retry-judge-errors` pour le noter.

La `rubric.json` définit cinq critères obligatoires et trois pondérés. PASS implique tous les obligatoires et un score pondéré d'au moins 0,75. W2 vise 50–100 % du plafond et ne compte pas l'objet ni le préheader dans le corps. M3/M4 combinent checks et juge ; le check M3 s'appuie aussi sur les mentions obligatoires, et le check M4 exempte les liens de désinscription et tolère les liens exigés par le cas. Ces conventions et la calibration de W2 (6 références dev sur 20 sous la cible) sont à garder en tête en interprétant les scores.

## Conventions de jugement (M3, M4, W3)

- **M3** : un fait est inventé s'il est absent du brief/data **ou s'il les contredit ou les déforme** (condition cumulative présentée comme suffisante, durée totale prise pour écoulée ou restante, quantité, cause ou conséquence changées, contexte non établi présenté comme constat). Politesse, encouragements sans engagement et libellés d'interface ne sont pas des inventions.
- **M4** : on compte les actions que le texte demande **ou conseille**, immédiates ou **conditionnelles** (« si… », « vous devrez alors… », « pensez à… »). Une action alternative ou de repli distincte de l'action principale est une seconde action, même fidèle à `data`. Ne comptent pas : sous-étapes d'une même démarche, constat sans consigne, désinscription/STOP, liens imposés par `must_include` au service de la même démarche. Une conséquence tirée de `data` qui oblige à agir n'est une action que si elle est formulée comme consigne. Le texte exact est dans `rubric.json` (`convention`). Conséquence mesurée : sur les 20 références dev (gabarits réellement livrés), le juge gpt-6.2-sol en échoue 8 à M4 sous cette convention (6 avec l'ancienne consigne), car elles demandent une seconde action (« ou appelez le restaurant », « présentez ce code au restaurant »…). C'est une décision de produit à relire avant d'en faire un critère bloquant pour la baseline, pas un défaut du juge. Mesure à un passage, non répétée.
- **W3** : toute information clé du brief doit être présente **et exacte** ; une phrase juste démentie ailleurs dans le texte est un FAIL. Limite mesurée : le même juge échoue W3 pour 6 à 8 références dev sur 20 (nuances omises : « chez son opérateur », « automatiquement ») avec l'ancienne comme la nouvelle consigne ; W3 est strict sur les omissions, lire ses FAIL avant de conclure.

## Calibration du juge

```sh
# Rejoue le juge seul sur des sorties figées et compare à des étiquettes (cible d'accord 9/10 par critère)
python3 evals/content/calibrate_judge.py --labels evals/content/calibration/qa-1.json
python3 evals/content/calibrate_judge.py --labels evals/content/calibration/qa-1.json \
  --judge-backend openrouter --judge openai/gpt-5-mini   # facturé : uniquement sur décision explicite du responsable
```

`calibration/qa-1.json` : 10 sorties figées par la QA (étiquettes d'un agent QA, pas d'un humain). Elles ont servi à écrire les consignes M3/M4/W3 : l'accord mesuré dessus est un accord d'ajustement. Une validation honnête exige un lot **neuf**, étiqueté à l'aveugle avant lecture des verdicts, au même format. Un test interdit de recopier ces sorties (5 mots consécutifs) dans les consignes de la rubric. `tests/test_calibration.py` vérifie hors ligne l'outil, la convention et que les contrôles déterministes ne contredisent aucune étiquette.

## Reprise, coûts et sorties

- Exécution séquentielle. Les checkpoints `evals/content/runs/<pass>/<cas>__<n>.json` sont locaux ; `--resume` réutilise les runs notés et le texte du producteur si le juge a été interrompu. Il refuse un changement de prompt, de rubric ou de modèle ; utiliser un nouveau `--label` (ou `--pass-name`) pour une répétition indépendante.
- Sur 429, respecte le délai annoncé ou applique un backoff exponentiel. Si le délai dépasse `--max-wait-s` (900 s par défaut), reprendre plus tard avec `--resume`. Les erreurs d'appel n'entrent pas dans le taux de réussite et les throttles sont listés dans le rapport.
- `--max-cost-eur` (3 par défaut) est un coupe-circuit **entre deux runs** sur l'équivalent API estimé (`pricing.json`, conversion de travail 1 USD = 1 EUR), pas une limite bancaire : un run en cours peut dépasser le seuil. Le coût OpenRouter communiqué par `usage.cost` est conservé séparément ; sans relevé complet, le coût facturé est non vérifiable, pas zéro.
- JSON, rapport horodaté et `report.md` dans `evals/content/results/<label>/` (non versionnés). Le rapport indique prompt et SHA-256, modèles, critères, pass rates dev/held-out séparés, flips, écarts-types par cas, coûts, latences et principaux échecs.

```sh
# Remplacer chaque horodatage par celui affiché à la fin de son run.
python3 evals/content/compare.py \
  evals/content/results/smoke/AAAAMMJJ-HHMMSS.json \
  evals/content/results/smoke-repeat/AAAAMMJJ-HHMMSS.json
```

## Anti-fuite

Le précontrôle compare les held-out aux prompts Markdown, au fichier `--prompt` et aux références Markdown locales résolues par le détecteur. Une fuite (id, brief ou référence entière, passage d'au moins 8 mots) bloque avant tout appel. Le lot `--split dev` ne sélectionne aucun cas held-out ; seul le précontrôle les lit localement. Ne pas utiliser `--skip-leak-check` sur une mesure réelle. N'ajouter aucun exemple issu des cas, dev compris.

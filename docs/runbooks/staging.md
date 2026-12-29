# Runbook — Staging

> **Statut : ACTIF — mis à jour le 7 décembre 2026.**
> La dernière preuve documentée confirme ElevenLabs et Cartesia fonctionnels en staging ; Telnyx
> reste absent et bloque un appel réel. Toujours contrôler `/health` (qui expose les dépendances)
> et les variables présentes sans afficher leur valeur avant un test voice. Voir
> [`../DOCUMENTATION_STATUS.md`](../DOCUMENTATION_STATUS.md).

## Accès protégé

Staging demande un mot de passe (nginx, identifiant `suppernote`). Restent ouverts : les pages grand
public, `/health`, `/livez` et les routes que le serveur authentifie lui-même (webhooks). La liste est
dans `infra/nginx/suppernote-staging.conf` ; une nouvelle route de ce type doit y être ajoutée.

Lire le mot de passe sur votre poste, sans l'afficher :

```bash
ssh suppernote cat .staging-access | pbcopy
```

Le serveur garde son empreinte dans `/opt/suppernote-staging/.staging-htpasswd` et la CI le lit dans le
secret `STAGING_BASIC_PASSWORD`. Pour le changer : supprimer `/home/deploy/.staging-access`, en générer
un nouveau, refaire l'empreinte (`openssl passwd -6`) et mettre à jour le secret.

## Anonymiser après la restauration d'une ancienne sauvegarde

Staging ne contient que des données fictives. Toute sauvegarde de staging antérieure au 29/12/2026 (13 h, Paris)
contient des données réelles : après l'avoir restaurée, anonymisez avant de redémarrer les services, sinon les
workers peuvent écrire à de vraies personnes.

Sur le serveur (`ssh suppernote`) :

```bash
cd /opt/suppernote-staging
pm2 stop suppernote-staging-api suppernote-staging-workers
# restaurer la sauvegarde (docs/runbooks/rollback.md), puis :
export PGPASSWORD=$(grep '^DATABASE_URL=' apps/api/.env | cut -d= -f2- | tr -d "\"'" | sed -E 's#.*://[^:]+:([^@]+)@.*#\1#')
P="-h 127.0.0.1 -U sokar_staging_app -d sokar_staging -X"
psql $P -f scripts/database/anonymize-staging.sql                  # essai : tout est annulé
psql $P -v appliquer=1 -f scripts/database/anonymize-staging.sql   # application
psql $P -f scripts/database/anonymize-staging.sql                  # contrôle : plus rien à masquer
unset PGPASSWORD
pm2 restart suppernote-staging-api suppernote-staging-workers      # jamais --update-env
```

- L'application est irréversible. Le script refuse toute autre base que `sokar_staging`.
- Au contrôle, les lignes `RESTE coordonnée : restaurants.phone_*` sont attendues (lignes des restaurants).
  `RESTE ancien nom` signale un nom encore présent ailleurs : à relire.
- Le journal d'audit des réservations est protégé en écriture et n'est pas modifié.
- Non traités : la file d'attente Redis, les journaux, les sauvegardes et les fournisseurs d'e-mail et de SMS.

### Copies contenant encore les anciennes données

| Copie                            | Accès                       | Conservation                              |
| -------------------------------- | --------------------------- | ----------------------------------------- |
| Sauvegardes quotidiennes staging | root seulement              | purge automatique après 14 jours          |
| Copie de preuve de l'incident    | compte de déploiement       | jusqu'à décision du propriétaire          |
| Journaux et file d'attente       | compte de déploiement, root | aucune durée garantie ; voir l'inventaire |

Les emplacements exacts figurent dans l'inventaire confidentiel, hors dépôt. Aucune suppression manuelle sans
accord du propriétaire.

## URLs

- Dashboard: `https://staging.suppernote.com`
- API directe: `https://api-staging.suppernote.com`
- Suppernote Connect (canonique): `https://staging.suppernote.com/restaurant/chez-suppernote-demo`
- Suppernote Connect (legacy): `https://staging.suppernote.com/restaurant/chez-sokar-demo`

## Infrastructure (VPS `suppernote`, isolated from prod)

- Root: `/opt/suppernote-staging/`
- Ports: API=4100, Dashboard=3100, Connect=4102 (prod: 4000/3000/4002)
- DB Postgres: `sokar_staging`
- Redis: db=3 (isolé de prod db=0/1/2)
- PM2: `suppernote-staging-api`, `suppernote-staging-dashboard`, `suppernote-staging-connect`
- Nginx: `infra/nginx/suppernote-staging.conf`

## Security / isolation

- Clerk staging keys (`pk_test` / `sk_test`) — **never** prod keys.
- La configuration voice est évolutive : `VOICE_DISABLED` doit refléter le but de la campagne.
  ElevenLabs et Cartesia peuvent être activés pour les tests de transcription/synthèse. Sans
  `TELNYX_API_KEY` et configuration Telnyx complète, aucun appel réel ne doit être tenté.
- Les emails sortants utilisent Resend. Ne copiez jamais la clé de production. Au relevé VPS du
  7 décembre 2026, `RESEND_API_KEY` **et** `EMAIL_TEST_ALLOWLIST` étaient non vides en staging
  (valeurs non affichées) : l'environnement ne peut donc pas être considéré comme sans canal e-mail.
  Vérifier ces deux variables sans afficher leurs valeurs avant toute activation du worker de rapport.
- Au même relevé, `EVENING_REPORTS_ENABLED=false` était explicite et
  `EVENING_REPORT_COMMERCIAL_ENABLED` absent (défaut `false`). La configuration QA visée est
  `EVENING_REPORTS_ENABLED=true` + `EVENING_REPORT_COMMERCIAL_ENABLED=true`, mais ne l'appliquer et
  ne redémarrer `suppernote-staging-workers` qu'après confirmation qu'aucun e-mail ne peut sortir
  (clé Resend absente/inopérante ou canal isolé). Ne pas ajouter de `RESEND_API_KEY` ni
  `EMAIL_TEST_ALLOWLIST` pour cette recette ; le worker doit prouver la préparation par le log.
  Un rejeu d'un ancien `evening-report` peut envoyer un rapport du jour courant (le scheduler ne
  fige pas `dayKey`) ; ne rejouez pas un rapport périmé.
- `CORS_ORIGINS` must be explicit in production.
- Stripe staging utilise exclusivement des clés et Price IDs de test.
- `X-Robots-Tag: noindex, nofollow` on all staging vhosts.

## Initial setup

- Script: `scripts/ops/setup-staging.sh` — idempotent, prepares directory, clones repo, creates `sokar_staging` DB, copies `.env.staging.example` to `.env`, installs Nginx vhost and validates config.
- Prerequisites: DNS `staging.suppernote.com` + `api-staging.suppernote.com` pointing to VPS, swap configured (`scripts/ops/setup-swap.sh` if needed).
- After setup: fill `.env` with staging keys. N'activer que les providers voice nécessaires à la
  campagne prévue, puis vérifier leur health check avant le premier déploiement.

## Fiches de démo Paris (réglages reproductibles)

Les fiches `chez-sokar-bistrot-paris`, `chez-sokar-neo-paris`, `chez-sokar-ramen-paris`, `chez-sokar-tapas-paris` et `chez-sokar-veggie-paris` doivent rester réservables par l'assistant (MCP). Leurs réglages (plan « Salle principale » avec 3 tables, horaires, capacité, créneaux exposés, MCP activé) ne viennent pas du seed : un reseed les efface. `scripts/ops/staging-demo-fixtures.sql` les réapplique.

- **Quand** : après un reseed de staging, ou si les fiches ne sortent plus en recherche MCP par leur nom exact.
- **Comment** :

```zsh
cd /opt/suppernote-staging
export DATABASE_URL="$(grep '^DATABASE_URL=' apps/api/.env | cut -d= -f2-)"
bash scripts/ops/apply-staging-demo-fixtures.sh
```

- **Résultat attendu** : `Contrôle final OK : fiches=5 plans=5 tables=15`.
- **Garanties** : le wrapper refuse toute base autre que `sokar_staging`, et le SQL refait la même garde. Le script est idempotent, ne supprime rien (ni DROP, TRUNCATE ni DELETE) et ne change ni nom, ni slug, ni `site_status`, ni `connect_published` : les fiches restent masquées des recherches générales (`isHiddenDemoRestaurant`). Il copie horaires, capacité et créneaux depuis `chez-suppernote-demo` ; si cette fiche manque, rien n'est appliqué.

## Manual commands

```zsh
# Déploiement : passer par le workflow (pas de deploy.sh à la main)
gh workflow run deploy-staging.yml --ref main

# Rollback (même commande que celle du workflow)
ssh deploy@suppernote "cd /opt/suppernote-staging && bash scripts/deploy.sh --env staging rollback"

# Services
ssh deploy@suppernote "pm2 status"                        # see services
ssh deploy@suppernote "pm2 logs suppernote-staging-api"        # API logs
```

## Notes

- TLS certificate: `/etc/letsencrypt/live/suppernote.com/`, the Cloudflare Origin certificate for `*.suppernote.com` shared with prod (valid until 2041, no renewal). Depuis le 22 octobre 2026, staging n'utilise plus son ancien certificat Let's Encrypt : son renouvellement échouait depuis juillet et il a expiré ce jour-là (Cloudflare 526). Both hosts must stay proxied by Cloudflare: an Origin certificate is only trusted through Cloudflare.
- Connect page `/restaurant/[slug]` is rendered dynamically (`force-dynamic`) in staging to avoid `DYNAMIC_SERVER_USAGE` during VPS build. In prod it stays ISR.

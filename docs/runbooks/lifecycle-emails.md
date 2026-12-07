# Runbook — e-mails de cycle de vie (bienvenue, relances onboarding J+3/J+7)

Dernière vérification terrain : **2026-12-07 01:17Z** (run 260), prod `suppernote`, lecture seule,
build déployé `205f07c5`.
Périmètre : files BullMQ `onboarding`, e-mails `welcome` et `onboarding_reengagement`.

> **État au 07/12/2026 01:17Z — prod NON prête pour le pilote.**
> Le merge #816 (`205f07c5`) est déployé en prod et le worker tourne, mais le correctif du report
> anti-collision (#817, head `a1358d1a`) n'est **pas mergé** : en cas de collision le report est
> perdu (QA staging, `delayed=0`). Ne pas lancer le pilote, et ne pas interpréter la surveillance
> du premier inscrit comme valide, avant : merge #817 → redéploiement staging → QA critère 5 verte
> → redéploiement prod → nouvelle vérification ops.
>
> **Toute commande de contrôle doit préciser la DB Redis.** En prod, la file `onboarding` vit en
> **DB 2** (voir §1). Lire la DB 0 (celle de `REDIS_URL`) renvoie un faux « 0 job » alors que des
> jobs existent : c'est un faux négatif, pas une preuve d'absence.

## 0. Règles

- **Lecture seule par défaut.** Aucune écriture Redis/DB, aucun `redis-cli FLUSH*`, aucun redémarrage
  sans GO de Hamza.
- **Aucun envoi manuel à un vrai restaurant sans GO explicite de Hamza.** Les tests d'envoi passent par
  staging et un destinataire de la liste `EMAIL_TEST_ALLOWLIST`.
- **Aucune PII dans les sorties** : pas d'adresse e-mail, pas de nom de restaurant, pas de numéro.
  Les identifiants `org_*` doivent être masqués (`<rid>`) dans tout compte rendu.
- Les journaux tournent à 00:00 (heure de Paris), **14 jours** de rétention. Au-delà : rien à lire.
- Toutes les heures ci-dessous sont **UTC** sauf mention contraire.

## 1. Piège n°1 : la file n'est pas dans la DB Redis de `REDIS_URL`

`apps/api/src/shared/redis/client.ts` (`buildRedisUrls`) isole les usages :

| usage            | DB Redis (prod)    |
| ---------------- | ------------------ |
| sessions         | `base` = 0         |
| cache            | `base + 1` = 1     |
| **files BullMQ** | **`base + 2` = 2** |

`REDIS_URL` pointe sur `/` (DB 0). Une `Queue` BullMQ créée avec `{ connection: { url: process.env.REDIS_URL } }`
lit donc la **DB 0**, où il ne reste que des clés `bull:<queue>:meta` héritées d'un ancien branchement :
**39 clés, zéro job**. C'est un faux « 0 job » — le piège qui a produit le diagnostic erroné du 07/12.

Règle : **toujours lire la DB `base + 2` — en prod, la file est en DB 2** (DB 5 en staging).

## 2. Contrôle des compteurs de file (lecture seule)

À exécuter sur le VPS (`ssh suppernote 'bash -s' <<'EOF' … EOF`), depuis `/opt/suppernote/apps/api` :

```bash
cd /opt/suppernote/apps/api || exit 1
set -a; . ./.env >/dev/null 2>&1; set +a   # ne jamais afficher le .env
node - <<'NODE'
const { Queue } = require('bullmq');
const u = new URL(process.env.REDIS_URL);
const base = u.pathname && u.pathname !== '/' ? Math.max(0, parseInt(u.pathname.slice(1), 10) || 0) : 0;
const auth = u.username ? decodeURIComponent(u.username) + (u.password ? ':' + decodeURIComponent(u.password) : '') + '@' : '';
const url = `${u.protocol}//${auth}${u.host}/${base + 2}`;   // ← DB des files
(async () => {
  const q = new Queue('onboarding', { connection: { url } });
  console.log('queue_db =', base + 2);
  console.log(await q.getJobCounts('waiting','active','delayed','completed','failed','paused','prioritized','waiting-children'));
  for (const state of ['delayed','active','waiting','failed']) {
    const jobs = await q.getJobs([state], 0, 50, true);
    for (const j of jobs) console.log(state, {
      name: String(j.name).replace(/org_[A-Za-z0-9]+/g, '<rid>'),
      type: j.data && j.data.type,
      created: j.timestamp && new Date(j.timestamp).toISOString(),
      run_at: j.timestamp && j.delay ? new Date(j.timestamp + j.delay).toISOString() : null,
      attempts: j.attemptsMade,
    });
  }
  await q.close();
})();
NODE
```

**Interprétation**

- **`queue_db = 2` obligatoire en prod (DB 2).** Si le script affiche 0, il lit la mauvaise DB : ne rien conclure.
- `delayed > 0` = des relances sont programmées (normal). Vérifier `run_at` : J+3 pour `stalled`,
  J+7 pour `inactive`.
- `completed` croît au fil des envois. `failed` doit rester à 0 ; au-delà de quelques unités,
  ouvrir le runbook `worker-failure-triage-2026-10-16.md`.
- `waiting`/`active` à 0 en dehors d'une exécution est normal.
- Un job `duplicated` dans le flux d'événements signifie qu'un `add()` a été **ignoré** parce qu'un job
  du même `jobId` existe déjà (y compris **terminé et conservé**) : c'est le symptôme du bug de
  réarmement, pas une preuve d'absence d'appel.

## 3. Détail des jobs et flux d'événements

```bash
cd /opt/suppernote/apps/api || exit 1
set -a; . ./.env >/dev/null 2>&1; set +a
node - <<'NODE'
const { Queue } = require('bullmq');
const Redis = require('ioredis');
const u = new URL(process.env.REDIS_URL);
const base = u.pathname && u.pathname !== '/' ? Math.max(0, parseInt(u.pathname.slice(1), 10) || 0) : 0;
const auth = u.username ? decodeURIComponent(u.username) + (u.password ? ':' + decodeURIComponent(u.password) : '') + '@' : '';
const url = `${u.protocol}//${auth}${u.host}/${base + 2}`;
const mask = (s) => String(s).replace(/org_[A-Za-z0-9]+|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, '<rid>');
(async () => {
  const q = new Queue('onboarding', { connection: { url } });
  for (const state of ['completed','failed','delayed']) {
    for (const j of await q.getJobs([state], 0, 50, true)) console.log(state, {
      name: mask(j.name), type: j.data && j.data.type,
      created: j.timestamp && new Date(j.timestamp).toISOString(),
      processed: j.processedOn && new Date(j.processedOn).toISOString(),
      finished: j.finishedOn && new Date(j.finishedOn).toISOString(),
      returnvalue: j.returnvalue === undefined ? null : mask(JSON.stringify(j.returnvalue)),
    });
  }
  await q.close();
  const c = new Redis(url, { maxRetriesPerRequest: null });
  for (const [id, f] of await c.xrevrange('bull:onboarding:events', '+', '-', 'COUNT', 40)) {
    const o = {}; for (let i = 0; i < f.length; i += 2) o[f[i]] = f[i + 1];
    if (o.jobId) o.jobId = mask(o.jobId);
    console.log('event', id, o.event, o.jobId || '');
  }
  await c.quit();
})();
NODE
```

Notes :

- Le worker ne retourne **pas** le résultat métier : `returnvalue` est toujours `null`. L'issue réelle
  (`sent`, `no-email`, `waiting-number`, `recently-active`, `already-complete`) n'existe que dans la
  ligne de log `reengagement processed` — voir §5, et seulement si le job a tourné dans les 14 j.
- Un job `stalled` exécuté à `created + 3 j` prouve que le worker consomme bien la file.
- La clé Redis anti-collision s'appelle `lifecycle-email:<restaurantId>:<AAAA-MM-JJ>`
  (jour de Paris), posée en `SET NX EX 172800` (TTL 48 h). Elle n'existe qu'après l'envoi d'un
  e-mail de cycle de vie : **0 clé = aucun envoi depuis le déploiement**, état normal avant le
  premier inscrit (relevé du 07/12 01:17Z : 0 clé).

## 3 bis. Compter les réarmements ignorés (`duplicated`) — DB 2

Chaque `add()` refusé parce qu'un job du même `jobId` existe déjà (y compris **terminé et conservé**
par `removeOnComplete`) émet un événement `duplicated` dans `bull:onboarding:events`. C'est la mesure
directe du bug de réarmement.

```bash
cd /opt/suppernote/apps/api || exit 1
set -a; . ./.env >/dev/null 2>&1; set +a
node - <<'NODE'
const Redis = require('ioredis');
const u = new URL(process.env.REDIS_URL);
const base = u.pathname && u.pathname !== '/' ? Math.max(0, parseInt(u.pathname.slice(1), 10) || 0) : 0;
const auth = u.username ? decodeURIComponent(u.username) + (u.password ? ':' + decodeURIComponent(u.password) : '') + '@' : '';
const url = `${u.protocol}//${auth}${u.host}/${base + 2}`;   // ← DB 2
// Retire l'identifiant du restaurant pour l'affichage, APRÈS le regroupement.
const cleanup = (s) => String(s)
  .replace(/org_[A-Za-z0-9]+/g, '')
  .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '')
  .replace(/-$/, '') || 'unknown';
(async () => {
  const r = new Redis(url, { maxRetriesPerRequest: null });
  const entries = await r.xrange('bull:onboarding:events', '-', '+');
  const dup = new Map();
  for (const [id, fields] of entries) {
    const o = {};
    for (let i = 0; i < fields.length; i += 2) o[fields[i]] = fields[i + 1];
    if (o.event !== 'duplicated') continue;
    const key = String(o.jobId || '?');          // clé BRUTE : ne pas masquer avant de grouper
    const ms = parseInt(String(id).split('-')[0], 10);
    if (!dup.has(key)) dup.set(key, { n: 0, first: ms, last: ms });
    const d = dup.get(key);
    d.n += 1; d.first = Math.min(d.first, ms); d.last = Math.max(d.last, ms);
  }
  const rows = [...dup.entries()].sort((a, b) => a[1].first - b[1].first);
  console.log('duplicated_total =', rows.reduce((a, [, d]) => a + d.n, 0));
  rows.forEach(([jid, d], i) => {
    console.log(`duplicated #${i + 1} job=${cleanup(jid)} n=${d.n} ` +
      `${new Date(d.first).toISOString()} -> ${new Date(d.last).toISOString()}`);
  });
  await r.quit();
})().catch((e) => { console.error('ERR', e.message); process.exit(1); });
NODE
```

**Interprétation**

- `duplicated_total > 0` = des `add()` ont été ignorés. Un `n` élevé sur un même `jobId` prouve que le
  réarmement ne fonctionne pas (le job terminé reste présent et bloque le nouveau).
- Après le correctif, `duplicated_total` doit **rester stable** (aucun nouvel événement) ; une
  interaction doit produire un `added` (ou un `delayed`), pas un `duplicated`.
- Le flux est borné à **10 000 événements** (`opts.maxLenEvents`) : le compte est fenêtré, pas
  « depuis toujours ».
- **Piège de comptage** : ne jamais remplacer tous les identifiants par un même `<rid>` **avant** de
  grouper — plusieurs restaurants fusionnent alors en une seule ligne. Grouper par `jobId` brut, puis
  pseudonymiser (`#1`, `#2`, …).

## 4. Preuve d'envoi côté base (agrégats uniquement)

Forcer la transaction en lecture seule et ne sélectionner aucun champ nominatif :

```bash
cd /opt/suppernote/apps/api || exit 1
set -a; . ./.env >/dev/null 2>&1; set +a
DB="${DATABASE_URL%%\?*}"
PGOPTIONS='-c default_transaction_read_only=on -c statement_timeout=20000' \
  psql "$DB" -At -c "
    select source_type, count(*), min(occurred_at)::date, max(occurred_at)::date
    from usage_events where category='EMAIL_MESSAGES' group by 1 order by 2 desc;"
```

- `welcome` = e-mail de bienvenue (attendu < 2 min après une inscription).
- `onboarding_reengagement` = relances J+3/J+7.
- `usage_events` n'existe que depuis le **15/09/2026** (première télémétrie d'envoi, commit `46f65ac1`
  du 14/09 23:28 UTC). Un job exécuté **avant** cette date ne peut pas y apparaître : l'absence de
  ligne n'est alors **pas** une preuve de non-envoi.
- `evening_report`, `billing_notification`, etc. servent de témoins : si ces compteurs bougent, la
  chaîne Resend + télémétrie fonctionne.

## 5. Santé du worker et du build déployé

```bash
cd /opt/suppernote
git rev-parse HEAD
git cat-file -e HEAD:apps/api/src/shared/queue/workers/reengagement.worker.ts && echo 'source OK'
grep -n "reengagement" apps/api/src/workers/index.ts
grep -c "reengagement.worker" apps/api/dist/workers/index.js
ls -l --time-style=full-iso apps/api/dist/shared/queue/workers/reengagement.worker.js

pm2 jlist | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{for(const p of JSON.parse(s)){if(/suppernote-(api|workers)$/.test(p.name))console.log(p.name,p.pm2_env.status,new Date(p.pm2_env.pm_uptime).toISOString(),"restarts="+p.pm2_env.restart_time,p.pm2_env.pm_cwd,p.pm2_env.pm_exec_path)}})'

# logs (14 j, gz inclus)
for f in /var/log/suppernote/workers-out.log*; do
  case "$f" in *.gz) n=$(zgrep -c "reengagement processed" "$f" 2>/dev/null || true);;
               *)    n=$(grep  -c "reengagement processed" "$f" 2>/dev/null || true);; esac
  echo "$f ${n:-0}"
done
```

- `suppernote-workers` doit être `online`, `pm_cwd=/opt/suppernote/apps/api`,
  `pm_exec=/opt/suppernote/apps/api/dist/worker.js`.
- 0 ligne `reengagement processed` sur 14 j **est normal** s'il n'y a eu aucun job échu : ce n'est pas
  une preuve que le worker est mort. La preuve de consommation est un job `completed` dont
  `processedOn - timestamp ≈ delay`.
- Preuve de connexion à la bonne DB : `CLIENT LIST` doit montrer ~40 connexions sur la DB 2
  (`{0:3,1:4,2:44}` le 07/12).

## 6. État sain attendu **après le correctif #817** (non mergé au 07/12 01:17Z)

> Le build prod actuel (`205f07c5`, merge #816) contient la garde anti-collision et l'enfilage
> `welcome`, mais **pas** le correctif du report (#817) : en cas de collision, le report est perdu.
> Ce qui suit n'est donc vrai qu'après merge #817 + redéploiement prod.

1. À l'inscription (`POST /api/auth/sync`), sans attendre de `PATCH` :
   - job `welcome-<restaurantId>` exécuté immédiatement ;
   - `usage_events` `source_type='welcome'` en **< 2 min** ;
   - job `reengagement-stalled-<restaurantId>` **delayed à ~3 jours** (ou `inactive` à ~7 j si le
     parcours est terminé sans appel test).
2. À chaque interaction `PATCH /restaurant/onboarding` :
   - la clé `lifecycle-email:<restaurantId>:<AAAA-MM-JJ>` est posée en `NX EX 172800` (48 h) ;
   - si un e-mail est déjà parti le même jour, la relance est **reportée à J+1 09:00 Paris**, jamais
     dupliquée ; `billing_notification` (J-3) n'est jamais supprimée.
3. Réarmement : plus aucun `duplicated` ne doit empêcher la re-programmation. `completed` peut
   croître, `delayed` doit refléter les échéances à venir.
4. `failed` = 0. Toute ligne `failed` ou tout `reengagement processed` avec
   `outcome != sent` doit être expliquée par l'état réel du restaurant (`no-email`, `waiting-number`,
   `recently-active`, `already-complete`), pas par une panne.

## 7. Contrôle du **premier inscrit pilote** — une seule commande

À lancer dans les **2 minutes** suivant la première inscription réelle après déploiement. La commande
fait les trois contrôles d'un coup : `usage_events` (`welcome`), file `onboarding` (DB 2) et clé
anti-collision (TTL). Lecture seule.

```bash
cd /opt/suppernote/apps/api || exit 1
set -a; . ./.env >/dev/null 2>&1; set +a
DB="${DATABASE_URL%%\?*}"

echo '--- usage_events (10 dernières minutes) ---'
PGOPTIONS='-c default_transaction_read_only=on -c statement_timeout=20000' \
  psql "$DB" -At -c "select source_type, count(*) from usage_events
                     where category='EMAIL_MESSAGES' and occurred_at > now() - interval '10 minutes'
                     group by 1 order by 1;"

echo '--- file onboarding (DB Redis base+2) ---'
node - <<'NODE'
const { Queue } = require('bullmq');
const u = new URL(process.env.REDIS_URL);
const base = u.pathname && u.pathname !== '/' ? Math.max(0, parseInt(u.pathname.slice(1), 10) || 0) : 0;
const auth = u.username ? decodeURIComponent(u.username) + (u.password ? ':' + decodeURIComponent(u.password) : '') + '@' : '';
const url = `${u.protocol}//${auth}${u.host}/${base + 2}`;
(async () => {
  const q = new Queue('onboarding', { connection: { url } });
  console.log('queue_db =', base + 2);
  console.log('counts', JSON.stringify(await q.getJobCounts('waiting','active','delayed','completed','failed')));
  console.log('workers =', (await q.getWorkers()).length);
  for (const j of await q.getJobs(['delayed'], 0, 20, true)) {
    if (!/^reengagement-/.test(j.name)) continue;
    console.log('delayed', j.name.replace(/org_[A-Za-z0-9]+/g, '<rid>'),
      'run_at=' + new Date(j.timestamp + (j.delay || 0)).toISOString(),
      'delay_ms=' + (j.delay || 0));
  }
  await q.close();
})().catch(e => { console.error('QUEUE_ERR', e.message); process.exit(1); });
NODE

echo '--- clé anti-collision (DB Redis base+2) ---'
node - <<'NODE'
const Redis = require('ioredis');
const u = new URL(process.env.REDIS_URL);
const b = u.pathname && u.pathname !== '/' ? parseInt(u.pathname.slice(1), 10) || 0 : 0;
const a = u.username ? decodeURIComponent(u.username) + (u.password ? ':' + decodeURIComponent(u.password) : '') + '@' : '';
const c = new Redis(`${u.protocol}//${a}${u.host}/${b + 2}`, { maxRetriesPerRequest: null });
(async () => {
  let cur = '0', keys = [];
  do { const [r, k] = await c.scan(cur, 'MATCH', 'lifecycle-email:*', 'COUNT', 100); cur = r; keys = keys.concat(k); } while (cur !== '0');
  console.log('lifecycle-email_keys =', keys.length);
  for (const k of keys) console.log('key', k.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|org_[A-Za-z0-9]+/g, '<rid>'), 'ttl_s=' + await c.ttl(k));
  await c.quit();
})().catch(e => { console.error('REDIS_ERR', e.message); process.exit(1); });
NODE
```

**Attendu pour le premier inscrit** (build avec #817 mergé) :

| Contrôle                | Attendu                                                                           |
| ----------------------- | --------------------------------------------------------------------------------- |
| `usage_events`          | une ligne `welcome` en **< 2 min** après l'inscription                            |
| file `onboarding`       | 1 job `reengagement-stalled-<rid>` **delayed**, `delay_ms ≈ 259200000` (~3 jours) |
| clé `lifecycle-email:*` | 1 clé du jour, `ttl_s ≈ 172800` (48 h)                                            |

Si l'un des trois manque : capturer la sortie ci-dessus, **ne rien renvoyer manuellement**, ouvrir une
carte ops. Sur le build actuel sans #817, une collision peut faire perdre le report : ne pas lancer le
pilote tant que #817 n'est pas déployé.

## 8. Faux positifs connus (ne pas rouvrir d'incident)

| Observation                                                          | Ce que ça veut dire                                                                                                                        |
| -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| DB 0 : `bull:onboarding` à 0 partout                                 | Normal : clés `meta` héritées. Lire la DB 2.                                                                                               |
| 0 ligne `reengagement processed` sur 14 j                            | Normal si aucun job échu (délai J+3/J+7).                                                                                                  |
| `usage_events.onboarding_reengagement = 0` sur « tout l'historique » | Non concluant avant le 15/09/2026 : la télémétrie n'existait pas.                                                                          |
| `returnvalue: null` sur un job `completed`                           | Attendu : le worker ne retourne pas l'issue, elle est dans les logs.                                                                       |
| `duplicated` dans `bull:onboarding:events`                           | `add()` ignoré par un `jobId` existant — bug de réarmement, pas une absence d'appel.                                                       |
| `MARKETING_SENDS_ENABLED` absent du `.env`                           | Défaut `false` (zod) : les envois marketing restent coupés. Les e-mails de cycle de vie (`welcome`, relances) ne dépendent pas de ce flag. |
| `GET /restaurant/onboarding` 500 isolé                               | Sans effet sur l'enfilage ; les `PATCH` sont la seule route qui planifie. Vérifier `api-out.log`.                                          |

## 9. Constat de référence — 07/12/2026 (lecture seule)

- File `onboarding` (DB 2) : `delayed=1`, `completed=2`, `failed=0`, `waiting=0`, `active=0`.
- 2 jobs exécutés à +3 j pile (30/08 et 14/09) ; 1 job planifié le 06/12 pour le 09/12 23:25 UTC.
- `usage_events` : `onboarding_reengagement = 0` sur 1 513 événements e-mail (15/09 → 06/12) ; aucun
  job échu dans cette fenêtre. Les deux jobs exécutés sont antérieurs à l'ouverture de la télémétrie,
  donc leur issue n'est pas prouvable (ni envoi, ni non-envoi).
- Réarmement : **79 `duplicated`** au total, sur 3 `jobId` distincts — 56 (27/08 → 08/11), 17
  (14/10 → 21/10) et 6 (06/12) — le `jobId` stable + `removeOnComplete: 1000` bloquent toute
  replanification après un job terminé. Un autre restaurant n'a jamais eu de job (aucun `PATCH`).
- Rejoué le 07/12 à 00:12Z : identique (`delayed=1`, `completed=2`, `failed=0` en DB 2 ;
  `duplicated_total=79` ; Redis up 18,96 j ; `lifecycle-email:*` = 0 ; HEAD = `origin/main` =
  `b6cd6098`).
- La commande « file vide » qui lisait `REDIS_URL` (DB 0) était un **faux négatif** : la DB 0 ne
  contient que 39 clés `meta`, la DB 2 en contient 15 331.

### Post-déploiement #816 — 07/12/2026 01:17Z (run 260, lecture seule)

- HEAD = `205f07c5` (merge de #816), `.latest-hash` identique, release `20261207T004101Z` déployée
  par le pipeline (Deploy Production `success`, entrée 00:39:20Z).
- `suppernote-api` et `suppernote-workers` `online`, démarrés à 01:40:55 Paris ; `workers-error.log`
  vide ; aucune erreur `welcome`, `reengagement`, `lifecycle` ou Redis depuis le redémarrage.
- File `onboarding` (DB 2) : `waiting=0`, `active=0`, `delayed=1`, `completed=2`, `failed=0`,
  `getWorkers()` = 1 worker abonné. Le `delayed` est l'ancien `reengagement-stalled-<rid>` créé le
  06/12 23:25Z, échéance 09/12 23:25Z (≈ 3 j).
- `lifecycle-email:*` = **0 clé** (aucun e-mail de cycle de vie envoyé depuis le déploiement).
- `usage_events` : **0 ligne `welcome`**, aucune ligne e-mail depuis 00:39Z, **0 restaurant créé**
  depuis le déploiement — aucun envoi réel n'a eu lieu.
- Interrupteurs : `MARKETING_SENDS_ENABLED` absent du `.env` (défaut zod `false`), allowlist marketing
  4 entrées (sha256 `3c9d4d8a321f18da`), `RESEND_API_KEY` présente (non affichée). Aucun flag modifié.
- **Bloquant** : le correctif du report anti-collision (#817, head `a1358d1a`) est **OPEN**, CI
  `BLOCKED` (API/Dashboard en cours), QA critère 5 **non rejouée**. La prod tourne donc le build
  `205f07c5` où une collision perd le report (`delayed=0`). **Verdict : prod non prête pour le pilote.**

## 10. Escalade

- File `failed > 0`, worker `stopped`/`errored`, ou aucun job `completed` alors que `delayed` est échu :
  carte ops immédiate, ne pas redémarrer en production pendant un service.
- Toute action d'écriture (relance manuelle, réarmement, purge) : **GO de Hamza obligatoire**, avec
  sauvegarde préalable.

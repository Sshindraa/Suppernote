# Preuve P2_CRM — isolation, export et effacement sur PostgreSQL (2026-12-10)

Test : `apps/api/src/modules/customers/__tests__/crm-isolation.postgres.integration.test.ts`, exécuté sur une base
PostgreSQL locale jetable (migrations de production appliquées), puis à chaque CI (étape « Run CRM isolation
PostgreSQL tests (P2_CRM) »).

Deux restaurants en formule Pro, chacun connecté avec sa propre identité de restaurant (l'organisation Clerk est
simulée par en-tête, le reste de la chaîne est réel : routes Fastify, garde de formule, Prisma, PostgreSQL).

| Vérification                                                            | Résultat                         |
| ----------------------------------------------------------------------- | -------------------------------- |
| Export du fichier clients par A : seuls les clients de A                | OK                               |
| Export refusé à un membre d'équipe non propriétaire                     | OK (403)                         |
| A lit la fiche d'un client de B                                         | refusé (404)                     |
| A cherche le téléphone d'un client de B                                 | aucun résultat                   |
| A modifie un client de B (notes, VIP)                                   | refusé (404), B inchangé         |
| A supprime une préférence d'un client de B                              | refusé (404), préférence intacte |
| B lit sa propre fiche                                                   | OK                               |
| Export RGPD d'un client : seules ses données                            | OK                               |
| Effacement RGPD d'un client de A : fiche anonymisée, client de B intact | OK                               |

Défaut trouvé et corrigé pendant la preuve : la modification d'un client d'un autre restaurant (ou inconnu)
répondait 500 au lieu de 404 (`PATCH /customers/:id`, `POST /customers/:id/vip`). Aucune donnée n'était
modifiée, mais l'erreur partait en alerte.

Reste hors de cette preuve : la résolution d'un jeton Clerk réel vers le restaurant (`requireOrg`). La porte
reste `OPEN` tant que Hamza n'a pas décidé si cette preuve suffit ou si un passage avec deux comptes Clerk réels
en staging est exigé.

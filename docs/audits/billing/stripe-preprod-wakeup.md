# Réveil Stripe conditionnel en préproduction

Ce dispositif vise uniquement le projet Supabase PREPROD et le worker existant
`/api/billing/run-stripe` sur `preprod.horseshowplatform.com`. Il ne change ni
le traitement Stripe, ni les signatures des webhooks, ni le worker PDF.

Un webhook authentifié est enregistré dans `billing_hosted_inbox` avant son
acquittement. L'insertion d'un événement immédiatement admissible demande un
réveil via `pg_net`; la requête HTTP ne part qu'après le commit PostgreSQL. Une
réconciliation explicitement enregistrée avec une échéance déjà atteinte peut
également déclencher le réveil. Une insertion annulée ou un doublon ne déclenche
aucun appel supplémentaire. Si l'envoi ne peut pas être mis en file, l'insertion
durable reste acquise et le cron assure le rattrapage.

Le cron `hsp-billing-stripe-preprod` continue à s'exécuter chaque minute côté
Supabase. Il ne contacte Vercel que si le contexte du pilote contient au moins :

- un événement inbox non traité dont `next_attempt_at` est atteint; ou
- une tentative non résolue, ou un remboursement encore en cours sur une
  tentative résolue, qui n'est pas en anomalie et dont l'échéance de
  rapprochement est atteinte.

Cette condition reprend celle de `billing_hosted_next`. Une nouvelle tentative
sans échéance de rapprochement devient admissible 60 secondes après sa dernière
mise à jour. Les échecs d'inbox conservent les délais existants, de 60 secondes à
une heure. Un worker déjà détenteur du bail ne reçoit pas de nouveau réveil;
le prochain passage du cron récupère le travail restant ou un bail expiré.
Le worker conserve son verrou, son traitement d'une tâche par invocation, les
clés d'idempotence Stripe et les autres protections existantes.

`pg_net` est un transport asynchrone, pas la file durable : une notification
perdue après un crash est récupérée par le cron. Une course avec un autre worker
peut néanmoins rendre une requête déjà envoyée inutile; l'absence d'appels à
vide concerne les vérifications effectuées lorsque la file est stable et vide.

La migration ne s'installe que si le cron nommé PREPROD pointe vers l'URL exacte
de préproduction. Elle refuse une configuration ambiguë ou plusieurs contextes
Stripe historiques. Le contexte ainsi identifié doit correspondre à
`BILLING_PILOT_CONTEXT_ID` du déploiement PREPROD. Si ce contexte change, il faut
mettre à jour le dispositif explicitement avant de reprendre le traitement; ne
pas élargir silencieusement le filtre à d'autres concours.

## Contrôles

`node scripts/billing/stripe-wakeup-isolated.mjs` crée un conteneur PostgreSQL
temporaire **sans réseau**, puis le supprime. Il vérifie le garde PREPROD, les
échéances, commit/rollback, doublons, reprises, remboursements, bail occupé,
notification perdue et marche arrière. Les tests de `hosted.test.mjs` et
`stripe-service.test.mjs` conservent les contrôles de signature et d'idempotence.

En PREPROD, contrôler les événements et tentatives du contexte pilote, les
réponses `pg_net` et les invocations Vercel sur un intervalle borné. Ne pas
afficher les en-têtes HTTP, les secrets Vault ni les clés Stripe. Un succès du
cron ne démontre pas à lui seul qu'un paiement a été traité.

## Marche arrière

Exécuter [preprod-stripe-wakeup-rollback.sql](../../../scripts/billing/preprod-stripe-wakeup-rollback.sql)
dans le projet Supabase **PREPROD** uniquement. Le script vérifie le nom et la
commande du job, retire les deux déclencheurs et restaure la commande précédente
du cron. Il ne supprime aucune donnée financière, aucun événement et aucun job
PDF. L'ancienne commande rappellera de nouveau Vercel chaque minute, même à vide.

La marche arrière ne modifie pas l'historique des migrations. Pour réinstaller
ultérieurement ce dispositif en PREPROD, revoir le contexte pilote et exécuter
explicitement la migration correspondante; une migration déjà enregistrée ne
sera pas rejouée automatiquement.

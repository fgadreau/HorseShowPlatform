# Méga robot de tests préproduction

Le robot Playwright crée un utilisateur et une association jetables, utilise les
vrais formulaires HSP et ShowScore, puis supprime uniquement les données de son
exécution. Son parcours inter-apps couvre : création du concours, contacts,
bloc et classe, préparation des inscriptions, ordre de passage, saisie annonceur, approbation du
secrétariat, championnat, calcul des bourses et publication des résultats.

## Revue du parcours — 16 novembre 2026

### Exécution planifiée et choix de la branche

Les démarrages automatiques sont désormais suspendus. La description suivante
présente le mécanisme de planification prévu avant cette suspension.

GitHub lance le cron depuis la branche par défaut `main`. Sur cette branche,
le workflow sert uniquement à déclencher `preprod-e2e.yml` avec `ref=preprod` et
le mode `mega` par défaut. Un lancement manuel depuis `main` est redirigé de la
même façon et conserve le mode demandé. Le job de dispatch n’utilise aucune
clé d’application PREPROD; sa permission Actions en écriture est limitée à ce
job. Le verrou du dispatch est distinct de celui du robot lancé sur `preprod`.

Le scénario exécuté est donc celui de la préproduction, incluant la sélection
explicite de « Création manuelle » avant le champ Prénom. Le parcours réel garde
sa condition `refs/heads/preprod`; aucune branche de maintenance ne reçoit les
secrets PREPROD. Le succès du dispatch confirme seulement le lancement : les
résultats du parcours, des régressions et des contrats SQL sont à lire dans
l’exécution enfant sur `preprod`.

La définition du workflow doit rester synchronisée sur `main` et `preprod`.
Cette synchronisation porte sur le workflow seulement et ne constitue pas
une promotion du code applicatif de préproduction vers la production.

### Chargement du tableau de bord avec 25 inscriptions

Le méga parcours a révélé un délai SQL dépassé dans
`list_dashboard_billing_accounts` après la création des 25 contacts et inscriptions.
Cette lecture de résumé ne doit pas construire les instantanés complets de
documents. Elle agrège directement les frais et les paiements signés des seuls
comptes autorisés, en conservant l’accès personnel/historique et l’accès staff.
Les tests financiers vérifient aussi les totaux après crédit et remboursement,
l’équivalence acheteur/secrétariat et le refus d’un utilisateur tiers.

Le workflow du robot comporte trois résultats indépendants : le parcours réel
HSP → ShowScore, les régressions navigateur des fonctions récentes et les contrats
SQL dans une base Docker locale jetable. Un échec inter-apps ne masque plus les
résultats des nouveaux modules. Aucune de ces étapes ne tolère silencieusement
un échec et les tests SQL ne reçoivent aucune clé de préproduction.

`npm run test:robot:recent` exécute les suites des rôles, paramètres du concours,
imports de cartes, annulations, poste de contrôle, export comptable, retrait de
l'ancienne facturation, factures PDF/courriel (transport simulé), rapports NRHA
avec/sans conversion, accès agent et fiches des chevaux, nominations CSV,
draw de présentation, éligibilités
maison (listes multiples, cartes incompatibles), chevaux avec stalle, horaire et
billetterie. Cette dernière couvre les quantités et préférences, taxes, achat
manuel ou immédiat, export/impression, annulation et événement autonome. Ces
écrans utilisent des services simulés : leur succès n'est pas présenté comme une
preuve de paiement Stripe réel.

Les contrats SQL rejouent toutes les migrations et vérifient notamment les
éligibilités, nominations uniques cheval/programme, écritures et export comptable,
paiements et crédits de billets, confidentialité et réservations simultanées de
la dernière place. Les résultats détaillés sont conservés dans les artefacts du
workflow. Le formulaire du bloc utilise désormais « Nombre de juges » puis
« Juge 1 », conformément à l'interface actuelle.

Les branches `robot/**` exécutent uniquement les deux volets isolés. Le parcours
réel demeure réservé à `preprod`, conformément à la protection de cet
environnement GitHub ; les branches de maintenance ne reçoivent pas ses secrets.

### Fixture financière du parcours réel

Le show jetable adopte désormais le moteur de comptes avant la création des
inscriptions. Le serveur enregistre un périmètre associé au compte `e2e+...@example.test`,
au slug exact de son association et à un jeton de nettoyage conservé seulement
dans le processus Node. Cette préparation ne réactive pas l'ancienne facturation.

Le mécanisme serveur est désactivé par défaut (`e2e_robot_settings.enabled=false`)
et inaccessible aux rôles public, anonyme et authentifié. Il est activé explicitement
sur PREPROD seulement. Les appels exigent le rôle serveur, le compte fictif exact,
son association et son jeton ; aucun autre membre n'est accepté dans ce périmètre.
Le nettoyage suit les dépendances enfants de cette association, conserve les
parents globaux et restaure les modes des triggers sous les verrous de transaction.
Il refuse tout périmètre contenant un paiement, un document financier ou une
tentative Stripe : ce robot ne doit pas effacer une activité financière réelle.
Les tests SQL vérifient ces refus et la restauration des protections.

Le formulaire contact démarre sur l'import NRHA. Le robot choisit explicitement
« Création manuelle » avant de remplir le prénom et le nom. Le deuxième prénom
n'est plus saisi manuellement; les valeurs existantes et importées sont conservées.
La navigation horaire / ShowScore / résultats utilise les URL du concours et
vérifie l'association et le concours de la fixture, plutôt que d'anciens boutons
de la navigation principale.

La couverture doit être lue étape par étape : un succès de ce robot ne signifie
pas encore que tous les parcours client du show pilote ont été exécutés.

| Parcours | Transport / preuve du robot inter-apps |
| --- | --- |
| Connexion, concours, ouverture, annonce | Formulaires réels HSP |
| Contacts manuels et recherche | Formulaires réels HSP, réponse de création et auteur vérifiés |
| Bloc, classe, admissibilité configurée, grille de bourses | Formulaires réels HSP, valeurs relues en base |
| Chevaux et documents santé | Fixtures écrites par le processus Node de test; aucune preuve de création par les formulaires client |
| Inscriptions et dossards | API avec la session authentifiée de l'administrateur jetable, dossard personnel explicite, contrôles serveur conservés; aucune preuve de création par le formulaire client |
| Ordre de passage et transfert vers ShowScore | Interface HSP et données sauvegardées ShowScore |
| Draw de présentation | Interface et RPC réels, participants/cases score vérifiés, versions du draw inchangées |
| Annonceur, NS, scratch, écrans publics, chrono warm-up | Interfaces réelles ShowScore; NS/scratch seulement si au moins cinq participants |
| Approbation, publication, retour HSP, championnat | Interfaces réelles et vérifications en base |
| Calcul, révision, publication des bourses | Interface HSP et montants relus en base |
| Réservations, adhésions, facturation, paiements Stripe et remboursements | Hors du robot inter-apps actuel; les suites ciblées ne remplacent pas une répétition réelle de ces parcours sur le même show |

Les tests ciblés existants (`test:reservations:browser`,
`test:memberships:browser`, `scripts/billing/finance-browser.mjs`,
`scripts/billing/invoice-print.browser.mjs`) complètent la régression des écrans.
Leurs fixtures et transports simulés restent distincts de l'exécution du robot
contre les services PREPROD. Un show pilote réellement A à Z doit encore réunir
ces parcours avec les inscriptions client, puis les paiements sandbox et la
clôture financière dans un même scénario isolé. Aucune couverture manquante
n'est remplacée par un test ignoré ou par un assouplissement des assertions.

La classe testée est configurée comme une vraie classe sanctionnée : frais
d'inscription et de juge, argent ajouté, trophée, retenue de l'organisateur,
redevance à l'association sanctionneuse, critères d'admissibilité et grille de
répartition des prix. Le robot vérifie les montants dans l'interface et dans la
base avant et après le retour de ShowScore vers HSP.

Pour rendre les inscriptions réellement admissibles, chaque cavalier reçoit un
cheval distinct avec un Coggins et un vaccin combiné approuvés ainsi qu'une
validation d'identité. Le robot ne contourne donc pas les contrôles de santé et
d'identification nécessaires avant la sortie de l'ordre de passage.

Les deux meilleurs scores sont à égalité afin de vérifier le partage des deux
premières parts de la bourse. À partir de cinq cavaliers, le robot ajoute aussi
un `No score` et un `Scratch`. Ces inscriptions demeurent dans les revenus de la
classe, mais elles ne sont pas ajoutées aux lignes actives du championnat. Les
23 résultats scorés du mode méga sont importés et le robot vérifie les 10 équipes
qui reçoivent effectivement des points selon la règle AQR.

Dans ShowScore, la gestion du show et de ses blocs forme une seule page. Le
robot confirme que les blocs de la journée active sont déjà présents sous les
onglets, que le lien intermédiaire `Ouvrir les blocs` a disparu et que les
anciennes URL de journée redirigent vers cette page canonique. Il change aussi
de journée dans cette gestion unifiée, l'annonceur, les scribes, le secrétariat,
l'horaire et le suivi du temps. Un marqueur navigateur confirme ces changements
dans la page courante, sans rechargement complet, puis le robot revient à la
journée contenant la classe avant de poursuivre le parcours. Dans la gestion
du show, il confirme aussi que la barre compacte de la journée active conserve
les actions `Modifier` et `Supprimer`.

Le même parcours garde cinq écrans publics ShowScore ouverts sans session
utilisateur : TV générale, TV filtrée sur l'arène du bloc, TV du manège principal
en mode compétition, TV livestream et source navigateur OBS. Le robot configure
et téléverse un petit MP4 réel pour le manège principal, vérifie sa lecture, puis
nettoie aussi ce média jetable. Il ouvre les trois vues TV principales par leurs
codes courts afin de vérifier les redirections publiques.

Le robot crée aussi un paid warm-up complet dans ShowScore, configure son manège,
sa durée, sa visibilité publique et son cavalier, puis le démarre depuis la vue
annonceur. Il vérifie que le chrono est visible et diminue chaque seconde sur la
TV générale et la TV du manège principal sans rechargement. Il termine ensuite
le cavalier, confirme la fermeture automatique du live warm-up et poursuit le
bloc de compétition normal.

Tous les écrans sont validés en 1920 × 1080. Les TV générale, d'arène et de
compétition doivent afficher le cavalier en piste, le premier score, le `No score`,
le `Scratch` et l'état final du bloc. La TV livestream doit afficher son état
d'attente programmé; un vrai différé YouTube de cinq minutes nécessite un direct
externe avec DVR et demeure donc hors du jeu jetable. Un marqueur navigateur
prouve que les mises à jour arrivent sans rechargement de page. Le robot vérifie
aussi que le fond racine OBS est transparent et joint des captures de chaque vue
au rapport Playwright. Cette couverture valide les pages qui alimentent les
appareils; elle ne prétend pas tester les panneaux TV physiques, le logiciel OBS
installé ni l'encodage vidéo de l'ordinateur de diffusion.

## Garde-fous

Une exécution avec écriture est refusée sauf si toutes ces conditions sont vraies :

- `E2E_ALLOW_WRITES=true` est explicite;
- l'environnement est `local`, `development`, `staging`, `preview` ou `test`;
- la référence extraite de l'URL Supabase correspond à la référence déclarée;
- la référence courante est différente de la référence PROD;
- le nom de l'association commence par `[E2E]`, son slug par `e2e-` et le compte
  utilise `example.test` avant tout nettoyage.

Le `service-role` demeure uniquement dans le processus Node de test. Il n'est
jamais transmis au navigateur ou à Vite. Il sert à créer le compte jetable,
retrouver l'association exacte et effectuer le nettoyage final. L'association
est créée par la fonction Supabase officielle avec la session de cet utilisateur;
les opérations fonctionnelles suivantes passent par l'interface et les politiques
RLS normales.

Si un processus est interrompu avant le nettoyage final, le lancement suivant
lit l'ancien état E2E et le nettoie de façon ciblée avant de créer un nouveau
`runId`.

## Exécution locale

Pré-requis : Supabase local démarré, migrations et seed appliqués, puis Chromium
Playwright installé une fois.

```bash
npx supabase start
npx supabase db reset
npm run test:e2e:install
npm run test:e2e:local
```

Le lanceur local récupère les clés du Supabase local sans les écrire sur disque.
Il réutilise `VITE_PRODUCTION_SUPABASE_PROJECT_REF` de la configuration du dépôt
pour conserver le garde-fou anti-PROD.

Pour le jeu plus volumineux :

```bash
npm run test:e2e:local:mega
```

## Exécution en préproduction

Créer `.env.e2e.local` depuis `.env.e2e.example`, ou injecter les mêmes valeurs
depuis le gestionnaire de secrets CI :

```text
E2E_BASE_URL=https://<url-preprod-hsp>
E2E_SHOWSCORE_URL=https://<url-preprod-showscore>
E2E_DEPLOY_ENV=staging
E2E_ALLOW_WRITES=true
E2E_SUPABASE_URL=https://<ref-preprod>.supabase.co
E2E_SUPABASE_PUBLISHABLE_KEY=<clé publique preprod>
E2E_SUPABASE_SERVICE_ROLE_KEY=<secret preprod, serveur seulement>
E2E_SUPABASE_PROJECT_REF=<ref-preprod>
E2E_PRODUCTION_SUPABASE_PROJECT_REF=<ref-prod>
VERCEL_AUTOMATION_BYPASS_SECRET=<secret automation du projet Vercel>
SHOWSCORE_VERCEL_AUTOMATION_BYPASS_SECRET=<optionnel si ShowScore est protégé>
```

Le dernier secret est transmis à Vercel par les en-têtes
`x-vercel-protection-bypass` et `x-vercel-set-bypass-cookie`. Le Preview reste
protégé pour le public; seul le robot autorisé contourne la page SSO.

Puis lancer :

```bash
npm run test:e2e:smoke
npm run test:e2e:mega
```

`smoke` fait traverser le parcours à trois cavaliers représentatifs. `mega` en
fait traverser 25 par défaut. Chaque cavalier possède son contact, son cheval,
ses documents, son inscription, son passage ShowScore et son résultat HSP.
`E2E_DATASET_SIZE` permet de choisir de 1 à 100 cavaliers. Les valeurs sont
reproductibles pour un `runId` et incluent accents, apostrophes, Unicode,
coordonnées réalistes et une longueur limite de champ.

## Rapports et diagnostic

- rapport HTML : `playwright-report/index.html`;
- traces, vidéos et captures en échec : `test-results/e2e`;
- `E2E_KEEP_DATA=true` conserve exceptionnellement le jeu jetable pour inspection.

Lorsque des données sont conservées, supprimer manuellement seulement
l'association `[E2E]` correspondant au `runId`, puis le compte `example.test`.
Ne jamais activer cette option dans l'automatisation GitHub.

## Automatisation GitHub

Les démarrages automatiques du robot, la nuit et lors d'une mise à jour de
`preprod` ou d'une branche de maintenance, sont suspendus jusqu'à sa mise à jour.
Le workflow `.github/workflows/preprod-e2e.yml` permet un déclenchement manuel
`smoke` ou `mega` et expose `workflow_call` pour être appelé par un autre
déploiement. Les variables non sensibles sont configurées dans GitHub Variables
et les clés dans GitHub Secrets. Le rapport Playwright est téléversé comme
artefact même en cas d'échec.

La cible demeure l'URL et le projet Supabase de `preprod`. Les garde-fous comparent
également la référence Supabase avec celle de PROD avant toute écriture.

## Capacité publique

Le méga robot valide le parcours métier, mais ne représente pas à lui seul des
centaines de visiteurs. Le test complémentaire décrit dans
[`SHOWSCORE_CAPACITY_TEST.md`](./SHOWSCORE_CAPACITY_TEST.md) ouvre simultanément
les TV, les cellulaires et OBS, puis mesure les budgets REST et les erreurs
Realtime sans modifier les données du show.

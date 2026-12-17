# PDF financiers à la demande en préproduction

Les boutons « Télécharger le PDF » et « Ouvrir le PDF pour imprimer » génèrent
un PDF lors de chaque demande. Le serveur vérifie la session et les droits
d'accès, puis reconstruit le document à partir du snapshot financier enregistré.
Les montants, taxes, paiements et autres données financières restent conservés
dans le document immuable; le fichier PDF généré n'est pas archivé par cette
fonction.

L'écran ne vérifie plus en boucle une version PDF archivée. Le cron PDF n'est
pas installé dans le script de planification PREPROD. Les anciennes lignes de
`billing_outbox` et les éventuels fichiers archivés existants ne sont ni
supprimés ni retraités. La file historique peut encore recevoir des métadonnées
lors de la création d'un document financier, mais ne lance aucun worker sans
planification ou appel explicite.

Chaque demande démarre un rendu PDF et consomme du CPU. Une génération répétée
utilise toujours les données financières conservées, mais une évolution future
du modèle de présentation peut modifier l'apparence ou les octets du fichier :
ce mécanisme ne promet pas la reproduction à l'identique d'un ancien PDF.

Les contrôles de `scripts/billing/invoice-delivery.test.mjs` vérifient les
droits et la régénération sur chaque demande. Le test navigateur
`scripts/billing/finance-browser.mjs` vérifie que l'ouverture d'un document
ne consulte plus le worker d'archivage et que les téléchargements restent
possibles.

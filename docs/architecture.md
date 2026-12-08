# Architecture et plan V2.0

```mermaid
flowchart LR
  U["iPhone PWA / navigateur"] --> C["Cloudflare Workers Static Assets · HTTPS"]
  U --> A["Supabase Auth"]
  U --> R["API et RPC PostgreSQL · RLS"]
  A --> R
  P["Supabase Cron"] --> D["PostgreSQL · échéances et centre interne"]
  P --> E["Supabase Edge Function · lots Web Push"]
  E --> D
  E --> W["Services Web Push"]
  W --> U
```

## Frontières et sécurité

Un projet Supabase indépendant porte Auth, les données métier et les traitements planifiés. Un Worker indépendant sert les fichiers Vite. Les utilisateurs autorisés se connectent par e-mail et mot de passe. Le projet désactive l’inscription publique. L’administration invite les collaborateurs et configure la récupération et le MFA TOTP. Toutes les routes métier valident la session. Les requêtes Supabase utilisent la session de l’utilisateur et les policies RLS. Les RPC transactionnelles vérifient systématiquement l’appartenance et les droits. Seules les tâches serveur strictement nécessaires utilisent des identifiants privilégiés.

Les rôles et permissions sont définis via `memberships` avec un périmètre par organisation. Les politiques contrôlent les lignes et les opérations. Le super administrateur gère les tarifs, collaborateurs, paramètres, finances, exports et audit. Le gestionnaire gère les clients, abonnements, paiements, rappels et préparations WhatsApp. Les données sensibles qui requièrent des droits différents, comme le coût de revient, sont protégées via des colonnes ou accès distincts. Limiter les accès sensibles côté serveur. Mettre à jour la CSP pour autoriser seulement l’URL du projet Supabase dédié. Le Service Worker sera limité aux ressources statiques versionnées et aux notifications. Toute donnée privée est chargée en ligne. La déconnexion invalide la session selon son périmètre et nettoie l’état privé.

## Modèle des données à migrer à partir de la phase 2

| Domaine | Tables et contraintes |
| --- | --- |
| Accès | `organizations`, `profiles`, `memberships` avec unicité utilisateur/organisation et contrôle explicite des rôles. |
| Clients | `clients` avec référence IVN, téléphone normalisé unique par organisation, statut, archivage et suppression contrôlée. |
| Catalogue | `services`, `service_groups`, `service_plans`, `promotions`. Les formules se rattachent à un service ou sous-groupe identifié, avec intervalle de validité, nature de licence et disponibilité. |
| Abonnements | `subscriptions` avec référence SUB et `subscription_periods` avec activation, expiration, durée saisie, prix, remise et coûts historiques. |
| Finances | `payments`, `expenses` et coûts protégés par droits dédiés. Montants XAF entiers, date/heure réelle de l’opération, référence de transaction, auteur et clé d’idempotence. |
| Rappels | `reminder_rules`, `reminders`, `notifications`, `notification_receipts`, `push_subscriptions`, `notification_deliveries`, `job_runs`. |
| Administration | `message_templates`, `contact_logs`, `settings`, `audit_logs`, suivi des imports et restauration transactionnelle. |

UUID pour les clés techniques, références métier générées côté base, clés étrangères qui respectent le périmètre de l’organisation, index pour les recherches et échéances, horodatages de création et de modification. Les tarifs initiaux fournis sont des données d’amorçage modifiables. Netflix Partagé et Netflix Privé seront créés séparément avec tarifs et formules à renseigner. Sous-groupes administrables pour tous les services. Le client reste unique et ses abonnements déterminent ses rattachements aux sous-groupes. Les statistiques, paiements, renouvellements et rappels utilisent le rattachement de la période correspondante. Un tarif futur ne change jamais la période historique. Les offres éducatives ou non revendables sont distinctes et exclues des ventes.

## Dates, argent et rappels

- Dates civiles pour activation et expiration, instants `timestamptz` pour paiements, événements et livraisons. Durée entière positive, unité jour/semaine/mois/année. À défaut de jour équivalent, utiliser le dernier jour du mois cible. Les corrections administratives manuelles sont validées et auditées.
- Convention initiale. L’abonnement expire au premier instant du jour suivant la date d’échéance, dans le fuseau de l’organisation. Il peut donc avoir le statut « Expire aujourd’hui » pendant toute la date affichée. Le renouvellement part de l’échéance existante si elle n’est pas dépassée ou de la réactivation sinon. Une transaction enregistre la période, le paiement éventuel et la replanification avec protection contre les répétitions.
- Chaque encaissement validé compte une fois. Un paiement partiel contributeur correspond au montant effectivement encaissé. Dépenses et coûts sont rapprochés pour éviter de comptabiliser deux fois une même charge. Un remboursement est représenté par un ajustement financier traçable.
- Les règles initiales J-7, J-2, J-0 et 09 h à Douala sont des données configurables. Ajouter des règles et des horaires spécifiques, modifier les échéances, puis annuler et remplacer les rappels obsolètes dans la même transaction.
- Cron réclame de petits lots par verrou et bail. Associer chaque occurrence à l’abonnement, sa période, la date d’expiration et la règle. Une contrainte unique par événement puis par appareil protège la déduplication. Le centre interne et la demande d’envoi sont créés transactionnellement. Limiter les tentatives, traiter les réponses 404/410, borner la fenêtre de rattrapage et surveiller `job_runs`. Une interruption après acceptation par le service Push peut créer une ambiguïté malgré l’idempotence en base. Le tag du Service Worker identifie le même événement.
- Les liens de notification ciblent une route locale authentifiée. Le texte en écran verrouillé peut être générique. WhatsApp ouvre uniquement un brouillon manuel. Les preuves de contact sont des actions explicites.

## Plan et critères de vérification

| Phase | Livraison et vérification |
| --- | --- |
| 1 | Socle responsive, règles de dates, CI, audit V1, architecture et configuration Cloudflare à blanc. |
| 2 | Migrations, Auth, profils et rôles. Tester accès anonyme, non-membre, rôle gestionnaire, permissions super admin et cycle de session. |
| 3 | Clients, catalogue, sous-groupes, promotions, abonnements et vues actives/urgentes/expirées. Vérifier normalisation, doublons, intégrité, dates et exclusions de licence. |
| 4 | Paiements, dépenses, renouvellements et historique. Vérifier renouvellements avant/après, transactions concurrentes, calcul des encaissements et export. |
| 5 | Cron, replanification, préférences J-7/J-2/J-0, rattrapage, centre interne et historique des notifications. Tester idempotence et reprise après panne. |
| 6 | Manifest, service worker, appareils et VAPID. Tester refus, abonnement invalide, confidentialité, notification de test et lien protégé. |
| 7 | WhatsApp, clients à relancer et contactés, calendrier et ICS, compteurs, statistiques et bénéfices. Tester filtrage, encodage et recettes/dépenses. |
| 8 | Collaborateurs, journal, archives, corbeille, sauvegarde JSON, import et exports CSV/Excel. Tester les permissions, la validation et la restauration. |
| 9 | Audit transversal et tests d’intégration mobiles, RLS, accès API, sauvegardes, hors ligne et erreurs push. |
| 10 | Ciblage et déploiement approuvés. Vérifier HTTPS, installation, réception et ouverture sur un vrai iPhone avec l’utilisateur. |

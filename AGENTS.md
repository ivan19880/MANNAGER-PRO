# Ivanovich Subscription Manager

- Travailler exclusivement dans `ivan19880/MANNAGER-PRO` (ancien nom : `ivan19880/ivanovich-subscription-manager`, ID GitHub 1488999212). La plateforme de streaming `ivanovic-cinema-compass` et ses ressources sont hors périmètre.
- Avant toute opération distante, vérifier le dépôt, la branche, le compte Cloudflare, le nom du Worker et la référence du projet Supabase visés. Chaque service et chaque clé doivent être dédiés à cette application.
- Obtenir l’autorisation de l’utilisateur avant un déploiement en production, une modification de ressources existantes ou une activation de facturation.
- Utiliser Node 24 et `npm ci`. Avant de terminer une phase, lancer `npm run lint`, `npm run typecheck`, `npm test` et `npm run build`. Tester les parcours modifiés et versionner les migrations.
- Tester les autorisations au niveau de PostgreSQL et des fonctions serveur. Utiliser des données synthétiques en test. Garder les secrets et sauvegardes métier hors du dépôt.
- Afficher l’état réel des services. L’interface et les messages utilisateur sont en français.
- Jusqu’à la phase 10, fournir des rapports courts et précis. Joindre au plus une capture représentative quand elle est pertinente. Préserver les contrôles de sécurité et les tests fonctionnels, et réutiliser le travail déjà validé.

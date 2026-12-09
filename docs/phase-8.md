# Phase 8 — Dates précises, rappels et sauvegardes

Les périodes existantes conservent leur ancienne journée d’expiration incluse. L’échéance précise correspond au début du jour suivant dans le fuseau métier historique. Les périodes saisies depuis l’interface utilisent Africa/Douala, au format 24 heures. J-7 et J-2 suivent leur horaire configuré et gardent leurs dates historiques sur les périodes existantes. J-0 suit l’instant d’expiration, sauf exception saisie sur la période. Les deux Cron et la déduplication existants restent en service.

Le Push détaillé affiche le client, le service, la formule et l’échéance. Le mode confidentiel affiche un texte générique. Le lien ouvre la fiche après authentification. L’icône de l’application installée utilise le logo officiel.

Le super administrateur peut rechercher le journal et exporter sa page filtrée. Le journal conserve l’auteur, l’heure, l’action, la référence et les noms des champs modifiés. Les anciens événements commencent à être journalisés à l’installation des déclencheurs. Les tâches Cron gardent leur propre journal technique.

La sauvegarde métier est chiffrée dans le navigateur. Conserver la phrase secrète en lieu sûr, séparément du fichier. Les exports CSV contiennent des informations personnelles et doivent être conservés dans un dossier privé. La restauration est réservée au même espace. Prévisualiser les ajouts, puis saisir `RESTAURER` pour confirmer. Les fiches existantes sont préservées et une erreur de contrainte annule l’ensemble de l’import. Les comptes, appareils et secrets sont gérés par les services dédiés.

## Validation et mise en ligne

- Tester les migrations et la restauration sur une instance locale. Vérifier la permission super administrateur, la confidentialité du Push et les dates historiques.
- Après autorisation, vérifier la cible Supabase `cqwlrlzhcphtygoctvvx`, exporter une sauvegarde, appliquer les migrations des phases 7 et 8 dans leur ordre et mettre à jour `send-push`. Recontrôler l’état des deux Cron.
- Mettre à jour le Worker iPhone existant sur Cloudflare Free et vérifier l’URL actuelle. Sur l’iPhone installé, confirmer un rappel détaillé, le mode confidentiel et l’ouverture de la fiche.

# Phase 5 · Rappels automatiques

Supabase Cron déclenche une fonction PostgreSQL privée toutes les cinq minutes. Le planificateur ne dépend pas d’un navigateur ni d’une Edge Function. Les règles initiales sont J-7, J-2 et J-0 à 09 h dans le fuseau de l’organisation. Le super administrateur peut modifier le fuseau, les règles et leurs horaires, ou remplacer l’horaire d’une occurrence pour une période donnée.

Le traitement prend au plus 100 abonnements à replanifier et 100 à notifier par exécution. Les changements de date, suspensions, annulations, renouvellements et modifications de règles repassent par la file. Le job verrouille les abonnements en cours de traitement et la base refuse un deuxième événement pour la même occurrence. En reprise, la fenêtre est de 24 h. Si plusieurs rappels sont dus pour le même abonnement, seul le plus récent est publié. Les échecs SQL annulent le traitement en cours et sont identifiés par un code SQL dans le journal des exécutions.

Le centre de notifications affiche le badge non lu, le détail de l’échéance, l’historique, le lien vers l’abonnement et la préparation manuelle de WhatsApp. Lecture et archivage sont propres à chaque collaborateur. Les paiements validés, remboursements et renouvellements alimentent aussi le centre interne. Les canaux push et leurs tentatives de livraison seront traités en phase 6.

## Activation après autorisation

Appliquer la migration de phase 5 après celles des phases 3 et 4, sur le seul projet Supabase dédié. Dans SQL Editor, tester d’abord sous le rôle propriétaire avec `select private.run_reminder_job();` et vérifier `public.job_runs`. Vérifier que le projet Free propose l’intégration Cron. Après validation de la cible et approbation, exécuter `scripts/activate-reminder-cron.sql`. Ce script active `pg_cron` si nécessaire et crée ou actualise uniquement le job `ivanovich-subscription-reminders`. Aucun secret et aucune requête HTTP ne sont nécessaires à ce stade. Ne pas activer le job sur une base de production sans accord.

Tests sur PostgreSQL : calcul des échéances et heures, déduplication, replanification, suspension, rattrapage borné, reçus par utilisateur, isolation et refus d’invocation depuis les rôles clients. Le déclenchement récurrent réel est à vérifier sur le projet dédié après activation autorisée.

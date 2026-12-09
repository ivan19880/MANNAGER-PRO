# Validation distante · Phases 3 et 4

Cible unique : projet Supabase `ivanovich-subscription-manager`, référence `cqwlrlzhcphtygoctvvx`. Les migrations 3 et 4 ont été appliquées et vérifiées en transaction annulée sur ce projet. Le tableau décrit les interventions réalisées.

| Intervention soumise à autorisation | Effet |
| --- | --- |
| Appliquer `20261208224543_subscription_management.sql` | Ajoute les fonctions d’abonnement et de corbeille, et la vue des périodes courantes. Remplace la politique `clients.member_read` dans la même transaction pour réserver les fiches en corbeille au super administrateur. |
| Appliquer ensuite `20261208224610_payments_and_renewals.sql` | Ajoute les tables de paiements, dépenses et renouvellements, ainsi que les fonctions, droits et protections du registre financier. |
| Exécuter les essais distants après le contrôle d’historique | Vérifie rôles, dates, paiements et renouvellements avec des fixtures synthétiques dans une transaction terminée par `ROLLBACK`. |

Les deux migrations ne suppriment ni objet de données ni ligne pendant leur application. Les mises à jour figurent dans le corps des fonctions et prennent effet lors d’une action métier autorisée. La corbeille marque une fiche et préserve ses relations. Aucune modification d’un projet tiers, extension facturable ou activation de cron n’est nécessaire aux phases 3 et 4.

Vérifier la référence et l’historique avant l’application, tester l’ordre sur une base isolée puis contrôler l’historique après chaque opération. Avec la CLI liée explicitement au projet, inspecter `supabase db push --dry-run` et limiter la chaîne à ces deux migrations. Si le service de migration génère ses propres numéros, relever les versions effectivement enregistrées et aligner les noms de fichiers avant les prochains déploiements.

## Première connexion sans déploiement public

Lancer le commit de phase 2 déjà fusionné sur **votre propre ordinateur**. Il est compatible avec le schéma actuellement en ligne. Depuis le dépôt dédié :

```sh
git worktree add --detach ../ivanovich-connexion f2fc3c4
cd ../ivanovich-connexion
npm ci
```

Créer dans ce dossier `.env.local` :

```dotenv
VITE_SUPABASE_URL=https://cqwlrlzhcphtygoctvvx.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_...
```

Copier uniquement la clé **publiable** du projet dédié, puis lancer `npm run dev -- --host 127.0.0.1 --port 5173 --strictPort`. Ouvrir `http://127.0.0.1:5173/`, saisir soi-même les identifiants, vérifier l’affichage **Super administrateur**, activer le TOTP dans **Compte et sécurité**, puis se déconnecter et vérifier la connexion avec un nouveau code. Le mot de passe et le secret TOTP restent dans le navigateur de l’utilisateur et son application d’authentification. Dans Supabase, vérifier que l’inscription publique et la connexion anonyme sont désactivées. La récupération par e-mail sur ce poste nécessite l’URL exacte `http://127.0.0.1:5173/?recovery=1` dans les redirections autorisées.

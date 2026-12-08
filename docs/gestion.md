# Phase 3 · Clients, catalogue et abonnements

Les écrans sont accessibles après vérification de l’appartenance à Streaming by Ivanovich. La phase utilise la même authentification et les mêmes politiques d’organisation que la phase 2.

- **Clients**. Ajouter, modifier et rechercher des clients. Les téléphones sont normalisés en base et un doublon est refusé. L’archivage conserve les abonnements. Seul un super administrateur peut mettre une fiche archivée à la corbeille ou en sortir. La corbeille conserve la fiche, son numéro et ses références historiques. Une fiche ayant un abonnement non expiré et non annulé reste protégée.
- **Catalogue**. Les super administrateurs peuvent créer et modifier services, sous-groupes, formules, tarifs et promotions. Les gestionnaires disposent d’un accès de lecture. L’activation commerciale d’un sous-groupe requiert une licence commerciale et une confirmation de distribution autorisée. Netflix Partagé et Netflix Privé ont chacun leurs formules et promotions. La promotion utilise l’heure de Douala dans le formulaire.
- **Abonnements**. Sélectionner un client existant ou créer sa fiche, choisir une offre commerciale disponible, saisir une durée, une activation et éventuellement une expiration personnalisée. L’offre et le prix sont vérifiés côté base. Une promotion active retenue correspond au prix le plus bas parmi le tarif catalogue et les promotions actives de la formule. La remise saisie s’applique à ce prix. Le montant enregistré est conservé si le catalogue change. Une édition refuse une fiche modifiée entre-temps et conserve les références de client, sous-groupe et formule. Les changements d’expiration, suspensions et annulations invalident les rappels existants concernés. La génération des nouvelles occurrences arrivera avec le planificateur.
- **Filtres**. Rechercher par client, numéro, groupe ou référence et filtrer par service, sous-groupe, statut et intervalle d’expiration. La date civile utilisée pour le statut suit le fuseau paramétré dans Supabase.
- **WhatsApp**. Les fiches ouvrent la conversation par numéro international. Les modèles, la copie et le journal de contact sont prévus dans le module WhatsApp.

## Installer en local

Appliquer les migrations sur une base de développement dédiée selon le [guide Supabase](supabase.md). Utiliser la clé publique et l’URL de ce projet de test, puis démarrer Vite. En test, activer un service et un sous-groupe autorisé, et créer une formule disponible avant de vendre. Aucune donnée de test n’est ajoutée au projet distant.

La migration `20261208214348_subscription_management.sql` introduit les opérations transactionnelles et la vue à sécurité invocateur servant les périodes courantes. Elle reste à appliquer au projet dédié après validation et autorisation. Les modes de paiement, les écritures financières, les coûts de revient et les renouvellements appartiennent à la phase 4.

## Vérifications

La suite automatisée vérifie la normalisation des numéros, les rôles, l’isolation inter-organisations, la corbeille réversible, le prix promotionnel, les droits d’écriture, le calcul de fin de mois et les dates personnalisées. Elle vérifie aussi la conservation du prix historique et l’invalidation d’un rappel lié à une ancienne date.

Dans Chromium avec PostgreSQL, GoTrue et PostgREST locaux, un super administrateur a créé un service, un sous-groupe et une formule tarifée sur ordinateur. Le gestionnaire a créé un client et un abonnement sur téléphone, vérifié le calcul du 31 janvier au 29 février, puis modifié la date d’expiration.

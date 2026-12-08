# Phase 2 · Base de données et authentification

## Validation locale

Le fichier SQL versionné dans `supabase/migrations/` initialise uniquement une base vierge dédiée. Il crée les organisations, profils, appartenances, paramètres, clients, services, sous-groupes, formules, promotions et périodes. Les tables des règles et échéances préparent le moteur de rappels. Les données des appareils et des livraisons résident dans le schéma privé, hors de l’API navigateur.

Les six services et les prix du cahier des charges sont fournis comme données d’amorçage. Les quatre prix Netflix Premium restent au niveau du service comme références. Les deux sous-groupes Netflix Partagé et Netflix Privé ont leurs propres disponibilités et recevront leurs propres formules. Le catalogue démarre indisponible à la vente jusqu’à vérification des droits de distribution.

Les gestionnaires peuvent consulter le catalogue et gérer les fiches clients avec des droits limités aux colonnes nécessaires. Les super administrateurs peuvent aussi modifier la configuration, les services, les prix, les promotions et les règles de rappel de leur organisation. Les écritures dans les abonnements, périodes, notifications et appareils seront introduites avec leurs opérations métier transactionnelles. Les rôles sont attribués par une opération privilégiée documentée ci-dessous. Les politiques vérifient l’appartenance active et la session. Un compte ayant configuré le TOTP doit valider son second facteur pour accéder aux données.

```sh
npm ci
npm test
npm run lint
npm run typecheck
npm run build
```

Les tests SQL utilisent PostgreSQL embarqué via PGlite avec un schéma Auth de test. Ils exécutent la migration réelle et vérifient les contrôles RLS, les contraintes et les données d’amorçage. Avec Docker et la CLI Supabase, `supabase start` permet de démarrer la pile dédiée et d’appliquer les migrations locales. `supabase db reset --local` efface puis recrée **la base de développement locale**, après vérification de la cible. Les exemples de récupération sont prévus pour `http://127.0.0.1:5173/?recovery=1`, dans le navigateur ayant demandé le lien.

## Configuration du projet distant à effectuer avec le propriétaire

1. Dans le tableau de bord Supabase, sélectionner une organisation **Free** disposant d’un emplacement libre. Créer un **nouveau projet** `ivanovich-subscription-manager` avec un mot de passe de base distinct, conservé dans un gestionnaire de mots de passe. Relever la **Project Reference** dans les paramètres du nouveau projet. En cas de quota atteint, garder la configuration en attente et signaler le blocage.
2. Transmettre uniquement la référence et l’URL du projet. Vérifier ensemble que la référence correspond au projet dédié, que la base est neuve et que les tables de la plateforme de streaming appartiennent à une autre référence. Confirmer la cible avant d’appliquer la migration. Un accès Supabase en lecture seule, s’il est disponible, suffit pour cette première vérification.
3. Dans **Authentication**, désactiver les nouvelles inscriptions et la connexion anonyme. Activer le fournisseur Email et le TOTP. Fixer un mot de passe minimum de 12 caractères et activer la vérification lors d’un changement de mot de passe. Régler la durée des JWT et les limites Auth d’après les besoins d’exploitation. Renseigner le Site URL et l’URL exacte de redirection de récupération. En production, renseigner le domaine HTTPS dédié avec le chemin `/?recovery=1`. Configurer un SMTP autorisé si la politique d’envoi Supabase par défaut limite les destinataires.
4. Après validation de la cible, appliquer les fichiers dans `supabase/migrations/` au projet neuf via la CLI, puis vérifier l’historique des migrations et le Security Advisor. Confirmer le projet lié avant `supabase db push --dry-run`, puis avant chaque application réelle. Le dépôt ne contient aucune référence de projet liée.
5. Dans **Authentication → Users**, créer le premier utilisateur autorisé ou l’inviter selon la procédure de l’organisation. Le mot de passe est géré par Auth, et le lien de récupération de l’application permet de le définir. Utiliser le SQL Editor du **projet dédié** pour l’association initiale du compte après vérification de son UUID Auth. Remplacer uniquement le nom affiché et l’UUID dans cet exemple.

```sql
begin;
insert into public.profiles (user_id, display_name)
values ('UUID_AUTH_DU_PREMIER_ADMIN'::uuid, 'Administrateur');

insert into public.memberships (organization_id, user_id, role)
select id, 'UUID_AUTH_DU_PREMIER_ADMIN'::uuid, 'super_admin'
from public.organizations
where slug = 'streaming-by-ivanovich';
commit;
```

Vérifier que l’association retourne une ligne avant de clôturer l’opération. La même association, effectuée avec `manager`, permet de préparer un compte gestionnaire de validation.

6. Copier `VITE_SUPABASE_URL` et la clé **publiable** `sb_publishable_…` du nouveau projet dans un fichier `.env.local` exclu par Git. Pour le build Cloudflare autorisé, renseigner ces deux variables côté intégration GitHub/Cloudflare. Le build ajoute l’origine Supabase à la liste `connect-src` de la CSP. La clé privée de base, les jetons d’administration et les futurs secrets VAPID restent hors du navigateur et de GitHub.
7. Vérifier la connexion, le refus d’un compte sans appartenance, une opération autorisée côté gestionnaire, le TOTP, la récupération par e-mail et la déconnexion. Tester également les accès refusés directement via l’API Supabase dédiée. La réception des e-mails réels et les réglages du projet distant dépendent de cette validation.

[Documentation Auth et RLS](https://supabase.com/docs/guides/database/postgres/row-level-security) · [Documentation MFA](https://supabase.com/docs/guides/auth/auth-mfa) · [Gestion de l’envoi SMTP](https://supabase.com/docs/guides/auth/auth-smtp)

### Résultat des vérifications de phase 2

La migration a également été exécutée sur PostgreSQL 17 éphémère avec GoTrue, PostgREST et Mailpit locaux. Les parcours Chromium sur ordinateur et téléphone ont couvert la connexion, l’interdiction d’inscription publique, le refus d’un non-membre, la vérification TOTP, le refus RLS avant validation du facteur, la déconnexion et le changement de mot de passe par lien de récupération PKCE. Les données utilisées pendant ces vérifications étaient synthétiques.

### Contrôle RLS sur le projet dédié

Après confirmation de la cible et autorisation d’exécution, lancer `scripts/verify-remote-rls.sql` dans une session SQL unique. Ce script crée des comptes, sessions, appartenances, un facteur TOTP et un service synthétiques dans une transaction. Il teste des modifications uniquement sur des lignes synthétiques et termine par `ROLLBACK`. Le test de session invalide utilise un UUID de session inexistant. Aucun compte réel ne sert de fixture.

Les noms de fichiers de migration reprennent les versions horodatées enregistrées par le service de migration distant. La seconde migration restreint l’exécution directe du déclencheur de plate-forme `ensure_rls` quand il existe. Le déclencheur reste actif. Les signalements informatifs de RLS sans politique sur les tables privées reflètent leur fermeture actuelle aux rôles de l’API.

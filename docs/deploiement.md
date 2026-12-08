# Préparation des environnements et des notifications

## Isolation et autorisations

| Ressource | Cible prévue |
| --- | --- |
| GitHub | `ivan19880/ivanovich-subscription-manager` |
| Supabase | Nouveau projet Free dédié. Référence à relever à sa création. |
| Cloudflare | Nouveau Worker `ivanovich-subscription-manager`, dans le compte confirmé pour cette application. |

Avant un déploiement ou une migration, relever les identifiants exacts du compte Cloudflare et du projet Supabase et les comparer à la cible approuvée. Vérifier que le nom du Worker est libre ou appartient déjà explicitement à cette application. Utiliser des clés, URL, secrets et domaines propres à cette application. Toute activation de production, changement de ressources existantes ou facturation requiert l’autorisation de l’utilisateur.

## Choix d’hébergement pour l’objectif de 0 FCFA

- Cloudflare Workers Free indique 100 000 requêtes Worker par jour, 10 ms de CPU par requête ou déclenchement Cron et 20 000 ressources statiques par version. Les fichiers servis directement par Static Assets suivent les règles de la tarification des actifs statiques. Le Worker de phase 1 ne porte aucun traitement Cron. [Limites Workers](https://developers.cloudflare.com/workers/platform/limits/) · [Tarification Static Assets](https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/)
- Supabase Edge Functions Free indique 2 s de CPU par requête, 150 s de durée et 256 Mo. Un déclenchement toutes les cinq minutes représente au maximum 8 928 invocations pour un mois de 31 jours, avant tests et reprises. Le palier annoncé de 500 000 invocations par mois est à revérifier lors de l’activation, ainsi que le stockage, les sorties réseau et le risque de mise en pause d’un projet gratuit. Dimensionner les lots en fonction du nombre réel d’appareils et de la consommation mesurée. [Limites Edge Functions](https://supabase.com/docs/guides/functions/limits) · [Supabase Cron](https://supabase.com/docs/guides/cron) · [Quota Edge Functions](https://supabase.com/docs/guides/functions/pricing)
- `web-push` est un candidat npm basé sur les API Node, notamment `node:crypto` et HTTPS. La présence d’une couche de compatibilité npm/Node dans Edge Functions ne valide pas à elle seule l’envoi. La phase 6 doit vérifier l’import, le chiffrement, la signature VAPID, l’envoi HTTPS et le CPU dans le runtime Supabase réel avant de figer la bibliothèque. En cas d’incompatibilité, sélectionner une bibliothèque Web Crypto/fetch et la soumettre aux mêmes tests. [Source web-push](https://github.com/web-push-libs/web-push) · [Dépendances Edge Functions](https://supabase.com/docs/guides/functions/dependencies)

## Mise en place au fil des phases

1. **Phase 2** — Créer le projet Supabase Free dédié, confirmer sa référence, tester les migrations localement puis les appliquer uniquement à cette référence autorisée. Dans Auth, désactiver les inscriptions publiques, configurer les URL de redirection exactes, inviter le premier administrateur et créer sa membership via la procédure de bootstrap testée. Configurer côté Vite `VITE_SUPABASE_URL` et `VITE_SUPABASE_PUBLISHABLE_KEY`.
2. **Phases 5–6** — Stocker le secret Cron dans Supabase Vault et en secret de l’Edge Function correspondante. Vérifier l’identité Cron avant accès à la file. Générer une paire VAPID propre à l’application. Distribuer uniquement la clé publique au navigateur. Stocker la clé privée et le sujet VAPID côté serveur. Tester chaque scénario de livraison et les quotas avant activation.
3. **Phase 10** — Confirmer la destination Cloudflare. La configuration fournie désactive `workers.dev` et les URL de prévisualisation publiques. Au déploiement autorisé, renseigner un domaine dédié et connecter Cloudflare Workers Builds au dépôt dédié uniquement. Configurer `npm ci && npm run build` puis `npx wrangler deploy` dans l’intégration une fois la cible validée. Le workflow actuel exécute uniquement la CI.
4. **Validation iPhone** — Après déploiement HTTPS approuvé, ouvrir l’application dans Safari sur iOS 16.4 ou ultérieur, l’ajouter à l’écran d’accueil, puis l’ouvrir depuis l’icône. Depuis les paramètres, autoriser les notifications suite à une action volontaire, envoyer un test et vérifier la réception écran verrouillé puis l’ouverture de la fiche après contrôle de la session. La livraison dépend du réseau, d’iOS et des autorisations. [Web Push Apple](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/)

## Sauvegarde et restauration à mettre en service en phase 8

Réserver l’export complet et la restauration au super administrateur. Stocker les exports chiffrés dans un espace à accès restreint, distinct du dépôt. Les clés privées, jetons et clés des appareils sont exclus des exports métier. Chaque import doit présenter un aperçu, les correspondances et les conflits. Valider les contraintes puis confirmer la restauration avant transaction. Contrôler les totaux et références après restauration et enregistrer l’événement dans le journal.

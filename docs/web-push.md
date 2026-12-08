# Phase 6 · PWA et Web Push iPhone

Le manifeste permet une installation en mode autonome. Le Service Worker reçoit les événements Push et ouvre uniquement une route interne après connexion. Il affiche une page hors ligne pour les navigations échouées et ne met en cache aucune donnée métier, réponse API ou session.

Dans **Compte et sécurité → Gérer mes notifications Push**, l’abonnement est demandé après un clic. Chaque compte peut enregistrer ses appareils, les activer, les retirer et gérer les types de rappels reçus. Les détails sur l’écran verrouillé sont masqués par défaut. Le bouton de test ajoute un envoi à la file. Le dernier état technique est accessible dans la fiche de l’appareil.

Le Cron PostgreSQL crée les événements. Le serveur Edge revendique au plus huit envois par invocation, avec un bail, quatre tentatives au maximum, traitement du statut 429 et purge des coordonnées Push après une réponse 404 ou 410. Les rappels J-7, J-2 et J-0 restent configurables via la phase 5. Les échecs du téléphone ne retirent pas la notification du centre interne. Le statut « accepté » indique que le service Push a accepté l’envoi. iOS et le réseau déterminent l’affichage et le délai.

## Préparer les ressources après autorisation

1. Vérifier le projet Supabase dédié `cqwlrlzhcphtygoctvvx`. Appliquer les migrations de phases 5 puis 6 après accord. Les migrations de phases 3 et 4 sont déjà inscrites dans son historique.
2. Générer une paire VAPID avec `node scripts/generate-vapid.mjs` dans un terminal privé. Stocker `VAPID_PRIVATE_KEY`, `VAPID_PUBLIC_KEY`, `VAPID_SUBJECT` et un nouveau `PUSH_CRON_SECRET` aléatoire d’au moins 32 caractères dans **Edge Function Secrets**. Le sujet est une adresse de contact `mailto:` ou une URL HTTPS. Le build Vite reçoit uniquement `VITE_VAPID_PUBLIC_KEY` en plus des deux valeurs Supabase publiques de la phase 2. Aucune clé privée n’est nécessaire dans Cloudflare Static Assets.
3. Déployer la fonction `send-push` du projet dédié après autorisation. Elle valide l’en-tête `X-Ivanovich-Cron` et utilise la clé de service fournie par le runtime. Sa route refuse les appels sans secret. La bibliothèque Web Crypto est épinglée et testée dans Deno. Confirmer le CPU réel dans l’environnement hébergé. Un lancement toutes les cinq minutes représente au plus 8 928 invocations dans un mois de 31 jours, avant tests, dans la limite publiée pour le plan Free. [Limites Edge Functions](https://supabase.com/docs/guides/functions/limits) · [Quota des invocations](https://supabase.com/docs/guides/functions/pricing)
4. Déployer l’application HTTPS sur la ressource Cloudflare indépendante, à l’adresse validée. Configurer les URLs Auth dédiées. Aucun déploiement en production n’est requis pour exécuter les vérifications locales.

## Autoriser le Cron séparément

- Confirmer l’activation de `scripts/activate-reminder-cron.sql` sur le projet dédié. Le job `ivanovich-subscription-reminders` tourne toutes les cinq minutes et alimente le centre interne.
- Dans Supabase Vault, créer `ivanovich_push_function_url` avec l’URL exacte `https://cqwlrlzhcphtygoctvvx.supabase.co/functions/v1/send-push` et `ivanovich_push_cron_secret` avec la même valeur que le secret Edge. Confirmer ensuite l’activation de `scripts/activate-push-cron.sql`. Le job `ivanovich-subscription-web-push` appelle la fonction à la minute suivante puis toutes les cinq minutes. Vérifier séparément les exécutions Cron, la file et les résultats techniques.
- Les scripts utilisent les intégrations Cron et, pour Push, `pg_net`. Ils ne nécessitent aucun service tiers payant. En cas de dépassement de quotas ou de projet mis en pause, vérifier l’état du plan gratuit avant toute opération.

## Valider sur iPhone

Sous iOS 16.4 ou ultérieur, ouvrir l’URL HTTPS dans Safari, choisir **Partager → Sur l’écran d’accueil**, puis lancer l’application depuis cette icône. Se connecter, activer les notifications depuis les paramètres de l’appareil et mettre un test en file. Fermer l’application, verrouiller l’iPhone et éteindre l’ordinateur. Vérifier la réception puis le lien depuis la notification. Répéter avec un vrai rappel dû dans la fenêtre de test. La connexion Internet de l’iPhone, le serveur actif et les autorisations iOS restent nécessaires. [Web Push sous iOS et iPadOS](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/)

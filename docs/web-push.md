# Phase 6 · PWA et Web Push iPhone

Le manifeste permet une installation en mode autonome. Le Service Worker reçoit les événements Push et ouvre uniquement une route interne après connexion. Il affiche une page hors ligne pour les navigations échouées et ne met en cache aucune donnée métier, réponse API ou session.

Dans **Compte et sécurité → Gérer mes notifications Push**, l’abonnement est demandé après un clic. Chaque compte peut enregistrer ses appareils, les activer, les retirer et gérer les types de rappels reçus. Les détails sur l’écran verrouillé sont masqués par défaut. Le bouton de test enregistre un envoi et demande immédiatement son traitement, avec un délai minimal de trois secondes entre deux tests par administrateur. Les rappels réels ne subissent pas ce délai. Le dernier état technique est accessible dans la fiche de l’appareil.

Le Cron PostgreSQL crée les événements. Le serveur Edge revendique au plus quinze envois par invocation (vagues de cinq, espacées de cinq secondes), avec un bail, quatre tentatives au maximum, traitement du statut 429 et purge des coordonnées Push après une réponse 404 ou 410. Les rappels J-7, J-2 et J-0 restent configurables via la phase 5. Les échecs du téléphone ne retirent pas la notification du centre interne. Le statut « accepté » indique que le service Push a accepté l’envoi. iOS et le réseau déterminent l’affichage et le délai.

## Configuration du projet dédié

Sur `cqwlrlzhcphtygoctvvx`, le secret Cron et la paire VAPID sont générés par Supabase et stockés dans Vault. La fonction Edge utilise ses identifiants de service et des RPC réservées à `service_role`. Le build reçoit uniquement les paramètres publics, dont `VITE_VAPID_PUBLIC_KEY`. La paire existante ne doit pas être régénérée lors des mises à jour.

## Cron

Sur le seul projet dédié, après les scripts d’amorçage, `scripts/activate-immediate-push.sql` réunit la publication et la demande d’envoi au début de chaque minute. La requête HTTP part après validation de la transaction et uniquement si des envois sont prêts. Les tests déclenchent aussi une demande immédiate après validation de leur transaction ; le cycle minute sert de reprise. Le maximum régulier est 44 640 invocations Edge par mois de 31 jours, plus les tests, dans le quota Free de 500 000 sous réserve de la consommation totale. Les baux, les limites de tentatives et les règles de confidentialité ne changent pas. La réception à la seconde exacte n’est pas garantie par le réseau ou iOS. [Limites Edge](https://supabase.com/docs/guides/functions/limits) · [Quota](https://supabase.com/docs/guides/functions/pricing)

## Aperçu HTTPS privé par authentification

Le Worker provisoire porte le nom distinct `ivanovich-subscription-manager-iphone` et utilise `wrangler.iphone.jsonc`. Confirmer le compte Free, le sous-domaine Workers et la disponibilité du nom avant exécution. Construire avec uniquement les trois paramètres publics du projet dédié. Puis utiliser `npx wrangler deploy --config wrangler.iphone.jsonc`. Le Worker expose le socle et la connexion HTTPS. Les routes métier et les données restent protégées par Supabase Auth et RLS. Enregistrer l’URL de récupération exacte dans les réglages Auth si la récupération doit être testée.

## Valider sur iPhone

Sous iOS 16.4 ou ultérieur, ouvrir l’URL HTTPS dans Safari, choisir **Partager → Sur l’écran d’accueil**, puis lancer l’application depuis cette icône. Se connecter, activer les notifications depuis les paramètres de l’appareil et mettre un test en file. Fermer l’application, verrouiller l’iPhone et éteindre l’ordinateur. Vérifier la réception puis le lien depuis la notification. Répéter avec un vrai rappel dû dans la fenêtre de test. La connexion Internet de l’iPhone, le serveur actif et les autorisations iOS restent nécessaires. [Web Push sous iOS et iPadOS](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/)

## Affichage iOS renforcé

Le transport envoie aussi la structure Web Push déclarative (web_push: 8030) avec URL locale validée, titre, corps et silent:false. Les champs historiques sont conservés pour les anciens Service Workers. Le header Urgency: high demande une livraison prioritaire, sans contourner Concentration ni garantir la réception. Aucun changement des clés VAPID ou des appareils. La durée de validité et les règles de confidentialité restent inchangées. Un test sur l’iPhone est indispensable : le statut accepté du serveur ne prouve pas l’affichage.

Le script `scripts/activate-progressive-push.sql` augmente la taille du lot et le timeout réseau à 50 secondes ; le cycle minute reprend les envois restants. Les quinze demandes au maximum commencent à +0, +5 et +10 secondes ; iOS décide de leur affichage et de leur regroupement.

## Libellé personnalisé des expirations

En mode détaillé, une notification à l’expiration affiche « L’abonnement de [nom du client] a expiré » en titre et « [service / sous-groupe] ([formule]) · A expiré le [date] à [heure de Douala]. » dans le corps. Les rappels anticipés, les tests, les liens authentifiés, les lots progressifs et la confidentialité restent inchangés. Désactiver « Masquer les détails sur l’écran verrouillé » sur son propre appareil pour recevoir ce texte ; le mode confidentiel continue de masquer le client, le service et l’échéance. L’option d’aperçu iOS détermine quand le contenu est visible. Aucun renvoi des anciennes notifications.

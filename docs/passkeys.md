# Activation des clés d’accès (Face ID)

Cette intégration utilise les Passkeys expérimentales de Supabase Auth. Aucun secret supplémentaire dans le frontend. Les contrôles de session, d’organisation et MFA existants sont conservés.

Dans Authentication → Passkeys du projet Supabase dédié cqwlrlzhcphtygoctvvx :
- Enable Passkey authentication
- Relying Party Display Name : Streaming Management
- Relying Party ID : ivanovich-subscription-manager-iphone.ivanovich-subscriptions-ivn19880.workers.dev
- Relying Party Origins : https://ivanovich-subscription-manager-iphone.ivanovich-subscriptions-ivn19880.workers.dev

Ne pas changer le RP ID après l’enregistrement des clés. Ne pas modifier les règles MFA ou RLS, ni les réglages d’inscription. Les clés peuvent utiliser Face ID, Touch ID, le code de l’appareil ou un authentificateur compatible, selon le système. La connexion par mot de passe reste disponible. Ce changement ne constitue pas un verrouillage biométrique automatique à la reprise de l’application.

Test manuel : se connecter normalement avec le second facteur requis, ouvrir Compte → Sécurité du compte → Face ID et clés d’accès, ajouter une clé sur l’appareil, se déconnecter, se reconnecter via la clé, vérifier le parcours MFA et l’organisation, puis supprimer la clé si souhaité. Vérifier aussi l’annulation du dialogue et le repli par mot de passe.

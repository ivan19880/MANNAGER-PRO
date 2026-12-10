# Activation des clés d’accès (Face ID)

Cette intégration utilise les Passkeys expérimentales de Supabase Auth. Aucun secret supplémentaire dans le frontend. Les contrôles de session, d’organisation et MFA existants sont conservés.

Dans Authentication → Passkeys du projet Supabase dédié cqwlrlzhcphtygoctvvx :
- Enable Passkey authentication
- Relying Party Display Name : Streaming Management
- Relying Party ID : ivanovich-subscription-manager-iphone.ivanovich-subscriptions-ivn19880.workers.dev
- Relying Party Origins : https://ivanovich-subscription-manager-iphone.ivanovich-subscriptions-ivn19880.workers.dev

Ne pas changer le RP ID après l’enregistrement des clés. Ne pas modifier les règles MFA ou RLS, ni les réglages d’inscription. Les clés peuvent utiliser Face ID, Touch ID, le code de l’appareil ou un authentificateur compatible, selon le système. La connexion par mot de passe reste disponible. Ce changement ne constitue pas un verrouillage biométrique automatique à la reprise de l’application.

Test manuel : se connecter normalement avec le second facteur requis, ouvrir Compte → Sécurité du compte → Face ID et clés d’accès, ajouter une clé sur l’appareil, se déconnecter, se reconnecter via la clé, vérifier le parcours MFA et l’organisation, puis supprimer la clé si souhaité. Vérifier aussi l’annulation du dialogue et le repli par mot de passe.

## Verrouillage local facultatif

Dans Compte → Sécurité du compte → Verrouillage Face ID, confirmer la clé existante avant d'activer. La préférence est locale au navigateur et au compte. Au rechargement, au retour d'arrière-plan et après 60 secondes d'inactivité, l'espace métier est démonté et remplacé par un écran verrouillé. Une vérification Passkey serveur via un client temporaire non persistant, avec contrôle de l'identité et révocation locale de cette session temporaire, déverrouille l'écran. Le client principal, ses contrôles MFA/RLS et le dispositif push ne sont pas modifiés. Si le serveur invalide la session principale, les contrôles existants refusent l'accès. Le repli par mot de passe effectue une véritable déconnexion puis la connexion habituelle, y compris MFA et réactivation push si nécessaire. Ce verrouillage d'interface n'est pas un contrôle d'autorisation serveur ni un verrouillage natif iOS. Une connexion internet et une clé enregistrée utilisable sont requises. iOS choisit le mécanisme de vérification et peut demander un geste pour ouvrir le dialogue. Tester sur l'iPhone réel avant de compter sur cette protection.

## Préférences facultatives de verrouillage

Le verrouillage Face ID est désactivé par défaut pour les nouvelles configurations. Les préférences existantes sont conservées. L'interrupteur général permet de désactiver les demandes biométriques lors de l'utilisation d'une session encore valide. Lorsqu'il est activé, le verrouillage à la réouverture peut être désactivé séparément et le délai d'inactivité peut être réglé sur Jamais, 1, 5, 15 ou 30 minutes. Aucun changement des Passkeys, de la double authentification serveur ou des notifications push. Si la clé ne fonctionne plus, la reconnexion par mot de passe désactive la protection locale uniquement après la déconnexion réussie.

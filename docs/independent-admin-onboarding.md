# Inscription d'un administrateur indépendant

Un lien privé à usage unique, valide une heure, confirme le compte invité. L'invité choisit son mot de passe, puis son espace est créé sans inscription MFA obligatoire. La double authentification peut être activée ensuite dans Sécurité du compte. Un facteur déjà vérifié reste obligatoire à la connexion. Les règles existantes du propriétaire, l'isolation des organisations, les sessions valides, la révocation et l'expiration des invitations restent inchangées.

Un lien consommé n'est pas réutilisable. Reprendre dans le même navigateur avec la session existante, ou renouveler l'invitation si la session a été perdue. L'invitation n'est pas supprimée. Le statut « Inscription en cours » est un libellé dérivé de l'existence d'une connexion pour une invitation encore en attente ; les transitions serveur sont inchangées.

La migration suppose que les fonctions de la phase 11, déjà appliquées sur le projet de production, existent. Elle ne modifie aucune donnée ni aucun facteur MFA.

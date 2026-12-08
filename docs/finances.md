# Phase 4 · Paiements et renouvellements

- Les gestionnaires et super administrateurs peuvent enregistrer les cinq modes de paiement prévus. Un paiement en attente peut être encaissé, partiellement encaissé ou annulé. Un remboursement est une écriture distincte rattachée au paiement d’origine. Les montants sont stockés en FCFA entiers. Une référence de transaction validée est unique par organisation et mode.
- Le renouvellement conserve l’ancienne période et crée la nouvelle dans la même transaction que son paiement et son éventuel coût de revient. La durée s’ajoute à l’ancienne expiration si l’abonnement est encore en cours à la date de réactivation. Sinon, elle s’ajoute à la réactivation. L’expiration peut être corrigée manuellement. Un identifiant de demande et un verrou empêchent qu’une même validation crée deux écritures ou deux périodes.
- Le bilan du super administrateur distingue recettes nettes, dépenses et bénéfice. Les paiements en attente et annulés ne contribuent pas aux recettes. Les remboursements les diminuent. Un coût de revient associé à une période apparaît une seule fois dans les dépenses.
- Le super administrateur peut corriger la date d’un paiement ou renouvellement. La base conserve l’ancienne date et l’auteur de la correction. Un remboursement ne peut pas précéder son paiement.
- Les listes permettent de filtrer les paiements et d’exporter la sélection en CSV. Les cellules utilisateur sont neutralisées pour l’ouverture dans un tableur. Les dates et heures des formulaires financiers utilisent l’heure de Douala et sont converties en instants horodatés pour les calculs.
- Les rappels obsolètes sont annulés à la validation d’un renouvellement. La génération et l’envoi des nouvelles occurrences seront pris en charge par la phase 5.

## Validation et déploiement

La migration `20261208215928_payments_and_renewals.sql` dépend de celle de gestion des abonnements. En local, appliquer la chaîne des migrations à une base de test, puis vérifier la connexion, les paiements et le renouvellement avec des comptes synthétiques. L’application distante des migrations nécessite la confirmation de la cible dédiée et l’autorisation du propriétaire.

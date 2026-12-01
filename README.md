# Manomètre de tokens

Plug-in pour Claude Code. Une carte se loge à côté de la conversation. En haut, elle montre ce que RTK a retiré des sorties de commandes avant leur envoi au modèle : le taux d'économie de la session, les tokens retirés par la dernière commande et la courbe des dernières commandes. En bas, elle montre le quota du compte (fenêtre de cinq heures et semaine) avec l'heure de remise à zéro.

La carte est redessinée après chaque commande Bash. Le quota est relu toutes les cinq minutes, car il bouge aussi quand on travaille dans le chat.

## Ce qu'il faut sur le poste

Le manomètre lit deux choses qu'il ne fournit pas lui-même :

- **RTK**, installé, avec la commande `rtk` accessible depuis un terminal et son crochet branché sur Claude Code. Sans RTK, la carte affiche « RTK introuvable sur ce poste ».
- **L'application de bureau Claude**, pour le quota du compte et pour la carte dessinée. Dans Claude Code en terminal, le manomètre affiche une ligne de texte et la partie quota reste vide.

## Installer

Dans Claude Code en terminal, taper :

```
/plugin install manometre-tokens --marketplace kouimaexecutif-hub/manometre-tokens
```

Répondre `y` pour ajouter la marketplace, puis valider la portée « utilisateur » proposée en premier.

Depuis un shell, la même installation tient en une ligne :

```
claude plugin install manometre-tokens --marketplace kouimaexecutif-hub/manometre-tokens
```

Dans l'application de bureau, où `/plugin` ne marche pas : cliquer sur **+** à côté de la zone de saisie, puis **Plugins**, **Add marketplace** avec `kouimaexecutif-hub/manometre-tokens`, puis **Add plugin**.

## Utiliser

La carte s'ouvre au début de chaque session. La commande `/manometre` la rouvre et relit les totaux.

Le manomètre peut aussi tenir à jour un fichier de suivi du quota, `~/.claude/state/quota.json`, et s'en servir quand l'application ne répond pas. Il ne le fait que si ce fichier existe déjà sur le poste : il ne le crée jamais.

## English

Token gauge for Claude Code: a card next to the conversation showing how many tokens RTK removed from command output, and the account quota (five-hour window and week). It needs RTK on the PATH and the Claude desktop app for the quota and the drawn card. The interface is in French. Install with the commands above.

## Licence

MIT, Cabinet ViZé. Voir le fichier `LICENSE`.

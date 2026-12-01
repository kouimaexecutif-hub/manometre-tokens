// Totaux de RTK (rtk gain -f json) et ce que la session en a tiré.
export type Mesure = {
  commandes: number
  entree: number      // tokens que les commandes auraient produits
  economises: number  // tokens retirés par RTK
}

// Quota du compte (chat et Code) : pourcentages consommés et remises à zéro (secondes Unix).
export type Quota = {
  p5: number | null; raz5: number | null
  p7: number | null; raz7: number | null
  pFable: number | null
  forfait: string | null
  source: 'application' | 'gardien'
}

export type Manometre = {
  total: Mesure | null          // tous projets, depuis l'installation de RTK
  depart: Mesure | null         // totaux au début de la session
  derniere: { economises: number; entree: number } | null // dernière commande filtrée
  historique: number[]          // taux d'économie des dernières commandes (%)
  quota: Quota | null
  erreur: string | null
  majLe: number                 // horodatage de la dernière lecture (ms)
}

declare module 'claude-code' {
  interface PluginState {
    'manometre-tokens': { jauge: Shaped<Manometre> }
  }
}

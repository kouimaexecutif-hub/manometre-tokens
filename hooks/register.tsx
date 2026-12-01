// Manomètre des tokens (Cabinet ViZé, 22/11/2026).
// Une carte en deux parties :
//  - en haut, l'économie de RTK : relit « rtk gain -f json » après chaque commande Bash ;
//  - en bas, le quota du compte (chat et Code) : relit toutes les cinq minutes la lecture
//    d'usage de l'application de bureau.
// Facultatif : si le poste a un gardien des quotas (fichier ~/.claude/state/quota.json),
// le manomètre le tient à jour et s'en sert quand l'application ne répond pas.
// Il ne crée jamais ce fichier.
import { atom, read, update } from 'claude-code'
import type { Register, EngineInterface } from 'claude-code'

import type { Manometre, Mesure, Quota } from '../types'

const PANNEAU = 'manometre-tokens'
const TITRE = 'Économie de tokens'
// RTK appelé par son nom : le système le cherche là où la personne l'a installé (PATH).
const RTK = 'rtk'
const HISTORIQUE_MAX = 24
const PERIODE_QUOTA_MS = 5 * 60 * 1000

const VIDE: Manometre = {
  total: null, depart: null, derniere: null, historique: [], quota: null, erreur: null, majLe: 0,
}
// Étiquette changée : l'état d'une version antérieure est écarté au rechargement.
const jauge = atom({ plugin: 'manometre-tokens', key: 'jauge' } as const, VIDE, {
  shape: 'jauge-3',
})

async function lireRtk($: EngineInterface): Promise<Mesure> {
  const { exitCode, stdout, stderr } = await $.process
    .run([RTK, 'gain', '-f', 'json'], { timeoutMs: 15000 })
    .catch(() => {
      throw new Error('RTK introuvable sur ce poste (commande « rtk » absente du PATH)')
    })
  if (exitCode !== 0) throw new Error(stderr.trim() || `rtk a rendu le code ${exitCode}`)
  const s = JSON.parse(stdout).summary
  return { commandes: s.total_commands, entree: s.total_input, economises: s.total_saved }
}

// Le fichier du gardien des quotas de la personne, s'il existe ; sinon null.
async function fichierGardien($: EngineInterface): Promise<string | null> {
  const dossier = (await $.env.get('USERPROFILE')) ?? (await $.env.get('HOME'))
  if (!dossier) return null
  const chemin = `${dossier}/.claude/state/quota.json`
  return (await $.fs.exists(chemin).catch(() => false)) ? chemin : null
}

type Fenetre = { label: string; percentUsed: number; resetsAt: string }
const secondes = (iso: string) => Math.floor(new Date(iso).getTime() / 1000)

// 1. La lecture d'usage de l'application (outil get_usage).
async function quotaApplication($: EngineInterface): Promise<Quota | null> {
  try {
    const r = await $.mcp.call('ccd_session_mgmt', 'get_usage', {})
    if (r.isError) return null
    const bloc = r.content.find((c) => c.type === 'text') as { text?: string } | undefined
    const plan = JSON.parse(bloc?.text ?? '{}').plan
    if (!plan || plan.status !== 'ok') return null
    const f: Fenetre[] = plan.windows ?? []
    const f5 = f.find((w) => /5-hour/i.test(w.label))
    const f7 = f.find((w) => /weekly.*all models/i.test(w.label))
    const fF = f.find((w) => /weekly.*fable/i.test(w.label))
    if (!f5 && !f7) return null
    const q: Quota = {
      p5: f5?.percentUsed ?? null, raz5: f5 ? secondes(f5.resetsAt) : null,
      p7: f7?.percentUsed ?? null, raz7: f7 ? secondes(f7.resetsAt) : null,
      pFable: fF?.percentUsed ?? null, forfait: plan.plan ?? null, source: 'application',
    }
    // Le gardien des quotas lit ce fichier : il reste ainsi à jour sans autre geste.
    const gardien = await fichierGardien($)
    if (gardien) {
      await $.fs.write(gardien, JSON.stringify({
        updated_at: Math.floor(Date.now() / 1000), source: 'manometre',
        five_hour: f5 ? { used_percentage: q.p5, resets_at: q.raz5 } : null,
        seven_day: f7 ? { used_percentage: q.p7, resets_at: q.raz7 } : null,
      }, null, 2)).catch(() => undefined)
    }
    return q
  } catch {
    return null
  }
}

// 2. À défaut, le dernier relevé du gardien ; une fenêtre dont la remise à zéro est passée vaut 0.
async function quotaGardien($: EngineInterface): Promise<Quota | null> {
  try {
    const gardien = await fichierGardien($)
    if (!gardien) return null
    const q = JSON.parse(await $.fs.read(gardien))
    const maintenant = Date.now() / 1000
    const enVigueur = (f: { used_percentage?: number; resets_at?: number } | null | undefined) => {
      if (!f || typeof f.used_percentage !== 'number') return null
      return f.resets_at && f.resets_at <= maintenant ? 0 : f.used_percentage
    }
    return {
      p5: enVigueur(q.five_hour), raz5: q.five_hour?.resets_at ?? null,
      p7: enVigueur(q.seven_day), raz7: q.seven_day?.resets_at ?? null,
      pFable: null, forfait: null, source: 'gardien',
    }
  } catch {
    return null
  }
}

async function lireQuota($: EngineInterface): Promise<Quota | null> {
  return (await quotaApplication($)) ?? (await quotaGardien($))
}

async function rafraichirQuota($: EngineInterface) {
  const quota = await lireQuota($)
  await update($, jauge, (av) => ({ ...av, quota: quota ?? av.quota }))
}

async function rafraichirRtk($: EngineInterface, debutDeSession = false) {
  try {
    const m = await lireRtk($)
    await update($, jauge, (av) => {
      const depart = debutDeSession || !av.depart ? m : av.depart
      let derniere = av.derniere
      let historique = av.historique ?? []
      if (av.total && m.commandes > av.total.commandes) {
        derniere = { economises: m.economises - av.total.economises, entree: m.entree - av.total.entree }
        if (derniere.entree > 0) {
          historique = [...historique, pct(derniere.economises, derniere.entree)].slice(-HISTORIQUE_MAX)
        }
      }
      return { ...av, total: m, depart, derniere, historique, erreur: null, majLe: Date.now() }
    })
  } catch (err) {
    await update($, jauge, (av) => ({ ...av, erreur: String((err as Error)?.message ?? err) }))
  }
}

const pct = (eco: number, ent: number) => (ent > 0 ? (100 * eco) / ent : 0)
const entier = (n: number) => Math.round(n).toLocaleString('fr-FR')
// 12 345 -> « 12,3 k » ; en dessous de 10 000, le nombre entier.
const court = (n: number) =>
  n >= 10000 ? `${(n / 1000).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} k` : entier(n)
// Heure de remise à zéro : « 23:00 » aujourd'hui, « jeu. 00:00 » un autre jour.
const quand = (epoch: number | null) => {
  if (!epoch) return '?'
  const d = new Date(epoch * 1000)
  const h = d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })
  if (d.toDateString() === new Date().toDateString()) return h
  return `${d.toLocaleDateString('fr-FR', { weekday: 'short' })} ${h}`
}

// Couleurs : économie (haut = bien) et quota consommé (haut = mal).
const VERT = '#3DDC84', OR = '#F4B400', ROUGE = '#E8553D'
const teinteEconomie = (v: number) => (v >= 60 ? VERT : v >= 30 ? OR : ROUGE)
const teinteQuota = (v: number) => (v >= 90 ? ROUGE : v >= 75 ? OR : VERT)
const FOND = '#1E2127', PISTE = '#3A3E46', BLANC = '#F2F4F7', GRIS = '#9AA0A8'

type Vue = {
  taux: number
  derniere: { economises: number; entree: number } | null
  sessionEco: number
  total: Mesure
  historique: number[]
  quota: Quota | null
}

// Une ligne de quota : libellé, pourcentage à droite, barre, remise à zéro en petit.
function ligneQuota(x1: number, x2: number, y: number, libelle: string, p: number | null, raz: number | null) {
  if (p == null) {
    return `<text x="${x1}" y="${y}" fill="${GRIS}" font-size="11.5">${libelle}</text>`
      + `<text x="${x2}" y="${y}" text-anchor="end" fill="${GRIS}" font-weight="700" font-size="17">—</text>`
      + `<rect x="${x1}" y="${y + 8}" width="${x2 - x1}" height="6" rx="3" fill="${PISTE}"/>`
  }
  const c = teinteQuota(p)
  return `<text x="${x1}" y="${y}" fill="${GRIS}" font-size="11.5">${libelle}</text>`
    + `<text x="${x2}" y="${y}" text-anchor="end" fill="${c}" font-weight="700" font-size="17">${Math.round(p)}`
    + `<tspan font-size="10.5" font-weight="400" fill="${GRIS}" dx="2">%</tspan></text>`
    + `<rect x="${x1}" y="${y + 8}" width="${x2 - x1}" height="6" rx="3" fill="${PISTE}"/>`
    + `<rect x="${x1}" y="${y + 8}" width="${((x2 - x1) * Math.min(100, p) / 100).toFixed(1)}" height="6" rx="3" fill="${c}"/>`
    + `<text x="${x1}" y="${y + 27}" fill="${GRIS}" font-size="10">remise à zéro ${quand(raz)}</text>`
}

// Carte 340 × 268 : économie RTK en haut, quota du compte en bas.
export function carte(vu: Vue): string {
  const W = 340, H = 268
  const cx = 74, cy = 80, r = 48
  const v = Math.max(0, Math.min(100, vu.taux)), c = teinteEconomie(v)
  const pt = (p: number, rr = r): [string, string] => {
    const a = Math.PI * (1 - p / 100)
    return [(cx + rr * Math.cos(a)).toFixed(1), (cy - rr * Math.sin(a)).toFixed(1)]
  }
  const [ax, ay] = pt(v), [nx, ny] = pt(v, r - 14)
  const x1 = 148, x2 = 322
  const ligne = (y: number, libelle: string, valeur: string, unite: string) =>
    `<text x="${x1}" y="${y}" fill="${GRIS}" font-size="11.5">${libelle}</text>`
    + `<text x="${x2}" y="${y}" text-anchor="end" fill="${BLANC}" font-weight="700" font-size="18">${valeur}`
    + `<tspan font-size="11" font-weight="400" fill="${GRIS}" dx="3">${unite}</tspan></text>`
  const d = vu.derniere

  const hx = 148, hy = 104, hw = 174, hh = 20, h = vu.historique
  let courbe = `<text x="${hx + hw / 2}" y="${hy + 14}" text-anchor="middle" fill="${GRIS}" font-size="9.5">courbe après deux commandes</text>`
  if (h.length >= 2) {
    const pas = hw / (h.length - 1)
    const pts = h.map((val, i): [number, number] => [hx + i * pas, hy + hh - (Math.max(0, Math.min(100, val)) / 100) * hh])
    const l = pts.map(([x, y], i) => `${i ? 'L' : 'M'} ${x.toFixed(1)} ${y.toFixed(1)}`).join(' ')
    const cc = teinteEconomie(h.reduce((a, b) => a + b, 0) / h.length)
    const [ex, ey] = pts[pts.length - 1]!
    courbe = `<path d="${l} L ${hx + hw} ${hy + hh} L ${hx} ${hy + hh} Z" fill="${cc}" fill-opacity="0.22"/>`
      + `<path d="${l}" fill="none" stroke="${cc}" stroke-width="1.5" stroke-linejoin="round"/>`
      + `<circle cx="${ex.toFixed(1)}" cy="${ey.toFixed(1)}" r="2.6" fill="${cc}"/>`
  }

  const q = vu.quota
  const entete = q?.source === 'application'
    ? `${q.forfait ? `${q.forfait} · ` : ''}chat et Code`
    : q ? 'relevé du gardien' : 'quota inconnu'
  const tauxTotal = Math.round(pct(vu.total.economises, vu.total.entree))

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" font-family="Segoe UI, Outfit, sans-serif">`
    + `<rect width="${W}" height="${H}" rx="20" fill="${FOND}"/>`
    + `<text x="18" y="24" fill="${GRIS}" font-size="10.5" letter-spacing="0.08em">ÉCONOMIE RTK</text>`
    + `<path d="M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}" fill="none" stroke="${PISTE}" stroke-width="9" stroke-linecap="round"/>`
    + (v > 0 ? `<path d="M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${ax} ${ay}" fill="none" stroke="${c}" stroke-width="9" stroke-linecap="round"/>` : '')
    + `<line x1="${cx}" y1="${cy}" x2="${nx}" y2="${ny}" stroke="${BLANC}" stroke-width="2" stroke-linecap="round"/>`
    + `<circle cx="${cx}" cy="${cy}" r="3.5" fill="${BLANC}"/>`
    + `<text x="${cx}" y="${cy + 30}" text-anchor="middle" fill="${c}" font-weight="700" font-size="22">${Math.round(v)}<tspan font-size="12" dx="1">%</tspan></text>`
    + ligne(48, 'Dernière', d ? `−${court(d.economises)}` : '—', d ? 'tokens' : '')
    + ligne(78, 'Session', `−${court(vu.sessionEco)}`, 'tokens')
    + courbe
    + `<line x1="18" y1="140" x2="322" y2="140" stroke="${PISTE}" stroke-width="1"/>`
    + `<text x="18" y="162" fill="${GRIS}" font-size="10.5" letter-spacing="0.08em">QUOTA DU COMPTE</text>`
    + `<text x="322" y="162" text-anchor="end" fill="${GRIS}" font-size="10.5">${entete}</text>`
    + ligneQuota(18, 162, 188, '5 h', q?.p5 ?? null, q?.raz5 ?? null)
    + ligneQuota(178, 322, 188, 'Semaine', q?.p7 ?? null, q?.raz7 ?? null)
    + (q?.pFable != null ? `<text x="18" y="252" fill="${GRIS}" font-size="10.5">dont Fable ${Math.round(q.pFable)} %</text>` : '')
    + `<text x="322" y="252" text-anchor="end" fill="${GRIS}" font-size="10.5">total RTK ${court(vu.total.economises)} (${tauxTotal} %)</text>`
    + `</svg>`
}

export const register: Register = (on) => {
  on('session.start', async ($, e, next) => {
    const demarre = await next(e)
    await $.command.register({ name: 'manometre', description: 'Ouvre le manomètre des tokens et du quota du compte' })
    await rafraichirRtk($, true)
    await rafraichirQuota($)
    // Le quota bouge aussi quand on travaille dans le chat : relecture régulière.
    $.clock.every(PERIODE_QUOTA_MS, () => { void rafraichirQuota($) })
    void $.ui.open({ id: PANNEAU, title: TITRE })
    return demarre
  })

  on('command.run', { command: 'manometre' }, async ($) => {
    await rafraichirRtk($)
    await rafraichirQuota($)
    await $.ui.open({ id: PANNEAU, title: TITRE })
    return { text: 'Manomètre des tokens ouvert.' }
  })

  // Chaque commande Bash passe par RTK : relire ses totaux une fois la commande finie.
  on('tool.call', { tool: 'Bash' }, async ($, e, next) => {
    const resultat = await next(e)
    // Une lecture ratée ne doit jamais faire échouer la commande elle-même.
    await rafraichirRtk($).catch(() => undefined)
    return resultat
  })

  on('ui.render', { component: 'Pane', requestId: PANNEAU }, async ($, e) => {
    const el = $.ui.resolve(e)
    const { Box, Text } = el
    const m = await read($, jauge)
    if (!m.total) {
      return (
        <Box flexDirection="column">
          <Text dimColor>{m.erreur ? `RTK illisible : ${m.erreur}` : 'Lecture de RTK…'}</Text>
        </Box>
      )
    }
    const t = m.total
    const d = m.depart ?? t
    const sessionEco = t.economises - d.economises
    const sessionCmd = t.commandes - d.commandes
    const enSession = sessionCmd > 0
    const taux = enSession ? pct(sessionEco, t.entree - d.entree) : pct(t.economises, t.entree)
    const q = m.quota
    const resume = `${Math.round(taux)} % de tokens économisés ${enSession ? 'dans la session' : 'en moyenne'} ; `
      + `session : ${entier(sessionEco)} tokens en ${sessionCmd} commandes ; `
      + (m.derniere ? `dernière commande : ${entier(m.derniere.economises)} tokens retirés ; ` : '')
      + `total RTK : ${entier(t.economises)} tokens`
      + (q?.p5 != null ? ` ; quota 5 h : ${Math.round(q.p5)} %` : '')
      + (q?.p7 != null ? ` ; semaine : ${Math.round(q.p7)} %` : '')

    if (e.surface === 'terminal' || !('Svg' in el)) {
      return (
        <Box flexDirection="column">
          <Text bold>{`${Math.round(taux)} % économisés`}</Text>
          <Text dimColor>{resume}</Text>
        </Box>
      )
    }
    const vu: Vue = { taux, derniere: m.derniere, sessionEco, total: t, historique: m.historique ?? [], quota: q }
    return (
      <Box flexDirection="column" gap={1}>
        <el.Svg source={carte(vu)} alt={resume} width={340} />
        {m.erreur && <Text dimColor>{`Dernière lecture en échec : ${m.erreur}`}</Text>}
      </Box>
    )
  })
}

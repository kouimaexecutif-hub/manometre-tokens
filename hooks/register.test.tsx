import { expect, test } from 'claude-code/testing'

const PANNEAU = {
  plugin: 'manometre-tokens',
  component: 'Pane',
  requestId: 'manometre-tokens',
  props: {
    title: 'Économie de tokens',
    isFocused: false,
    bodyColumns: 40,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 20 },
    view: {},
  },
} as const

const rtk = (commandes: number, entree: number, economises: number) => ({
  value: {
    exitCode: 0, isStdoutTruncated: false, isStderrTruncated: false,
    stderr: '',
    stdout: JSON.stringify({ summary: { total_commands: commandes, total_input: entree, total_saved: economises } }),
  },
})

const USAGE = JSON.stringify({
  plan: {
    status: 'ok', plan: 'Max',
    windows: [
      { label: '5-hour limit', percentUsed: 92, resetsAt: '2100-01-01T22:00:00.000Z' },
      { label: 'Weekly · all models', percentUsed: 61, resetsAt: '2100-01-04T23:00:00.000Z' },
      { label: 'Weekly · Fable', percentUsed: 29, resetsAt: '2100-01-04T23:00:00.000Z' },
    ],
  },
})

const GARDIEN = JSON.stringify({
  updated_at: 1, five_hour: { used_percentage: 19, resets_at: 4102444800 },
  seven_day: { used_percentage: 59, resets_at: 4102444800 },
})

test('la carte suit RTK et lit le quota du compte dans l’application', async ($, on) => {
  const lectures = [rtk(10, 1000, 800), rtk(11, 1600, 1250), rtk(12, 2000, 1290)]
  const ecrits: string[] = []
  on('process.run', () => lectures.shift() ?? rtk(12, 2000, 1290))
  on('mcp.call', () => ({ value: { content: [{ type: 'text', text: USAGE }], isError: false } }))
  on('fs.write', (_, e) => { ecrits.push(String((e as { text?: string }).text ?? '')); return { value: undefined } })
  on('fs.read', () => ({ value: GARDIEN }))
  on('env.get', () => ({ value: 'C:/Users/test' }))
  on('fs.exists', () => ({ value: true }))
  on('command.register', () => ({ value: { command: 'manometre' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('tool.call', () => ({ result: {} }))

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.tool.call({ tool: 'Bash', command: 'ls' })
  await $.tool.call({ tool: 'Bash', command: 'git status' })

  const ui = await $.ui.mount({ ...PANNEAU, surface: 'desktop' })
  const svg = await ui.find({ type: 'Svg' })
  const alt = String(svg?.props?.alt)
  // Session : 490 retirés sur 1 000 ; dernière commande : 40 retirés sur 400.
  expect(alt).toContain('49 % de tokens économisés dans la session')
  expect(alt).toContain('dernière commande : 40 tokens retirés')
  expect(alt).toContain('quota 5 h : 92 %')
  expect(alt).toContain('semaine : 61 %')
  const source = String(svg?.props?.source)
  expect(source).toContain('viewBox="0 0 340 268"')
  expect(source).toContain('QUOTA DU COMPTE')
  expect(source).toContain('Max · chat et Code')
  expect(source).toContain('dont Fable 29 %')
  // 92 % : barre et chiffre de la fenêtre de 5 h en rouge.
  expect(source).toContain('fill="#E8553D" font-weight="700" font-size="17">92')
  // Le fichier du gardien reçoit le relevé de l'application.
  expect(ecrits.some((t) => t.includes('"used_percentage": 92'))).toBe(true)
  await ui.unmount()

  const t = await $.ui.mount({ ...PANNEAU, surface: 'terminal' })
  expect((await t.find({ type: 'Text', text: /économisés$/ }))?.text).toBe('49 % économisés')
  await t.unmount()
})

test('sans réponse de l’application, la carte prend le relevé du gardien', async ($, on) => {
  on('process.run', () => rtk(10, 1000, 800))
  on('mcp.call', () => ({ value: { content: [{ type: 'text', text: 'indisponible' }], isError: true } }))
  on('fs.read', () => ({ value: GARDIEN }))
  on('env.get', () => ({ value: 'C:/Users/test' }))
  on('fs.exists', () => ({ value: true }))
  on('command.register', () => ({ value: { command: 'manometre' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...PANNEAU, surface: 'desktop' })
  const svg = await ui.find({ type: 'Svg' })
  expect(String(svg?.props?.source)).toContain('relevé du gardien')
  expect(String(svg?.props?.alt)).toContain('quota 5 h : 19 %')
  await ui.unmount()
})

test('RTK en échec : le panneau le dit au lieu de rester vide', async ($, on) => {
  on('process.run', () => ({ value: { exitCode: 1, stdout: '', stderr: 'rtk introuvable', isStdoutTruncated: false, isStderrTruncated: false } }))
  on('mcp.call', () => ({ value: { content: [], isError: true } }))
  on('fs.read', () => ({ value: GARDIEN }))
  on('command.register', () => ({ value: { command: 'manometre' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...PANNEAU, surface: 'desktop' })
  expect((await ui.find({ type: 'Text' }))?.text).toBe('RTK illisible : rtk introuvable')
  await ui.unmount()
})

test('poste sans gardien : rien n’est lu ni écrit, le quota vient de l’application', async ($, on) => {
  const touches: string[] = []
  on('process.run', () => rtk(10, 1000, 800))
  on('mcp.call', () => ({ value: { content: [{ type: 'text', text: USAGE }], isError: false } }))
  on('env.get', () => ({ value: '/home/autre' }))
  on('fs.exists', () => ({ value: false }))
  on('fs.write', (_, e) => { touches.push(`write ${String((e as { path?: string }).path)}`); return { value: undefined } })
  on('fs.read', (_, e) => { touches.push(`read ${String((e as { path?: string }).path)}`); return { value: GARDIEN } })
  on('command.register', () => ({ value: { command: 'manometre' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...PANNEAU, surface: 'desktop' })
  const svg = await ui.find({ type: 'Svg' })
  expect(String(svg?.props?.alt)).toContain('quota 5 h : 92 %')
  expect(touches).toEqual([])
  await ui.unmount()
})

test('RTK absent du poste : le panneau le dit', async ($, on) => {
  on('process.run', () => { throw new Error('spawn rtk ENOENT') })
  on('mcp.call', () => ({ value: { content: [], isError: true } }))
  on('env.get', () => ({ value: '/home/autre' }))
  on('fs.exists', () => ({ value: false }))
  on('command.register', () => ({ value: { command: 'manometre' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const ui = await $.ui.mount({ ...PANNEAU, surface: 'desktop' })
  expect((await ui.find({ type: 'Text' }))?.text).toBe('RTK illisible : RTK introuvable sur ce poste (commande « rtk » absente du PATH)')
  await ui.unmount()
})

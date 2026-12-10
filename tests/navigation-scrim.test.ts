import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFile } from 'node:fs/promises'

test('le masque décoratif est entre le contenu et la navigation et ne capture pas les gestes', async () => {
  const app = await readFile(new URL('../src/App.tsx', import.meta.url), 'utf8')
  const css = await readFile(new URL('../src/styles.css', import.meta.url), 'utf8')
  assert.match(app, /<\/main>\s*<div className="liquid-navigation-scrim" aria-hidden="true" \/>\s*<LiquidNavigation route=\{route\} \/>/)
  const scrim = /\.liquid-navigation-scrim\s*\{([^}]+)\}/.exec(css)?.[1] ?? ''
  const nav = /\.navigation\s*\{([^}]+)\}/.exec(css)?.[1] ?? ''
  assert.match(scrim, /pointer-events:\s*none/)
  assert.match(scrim, /z-index:\s*1/)
  assert.match(nav, /z-index:\s*2/)
  assert.match(scrim, /var\(--bg\) 0 calc\(12px \+ var\(--dock-safe\)\)/)
  assert.match(scrim, /transparent calc\(124px \+ var\(--dock-safe\)\)/)
  assert.match(css, /padding-block-end:\s*calc\(140px \+ env\(safe-area-inset-bottom\)\)/)
  assert.match(css, /html\[data-ivn-keyboard\] \.liquid-navigation-scrim/)
  assert.match(css, /prefers-reduced-transparency: reduce/)
})

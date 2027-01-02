// Drives the real app with a real R: open a project, run code, format it, look
// at a dataset. Needs R with the DBI, RSQLite, readr
// and writexl packages. Run it with `npm run test:app`.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import electronPath from 'electron'
import { _electron } from 'playwright-core'

const root = new URL('../..', import.meta.url).pathname
const dir = realpathSync(mkdtempSync(join(tmpdir(), 'editorr-test-')))
const project = join(dir, 'project')
cpSync(new URL('project', import.meta.url).pathname, project, { recursive: true })
const file = join(project, 'analysis.R')
const shots = process.env.SHOTS

// An app started from the Dock gets these few settings, not the ones in Terminal.
const { HOME, USER, SHELL, TMPDIR } = process.env
const env = process.env.AS_FROM_DOCK
  ? { HOME, USER, SHELL, TMPDIR, PATH: '/usr/bin:/bin:/usr/sbin:/sbin' }
  : process.env

const app = await _electron.launch({
  executablePath: process.env.EDITORR_APP ?? electronPath,
  args: [
    ...(process.env.EDITORR_APP ? [] : [root]),
    `--user-data-dir=${join(dir, 'settings')}`,
    ...(process.platform === 'linux' ? ['--no-sandbox'] : [])
  ],
  env: { ...env, EDITORR_PROJECT: project }
})
const errors = []
let step = 'start'
try {
  const page = await app.firstWindow()
  page.setDefaultTimeout(20000)
  page.on('pageerror', (e) => errors.push(e.message))
  const command = (id) =>
    app.evaluate(({ Menu, BrowserWindow }, name) => {
      Menu.getApplicationMenu().getMenuItemById(name).click(undefined, BrowserWindow.getAllWindows()[0])
    }, id)
  const shot = async (name) => shots && page.screenshot({ path: join(shots, `${name}.png`) })
  const terminal = () => page.locator('.xterm-rows').innerText().then((t) => t.replace(/\u00a0/g, ' '))
  const until = async (what, check) => {
    step = what
    const end = Date.now() + 20000
    for (;;) {
      if (await check()) return console.log(`ok  ${what}`)
      if (Date.now() > end) throw new Error(`Timed out: ${what}\n${await terminal()}`)
      await page.waitForTimeout(50)
    }
  }
  const goToLine = async (n) => {
    await page.locator('.pane:not([hidden]) .cm-content').focus()
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowUp' : 'Control+Home')
    for (let i = 1; i < n; i++) await page.keyboard.press('ArrowDown')
  }
  const activeTab = () => page.locator('.tab[data-active]').innerText()
  // Playwright can't use the system's own dialogs, so stand in for this one.
  const saveTo = (path) => app.evaluate(({ dialog }, filePath) => {
    dialog.showSaveDialog = async (_window, options) => {
      globalThis.suggested = options.defaultPath
      return { canceled: !filePath, filePath: filePath ?? '' }
    }
  }, path)
  const exports = () => app.evaluate(({ Menu }) =>
    ['export-csv', 'export-xlsx'].map((id) => Menu.getApplicationMenu().getMenuItemById(id).visible).join())
  const object = (name) => page.locator('.environment .object', { hasText: name })

  await until('R starts', () => page.locator('.status.ready').isVisible())
  if (process.env.AS_FROM_DOCK) {
    await page.locator('.xterm-helper-textarea').focus()
    await page.keyboard.type('cat(l10n_info()$`UTF-8`, "utf8")\n')
    await until('R can handle accents and symbols', async () => /TRUE utf8/.test(await terminal()))
  }
  await page.locator('.xterm-helper-textarea').focus()
  await page.keyboard.type('cat(getOption("repos"), sep = " and ")\n')
  await until('packages can be installed without choosing a server', async () =>
    /https:\/\/cloud\.r-project\.org and https:\/\/example\.com/.test(await terminal()))
  await page.keyboard.type('if (askYesNo("Sure?")) cat("said", "yes")\n')
  await until('R can ask a question', async () => /Sure\? \(Yes/.test(await terminal()))
  await page.keyboard.type('yes\n')
  await until('and gets the answer', async () => /said yes/.test(await terminal()))

  await page.locator('.files .row', { hasText: 'analysis.R' }).click()
  await page.locator('.cm-content').waitFor()

  const size = (what) => page.locator(what).boundingBox()
  const drag = async (name, dx, dy) => {
    const box = await page.getByRole('separator', { name }).boundingBox()
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2]
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + dx, y + dy, { steps: 4 })
    await page.mouse.up()
  }
  const heading = (list) => page.locator(`.list.${list} h2 button`)
  const was = { files: await size('.list.files'), sidebar: await size('.sidebar') }
  await drag('Space for the files and the environment', 0, 100)
  await until('dragging the line gives the files more space', async () => Math.abs((await size('.list.files')).height - was.files.height - 100) < 2)
  await drag('Space for the files and the environment', 0, 2000)
  await until('and always leaves some for the environment', async () => Math.abs((await size('.list.environment')).height - 90) < 2)
  await page.getByRole('separator', { name: 'Space for the files and the environment' }).dblclick()
  await until('double-clicking it puts it back', async () => Math.abs((await size('.list.files')).height - was.files.height) < 2)
  await drag('Width of the lists on the left', 80, 0)
  await until('the lists can be wider', async () => Math.abs((await size('.sidebar')).width - was.sidebar.width - 80) < 2)
  await page.getByRole('separator', { name: 'Width of the lists on the left' }).press('ArrowLeft')
  await until('with the keyboard too', async () => Math.abs((await size('.sidebar')).width - was.sidebar.width - 64) < 2)
  await heading('environment').click()
  await until('folding the environment gives its space to the files', async () =>
    (await size('.list.environment')).height < 40 && (await size('.list.files')).height > was.files.height + 150)
  await heading('files').click()
  await until('both can be folded', async () => (await size('.list.files')).height < 40 && !(await page.locator('.files .row').first().isVisible()))
  await heading('environment').click()
  await until('and the environment can have it all', async () => (await size('.list.environment')).height > was.files.height)
  await heading('files').click()
  await until('unfolding brings back the sizes', async () => Math.abs((await size('.list.files')).height - was.files.height) < 2)

  assert.equal(await exports(), 'false,false')
  await goToLine(1)
  await command('run')
  await until('running from a comment runs the next statement', () => object('sales').isVisible())
  assert.match(await object('sales').innerText(), /1,200 × 3/)

  await command('run')
  await until('the cursor moved on, and the next statement ran', () => object('totals').isVisible())

  await command('run')
  await until('a function over several lines runs whole', () => object('add').isVisible())

  await command('format')
  await until('formatting puts each step on its own line', async () => {
    const text = await page.locator('.cm-content').innerText()
    return /totals <-\n  sales \|>\n  subset\(year == 2026\) \|>\n  with\(/.test(text) && /year = rep\(.*\)\n +, region/.test(text)
  })
  await until('the tab shows unsaved changes', () => page.locator('.close.dirty').isVisible())
  await shot('editor')
  await command('save')
  await until('saving writes the file', async () => /\n {2}, region/.test(readFileSync(file, 'utf8')))
  await until('the unsaved mark goes away', async () => !(await page.locator('.close.dirty').count()))

  writeFileSync(file, readFileSync(file, 'utf8').replace('# Sales by region', '# Changed elsewhere'))
  await until('edits made by another program show up', async () =>
    (await page.locator('.cm-content').innerText()).startsWith('# Changed elsewhere'))

  await page.locator('.xterm-helper-textarea').focus()
  await page.keyboard.type('half typed')
  await page.locator('.cm-content').focus()
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowDown' : 'Control+End')
  await page.keyboard.type('\nlong <- "tab\there"; for (i in 1:3) {\nSys.sleep(0.1)\nView(sales)\ncat(nchar(long), "chars")')
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+a' : 'Control+a')
  await command('run')
  await until('a whole script runs in order, over text left in the console', async () => /8 chars/.test(await terminal()))
  assert.doesNotMatch(await terminal(), /Error/)

  const cell = (r, c) => page.locator('.grid-row').nth(r).locator('.cell').nth(c).innerText()
  await until('View() opens the dataset', async () => (await page.locator('.tab[data-active]').innerText()).includes('sales'))
  await until('cells load', async () => (await cell(0, 2)) === '10.00')
  assert.equal(await cell(3, 1), 'NA')
  await page.getByLabel('Sort by amount').click()
  await page.getByLabel('Sort by amount').click()
  await until('sorting covers the whole dataset', async () => (await cell(0, 2)) === '5000.00')
  await page.getByRole('button', { name: 'Filter' }).click()
  await page.getByLabel('Filter year').fill('< 2026')
  await page.getByLabel('Filter region').fill('nor')
  await until('filters combine', () => page.getByText('200 of 1,200 rows').isVisible())
  await shot('data')
  await until('a dataset in front can be exported', async () => (await exports()) === 'true,true')
  const csv = join(dir, 'north é.csv')
  await saveTo(null)
  await command('export-csv')
  // Wait for the dialog, or this export would get the answer meant for the next one.
  await until('an export can be cancelled', () => app.evaluate(() => !!globalThis.suggested))
  await saveTo(csv)
  await command('export-csv')
  await until('exporting to CSV says what it wrote', () => page.locator('.toast', { hasText: 'Exported 200 rows to north é.csv' }).isVisible())
  assert.equal(await app.evaluate(() => globalThis.suggested), join(project, 'sales.csv'))
  const lines = readFileSync(csv, 'utf8').trim().split('\n')
  assert.deepEqual([lines.length, lines[0], lines[200]], [201, 'year,region,amount', '2024,North,10'])
  assert.ok(Number(lines[1].split(',')[2]) > Number(lines[2].split(',')[2]))
  await saveTo(join(dir, 'north.xlsx'))
  await command('export-xlsx')
  await until('and to Excel', () => page.locator('.toast', { hasText: 'Exported 200 rows to north.xlsx' }).isVisible())
  assert.equal(readFileSync(join(dir, 'north.xlsx')).subarray(0, 2).toString(), 'PK')
  await page.locator('.grid').evaluate((el) => el.scrollTo(0, el.scrollHeight))
  await until('scrolling reaches the last row', async () => (await page.locator('.row-number').last().innerText()) === '1')

  await page.locator('.xterm-helper-textarea').focus()
  await page.keyboard.type('huge <- data.frame(id = 1:2000000); View(huge)\n')
  await until('two million rows open', async () => (await page.locator('.tab[data-active]').innerText()).includes('huge'))
  await page.locator('.pane:not([hidden]) .grid').evaluate((el) => el.scrollTo(0, el.scrollHeight))
  await until('and scroll to the end', async () =>
    (await page.locator('.pane:not([hidden]) .cell').last().innerText()) === '2000000')
  await command('export-xlsx')
  await until('too many rows for Excel are refused', () => page.locator('.toast', { hasText: 'at most 1,048,575 rows' }).isVisible())
  await page.locator('.xterm-helper-textarea').focus()
  await page.keyboard.type('nested <- data.frame(id = 1:2); nested$parts <- list(1:3, "a"); View(nested)\n')
  await until('a list column opens', async () => (await activeTab()).includes('nested'))
  await command('export-xlsx')
  await until('and is not exported as empty cells', () => page.locator('.toast', { hasText: "can't hold what is in parts" }).isVisible())

  await page.locator('.tab', { hasText: 'analysis.R' }).locator('[role=tab]').click()
  await until('a script in front can not be exported', async () => (await exports()) === 'false,false')
  await page.locator('.cm-content').focus()
  await page.keyboard.press('Control+End')
  if (process.platform === 'darwin') await page.keyboard.press('Meta+ArrowDown')
  await page.keyboard.type('\nsales$reg')
  await until('completion knows the columns', () => page.locator('.cm-completionLabel', { hasText: 'region' }).first().isVisible())
  await page.waitForTimeout(150) // the list ignores Enter at first, in case you were just typing
  await page.keyboard.press('Enter')
  await until('completion inserts one', async () => (await page.locator('.cm-content').innerText()).includes('sales$region'))

  const list = page.locator('.cm-tooltip-autocomplete')
  const groups = () => list.locator('completion-section').allInnerTexts()
  const help = page.locator('.help-card')
  await page.keyboard.type('\nmedian(1)\nmodel')
  await until('suggestions contain what was typed, anywhere in the name', () => list.getByText('expand.model.frame', { exact: true }).isVisible())
  assert.equal((await groups())[0], 'stats')
  assert.equal(await list.locator('.cm-completionLabel').first().innerText(), 'model.extract')
  await until('the help for a function shows next to it', async () => /model\.extract\(frame, component\)[\s\S]*a model frame/.test(await help.innerText()))
  await page.keyboard.press('Escape')
  await page.keyboard.press('Enter')
  await page.keyboard.type('utils::head(1)\ntable')
  await until('the package used last comes first', async () => (await groups())[0] === 'utils')
  await page.waitForTimeout(150)
  await page.keyboard.press('Enter')
  await until('Enter after a full name starts a new line', async () => /\ntable\n+$/.test(await page.locator('.cm-content').innerText()))
  await page.keyboard.type('model')
  await list.waitFor()
  await page.keyboard.press('Escape')
  await page.keyboard.press('Enter')
  await page.keyboard.type('sd(\n  1:3\n  , rm')
  await until('arguments are known over several lines', async () => (await groups())[0] === 'Arguments of sd()')
  await until('and explained', async () => /missing values be removed/.test(await help.innerText()))
  await shot('completion')
  await page.waitForTimeout(150)
  await page.keyboard.press('Enter')
  await until('an argument is inserted ready for its value', async () => (await page.locator('.cm-content').innerText()).includes(', na.rm = '))
  await page.keyboard.type('TRUE')
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowDown' : 'Control+End')

  await page.locator('.xterm-helper-textarea').focus()
  // Real key presses go through macOS, where Option+- is also a way to type a dash.
  const optionMinus = async () => {
    if (!process.env.REAL_KEYS) return page.keyboard.press('Alt+-')
    await app.evaluate(({ app }) => app.focus({ steal: true }))
    await page.waitForTimeout(300)
    execFileSync('osascript', ['-e', 'tell application "System Events" to key code 27 using option down'])
  }
  await page.keyboard.type('typed')
  await optionMinus()
  await page.waitForTimeout(300)
  await page.keyboard.type('41 + 1\n')
  await until('Option+- assigns in the console', async () => /> typed <- 41 \+ 1/.test(await terminal()))
  await until('and R understood it', () => object('typed').isVisible())
  await page.locator('.cm-content').focus()
  await page.keyboard.press('Enter')
  await page.keyboard.type('fresh')
  await optionMinus()
  await page.waitForTimeout(300)
  await page.keyboard.type('1')
  await until('and in the editor', async () => /^fresh <- 1$/m.test(await page.locator('.cm-content').innerText()))
  await page.locator('.xterm-helper-textarea').focus()
  await page.keyboard.type('Sys.sleep(60)\n')
  await until('the console shows that R is running', () => page.locator('.status.busy').isVisible())
  await page.waitForTimeout(300)
  await command('interrupt')
  await until('Stop interrupts R', () => page.locator('.status.ready').isVisible())
  await page.keyboard.type('q()\n')
  await until('quitting R offers a restart', () => page.getByRole('button', { name: 'Start R', exact: true }).isVisible())
  await page.getByRole('button', { name: 'Start R', exact: true }).click()
  await until('R starts again', () => page.locator('.status.ready').isVisible())
  await page.locator('.tab', { hasText: 'sales' }).locator('[role=tab]').click()
  await command('export-csv')
  await until('a table from before the restart is not exported', () => page.locator('.toast', { hasText: 'R was restarted' }).isVisible())

  await page.locator('.files .row', { hasText: 'orders.sql' }).click()
  const query = page.locator('.pane:not([hidden]) .cm-content')
  await until('SQL is coloured', async () =>
    (await query.locator('span', { hasText: /^select$/ }).evaluate((el) => getComputedStyle(el).color)) === 'rgb(207, 34, 46)')
  await command('run')
  await until('running SQL without a connection says what to do', () => page.locator('.toast', { hasText: 'Connect to a database' }).isVisible())
  await page.getByRole('button', { name: 'Format' }).click()
  await until('SQL is formatted', async () => /SELECT\n  r\.region\n  , count\(\*\) AS orders\n/.test(await query.innerText()))
  await shot('sql')
  await command('save')
  await until('and saved', async () => /^FROM sales s$/m.test(readFileSync(join(project, 'orders.sql'), 'utf8')))

  const inR = async (code) => {
    await page.locator('.xterm-helper-textarea').focus()
    await page.keyboard.type(`${code}\n`)
  }
  const picker = page.getByLabel('Data connection', { exact: true })
  const connected = (name) => page.locator('.sidebar').getByRole('radio', { name: `Run SQL on ${name}`, exact: true, checked: true }).isVisible()
  await inR('shop <- DBI::dbConnect(RSQLite::SQLite(), "shop.sqlite"); DBI::dbWriteTable(shop, "regions", data.frame(id = 1:3, region = c("North", "South", "East")))')
  await inR('DBI::dbWriteTable(shop, "sales", data.frame(id = 1:1200, region_id = rep(1:3, 400), year = rep(2024:2026, each = 400), amount = round(seq(10, 5000, length.out = 1200), 2)))')
  await until('the only connection is the current one', () => connected('shop'))
  assert.match(await object('shop').innerText(), /SQLite · shop\.sqlite/)
  await page.locator('.files .row', { hasText: 'regions.sql' }).click()
  const regions = page.locator('.pane:not([hidden]) .cm-content')
  await until('another SQL file opens', async () => (await activeTab()).includes('regions.sql') && (await regions.innerText()).startsWith('-- Orders in each'))
  await goToLine(1)
  await command('run')
  const cell0 = () => page.locator('.pane:not([hidden]) .grid-row').first().locator('.cell').first().innerText()
  const front = (name) => async () => (await activeTab()).trim() === name
  const back = () => page.locator('.tab', { hasText: 'regions.sql' }).locator('[role=tab]').click()
  const shownPane = page.locator('.pane:not([hidden])')
  await until('a query opens its result in a tab', front('SQL result 1'))
  await until('as a table', async () => (await cell0()) === 'East' && (await shownPane.getByText('3 rows').isVisible()))
  assert.match(await terminal(), /# 3 rows × 3 columns, in the tab SQL result 1/)
  await shot('sql-run')
  await back()
  await command('run')
  await until('the cursor moved on to the next statement', async () => /# Done/.test(await terminal()))
  assert.match(await activeTab(), /regions\.sql/)
  await command('run')
  await until('another query opens another tab', front('SQL result 2'))
  await until('with all of its rows', () => shownPane.getByText('241 rows').isVisible())
  await back()
  await goToLine(1)
  await command('run')
  await until('and so does running the same one again', front('SQL result 3'))
  assert.equal(await page.locator('.tab', { hasText: 'SQL result' }).count(), 3)
  assert.doesNotMatch(await terminal(), /^East/m)

  await inR('sales <- DBI::dbReadTable(shop, "sales"); regions <- unique(sales$region_id)')
  await inR('scratch <- DBI::dbConnect(RSQLite::SQLite(), ":memory:")')
  await until('another connection joins the list', () => object('scratch').isVisible())
  assert.ok(await connected('shop'))
  await command('environment')
  const environment = page.locator('.environment-pane')
  await environment.getByRole('button', { name: /^shop/ }).click()
  await until('a connection unfolds into its tables', async () => /big_orders/.test(await environment.locator('.details').innerText()))
  await environment.getByRole('button', { name: /^sales/ }).click()
  await until('and a dataset into its columns', async () => /amount\s+dbl\s+10\.00, 14/.test(await environment.locator('.details').last().innerText()))
  await shot('environment')
  await environment.getByRole('radio', { name: 'Run SQL on scratch' }).click()
  await until('choosing a connection in the tab', () => connected('scratch'))
  await page.locator('.tab', { hasText: 'regions.sql' }).locator('[role=tab]').click()
  assert.equal(await picker.inputValue(), 'scratch')
  await command('run-file')
  await until('a failing statement stops the rest', async () => /in statement 1: no such table: sales/.test((await terminal()).replace(/\n/g, '')))
  await picker.selectOption('shop')
  await until('choosing one next to Run', () => connected('shop'))
  await inR('DBI::dbDisconnect(shop)')
  await until('closing it does not move SQL to another database', async () => (await picker.inputValue()) === '')
  await command('run')
  await until('and asks which one to use', () => page.locator('.toast', { hasText: 'Choose the data connection' }).isVisible())

  await page.locator('.files .row', { hasText: 'notes.md' }).click()
  const notes = page.locator('.pane:not([hidden]) .cm-content')
  const shown = (text) => notes.locator('.cm-line').filter({ hasText: text }).first().innerText()
  await until('Markdown looks finished', async () =>
    (await shown('most regions')) === 'Orders grew in most regions, with a small dip in South. See the R script or the R website.')
  assert.equal(await shown('Sales review'), '# Sales review')
  await shot('markdown')
  const column = async (text) => (await notes.locator('.cm-md-cell', { hasText: text }).boundingBox()).x
  assert.equal(await column('Best so far'), await column('Notes'))
  await notes.getByText('South', { exact: true }).last().click()
  await until('clicking a line shows its plain text', async () => (await shown('280')) === '| South | 280 | |')
  assert.equal(await shown('Sales review'), 'Sales review')
  assert.equal(await page.evaluate(() => getSelection().toString()), '')
  await shot('markdown-row')
  // Up and down stop at every line, also the thin one under the table's header.
  for (let i = 0; i < 2; i++) await page.keyboard.press('ArrowUp')
  await until('the arrow keys reach every line', async () => (await shown('---')) === '| --- | ---: | --- |')
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowDown' : 'Control+End')
  await until('pictures load', () =>
    notes.locator('.cm-md-image img').evaluate((img) => img.naturalWidth === 360, null, { timeout: 500 }).catch(() => false))
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowUp' : 'Control+Home')
  await notes.locator('input[type=checkbox]').first().click()
  await command('save')
  await until('ticking a task changes the file', async () => /^- \[x\] Update the totals$/m.test(readFileSync(join(project, 'notes.md'), 'utf8')))
  await notes.getByText('R script').click({ modifiers: ['ControlOrMeta'] })
  await until('a link to a file opens it', async () => (await page.locator('.tab[data-active]').innerText()).includes('analysis.R'))

  const plot = (width) => `png("plots/totals.png", ${width}, 500); barplot(c(North = 420, South = 280, East = 510), col = "#0969da", border = NA); invisible(dev.off())\n`
  const picture = page.locator('.picture:not([hidden]) img')
  const width = (n) => () => picture.evaluate((img) => img.naturalWidth, null, { timeout: 500 }).then((w) => w === n, () => false)
  await page.locator('.xterm-helper-textarea').focus()
  await page.keyboard.type(plot(800))
  await page.locator('.files .row', { hasText: 'plots' }).click()
  await page.locator('.files .row', { hasText: 'totals.png' }).click()
  await until('clicking a picture shows it', width(800))
  await shot('picture')
  await page.locator('.xterm-helper-textarea').focus()
  await page.keyboard.type(plot(3000))
  await until('a plot saved again updates', width(3000))
  const [img, pane] = [await picture.boundingBox(), await page.locator('.panes').boundingBox()]
  assert.ok(img.width <= pane.width && img.height <= pane.height && Math.abs(img.width / img.height - 6) < 0.1, JSON.stringify(img))

  await page.locator('.files .row', { hasText: 'orders.svg' }).click()
  await until('an SVG shows as a picture', width(360))
  await page.getByRole('button', { name: 'Edit as text' }).click()
  await until('and can be edited as text', async () => (await page.locator('.pane:not([hidden]) .cm-content').innerText()).startsWith('<svg'))
  await page.locator('.files .row', { hasText: 'orders.svg' }).click()
  await until('clicking it again goes back to the picture', width(360))
  writeFileSync(join(project, 'plots/broken.png'), 'not a picture')
  await page.locator('.files .row', { hasText: 'broken.png' }).click()
  await until('a damaged picture says so', () => page.locator('.picture p', { hasText: "broken.png can't be shown" }).isVisible())

  // Playwright can't click in the system's own menus and dialogs, so stand in for those.
  const pick = async (name, label) => {
    await app.evaluate(({ Menu }) => {
      Menu.prototype.popup = function (options) {
        globalThis.popped = { menu: this, options }
      }
    })
    await page.locator('.files .row', { hasText: name }).click({ button: 'right' })
    await until(`right-clicking ${name} opens a menu`, () => app.evaluate(() => !!globalThis.popped))
    return app.evaluate((_, choice) => {
      const { menu, options } = globalThis.popped
      delete globalThis.popped
      const labels = menu.items.filter((i) => i.type !== 'separator').map((i) => i.label)
      menu.items.find((i) => i.label === choice).click()
      options.callback?.()
      return labels
    }, label)
  }
  const answer = (response) => app.evaluate(({ dialog }, r) => {
    dialog.showMessageBox = async (_window, options) => {
      globalThis.asked = options.detail
      return { response: r }
    }
  }, response)
  const editor = page.locator('.pane:not([hidden]) .cm-content')
  const nameInput = page.locator('.name-input')
  const row = (name) => page.locator('.files .row').filter({ has: page.getByText(name, { exact: true }) })

  mkdirSync(join(project, 'work/deep'), { recursive: true })
  writeFileSync(join(project, 'work/deep/one.R'), 'one <- 1\n')
  await row('work').click()
  await row('deep').click()
  await row('one.R').click()
  await until('a file in a folder opens', async () => (await activeTab()).includes('one.R'))
  await editor.click()
  await page.keyboard.type('edited ')
  assert.deepEqual(await pick('one.R', 'Rename'), ['Rename', 'Save As…', 'Delete'])
  await nameInput.waitFor()
  assert.equal(await page.evaluate(() => getSelection().toString()), 'one')
  await shot('rename')
  await page.keyboard.type('two')
  await page.keyboard.press('Enter')
  await until('renaming changes the file and its tab', async () =>
    existsSync(join(project, 'work/deep/two.R')) && (await activeTab()).includes('two.R') && (await row('two.R').isVisible()))
  assert.ok(!existsSync(join(project, 'work/deep/one.R')))
  assert.deepEqual(await pick('work', 'Rename'), ['Rename', 'Delete'])
  await nameInput.fill('plots')
  await page.keyboard.press('Enter')
  await until('a name that is taken is refused', () => page.locator('.toast', { hasText: 'already something called plots' }).isVisible())
  await nameInput.fill('jobs')
  await page.keyboard.press('Enter')
  await until('a renamed folder stays unfolded', async () => (await row('jobs').isVisible()) && (await row('two.R').isVisible()))
  await command('save')
  await until('and its open files save to the new place, with their edits', async () =>
    /edited/.test(readFileSync(join(project, 'jobs/deep/two.R'), 'utf8')))
  assert.ok(!existsSync(join(project, 'work')))
  await pick('two.R', 'Rename')
  await nameInput.fill('never')
  await page.keyboard.press('Escape')
  await until('Escape leaves the name alone', async () => (await nameInput.count()) === 0 && (await row('two.R').isVisible()))

  // Another file can take the name that an open one had.
  mkdirSync(join(project, 'work/deep'), { recursive: true })
  writeFileSync(join(project, 'work/deep/one.R'), 'another <- 1\n')
  await row('work').click()
  await until('the new folder unfolds', () => row('deep').nth(1).isVisible())
  await row('deep').nth(1).click()
  await row('one.R').click()
  await until('a new file under an old name opens as itself', async () => (await editor.innerText()).startsWith('another'))

  const before = readFileSync(join(project, 'jobs/deep/two.R'), 'utf8')
  await page.locator('.tab', { hasText: 'two.R' }).locator('[role=tab]').click()
  await editor.click()
  await page.keyboard.type('unsaved ')
  await saveTo(null)
  await pick('two.R', 'Save As…')
  await saveTo(join(dir, 'outside.R'))
  await pick('two.R', 'Save As…')
  await until('Save As can go outside the project', async () => existsSync(join(dir, 'outside.R')))
  assert.match(await activeTab(), /two\.R/)
  assert.equal(await page.locator('.tab[data-active] .close.dirty').count(), 1)
  await saveTo(join(project, 'three.R'))
  await pick('two.R', 'Save As…')
  await until('Save As moves the tab to the new file', async () =>
    (await activeTab()).includes('three.R') && !(await page.locator('.tab[data-active] .close.dirty').count()) && (await row('three.R').isVisible()))
  assert.match(readFileSync(join(project, 'three.R'), 'utf8'), /unsaved/)
  assert.equal(readFileSync(join(project, 'jobs/deep/two.R'), 'utf8'), before)
  await saveTo(join(project, 'copy.png'))
  await pick('totals.png', 'Save As…')
  await until('Save As copies a file that is not text', () => row('copy.png').isVisible())
  assert.deepEqual(readFileSync(join(project, 'copy.png')), readFileSync(join(project, 'plots/totals.png')))

  await editor.click()
  await page.keyboard.type('more')
  await until('the copy has unsaved changes', () => page.locator('.tab[data-active] .close.dirty').isVisible())
  await answer(1)
  await pick('three.R', 'Delete')
  await until('Delete warns about unsaved changes', async () => /Trash.*Unsaved changes will be lost: three\.R/s.test(await app.evaluate(() => globalThis.asked ?? '')))
  assert.ok(existsSync(join(project, 'three.R')))
  await answer(0)
  await pick('three.R', 'Delete')
  await until('Delete removes the file and its tab', async () =>
    !existsSync(join(project, 'three.R')) && !(await page.locator('.tab', { hasText: 'three.R' }).count()) && !(await row('three.R').count()))
  await pick('work', 'Delete')
  await until('deleting a folder closes the files in it', async () =>
    !existsSync(join(project, 'work')) && !(await page.locator('.tab', { hasText: 'one.R' }).count()) && !(await row('work').count()))

  await app.evaluate(({ dialog }) => {
    dialog.showMessageBox = async () => ({ response: 0, checkboxChecked: false })
  })
  assert.doesNotMatch(readFileSync(file, 'utf8'), /sales\$region/)
  const closed = page.waitForEvent('close')
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close())
  await closed
  assert.match(readFileSync(file, 'utf8'), /sales\$region/)
  console.log('ok  closing the window offers to save, and saves')
  assert.deepEqual(errors, [])
  console.log('All good')
} catch (e) {
  console.error(`FAILED at: ${step}\n${e.stack}`, errors)
  if (shots) await (await app.firstWindow()).screenshot({ path: join(shots, 'failed.png') }).catch(() => {})
  process.exitCode = 1
} finally {
  // Skip the "unsaved changes" question, and wait until the app is really gone.
  const child = app.process()
  const gone = child.exitCode !== null ? null : new Promise((r) => child.once('exit', r))
  await Promise.race([app.evaluate(({ app }) => app.exit(0)).catch(() => {}), new Promise((r) => setTimeout(r, 3000))])
  await Promise.race([gone, new Promise((r) => setTimeout(r, 5000))])
  // Electron's helpers can still write their last files for a moment after that.
  rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
  process.exit()
}

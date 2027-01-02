import { Menu, type BaseWindow, BrowserWindow, type MenuItemConstructorOptions } from 'electron'
import type { Command } from '../shared/types'

/** Offer to export, or not, in the menu that all windows share. */
export function showExport(shown: boolean): void {
  for (const id of ['export-csv', 'export-xlsx'] satisfies Command[]) {
    const item = Menu.getApplicationMenu()?.getMenuItemById(id)
    if (item) item.visible = shown
  }
}

export function buildMenu(openProject: (from?: BrowserWindow) => void): Menu {
  const command = (label: string, name: Command, accelerator?: string): MenuItemConstructorOptions => ({
    id: name,
    label,
    accelerator,
    click: (_item, window?: BaseWindow) => {
      if (window instanceof BrowserWindow) window.webContents.send('command', name)
    }
  })
  const template: MenuItemConstructorOptions[] = [
    ...(process.platform === 'darwin' ? [{ role: 'appMenu' } as const] : []),
    {
      label: 'File',
      submenu: [
        command('New R File', 'new-file', 'CmdOrCtrl+N'),
        {
          label: 'Open Project…',
          accelerator: 'CmdOrCtrl+O',
          click: (_item, window) => openProject(window instanceof BrowserWindow ? window : undefined)
        },
        { type: 'separator' },
        command('Save', 'save', 'CmdOrCtrl+S'),
        // These two are only there while a dataset is in front.
        { ...command('Export as CSV…', 'export-csv'), visible: false },
        { ...command('Export as Excel…', 'export-xlsx'), visible: false },
        command('Close Tab', 'close-tab', 'CmdOrCtrl+W'),
        { role: 'close', label: 'Close Window', accelerator: 'CmdOrCtrl+Shift+W' }
      ]
    },
    { role: 'editMenu' },
    {
      label: 'Code',
      submenu: [
        command('Run Line or Selection', 'run', 'CmdOrCtrl+Enter'),
        command('Run Whole File', 'run-file', 'CmdOrCtrl+Shift+Enter'),
        { type: 'separator' },
        command('Format', 'format', 'CmdOrCtrl+Shift+A'),
        // The window handles this key itself (see App.tsx). Here it is for show.
        command('Insert Assignment', 'insert-assign', 'Alt+-'),
        command('Insert Pipe', 'insert-pipe', 'CmdOrCtrl+Shift+M')
      ]
    },
    {
      label: 'R',
      submenu: [
        command('Stop', 'interrupt', 'CmdOrCtrl+.'),
        command('Restart R', 'restart', 'CmdOrCtrl+Shift+0')
      ]
    },
    {
      label: 'View',
      submenu: [
        command('Go to Editor', 'focus-editor', 'Ctrl+1'),
        command('Go to Console', 'focus-console', 'Ctrl+2'),
        command('Go to Environment', 'environment', 'Ctrl+3'),
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { role: 'togglefullscreen' },
        { role: 'toggleDevTools' }
      ]
    },
    { role: 'windowMenu' }
  ]
  return Menu.buildFromTemplate(template)
}

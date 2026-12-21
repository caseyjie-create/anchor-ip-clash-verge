import { open, save } from '@tauri-apps/plugin-dialog'
import { readTextFile, writeTextFile } from '@tauri-apps/plugin-fs'

import { exportTransfer } from './cmds'

export async function saveTransferFile(passphrase: string) {
  const path = await save({
    defaultPath: 'AnchorIP.anchorpack',
    filters: [{ name: 'AnchorIP', extensions: ['anchorpack'] }],
  })
  if (!path) return false
  await writeTextFile(path, await exportTransfer(passphrase))
  return true
}

export async function readTransferFile() {
  const path = await open({
    multiple: false,
    filters: [{ name: 'AnchorIP', extensions: ['anchorpack', 'anchorip'] }],
  })
  if (!path) return
  return {
    name: path.split(/[\\/]/).pop(),
    legacy: path.toLowerCase().endsWith('.anchorip'),
    bundle: await readTextFile(path),
  }
}

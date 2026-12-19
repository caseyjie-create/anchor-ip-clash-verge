import { expect, it } from 'vitest'

import type { FixedIpConfig } from '@/services/cmds'

import { editProcessBindings, resolveProcessBindings } from './process-bindings'

const config = {
  processNames: ['Chat.exe'],
  extraProfiles: [
    {
      id: 'us',
      enabled: true,
      processNames: ['"C:\\Apps\\Chrome.exe"', 'Code.exe'],
    },
    { id: 'uk', enabled: true, processNames: [] },
  ],
} as FixedIpConfig

it('moves a process between regional and primary routes by executable name', () => {
  const main = editProcessBindings(config, 'main', ['Chat.exe', 'chrome.exe'])
  expect(main.extraProfiles[0].processNames).toEqual(['Code.exe'])
  const uk = editProcessBindings(main, 'uk', [
    '/usr/bin/CHROME.exe',
    'Chrome.exe',
  ])
  expect(uk.processNames).toEqual(['Chat.exe'])
  expect(uk.extraProfiles[1].processNames).toEqual(['/usr/bin/CHROME.exe'])
  expect(config.extraProfiles[0].processNames).toHaveLength(2)
})

it('preserves the active process owner when restoring legacy duplicate bindings', () => {
  const restored = resolveProcessBindings({
    ...config,
    processNames: ['Chat.exe', 'Chrome.exe'],
    extraProfiles: [
      {
        ...config.extraProfiles[1],
        enabled: false,
        processNames: ['Chat.exe'],
      },
      config.extraProfiles[0],
    ],
  })
  expect(restored.processNames).toEqual(['Chat.exe'])
  expect(restored.extraProfiles[0].processNames).toEqual([])
  expect(restored.extraProfiles[1].processNames).toEqual(
    config.extraProfiles[0].processNames,
  )
})

it('keeps existing bindings while a longer process name is being typed', () => {
  const typing = editProcessBindings(config, 'uk', ['Code.exe'], true)
  const done = editProcessBindings(typing, 'uk', ['Code.exe.helper'])
  expect(done.extraProfiles[0].processNames).toContain('Code.exe')
})

import { useState } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'

import {
  getRuntimeState,
  installService,
  restartCore,
  type RunState,
} from '@/services/cmds'
import { showNotice } from '@/services/notice-service'

import { ServiceMigrationDialog } from './service-migration-dialog'

const store = vi.hoisted(() => ({
  dispatch: vi.fn(),
  runState: null as RunState | null,
}))

vi.mock('react', () => ({ useState: vi.fn() }))
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}))
vi.mock('@mui/material', () => ({ Alert: 'div' }))
vi.mock('@/components/base', () => ({ BaseDialog: 'dialog' }))
vi.mock('@/store/app-store-context', () => ({
  useAppReads: () => ({ readRunState: getRuntimeState }),
  useRunState: () => store.runState,
}))
vi.mock('@/services/cmds', () => ({
  getRuntimeState: vi.fn(),
  installService: vi.fn(),
  restartCore: vi.fn(),
}))
vi.mock('@/services/notice-service', () => ({
  showNotice: { warning: vi.fn(), error: vi.fn(), success: vi.fn() },
}))

beforeEach(() => {
  vi.clearAllMocks()
  store.runState = null
  vi.mocked(useState)
    .mockReturnValueOnce([false, vi.fn()])
    .mockReturnValueOnce([false, vi.fn()])
    .mockReturnValueOnce([true, vi.fn()])
    .mockReturnValueOnce([false, vi.fn()])
})

it.each([
  { service: 'notInstalled', mode: 'NotRunning' },
  { service: 'ready', mode: 'Service' },
  { service: 'versionMismatch', mode: 'Sidecar', sidecarAllowed: true },
] satisfies Partial<RunState>[])(
  'keeps startup unobstructed for %j',
  (state) => {
    vi.mocked(useState)
      .mockReset()
      .mockImplementation((value?: unknown) => [value, vi.fn()])
    store.runState = { ...state, serviceNeedsAttention: false } as RunState
    expect(ServiceMigrationDialog().props.open).toBe(false)
  },
)

it.each([
  { service: 'ready', mode: 'NotRunning' },
  { service: 'unknown', mode: 'NotRunning' },
  { service: 'unavailable', mode: 'Service' },
  { service: 'unavailable', mode: 'NotRunning', opInFlight: true },
  { service: 'unavailable', mode: 'NotRunning', pendingAction: 'reinstall' },
  { service: 'unavailable', mode: 'Sidecar', sidecarAllowed: true },
] satisfies Partial<RunState>[])(
  'does not offer Sidecar continuation from %j',
  (state) => {
    store.runState = state as unknown as RunState
    const dialog = ServiceMigrationDialog()
    expect(dialog.props.open).toBe(true)
    expect(dialog.props.disableCancel).toBe(true)
    expect(dialog.props.children.props.onClose).toBe(dialog.props.onClose)
  },
)

it('reports the permission refusal and finishes after installation falls back to Sidecar', async () => {
  store.runState = {
    service: 'notInstalled',
    mode: 'NotRunning',
  } as unknown as RunState
  const reason = 'core path C:\\ is writable by Everyone'
  vi.mocked(installService).mockResolvedValue({ status: 'sidecar', reason })
  vi.mocked(getRuntimeState).mockResolvedValue({
    service: 'unavailable',
    mode: 'Sidecar',
    sidecarAllowed: true,
    serviceNeedsAttention: false,
  } as RunState)

  const dialog = ServiceMigrationDialog()
  dialog.props.onOk()
  await vi.waitFor(() => {
    expect(showNotice.warning).toHaveBeenCalledWith(
      'settings.feedback.notifications.clashService.permissionFallback',
      { reason },
      0,
    )
  })

  expect(restartCore).not.toHaveBeenCalled()
  expect(showNotice.error).not.toHaveBeenCalled()
  expect(showNotice.success).not.toHaveBeenCalled()
  expect(vi.mocked(useState).mock.results[2].value[1]).toHaveBeenLastCalledWith(
    false,
  )
})

it.each([
  { service: 'notInstalled', mode: 'NotRunning' },
  { service: 'versionMismatch', mode: 'NotRunning' },
  { service: 'unavailable', mode: 'NotRunning' },
  { service: 'notInstalled', mode: 'Sidecar', pendingAction: 'install' },
  { service: 'unavailable', mode: 'Sidecar' },
] satisfies Partial<RunState>[])(
  'offers Sidecar continuation from %j',
  (state) => {
    store.runState = state as unknown as RunState
    expect(ServiceMigrationDialog().props.disableCancel).toBe(false)
  },
)

it('retries a failed core restart without reinstalling a healthy service', async () => {
  store.runState = { service: 'ready', mode: 'NotRunning' } as RunState
  vi.mocked(restartCore).mockResolvedValue(null)
  vi.mocked(getRuntimeState).mockResolvedValue(store.runState)
  const dialog = ServiceMigrationDialog()
  expect(dialog.props.okBtn).toBe('shared.actions.retry')
  dialog.props.onOk()
  await vi.waitFor(() => expect(restartCore).toHaveBeenCalledOnce())
  expect(installService).not.toHaveBeenCalled()
})

it('lets the user refresh an unknown service state without running a repair', async () => {
  vi.mocked(useState)
    .mockReset()
    .mockReturnValueOnce([false, vi.fn()])
    .mockReturnValueOnce([true, vi.fn()])
    .mockReturnValueOnce([false, vi.fn()])
    .mockReturnValueOnce([undefined, vi.fn()])
  store.runState = { service: 'unknown', mode: 'NotRunning' } as RunState
  vi.mocked(getRuntimeState).mockResolvedValue(store.runState)
  const dialog = ServiceMigrationDialog()
  expect(dialog.props.okBtn).toBe('shared.actions.refresh')
  expect(dialog.props.disableOk).toBe(false)
  dialog.props.onOk()
  await vi.waitFor(() => expect(getRuntimeState).toHaveBeenCalledOnce())
  expect(restartCore).not.toHaveBeenCalled()
})

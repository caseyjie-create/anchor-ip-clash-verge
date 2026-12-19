import { Alert } from '@mui/material'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { BaseDialog } from '@/components/base'
import {
  continueWithSidecar,
  installService,
  reinstallService,
  repairService,
  restartCore,
  type ServiceInstallOutcome,
} from '@/services/cmds'
import { mutate } from '@/services/mutate'
import { showNotice } from '@/services/notice-service'
import { useAppReads, useRunState } from '@/store/app-store-context'

export const ServiceMigrationDialog = () => {
  const { t } = useTranslation()
  const [loading, setLoading] = useState(false)
  const [stateRefreshFailed, setStateRefreshFailed] = useState(false)
  const [restartPending, setRestartPending] = useState(false)
  const [dismissed, setDismissed] = useState<string>()
  const { readRunState } = useAppReads()
  const runState = useRunState()
  // Whether the service needs a decision is derived once, in Rust, and travels with the
  // snapshot; a failed refresh is treated as needing one, since we cannot tell otherwise.
  const needsDecision =
    stateRefreshFailed || Boolean(runState?.serviceNeedsAttention)
  const remedy: 'install' | 'repair' | 'reinstall' =
    runState?.pendingAction === 'install'
      ? 'install'
      : runState?.service === 'unavailable'
        ? 'repair'
        : runState?.service === 'notInstalled'
          ? 'install'
          : 'reinstall'
  const issue = [
    runState?.service,
    runState?.pendingAction,
    runState?.mode,
  ].join('/')
  const open =
    dismissed !== issue && (loading || restartPending || needsDecision)
  const retryRestart =
    restartPending && !needsDecision && runState?.service === 'ready'
  const checking =
    loading ||
    (!stateRefreshFailed &&
      (!runState || runState.opInFlight || runState.service === 'unknown'))
  const canContinue = Boolean(
    runState &&
      !stateRefreshFailed &&
      (runState.pendingAction === 'install'
        ? runState.mode === 'NotRunning' || runState.mode === 'Sidecar'
        : !runState.pendingAction &&
          !runState.sidecarAllowed &&
          ((runState.mode === 'Sidecar' &&
            runState.service === 'unavailable') ||
            (runState.mode === 'NotRunning' &&
              (runState.service === 'notInstalled' ||
                runState.service === 'versionMismatch' ||
                runState.service === 'unavailable')))),
  )

  const close = () => {
    if (!loading) {
      setRestartPending(false)
      setStateRefreshFailed(false)
      setDismissed(issue)
    }
  }

  // One store entry to refresh, so there is nothing left to keep coherent by hand.
  const refreshRunState = async () => {
    try {
      await readRunState()
      setStateRefreshFailed(false)
      return true
    } catch (error) {
      setStateRefreshFailed(true)
      showNotice.error(
        'layout.components.serviceMigration.errors.stateRefreshFailed',
        error,
      )
      return false
    }
  }

  const handleServiceAction = async () => {
    setLoading(true)
    if (stateRefreshFailed) {
      await refreshRunState()
      setLoading(false)
      return
    }
    if (retryRestart) {
      await restartAfterInstall()
      return
    }
    let outcome: ServiceInstallOutcome | undefined
    try {
      if (remedy === 'install') {
        const result = await mutate(() => installService(), {
          id: 'install-service',
          errorNotice: false,
        })
        if (result.ok) outcome = result.value
      } else if (remedy === 'repair') {
        const result = await mutate(() => repairService(), {
          id: 'repair-service',
          errorNotice: false,
        })
        if (result.ok) outcome = result.value
      } else {
        const result = await mutate(() => reinstallService(), {
          id: 'reinstall-service',
          errorNotice: false,
        })
        if (result.ok) outcome = result.value
      }
    } catch (error) {
      showNotice.error(
        'layout.components.serviceMigration.errors.actionFailed',
        error,
      )
    }

    setRestartPending(outcome?.status === 'installed')
    const initialRefreshSucceeded = await refreshRunState()
    if (!outcome || !initialRefreshSucceeded) {
      setLoading(false)
      return
    }
    if (outcome.status === 'sidecar') {
      setLoading(false)
      showNotice.warning(
        'settings.feedback.notifications.clashService.permissionFallback',
        { reason: outcome.reason },
        0,
      )
      return
    }

    await restartAfterInstall()
  }

  const restartAfterInstall = async () => {
    let restartSucceeded = false
    try {
      const result = await mutate(() => restartCore(), {
        id: 'restart-core',
        errorNotice: false,
      })
      restartSucceeded = result.ok
    } catch (error) {
      showNotice.error(
        'layout.components.serviceMigration.errors.restartFailed',
        error,
      )
    }

    setRestartPending(!restartSucceeded)
    const finalRefreshSucceeded = await refreshRunState()
    if (restartSucceeded && finalRefreshSucceeded) {
      showNotice.success('layout.components.serviceMigration.success')
    }
    setLoading(false)
  }

  const handleContinue = async () => {
    setLoading(true)
    setRestartPending(false)
    try {
      await mutate(() => continueWithSidecar(), {
        id: 'continue-with-sidecar',
        errorNotice: false,
      })
    } catch (error) {
      showNotice.error(
        'layout.components.serviceMigration.errors.sidecarFailed',
        error,
      )
    }
    await refreshRunState()
    setLoading(false)
  }

  return (
    <BaseDialog
      open={open}
      title={t('layout.components.serviceMigration.title')}
      okBtn={t(
        stateRefreshFailed
          ? 'shared.actions.refresh'
          : retryRestart
            ? 'shared.actions.retry'
            : remedy === 'install'
              ? 'settings.sections.proxyControl.actions.installService'
              : remedy === 'repair'
                ? 'layout.components.serviceMigration.repair'
                : 'layout.components.serviceMigration.reinstall',
      )}
      cancelBtn={t('layout.components.serviceMigration.continueSidecar')}
      disableOk={checking}
      disableCancel={checking || !canContinue}
      loading={loading}
      onOk={() => void handleServiceAction()}
      onCancel={() => void handleContinue()}
      onClose={close}
    >
      <Alert
        severity="warning"
        onClose={loading ? undefined : close}
        closeText={t('shared.actions.close')}
      >
        {t(
          checking
            ? 'layout.components.serviceMigration.checkingMessage'
            : stateRefreshFailed
              ? 'layout.components.serviceMigration.errors.stateRefreshFailed'
              : retryRestart
                ? 'layout.components.serviceMigration.errors.restartFailed'
                : remedy === 'reinstall'
                  ? 'layout.components.serviceMigration.message'
                  : 'layout.components.serviceMigration.unavailableMessage',
        )}
      </Alert>
    </BaseDialog>
  )
}

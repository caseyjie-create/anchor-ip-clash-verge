import {
  DragDropProvider,
  KeyboardSensor,
  PointerSensor,
  type DragEndEvent,
} from '@dnd-kit/react'
import { isSortable } from '@dnd-kit/react/sortable'
import {
  CheckBoxOutlineBlankRounded,
  CheckBoxRounded,
  ClearRounded,
  ContentPasteRounded,
  DeleteRounded,
  IndeterminateCheckBoxRounded,
  LocalFireDepartmentRounded,
  RefreshRounded,
  TextSnippetOutlined,
} from '@mui/icons-material'
import {
  Alert,
  Box,
  Button,
  Divider,
  Grid,
  IconButton,
  Stack,
  Typography,
} from '@mui/material'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { readText } from '@tauri-apps/plugin-clipboard-manager'
import { readTextFile } from '@tauri-apps/plugin-fs'
import { useLockFn } from 'ahooks'
import { throttle } from 'lodash-es'
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate, useSearchParams } from 'react-router'

import {
  BaseDialog,
  BasePage,
  BaseStyledTextField,
  type DialogRef,
} from '@/components/base'
import { WorkspaceTabs } from '@/components/layout/workspace-tabs'
import { ProfileItem } from '@/components/profile/profile-item'
import { ProfileMore } from '@/components/profile/profile-more'
import {
  ProfileViewer,
  type ProfileViewerRef,
} from '@/components/profile/profile-viewer'
import { SubscriptionOverview } from '@/components/profile/subscription-overview'
import { ConfigViewer } from '@/components/setting/mods/config-viewer'
import { useProfiles } from '@/hooks/use-profiles'
import {
  createProfile,
  deleteProfile,
  enhanceProfiles,
  getRuntimeLogs,
  importProfile,
  migrateVergeProfiles,
  reorderProfile,
  updateProfile,
} from '@/services/cmds'
import { mutate } from '@/services/mutate'
import { errorDetail, showNotice } from '@/services/notice-service'
import {
  fetchProfilesIntoCache,
  getProfileSwitch,
  selectProfile,
  subscribeProfileSwitch,
} from '@/services/profiles'
import { revalidateQuery, useQuery } from '@/services/query-client'
import { useThemeMode } from '@/services/states'
import {
  useProfileLoadingCache,
  useProfileUpdates,
  useSetProfileLoading,
} from '@/store/app-store-context'
import { debugLog } from '@/utils/debug'
import { isValidUrl } from '@/utils/network'

// 与 src-tauri/src/main.rs 的 worker_limit 上限(8)保持一致，避免前后端更新风暴不对齐
const PROFILE_UPDATE_WORKER_LIMIT = 8
const profilePointerSensor = PointerSensor.configure({
  activationConstraints: () => undefined,
})

const ProfilePage = () => {
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const importMode = searchParams.get('import')
  const inputRef = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (importMode === 'url') inputRef.current?.focus()
  }, [importMode])
  const setMigrationOpen = (open: boolean) => {
    const next = new URLSearchParams(searchParams)
    if (open) next.set('import', 'verge')
    else next.delete('import')
    setSearchParams(next, { replace: true })
  }
  const { t } = useTranslation()
  const [url, setUrl] = useState('')
  const [profileDndRevision, setProfileDndRevision] = useState(0)
  const [activatings, setActivatings] = useState<string[]>([])
  const profileSwitch = useSyncExternalStore(
    subscribeProfileSwitch,
    getProfileSwitch,
  )
  const [loading, setLoading] = useState(false)
  const [migrating, setMigrating] = useState(false)
  const [migrationReport, setMigrationReport] =
    useState<Awaited<ReturnType<typeof migrateVergeProfiles>>>()
  const [refreshResults, setRefreshResults] = useState<Record<string, boolean>>(
    {},
  )

  const [batchMode, setBatchMode] = useState(false)
  const [selectedProfiles, setSelectedProfiles] = useState<Set<string>>(
    () => new Set(),
  )

  const { profiles = {}, mutateProfiles, error, isStale } = useProfiles()
  const currentProfile = profiles.current

  useEffect(() => {
    const unlisten = getCurrentWindow().onDragDropEvent(async (event) => {
      if (event.payload.type !== 'drop') return
      const paths = event.payload.paths

      for (const file of paths) {
        if (!file.endsWith('.yaml') && !file.endsWith('.yml')) {
          showNotice.error('profiles.page.feedback.errors.onlyYaml')
          continue
        }
        const item = {
          type: 'local',
          name: file.split(/\/|\\/).pop() ?? 'New Profile',
          desc: '',
          url: '',
          option: {
            with_proxy: false,
            self_proxy: false,
          },
        } as IProfileItem
        const data = await readTextFile(file)
        await mutate(() => createProfile(item, data), {
          id: 'create-profile',
          errorNotice: false,
          revalidate: [['getProfiles']],
        })
      }
    })

    return () => {
      void unlisten.then((cleanup) => cleanup())
    }
  }, [])

  const onEmergencyRefresh = useLockFn(async () => {
    debugLog('[紧急刷新] 开始强制刷新所有数据')

    try {
      await Promise.all([revalidateQuery(['getRuntimeLogs']), mutateProfiles()])

      await new Promise((resolve) => setTimeout(resolve, 500))
      await onEnhance(false)

      showNotice.success(
        'profiles.page.feedback.notices.forceRefreshCompleted',
        2000,
      )
    } catch (error) {
      console.error('[紧急刷新] 失败:', error)
      showNotice.error(
        'profiles.page.feedback.notices.emergencyRefreshFailed',
        { message: errorDetail(error) },
        4000,
      )
    }
  })

  const { data: chainLogs = {}, refetch: refetchLogs } = useQuery({
    queryKey: ['getRuntimeLogs'],
    queryFn: getRuntimeLogs,
  })
  const refetchLogsRef = useRef(refetchLogs)
  refetchLogsRef.current = refetchLogs
  const mutateLogs = useCallback(() => refetchLogsRef.current(), [])

  const viewerRef = useRef<ProfileViewerRef>(null)
  const configRef = useRef<DialogRef>(null)

  const profileItems = useMemo(() => {
    const items = profiles.items || []

    const type1 = ['local', 'remote']

    return items.filter((i) => i?.type && type1.includes(i.type))
  }, [profiles])

  const currentActivatings = () => {
    return [...new Set([profiles.current ?? ''])].filter(Boolean)
  }

  const refreshAfterImport = async () => {
    try {
      const fresh = await fetchProfilesIntoCache()
      if (fresh?.current !== profiles.current) await onEnhance(false)
    } catch {
      showNotice.warning(
        'profiles.page.feedback.notifications.importNeedsRefresh',
      )
    }
  }

  const onMigrate = async () => {
    setMigrating(true)
    try {
      const { value } = await mutate(migrateVergeProfiles, {
        id: 'import-profile',
        errorNotice: false,
      })
      const { imported, duplicates, failed } = value
      setMigrationReport(failed ? value : undefined)
      if (!failed) {
        if (imported)
          showNotice.success(
            `已导入 ${imported} 个订阅，跳过重复 ${duplicates} 个`,
          )
        else if (duplicates) showNotice.info('Clash Verge 的订阅已全部导入')
        else showNotice.info('Clash Verge 中没有可导入的远程订阅')
      }
      if (imported) await refreshAfterImport()
    } catch (error) {
      showNotice.error(error)
    } finally {
      setMigrating(false)
    }
  }

  const onImport = async () => {
    if (!url) return
    if (!isValidUrl(url)) {
      showNotice.error('profiles.page.feedback.errors.invalidUrl')
      return
    }
    setLoading(true)

    try {
      await mutate(() => importProfile(url), {
        id: 'import-profile',
        errorNotice: false,
        successNotice: 'shared.feedback.notifications.importSuccess',
      })
      setUrl('')
      await refreshAfterImport()
    } catch (error) {
      showNotice.error(error)
    } finally {
      setLoading(false)
    }
  }

  const onDragEnd = async (event: DragEndEvent) => {
    const { operation, canceled } = event
    const { source, target } = operation
    if (canceled || !target || !isSortable(source)) return

    const { index: newIndex, initialIndex: oldIndex } = source.sortable
    if (
      oldIndex < 0 ||
      newIndex < 0 ||
      oldIndex >= profileItems.length ||
      newIndex >= profileItems.length ||
      oldIndex === newIndex
    ) {
      return
    }

    const activeId = profileItems[oldIndex]?.uid
    const overId = profileItems[newIndex]?.uid
    if (activeId == null || overId == null || activeId === overId) return

    try {
      await mutate(() => reorderProfile(activeId, overId), {
        id: 'reorder-profile',
        errorNotice: false,
      })
      mutateProfiles()
    } catch (error) {
      setProfileDndRevision((revision) => revision + 1)
      showNotice.error(error)
    }
  }

  const onSelect = useCallback(
    (profile: string, force: boolean) =>
      selectProfile(profile, force, currentProfile),
    [currentProfile],
  )

  const onEnhance = useLockFn(async (notifySuccess: boolean) => {
    if (getProfileSwitch()) return

    const currentProfiles = currentActivatings()
    setActivatings((prev) => [...new Set([...prev, ...currentProfiles])])

    try {
      const result = await mutate(() => enhanceProfiles(), {
        id: 'enhance-profiles',
        errorNotice: false,
      })
      if (!(result.ok && result.value === true)) return
      mutateLogs()
      if (notifySuccess) {
        showNotice.success(
          'profiles.page.feedback.notifications.profileReactivated',
          1000,
        )
      }
    } catch (err: any) {
      showNotice.error(err, 3000)
    } finally {
      setActivatings([])
    }
  })

  const onDelete = useLockFn(async (uid: string) => {
    const current = profiles.current === uid
    try {
      setActivatings([...(current ? currentActivatings() : []), uid])
      await mutate(() => deleteProfile(uid), {
        id: 'delete-profile',
        errorNotice: false,
      })
      mutateProfiles()
      mutateLogs()
    } catch (err: any) {
      showNotice.error(err)
    } finally {
      setActivatings([])
    }
  })

  const loadingCache = useProfileLoadingCache()
  const { updateRevisions: completedUpdateRevisions, timerRevisions } =
    useProfileUpdates()
  const setLoadingProfiles = useSetProfileLoading()

  const recordRefresh = useCallback((uid: string, success: boolean) => {
    setRefreshResults((prev) => ({ ...prev, [uid]: success }))
  }, [])

  const runProfileUpdates = useCallback(
    async (uids: string[]) => {
      if (uids.length === 0) return

      const throttleMutate = throttle(mutateProfiles, 2000, {
        trailing: true,
      })
      let cursor = 0

      const updateOne = async (uid: string) => {
        try {
          // Per-uid id: the worker pool must not dedupe distinct subscriptions.
          await mutate(() => updateProfile(uid), {
            id: `update-profile:${uid}`,
            errorNotice: false,
          })
          recordRefresh(uid, true)
          throttleMutate()
        } catch {
          recordRefresh(uid, false)
          showNotice.warning('订阅更新失败，请在机场总览中查看并重试')
        }
      }

      const worker = async () => {
        while (cursor < uids.length) {
          const uid = uids[cursor++]
          await updateOne(uid)
        }
      }

      try {
        const active = Math.min(PROFILE_UPDATE_WORKER_LIMIT, uids.length)
        await Promise.allSettled(Array.from({ length: active }, worker))
      } finally {
        setLoadingProfiles(uids, false)
        void mutateProfiles()
      }
    },
    [mutateProfiles, recordRefresh, setLoadingProfiles],
  )
  const onUpdateAll = useLockFn(async () => {
    const items = profileItems.filter((e) => e.type === 'remote')
    const target = items
      .map((item) => item.uid!)
      .filter((uid) => !loadingCache.has(uid))

    setLoadingProfiles(target, true)
    await runProfileUpdates(target)
  })

  const onCopyLink = async () => {
    try {
      const text = await readText()
      if (text) setUrl(text)
    } catch {
      showNotice.warning('无法读取剪贴板，请手动粘贴订阅链接')
    }
  }

  const toggleBatchMode = () => {
    setBatchMode(!batchMode)
    if (!batchMode) {
      setSelectedProfiles(new Set())
    }
  }

  const toggleProfileSelection = useCallback((uid: string) => {
    setSelectedProfiles((prev) => {
      const newSet = new Set(prev)
      if (newSet.has(uid)) {
        newSet.delete(uid)
      } else {
        newSet.add(uid)
      }
      return newSet
    })
  }, [])

  // Item-grid callbacks stay identity-stable so ProfileItem's memo holds
  // across unrelated page state (URL input keystrokes, switch spinners).
  // onEnhance/onDelete are useLockFn wrappers whose identity changes every
  // render, so they are read through refs here.
  const onEnhanceRef = useRef(onEnhance)
  onEnhanceRef.current = onEnhance
  const onDeleteRef = useRef(onDelete)
  onDeleteRef.current = onDelete

  const handleItemEdit = useCallback((item: IProfileItem) => {
    viewerRef.current?.edit(item)
  }, [])

  const handleItemSave = useCallback(
    async (uid: string, prev?: string, curr?: string) => {
      if (prev !== curr && profiles.current === uid) {
        await onEnhanceRef.current(false)
      }
    },
    [profiles],
  )

  const handleItemDelete = useCallback(
    (uid: string) => {
      if (batchMode) {
        toggleProfileSelection(uid)
      } else {
        onDeleteRef.current(uid)
      }
    },
    [batchMode, toggleProfileSelection],
  )

  const selectAllProfiles = () => {
    setSelectedProfiles(new Set(profileItems.map((item) => item.uid!)))
  }

  const clearAllSelections = () => {
    setSelectedProfiles(new Set())
  }

  const isAllSelected = () => {
    return (
      profileItems.length > 0 && profileItems.length === selectedProfiles.size
    )
  }

  const getSelectionState = () => {
    if (selectedProfiles.size === 0) {
      return 'none'
    } else if (selectedProfiles.size === profileItems.length) {
      return 'all'
    } else {
      return 'partial'
    }
  }

  const deleteSelectedProfiles = useLockFn(async () => {
    if (selectedProfiles.size === 0) return

    try {
      const currentActivating =
        profiles.current && selectedProfiles.has(profiles.current)
          ? [profiles.current]
          : []

      setActivatings((prev) => [...new Set([...prev, ...currentActivating])])

      for (const uid of selectedProfiles) {
        await mutate(() => deleteProfile(uid), {
          id: 'delete-profile',
          errorNotice: false,
        })
      }

      await mutateProfiles()
      await mutateLogs()

      setSelectedProfiles(new Set())
      setBatchMode(false)

      showNotice.success('profiles.page.feedback.notifications.batchDeleted')
    } catch (err: any) {
      showNotice.error(err)
    } finally {
      setActivatings([])
    }
  })

  const mode = useThemeMode()
  const isLight = mode === 'light'
  const dividercolor = isLight
    ? 'rgba(0, 0, 0, 0.06)'
    : 'rgba(255, 255, 255, 0.06)'

  return (
    <BasePage
      full
      title={<WorkspaceTabs />}
      contentStyle={{
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
      }}
      header={
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
          {!batchMode ? (
            <>
              <Button
                size="small"
                variant="outlined"
                onClick={() => void navigate('/resources?cat=airport')}
              >
                服务商推荐
              </Button>
              <Button
                size="small"
                variant="outlined"
                startIcon={<RefreshRounded fontSize="small" />}
                onClick={onUpdateAll}
              >
                全部更新
              </Button>
              <Button
                size="small"
                variant="outlined"
                startIcon={<CheckBoxOutlineBlankRounded fontSize="small" />}
                onClick={toggleBatchMode}
              >
                批量管理
              </Button>
              <IconButton
                size="small"
                color="inherit"
                title={t('profiles.page.actions.viewRuntimeConfig')}
                onClick={() => configRef.current?.open()}
              >
                <TextSnippetOutlined fontSize="small" />
              </IconButton>
              <Button
                size="small"
                variant="contained"
                startIcon={<LocalFireDepartmentRounded fontSize="small" />}
                title={t('profiles.page.actions.reactivate')}
                onClick={() => onEnhance(true)}
              >
                重新激活
              </Button>

              {/* 故障检测和紧急恢复按钮 */}
              {(error || isStale) && (
                <IconButton
                  size="small"
                  color="warning"
                  title={t(
                    'profiles.page.feedback.tooltips.forceRefreshStaleData',
                  )}
                  onClick={onEmergencyRefresh}
                  sx={{
                    animation: 'pulse 2s infinite',
                    '@keyframes pulse': {
                      '0%': { opacity: 1 },
                      '50%': { opacity: 0.5 },
                      '100%': { opacity: 1 },
                    },
                  }}
                >
                  <ClearRounded />
                </IconButton>
              )}
            </>
          ) : (
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
              <IconButton
                size="small"
                color="inherit"
                title={
                  isAllSelected()
                    ? t('profiles.page.batch.actions.deselectAll')
                    : t('profiles.page.batch.actions.selectAll')
                }
                onClick={
                  isAllSelected() ? clearAllSelections : selectAllProfiles
                }
              >
                {getSelectionState() === 'all' ? (
                  <CheckBoxRounded />
                ) : getSelectionState() === 'partial' ? (
                  <IndeterminateCheckBoxRounded />
                ) : (
                  <CheckBoxOutlineBlankRounded />
                )}
              </IconButton>
              <IconButton
                size="small"
                color="error"
                title={t('profiles.page.batch.actions.delete')}
                onClick={deleteSelectedProfiles}
                disabled={selectedProfiles.size === 0}
              >
                <DeleteRounded />
              </IconButton>
              <Button size="small" variant="outlined" onClick={toggleBatchMode}>
                {t('profiles.page.batch.actions.done')}
              </Button>
              <Box
                sx={{ flex: 1, textAlign: 'right', color: 'text.secondary' }}
              >
                {t('profiles.page.batch.summary.selected')}{' '}
                {selectedProfiles.size} {t('profiles.page.batch.summary.items')}
              </Box>
            </Box>
          )}
        </Box>
      }
    >
      <BaseDialog
        open={importMode === 'verge'}
        title="从本机 Clash Verge 导入订阅"
        okBtn="确认导入"
        cancelBtn="取消"
        contentSx={{ width: 'min(420px, 70vw)', fontSize: 14, lineHeight: 1.8 }}
        onCancel={() => setMigrationOpen(false)}
        onClose={() => setMigrationOpen(false)}
        onOk={() => {
          setMigrationOpen(false)
          if (!loading && !migrating) void onMigrate()
        }}
      >
        AnchorIP 仅读取本机 Clash Verge 的 profiles.yaml，不会修改原版文件。
        远程订阅先按原连接设置下载，失败时尝试可用的系统代理和 AnchorIP
        代理。已导入的链接会跳过，单条失败不影响其他订阅。
      </BaseDialog>
      <Stack
        direction="row"
        className="v2-surface-card"
        sx={{
          mx: 'var(--page-gutter, 22px)',
          mt: 1.5,
          mb: 1,
          p: 1.25,
          gap: 1,
          flexWrap: 'wrap',
          alignItems: 'center',
        }}
      >
        <BaseStyledTextField
          inputRef={inputRef}
          autoComplete="off"
          sx={{ flex: '1 1 190px', minWidth: 0 }}
          value={url}
          variant="outlined"
          onChange={(e) => setUrl(e.target.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' || event.nativeEvent.isComposing) {
              return
            }
            if (!url || loading || migrating) {
              return
            }
            event.preventDefault()
            void onImport()
          }}
          placeholder={t('profiles.page.importForm.placeholder')}
          slotProps={{
            input: {
              sx: { pr: 1 },
              endAdornment: !url ? (
                <IconButton
                  size="small"
                  sx={{ p: 0.5 }}
                  title={t('profiles.page.importForm.actions.paste')}
                  onClick={onCopyLink}
                >
                  <ContentPasteRounded fontSize="inherit" />
                </IconButton>
              ) : (
                <IconButton
                  size="small"
                  sx={{ p: 0.5 }}
                  title={t('shared.actions.clear')}
                  onClick={() => setUrl('')}
                >
                  <ClearRounded fontSize="inherit" />
                </IconButton>
              ),
            },
          }}
        />
        <Button
          disabled={!url || migrating}
          loading={loading}
          variant="contained"
          size="small"
          sx={{ borderRadius: '6px' }}
          onClick={onImport}
        >
          {t('profiles.page.actions.import')}
        </Button>
        <Button
          variant="outlined"
          size="small"
          loading={migrating}
          disabled={loading}
          sx={{ flexShrink: 0, whiteSpace: 'nowrap', textTransform: 'none' }}
          title="仅读取原版 profiles.yaml，重新下载远程订阅，跳过重复项"
          onClick={() => setMigrationOpen(true)}
        >
          从 Clash Verge 导入
        </Button>
        <Button
          variant="outlined"
          size="small"
          sx={{ borderRadius: '6px' }}
          onClick={() => viewerRef.current?.create()}
        >
          {t('shared.actions.new')}
        </Button>
      </Stack>

      {migrationReport && (
        <Alert
          severity="warning"
          onClose={() => setMigrationReport(undefined)}
          closeText="关闭导入结果"
          sx={{
            mx: '20px',
            mb: 1.5,
            '& .MuiAlert-message': { minWidth: 0, width: '100%' },
          }}
        >
          <Stack
            direction="row"
            useFlexGap
            sx={{
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: 1,
            }}
          >
            <strong>
              已导入 {migrationReport.imported} 个，跳过重复{' '}
              {migrationReport.duplicates} 个，失败 {migrationReport.failed} 个
            </strong>
            <Button
              size="small"
              variant="outlined"
              disabled={loading}
              loading={migrating}
              onClick={onMigrate}
            >
              重试失败项
            </Button>
          </Stack>
          <Box
            component="ul"
            sx={{
              my: 1,
              pl: 0,
              listStyle: 'none',
              maxHeight: '22vh',
              overflowY: 'auto',
              overflowWrap: 'anywhere',
            }}
          >
            {migrationReport.issues.map(({ index, reason }) => (
              <li key={index}>
                第 {index} 条 · {reason}
              </li>
            ))}
          </Box>
          编号按 Clash Verge 中的远程订阅顺序排列。请检查链接和网络。
          重试会重新读取清单，跳过已导入的链接。
        </Alert>
      )}

      <Box
        sx={{
          px: '16px',
          flex: 1,
          minHeight: 0,
          overflowY: 'auto',
        }}
      >
        {currentProfile && (
          <Stack
            direction="row"
            sx={{ alignItems: 'center', py: 1, gap: 1, flexWrap: 'wrap' }}
          >
            <Typography variant="body2">
              当前订阅可作为固定专线的入口
            </Typography>
            <Button
              size="small"
              onClick={() => void navigate('/fixed-ip?step=airport')}
            >
              继续配置固定 IP
            </Button>
          </Stack>
        )}
        <SubscriptionOverview
          items={profileItems}
          current={currentProfile}
          select={onSelect}
          results={refreshResults}
          loading={loadingCache}
          refresh={(uids) => {
            const ready = uids.filter((uid) => !loadingCache.has(uid))
            setLoadingProfiles(ready, true)
            void runProfileUpdates(ready)
          }}
        />
        <DragDropProvider
          key={profileDndRevision}
          sensors={[profilePointerSensor, KeyboardSensor]}
          onDragEnd={onDragEnd}
        >
          <Box
            sx={{
              mb: 1.5,
              display: 'grid',
              overflow: 'hidden',
              // Up to 4 columns until a column would pass 480px, then more; 24px is the 3 gaps from `gap: 1`.
              gridTemplateColumns:
                'repeat(auto-fill, minmax(clamp(260px, calc((100% - 24px) / 4), 480px), 1fr))',
              gap: 1,
              px: 0.5,
            }}
          >
            {profileItems.map((item, index) => (
              <ProfileItem
                key={item.uid}
                id={item.uid!}
                index={index}
                selected={
                  (profileSwitch?.profile ?? currentProfile) === item.uid
                }
                activating={
                  activatings.includes(item.uid!) ||
                  (profileSwitch?.showProgress === true &&
                    profileSwitch.profile === item.uid)
                }
                itemData={item}
                onRefreshResult={recordRefresh}
                timerUpdateRevision={timerRevisions.get(item.uid!) ?? 0}
                completedUpdateRevision={
                  completedUpdateRevisions.get(item.uid!) ?? 0
                }
                mutateProfiles={mutateProfiles}
                onSelect={onSelect}
                onEdit={handleItemEdit}
                onSave={handleItemSave}
                onDelete={handleItemDelete}
                batchMode={batchMode}
                isSelected={selectedProfiles.has(item.uid!)}
                onSelectionChange={toggleProfileSelection}
              />
            ))}
          </Box>
        </DragDropProvider>
        <Divider
          variant="middle"
          flexItem
          sx={{ width: `calc(100% - 32px)`, borderColor: dividercolor }}
        ></Divider>
        <Box sx={{ mt: 1.5, mb: '10px' }}>
          <Grid container spacing={{ xs: 1, lg: 1 }}>
            <Grid size={{ xs: 12, sm: 6, md: 6, lg: 6 }}>
              <ProfileMore
                id="Merge"
                onSave={async (prev, curr) => {
                  if (prev !== curr) {
                    await onEnhance(false)
                  }
                }}
              />
            </Grid>
            <Grid size={{ xs: 12, sm: 6, md: 6, lg: 6 }}>
              <ProfileMore
                id="Script"
                logInfo={chainLogs['Script']}
                onSave={async (prev, curr) => {
                  if (prev !== curr) {
                    await onEnhance(false)
                  }
                }}
              />
            </Grid>
          </Grid>
        </Box>
      </Box>

      <ProfileViewer
        ref={viewerRef}
        onChange={async (isActivating) => {
          mutateProfiles()
          if (isActivating) {
            await onEnhance(false)
          }
        }}
      />
      <ConfigViewer ref={configRef} />
    </BasePage>
  )
}

export default ProfilePage

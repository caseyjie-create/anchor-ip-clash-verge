import {
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
} from '@mui/material'
import { useState } from 'react'

import { useRoutePrivacy } from '@/components/home/use-route-privacy'

import type { useExitReference } from './use-exit-reference'

export function ReferenceControl({
  reference,
  sampleIp,
}: {
  reference: ReturnType<typeof useExitReference>
  sampleIp?: string
}) {
  const { masked } = useRoutePrivacy()
  const [review, setReview] = useState<{
    ip?: string
    previous?: string | null
    key: string | null
  }>()
  const pin = reference.ip
  if (!reference.key || masked || !reference.ready || (!pin && !sampleIp))
    return null
  const current =
    review &&
    review.key === reference.key &&
    review.ip === sampleIp &&
    review.previous === pin
  function save(value: string | null) {
    if (current && reference.save(value)) setReview(undefined)
  }
  return (
    <>
      <Button
        size="small"
        onClick={() =>
          setReview({ ip: sampleIp, previous: pin, key: reference.key })
        }
      >
        {pin ? '查看出口基准' : '确认出口基准'}
      </Button>
      <Dialog
        open={!!review}
        maxWidth="xs"
        onClose={() => setReview(undefined)}
      >
        <DialogTitle>固定出口基准</DialogTitle>
        <DialogContent>
          {!current ? (
            '线路或检测结果已变化，请关闭后重新核对。'
          ) : (
            <>
              {pin && (
                <p>
                  当前基准 <strong>{pin}</strong>
                </p>
              )}
              {sampleIp && (
                <p>
                  本次双源实测 <strong>{sampleIp}</strong>
                </p>
              )}
              <p>
                请先向服务商核对分配给你的固定公网
                IP。代理服务器地址可能只是接入网关。
              </p>
              <p>
                确认后保存在本机，后续检测会与该地址比较。设置基准只用于识别变化，不会锁定服务商的出口或自动断网。
              </p>
            </>
          )}
        </DialogContent>
        <DialogActions>
          {current && pin && (
            <Button color="warning" onClick={() => save(null)}>
              清除基准
            </Button>
          )}
          <Button onClick={() => setReview(undefined)}>关闭</Button>
          {current && sampleIp && sampleIp !== pin && (
            <Button variant="contained" onClick={() => save(sampleIp)}>
              已核对，设为基准
            </Button>
          )}
        </DialogActions>
      </Dialog>
    </>
  )
}

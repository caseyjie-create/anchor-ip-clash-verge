import {
  CheckCircleOutlineRounded,
  ContentCopyRounded,
  DownloadRounded,
  ErrorOutlineRounded,
  PublicRounded,
  ScheduleRounded,
  ShieldOutlined,
  VerifiedUserRounded,
  WarningAmberRounded,
} from '@mui/icons-material'
import {
  Alert,
  Box,
  Button,
  Chip,
  Grid,
  Stack,
  Typography,
  alpha,
} from '@mui/material'
import { useState } from 'react'

import type { ExitIpIntelligence, PurityGrade } from '@/services/cmds'
import { showNotice } from '@/services/notice-service'
import { version as appVersion } from '@root/package.json'

interface PurityScorecardProps {
  intel: ExitIpIntelligence
  lineName?: string
}

const maskIpAddress = (ip: string): string => {
  const clean = ip.trim()
  if (clean.includes(':')) {
    const parts = clean.split(':')
    if (parts.length >= 4) return `${parts[0]}:${parts[1]}:****:****`
    return '****:****'
  }
  const parts = clean.split('.')
  if (parts.length === 4) return `${parts[0]}.${parts[1]}.*.*`
  return '***.***.*.*'
}

const gradeStyle = (
  letter: string,
): { bg: string; fg: string; title: string; color: 'success' | 'info' | 'warning' | 'error' } => {
  switch (letter) {
    case 'A+':
      return {
        bg: '#059669',
        fg: '#ffffff',
        title: '顶级双 ISP / 纯净家宽',
        color: 'success',
      }
    case 'A':
      return {
        bg: '#10b981',
        fg: '#ffffff',
        title: '纯净住宅出口',
        color: 'success',
      }
    case 'B':
      return {
        bg: '#0284c7',
        fg: '#ffffff',
        title: '基本可用（略有风险信号）',
        color: 'info',
      }
    case 'C':
      return {
        bg: '#d97706',
        fg: '#ffffff',
        title: '风险较高（建议更换 IP）',
        color: 'warning',
      }
    default:
      return {
        bg: '#dc2626',
        fg: '#ffffff',
        title: '机房 / 高危风险出口',
        color: 'error',
      }
  }
}

const purityBadge = (
  grade: PurityGrade,
): { label: string; color: 'success' | 'warning' | 'error' | 'default' } => {
  switch (grade) {
    case 'residentialClean':
      return { label: '住宅 ISP 属性', color: 'success' }
    case 'datacenterWarning':
      return { label: '机房 / 高风控告警', color: 'error' }
    case 'mismatch':
      return { label: '出口 IP 与配置不一致', color: 'warning' }
    default:
      return { label: '未知属性', color: 'default' }
  }
}

interface CheckItem {
  label: string
  status: 'ok' | 'warn' | 'bad' | 'unknown'
  detail: string
}

const buildFiveChecks = (intel: ExitIpIntelligence): CheckItem[] => {
  const residentialItem: CheckItem =
    intel.isDatacenter === true
      ? { label: '1. 住宅 ASN 属性', status: 'bad', detail: '识别为机房 / Hosting 段' }
      : intel.isDualIsp === true
        ? { label: '1. 住宅 ASN 属性', status: 'ok', detail: '双 ISP 真住宅家宽' }
        : intel.isDatacenter === false
          ? {
              label: '1. 住宅 ASN 属性',
              status: 'ok',
              detail: [intel.asnType, intel.companyType].filter(Boolean).join(' / ') || '非机房 ISP',
            }
          : { label: '1. 住宅 ASN 属性', status: 'unknown', detail: '上游未返回 ASN 类型' }

  const proxyVpnItem: CheckItem =
    intel.isProxy === true || intel.isVpn === true
      ? {
          label: '2. 代理 / VPN 标记',
          status: 'bad',
          detail: [intel.isProxy ? '已标 Proxy' : '', intel.isVpn ? '已标 VPN' : '']
            .filter(Boolean)
            .join(' · '),
        }
      : intel.isProxy === false && intel.isVpn === false
        ? { label: '2. 代理 / VPN 标记', status: 'ok', detail: '无公开 Proxy / VPN 标记' }
        : { label: '2. 代理 / VPN 标记', status: 'unknown', detail: '部分字段未返回' }

  const abuseItem: CheckItem =
    intel.isTor === true || intel.isAbuser === true
      ? {
          label: '3. 滥用 / Tor 黑名单',
          status: 'bad',
          detail: [intel.isTor ? 'Tor 出口' : '', intel.isAbuser ? '滥用黑名单' : '']
            .filter(Boolean)
            .join(' · '),
        }
      : intel.isTor === false && intel.isAbuser === false
        ? { label: '3. 滥用 / Tor 黑名单', status: 'ok', detail: '未命中 Tor / 滥用库' }
        : { label: '3. 滥用 / Tor 黑名单', status: 'unknown', detail: '部分字段未返回' }

  const witnessItem: CheckItem =
    intel.confirmed && intel.purityGrade !== 'mismatch'
      ? {
          label: '4. 双源交叉一致',
          status: 'ok',
          detail: intel.ipMatched
            ? '双源核实且与代理 IP 一致'
            : '双源交叉核实出口 IP 一致',
        }
      : intel.confirmed
        ? { label: '4. 双源交叉一致', status: 'warn', detail: '双源一致（出口与配置不同）' }
        : { label: '4. 双源交叉一致', status: 'warn', detail: '仅单一来源返回，未交叉确认' }

  const tzItem: CheckItem = !intel.timezone
    ? { label: '5. 时区环境一致', status: 'unknown', detail: '未返回出口时区' }
    : intel.timezoneMismatch
      ? {
          label: '5. 时区环境一致',
          status: 'warn',
          detail: `${intel.timezone}（与本机 UTC${intel.localTimezoneOffset} 不一致）`,
        }
      : { label: '5. 时区环境一致', status: 'ok', detail: `${intel.timezone}（与本机一致）` }

  return [residentialItem, proxyVpnItem, abuseItem, witnessItem, tzItem]
}

const renderScorecardBlob = async (
  intel: ExitIpIntelligence,
  checks: CheckItem[],
  lineName?: string,
): Promise<Blob> => {
  const width = 820
  const height = 470
  const scale = 2
  const canvas = document.createElement('canvas')
  canvas.width = width * scale
  canvas.height = height * scale
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas unavailable')
  ctx.scale(scale, scale)

  const grad = ctx.createLinearGradient(0, 0, width, height)
  grad.addColorStop(0, '#0f172a')
  grad.addColorStop(1, '#1e293b')
  ctx.fillStyle = grad
  ctx.fillRect(0, 0, width, height)

  // Subtle accent border
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.22)'
  ctx.lineWidth = 2
  ctx.strokeRect(16, 16, width - 32, height - 32)

  // Header
  ctx.fillStyle = '#38bdf8'
  ctx.font = 'bold 15px "Segoe UI", "Microsoft YaHei", sans-serif'
  ctx.fillText('ANCHORIP · 住宅 IP 五项纯净度体检报告', 40, 56)

  const style = gradeStyle(intel.purityLetter)
  // Score circle badge
  ctx.fillStyle = style.bg
  ctx.beginPath()
  ctx.arc(width - 96, 86, 44, 0, Math.PI * 2)
  ctx.fill()

  ctx.fillStyle = style.fg
  ctx.textAlign = 'center'
  ctx.font = 'bold 30px "Segoe UI", sans-serif'
  ctx.fillText(intel.purityLetter, width - 96, 86)
  ctx.font = 'bold 13px "Segoe UI", sans-serif'
  ctx.fillText(`${intel.purityScore} / 100`, width - 96, 108)
  ctx.textAlign = 'left'

  // Redacted IP + Region
  ctx.fillStyle = '#f8fafc'
  ctx.font = 'bold 28px Consolas, "Segoe UI", monospace'
  ctx.fillText(maskIpAddress(intel.exitIp), 40, 100)

  const regionLine = [
    lineName ? `专线：${lineName}` : '',
    [intel.country, intel.city].filter(Boolean).join(' · '),
    [intel.asn, intel.org].filter(Boolean).join(' '),
  ]
    .filter(Boolean)
    .join('   |   ')
  ctx.fillStyle = '#cbd5e1'
  ctx.font = '14px "Segoe UI", "Microsoft YaHei", sans-serif'
  ctx.fillText(regionLine.slice(0, 74), 40, 130)

  // Divider
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.2)'
  ctx.beginPath()
  ctx.moveTo(40, 152)
  ctx.lineTo(width - 40, 152)
  ctx.stroke()

  // 5 check rows
  let y = 186
  for (const item of checks) {
    const dotColor =
      item.status === 'ok'
        ? '#10b981'
        : item.status === 'warn'
          ? '#f59e0b'
          : item.status === 'bad'
            ? '#ef4444'
            : '#94a3b8'
    ctx.fillStyle = 'rgba(255, 255, 255, 0.04)'
    ctx.fillRect(40, y - 22, width - 80, 38)

    ctx.fillStyle = dotColor
    ctx.beginPath()
    ctx.arc(60, y - 3, 6, 0, Math.PI * 2)
    ctx.fill()

    ctx.fillStyle = '#f1f5f9'
    ctx.font = 'bold 14px "Segoe UI", "Microsoft YaHei", sans-serif'
    ctx.fillText(item.label, 80, y + 2)

    ctx.fillStyle = '#cbd5e1'
    ctx.font = '13px "Segoe UI", "Microsoft YaHei", sans-serif'
    ctx.fillText(item.detail.slice(0, 56), 270, y + 2)
    y += 46
  }

  // Footer
  ctx.fillStyle = '#94a3b8'
  ctx.font = '12px "Segoe UI", "Microsoft YaHei", sans-serif'
  ctx.fillText(
    `Checked by AnchorIP V${appVersion} (anchor-ip.cc)  ·  ${intel.provider}  ·  ${intel.latencyMs}ms  ·  ${new Date().toLocaleString()}`,
    40,
    height - 32,
  )

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob)
      else reject(new Error('Failed to render PNG'))
    }, 'image/png')
  })
}

export const PurityScorecard = ({ intel, lineName }: PurityScorecardProps) => {
  const [exporting, setExporting] = useState(false)
  const badge = purityBadge(intel.purityGrade)
  const style = gradeStyle(intel.purityLetter)
  const checks = buildFiveChecks(intel)

  const downloadBlob = (blob: Blob) => {
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `anchor-ip-purity-${intel.purityLetter}-${Date.now()}.png`
    document.body.appendChild(link)
    link.click()
    link.remove()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  const handleCopyCard = async () => {
    setExporting(true)
    try {
      const blob = await renderScorecardBlob(intel, checks, lineName)
      if (
        typeof navigator !== 'undefined' &&
        navigator.clipboard &&
        'write' in navigator.clipboard &&
        typeof ClipboardItem !== 'undefined'
      ) {
        await navigator.clipboard.write([
          new ClipboardItem({ 'image/png': blob }),
        ])
        showNotice.success('已复制脱敏体检卡片图片到剪贴板，可直接粘贴分享！')
      } else {
        downloadBlob(blob)
        showNotice.success('已下载脱敏体检卡片 PNG 图片')
      }
    } catch {
      try {
        const blob = await renderScorecardBlob(intel, checks, lineName)
        downloadBlob(blob)
        showNotice.success('剪贴板写入图片受限，已改为下载脱敏体检图 PNG')
      } catch {
        showNotice.error('生成脱敏体检图失败')
      }
    } finally {
      setExporting(false)
    }
  }

  const handleDownloadCard = async () => {
    setExporting(true)
    try {
      const blob = await renderScorecardBlob(intel, checks, lineName)
      downloadBlob(blob)
      showNotice.success('已保存脱敏体检卡片 PNG 图片（已自动隐藏 IP 后两段）')
    } catch {
      showNotice.error('导出脱敏体检图失败')
    } finally {
      setExporting(false)
    }
  }

  return (
    <Box
      sx={(theme) => ({
        p: 1.75,
        borderRadius: 2.5,
        border: `1px solid ${theme.palette.divider}`,
        bgcolor: alpha(theme.palette.primary.main, 0.04),
      })}
    >
      <Stack spacing={1.5}>
        <Stack
          direction={{ xs: 'column', sm: 'row' }}
          spacing={1.5}
          sx={{
            alignItems: { xs: 'flex-start', sm: 'center' },
            justifyContent: 'space-between',
          }}
        >
          <Stack direction="row" spacing={1.5} sx={{ alignItems: 'center' }}>
            <Box
              sx={{
                width: 60,
                height: 60,
                borderRadius: '50%',
                bgcolor: style.bg,
                color: style.fg,
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
                boxShadow: 1,
              }}
            >
              <Typography variant="h6" sx={{ fontWeight: 800, lineHeight: 1 }}>
                {intel.purityLetter}
              </Typography>
              <Typography variant="caption" sx={{ fontWeight: 700, fontSize: 11 }}>
                {intel.purityScore}分
              </Typography>
            </Box>
            <Stack spacing={0.35}>
              <Stack
                direction="row"
                spacing={0.75}
                useFlexGap
                sx={{ alignItems: 'center', flexWrap: 'wrap' }}
              >
                <PublicRounded fontSize="small" color="primary" />
                <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>
                  住宅 IP 五项纯净度体检 · {style.title}
                </Typography>
                <Chip size="small" color={badge.color} label={badge.label} />
                {intel.isDualIsp && (
                  <Chip
                    size="small"
                    color="success"
                    icon={<VerifiedUserRounded fontSize="small" />}
                    label="双 ISP 真家宽"
                  />
                )}
              </Stack>
              <Typography variant="caption" color="text.secondary">
                {intel.confirmed ? '双源交叉一致' : '仅单一来源，未交叉确认'} ·{' '}
                {intel.provider} · {intel.latencyMs}ms
              </Typography>
            </Stack>
          </Stack>

          <Stack direction="row" spacing={0.75} useFlexGap sx={{ flexWrap: 'wrap' }}>
            <Button
              size="small"
              variant="outlined"
              disabled={exporting}
              startIcon={<ContentCopyRounded fontSize="small" />}
              onClick={() => void handleCopyCard()}
            >
              复制脱敏体检图
            </Button>
            <Button
              size="small"
              variant="text"
              disabled={exporting}
              startIcon={<DownloadRounded fontSize="small" />}
              onClick={() => void handleDownloadCard()}
            >
              保存 PNG
            </Button>
          </Stack>
        </Stack>

        <Stack direction="row" spacing={0.75} useFlexGap sx={{ flexWrap: 'wrap' }}>
          <Chip size="small" variant="outlined" label={`出口 IP：${intel.exitIp}`} />
          {(intel.country || intel.city) && (
            <Chip
              size="small"
              variant="outlined"
              label={`归属地：${[intel.country, intel.city].filter(Boolean).join(' · ')}`}
            />
          )}
          {(intel.asn || intel.org) && (
            <Chip
              size="small"
              variant="outlined"
              label={`ISP：${[intel.asn, intel.org].filter(Boolean).join(' ')}`}
            />
          )}
          {intel.timezone && (
            <Chip
              size="small"
              icon={<ScheduleRounded />}
              color={intel.timezoneMismatch ? 'warning' : 'success'}
              variant="outlined"
              label={`出口时区：${intel.timezone}（本机 UTC${intel.localTimezoneOffset}）`}
            />
          )}
        </Stack>

        <Grid container spacing={1}>
          {checks.map((item) => (
            <Grid key={item.label} size={{ xs: 12, sm: 6, md: 4 }}>
              <Box
                sx={(theme) => ({
                  px: 1.25,
                  py: 0.9,
                  borderRadius: 1.5,
                  border: `1px solid ${theme.palette.divider}`,
                  bgcolor: alpha(
                    item.status === 'ok'
                      ? theme.palette.success.main
                      : item.status === 'bad'
                        ? theme.palette.error.main
                        : item.status === 'warn'
                          ? theme.palette.warning.main
                          : theme.palette.text.secondary,
                    0.05,
                  ),
                })}
              >
                <Stack direction="row" spacing={0.75} sx={{ alignItems: 'center' }}>
                  {item.status === 'ok' ? (
                    <CheckCircleOutlineRounded fontSize="small" color="success" />
                  ) : item.status === 'bad' ? (
                    <ErrorOutlineRounded fontSize="small" color="error" />
                  ) : (
                    <WarningAmberRounded
                      fontSize="small"
                      color={item.status === 'warn' ? 'warning' : 'action'}
                    />
                  )}
                  <Box sx={{ minWidth: 0 }}>
                    <Typography variant="caption" sx={{ fontWeight: 700, display: 'block' }}>
                      {item.label}
                    </Typography>
                    <Typography
                      variant="caption"
                      color="text.secondary"
                      sx={{ display: 'block', lineHeight: 1.35 }}
                    >
                      {item.detail}
                    </Typography>
                  </Box>
                </Stack>
              </Box>
            </Grid>
          ))}
        </Grid>

        {intel.timezoneMismatch && (
          <Alert
            severity="warning"
            icon={<ScheduleRounded fontSize="small" />}
            sx={{ py: 0.25, borderRadius: 1.5 }}
          >
            <strong>环境风控提醒（时区不一致）：</strong>
            你的系统时区（UTC{intel.localTimezoneOffset}）与住宅出口时区（
            {intel.timezone}
            ）不一致。运营 TikTok / X / Instagram
            等重风控账号时，建议在指纹浏览器中将时区与语言同步为出口所在地区。
          </Alert>
        )}

        <Stack
          direction="row"
          spacing={0.75}
          sx={{ alignItems: 'center', color: 'text.secondary' }}
        >
          <ShieldOutlined fontSize="small" />
          <Typography variant="caption">
            评分基于 ipapi.is 实时特征与双源校验计算；导出的分享图已自动隐藏 IP 后两段以保护隐私。
          </Typography>
        </Stack>
      </Stack>
    </Box>
  )
}

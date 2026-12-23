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

import { bi, useBi } from '@/services/anchor-i18n'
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

const riskFlagsMissing = (intel: ExitIpIntelligence): boolean =>
  intel.isDatacenter == null &&
  intel.isProxy == null &&
  intel.isVpn == null &&
  intel.isTor == null &&
  intel.isAbuser == null

const gradeStyle = (
  letter: string,
  intel?: ExitIpIntelligence,
): { bg: string; fg: string; title: string; color: 'success' | 'info' | 'warning' | 'error' } => {
  if (intel && intel.purityGrade === 'unknown' && riskFlagsMissing(intel)) {
    return {
      bg: '#64748b',
      fg: '#ffffff',
      title: bi(
        '基础核验完成（上游未返回风控特征）',
        'Basic Check Done (Risk Flags Unavailable)',
      ),
      color: 'info',
    }
  }
  switch (letter) {
    case 'A+':
      return {
        bg: '#059669',
        fg: '#ffffff',
        title: bi('顶级双 ISP / 纯净家宽', 'Top Dual-ISP / Clean Residential'),
        color: 'success',
      }
    case 'A':
      return {
        bg: '#10b981',
        fg: '#ffffff',
        title: bi('纯净住宅出口', 'Clean Residential Exit'),
        color: 'success',
      }
    case 'B':
      return {
        bg: '#0284c7',
        fg: '#ffffff',
        title: bi('基本可用（略有风险信号）', 'Usable (Minor Risk Signals)'),
        color: 'info',
      }
    case 'C':
      return {
        bg: '#d97706',
        fg: '#ffffff',
        title: bi('风险较高（建议更换 IP）', 'Elevated Risk (Consider Swapping IP)'),
        color: 'warning',
      }
    default:
      return {
        bg: '#dc2626',
        fg: '#ffffff',
        title: bi('机房 / 高危风险出口', 'Datacenter / High-Risk Exit'),
        color: 'error',
      }
  }
}

const purityBadge = (
  grade: PurityGrade,
): { label: string; color: 'success' | 'warning' | 'error' | 'default' } => {
  switch (grade) {
    case 'residentialClean':
      return { label: bi('住宅 ISP 属性', 'Residential ISP'), color: 'success' }
    case 'datacenterWarning':
      return { label: bi('机房 / 高风控告警', 'Datacenter / High Risk'), color: 'error' }
    case 'mismatch':
      return { label: bi('出口 IP 与配置不一致', 'Exit IP Mismatch'), color: 'warning' }
    default:
      return { label: bi('未知属性', 'Unknown'), color: 'default' }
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
      ? {
          label: bi('1. 住宅 ASN 属性', '1. Residential ASN'),
          status: 'bad',
          detail: bi('识别为机房 / Hosting 段', 'Detected as Datacenter / Hosting'),
        }
      : intel.isDualIsp === true
        ? {
            label: bi('1. 住宅 ASN 属性', '1. Residential ASN'),
            status: 'ok',
            detail: bi('双 ISP 真住宅家宽', 'Dual-ISP Residential'),
          }
        : intel.isDatacenter === false
          ? {
              label: bi('1. 住宅 ASN 属性', '1. Residential ASN'),
              status: 'ok',
              detail:
                [intel.asnType, intel.companyType].filter(Boolean).join(' / ') ||
                bi('非机房 ISP', 'Non-datacenter ISP'),
            }
          : {
              label: bi('1. 住宅 ASN 属性', '1. Residential ASN'),
              status: 'unknown',
              detail: bi('上游未返回 ASN 类型', 'ASN type unavailable'),
            }

  const proxyVpnItem: CheckItem =
    intel.isProxy === true || intel.isVpn === true
      ? {
          label: bi('2. 代理 / VPN 标记', '2. Proxy / VPN Flags'),
          status: 'bad',
          detail: [
            intel.isProxy ? bi('已标 Proxy', 'Flagged Proxy') : '',
            intel.isVpn ? bi('已标 VPN', 'Flagged VPN') : '',
          ]
            .filter(Boolean)
            .join(' · '),
        }
      : intel.isProxy === false && intel.isVpn === false
        ? {
            label: bi('2. 代理 / VPN 标记', '2. Proxy / VPN Flags'),
            status: 'ok',
            detail: bi('无公开 Proxy / VPN 标记', 'No public Proxy / VPN flags'),
          }
        : {
            label: bi('2. 代理 / VPN 标记', '2. Proxy / VPN Flags'),
            status: 'unknown',
            detail: bi('部分字段未返回', 'Some fields unavailable'),
          }

  const abuseItem: CheckItem =
    intel.isTor === true || intel.isAbuser === true
      ? {
          label: bi('3. 滥用 / Tor 黑名单', '3. Abuse / Tor Lists'),
          status: 'bad',
          detail: [
            intel.isTor ? bi('Tor 出口', 'Tor exit') : '',
            intel.isAbuser ? bi('滥用黑名单', 'Abuse list') : '',
          ]
            .filter(Boolean)
            .join(' · '),
        }
      : intel.isTor === false && intel.isAbuser === false
        ? {
            label: bi('3. 滥用 / Tor 黑名单', '3. Abuse / Tor Lists'),
            status: 'ok',
            detail: bi('未命中 Tor / 滥用库', 'Not on Tor / abuse lists'),
          }
        : {
            label: bi('3. 滥用 / Tor 黑名单', '3. Abuse / Tor Lists'),
            status: 'unknown',
            detail: bi('部分字段未返回', 'Some fields unavailable'),
          }

  const witnessItem: CheckItem =
    intel.confirmed && intel.purityGrade !== 'mismatch'
      ? {
          label: bi('4. 双源交叉一致', '4. Dual-Source Check'),
          status: 'ok',
          detail: intel.ipMatched
            ? bi('双源核实且与代理 IP 一致', 'Dual-source matches proxy IP')
            : bi('双源交叉核实出口 IP 一致', 'Dual-source exit IP consistent'),
        }
      : intel.confirmed
        ? {
            label: bi('4. 双源交叉一致', '4. Dual-Source Check'),
            status: 'warn',
            detail: bi(
              '双源一致（出口与配置不同）',
              'Dual-source consistent (differs from proxy host)',
            ),
          }
        : {
            label: bi('4. 双源交叉一致', '4. Dual-Source Check'),
            status: 'warn',
            detail: bi(
              '仅单一来源返回，未交叉确认',
              'Single source only; not cross-verified',
            ),
          }

  const tzItem: CheckItem = !intel.timezone
    ? {
        label: bi('5. 时区环境一致', '5. Timezone Alignment'),
        status: 'unknown',
        detail: bi('未返回出口时区', 'Exit timezone unavailable'),
      }
    : intel.timezoneMismatch
      ? {
          label: bi('5. 时区环境一致', '5. Timezone Alignment'),
          status: 'warn',
          detail: bi(
            `${intel.timezone}（与本机 UTC${intel.localTimezoneOffset} 不一致）`,
            `${intel.timezone} (differs from local UTC${intel.localTimezoneOffset})`,
          ),
        }
      : {
          label: bi('5. 时区环境一致', '5. Timezone Alignment'),
          status: 'ok',
          detail: bi(
            `${intel.timezone}（与本机一致）`,
            `${intel.timezone} (matches local)`,
          ),
        }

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
  ctx.fillText(
    bi(
      'ANCHORIP · 住宅 IP 五项纯净度体检报告',
      'ANCHORIP · 5-Point Residential IP Purity Report',
    ),
    40,
    56,
  )

  const style = gradeStyle(intel.purityLetter, intel)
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
    lineName ? bi(`专线：${lineName}`, `Line: ${lineName}`) : '',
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
  const biLocal = useBi()
  const [exporting, setExporting] = useState(false)
  const badge = purityBadge(intel.purityGrade)
  const style = gradeStyle(intel.purityLetter, intel)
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
        showNotice.success(
          biLocal(
            '已复制脱敏体检卡片图片到剪贴板，可直接粘贴分享！',
            'Copied sanitized purity scorecard image to clipboard',
          ),
        )
      } else {
        downloadBlob(blob)
        showNotice.success(
          biLocal(
            '已下载脱敏体检卡片 PNG 图片',
            'Downloaded sanitized purity scorecard PNG',
          ),
        )
      }
    } catch {
      try {
        const blob = await renderScorecardBlob(intel, checks, lineName)
        downloadBlob(blob)
        showNotice.success(
          biLocal(
            '剪贴板写入图片受限，已改为下载脱敏体检图 PNG',
            'Clipboard image write restricted; downloaded PNG instead',
          ),
        )
      } catch {
        showNotice.error(
          biLocal('生成脱敏体检图失败', 'Failed to render purity scorecard'),
        )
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
      showNotice.success(
        biLocal(
          '已保存脱敏体检卡片 PNG 图片（已自动隐藏 IP 后两段）',
          'Saved sanitized scorecard PNG (last two IP octets masked)',
        ),
      )
    } catch {
      showNotice.error(
        biLocal('导出脱敏体检图失败', 'Failed to export scorecard PNG'),
      )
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
                {biLocal(`${intel.purityScore}分`, `${intel.purityScore}pt`)}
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
                  {biLocal(
                    `住宅 IP 五项纯净度体检 · ${style.title}`,
                    `5-Point IP Purity Check · ${style.title}`,
                  )}
                </Typography>
                <Chip size="small" color={badge.color} label={badge.label} />
                {intel.isDualIsp && (
                  <Chip
                    size="small"
                    color="success"
                    icon={<VerifiedUserRounded fontSize="small" />}
                    label={biLocal('双 ISP 真家宽', 'Dual-ISP Residential')}
                  />
                )}
              </Stack>
              <Typography variant="caption" color="text.secondary">
                {intel.confirmed
                  ? biLocal('双源交叉一致', 'Dual-source verified')
                  : biLocal('仅单一来源，未交叉确认', 'Single source only')} ·{' '}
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
              {biLocal('复制脱敏体检图', 'Copy Redacted Card')}
            </Button>
            <Button
              size="small"
              variant="text"
              disabled={exporting}
              startIcon={<DownloadRounded fontSize="small" />}
              onClick={() => void handleDownloadCard()}
            >
              {biLocal('保存 PNG', 'Save PNG')}
            </Button>
          </Stack>
        </Stack>

        <Stack direction="row" spacing={0.75} useFlexGap sx={{ flexWrap: 'wrap' }}>
          <Chip
            size="small"
            variant="outlined"
            label={biLocal(`出口 IP：${intel.exitIp}`, `Exit IP: ${intel.exitIp}`)}
          />
          {(intel.country || intel.city) && (
            <Chip
              size="small"
              variant="outlined"
              label={biLocal(
                `归属地：${[intel.country, intel.city].filter(Boolean).join(' · ')}`,
                `Location: ${[intel.country, intel.city].filter(Boolean).join(' · ')}`,
              )}
            />
          )}
          {(intel.asn || intel.org) && (
            <Chip
              size="small"
              variant="outlined"
              label={`ISP: ${[intel.asn, intel.org].filter(Boolean).join(' ')}`}
            />
          )}
          {intel.timezone && (
            <Chip
              size="small"
              icon={<ScheduleRounded />}
              color={intel.timezoneMismatch ? 'warning' : 'success'}
              variant="outlined"
              label={biLocal(
                `出口时区：${intel.timezone}（本机 UTC${intel.localTimezoneOffset}）`,
                `Exit TZ: ${intel.timezone} (Local UTC${intel.localTimezoneOffset})`,
              )}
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
            <strong>
              {biLocal(
                '环境风控提醒（时区不一致）：',
                'Environment risk alert (Timezone mismatch): ',
              )}
            </strong>
            {biLocal(
              `你的系统时区（UTC${intel.localTimezoneOffset}）与住宅出口时区（${intel.timezone}）不一致。运营 TikTok / X / Instagram 等重风控账号时，建议在指纹浏览器中将时区与语言同步为出口所在地区。`,
              `Your system timezone (UTC${intel.localTimezoneOffset}) differs from the residential exit timezone (${intel.timezone}). For strict accounts such as TikTok, X, or Instagram, align your browser profile timezone and language with the exit region.`,
            )}
          </Alert>
        )}

        <Stack
          direction="row"
          spacing={0.75}
          sx={{ alignItems: 'center', color: 'text.secondary' }}
        >
          <ShieldOutlined fontSize="small" />
          <Typography variant="caption">
            {biLocal(
              '评分基于 ipapi.is 实时特征与双源校验计算；导出的分享图已自动隐藏 IP 后两段以保护隐私。',
              'Score is computed from live ipapi.is signals and dual-source checks. Exported share cards automatically mask the last two IP octets.',
            )}
          </Typography>
        </Stack>
      </Stack>
    </Box>
  )
}

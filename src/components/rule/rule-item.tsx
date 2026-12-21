import { styled, Box, Typography } from '@mui/material'
import { Rule } from 'tauri-plugin-mihomo-api'

const Item = styled(Box)(({ theme }) => ({
  display: 'flex',
  alignItems: 'center',
  gap: 12,
  padding: '8px 16px',
  color: theme.palette.text.primary,
  transition: 'background-color .12s',
  '&:hover': {
    backgroundColor: 'var(--v2-surface-subtle, var(--background-color))',
  },
}))

interface Props {
  value: Rule
  lineNo: number
}

const targetBadgeClass = (proxy: string) => {
  if (proxy === 'REJECT' || proxy === 'REJECT-DROP') return 'v2-badge v2-badge-rose'
  if (proxy === 'DIRECT') return 'v2-badge v2-badge-amber'
  if (proxy === '固定住宅IP' || proxy.startsWith('固定IP·'))
    return 'v2-badge v2-badge-emerald'
  return 'v2-badge v2-badge-cobalt'
}

const RuleItem = (props: Props) => {
  const { value, lineNo } = props
  const ruleType =
    typeof value.type === 'string' ? value.type : value.type.Unknown

  return (
    <Item sx={{ borderBottom: '1px solid var(--v2-border, var(--divider-color))' }}>
      <Typography
        color="text.secondary"
        variant="caption"
        sx={{
          minWidth: 36,
          textAlign: 'right',
          fontFamily: 'Consolas, monospace',
          fontVariantNumeric: 'tabular-nums',
        }}
      >
        {lineNo}
      </Typography>

      <Box sx={{ flex: 1, minWidth: 0, userSelect: 'text' }}>
        <Typography
          variant="body2"
          color="text.primary"
          noWrap
          title={value.payload || '-'}
          sx={{
            fontFamily: 'Consolas, ui-monospace, monospace',
            fontWeight: 600,
          }}
        >
          {value.payload || '-'}
        </Typography>
      </Box>

      <Typography
        component="span"
        variant="caption"
        color="text.secondary"
        sx={{
          px: 0.9,
          py: 0.25,
          borderRadius: 1,
          bgcolor: 'var(--v2-surface-subtle, var(--background-color))',
          border: '1px solid var(--v2-border, var(--divider-color))',
          fontFamily: 'Consolas, monospace',
          fontSize: 11,
          whiteSpace: 'nowrap',
        }}
      >
        {ruleType}
      </Typography>

      <span className={targetBadgeClass(value.proxy)}>{value.proxy}</span>
    </Item>
  )
}

export default RuleItem

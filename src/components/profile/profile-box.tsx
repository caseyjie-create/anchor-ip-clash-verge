import { Box, styled } from '@mui/material'

export const ProfileBox = styled(Box)(({ 'aria-selected': selected }) => ({
  position: 'relative',
  display: 'block',
  cursor: 'pointer',
  width: '100%',
  textAlign: 'left',
  padding: '12px 16px',
  boxSizing: 'border-box',
  backgroundColor: selected ? 'var(--sky)' : 'var(--panel)',
  border: '1px solid',
  borderColor: selected ? 'var(--primary-main)' : 'var(--divider-color)',
  borderRadius: '12px',
  color: 'var(--subtle)',
  '&:hover': { borderColor: 'var(--primary-main)' },
  '& h2': { color: selected ? 'var(--primary-main)' : 'var(--ink)' },
}))

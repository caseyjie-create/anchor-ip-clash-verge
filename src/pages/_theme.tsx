import getSystem from '@/utils/get-system'
const OS = getSystem()

// default theme setting
export const defaultTheme = {
  primary_color: '#2457CB',
  secondary_color: '#536784',
  primary_text: '#142540',
  secondary_text: '#586D88',
  info_color: '#2457CB',
  error_color: '#FF3B30',
  warning_color: '#B05906',
  success_color: '#06943D',
  background_color: '#F1F5FA',
  font_family: `"Segoe UI Variable", -apple-system, BlinkMacSystemFont,"Microsoft YaHei UI", "Microsoft YaHei", Roboto, "Helvetica Neue", Arial, sans-serif, "Apple Color Emoji"${
    OS === 'windows' ? ', twemoji mozilla' : ''
  }`,
}

// dark mode
export const defaultDarkTheme = {
  ...defaultTheme,
  primary_color: '#89B8FF',
  secondary_color: '#B2C7EA',
  primary_text: '#FFFFFF',
  background_color: '#121B28',
  secondary_text: '#A8B9D0',
  info_color: '#89B8FF',
  error_color: '#FF453A',
  warning_color: '#ECA350',
  success_color: '#30D158',
}

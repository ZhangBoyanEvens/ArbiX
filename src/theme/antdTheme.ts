import type { ThemeConfig } from 'antd'
import { theme } from 'antd'

/** Dark tokens aligned with src/styles/tokens.css */
export const appTheme: ThemeConfig = {
  algorithm: theme.darkAlgorithm,
  token: {
    colorPrimary: '#5b8def',
    colorSuccess: '#6bcf7f',
    colorError: '#e57373',
    borderRadius: 8,
    fontFamily:
      'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
    colorBgBase: '#000000',
    colorBgContainer: '#121212',
    colorBgElevated: '#1c1c1e',
    colorBorder: '#2e2e32',
    colorText: '#e4e4e7',
    colorTextSecondary: '#a1a1aa',
    controlHeight: 40,
    fontSize: 14,
    fontSizeHeading3: 20,
    fontWeightStrong: 600,
  },
  components: {
    Layout: {
      siderBg: '#121212',
      headerBg: '#121212',
      bodyBg: '#000000',
      headerHeight: 64,
      headerPadding: '0 24px',
    },
    Menu: {
      itemBg: 'transparent',
      subMenuItemBg: 'transparent',
      groupTitleColor: '#71717a',
      groupTitleFontSize: 11,
      groupTitleLineHeight: 1.2,
      itemColor: '#a1a1aa',
      itemHoverColor: '#e4e4e7',
      itemHoverBg: '#181818',
      itemSelectedColor: '#fafafa',
      itemSelectedBg: '#1c1c1e',
      itemActiveBg: '#161616',
      itemHeight: 44,
      iconSize: 18,
      fontSize: 14,
      fontWeightStrong: 500,
      itemBorderRadius: 8,
      itemMarginInline: 12,
      itemMarginBlock: 2,
      activeBarWidth: 2,
      activeBarBorderWidth: 0,
      colorPrimaryBorder: '#3f3f46',
    },
    Typography: {
      titleMarginBottom: 0,
      titleMarginTop: 0,
    },
    Table: {
      headerBg: '#1c1c1e',
    },
    Button: {
      defaultBg: '#1c1c1e',
      defaultBorderColor: '#2e2e32',
      defaultColor: '#e4e4e7',
    },
    Dropdown: {
      colorBgElevated: '#1c1c1e',
    },
  },
}

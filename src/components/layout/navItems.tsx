import {
  BarChartOutlined,
  ClockCircleOutlined,
  HomeOutlined,
  SettingOutlined,
  TableOutlined,
  UnorderedListOutlined,
} from '@ant-design/icons'
import type { MenuProps } from 'antd'
import type { NavId } from '../../lib/types'

export type NavItemDef = {
  key: NavId
  label: string
  icon: React.ReactNode
}

const NAV_ITEMS: NavItemDef[] = [
  { key: 'home', label: 'Overview', icon: <HomeOutlined /> },
  { key: 'tasks', label: 'Tasks', icon: <UnorderedListOutlined /> },
  { key: 'results', label: 'Results', icon: <TableOutlined /> },
  { key: 'history', label: 'History', icon: <ClockCircleOutlined /> },
  { key: 'analytics', label: 'Analytics', icon: <BarChartOutlined /> },
  { key: 'settings', label: 'Settings', icon: <SettingOutlined /> },
]

export const NAV_GROUPS: { key: string; label: string; items: NavId[] }[] = [
  {
    key: 'workspace',
    label: 'Workspace',
    items: ['home', 'tasks', 'results', 'history', 'analytics'],
  },
  {
    key: 'system',
    label: 'System',
    items: ['settings'],
  },
]

export const PAGE_TITLES: Record<NavId, string> = {
  home: 'Overview',
  tasks: 'Tasks',
  results: 'Results',
  history: 'Task history',
  analytics: 'Analytics',
  settings: 'Settings',
}

const navByKey = Object.fromEntries(NAV_ITEMS.map((item) => [item.key, item])) as Record<
  NavId,
  NavItemDef
>

export function navItemFor(id: NavId) {
  return navByKey[id]
}

export function buildNavMenuItems(): MenuProps['items'] {
  return NAV_GROUPS.map((group) => ({
    key: group.key,
    type: 'group' as const,
    label: group.label,
    children: group.items.map((id) => {
      const item = navByKey[id]
      return {
        key: item.key,
        icon: item.icon,
        label: item.label,
      }
    }),
  }))
}

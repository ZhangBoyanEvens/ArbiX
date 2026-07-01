import { InfoCircleOutlined, MenuFoldOutlined, MenuUnfoldOutlined } from '@ant-design/icons'
import { Button, Layout, Menu, Tooltip } from 'antd'
import { useMemo, useState } from 'react'
import type { NavId } from '../../lib/types'
import { buildNavMenuItems } from './navItems'

const { Sider } = Layout

const DATA_DISCLAIMER =
  'Listing data is fetched from third-party public pages on demand only (no automatic crawling). ' +
  'ArbiX is not affiliated with or endorsed by Carousell. ' +
  'You are responsible for complying with platform terms and applicable law. ' +
  'This notice is not legal advice.'

type AppSiderProps = {
  active: NavId
  onNavigate: (id: NavId) => void
}

export function AppSider({ active, onNavigate }: AppSiderProps) {
  const [collapsed, setCollapsed] = useState(false)
  const menuItems = useMemo(() => buildNavMenuItems(), [])

  return (
    <Sider
      width={252}
      collapsedWidth={72}
      collapsible
      collapsed={collapsed}
      onCollapse={setCollapsed}
      trigger={null}
      breakpoint="lg"
      className="app-sider"
    >
      <div className="app-sider__brand" aria-label="ArbiX">
        <img
          src="/arbix-logo.png"
          alt=""
          aria-hidden
          className="app-sider__brand-mark"
        />
        {!collapsed ? <span className="app-sider__brand-name">ArbiX</span> : null}
      </div>

      <nav className="app-sider__nav" aria-label="Primary">
        <Menu
          mode="inline"
          selectedKeys={[active]}
          items={menuItems}
          inlineCollapsed={collapsed}
          onClick={({ key }) => onNavigate(key as NavId)}
        />
      </nav>

      <div className="app-sider__footer">
        <Tooltip
          title={DATA_DISCLAIMER}
          placement={collapsed ? 'right' : 'top'}
        >
          <span
            className="app-sider__disclaimer"
            role="note"
            aria-label={DATA_DISCLAIMER}
          >
            <InfoCircleOutlined aria-hidden />
            {!collapsed ? (
              <span className="app-sider__disclaimer-text">
                Third-party data · On-demand only
              </span>
            ) : null}
          </span>
        </Tooltip>
        <Button
          type="text"
          className="app-sider__collapse"
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          icon={collapsed ? <MenuUnfoldOutlined /> : <MenuFoldOutlined />}
          onClick={() => setCollapsed((value) => !value)}
        />
      </div>
    </Sider>
  )
}

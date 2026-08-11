import { Layout, Space, Typography } from 'antd'
import type { ReactNode } from 'react'
import type { NavId } from '../../lib/types'
import { AppAccountSlot } from './AppAccountSlot'
import { CurrencySelect } from './CurrencySelect'
import { AppSider } from './AppSider'
import { PAGE_TITLES, navItemFor } from './navItems'

const { Header, Content } = Layout

type AppLayoutProps = {
  active: NavId
  onNavigate: (id: NavId) => void
  children: ReactNode
}

export function AppLayout({ active, onNavigate, children }: AppLayoutProps) {
  const currentNav = navItemFor(active)
  const pageTitle = PAGE_TITLES[active]

  return (
    <Layout className="app-layout">
      <AppSider active={active} onNavigate={onNavigate} />

      <Layout className="app-layout__inner">
        <Header className="app-layout__header">
          <div className="app-layout__header-main">
            <Space align="center" size={12} className="app-layout__title-row">
              {currentNav?.icon ? (
                <span className="app-layout__page-icon" aria-hidden>
                  {currentNav.icon}
                </span>
              ) : null}
              <div className="app-layout__header-trail">
                <button
                  type="button"
                  className="app-layout__breadcrumb-link"
                  onClick={() => onNavigate('home')}
                >
                  ArbiX
                </button>
                <span className="app-layout__breadcrumb-sep">/</span>
                <Typography.Title level={3} className="app-layout__page-title">
                  {pageTitle}
                </Typography.Title>
              </div>
            </Space>
          </div>
          <div className="app-layout__account">
            <CurrencySelect />
            <AppAccountSlot />
          </div>
        </Header>
        <Content className="app-layout__content">
          <div className="app-page">{children}</div>
        </Content>
      </Layout>
    </Layout>
  )
}

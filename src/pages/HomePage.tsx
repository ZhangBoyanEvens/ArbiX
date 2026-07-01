import {
  ApiOutlined,
  DatabaseOutlined,
  ReloadOutlined,
  RobotOutlined,
  SafetyCertificateOutlined,
  UnorderedListOutlined,
} from '@ant-design/icons'
import { Alert, Button, Card, Col, Row, Space, Tag, Typography } from 'antd'
import { useCallback, useEffect, useState } from 'react'
import { useAppAuth } from '../auth'
import {
  fetchClerkStatus,
  fetchDatabaseStatus,
  fetchDeepseekStatus,
  fetchHealth,
  fetchTasks,
} from '../lib/api'
import { useApi } from '../hooks/useApi'

type CheckRow = {
  key: string
  label: string
  icon: React.ReactNode
  status: 'loading' | 'ok' | 'warn' | 'error'
  detail: string
}

export function HomePage() {
  const { isLoaded, isSignedIn } = useAppAuth()
  const { getAuthHeaders } = useApi()
  const [checks, setChecks] = useState<CheckRow[]>([])
  const [loading, setLoading] = useState(false)

  const runChecks = useCallback(async () => {
    setLoading(true)
    const rows: CheckRow[] = []

    try {
      const health = await fetchHealth()
      rows.push({
        key: 'health',
        label: 'API health',
        icon: <ApiOutlined />,
        status: health.ok ? 'ok' : 'error',
        detail: health.ok ? 'Backend reachable' : 'Health check failed',
      })
    } catch {
      rows.push({
        key: 'health',
        label: 'API health',
        icon: <ApiOutlined />,
        status: 'error',
        detail: 'Cannot reach /health — is the API running on :8080?',
      })
    }

    try {
      const db = await fetchDatabaseStatus()
      rows.push({
        key: 'db',
        label: 'Database',
        icon: <DatabaseOutlined />,
        status: db.reachable ? 'ok' : db.configured ? 'warn' : 'warn',
        detail: db.reachable
          ? 'Postgres connected'
          : db.configured
            ? 'DATABASE_URL set but not reachable'
            : 'DATABASE_URL not configured',
      })
    } catch {
      rows.push({
        key: 'db',
        label: 'Database',
        icon: <DatabaseOutlined />,
        status: 'error',
        detail: 'Database status request failed',
      })
    }

    try {
      const clerk = await fetchClerkStatus()
      rows.push({
        key: 'clerk',
        label: 'Clerk auth',
        icon: <SafetyCertificateOutlined />,
        status: clerk.configured ? 'ok' : 'warn',
        detail: clerk.configured
          ? `Issuer ${clerk.issuer ?? 'configured'}`
          : 'Clerk JWT not configured on backend',
      })
    } catch {
      rows.push({
        key: 'clerk',
        label: 'Clerk auth',
        icon: <SafetyCertificateOutlined />,
        status: 'error',
        detail: 'Clerk status request failed',
      })
    }

    try {
      const deepseek = await fetchDeepseekStatus()
      rows.push({
        key: 'deepseek',
        label: 'DeepSeek',
        icon: <RobotOutlined />,
        status: deepseek.configured ? 'ok' : 'warn',
        detail: deepseek.configured
          ? `Model ${deepseek.default_model ?? 'configured'}`
          : 'DEEPSEEK_API_KEY not set',
      })
    } catch {
      rows.push({
        key: 'deepseek',
        label: 'DeepSeek',
        icon: <RobotOutlined />,
        status: 'error',
        detail: 'DeepSeek status request failed',
      })
    }

    if (isLoaded && isSignedIn) {
      try {
        const authHeaders = await getAuthHeaders()
        const { tasks } = await fetchTasks(authHeaders, getAuthHeaders)
        rows.push({
          key: 'tasks',
          label: 'Tasks API',
          icon: <UnorderedListOutlined />,
          status: 'ok',
          detail: `${tasks.length} task(s) loaded with your session`,
        })
      } catch (err) {
        rows.push({
          key: 'tasks',
          label: 'Tasks API',
          icon: <UnorderedListOutlined />,
          status: 'error',
          detail:
            err instanceof Error ? err.message : 'Authenticated tasks request failed',
        })
      }
    } else {
      rows.push({
        key: 'tasks',
        label: 'Tasks API',
        icon: <UnorderedListOutlined />,
        status: 'warn',
        detail: 'Sign in to verify /tasks with Clerk JWT',
      })
    }

    setChecks(rows)
    setLoading(false)
  }, [getAuthHeaders, isLoaded, isSignedIn])

  useEffect(() => {
    void runChecks()
  }, [runChecks])

  const statusColor = (status: CheckRow['status']) => {
    if (status === 'ok') return 'success'
    if (status === 'warn') return 'warning'
    if (status === 'error') return 'error'
    return 'processing'
  }

  return (
    <Space direction="vertical" size="large" style={{ width: '100%' }}>
      <div className="page-intro">
        <Typography.Title level={3}>System overview</Typography.Title>
        <Typography.Paragraph type="secondary">
          Connection checks against the FastAPI backend. Run after starting{' '}
          <code>npm run dev:api</code>.
        </Typography.Paragraph>
      </div>

      <Button
        type="primary"
        icon={<ReloadOutlined />}
        loading={loading}
        onClick={() => void runChecks()}
      >
        Re-run checks
      </Button>

      <Row gutter={[16, 16]}>
        {checks.map((row) => (
          <Col xs={24} sm={12} lg={8} key={row.key}>
            <Card size="small" className="status-card">
              <Space align="start">
                <span className="status-card__icon">{row.icon}</span>
                <div>
                  <Space>
                    <Typography.Text strong>{row.label}</Typography.Text>
                    <Tag color={statusColor(row.status)}>
                      {row.status.toUpperCase()}
                    </Tag>
                  </Space>
                  <Typography.Paragraph
                    type="secondary"
                    className="status-card__detail"
                  >
                    {row.detail}
                  </Typography.Paragraph>
                </div>
              </Space>
            </Card>
          </Col>
        ))}
      </Row>

      {!isSignedIn ? (
        <Alert
          type="info"
          showIcon
          message="Sign in to sync Neon user profile and load persisted tasks."
        />
      ) : null}
    </Space>
  )
}

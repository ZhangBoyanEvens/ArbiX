import { ReloadOutlined } from '@ant-design/icons'
import { Alert, Button, Descriptions, Space, Tag, Typography } from 'antd'
import { useCallback, useEffect, useState } from 'react'
import { useAppAuth } from '../auth'
import {
  fetchClerkStatus,
  fetchDatabaseStatus,
  fetchDeepseekStatus,
} from '../lib/api'
import type { IntegrationStatus } from '../lib/types'

export function SettingsPage() {
  const { isSignedIn, user } = useAppAuth()
  const [clerk, setClerk] = useState<IntegrationStatus | null>(null)
  const [db, setDb] = useState<IntegrationStatus | null>(null)
  const [deepseek, setDeepseek] = useState<IntegrationStatus | null>(null)
  const [loading, setLoading] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const [c, d, ds] = await Promise.all([
        fetchClerkStatus(),
        fetchDatabaseStatus(),
        fetchDeepseekStatus(),
      ])
      setClerk(c)
      setDb(d)
      setDeepseek(ds)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  return (
    <Space direction="vertical" size="large" style={{ width: '100%' }}>
      <Button icon={<ReloadOutlined />} loading={loading} onClick={() => void load()}>
        Refresh integration status
      </Button>

      <Descriptions bordered column={1} size="small" title="Account">
        <Descriptions.Item label="Signed in">
          {isSignedIn ? <Tag color="success">Yes</Tag> : <Tag>No</Tag>}
        </Descriptions.Item>
        <Descriptions.Item label="Clerk user">
          {user?.email ?? '—'}
        </Descriptions.Item>
        <Descriptions.Item label="Neon profile">
          {user?.username ?? (user?.dbId != null ? `#${user.dbId}` : '—')}
        </Descriptions.Item>
      </Descriptions>

      <Descriptions bordered column={1} size="small" title="Backend integrations">
        <Descriptions.Item label="Clerk JWT">
          {clerk?.configured ? (
            <Tag color="success">Configured</Tag>
          ) : (
            <Tag color="warning">Not configured</Tag>
          )}
          {clerk?.issuer ? (
            <Typography.Text type="secondary"> {clerk.issuer}</Typography.Text>
          ) : null}
        </Descriptions.Item>
        <Descriptions.Item label="Database">
          {db?.reachable ? (
            <Tag color="success">Reachable</Tag>
          ) : db?.configured ? (
            <Tag color="warning">Configured, unreachable</Tag>
          ) : (
            <Tag>Not configured</Tag>
          )}
        </Descriptions.Item>
        <Descriptions.Item label="DeepSeek">
          {deepseek?.configured ? (
            <Tag color="success">{deepseek.default_model ?? 'Ready'}</Tag>
          ) : (
            <Tag color="warning">API key missing</Tag>
          )}
        </Descriptions.Item>
      </Descriptions>

      <Alert
        type="info"
        showIcon
        message="Environment"
        description="Set VITE_CLERK_PUBLISHABLE_KEY in .env.local and DATABASE_URL / DEEPSEEK_API_KEY in backend .env."
      />
    </Space>
  )
}

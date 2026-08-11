import { DatabaseOutlined, ReloadOutlined } from '@ant-design/icons'
import {
  Alert,
  Button,
  Card,
  Col,
  Row,
  Space,
  Statistic,
  Table,
  Tag,
  Typography,
} from 'antd'
import type { ColumnsType } from 'antd/es/table'
import dayjs from 'dayjs'
import { useCallback, useEffect, useState } from 'react'
import { fetchArbixDbStats, type ArbixDbStats } from '../lib/api'

type RecentTask = NonNullable<ArbixDbStats['recent_tasks']>[number]

export function ArbixDbdPage() {
  const [stats, setStats] = useState<ArbixDbStats | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const data = await fetchArbixDbStats()
      setStats(data)
      if (!data.reachable) {
        setError(data.error ?? 'Database not reachable')
      }
    } catch (err) {
      setStats(null)
      setError(err instanceof Error ? err.message : 'Failed to load DB stats')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const columns: ColumnsType<RecentTask> = [
    {
      title: 'Task',
      dataIndex: 'task_name',
      key: 'task_name',
      ellipsis: true,
    },
    {
      title: 'Status',
      dataIndex: 'result_status',
      key: 'result_status',
      width: 100,
      render: (status: string) => (
        <Tag
          color={
            status === 'ok' ? 'success' : status === 'error' ? 'error' : 'processing'
          }
        >
          {status}
        </Tag>
      ),
    },
    {
      title: 'uid',
      dataIndex: 'uid',
      key: 'uid',
      width: 72,
    },
    {
      title: 'Created',
      dataIndex: 'created_at',
      key: 'created_at',
      width: 160,
      render: (ts: number) => dayjs(ts).format('YYYY-MM-DD HH:mm'),
    },
  ]

  return (
    <Space orientation="vertical" size="large" style={{ width: '100%' }}>
      <Space wrap align="center">
        <Typography.Text type="secondary">
          Route <Typography.Text code>/arbixdbd</Typography.Text> — Neon / Postgres
          overview for ArbiX tables
        </Typography.Text>
        <Button icon={<ReloadOutlined />} loading={loading} onClick={() => void load()}>
          Refresh
        </Button>
      </Space>

      {error ? <Alert type="warning" showIcon title={error} /> : null}

      <Row gutter={[16, 16]}>
        <Col xs={24} sm={12} md={6}>
          <Card size="small" loading={loading}>
            <Statistic
              title="Database"
              value={stats?.reachable ? 'Online' : stats ? 'Offline' : '—'}
              prefix={<DatabaseOutlined />}
              valueStyle={{
                color: stats?.reachable ? '#3f8600' : undefined,
                fontSize: '1.25rem',
              }}
            />
          </Card>
        </Col>
        <Col xs={24} sm={12} md={6}>
          <Card size="small" loading={loading}>
            <Statistic title="Users (u)" value={stats?.counts?.users ?? '—'} />
          </Card>
        </Col>
        <Col xs={24} sm={12} md={6}>
          <Card size="small" loading={loading}>
            <Statistic
              title="Tasks (t)"
              value={stats?.counts?.tasks ?? '—'}
              suffix={
                stats?.counts?.tasks_ok != null
                  ? `/ ${stats.counts.tasks_ok} ok`
                  : undefined
              }
            />
          </Card>
        </Col>
        <Col xs={24} sm={12} md={6}>
          <Card size="small" loading={loading}>
            <Statistic
              title="Price snapshots"
              value={stats?.counts?.price_snapshots ?? '—'}
            />
          </Card>
        </Col>
      </Row>

      <Card
        size="small"
        title="Recent tasks"
        extra={
          <Typography.Text type="secondary">
            {(stats?.tables ?? ['u', 't', 'price_snapshots']).join(' · ')}
          </Typography.Text>
        }
      >
        <Table
          rowKey="id"
          size="small"
          loading={loading}
          columns={columns}
          dataSource={stats?.recent_tasks ?? []}
          pagination={{ pageSize: 10 }}
          locale={{ emptyText: 'No tasks in database yet.' }}
        />
      </Card>
    </Space>
  )
}

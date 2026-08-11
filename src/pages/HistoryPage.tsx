import { ReloadOutlined } from '@ant-design/icons'
import { Alert, Button, Space, Table, Tag } from 'antd'
import type { ColumnsType } from 'antd/es/table'
import dayjs from 'dayjs'
import { useMemo } from 'react'
import { AuthGate } from '../components/layout/AuthGate'
import { useCurrency } from '../context/CurrencyProvider'
import { useUserTasks } from '../hooks/useUserTasks'
import type { TaskRow } from '../lib/types'

export function HistoryPage() {
  const { formatPrice } = useCurrency()
  const { tasks, loading, reload } = useUserTasks()

  const sorted = useMemo(
    () => [...tasks].sort((a, b) => b.created_at - a.created_at),
    [tasks],
  )

  const columns: ColumnsType<TaskRow> = [
    {
      title: 'Created',
      key: 'created_at',
      width: 160,
      render: (_, row) => dayjs(row.created_at).format('YYYY-MM-DD HH:mm'),
    },
    { title: 'Task', dataIndex: 'task_name', key: 'task_name', ellipsis: true },
    {
      title: 'Status',
      key: 'status',
      width: 100,
      render: (_, row) => (
        <Tag
          color={
            row.result.status === 'ok'
              ? 'success'
              : row.result.status === 'error'
                ? 'error'
                : 'processing'
          }
        >
          {row.result.status}
        </Tag>
      ),
    },
    {
      title: 'Interval',
      dataIndex: 'scrape_interval',
      key: 'scrape_interval',
      width: 100,
      render: (v: string | null) => v ?? '—',
    },
    {
      title: 'Price range',
      key: 'range',
      width: 140,
      render: (_, row) => {
        const min = row.price_min != null ? formatPrice(row.price_min) : '—'
        const max = row.price_max != null ? formatPrice(row.price_max) : '—'
        return `${min} – ${max}`
      },
    },
  ]

  return (
    <AuthGate
      signedOut={
        <Alert type="warning" showIcon message="Sign in to view task history." />
      }
    >
      <Space direction="vertical" size="large" style={{ width: '100%' }}>
        <Button icon={<ReloadOutlined />} onClick={() => void reload()}>
          Refresh
        </Button>
        <Table
          rowKey="id"
          loading={loading}
          columns={columns}
          dataSource={sorted}
          pagination={{ pageSize: 10 }}
        />
      </Space>
    </AuthGate>
  )
}

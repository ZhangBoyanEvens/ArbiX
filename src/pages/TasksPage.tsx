import { EditOutlined, PlayCircleOutlined, PlusOutlined, ReloadOutlined } from '@ant-design/icons'
import {
  Alert,
  Button,
  Form,
  Input,
  InputNumber,
  Modal,
  Select,
  Space,
  Switch,
  Table,
  Tag,
  message,
} from 'antd'
import type { ColumnsType } from 'antd/es/table'
import { useCallback, useState } from 'react'
import { AuthGate } from '../components/layout/AuthGate'
import { useCurrency } from '../context/CurrencyProvider'
import { useApi } from '../hooks/useApi'
import { convertFromSgd } from '../lib/currency'
import { useUserTasks } from '../hooks/useUserTasks'
import { ApiError, createTask, patchTask, runTask } from '../lib/api'
import type { TaskRow } from '../lib/types'

type TaskFormValues = {
  task_name: string
  item: string
  description?: string
  scrape_mode: TaskRow['scrape_mode']
  quantity: number
  ai_insight: TaskRow['ai_insight']
  enabled: boolean
  price_min?: number
  price_max?: number
  scrape_interval?: string
}

const STATUS_COLOR: Record<TaskRow['result']['status'], string> = {
  ok: 'success',
  pending: 'processing',
  error: 'error',
}

const SCRAPE_MODE_OPTIONS = [
  { value: 'basic', label: 'urllib (basic)' },
  { value: 'advanced', label: 'httpx (advanced)' },
  { value: 'browser', label: 'Playwright (browser)' },
]

const INTERVAL_OPTIONS = [
  { value: 'once', label: 'Once' },
  { value: '1d', label: '1 day' },
  { value: '3d', label: '3 days' },
  { value: '7d', label: '1 week' },
]

function TaskFormFields({ currencySymbol }: { currencySymbol: string }) {
  return (
    <>
      <Form.Item
        name="task_name"
        label="Task name"
        rules={[{ required: true, message: 'Required' }]}
      >
        <Input placeholder="e.g. Electronics — Hong Kong" />
      </Form.Item>
      <Form.Item
        name="item"
        label="Search query"
        rules={[{ required: true, message: 'Required' }]}
      >
        <Input placeholder="Keywords for Carousell listings" />
      </Form.Item>
      <Form.Item name="description" label="Description">
        <Input.TextArea rows={2} placeholder="Optional notes" />
      </Form.Item>
      <Space size="middle" style={{ display: 'flex' }} align="start">
        <Form.Item name="scrape_mode" label="Scrape mode" style={{ flex: 1 }}>
          <Select options={SCRAPE_MODE_OPTIONS} />
        </Form.Item>
        <Form.Item name="quantity" label="Quantity" style={{ width: 120 }}>
          <InputNumber min={1} max={200} style={{ width: '100%' }} />
        </Form.Item>
      </Space>
      <Space size="middle" style={{ display: 'flex' }} align="start">
        <Form.Item name="price_min" label="Min price" style={{ flex: 1 }}>
          <InputNumber min={0} style={{ width: '100%' }} placeholder={currencySymbol} />
        </Form.Item>
        <Form.Item name="price_max" label="Max price" style={{ flex: 1 }}>
          <InputNumber min={0} style={{ width: '100%' }} placeholder={currencySymbol} />
        </Form.Item>
      </Space>
      <Form.Item name="scrape_interval" label="Scrape interval">
        <Select options={INTERVAL_OPTIONS} />
      </Form.Item>
      <Form.Item name="ai_insight" label="AI insight">
        <Select
          options={[
            { value: 'on', label: 'On (weighted average)' },
            { value: 'off', label: 'Off' },
          ]}
        />
      </Form.Item>
      <Form.Item name="enabled" label="Enabled" valuePropName="checked">
        <Switch />
      </Form.Item>
    </>
  )
}

export function TasksPage() {
  const { currencySymbol, currency, rates, toSgd } = useCurrency()
  const { getAuthHeaders } = useApi()
  const { tasks, loading, reload } = useUserTasks()
  const [modalOpen, setModalOpen] = useState(false)
  const [editingTask, setEditingTask] = useState<TaskRow | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [runningIds, setRunningIds] = useState<Set<string>>(new Set())
  const [form] = Form.useForm<TaskFormValues>()

  const openCreate = () => {
    setEditingTask(null)
    form.resetFields()
    form.setFieldsValue({
      scrape_mode: 'basic',
      quantity: 30,
      ai_insight: 'on',
      enabled: true,
      scrape_interval: '3d',
    })
    setModalOpen(true)
  }

  const openEdit = (task: TaskRow) => {
    setEditingTask(task)
    form.setFieldsValue({
      task_name: task.task_name,
      item: task.item,
      description: task.description,
      scrape_mode: task.scrape_mode,
      quantity: task.quantity,
      ai_insight: task.ai_insight,
      enabled: task.enabled,
      price_min:
        task.price_min != null
          ? convertFromSgd(task.price_min, currency, rates)
          : undefined,
      price_max:
        task.price_max != null
          ? convertFromSgd(task.price_max, currency, rates)
          : undefined,
      scrape_interval: task.scrape_interval ?? undefined,
    })
    setModalOpen(true)
  }

  const closeModal = () => {
    setModalOpen(false)
    setEditingTask(null)
    form.resetFields()
  }

  const onRun = useCallback(
    async (task: TaskRow) => {
      setRunningIds((prev) => new Set(prev).add(task.id))
      try {
        const authHeaders = await getAuthHeaders()
        const result = await runTask(task.id, authHeaders)
        if (result.status === 'completed') {
          message.success(`"${task.task_name}" finished — ${result.task.result.listing_count ?? result.task.result.listings?.length ?? 0} listing(s)`)
        } else if (result.status === 'running') {
          message.info(`"${task.task_name}" is still running — refresh in a moment`)
        } else {
          message.error(result.task.result.message ?? 'Scrape failed')
        }
        await reload()
      } catch (err) {
        const msg =
          err instanceof ApiError
            ? `${err.status}: ${err.message}`
            : err instanceof Error
              ? err.message
              : 'Run failed'
        message.error(msg)
      } finally {
        setRunningIds((prev) => {
          const next = new Set(prev)
          next.delete(task.id)
          return next
        })
      }
    },
    [getAuthHeaders, reload],
  )

  const onSubmit = async (values: TaskFormValues) => {
    setSubmitting(true)
    try {
      const authHeaders = await getAuthHeaders()
      if (editingTask) {
        await patchTask(editingTask.id, authHeaders, {
          task_name: values.task_name,
          item: values.item,
          description: values.description ?? '',
          scrape_mode: values.scrape_mode,
          quantity: values.quantity,
          ai_insight: values.ai_insight,
          enabled: values.enabled,
          price_min:
            values.price_min != null ? toSgd(values.price_min) : null,
          price_max:
            values.price_max != null ? toSgd(values.price_max) : null,
          scrape_interval: values.scrape_interval ?? null,
        })
        message.success('Task updated')
      } else {
        await createTask(authHeaders, {
          id: crypto.randomUUID(),
          task_name: values.task_name,
          item: values.item,
          description: values.description ?? '',
          scrape_mode: values.scrape_mode,
          quantity: values.quantity,
          ai_insight: values.ai_insight,
          enabled: values.enabled,
          price_min:
            values.price_min != null ? toSgd(values.price_min) : null,
          price_max:
            values.price_max != null ? toSgd(values.price_max) : null,
          scrape_interval: values.scrape_interval ?? null,
          result: { status: 'pending' },
        })
        message.success('Task created')
      }
      closeModal()
      await reload()
    } catch (err) {
      const msg =
        err instanceof ApiError
          ? `${err.status}: ${err.message}`
          : err instanceof Error
            ? err.message
            : editingTask
              ? 'Update failed'
              : 'Create failed'
      message.error(msg)
    } finally {
      setSubmitting(false)
    }
  }

  const columns: ColumnsType<TaskRow> = [
    {
      title: 'Task',
      dataIndex: 'task_name',
      key: 'task_name',
      ellipsis: true,
    },
    {
      title: 'Query',
      dataIndex: 'item',
      key: 'item',
      ellipsis: true,
    },
    {
      title: 'Mode',
      dataIndex: 'scrape_mode',
      key: 'scrape_mode',
      width: 100,
    },
    {
      title: 'Qty',
      dataIndex: 'quantity',
      key: 'quantity',
      width: 72,
    },
    {
      title: 'Status',
      key: 'status',
      width: 110,
      render: (_, row) => (
        <Tag color={STATUS_COLOR[row.result.status]}>{row.result.status}</Tag>
      ),
    },
    {
      title: 'Enabled',
      dataIndex: 'enabled',
      key: 'enabled',
      width: 100,
      onHeaderCell: () => ({ style: { whiteSpace: 'nowrap' } }),
      render: (enabled: boolean) => (enabled ? 'Yes' : 'No'),
    },
    {
      title: 'Actions',
      key: 'actions',
      width: 180,
      fixed: 'right',
      render: (_, row) => (
        <Space size="small">
          <Button
            type="primary"
            size="small"
            icon={<PlayCircleOutlined />}
            loading={runningIds.has(row.id)}
            onClick={() => void onRun(row)}
          >
            Run
          </Button>
          <Button
            size="small"
            icon={<EditOutlined />}
            onClick={() => openEdit(row)}
          >
            Edit
          </Button>
        </Space>
      ),
    },
  ]

  return (
    <AuthGate
      signedOut={
        <Alert
          type="warning"
          showIcon
          message="Sign in required"
          description="Tasks are stored per user in Postgres. Sign in to create and list tasks."
        />
      }
    >
      <Space direction="vertical" size="large" style={{ width: '100%' }}>
        <Space wrap>
          <Button type="primary" icon={<PlusOutlined />} onClick={openCreate}>
            New task
          </Button>
          <Button icon={<ReloadOutlined />} onClick={() => void reload()}>
            Refresh
          </Button>
        </Space>

        <Table
          rowKey="id"
          loading={loading}
          columns={columns}
          dataSource={tasks}
          pagination={{ pageSize: 8 }}
          scroll={{ x: 960 }}
          locale={{ emptyText: 'No tasks yet — create one to start monitoring.' }}
        />

        <Modal
          title={editingTask ? 'Edit task' : 'New monitoring task'}
          open={modalOpen}
          onCancel={closeModal}
          onOk={() => form.submit()}
          confirmLoading={submitting}
          destroyOnHidden
          width={560}
        >
          <Form form={form} layout="vertical" onFinish={(values) => void onSubmit(values)}>
            <TaskFormFields currencySymbol={currencySymbol} />
          </Form>
        </Modal>
      </Space>
    </AuthGate>
  )
}

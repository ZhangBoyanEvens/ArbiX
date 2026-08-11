import { Line } from '@ant-design/plots'

import { ReloadOutlined } from '@ant-design/icons'

import {

  Alert,

  Button,

  Card,

  Col,

  DatePicker,

  Row,

  Select,

  Space,

  Statistic,

  Typography,

  message,

} from 'antd'

import dayjs, { type Dayjs } from 'dayjs'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { AuthGate } from '../components/layout/AuthGate'
import { useCurrency } from '../context/CurrencyProvider'
import { useApi } from '../hooks/useApi'

import { useUserTasks } from '../hooks/useUserTasks'

import { fetchAnalytics } from '../lib/api'

import type { AnalyticsDashboard } from '../lib/types'



const { RangePicker } = DatePicker

function formatDelta(delta: number | null | undefined): string | undefined {

  if (delta == null) return undefined

  const sign = delta > 0 ? '+' : ''

  return `${sign}${delta.toFixed(1)}%`

}



export function AnalyticsPage() {
  const { formatPrice } = useCurrency()
  const { getAuthHeaders } = useApi()

  const { tasks, loading: tasksLoading } = useUserTasks({ showError: false })

  const [taskId, setTaskId] = useState<string>()

  const [range, setRange] = useState<[Dayjs, Dayjs]>([dayjs(), dayjs()])

  const [dashboard, setDashboard] = useState<AnalyticsDashboard | null>(null)

  const [loading, setLoading] = useState(false)

  const requestId = useRef(0)



  useEffect(() => {

    if (taskId || tasks.length === 0) return

    setTaskId(tasks[0].id)

  }, [taskId, tasks])



  const loadDashboard = useCallback(async () => {

    if (!taskId) return

    const id = ++requestId.current

    setLoading(true)

    try {

      const params = new URLSearchParams({

        task_id: taskId,

        start: range[0].format('YYYY-MM-DD'),

        end: range[1].format('YYYY-MM-DD'),

      })

      const authHeaders = await getAuthHeaders()

      const data = await fetchAnalytics(params, authHeaders)

      if (id !== requestId.current) return

      setDashboard(data)

    } catch (err) {

      if (id !== requestId.current) return

      message.error(err instanceof Error ? err.message : 'Analytics failed')

    } finally {

      if (id === requestId.current) setLoading(false)

    }

  }, [getAuthHeaders, range, taskId])



  useEffect(() => {

    if (taskId) void loadDashboard()

  }, [loadDashboard, taskId])



  const chartData = useMemo(() => {

    const series = dashboard?.performanceSeries[0]

    if (!series) return []

    return series.data.map((point) => ({

      date: point.x,

      value: point.y,

    }))

  }, [dashboard])



  const lineConfig = useMemo(
    () => ({
      data: chartData,
      xField: 'date',
      yField: 'value',
      smooth: true,
      height: 280,
      style: { stroke: '#5b8def', lineWidth: 2 },
      point: { size: 3, shape: 'circle' },
      axis: {
        x: { labelFormatter: (v: string) => dayjs(v).format('D MMM') },
        y: { labelFormatter: (v: number) => formatPrice(v) },
      },
    }),
    [chartData, formatPrice],
  )



  return (

    <AuthGate

      signedOut={

        <Alert

          type="warning"

          showIcon

          message="Sign in to view price analytics for your tasks."

        />

      }

    >

      <Space direction="vertical" size="large" style={{ width: '100%' }}>

        <Space wrap size="large">

          <Select

            style={{ minWidth: 220 }}

            placeholder="Select task"

            value={taskId}

            loading={tasksLoading}

            onChange={setTaskId}

            options={tasks.map((t) => ({

              value: t.id,

              label: t.task_name,

            }))}

          />

          <RangePicker

            value={range}

            onChange={(values) => {

              if (values?.[0] && values[1]) setRange([values[0], values[1]])

            }}

            allowClear={false}

          />

          <Button

            type="primary"

            icon={<ReloadOutlined />}

            loading={loading}

            onClick={() => void loadDashboard()}

          >

            Apply

          </Button>

        </Space>



        {!taskId ? (

          <Alert

            type="info"

            showIcon

            message="Select a task to load price analytics."

          />

        ) : null}



        <Row gutter={[16, 16]}>

          <Col xs={24} sm={12}>

            <Card size="small" loading={loading}>

              <Statistic

                title="Median price"

                value={dashboard?.metrics.medianPrice.value ?? '—'}

                formatter={(v) =>

                  typeof v === 'number' ? formatPrice(v) : String(v)

                }

                suffix={

                  dashboard?.metrics.medianPrice.delta != null ? (

                    <Typography.Text

                      type={

                        (dashboard.metrics.medianPrice.delta ?? 0) >= 0

                          ? 'success'

                          : 'danger'

                      }

                    >

                      {formatDelta(dashboard.metrics.medianPrice.delta)}

                    </Typography.Text>

                  ) : null

                }

              />

            </Card>

          </Col>

          <Col xs={24} sm={12}>

            <Card size="small" loading={loading}>

              <Statistic

                title="Average price (AI-weighted when enabled)"

                value={dashboard?.metrics.averagePrice.value ?? '—'}

                formatter={(v) =>

                  typeof v === 'number' ? formatPrice(v) : String(v)

                }

                suffix={

                  dashboard?.metrics.averagePrice.delta != null ? (

                    <Typography.Text

                      type={

                        (dashboard.metrics.averagePrice.delta ?? 0) >= 0

                          ? 'success'

                          : 'danger'

                      }

                    >

                      {formatDelta(dashboard.metrics.averagePrice.delta)}

                    </Typography.Text>

                  ) : null

                }

              />

            </Card>

          </Col>

        </Row>



        <Card title="Performance over time" loading={loading} size="small">

          {chartData.length > 0 ? (

            <Line {...lineConfig} />

          ) : (
            <Typography.Text type="secondary">
              No price snapshots in this date range yet. Run a scrape with status
              ok — each day with data shows one point only.
            </Typography.Text>
          )}

        </Card>

      </Space>

    </AuthGate>

  )

}



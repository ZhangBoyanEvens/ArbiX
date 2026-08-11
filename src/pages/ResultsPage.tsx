import { ReloadOutlined } from '@ant-design/icons'
import {
  Alert,
  Button,
  Col,
  Pagination,
  Row,
  Select,
  Space,
  Table,
  Tag,
  Typography,
} from 'antd'
import type { ColumnsType } from 'antd/es/table'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { AuthGate } from '../components/layout/AuthGate'
import { useCurrency } from '../context/CurrencyProvider'
import { useUserTasks } from '../hooks/useUserTasks'
import type { ListingRow } from '../lib/types'

const PAGE_SIZE = 16
const COLUMN_ROWS = 8

export function ResultsPage() {
  const { formatListingPrice } = useCurrency()
  const { tasks, loading, reload, loadTaskDetail, taskDetails, detailLoading } =
    useUserTasks()
  const [taskId, setTaskId] = useState<string>()
  const [page, setPage] = useState(1)

  useEffect(() => {
    setPage(1)
  }, [taskId])

  useEffect(() => {
    if (taskId || tasks.length === 0) return
    const firstWithResults = tasks.find((t) => t.result.status === 'ok')
    setTaskId(firstWithResults?.id ?? tasks[0]?.id)
  }, [taskId, tasks])

  useEffect(() => {
    if (!taskId) return
    const cached = taskDetails[taskId]
    const hasListings =
      Boolean(cached?.result.listings?.length) ||
      (cached?.result.status === 'ok' &&
        (cached.result.listing_count ?? 0) === 0)
    void loadTaskDetail(taskId, !hasListings)
    // Only re-fetch when the selected task changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [taskId])

  const summary = useMemo(
    () => (taskId ? tasks.find((t) => t.id === taskId) : undefined),
    [taskId, tasks],
  )

  const detail = taskId ? taskDetails[taskId] : undefined

  const selected = detail ?? summary
  const listings: ListingRow[] = detail?.result.listings ?? []
  const listingCount =
    summary?.result.listing_count ??
    detail?.result.listing_count ??
    listings.length

  const refresh = useCallback(async () => {
    await reload()
    if (taskId) {
      await loadTaskDetail(taskId, true)
    }
  }, [loadTaskDetail, reload, taskId])

  const columns: ColumnsType<ListingRow & { key: number }> = [
    {
      title: 'Price',
      dataIndex: 'price',
      key: 'price',
      width: 120,
      render: (price: string | undefined) => formatListingPrice(price),
    },
    {
      title: 'Condition',
      dataIndex: 'condition',
      key: 'condition',
      width: 120,
    },
    {
      title: 'AI match',
      dataIndex: 'ai_match_score',
      key: 'ai_match_score',
      width: 100,
      render: (score: number | null | undefined) =>
        score != null ? `${score}` : '—',
    },
    {
      title: 'Listing',
      dataIndex: 'url',
      key: 'url',
      ellipsis: true,
      render: (url: string | undefined) =>
        url ? (
          <a href={url} target="_blank" rel="noreferrer">
            Open
          </a>
        ) : (
          '—'
        ),
    },
  ]

  const needsListings =
    summary?.result.status === 'ok' && (listingCount ?? 0) > 0
  const tableLoading =
    listings.length === 0 && (loading || detailLoading) && needsListings

  const pageListings = useMemo(() => {
    const start = (page - 1) * PAGE_SIZE
    return listings.slice(start, start + PAGE_SIZE)
  }, [listings, page])

  const leftListings = useMemo(
    () =>
      pageListings.slice(0, COLUMN_ROWS).map((row, index) => ({
        ...row,
        key: (page - 1) * PAGE_SIZE + index,
      })),
    [page, pageListings],
  )

  const rightListings = useMemo(
    () =>
      pageListings.slice(COLUMN_ROWS, PAGE_SIZE).map((row, index) => ({
        ...row,
        key: (page - 1) * PAGE_SIZE + COLUMN_ROWS + index,
      })),
    [page, pageListings],
  )

  const emptyText =
    tableLoading
      ? 'Loading listings…'
      : needsListings && listings.length === 0
        ? 'Listings failed to load — click Refresh.'
        : selected?.result.status === 'ok'
          ? 'No listings in this result.'
          : 'Run a scrape and wait for status ok to see listings.'

  const tableLocale = { emptyText }

  return (
    <AuthGate
      signedOut={
        <Alert
          type="warning"
          showIcon
          message="Sign in to view scrape results from your tasks."
        />
      }
    >
      <Space direction="vertical" size="large" style={{ width: '100%' }}>
        <Space wrap align="center">
          <Select
            style={{ minWidth: 240 }}
            placeholder="Select task"
            value={taskId}
            onChange={setTaskId}
            options={tasks.map((t) => ({
              value: t.id,
              label: t.task_name,
            }))}
          />
          <Button icon={<ReloadOutlined />} onClick={() => void refresh()}>
            Refresh
          </Button>
          {selected ? (
            <>
              <Tag color={selected.result.status === 'ok' ? 'success' : 'default'}>
                {selected.result.status}
              </Tag>
              <Typography.Text type="secondary">
                {listingCount} listing(s)
              </Typography.Text>
            </>
          ) : null}
        </Space>

        <div className="results-listings">
          <Row gutter={[16, 16]}>
            <Col xs={24} lg={12}>
              <Table
                rowKey="key"
                loading={tableLoading}
                columns={columns}
                dataSource={leftListings}
                pagination={false}
                locale={tableLocale}
              />
            </Col>
            <Col xs={24} lg={12}>
              <Table
                rowKey="key"
                loading={tableLoading}
                columns={columns}
                dataSource={rightListings}
                pagination={false}
                locale={
                  rightListings.length === 0 && leftListings.length > 0
                    ? { emptyText: ' ' }
                    : tableLocale
                }
              />
            </Col>
          </Row>
          {listings.length > 0 ? (
            <div className="results-listings__pager">
              <Pagination
                current={page}
                pageSize={PAGE_SIZE}
                total={listings.length}
                showSizeChanger={false}
                onChange={setPage}
              />
            </div>
          ) : null}
        </div>
      </Space>
    </AuthGate>
  )
}

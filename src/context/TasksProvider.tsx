import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { useAppAuth } from '../auth'
import { useAuthHeaders } from '../auth/AuthProvider'
import { fetchTask, fetchTasks } from '../lib/api'
import type { TaskRow } from '../lib/types'

const CACHE_TTL_MS = 30_000

type TasksContextValue = {
  tasks: TaskRow[]
  loading: boolean
  reload: (force?: boolean) => Promise<void>
  loadTaskDetail: (taskId: string, force?: boolean) => Promise<TaskRow | null>
  taskDetails: Record<string, TaskRow>
  detailLoading: boolean
}

const TasksContext = createContext<TasksContextValue | null>(null)

function taskHasListings(task: TaskRow | undefined): boolean {
  if (!task?.result.listings) return false
  const expected = task.result.listing_count ?? task.result.listings.length
  if (expected === 0) return true
  return task.result.listings.length > 0
}

export function TasksProvider({ children }: { children: ReactNode }) {
  const { isLoaded, isSignedIn } = useAppAuth()
  const getAuthHeaders = useAuthHeaders()
  const [tasks, setTasks] = useState<TaskRow[]>([])
  const [taskDetails, setTaskDetails] = useState<Record<string, TaskRow>>({})
  const [loading, setLoading] = useState(false)
  const [detailLoading, setDetailLoading] = useState(false)
  const listRequestId = useRef(0)
  const detailRequestId = useRef(0)
  const listInflight = useRef(0)
  const detailInflight = useRef(0)
  const lastFetchedAt = useRef(0)

  const reload = useCallback(
    async (force = false) => {
      if (!isLoaded || !isSignedIn) {
        setTasks([])
        setTaskDetails({})
        setLoading(false)
        return
      }

      const now = Date.now()
      if (!force && tasks.length > 0 && now - lastFetchedAt.current < CACHE_TTL_MS) {
        return
      }

      const id = ++listRequestId.current
      if (force) {
        setTaskDetails({})
        lastFetchedAt.current = 0
      }
      listInflight.current += 1
      setLoading(true)
      try {
        const authHeaders = await getAuthHeaders()
        const data = await fetchTasks(authHeaders)
        if (id !== listRequestId.current) return
        setTasks(data.tasks)
        lastFetchedAt.current = Date.now()
      } finally {
        listInflight.current = Math.max(0, listInflight.current - 1)
        if (listInflight.current === 0) setLoading(false)
      }
    },
    [getAuthHeaders, isLoaded, isSignedIn, tasks.length],
  )

  const loadTaskDetail = useCallback(
    async (taskId: string, force = false) => {
      if (!taskId || !isLoaded || !isSignedIn) return null

      if (!force) {
        let cached: TaskRow | null = null
        setTaskDetails((prev) => {
          const hit = prev[taskId]
          if (taskHasListings(hit)) cached = hit
          return prev
        })
        if (cached) return cached
      }

      const id = ++detailRequestId.current
      detailInflight.current += 1
      setDetailLoading(true)
      try {
        const authHeaders = await getAuthHeaders()
        const task = await fetchTask(taskId, authHeaders)
        if (id !== detailRequestId.current) return null
        setTaskDetails((prev) => ({ ...prev, [taskId]: task }))
        return task
      } catch (err) {
        if (id === detailRequestId.current) {
          console.error('loadTaskDetail failed', err)
        }
        return null
      } finally {
        detailInflight.current = Math.max(0, detailInflight.current - 1)
        if (detailInflight.current === 0) setDetailLoading(false)
      }
    },
    [getAuthHeaders, isLoaded, isSignedIn],
  )

  useEffect(() => {
    void reload(true)
  }, [isLoaded, isSignedIn])

  useEffect(() => {
    if (!isLoaded || !isSignedIn) {
      setTasks([])
      setTaskDetails({})
      lastFetchedAt.current = 0
    }
  }, [isLoaded, isSignedIn])

  const value: TasksContextValue = {
    tasks,
    loading: !isLoaded || loading,
    reload,
    loadTaskDetail,
    taskDetails,
    detailLoading,
  }

  return <TasksContext.Provider value={value}>{children}</TasksContext.Provider>
}

export function useTasksContext(): TasksContextValue {
  const ctx = useContext(TasksContext)
  if (!ctx) {
    throw new Error('useTasksContext must be used within TasksProvider')
  }
  return ctx
}

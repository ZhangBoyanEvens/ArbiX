import { message } from 'antd'
import { useTasksContext } from '../context/TasksProvider'

export function useUserTasks(options?: { showError?: boolean }) {
  const showError = options?.showError ?? true
  const ctx = useTasksContext()

  const reload = async (force = true) => {
    try {
      await ctx.reload(force)
    } catch (err) {
      if (showError) {
        message.error(err instanceof Error ? err.message : 'Failed to load tasks')
      }
    }
  }

  const loadTaskDetail = (taskId: string, force?: boolean) =>
    ctx.loadTaskDetail(taskId, force)

  return {
    tasks: ctx.tasks,
    loading: ctx.loading,
    reload,
    loadTaskDetail,
    taskDetails: ctx.taskDetails,
    detailLoading: ctx.detailLoading,
    isLoaded: !ctx.loading || ctx.tasks.length > 0,
    isSignedIn: true,
  }
}

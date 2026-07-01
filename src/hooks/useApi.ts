import { useAuthHeaders } from '../auth'

export function useApi() {
  const getAuthHeaders = useAuthHeaders()
  return { getAuthHeaders }
}

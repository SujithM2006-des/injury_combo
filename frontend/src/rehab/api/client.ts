// The ONLY place rehab screens send HTTP requests. They go through AthleteGuard's API client
// (../../api/client.ts), which adds the login token and encrypts / decrypts the traffic;
// every path is under /rehab on the AthleteGuard API.
// Every failure becomes one ApiError { status, code, message }; an expired login is handled by the
// shared client (back to /login).

import { AxiosError, type Method } from 'axios'
import { API_BASE, api as http } from '../../api/client'

export class ApiError extends Error {
  status: number
  code: string
  constructor(status: number, message: string, code?: string) {
    super(message)
    this.status = status
    this.code = code || `HTTP_${status}`
  }
}

interface FastApiError { detail?: string | { loc?: (string | number)[]; msg: string }[] }

function errorMessage(data: FastApiError | null, status: number): string {
  if (data && typeof data.detail === 'string') return data.detail
  if (data && Array.isArray(data.detail)) {
    return data.detail.map((d) => `${(d.loc || []).slice(-1)[0] || 'field'}: ${d.msg}`).join(', ')
  }
  return `Request failed (${status})`
}

export interface RequestOptions {
  json?: unknown
  form?: FormData
  raw?: boolean
  auth?: boolean // kept for readability at call sites; the shared client decides about the token
}

/**
 * request<T>("GET", "/patients")                                -> GET /rehab/patients
 * request<T>("POST", "/patients", { json: {...} })
 * request<T>("POST", "/auth/register-therapist", { form: FormData })
 * request<Blob>("GET", "/admin/therapists/5/document", { raw: true })
 */
export async function request<T>(method: Method, path: string, { json, form, raw }: RequestOptions = {}): Promise<T> {
  try {
    const res = await http.request<T>({
      method,
      url: '/rehab' + path,
      data: json !== undefined ? json : form,
      responseType: raw ? 'blob' : 'json',
      timeout: form ? 60000 : 20000,
    })
    return res.data
  } catch (e) {
    if (e instanceof AxiosError) {
      if (!e.response) throw new ApiError(0, `Cannot reach the server at ${API_BASE}. Is the backend running?`, 'NETWORK')
      let data: unknown = e.response.data
      if (typeof Blob !== 'undefined' && data instanceof Blob) {
        try {
          data = JSON.parse(await data.text())
        } catch {
          data = null
        }
      }
      throw new ApiError(e.response.status, errorMessage(data as FastApiError | null, e.response.status))
    }
    throw new ApiError(0, (e instanceof Error && e.message) || 'Request failed')
  }
}

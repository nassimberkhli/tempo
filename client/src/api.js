async function request(method, url, body) {
  const isForm = body instanceof FormData
  const res = await fetch(url, {
    method,
    credentials: 'same-origin',
    headers: body && !isForm ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? (isForm ? body : JSON.stringify(body)) : undefined,
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    const err = new Error(data.error || 'Erreur')
    err.status = res.status
    throw err
  }
  return data
}

export const api = {
  config: () => request('GET', '/api/config'),
  me: () => request('GET', '/api/me'),
  register: (b) => request('POST', '/api/register', b),
  login: (b) => request('POST', '/api/login', b),
  logout: () => request('POST', '/api/logout'),
  counts: () => request('GET', '/api/counts'),
  saveCount: (b) => request('PUT', '/api/counts', b),
  deleteCount: (id) => request('DELETE', `/api/counts/${id}`),
  sales: () => request('GET', '/api/sales'),
  addSale: (b) => request('POST', '/api/sales', b),
  deleteSale: (id) => request('DELETE', `/api/sales/${id}`),
  attachments: () => request('GET', '/api/attachments'),
  upload: (form) => request('POST', '/api/attachments', form),
  deleteAttachment: (id) => request('DELETE', `/api/attachments/${id}`),
  summary: () => request('GET', '/api/summary'),
  adminOverview: () => request('GET', '/api/admin/overview'),
  adminStore: (id) => request('GET', `/api/admin/stores/${id}`),
}

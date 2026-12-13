// API wrapper for Jobfinda AI.
// Token is kept in memory and mirrored to localStorage so a session can be
// restored after a refresh. Sessions live server-side; a single rejected
// token never logs the user out — callers decide what to do on 401.
const API_BASE = import.meta.env.VITE_API_URL || '';

let token = localStorage.getItem('jobfinda_token') || null;

export function setToken(next) {
  token = next || null;
  if (token) localStorage.setItem('jobfinda_token', token);
  else localStorage.removeItem('jobfinda_token');
}

export function getToken() {
  return token;
}

// Guest state (chat answers, matched jobs, resume meta) is kept locally
// before signup and merged into the account on signup/login.
export function getGuestState() {
  try {
    return JSON.parse(localStorage.getItem('jobfinda_guest') || '{}');
  } catch {
    return {};
  }
}

export function saveGuestState(patch) {
  const merged = { ...getGuestState(), ...patch };
  localStorage.setItem('jobfinda_guest', JSON.stringify(merged));
  return merged;
}

export function clearGuestState() {
  localStorage.removeItem('jobfinda_guest');
}

async function request(path, { method = 'GET', body, headers = {}, isForm = false } = {}) {
  const res = await fetch(`${API_BASE}/api${path}`, {
    method,
    headers: {
      ...(isForm ? {} : { 'Content-Type': 'application/json' }),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: body === undefined ? undefined : isForm ? body : JSON.stringify(body),
  });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { raw: text };
  }
  if (!res.ok) {
    const err = new Error((data && data.error) || data?.message || `Request failed (${res.status})`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

export const api = {
  // Auth
  signup: (payload) => request('/auth/signup', { method: 'POST', body: { ...payload, guestState: getGuestState() } }),
  login: (payload) => request('/auth/login', { method: 'POST', body: { ...payload, guestState: getGuestState() } }),
  forgot: (email) => request('/auth/forgot', { method: 'POST', body: { email } }),
  reset: (payload) => request('/auth/reset', { method: 'POST', body: payload }),
  logout: () => request('/auth/logout', { method: 'POST' }),
  me: () => request('/me'),

  // Agent chat
  chatMessage: (payload) => request('/chat/message', { method: 'POST', body: payload }),

  // Resume
  uploadResume: (file) => {
    const form = new FormData();
    form.append('resume', file);
    return request('/resume/upload', { method: 'POST', body: form, isForm: true });
  },
  resumeDownloadUrl: (format) => `${API_BASE}/api/resume/download?format=${format}`,

  // Jobs
  getJobs: (query = '') => request(`/jobs?query=${encodeURIComponent(query)}`),
  scanJobs: (payload) => request('/jobs/scan', { method: 'POST', body: payload }),

  // Applications
  apply: (jobIds) => request('/apply', { method: 'POST', body: { jobIds } }),
  getHistory: () => request('/history'),

  // Credits
  getCredits: () => request('/credits'),
  checkout: (pack) => request('/credits/checkout', { method: 'POST', body: { pack } }),
  verifyCheckout: (payload) => request('/credits/verify', { method: 'POST', body: payload }),

  // Notifications
  getNotifications: () => request('/notifications'),

  // Automation
  getAutomation: () => request('/automation'),
  saveAutomation: (payload) => request('/automation', { method: 'POST', body: payload }),
  automationAction: (id, action) => request(`/automation/${id}/${action}`, { method: 'POST' }),

  // Admin
  getAdminUsers: () => request('/admin/users'),
  adminInvite: (payload) => request('/admin/invite', { method: 'POST', body: payload }),
  adminCredit: (payload) => request('/admin/credit', { method: 'POST', body: payload }),
  adminSuspend: (payload) => request('/admin/suspend', { method: 'POST', body: payload }),
};

export default api;

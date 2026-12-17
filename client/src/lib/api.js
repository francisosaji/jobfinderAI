// API wrapper for Jobfinda AI.
// Token is kept in memory and mirrored to localStorage so a session can be
// restored after a refresh. Sessions live server-side; a single rejected
// token never logs the user out — callers decide what to do on 401.
//
// Paths here match the server routes in server/src/routes.js exactly
// (e.g. /auth/me, /agent/chat, /applications, /resumes, /automations,
// /stripe/checkout) — do not "simplify" them back to /me, /chat/message,
// /history, /credits/checkout or /automation.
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

function guestIdentity() {
  if (token) return {};
  const guestId = getGuestState().guestId || crypto.randomUUID();
  saveGuestState({guestId});
  return {guestId};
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
  // Sliding session refresh: the server rotates long-used tokens on
  // /auth/me and returns the fresh token in the body — store it so the
  // session never dies just because the JWT aged out.
  if (data && typeof data.token === 'string' && data.token !== token) setToken(data.token);
  return data;
}

export const api = {
  // Auth
  signup: (payload) => request('/auth/signup', { method: 'POST', body: { ...payload, ...guestIdentity(), guestState: getGuestState() } }),
  login: (payload) => request('/auth/login', { method: 'POST', body: { ...payload, ...guestIdentity(), guestState: getGuestState() } }),
  forgot: (email) => request('/auth/forgot-password', { method: 'POST', body: { email } }),
  reset: (payload) => request('/auth/reset-password', { method: 'POST', body: payload }),
  verifyEmail: (payload) => request('/auth/verify-email', { method: 'POST', body: payload }),
  resendVerification: () => request('/auth/resend-verification', { method: 'POST' }),
  logout: () => request('/auth/logout', { method: 'POST' }),
  me: () => request('/auth/me'),
  getVersion: () => request('/version'),
  getApplicantDetails: () => request('/profile/application-answers'),
  saveApplicantDetails: answers => request('/profile/application-answers', { method: 'PUT', body: { answers, clearEmpty: true } }),
  updateProfile: (payload) => request('/profile', { method: 'PUT', body: payload }),
  changePassword: (currentPassword, newPassword) => request('/auth/change-password', { method: 'POST', body: { currentPassword, newPassword } }),
  getPreferences: () => request('/preferences'),
  savePreferences: (payload) => request('/preferences', { method: 'PUT', body: payload }),

  // Agent chat
  startAgent: () => request('/agent/start', { method:'POST' }),
  refreshJobs: () => request('/agent/refresh-jobs', { method:'POST' }),
  chatMessage: (payload) => request('/agent/chat', { method: 'POST', body: { ...guestIdentity(), message: payload.message } }),

  // Resume
  uploadResume: (file) => {
    const form = new FormData();
    form.append('resume', file);
    if (!token) form.append('guestId', guestIdentity().guestId);
    return request('/resumes/upload', { method: 'POST', body: form, isForm: true });
  },
  saveTextResume: (text) => request('/resumes/text', { method: 'POST', body: { text } }),
  saveLetter: (id, letter) => request('/applications/' + encodeURIComponent(id) + '/letter', { method: 'PUT', body: { letter } }),
  getResumes: () => request('/resumes'),
  tailorResume: (resumeId, body) => request(`/resumes/${resumeId}/tailor`, { method: 'POST', body: typeof body === 'string' ? { jobId: body } : body }),
  resumeDownloadUrl: (resumeId, format) => `${API_BASE}/api/resumes/${resumeId}/download?format=${format}`,

  // Jobs — server scans when q/location/workType are present.
  agentDetails: () => request('/profile/application-answers'),
  saveAgentDetails: answers => request('/profile/application-answers',{method:'PUT',body:{answers,clearEmpty:true}}),
  interpretJob: goal => request('/jobs/interpret', {method:'POST', body:{goal}}),
  getJobs: (params = {}) => {
    const q = new URLSearchParams();
    if (params.query) q.set('q', params.query);
    if (params.location) q.set('location', params.location);
    if (params.workType) q.set('workType', params.workType);
    if (params.minMatch != null) q.set('minMatch', String(params.minMatch));
    if (params.source) q.set('source', params.source);
    if (params.limit != null) q.set('limit', String(params.limit));
    if (params.board) q.set('board', params.board);
    const s = q.toString();
    return request(`/jobs${s ? `?${s}` : ''}`);
  },
  scanJobs: (params = {}) => api.getJobs(params),

  // Applications / Job History — bulk apply starts a live run and returns
  // immediately; the client polls getBulkRun for real-time per-job progress.
  apply: (jobIds) => request('/applications/bulk', { method: 'POST', body: { jobIds } }),
  getBulkRun: (runId) => request(`/applications/bulk/${encodeURIComponent(runId)}`),
  retryApplication: (jobId) => request(`/applications/${encodeURIComponent(jobId)}/retry`, { method: 'POST' }),
  approveBulkRun: (runId, reviewFirst = false) => request(`/applications/bulk/${encodeURIComponent(runId)}/approve`, { method: 'POST', body: { reviewFirst } }),
  submitDraft: (id) => request(`/applications/${encodeURIComponent(id)}/submit`, { method: 'POST' }),
  getApplication: (id) => request(`/applications/${encodeURIComponent(id)}`),
  verifyApplication: (id, confirmed) => request(`/applications/${encodeURIComponent(id)}/verify`, { method: 'POST', body: { confirmed: !!confirmed } }),
  markSubmitted: (id, confirmation) => request(`/applications/${encodeURIComponent(id)}/mark-submitted`, { method: 'POST', body: { confirmation } }),
  resolveJobAts: (id) => request(`/jobs/${encodeURIComponent(id)}/resolve-ats`, { method: 'POST' }),
  answerApplication: (id, answers) => request(`/applications/${encodeURIComponent(id)}/answers`, { method: 'POST', body: { answers } }),
  liveStatus: (id) => request(`/applications/${encodeURIComponent(id)}/live`),
  liveInput: (id, body) => request(`/applications/${encodeURIComponent(id)}/live/input`, { method: 'POST', body }),
  liveContinue: (id) => request(`/applications/${encodeURIComponent(id)}/live/continue`, { method: 'POST' }),
  liveCancel: (id) => request(`/applications/${encodeURIComponent(id)}/live/cancel`, { method: 'POST' }),
  liveFrame: async (id) => {
    const res = await fetch(`${API_BASE}/api/applications/${encodeURIComponent(id)}/live/frame`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    const type = res.headers.get('content-type') || '';
    if (type.includes('json')) {
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const err = new Error((data && data.error) || `Request failed (${res.status})`);
        err.status = res.status;
        throw err;
      }
      return { done: true, ...data };
    }
    if (!res.ok) {
      const err = new Error(`Request failed (${res.status})`);
      err.status = res.status;
      throw err;
    }
    const message = res.headers.get('X-Live-Notice');
    const notice = message ? JSON.parse(decodeURIComponent(message)) : '';
    const expiresAt = Number(res.headers.get('X-Live-Expires-At') || '') || null;
    const domain = res.headers.get('X-Live-Domain') || null;
    return { done: false, blob: await res.blob(), notice, expiresAt, domain };
  },
  liveUpload: async (id, { file, resumeId } = {}) => {
    if (file) {
      const form = new FormData();
      form.append('file', file);
      return request(`/applications/${encodeURIComponent(id)}/live/upload`, { method: 'POST', body: form, isForm: true });
    }
    if (resumeId) {
      return request(`/applications/${encodeURIComponent(id)}/live/upload`, { method: 'POST', body: { resumeId } });
    }
    throw new Error('attach a file or a saved resume');
  },
  cancelBulkRun: (runId) => request(`/applications/bulk/${encodeURIComponent(runId)}/cancel`, { method: 'POST' }),
  getSavedJobs: () => request('/saved-jobs'),
  saveJob: (jobId) => request(`/saved-jobs/${encodeURIComponent(jobId)}`, { method: 'POST' }),
  unsaveJob: (jobId) => request(`/saved-jobs/${encodeURIComponent(jobId)}`, { method: 'DELETE' }),

  // Board logins — passwords are never returned by the server.
  getBoardLogins: () => request('/board-logins'),
  saveBoardLogin: (board, username, password) => request('/board-logins', { method: 'POST', body: { board, username, password } }),
  deleteBoardLogin: (board) => request(`/board-logins/${encodeURIComponent(board)}`, { method: 'DELETE' }),
  getHistory: async () => {
    const applications = [];
    for (;;) {
      const page = await request('/applications?limit=100&offset=' + applications.length);
      applications.push(...page.applications);
      if (page.applications.length < 100) return { applications: [...new Map(applications.map(a => [a.id,a])).values()] };
    }
  },
  reopenForm: id => request('/applications/'+encodeURIComponent(id)+'/reopen',{method:'POST'}),
  retryDraft: id => request('/applications/'+encodeURIComponent(id)+'/retry-draft',{method:'POST'}),
  archiveHistory: (ids, archived) => request('/applications/archive', {method:'PUT',body:{ids, archived}}),
  setApplicationStage: (id, stage) => request(`/applications/${id}/stage`, { method: 'PUT', body: { stage } }),

  // Credits & Stripe
  getCredits: () => request('/credits'),
  checkout: (pack) => request('/stripe/checkout', { method: 'POST', body: { pack } }),
  verifyCheckout: (sessionId) => request(`/stripe/verify?sessionId=${encodeURIComponent(sessionId)}`),
  getPayments: () => request('/payments'),
  getEmails: () => request('/emails'),

  // Notifications
  getNotifications: () => request('/notifications'),
  markNotificationRead: (id) => request(`/notifications/${id}/read`, { method: 'POST' }),

  // Automation
  getAutomation: () => request('/automations'),
  saveAutomation: (payload) => request('/automations', { method: 'POST', body: payload }),
  updateAutomation: (id, payload) => request(`/automations/${id}`, { method: 'PUT', body: payload }),
  automationAction: (id, action) => {
    if (action === 'run-now') return request(`/automations/${id}/run-now`, { method: 'POST' });
    if (action === 'pause') return api.updateAutomation(id, { status: 'paused' });
    if (action === 'resume') return api.updateAutomation(id, { status: 'active' });
    if (action === 'cancel') return api.updateAutomation(id, { status: 'cancelled' });
    throw new Error(`unknown automation action: ${action}`);
  },

  // Admin
  getAdminUsers: () => request('/admin/users'),
  getAdminStats: () => request('/admin/stats'),
  getAdminHistory: () => request('/admin/history'),
  adminInvite: (payload) => request('/admin/invite', { method: 'POST', body: payload }),
  adminCredit: (payload) => request(`/admin/users/${payload.userId}/credit`, { method: 'POST', body: { amount: payload.credits ?? payload.amount } }),
  adminSuspend: (payload) => request(`/admin/users/${payload.userId}/suspend`, { method: 'POST', body: { suspend: payload.suspend !== false } }),
  adminUnsuspend: (payload) => request(`/admin/users/${payload.userId}/suspend`, { method: 'POST', body: { suspend: false } }),
  adminSetRole: (userId, role) => request(`/admin/users/${userId}/role`, { method: 'POST', body: { role } }),
  adminRemove: (userId) => request(`/admin/users/${userId}`, { method: 'DELETE' }),
  adminSetPermission: (userId, permission, granted) => request(`/admin/users/${userId}/permissions`, { method: 'POST', body: { permission, granted } }),
};

export default api;



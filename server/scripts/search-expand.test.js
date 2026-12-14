'use strict';
/**
 * Synonym expansion, salary relaxation, and jammed-reply cleanup.
 * Run: node scripts/search-expand.test.js
 */
const assert = require('assert');
const { expandTitleQueries, selectWithRelaxation, titleMatchesFamily } = require('../src/searchExpand');
const { jobMatchesFilters } = require('../src/intent');
const { preferStructuredReply, tidyAgentReply, replyLooksJammed } = require('../src/replyFormat');

const cyber = expandTitleQueries('cybersecurity').map((q) => q.toLowerCase());
for (const phrase of [
  'cybersecurity',
  'security analyst',
  'information security',
  'soc analyst',
  'security engineer',
  'grc',
  'iam',
  'cloud security',
  'penetration tester',
]) {
  assert.ok(cyber.includes(phrase), `missing synonym ${phrase}`);
}

const it = expandTitleQueries('IT').map((q) => q.toLowerCase());
for (const phrase of ['it', 'system administrator', 'network admin', 'it support', 'help desk']) {
  assert.ok(it.includes(phrase), `missing IT synonym ${phrase}`);
}

const both = expandTitleQueries('IT and Cybersecurity').map((q) => q.toLowerCase());
assert.ok(both.includes('security analyst'));
assert.ok(both.includes('system administrator'));
assert.ok(both.includes('it'));
assert.ok(both.includes('cybersecurity'));

assert.deepStrictEqual(expandTitleQueries('Registered Nurse'), ['Registered Nurse']);
assert.ok(titleMatchesFamily('SOC Analyst', 'Cybersecurity'));
assert.ok(!titleMatchesFamily('Warehouse Associate', 'Cybersecurity'));
assert.ok(!titleMatchesFamily('Auditor', 'IT'));

assert.strictEqual(
  jobMatchesFilters({ title: 'Security Analyst', workType: 'remote', location: 'Remote', salaryMin: null, salaryMax: null }, { salaryMin: 70000 }),
  true,
  'unknown salary stays',
);
assert.strictEqual(
  jobMatchesFilters({ title: 'Junior Analyst', salaryMax: 40000, workType: 'remote', location: 'Remote' }, { salaryMin: 80000 }),
  false,
  'listed pay under the floor is excluded',
);
assert.strictEqual(
  jobMatchesFilters({ title: 'Cloud Security Engineer', workType: 'hybrid', location: 'Seattle' }, { workType: 'remote', allowHybrid: true }),
  true,
);

{
  const jobs = [
    { title: 'Security Analyst', company: 'A', workType: 'remote', location: 'Remote', salaryMin: null, salaryMax: null, url: 'https://example.com/a', source: 'dice' },
    { title: 'Security Analyst', company: 'A', workType: 'remote', location: 'Remote', salaryMin: null, salaryMax: null, url: 'https://example.com/a', source: 'linkedin' },
    { title: 'Cloud Security Engineer', company: 'B', workType: 'hybrid', location: 'Seattle, WA', salaryMin: 110000, salaryMax: 140000, url: 'https://example.com/b', source: 'linkedin' },
    { title: 'Warehouse Associate', company: 'C', workType: 'remote', location: 'Remote', salaryMin: 80000, salaryMax: 90000, url: 'https://example.com/c', source: 'indeed' },
    { title: 'Junior Cybersecurity Analyst', company: 'D', workType: 'remote', location: 'Remote', salaryMin: 40000, salaryMax: 50000, url: 'https://example.com/d', source: 'simplyhired' },
  ];
  const picked = selectWithRelaxation(jobs, { query: 'Cybersecurity', salaryMin: 70000, workType: 'remote', few: 4 });
  assert.strictEqual(picked.jobs.length, 2, 'unknown-salary remote plus hybrid');
  assert.strictEqual(picked.jobs.filter((j) => j.url === 'https://example.com/a').length, 1, 'deduped');
  assert.ok(picked.jobs.some((j) => j.title === 'Security Analyst' && j.source === 'dice'));
  assert.ok(picked.jobs.some((j) => /cloud security/i.test(j.title)));
  assert.ok(!picked.jobs.some((j) => /warehouse/i.test(j.title)));
  assert.ok(!picked.jobs.some((j) => /junior/i.test(j.title)));
  assert.ok(picked.relaxed.some((s) => /don’t list a salary/.test(s)), picked.relaxed.join('|'));
  assert.ok(picked.relaxed.some((s) => /related titles/.test(s)), picked.relaxed.join('|'));
  assert.ok(picked.relaxed.some((s) => /hybrid/.test(s)), picked.relaxed.join('|'));
  assert.strictEqual(picked.includeHybrid, true);
}

{
  const strict = [
    { title: 'Cybersecurity Analyst', company: 'E', workType: 'remote', location: 'Remote', salaryMin: 90000, salaryMax: 120000, url: 'https://example.com/e' },
    { title: 'Cybersecurity Engineer', company: 'F', workType: 'remote', location: 'Remote', salaryMin: 100000, salaryMax: 130000, url: 'https://example.com/f' },
    { title: 'Cybersecurity Consultant', company: 'G', workType: 'remote', location: 'Remote', salaryMin: 95000, salaryMax: 125000, url: 'https://example.com/g' },
    { title: 'Cybersecurity Architect', company: 'H', workType: 'remote', location: 'Remote', salaryMin: 140000, salaryMax: 180000, url: 'https://example.com/h' },
    { title: 'Security Analyst', company: 'I', workType: 'remote', location: 'Remote', salaryMin: null, salaryMax: null, url: 'https://example.com/i' },
  ];
  const enough = selectWithRelaxation(strict, { query: 'Cybersecurity', salaryMin: 70000, workType: 'remote' });
  assert.strictEqual(enough.jobs.length, 4);
  assert.deepStrictEqual(enough.relaxed, []);
  assert.ok(enough.jobs.every((j) => /cybersecurity/i.test(j.title)));
}

const jammed = 'I found fresh options for IT, but still nothing for Cybersecurity at those filters: **IT - remote, $70,000+** : 2 postings found** 1. **Ferries System Administrator** - Washington State Department of Transportation Want me to: 1. Explain details for job 1?';
assert.strictEqual(replyLooksJammed(jammed), true);
const cleaned = preferStructuredReply(jammed, {
  reply: 'Here are 2 matches for IT and Cybersecurity (remote, $70,000+).\n\nI widened this search: included related titles.',
  jobs: [{ id: 'job_1', title: 'Security Analyst' }],
});
assert.match(cleaned, /Here are 2 matches/);
assert.match(cleaned, /\n\n/);
assert.doesNotMatch(cleaned, /postings found/i);
assert.doesNotMatch(cleaned, /want me to/i);
assert.strictEqual((cleaned.match(/\*\*/g) || []).length % 2, 0);

const balanced = tidyAgentReply('**Remote** roles\n\nSay “show more” for the rest.');
assert.match(balanced, /\*\*Remote\*\*/);
assert.match(balanced, /\n\n/);
const closed = tidyAgentReply('**hello');
assert.strictEqual(closed, '**hello**');

console.log('search expand OK');

// Chat turn: a remote cybersecurity / IT search at $70k must not come back empty.
const fs = require('fs');
const os = require('os');
const path = require('path');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'jobfinda-expand-'));
process.env.DATA_DIR = tmp;
process.env.DATABASE_PATH = path.join(tmp, 'jobfinda.db');
process.env.JWT_SECRET = 'expand-test-secret';
process.env.EMAIL_MODE = 'test';
process.env.JOB_PROVIDER = 'demo';
delete process.env.LLM_API_KEY;
delete process.env.MODEL_API_KEY;
delete process.env.OPENAI_API_KEY;
delete process.env.XAI_API_KEY;

const { initDb, getDb } = require('../src/db');
initDb();

(async () => {
  const auth = require('../src/auth');
  const { chatTurn, getProfileFor } = require('../src/agent');
  const user = await auth.signup({ email: 'expand@example.com', password: 'password123', name: 'Expand Tester' });
  const profile = getProfileFor(user.id, null);
  getDb().prepare(`UPDATE profiles SET role_title=?, industry=?, experience_years=?, location=?, work_type=?, salary_min=? WHERE id=?`)
    .run('Cybersecurity', 'cybersecurity', 6, 'Remote', 'remote', 70000, profile.id);

  const turn = await chatTurn({
    userId: user.id,
    message: 'I want to apply for IT jobs and cybersecurity jobs',
  });
  assert.strictEqual(turn.intent, 'search');
  assert.ok(turn.jobs.length > 0, 'remote cybersecurity/IT at $70k+ should not be empty');
  assert.ok(/\n/.test(turn.reply), turn.reply);
  assert.doesNotMatch(turn.reply, /want me to/i);
  assert.strictEqual((turn.reply.match(/\*\*/g) || []).length % 2, 0);
  assert.match(turn.reply, /related titles|don’t list a salary|salary/i);
  for (const job of turn.jobs) {
    assert.ok(job.title && job.company && job.source, JSON.stringify(job));
    const top = job.salaryMax || job.salaryMin;
    if (top != null) assert.ok(Number(top) >= 70000, `${job.title} listed ${top}`);
    const remote = job.workType === 'remote' || /remote/i.test(job.location || '');
    const hybrid = job.workType === 'hybrid' || /hybrid/i.test(job.location || '');
    assert.ok(remote || hybrid, job.title);
  }
  assert.ok(turn.jobs.some((job) => job.salaryMin == null && job.salaryMax == null), 'keeps unknown salary');
  const urls = turn.jobs.map((job) => job.url);
  assert.strictEqual(new Set(urls).size, urls.length, 'deduped');
  console.log(`chat search OK — ${turn.jobs.length} jobs`);
  console.log(turn.reply);
})().catch((err) => {
  console.error('SEARCH EXPAND FAILED:', err);
  process.exit(1);
});

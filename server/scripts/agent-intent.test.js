'use strict';
/**
 * Intent parser and follow-up handling.
 * Run: node scripts/agent-intent.test.js
 * The rules-path cases use a temp database and the demo job provider.
 * The Muse Spark case mocks fetch and never calls a real model.
 */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { interpretLocally, extractSearch, jobMatchesFilters } = require('../src/intent');
const { llmConfig, CHAT_TIMEOUT_MS, MIN_MAX_TOKENS } = require('../src/llm');
assert.ok(CHAT_TIMEOUT_MS >= 45000, 'chat timeout should be about 45s');
assert.ok(MIN_MAX_TOKENS >= 4000, 'max_tokens floor');

function slotsOf(message) {
  return interpretLocally(message);
}

// --- parser: the two production examples ---
{
  const parsed = slotsOf('Find me fresh Apply For Cybersecurity Middle Level jobs');
  assert.strictEqual(parsed.intent, 'search');
  assert.strictEqual(parsed.slots.roleTitle, 'Cybersecurity');
  assert.strictEqual(parsed.slots.seniority, 'mid');
  assert.ok(!parsed.slots.roleTitle || !/apply|fresh|middle|level|jobs/i.test(parsed.slots.roleTitle));
  const extracted = extractSearch('Apply For Cybersecurity Middle Level');
  assert.strictEqual(extracted.query, 'Cybersecurity');
  assert.strictEqual(extracted.seniority, 'mid');
}

{
  const follow = slotsOf('show me the 19 jobs');
  assert.strictEqual(follow.intent, 'show_results');
  assert.ok(!follow.slots.roleTitle, 'a count must not become the search query');
  assert.notStrictEqual(follow.slots.roleTitle, '19');
}

{
  const bare = slotsOf('19');
  assert.notStrictEqual(bare.intent, 'search');
  assert.ok(!bare.slots.roleTitle);
  assert.strictEqual(extractSearch('19').query, null);
  assert.strictEqual(extractSearch('show me 19').query, null);
}

// --- other follow-ups and intents ---
assert.strictEqual(slotsOf('show them').intent, 'show_results');
assert.strictEqual(slotsOf('list them').intent, 'show_results');
assert.strictEqual(slotsOf('show more').slots.page, 'more');
assert.strictEqual(slotsOf('the first one').intent, 'job_details');
assert.strictEqual(slotsOf('the first one').slots.index, 1);
assert.strictEqual(slotsOf('tell me about job 3').intent, 'job_details');
assert.strictEqual(slotsOf('tell me about job 3').slots.index, 3);
assert.strictEqual(slotsOf('only remote').intent, 'refine');
assert.strictEqual(slotsOf('only remote').slots.workType, 'remote');
assert.strictEqual(slotsOf('higher salary').intent, 'refine');
assert.strictEqual(slotsOf('higher salary').slots.salaryDirection, 'higher');
assert.strictEqual(slotsOf('apply to the first 5').intent, 'prepare_applications');
assert.strictEqual(slotsOf('apply to the first 5').slots.count, 5);
assert.strictEqual(slotsOf('prepare application for job 2').slots.indexes[0], 2);

{
  const it = slotsOf('find remote IT support jobs');
  assert.strictEqual(it.intent, 'search');
  assert.strictEqual(it.slots.roleTitle, 'IT Support');
  assert.strictEqual(it.slots.workType, 'remote');
}

assert.strictEqual(slotsOf('What should I do next?').intent, 'next_steps');
assert.strictEqual(slotsOf('How are my applications doing?').intent, 'applications');
assert.strictEqual(slotsOf('How many credits do I have?').intent, 'credits');
assert.strictEqual(slotsOf('hello').intent, 'greeting');
assert.strictEqual(slotsOf('thanks').intent, 'thanks');
assert.strictEqual(slotsOf('tailor my resume for cybersecurity').intent, 'tailor');
assert.strictEqual(slotsOf('Where is my resume?').intent, 'resume');
assert.strictEqual(slotsOf('How do I negotiate salary?').intent, 'career');
assert.strictEqual(slotsOf('show me cybersecurity jobs').intent, 'search');
assert.strictEqual(slotsOf('show me cybersecurity jobs').slots.roleTitle, 'Cybersecurity');

assert.strictEqual(jobMatchesFilters({ title: 'Senior Cybersecurity Analyst', workType: 'remote', location: 'Remote' }, { seniority: 'mid' }), false);
assert.strictEqual(jobMatchesFilters({ title: 'Cybersecurity Analyst', workType: 'remote', location: 'Remote' }, { seniority: 'mid', workType: 'remote' }), true);
assert.strictEqual(jobMatchesFilters({ title: 'Junior Analyst', salaryMax: 40000 }, { salaryMin: 80000 }), false);

// --- LLM config: Muse Spark, xAI default, MODEL_API_KEY alias ---
{
  const prev = {
    LLM_API_KEY: process.env.LLM_API_KEY,
    MODEL_API_KEY: process.env.MODEL_API_KEY,
    OPENAI_API_KEY: process.env.OPENAI_API_KEY,
    XAI_API_KEY: process.env.XAI_API_KEY,
    LLM_BASE_URL: process.env.LLM_BASE_URL,
    LLM_MODEL: process.env.LLM_MODEL,
  };
  delete process.env.LLM_API_KEY;
  delete process.env.OPENAI_API_KEY;
  delete process.env.XAI_API_KEY;
  delete process.env.LLM_MODEL;
  process.env.MODEL_API_KEY = 'LLM_123_secret';
  process.env.LLM_BASE_URL = 'https://api.meta.ai/v1';
  const muse = llmConfig();
  assert.strictEqual(muse.apiKey, 'LLM_123_secret');
  assert.strictEqual(muse.baseUrl, 'https://api.meta.ai/v1');
  assert.strictEqual(muse.model, 'muse-spark-1.3');

  delete process.env.MODEL_API_KEY;
  delete process.env.LLM_BASE_URL;
  process.env.XAI_API_KEY = 'xai-test';
  const xai = llmConfig();
  assert.strictEqual(xai.baseUrl, 'https://api.x.ai/v1');
  assert.strictEqual(xai.model, 'grok-4');

  for (const [k, v] of Object.entries(prev)) {
    if (v == null) delete process.env[k];
    else process.env[k] = v;
  }
}

console.log('parser OK');

// --- chat turns against a temp DB ---
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'jobfinda-intent-'));
process.env.DATA_DIR = tmp;
process.env.DATABASE_PATH = path.join(tmp, 'jobfinda.db');
process.env.JWT_SECRET = 'intent-test-secret';
process.env.EMAIL_MODE = 'test';
process.env.JOB_PROVIDER = 'demo';
delete process.env.LLM_API_KEY;
delete process.env.MODEL_API_KEY;
delete process.env.OPENAI_API_KEY;
delete process.env.XAI_API_KEY;
delete process.env.LLM_BASE_URL;
delete process.env.LLM_MODEL;

const { initDb, getDb } = require('../src/db');
initDb();
const auth = require('../src/auth');
const { chatTurn } = require('../src/agent');
const { getBalance } = require('../src/credits');

function threadOf(userId) {
  const row = getDb().prepare('SELECT chat_state FROM profiles WHERE user_id=?').get(userId);
  return JSON.parse(row.chat_state || '{}').thread || {};
}

(async () => {
  const user = await auth.signup({ email: 'intent@example.com', password: 'password123', name: 'Intent Tester' });

  const advice = await chatTurn({ userId: user.id, message: 'What should I do next?' });
  assert.strictEqual(advice.intent, 'next_steps');
  assert.ok(!/I found \d+ matching jobs/i.test(advice.reply), advice.reply);

  const search = await chatTurn({ userId: user.id, message: 'find remote IT support jobs' });
  assert.strictEqual(search.intent, 'search');
  assert.strictEqual(search.profile.roleTitle, 'IT Support');
  assert.strictEqual(search.profile.workType, 'remote');
  assert.ok(/IT Support/i.test(search.reply), search.reply);
  assert.notStrictEqual(advice.reply, search.reply);
  assert.ok(!/Looking for remote IT Support\. I found/i.test(search.reply), search.reply);

  const first = await chatTurn({ userId: user.id, message: 'Find me fresh Apply For Cybersecurity Middle Level jobs' });
  assert.strictEqual(first.intent, 'search');
  assert.strictEqual(first.profile.roleTitle, 'Cybersecurity');
  assert.ok(/cybersecurity/i.test(first.reply), first.reply);
  assert.ok(/mid-level/i.test(first.reply), first.reply);
  assert.ok(!/apply for/i.test(first.reply), first.reply);
  assert.ok(Array.isArray(first.jobs));
  const saved = threadOf(user.id);
  assert.strictEqual(saved.query, 'Cybersecurity');
  assert.strictEqual(saved.seniority, 'mid');

  const again = await chatTurn({ userId: user.id, message: 'show me the 19 jobs' });
  assert.strictEqual(again.intent, 'show_results');
  assert.strictEqual(again.profile.roleTitle, 'Cybersecurity');
  assert.ok(!/looking for remote 19/i.test(again.reply), again.reply);
  assert.notStrictEqual(threadOf(user.id).query, '19');
  assert.strictEqual(threadOf(user.id).query, 'Cybersecurity');

  const numbered = await chatTurn({ userId: user.id, message: '19' });
  assert.notStrictEqual(numbered.intent, 'search');
  assert.strictEqual(threadOf(user.id).query, 'Cybersecurity');

  // A search that hits the demo board, then follow-ups on those ids.
  const listed = await chatTurn({ userId: user.id, message: 'find customer support jobs' });
  assert.strictEqual(listed.intent, 'search');
  assert.ok(listed.jobs.length >= 1, 'demo customer support job');
  assert.ok(listed.jobs[0].title);
  assert.ok(listed.jobs[0].company);
  assert.ok(listed.jobs[0].listIndex);
  const shown = await chatTurn({ userId: user.id, message: 'show them' });
  assert.strictEqual(shown.intent, 'show_results');
  assert.strictEqual(shown.jobs[0].id, listed.jobs[0].id);
  const listedThem = await chatTurn({ userId: user.id, message: 'list them' });
  assert.strictEqual(listedThem.intent, 'show_results');
  const detail = await chatTurn({ userId: user.id, message: 'the first one' });
  assert.strictEqual(detail.intent, 'job_details');
  assert.ok(detail.jobs.length === 1);
  assert.strictEqual(detail.jobs[0].id, listed.jobs[0].id);
  const job3 = await chatTurn({ userId: user.id, message: 'tell me about job 3' });
  assert.notStrictEqual(job3.intent, 'search');
  assert.strictEqual(threadOf(user.id).query, 'Customer Support');

  const remoteOnly = await chatTurn({ userId: user.id, message: 'only remote' });
  assert.strictEqual(remoteOnly.intent, 'refine');
  assert.strictEqual(threadOf(user.id).query, 'Customer Support');
  assert.strictEqual(threadOf(user.id).workType, 'remote');
  for (const job of remoteOnly.jobs) {
    assert.ok(job.workType === 'remote' || /remote/i.test(job.location || ''));
  }

  const before = getBalance(user.id);
  const prep = await chatTurn({ userId: user.id, message: 'apply to the first 5' });
  assert.strictEqual(prep.intent, 'prepare_applications');
  assert.ok(/approve|submitted/i.test(prep.reply));
  assert.ok(/nothing has been submitted|wasn’t submitted|not been submitted|was not submitted|nothing has been/i.test(prep.reply) || /Nothing has been submitted/i.test(prep.reply), prep.reply);
  assert.strictEqual(getBalance(user.id), before, 'preparing must not charge credits');
  const apps = getDb().prepare('SELECT status FROM applications WHERE user_id=?').all(user.id);
  assert.ok(apps.length >= 1);
  assert.ok(apps.every((a) => a.status !== 'submitted'), 'chat must not submit');
  const prepAgain = await chatTurn({ userId: user.id, message: 'apply to the first 5' });
  const appsAfter = getDb().prepare('SELECT id, status FROM applications WHERE user_id=?').all(user.id);
  assert.strictEqual(appsAfter.length, apps.length, 'second prepare must not duplicate rows');
  assert.ok(appsAfter.every((a) => a.status !== 'submitted'));
  assert.strictEqual(prepAgain.intent, 'prepare_applications');

  const pay = await chatTurn({ userId: user.id, message: 'higher salary' });
  assert.strictEqual(pay.intent, 'refine');
  assert.strictEqual(threadOf(user.id).query, 'Customer Support');
  const more = await chatTurn({ userId: user.id, message: 'show more' });
  assert.strictEqual(more.intent, 'show_results');
  assert.notStrictEqual(more.intent, 'search');

  const hi = await chatTurn({ userId: user.id, message: 'hello' });
  const ty = await chatTurn({ userId: user.id, message: 'thanks' });
  const credits = await chatTurn({ userId: user.id, message: 'what does it cost?' });
  const career = await chatTurn({ userId: user.id, message: 'how do I prepare for an interview?' });
  const unknown = await chatTurn({ userId: user.id, message: 'blorp the flux capacitor' });
  assert.strictEqual(hi.intent, 'greeting');
  assert.strictEqual(ty.intent, 'thanks');
  assert.strictEqual(credits.intent, 'credits');
  assert.ok(/\$19/.test(credits.reply) && /\$49/.test(credits.reply) && /\$99/.test(credits.reply));
  assert.ok(!/naira|paystack/i.test(credits.reply));
  assert.strictEqual(career.intent, 'career');
  assert.strictEqual(unknown.intent, 'clarify');
  const replies = [hi.reply, ty.reply, credits.reply, career.reply, unknown.reply, first.reply];
  assert.ok(new Set(replies).size === replies.length, 'different intents should not share one template');

  // Muse Spark tool calling, then a transport error falls back to the rules reader.
  process.env.LLM_API_KEY = 'LLM_42_secret';
  process.env.LLM_BASE_URL = 'https://api.meta.ai/v1';
  process.env.LLM_MODEL = 'muse-spark-1.3';
  const originalFetch = global.fetch;
  let calls = 0;
  global.fetch = async (url, opts) => {
    calls += 1;
    const body = JSON.parse(opts.body);
    assert.strictEqual(url, 'https://api.meta.ai/v1/chat/completions');
    assert.strictEqual(body.model, 'muse-spark-1.3');
    assert.ok(body.max_tokens == null || body.max_tokens >= 4000, 'max_tokens must be omitted or at least 4000');
    assert.ok(String(opts.headers.Authorization).includes('LLM_42_secret'));
    assert.ok(body.tools.some((tool) => tool.function && tool.function.name === 'search_jobs'));
    assert.ok(body.tools.some((tool) => tool.function.name === 'prepare_applications'));
    assert.ok(body.messages.some((m) => m.role === 'system' && /resume|Profile/i.test(m.content)));
    if (calls === 1) {
      return {
        ok: true,
        json: async () => ({
          choices: [{
            message: {
              role: 'assistant',
              content: null,
              tool_calls: [{
                id: 'call_search',
                type: 'function',
                function: { name: 'search_jobs', arguments: JSON.stringify({ query: 'Apply For Cybersecurity Middle Level', seniority: 'mid' }) },
              }],
            },
          }],
        }),
      };
    }
    return {
      ok: true,
      json: async () => ({
        choices: [{ message: { role: 'assistant', content: 'I looked up mid-level cybersecurity roles for you.' } }],
      }),
    };
  };

  const museUser = await auth.signup({ email: 'muse@example.com', password: 'password123', name: 'Muse Tester' });
  const muse = await chatTurn({ userId: museUser.id, message: 'Find me fresh Apply For Cybersecurity Middle Level jobs' });
  assert.strictEqual(calls, 2);
  assert.ok(/cybersecurity/i.test(muse.reply), muse.reply);
  assert.strictEqual(threadOf(museUser.id).query, 'Cybersecurity');
  assert.strictEqual(threadOf(museUser.id).seniority, 'mid');
  assert.ok(muse.reply !== 'Looking for remote Apply For Cybersecurity Middle Level. I found 19 matching jobs.');

  global.fetch = async () => { throw new Error('network down'); };
  const fell = await chatTurn({ userId: museUser.id, message: 'show me the 19 jobs' });
  assert.strictEqual(fell.intent, 'show_results');
  assert.strictEqual(threadOf(museUser.id).query, 'Cybersecurity');
  assert.ok(!/looking for remote 19/i.test(fell.reply), fell.reply);

  global.fetch = async () => ({
    ok: true,
    json: async () => ({ choices: [{ message: { role: 'assistant', content: null } }] }),
  });
  const blank = await chatTurn({ userId: museUser.id, message: 'find remote nurse jobs' });
  assert.strictEqual(blank.intent, 'search');
  assert.strictEqual(blank.profile.roleTitle, 'Nurse');
  assert.ok(/nurse/i.test(blank.reply), blank.reply);
  assert.ok(!/content null|reasoning/i.test(blank.reply));
  assert.strictEqual(threadOf(museUser.id).query, 'Nurse');

  global.fetch = originalFetch;
  delete process.env.LLM_API_KEY;
  delete process.env.LLM_BASE_URL;
  delete process.env.LLM_MODEL;

  console.log('follow-ups OK');
  console.log(`\nINTENT OK — temp data dir: ${tmp}`);
})().catch((err) => {
  console.error('INTENT FAILED:', err);
  process.exit(1);
});

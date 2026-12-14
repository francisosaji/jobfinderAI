'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { matchesQuery, filterAndRank } = require('../src/ats/sources');
const { parseAshbyBoard, parseGreenhouseBoard, isUsPosting } = require('../src/ats/parse');
const { expandTitleQueries } = require('../src/searchExpand');

function job(partial) {
  return {
    company: 'Example',
    location: 'Remote (US)',
    workType: 'remote',
    url: `https://example.com/${partial.title}`,
    description: partial.description || 'A long description that mentions security, analyst, and software in passing.',
    ...partial,
  };
}

test('title match requires every query word or a synonym phrase, not a description hit', () => {
  const analyst = job({ title: 'Security Analyst' });
  const sdet = job({ title: 'SDET', location: 'Noida, India', workType: 'onsite', description: 'security analyst tools and IT security reviews' });
  const oneWord = job({ title: 'Security Operations Intern', description: 'analyst' });
  assert.equal(matchesQuery(analyst, 'security analyst'), true);
  assert.equal(matchesQuery(sdet, 'security analyst'), false);
  assert.equal(matchesQuery(oneWord, 'security analyst'), false);
  assert.equal(matchesQuery(job({ title: 'SOC Analyst' }), 'cybersecurity'), true);
  assert.equal(matchesQuery(job({ title: 'IT Security Analyst' }), 'IT Security'), true);
});

test('remote security analyst drops non-remote and foreign jobs, and ranks hands-on US titles first', () => {
  const jobs = [
    job({ title: 'SDET', location: 'Noida, India', workType: 'onsite', url: 'https://example.com/sdet' }),
    job({ title: 'Product Manager AI Security Operations', location: 'Remote (US)', workType: 'remote', url: 'https://example.com/pm' }),
    job({ title: 'Senior Technical Success Manager', location: 'Remote (US)', workType: 'remote', description: 'security', url: 'https://example.com/csm' }),
    job({ title: 'Senior Cloud Product Security Engineer', location: 'Remote, United States', workType: 'remote', url: 'https://example.com/pse' }),
    job({ title: 'Security Analyst', location: 'Remote (US)', workType: 'remote', url: 'https://example.com/sa' }),
    job({ title: 'Security Analyst', location: 'London, UK', workType: 'remote', url: 'https://example.com/uk' }),
    job({ title: 'Office Manager', location: 'Austin, TX', workType: 'onsite', description: 'security analyst for the badge office', url: 'https://example.com/office' }),
  ];
  for (let i = 0; i < 30; i++) {
    jobs.push(job({
      title: `Software Engineer ${i}`,
      description: 'security',
      location: 'Remote (US)',
      workType: 'remote',
      url: `https://example.com/eng-${i}`,
    }));
  }
  const ranked = filterAndRank(jobs, { query: 'security analyst', location: 'Remote', workType: 'remote', limit: 25 });
  assert.ok(ranked.length > 0 && ranked.length <= 25);
  assert.equal(ranked.some((row) => row.title === 'SDET'), false);
  assert.equal(ranked.some((row) => row.title === 'Office Manager'), false);
  assert.equal(ranked.some((row) => row.title === 'Senior Technical Success Manager'), false);
  assert.equal(ranked[0].title, 'Security Analyst');
  assert.match(ranked[0].location, /US|United States/i);
  const productAt = ranked.findIndex((row) => /Product Security Engineer/i.test(row.title));
  const analystAt = ranked.findIndex((row) => row.title === 'Security Analyst' && /US/.test(row.location));
  if (productAt !== -1) assert.ok(analystAt < productAt, 'hands-on analyst ranks above product security');
  const londonAt = ranked.findIndex((row) => /London/.test(row.location));
  if (londonAt !== -1) assert.ok(analystAt !== -1 && analystAt < londonAt, 'US remote ranks ahead of a foreign remote');
});

test('a remote request does not keep an on-site job just because the query said Remote', () => {
  const ranked = filterAndRank([
    job({ title: 'Security Analyst', location: 'Noida, India', workType: 'onsite', url: 'https://example.com/noida' }),
    job({ title: 'Security Analyst', location: 'Austin, TX', workType: 'onsite', url: 'https://example.com/austin' }),
    job({ title: 'Security Analyst', location: 'Remote (US)', workType: 'remote', url: 'https://example.com/remote' }),
  ], { query: 'security analyst', location: 'Remote', limit: 25 });
  assert.deepEqual(ranked.map((row) => row.url), ['https://example.com/remote']);
});

test('results are ranked before the per-source cap, so a late good title beats an early weak one', () => {
  const jobs = [];
  for (let i = 0; i < 30; i++) {
    jobs.push(job({ title: 'Product Security Analyst', location: 'Remote (US)', workType: 'remote', url: `https://example.com/coord-${i}` }));
  }
  jobs.push(job({ title: 'Security Analyst', location: 'Remote (US)', workType: 'remote', url: 'https://example.com/last' }));
  const ranked = filterAndRank(jobs, { query: 'security analyst', location: 'Remote', limit: 5 });
  assert.equal(ranked.length, 5);
  assert.equal(ranked[0].url, 'https://example.com/last');
});

test('Remote - Noida is not treated as a US posting', () => {
  assert.equal(isUsPosting('Remote - Noida'), false);
  assert.equal(isUsPosting('Noida, India'), false);
  assert.equal(isUsPosting('Remote (US)'), true);
  const parsed = parseGreenhouseBoard({
    jobs: [
      { id: 1, title: 'SDET', absolute_url: 'https://boards.greenhouse.io/acme/jobs/1', location: { name: 'Remote - Noida' }, content: 'security' },
      { id: 2, title: 'Security Analyst', absolute_url: 'https://boards.greenhouse.io/acme/jobs/2', location: { name: 'Remote, United States' }, content: 'SOC' },
    ],
  }, { token: 'acme', company: 'Acme' });
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].title, 'Security Analyst');
});

test('salary bands annualize hourly pay and drop mixed-unit ranges', () => {
  const hourly = parseAshbyBoard({
    jobs: [{
      id: 'h', title: 'Security Analyst', location: 'Remote (US)', isRemote: true,
      applyUrl: 'https://jobs.ashbyhq.com/acme/h/application',
      compensation: { compensationTiers: [{ components: [{ compensationType: 'Salary', interval: '1 HOUR', minValue: 45, maxValue: 60 }] }] },
    }],
  }, { token: 'acme', company: 'Acme' });
  assert.equal(hourly[0].salaryMin, 45 * 2080);
  assert.equal(hourly[0].salaryMax, 60 * 2080);

  const mixed = parseAshbyBoard({
    jobs: [{
      id: 'm', title: 'Security Analyst', location: 'Remote (US)', isRemote: true,
      applyUrl: 'https://jobs.ashbyhq.com/acme/m/application',
      compensation: { compensationTiers: [{ components: [{ minValue: 28560, maxValue: 178500 }] }] },
    }],
  }, { token: 'acme', company: 'Acme' });
  assert.equal(mixed[0].salaryMin, null);
  assert.equal(mixed[0].salaryMax, null);

  const withEquity = parseAshbyBoard({
    jobs: [{
      id: 'e', title: 'Security Engineer', location: 'Austin, TX', isRemote: false,
      applyUrl: 'https://jobs.ashbyhq.com/acme/e/application',
      compensation: {
        compensationTiers: [{
          components: [
            { compensationType: 'Equity', interval: '1 YEAR', minValue: 1000, maxValue: 8000 },
            { compensationType: 'Salary', interval: '1 YEAR', minValue: 140000, maxValue: 180000 },
          ],
        }],
      },
    }],
  }, { token: 'acme', company: 'Acme' });
  assert.equal(withEquity[0].salaryMin, 140000);
  assert.equal(withEquity[0].salaryMax, 180000);
});

test('IT Security expands to security titles, not help desk', () => {
  const titles = expandTitleQueries('IT Security').map((q) => q.toLowerCase());
  assert.ok(titles.includes('security analyst'));
  assert.ok(titles.includes('soc analyst'));
  assert.equal(titles.includes('help desk'), false);
});

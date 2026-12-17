'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {mapFields} = require('../src/ats/mapFields');
const choices = ['Yes','No'];
function map(label, savedAnswers, options=choices) {
  return mapFields([{label, required:true, type:'select', options:options.map((label,i)=>({label,value:String(i)}))}],{savedAnswers});
}
test('reuse only the matching US screening preference',()=>{
  const saved={reuse_us_citizen:'No',reuse_us_authorized:'Yes',reuse_us_sponsor:'No'};
  assert.equal(map('Are you a U.S. citizen? *',saved).answers[0].value,'No');
  assert.equal(map('Are you legally authorized to work in the United States?',saved).answers[0].value,'Yes');
  assert.equal(map('Will you now or in the future require visa sponsorship in the US?',saved).answers[0].value,'No');
  for(const label of ['Are you a US citizen or permanent resident?', 'Are you a Canadian citizen?', 'Are you authorized to work in Canada?', 'Are you a citizen of Germany?'])
    assert.equal(map(label,saved).unknownRequired.length,1);
  assert.equal(map('Are you a US citizen?',{}).unknownRequired.length,1);
  assert.equal(map('Are you a US citizen?',saved,['No visa required','Yes, permanent resident']).unknownRequired.length,1);
});
test('gender uses exact choices only and per-job answers take precedence',()=>{
  const saved={reuse_gender:'Male'};
  assert.equal(map('Gender',saved,['Female','Male']).answers[0].value,'Male');
  assert.equal(map('Gender',saved,['Female']).answers.length,0);
  assert.equal(map('Gender',{},['Male','Female','Prefer not to say']).answers[0].value,'Prefer not to say');
  assert.equal(map('Gender',{},['I self-identify as','Male']).answers.length,0);
  assert.equal(map('Gender',{...saved,'q:gender':'Other'},['Other','Male']).answers[0].value,'Other');
});
test('a generic saved authorization is not US-specific consent',()=>{
  const prompt='Are you authorized to work in the United States?';
  assert.equal(map(prompt,{work_authorization:'Yes'}).unknownRequired.length,1);
  assert.equal(map(prompt,{'q:us_authorization_reply':'No',reuse_us_authorized:'Yes'}).answers[0].value,'No');
});

test('reuse only unambiguous preferences and matching units', () => {
  const savedAnswers = {reuse_salary_usd:'90000', reuse_notice:'14', reuse_years:'5',
    reuse_education:'MBA', reuse_certifications:'AWS', reuse_relocate:'Yes', reuse_ethnicity:'No'};
  const field = label => mapFields([{label, required:true, type:'text'}], {savedAnswers}).answers[0]?.value;
  assert.equal(field('Desired annual base salary (USD)'), '90000');
  assert.equal(field('Notice period (days)'), '14');
  assert.equal(field('Total years of experience'), '5');
  assert.equal(field('Highest degree earned'), 'MBA');
  assert.equal(field('Professional certifications'), 'AWS');
  assert.equal(map('Are you willing to relocate?', savedAnswers).answers[0].value,'Yes');
  assert.equal(map('Are you Hispanic or Latino?', savedAnswers).answers[0].value,'No');
  for (const label of ['Expected annual salary (CAD)','Total years of experience in nursing',
    'Notice period in weeks','Are you willing to relocate to London?','Are you Hispanic or Latino?'])
    assert.equal(field(label),undefined);
});

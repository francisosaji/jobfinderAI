const {test} = require('node:test');
const assert = require('node:assert/strict');
const {mapFields,questionKey} = require('../src/ats/mapFields');
const {validContact} = require('../src/ats/contact');
test('signature, interview and messaging consent stay separate from contact data',()=>{
  const questions = ['Electronic signature: please sign with first name and last name',
    'How we interview: maintain confidentiality and authenticity',
    'Consent to receive text messages on your mobile phone',
    'Do you have capacity to travel?'].map(label=>({label,required:true}));
  for (const q of questions) assert.match(questionKey(q),/^q:/);
  const result=mapFields(questions,{name:'Example Applicant',phone:'+1 202 555 0100',location:'Indianapolis'});
  assert.equal(result.answers.length,0);
  assert.equal(result.unknownRequired.length,4);
});
test('bad legacy contact data is never inserted, valid details still work',()=>{
  const qs = ['Phone','Location (City)'].map(label=>({label,required:true}));
  const invalid={phone:'Yes - I consent to receiving text messages',location:'I agree to these expectations'};
  for(const [k,v] of Object.entries(invalid)) assert.equal(validContact(k,v),false);
  assert.equal(mapFields(qs,{...invalid,savedAnswers:invalid}).answers.length,0);
  assert.deepEqual(mapFields(qs,{phone:'+1 (202) 555-0100',location:'Indianapolis, IN'}).answers.map(a=>a.key),['phone','location']);
});

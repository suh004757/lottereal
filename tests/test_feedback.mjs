import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {feedbackSource,validateFeedback} from '../public/jamsilsari/js/feedbackModel.mjs';
import {parseAdminDeepLink} from '../public/js/adminDeepLinks.mjs';

test('accepts only an opinion type and 5–500 normalized characters',() => {
  assert.equal(validateFeedback('__proto__','예시 의견입니다').error,'kind');
  assert.equal(validateFeedback('praise','  네\u0001 글자  ').error,'length');
  assert.equal(validateFeedback('praise','가'.repeat(501)).error,'length');
  assert.equal(validateFeedback('praise','💬'.repeat(500)).p_content.length,1000);
  assert.equal(validateFeedback('praise','  좋은\t의견\u0085입니다  ').p_content,'좋은 의견입니다');
});

test('rejects 9–11 digit runs with or without spaces, hyphens and controls',() => {
  for (const number of ['000000000','000-000-0000','000 0000\t0000','00\u001f0000000']) {
    assert.equal(validateFeedback('praise',`예시 ${number}입니다`).error,'phone');
  }
  for (const number of ['00000000','000000000000','0000, 00000']) {
    assert.equal(validateFeedback('praise',`예시 ${number}입니다`).p_kind,'praise');
  }
});

test('all footer links use only allowlisted pages and private links send no referrer',() => {
  const dir = new URL('../public/jamsilsari/',import.meta.url);
  for (const file of readdirSync(dir).filter(name => name.endsWith('.html'))) {
    const page = file.replace('.html','');
    const html = readFileSync(new URL(file,dir),'utf8');
    const footer = html.match(/<footer\b[^>]*>[\s\S]*<\/footer>/)[0];
    if (['status','inquiry','owner-check','invite','office-invite','building','visit','office-join','contract-check'].includes(page)) {
      assert.match(footer,/href="feedback\.html" rel="noreferrer" referrerpolicy="no-referrer"/);
      assert.equal(feedbackSource(page),null);
    } else {
      assert.ok(footer.includes(`href="feedback.html?from=${page}" rel="noreferrer"`));
      assert.equal(feedbackSource(page),page);
    }
  }
  assert.equal(validateFeedback('praise','예시 의견입니다','listing?id=example').p_from,null);
  assert.equal(parseAdminDeepLink('#site-feedback').section,'site-feedback');
});

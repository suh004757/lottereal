import test from 'node:test';
import assert from 'node:assert/strict';
import {mountAdminJointLedger} from '../public/js/adminJointLedger.mjs';

class FakeNode {
  constructor(tag) {
    this.tagName = tag.toUpperCase();
    this.children = [];
    this.attributes = {};
    this.dataset = {};
    this.listeners = {};
    this.textContent = '';
    this.value = '';
    this.checked = false;
    this.disabled = false;
    this.hidden = false;
  }
  append(...items) { this.children.push(...items.filter(item => item !== null)); }
  replaceChildren(...items) { this.children = items; }
  setAttribute(name, value) {
    this.attributes[name] = String(value);
    if (name === 'name') this.name = String(value);
    if (name === 'type') this.type = String(value);
    if (name === 'hidden') this.hidden = true;
  }
  removeAttribute(name) { delete this.attributes[name]; }
  addEventListener(name, listener) { this.listeners[name] = listener; }
  matches(selector) { return selector === '[data-admin-joint-ledger]' && Object.hasOwn(this.attributes, 'data-admin-joint-ledger'); }
  querySelector(selector) { return find(this, node => node !== this && node.matches(selector)); }
  focus() { this.focused = true; }
  get elements() {
    const controls = [];
    walk(this, node => { if (node !== this && node.name) controls.push(node); });
    return controls;
  }
}
function walk(node, visit) {
  if (!(node instanceof FakeNode)) return;
  visit(node);
  node.children.forEach(child => walk(child, visit));
}
function find(root, predicate) {
  let found;
  walk(root, node => { if (!found && predicate(node)) found = node; });
  return found;
}
function tick() { return new Promise(resolve => setTimeout(resolve, 0)); }

function setup(t, rows) {
  const previous = globalThis.document;
  globalThis.document = {createElement: tag => new FakeNode(tag)};
  t.after(() => { globalThis.document = previous; });
  const host = new FakeNode('div');
  host.setAttribute('data-admin-joint-ledger', '');
  const calls = [];
  const client = {rpc: async (name, args) => {
    calls.push([name, args]);
    if (name === 'pf_admin_joint_list') return {data: rows, error: null};
    return {data: true, error: null};
  }};
  return {host, calls, client};
}

const allowed = {
  id: 'joint-1', transaction_type: 'sale', neighborhood: '잠실동', name: '잠실주공', sale_price: 210000,
  deposit: null, monthly_rent: null, source_office: '이웃부동산', received_on: '2026-12-20', status: 'available',
  area: '84.8', floor: '10층', move_in: '협의', source_phone: '02-000-0000', memo: '가격 협의',
  consent: 'allowed', consent_on: '2026-12-20', consent_method: 'phone', photo_allowed: true,
  hidden_at: null, listing_id: null, needs_review: false
};

test('loads through the joint-list RPC and only eligible rows prefill the parent editor', async t => {
  const blocked = {...allowed, id: 'joint-2', name: '확인중 매물', status: 'checking', consent: 'unchecked'};
  const {host, calls, client} = setup(t, [allowed, blocked]);
  const prefilled = [];
  const module = mountAdminJointLedger({root: host, client, onPrefill: row => prefilled.push(row.id)});
  await module.load();
  assert.deepEqual(calls[0], ['pf_admin_joint_list', undefined]);
  const publishButtons = [];
  walk(host, node => { if (node.textContent === '손님에게 보낼 화면 만들기') publishButtons.push(node); });
  assert.equal(publishButtons.length, 1, 'a listing without consent offers no button, only what is missing');
  assert.ok(find(host, node => node.textContent.startsWith('집주인이 공개를 허락하면')));
  publishButtons[0].listeners.click();
  assert.deepEqual(prefilled, ['joint-1']);
});

test('save sends the exact RPC envelope and strips irrelevant prices', async t => {
  const {host, calls, client} = setup(t, [allowed]);
  const module = mountAdminJointLedger({root: host, client});
  await module.load();
  const form = find(host, node => node.tagName === 'FORM' && node.attributes['aria-label'] !== '받은 매물 기록하기');
  assert.ok(form);
  const byName = Object.fromEntries(form.elements.map(control => [control.name, control]));
  byName.transaction_type.value = 'sale';
  byName.deposit.value = '999';
  byName.monthly_rent.value = '50';
  form.listeners.submit({preventDefault() {}});
  await tick();
  const save = calls.find(([name]) => name === 'pf_admin_joint_save');
  assert.equal(save[1].p_id, 'joint-1');
  assert.equal(save[1].p_values.sale_price, 210000);
  assert.equal(save[1].p_values.deposit, null, 'prices that do not belong to the transaction are cleared');
  assert.equal(save[1].p_values.memo, '가격 협의');
  assert.equal(Object.hasOwn(save[1].p_values, 'owner_phone'), false);
});

test('area must be a number and the consent date cannot be in the future', async t => {
  const {host, calls, client} = setup(t, [allowed]);
  const module = mountAdminJointLedger({root: host, client});
  await module.load();
  const form = find(host, node => node.tagName === 'FORM' && node.attributes['aria-label'] !== '받은 매물 기록하기');
  const byName = Object.fromEntries(form.elements.map(control => [control.name, control]));
  const saves = () => calls.filter(([name]) => name === 'pf_admin_joint_save');
  byName.area.value = '84㎡';
  form.listeners.submit({preventDefault() {}});
  await tick();
  assert.equal(saves().length, 0);
  byName.area.value = '84.8';
  byName.consent_on.value = '2999-01-01';
  form.listeners.submit({preventDefault() {}});
  await tick();
  assert.equal(saves().length, 0);
  byName.consent_on.value = '2026-12-20';
  form.listeners.submit({preventDefault() {}});
  await tick();
  assert.equal(saves()[0][1].p_values.area, 84.8);
});

test('prices read as Korean amounts', async t => {
  const monthly = {...allowed, id: 'joint-2', transaction_type: 'monthly', sale_price: null, deposit: 0, monthly_rent: 90};
  const {host, client} = setup(t, [allowed, monthly]);
  await mountAdminJointLedger({root: host, client}).load();
  assert.ok(find(host, node => node.textContent === '매매 21억'));
  assert.ok(find(host, node => node.textContent === '월세 보증금 없음 / 월세 90만원'));
});

test('hide and restore use the dedicated RPC and hidden rows cannot prefill', async t => {
  const hidden = {...allowed, hidden_at: '2026-12-21T00:00:00Z'};
  const {host, calls, client} = setup(t, [hidden]);
  const module = mountAdminJointLedger({root: host, client});
  await module.load();
  const statusFilter = find(host, node => node.name === 'joint_status');
  statusFilter.value = 'hidden';
  statusFilter.listeners.change();
  const publish = find(host, node => node.textContent === '손님에게 보낼 화면 만들기');
  const restore = find(host, node => node.textContent === '복원');
  assert.equal(publish, undefined);
  restore.listeners.click();
  await tick();
  assert.deepEqual(calls.find(([name]) => name === 'pf_admin_joint_set_hidden'),
    ['pf_admin_joint_set_hidden', {p_id: 'joint-1', p_hidden: false}]);
});

test('our listings hold the joint list and exact privacy help', async () => {
  const {readFile} = await import('node:fs/promises');
  const [html, module] = await Promise.all([
    readFile(new URL('../public/admin/dashboard.html', import.meta.url), 'utf8'),
    readFile(new URL('../public/js/adminJointLedger.mjs', import.meta.url), 'utf8')
  ]);
  assert.match(html, /id="properties-section"[\s\S]*?data-admin-joint-ledger[\s\S]*?<\/section>/);
  assert.doesNotMatch(html, /joint-listings-section/);
  assert.match(module, /집주인 이름, 전화번호, 상세 주소는 적지 마세요\./);
  assert.doesNotMatch(module, /name: ['"](?:owner|address|unit)/);
});

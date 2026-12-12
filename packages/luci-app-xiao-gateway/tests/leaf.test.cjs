'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const resources = path.join(__dirname, '../htdocs/luci-static/resources');
function loadModule(context, file) {
	const source = fs.readFileSync(path.join(resources, file), 'utf8');
	return vm.runInContext('(function() {' + source + '\n})()', context);
}

function fixture({ withAp = false, withMesh = true, pending = {}, moreRadios = false,
	apName = 'Test leaf AP', hostname = 'leaf', nodes = [], protocol = 'https:' } = {}) {
	const radio = { '.name': 'radio1', type: 'morse', country: 'US' };
	const mesh = { '.name': 'mesh', mode: 'mesh', device: 'radio1', mesh_id: 'Test mesh' };
	const ap = { '.name': 'existing_leaf', mode: 'ap', device: 'radio1', network: 'ahwlan',
		ssid: apName, encryption: 'sae' };
	const radios = moreRadios ? [ radio, { ...radio, '.name': 'radio2' } ] : [ radio ];
	const sections = [ ...(withMesh ? [ mesh ] : []), ...(withAp ? [ ap ] : []) ];
	const interfaces = [ ...(withMesh ? [ { section: 'mesh', ifname: 'wlh0' } ] : []),
		...(withAp ? [ { section: 'existing_leaf', ifname: 'wlh1' } ] : []) ];
	const calls = [];
	const rpcCalls = [];
	const context = vm.createContext({
		TextEncoder,
		window: { location: { protocol, hostname: '10.41.0.1' } },
		_: text => text,
		E: (tag, attrs, children) => ({ tag, attrs, children }),
		L: { resolveDefault: (promise, fallback) => promise.catch(() => fallback),
			toArray: value => Array.isArray(value) ? value : value ? value.split(' ') : [],
			url: page => '/cgi-bin/luci/' + page,
			resource: file => '/luci-static/resources/' + file,
			hasViewPermission: () => true },
		view: { extend: value => value },
		baseclass: { extend: value => value },
		rpc: { declare: ({ method }) => async (device, ...args) => {
			rpcCalls.push(method);
			if (method === 'status')
				return { radio1: { up: true, interfaces } };
			if (method === 'getDHCPLeases')
				return [ { macaddr: 'AA:BB:CC:DD:EE:FF', ipaddr: '10.41.0.102', hostname } ];
			if (method === 'nodes')
				return { nodes };
			if (method === 'pair') {
				calls.push([ 'pair', device, ...args ]);
				return { mac: device, name: 'bench leaf', last_seen: 123 };
			}
			calls.push([ 'assoclist', device ]);
			return [ { mac: 'aa:bb:cc:dd:ee:ff', signal: -12 } ];
		} },
		uci: {
			load: async () => {},
			unload: () => {},
			sections: (config, type) => config === 'dhcp' ? [ { interface: 'ahwlan' } ] :
				type === 'wifi-device' ? radios : sections,
			get: (config, section) => config === 'network' && section === 'ahwlan' ? 'interface' : null,
			changes: async () => pending,
			add: (...args) => calls.push([ 'add', ...args ]),
			set: (...args) => calls.push([ 'set', ...args ]),
			save: async () => calls.push([ 'save' ])
		},
		ui: { changes: {
			init: async () => calls.push([ 'init' ]),
			apply: checked => calls.push([ 'apply', checked ])
		} }
	});
	vm.runInContext("String.prototype.format = function(...values) { return this.replace(/%[ds]/g, () => values.shift()); };", context);
	context.leafStatus = loadModule(context, 'tools/xiao-gateway/status.js');
	const page = loadModule(context, 'view/xiao-gateway/leaf.js');
	const card = loadModule(context, 'view/status/include/85_xiao_gateway.js');
	return { page, card, calls, rpcCalls, context };
}

test('uses an existing AP and matches its station to a Pi DHCP lease', async () => {
	const { page, calls } = fixture({ withAp: true, withMesh: false });
	const data = await page.load();
	assert.equal(data.config.ap.ssid, 'Test leaf AP');
	assert.equal(data.config.radioUp, true);
	assert.deepEqual(calls, [ [ 'assoclist', 'wlh1' ] ]);
	const rendered = JSON.stringify(page.render(data));
	assert.match(rendered, /10\.41\.0\.102/);
	assert.match(rendered, /Associated stations/);
	assert.doesNotMatch(rendered, /Add and apply/);
	await assert.rejects(page.addAccessPoint('Other AP', 'testpassphrase'), /configuration changed/);
	assert.equal(calls.length, 1);
});

test('pastes OLED groups and confirms only after the Pi verifies pairing', async () => {
	const { page, calls } = fixture({ withAp: true });
	function find(node, predicate) {
		if (!node || typeof node !== 'object')
			return;
		if (predicate(node))
			return node;
		for (const child of Array.isArray(node.children) ? node.children : [node.children]) {
			const hit = find(child, predicate);
			if (hit)
				return hit;
		}
	}
	const tree = page.render(await page.load());
	const form = find(tree, node => node.tag === 'form' && find(node, child => child.tag === 'fieldset'));
	const [code, secret, button, message] = form.children;
	const fields = code.children[2].children;
	fields.forEach(field => { field.focus = () => {}; });
	secret.children.children[1].focus = () => {};
	secret.children.children[1].value = 'bench-password';
	message.setAttribute = (key, value) => { message.attrs[key] = value; };
	message.removeAttribute = key => { delete message.attrs[key]; };
	await form.attrs.submit({ preventDefault() {} });
	assert.match(message.textContent, /all eight boxes/);
	assert.equal(calls.some(call => call[0] === 'pair'), false);

	fields[3].attrs.paste({
		preventDefault() {},
		clipboardData: { getData: () => 'abcd 0123 4567 89ab\ncdef 0123 4567 89ab' }
	});
	assert.equal(fields.map(field => field.value).join(' '), 'ABCD 0123 4567 89AB CDEF 0123 4567 89AB');
	await form.attrs.submit({ preventDefault() {} });
	assert.deepEqual(calls.at(-1), ['pair', 'aa:bb:cc:dd:ee:ff', 'ABCD0123456789ABCDEF0123456789AB', 'bench-password']);
	assert.match(message.textContent, /Paired with bench leaf/);
	assert.equal(message.attrs['data-state'], 'success');
	assert.equal(button.hidden, true);
});

test('shows enrollment only over HTTPS and recognizes a managed station by MAC', async () => {
	const secure = fixture({ withAp: true });
	assert.match(JSON.stringify(secure.page.render(await secure.page.load())), /Certificate fingerprint/);
	assert.match(JSON.stringify(secure.page.render(await secure.page.load())), /Pair from the OLED/);
	const pairingPage = JSON.stringify(secure.page.render(await secure.page.load()));
	assert.equal((pairingPage.match(/Pairing code group [1-8] of 8/g) || []).length, 8);
	assert.match(pairingPage, /OLED code groups/);
	const insecure = fixture({ withAp: true, protocol: 'http:' });
	const plainPage = JSON.stringify(insecure.page.render(await insecure.page.load()));
	assert.match(plainPage, /Open secure device management/);
	assert.match(plainPage, /https:\/\/10\.41\.0\.1\/cgi-bin\/luci\/admin\/services\/xiao-gateway#setup-aabbccddeeff/);
	assert.doesNotMatch(plainPage, /XIAO admin password/);
	assert.doesNotMatch(plainPage, /Pair from the OLED/);
	const enrolled = fixture({ withAp: true, nodes: [
		{ mac: 'aa:bb:cc:dd:ee:ff', address: '10.41.0.102', name: 'bench leaf' }
	] });
	const enrolledPage = JSON.stringify(enrolled.page.render(await enrolled.page.load()));
	assert.match(enrolledPage, /bench leaf/);
	assert.match(enrolledPage, /Save node name/);
	assert.match(enrolledPage, /Enrolled · Connected/);
	assert.doesNotMatch(enrolledPage, /Certificate fingerprint/);
});

test('renders SSIDs and lease hostnames as text in LuCI', async () => {
	const name = '<em>wireless input</em>';
	const { page } = fixture({ withAp: true, apName: name, hostname: name });
	const rendered = JSON.stringify(page.render(await page.load()));
	assert.match(rendered, /"children":\["<em>wireless input<\/em> ·/);
	assert.match(rendered, /"children":\["<em>wireless input<\/em>"\]/);
});

test('status card shows the station count, lease, signal and link to setup', async () => {
	const { card, calls } = fixture({ withAp: true });
	const rendered = JSON.stringify(card.render(await card.load()));
	assert.match(rendered, /Associated stations: 1/);
	assert.match(rendered, /10\.41\.0\.102/);
	assert.match(rendered, /-12 dBm/);
	assert.match(rendered, /\/cgi-bin\/luci\/admin\/services\/xiao-gateway/);
	assert.deepEqual(calls, [ [ 'assoclist', 'wlh1' ] ]);
});

test('status card handles a mesh-only configuration without reporting zero stations', async () => {
	const { card, calls } = fixture();
	const rendered = JSON.stringify(card.render(await card.load()));
	assert.match(rendered, /No HaLow access point configured/);
	assert.doesNotMatch(rendered, /Associated stations/);
	assert.deepEqual(calls, []);
});

test('Home waits for the native cards and loads leases only for the Mode chart', async () => {
	const { context, rpcCalls } = fixture({ withAp: true, nodes: [
		{ mac: 'aa:bb:cc:dd:ee:ff', name: 'leaf' }
	] });
	let cards;
	let modeContent;
	const observers = new Map();
	let poll;
	function replaceContainer() {
		cards = { prepend(card) {
			card.parentNode = this;
			this.first = card;
		} };
	}
	const view = { querySelector: () => cards };
	const content = { append(panel) { panel.parentNode = this; this.panel = panel; } };
	const modal = { querySelector: () => modeContent };
	context.document = { getElementById: id => id === 'view' ? view : { querySelector: () => modal } };
	context.MutationObserver = class {
		constructor(callback) { this.callback = callback; }
		observe(target) { observers.set(target, this.callback); }
	};
	context.poll = { add: (callback, interval) => { poll = callback; assert.equal(interval, 30); } };
	context.dom = { content: (element, value) => { element.content = value; } };
	loadModule(context, 'tools/xiao-gateway/home.js').mount();
	assert.equal(poll, undefined);
	assert.deepEqual(rpcCalls, []);
	replaceContainer();
	observers.get(view)();
	await poll();
	assert.deepEqual(rpcCalls, [ 'status', 'nodes', 'assoclist' ]);
	const card = cards.first;
	assert.equal(card.attrs.id, 'xiao-gateway-home');
	const [ facts, counter ] = card.children[1].content;
	assert.match(JSON.stringify(facts), /Enrolled XIAOs/);
	assert.equal(counter.attrs.class, 'main-counter');
	assert.equal(counter.children[0].attrs.class, 'big-number');
	assert.equal(counter.children[0].children[0], '1');
	assert.equal(counter.children[1].children, 'Connected XIAOs');
	modeContent = content;
	observers.get(modal)();
	await new Promise(setImmediate);
	assert.match(JSON.stringify(content.panel.children[2].content), /10\.41\.0\.102 · -12 dBm/);
	assert.equal(rpcCalls.filter(method => method === 'getDHCPLeases').length, 1);
	observers.get(modal)();
	assert.equal(rpcCalls.filter(method => method === 'getDHCPLeases').length, 1);
	replaceContainer();
	observers.get(view)();
	assert.equal(cards.first, card);
});

test('stages only a new SAE AP and uses LuCI checked apply', async () => {
	const { page, calls } = fixture();
	await page.addAccessPoint('XIAO test', 'testpassphrase');
	assert.deepEqual(calls, [
		[ 'add', 'wireless', 'wifi-iface', 'xiao_leaf' ],
		[ 'set', 'wireless', 'xiao_leaf', 'device', 'radio1' ],
		[ 'set', 'wireless', 'xiao_leaf', 'mode', 'ap' ],
		[ 'set', 'wireless', 'xiao_leaf', 'network', 'ahwlan' ],
		[ 'set', 'wireless', 'xiao_leaf', 'ssid', 'XIAO test' ],
		[ 'set', 'wireless', 'xiao_leaf', 'encryption', 'sae' ],
		[ 'set', 'wireless', 'xiao_leaf', 'key', 'testpassphrase' ],
		[ 'save' ], [ 'init' ], [ 'apply', true ]
	]);
});

test('refuses ambiguous radios, unrelated staged changes and invalid inputs', async () => {
	const ambiguous = fixture({ moreRadios: true });
	await assert.rejects(ambiguous.page.addAccessPoint('Test', 'testpassphrase'), /configuration changed/);
	assert.deepEqual(ambiguous.calls, []);
	const pending = fixture({ pending: { network: [ [ 'set', 'lan', 'ipaddr', '10.41.0.2' ] ] } });
	await assert.rejects(pending.page.addAccessPoint('Test', 'testpassphrase'), /existing LuCI changes/);
	assert.deepEqual(pending.calls, []);
	const invalid = fixture();
	await assert.rejects(invalid.page.addAccessPoint('é'.repeat(17), 'testpassphrase'), /SSID/);
	await assert.rejects(invalid.page.addAccessPoint('Test', 'short'), /passphrase/);
	assert.deepEqual(invalid.calls, []);
});

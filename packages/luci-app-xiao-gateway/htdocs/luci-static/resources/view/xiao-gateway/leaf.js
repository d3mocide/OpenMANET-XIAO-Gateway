'use strict';
'require view';
'require rpc';
'require uci';
'require ui';
'require tools.xiao-gateway.status as leafStatus';

var sectionName = 'xiao_leaf';

var listNodes = rpc.declare({ object: 'xiao-gateway', method: 'nodes' });
var enrollNode = rpc.declare({
	object: 'xiao-gateway', method: 'enroll', params: [ 'mac', 'fingerprint', 'password' ]
});
var pairNode = rpc.declare({
	object: 'xiao-gateway', method: 'pair', params: [ 'mac', 'code', 'password' ]
});
var renameNode = rpc.declare({
	object: 'xiao-gateway', method: 'rename', params: [ 'mac', 'password', 'name' ]
});

function managementForm(fields, label, submit) {
	var inputs = fields.map(field => E('input', {
		type: field[2] || 'text', class: 'cbi-input-text', value: field[1] || '',
		autocomplete: field[2] === 'password' ? 'off' : null, required: true,
		...field[3]
	}));
	var button = E('button', { type: 'submit', class: 'btn cbi-button-action' }, label);
	var message = E('p', { role: 'status' });
	return E('form', { class: 'xiao-form', submit: async ev => {
		ev.preventDefault();
		button.disabled = true;
		message.textContent = '';
		try {
			var result = await submit(...inputs.map(input => input.value)).catch(() => {
				throw new Error(_('The enrollment service could not complete the request.'));
			});
			if (!result || typeof result !== 'object')
				throw new Error(_('The enrollment service could not complete the request.'));
			if (result.error)
				throw new Error(result.error);
			window.location.reload();
		} catch (err) {
			message.textContent = err.message;
			button.disabled = false;
		} finally {
			inputs.filter(input => input.type === 'password').forEach(input => { input.value = ''; });
		}
	} }, [
		...fields.map((field, index) => E('p', {}, E('label', {}, [ field[0], ' ', inputs[index] ]))),
		button, message
	]);
}

function detailList(rows) {
	return E('dl', { class: 'xiao-facts' }, rows.flatMap(([ label, value ]) =>
		[ E('dt', {}, [ label ]), E('dd', {}, [ value ]) ]));
}

function pairingForm(mac, onPaired) {
	var fields = Array.from({ length: 8 }, (unused, index) => E('input', {
		type: 'text', class: 'cbi-input-text', maxlength: 4,
		autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false',
		'aria-label': _('Pairing code group %d of 8').format(index + 1),
		input: ev => {
			ev.target.value = ev.target.value.toUpperCase().replace(/[^0-9A-F]/g, '');
			if (ev.target.value.length === 4)
				fields[index + 1]?.focus();
		},
		paste: ev => {
			ev.preventDefault();
			var code = ev.clipboardData.getData('text').toUpperCase().replace(/[\s-]/g, '');
			if (!/^[0-9A-F]{1,32}$/.test(code))
				return;
			var start = code.length === 32 ? 0 : index;
			var groups = code.match(/.{1,4}/g).slice(0, fields.length - start);
			groups.forEach((group, i) => { fields[start + i].value = group; });
			var next = start + groups.length - (groups.at(-1).length < 4 ? 1 : 0);
			(fields[next] || password).focus();
		}
	}));
	var password = E('input', {
		type: 'password', class: 'cbi-input-text', autocomplete: 'new-password',
		minlength: 12, required: true
	});
	var button = E('button', { type: 'submit', class: 'btn cbi-button-action' }, _('Pair XIAO'));
	var message = E('p', { role: 'status', class: 'xiao-pair-message' });
	var form = E('form', { class: 'xiao-form', submit: async ev => {
		ev.preventDefault();
		if (button.disabled)
			return;
		var incomplete = fields.find(field => !/^[0-9A-F]{4}$/.test(field.value));
		message.removeAttribute('data-state');
		if (incomplete) {
			message.textContent = _('Fill all eight boxes with four characters each.');
			message.setAttribute('data-state', 'error');
			incomplete.focus();
			return;
		}

		button.disabled = true;
		message.textContent = _('Pairing and verifying the XIAO…');
		try {
			var result = await pairNode(mac, fields.map(field => field.value).join(''), password.value);
			if (result?.error)
				throw new Error(result.error);
			if (!result || result.mac !== mac || result.pending || !result.last_seen)
				throw new Error(_('The Pi could not confirm enrollment.'));

			password.value = '';
			fields.forEach(field => { field.value = ''; });
			message.textContent = _('Paired with %s. LuCI verified the device and its admin password.').format(result.name);
			message.setAttribute('data-state', 'success');
			Array.from(form.children).filter(child => child !== message).forEach(child => { child.hidden = true; });
			onPaired(result);
		} catch (err) {
			message.setAttribute('data-state', 'error');
			message.textContent = /timeout|deadline|unreachable|refused/i.test(err.message)
				? _('Could not confirm pairing over HaLow. Check that the XIAO is reachable, then try again.')
				: '%s %s'.format(_('Pairing could not be confirmed.'), err.message);
			button.disabled = false;
		}
	} }, [
		E('fieldset', { class: 'xiao-code' }, [
			E('legend', {}, _('OLED pairing code')),
			E('p', {}, _('Enter the top row from the OLED first, then the bottom row. You can also paste the full code into any box.')),
			E('div', { class: 'xiao-code-row', role: 'group', 'aria-label': _('OLED code groups') }, fields)
		]),
		E('p', {}, E('label', {}, [ _('New XIAO admin password'), password ])),
		button, message
	]);
	return form;
}

function renderManagement(nodes, stations, leases) {
	var content = [ E('h3', {}, _('Devices')) ];
	if (nodes == null)
		return content.concat(E('p', {}, _('The enrollment service is unavailable.')));

	var canWrite = L.hasViewPermission();
	var canManage = canWrite && window.location.protocol === 'https:';
	var securePage = 'https://' + window.location.hostname + L.url('admin/services/xiao-gateway');
	if (canWrite && !canManage)
		content.push(E('p', { class: 'xiao-https' }, [
			_('Pairing and password changes use HTTPS.'), ' ',
			E('a', { href: securePage }, _('Open secure device management'))
		]));

	var stationsByMac = new Map((stations || []).filter(s => s.mac).map(s => [s.mac.toLowerCase(), s]));
	var leasesByMac = new Map(leases.filter(l => l.macaddr).map(l => [l.macaddr.toLowerCase(), l]));
	var nodesByMac = new Map(nodes.map(n => [n.mac.toLowerCase(), n]));
	var cards = [];

	for (var [mac, station] of stationsByMac) {
		var node = nodesByMac.get(mac);
		var lease = leasesByMac.get(mac);
		if (node && !node.pending)
			continue;

		var address = lease?.ipaddr || node?.address;
		var setupId = 'setup-' + mac.replace(/[^a-f0-9]/g, '');
		var title = E('h4', {}, [ lease?.hostname || _('HaLow station') ]);
		var state = E('p', { class: 'xiao-state' }, [ node?.pending ? _('Pairing incomplete') :
			address ? _('Ready for setup') : _('Waiting for DHCP') ]);
		var card = [
			title, state,
			detailList([
				[ _('Address'), address || _('Waiting for DHCP') ],
				[ _('MAC address'), mac ],
				[ _('Signal'), Number.isFinite(station.signal) ? '%d dBm'.format(station.signal) : '—' ]
			])
		];

		if (address && canWrite && !canManage)
			card.push(E('a', {
				class: 'btn cbi-button cbi-button-action xiao-setup-action',
				href: securePage + '#' + setupId
			}, _('Set up device over HTTPS')));

		if (address && canManage) {
			var legacy = E('details', {}, [
				E('summary', {}, _('Enroll an already claimed XIAO')),
				E('p', {}, _('Enable uplink management on the XIAO and read its fingerprint with gwcfg-show-cert.')),
				managementForm([
					[ _('Certificate fingerprint') ],
					[ _('XIAO admin password'), '', 'password' ]
				], _('Enroll'), (fingerprint, password) => enrollNode(mac, fingerprint, password))
			]);
			var steps = E('p', {}, _('Press and release BOOT on the XIAO. Current firmware gives you five minutes. If the OLED countdown ends, press BOOT again for a new code.'));
			card.push(E('details', {
				id: setupId, class: 'xiao-setup',
				open: window.location.hash === '#' + setupId ? '' : null
			}, [
				E('summary', { class: 'btn cbi-button cbi-button-action' }, _('Pair from the OLED')),
				steps,
				pairingForm(mac, result => {
					title.textContent = result.name;
					state.textContent = _('Enrolled · Verified');
					steps.hidden = true;
					legacy.hidden = true;
				})
			]), legacy);
		}
		cards.push(E('section', { class: 'xiao-device' }, card));
	}

	for (var node of nodes.filter(n => !n.pending)) {
		var station = stationsByMac.get(node.mac.toLowerCase());
		var link = station ? _('Connected') : stations == null ? _('Association unavailable') : _('Offline');
		var card = [
			E('h4', {}, [ node.name ]),
			E('p', { class: 'xiao-state' }, [ '%s · %s'.format(_('Enrolled'), link) ]),
			detailList([
				[ _('Address'), node.address || _('No current DHCP lease') ],
				[ _('MAC address'), node.mac ],
				[ _('Signal'), Number.isFinite(station?.signal) ? '%d dBm'.format(station.signal) : '—' ],
				[ _('Last verified'), node.last_seen ? new Date(node.last_seen * 1000).toLocaleString() : '—' ]
			])
		];
		if (node.address && canManage)
			card.push(E('details', {}, [
				E('summary', {}, _('Rename device')),
				managementForm([
					[ _('Node name'), node.name ],
					[ _('XIAO admin password'), '', 'password' ]
				], _('Save node name'), (name, password) => renameNode(node.mac, password, name))
			]));
		cards.push(E('section', { class: 'xiao-device' }, card));
	}

	if (cards.length)
		content.push(E('div', { class: 'xiao-device-grid' }, cards));
	else
		content.push(E('p', {}, _('Connect a XIAO to the HaLow access point to begin.')));
	return content;
}

return view.extend({
	handleSave: null,
	handleSaveApply: null,
	handleReset: null,

	load: async function() {
		var [ status, management ] = await Promise.all([
			leafStatus.load(), L.resolveDefault(listNodes(), null)
		]);
		status.nodes = management?.nodes || null;
		return status;
	},

	addAccessPoint: async function(ssid, passphrase) {
		var byteLength = value => new TextEncoder().encode(value).length;
		if (!ssid.trim() || byteLength(ssid) > 32)
			throw new Error(_('Enter an SSID of 1 to 32 bytes.'));
		if (byteLength(passphrase) < 8 || byteLength(passphrase) > 63)
			throw new Error(_('Enter an SAE passphrase of 8 to 63 bytes.'));

		var pending = await uci.changes();
		if (Object.values(pending).some(changes => changes.length))
			throw new Error(_('Apply or revert the existing LuCI changes first.'));

		uci.unload('wireless');
		await uci.load('wireless');
		var config = leafStatus.findConfiguration(await leafStatus.wirelessStatus());
		if (config.ap || config.reason || uci.get('wireless', sectionName))
			throw new Error(_('The wireless configuration changed or the section name is in use. Refresh and check the status.'));

		uci.add('wireless', 'wifi-iface', sectionName);
		uci.set('wireless', sectionName, 'device', config.radio['.name']);
		uci.set('wireless', sectionName, 'mode', 'ap');
		uci.set('wireless', sectionName, 'network', leafStatus.meshClientNetwork);
		uci.set('wireless', sectionName, 'ssid', ssid);
		uci.set('wireless', sectionName, 'encryption', 'sae');
		uci.set('wireless', sectionName, 'key', passphrase);
		await uci.save();
		await ui.changes.init();
		ui.changes.apply(true);
	},

	render: function(data) {
		var config = data.config;
		var content = [
			E('link', { rel: 'stylesheet', href: L.resource('view/xiao-gateway/gateway.css') + '?v=visible-fields' }),
			E('header', { class: 'xiao-page-header' }, [
				E('h2', {}, _('XIAO Gateways')),
				E('button', { type: 'button', class: 'btn cbi-button', click: () => window.location.reload() }, _('Refresh'))
			])
		];
		if (!config.radio)
			return E('div', {}, content.concat(E('p', {}, config.reason)));

		var meshState = config.mesh
			? '%s (%s)'.format(config.mesh.mesh_id || _('Mesh'), config.radioUp && config.meshInterface?.ifname || _('Interface down'))
			: _('No HaLow mesh interface configured');
		if (config.ap) {
			var state = config.radioUp && config.apInterface?.ifname || _('Interface down');
			var networks = L.toArray(config.ap.network);
			var compatible = [ 'sae', 'owe', 'none' ].includes(config.ap.encryption);
			content.push(E('section', { class: 'xiao-device xiao-network' }, [
				E('h3', {}, _('HaLow network')),
				detailList([
					[ _('Leaf access point'), '%s · %s · %s'.format(config.ap.ssid || '—', state, config.ap.encryption || '—') ],
					[ _('Mesh'), meshState ],
					[ _('Associated stations'), data.stations == null ? '—' : String(data.stations.length) ]
				])
			]));
			if (!compatible || !networks.some(leafStatus.hasDhcp) || config.radio.country !== 'US')
				content.push(E('p', {}, _('Check that the AP uses a US channel, SAE, OWE or open security, and a DHCP-enabled client network.')));
		} else if (config.reason || !L.hasViewPermission()) {
			content.push(E('p', {}, config.reason || _('Wireless configuration access is required to add an AP.')));
		} else {
			var ssid = E('input', { id: 'xiao-ssid', type: 'text', class: 'cbi-input-text', value: 'OpenMANET-XIAO', required: true });
			var passphrase = E('input', { id: 'xiao-key', type: 'password', class: 'cbi-input-text', autocomplete: 'new-password', required: true });
			var button = E('button', { type: 'submit', class: 'btn cbi-button cbi-button-apply' }, _('Add and apply'));
			var message = E('p', { role: 'status' });
			content.push(E('h3', {}, _('Add a HaLow AP for leaves')),
				E('p', {}, _('The AP will use the existing mesh channel. Applying the change briefly interrupts HaLow. Use wired management for this step.')),
				E('form', { submit: async ev => {
					ev.preventDefault();
					button.disabled = true;
					message.textContent = '';
					try {
						await this.addAccessPoint(ssid.value, passphrase.value);
						passphrase.value = '';
					} catch (err) {
						message.textContent = err.message;
						button.disabled = false;
					}
				} }, [
					E('p', {}, [ E('label', { for: 'xiao-ssid' }, _('AP name (SSID)')), E('br'), ssid ]),
					E('p', {}, [ E('label', { for: 'xiao-key' }, _('SAE passphrase')), E('br'), passphrase ]),
					button, message
				]));
		}

		content.push(...renderManagement(data.nodes, data.stations, data.leases));
		return E('div', { class: 'xiao-page' }, content);
	}
});

'use strict';
'require baseclass';
'require rpc';
'require uci';

var wirelessStatus = rpc.declare({
	object: 'network.wireless',
	method: 'status',
	expect: { '': {} }
});

var dhcpLeases = rpc.declare({
	object: 'luci-rpc',
	method: 'getDHCPLeases',
	expect: { dhcp_leases: [] }
});

var associatedStations = rpc.declare({
	object: 'iwinfo',
	method: 'assoclist',
	params: [ 'device' ],
	expect: { results: [] }
});

var meshClientNetwork = 'ahwlan';

function hasDhcp(network) {
	return uci.sections('dhcp', 'dhcp').some(section =>
		section.interface === network && section.ignore !== '1');
}

function findRadio(status) {
	var radios = uci.sections('wireless', 'wifi-device').filter(section => section.type === 'morse');
	if (radios.length !== 1)
		return { reason: _('This page requires exactly one configured Morse HaLow radio.') };

	var radio = radios[0];
	var name = radio['.name'];
	var runtime = status[name] || {};
	var settings = (runtime.interfaces || []);
	var interfaces = uci.sections('wireless', 'wifi-iface').filter(section =>
		section.device === name && section.disabled !== '1');

	var ap = interfaces.find(section => section.mode === 'ap');
	var mesh = interfaces.find(section => section.mode === 'mesh');
	var meshInterface = mesh && settings.find(entry => entry.section === mesh['.name']);
	var apInterface = ap && settings.find(entry => entry.section === ap['.name']);
	return { radio, ap, mesh, apInterface, meshInterface, radioUp: runtime.up === true,
		radioPending: runtime.pending === true, interfaceCount: interfaces.length };
}

function findConfiguration(status) {
	var config = findRadio(status);
	if (!config.radio)
		return config;
	if (config.radio.disabled === '1')
		config.reason = _('The Morse radio is disabled.');
	else if (config.radio.country !== 'US')
		config.reason = _('The current XIAO firmware requires the US HaLow country profile.');
	else if (config.interfaceCount !== 1 || !config.meshInterface?.ifname || !config.radioUp)
		config.reason = _('Start the existing HaLow mesh interface before adding a leaf AP.');
	else if (!uci.get('network', meshClientNetwork) || !hasDhcp(meshClientNetwork))
		config.reason = _('The OpenMANET client network (ahwlan) must have DHCP enabled.');

	return config;
}

function getStations(config) {
	var ifname = config.radioUp && config.apInterface?.ifname;
	return ifname ? L.resolveDefault(associatedStations(ifname), null) : [];
}

function renderStations(stations, leases) {
	if (stations == null)
		return E('p', {}, _('Station status is unavailable for this interface.'));
	if (!stations.length)
		return E('p', {}, _('No stations are associated with this AP.'));

	var leasesByMac = new Map(leases.filter(lease => lease.macaddr)
		.map(lease => [ lease.macaddr.toLowerCase(), lease ]));
	var rows = stations.map(station => {
		var lease = leasesByMac.get((station.mac || '').toLowerCase()) || {};
		return E('tr', { class: 'tr' }, [
			E('td', { class: 'td' }, [ station.mac || '—' ]),
			E('td', { class: 'td' }, [ lease.hostname || '—' ]),
			E('td', { class: 'td' }, [ lease.ipaddr || '—' ]),
			E('td', { class: 'td' }, [ Number.isFinite(station.signal) ? '%d dBm'.format(station.signal) : '—' ])
		]);
	});

	return E('table', { class: 'table' }, [
		E('tr', { class: 'tr table-titles' }, [ _('MAC address'), _('Device'), _('DHCP address'), _('Signal') ]
			.map(label => E('th', { class: 'th' }, label))),
		...rows
	]);
}

return baseclass.extend({
	meshClientNetwork,
	findConfiguration,
	hasDhcp,
	renderStations,
	wirelessStatus,
	dhcpLeases,

	loadHome: async function() {
		var [ status ] = await Promise.all([ wirelessStatus(), uci.load('wireless') ]);
		var config = findRadio(status);
		return { config, stations: await getStations(config) };
	},

	load: async function() {
		await Promise.all([ uci.load('wireless'), uci.load('network'), uci.load('dhcp') ]);
		var [ status, leases ] = await Promise.all([ wirelessStatus(), L.resolveDefault(dhcpLeases(), []) ]);
		var config = findConfiguration(status);
		return { config, stations: await getStations(config), leases };
	}
});

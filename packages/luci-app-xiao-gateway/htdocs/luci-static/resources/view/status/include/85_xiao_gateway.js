'use strict';
'require baseclass';
'require tools.xiao-gateway.status as leafStatus';

return baseclass.extend({
	title: _('XIAO Gateways'),

	load: function() {
		return leafStatus.load();
	},

	render: function(data) {
		var config = data.config;
		if (!config.radio)
			return null;

		var link = E('a', { href: L.url('admin/services/xiao-gateway') }, _('Open XIAO Gateways'));
		if (!config.ap)
			return E('div', {}, [
				E('p', {}, _('No HaLow access point configured for leaves.')), link
			]);

		var apUp = config.radioUp && config.apInterface?.ifname;
		var detail;
		if (apUp && data.stations != null)
			detail = _('Associated stations: %d').format(data.stations.length);
		else if (apUp)
			detail = _('Station status unavailable');
		else
			detail = config.radioPending ? _('Starting') : _('Interface down');

		var panel = [ E('p', {}, [ config.ap.ssid || '—', ' · ', detail ]) ];
		if (apUp && data.stations?.length)
			panel.push(leafStatus.renderStations(data.stations, data.leases));
		panel.push(E('p', {}, link));
		return E('div', {}, panel);
	}
});

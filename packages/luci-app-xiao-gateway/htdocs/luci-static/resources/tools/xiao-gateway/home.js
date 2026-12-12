'use strict';
'require baseclass';
'require poll';
'require rpc';
'require dom';
'require tools.xiao-gateway.status as leafStatus';

var listNodes = rpc.declare({ object: 'xiao-gateway', method: 'nodes' });
var managePath = 'admin/services/xiao-gateway';
var refreshSeconds = 30;

function renderModeClients(stations, leases, enrolled, registryAvailable) {
	if (!stations)
		return E('p', {}, _('HaLow station data is unavailable.'));
	if (!stations.length)
		return E('p', {}, _('No stations are associated with this HaLow AP.'));

	var leasesByMac = new Map(leases.filter(lease => lease.macaddr)
		.map(lease => [lease.macaddr.toLowerCase(), lease]));
	return E('ul', {}, stations.map(station => {
		var mac = (station.mac || '').toLowerCase();
		var node = enrolled.get(mac);
		var lease = leasesByMac.get(mac);
		var name = node?.name || lease?.hostname || mac || _('HaLow station');
		var address = lease?.ipaddr || node?.address;
		var details = [address, Number.isFinite(station.signal) ? '%d dBm'.format(station.signal) : null]
			.filter(Boolean).join(' · ');
		var parts = [E('strong', {}, [name])];
		if (details)
			parts.push(' · ', details);
		if (registryAvailable && !node && lease?.ipaddr && /^[0-9a-f:]{17}$/.test(mac))
			parts.push(' · ', E('a', { href: L.url(managePath) + '#setup-' + mac.replace(/:/g, '') }, _('Set up XIAO')));
		return E('li', {}, parts);
	}));
}

return baseclass.extend({
	mount: function() {
		var view = document.getElementById('view');
		if (!view)
			return;

		var stats = E('div', { class: 'small-contents' });
		var modeInfo = E('div');
		var modeClients = E('section', { class: 'xiao-mode-clients' }, [
			E('link', { rel: 'stylesheet', href: L.resource('view/xiao-gateway/gateway.css') }),
			E('h3', {}, _('Live HaLow connections')),
			modeInfo
		]);
		var modal;
		var started = false;
		var refreshing;
		var stations;
		var enrolled = new Map();
		var registryAvailable = false;
		var modeOpen = false;
		var modeLeases;
		var card = E('section', { class: 'card', id: 'xiao-gateway-home' }, [
			E('div', { class: 'header' }, [
				E('h2', {}, _('XIAO Gateways')),
				E('a', {
					href: L.url(managePath),
					class: 'bs-icon bs-icon-settings-cog advanced-config',
					title: _('Open XIAO Gateways'),
					'aria-label': _('Open XIAO Gateways')
				})
			]),
			stats
		]);
		async function updateMode() {
			if (!modeOpen)
				return;
			var leases = [];
			if (stations?.length) {
				modeLeases ??= L.resolveDefault(leafStatus.dhcpLeases(), [])
					.finally(() => { modeLeases = null; });
				leases = await modeLeases;
			}
			if (modeOpen)
				dom.content(modeInfo, renderModeClients(stations, leases, enrolled, registryAvailable));
		}
		function attachMode() {
			var content = modal?.querySelector('#mode-max .max-contents');
			var opened = !!content && !modeOpen;
			modeOpen = !!content;
			if (content && modeClients.parentNode !== content)
				content.append(modeClients);
			if (opened)
				updateMode();
		}
		function attach() {
			var cards = view.querySelector('.cards');
			if (cards && card.parentNode !== cards)
				cards.prepend(card);
			if (!modal) {
				modal = document.getElementById('homepage-modal-overlay')?.querySelector('.modal');
				if (modal)
					new MutationObserver(attachMode).observe(modal, { childList: true });
			}
			attachMode();
			// OpenMANET builds its cards on its first poll. Wait for them before
			// starting another set of RPCs on the same router.
			if (cards && !started) {
				started = true;
				poll.add(update, refreshSeconds);
				update();
			}
		}
		new MutationObserver(attach).observe(view, { childList: true });
		attach();

		async function refresh() {
			var [ status, registry ] = await Promise.all([
				L.resolveDefault(leafStatus.loadHome(), null), L.resolveDefault(listNodes(), null)
			]);
			enrolled = new Map((registry?.nodes || []).filter(n => !n.pending).map(n => [n.mac.toLowerCase(), n]));
			stations = status?.stations;
			registryAvailable = !!registry?.nodes;
			var online = (stations || []).filter(s => s.mac && enrolled.has(s.mac.toLowerCase())).length;
			var count = stations && registryAvailable ? String(online) : '—';
			var rows = [
				[ _('Enrolled XIAOs'), registryAvailable ? enrolled.size : '—' ],
				[ _('HaLow AP'), status?.config.ap?.ssid || '—' ]
			];
			dom.content(stats, [
				E('dl', {}, rows.flatMap(([ label, value ]) =>
					[ E('dt', {}, [ label ]), E('dd', {}, [ String(value) ]) ])),
				E('div', { class: 'main-counter' }, [
					E('div', { class: 'big-number' }, [ count ]),
					E('div', { class: 'big-text' }, _('Connected XIAOs'))
				])
			]);
			await updateMode();
		}
		function update() {
			return refreshing ??= refresh().finally(() => { refreshing = null; });
		}
	}
});

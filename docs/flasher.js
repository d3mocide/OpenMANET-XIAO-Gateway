'use strict';

(function() {
  const tablist = document.getElementById('guide-tabs');
  const tabs = Array.from(tablist.querySelectorAll('a'));
  const panels = tabs.map(tab => document.getElementById(tab.hash.slice(1)));

  tablist.setAttribute('role', 'tablist');
  tabs.forEach((tab, index) => {
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-controls', panels[index].id);
    panels[index].setAttribute('role', 'tabpanel');
    panels[index].setAttribute('aria-labelledby', tab.id);
    panels[index].tabIndex = 0;
  });

  function select(index) {
    tabs.forEach((tab, position) => {
      const active = index === position;
      tab.setAttribute('aria-selected', String(active));
      tab.tabIndex = active ? 0 : -1;
      panels[position].hidden = !active;
    });
  }

  function syncFromHash() {
    const target = document.getElementById(location.hash.slice(1));
    const panel = target?.closest('.guide');
    if (!panel && location.hash === '#content' && tablist.querySelector('[aria-selected="true"]')) return;
    select(panel ? panels.indexOf(panel) : 0);
    if (panel && panel !== target)
      requestAnimationFrame(() => target.scrollIntoView());
  }

  function open(index, replace = false) {
    const hash = tabs[index].hash;
    if (location.hash !== hash)
      history[replace ? 'replaceState' : 'pushState'](null, '', hash);
    select(index);
  }

  tabs.forEach((tab, index) => {
    tab.addEventListener('click', event => {
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      open(index);
    });
    tab.addEventListener('keydown', event => {
      const targets = {
        ArrowRight: (index + 1) % tabs.length,
        ArrowLeft: (index + tabs.length - 1) % tabs.length,
        Home: 0,
        End: tabs.length - 1,
        ' ': index,
      };
      if (!Object.hasOwn(targets, event.key)) return;
      event.preventDefault();
      const next = targets[event.key];
      open(next, true);
      tabs[next].focus();
    });
  });

  window.addEventListener('hashchange', syncFromHash);
  syncFromHash();
})();

(function() {
  const repoBaseUrl = 'https://github.com/d3mocide/OpenMANET-XIAO-Gateway';
  const versionSelect = document.getElementById('versionSelect');
  const installBtn = document.getElementById('installBtn');
  const vcardSha = document.getElementById('vcardSha');
  const vcardDateLabel = document.getElementById('vcardDateLabel');
  const vcardDate = document.getElementById('vcardDate');
  const vcardMsg = document.getElementById('vcardMsg');
  const vcardCommitLink = document.getElementById('vcardCommitLink');
  const versionStatusBadge = document.getElementById('versionStatusBadge');

  let availableBuilds = [];

  function updateCard(build) {
    if (!build) return;
    vcardSha.textContent = build.version || build.sha || 'latest';
    vcardDateLabel.textContent = build.date ? (build.isRelease ? 'Published' : 'Commit date') : 'Date';
    vcardDate.textContent = build.displayDate || (build.date ? new Date(build.date).toLocaleDateString() : '—');
    vcardMsg.textContent = build.title || build.message || (build.isRelease ? 'Official Tagged Release' : 'Main branch development build');

    if (build.sha && build.sha !== 'latest') {
      vcardCommitLink.href = `${repoBaseUrl}/commit/${build.fullSha || build.sha}`;
      vcardCommitLink.textContent = `Commit (${build.sha.substring(0, 7)}) \u2192`;
    } else {
      vcardCommitLink.href = repoBaseUrl;
      vcardCommitLink.textContent = 'Repository \u2192';
    }

    if (build.isRelease) {
      if (build.isLatest) {
        versionStatusBadge.className = 'badge badge-latest';
        versionStatusBadge.textContent = 'Latest Release';
      } else {
        versionStatusBadge.className = 'badge badge-history';
        versionStatusBadge.textContent = build.tag || 'Past Release';
      }
    } else {
      versionStatusBadge.className = 'badge badge-history';
      versionStatusBadge.textContent = 'Dev Build (main)';
    }

    const manifestUrl = build.manifest || 'manifest.json';
    installBtn.setAttribute('manifest', manifestUrl);
  }

  async function initVersionTracker() {
    try {
      const res = await fetch('builds.json', { cache: 'no-store' });
      if (!res.ok) throw new Error('builds.json not found');
      const data = await res.json();
      if (data) {
        const releases = Array.isArray(data.releases) ? data.releases : [];
        const devBuilds = Array.isArray(data.devBuilds) ? data.devBuilds : [];
        availableBuilds = data.builds || [...releases, ...devBuilds];

        versionSelect.innerHTML = '';

        if (releases.length > 0) {
          const relGroup = document.createElement('optgroup');
          relGroup.label = 'Tagged Releases (Recommended)';
          releases.forEach((b, idx) => {
            const opt = document.createElement('option');
            opt.value = b.manifest;
            const tag = b.tag || (idx === 0 ? 'Latest Release' : `Previous (n-${idx})`);
            const dateStr = b.date ? ` · ${b.date.substring(0, 10)}` : '';
            opt.textContent = `[${tag}] ${b.version}${dateStr}`;
            relGroup.appendChild(opt);
          });
          versionSelect.appendChild(relGroup);
        }

        if (devBuilds.length > 0) {
          const devGroup = document.createElement('optgroup');
          devGroup.label = 'Development Builds (Bleeding Edge)';
          devBuilds.forEach((b) => {
            const opt = document.createElement('option');
            opt.value = b.manifest;
            const dateStr = b.date ? ` · ${b.date.substring(0, 10)}` : '';
            opt.textContent = `[Dev Build] ${b.version}${dateStr}`;
            devGroup.appendChild(opt);
          });
          versionSelect.appendChild(devGroup);
        }

        // Default to latest release if available, otherwise first build
        const defaultBuild = releases.length > 0 ? releases[0] : (availableBuilds[0] || null);
        if (defaultBuild) {
          versionSelect.value = defaultBuild.manifest;
          updateCard(defaultBuild);
        }
      }
    } catch (e) {
      // Fallback if builds.json is unavailable
      versionSelect.innerHTML = '<option value="manifest.json">Default Build (manifest.json)</option>';
      fetch('manifest.json')
        .then(r => r.json())
        .then(m => {
          if (m && m.version) {
            vcardSha.textContent = m.version;
            vcardMsg.textContent = m.name || 'XIAO HaLow Gateway';
            if (/^[0-9a-f]{7,40}$/i.test(m.version)) {
              vcardCommitLink.href = `${repoBaseUrl}/commit/${m.version}`;
              vcardCommitLink.textContent = `Commit (${m.version.substring(0, 7)}) \u2192`;
            }
          }
        })
        .catch(() => {});
    }
  }

  versionSelect.addEventListener('change', function() {
    const selectedManifest = this.value;
    const found = availableBuilds.find(b => b.manifest === selectedManifest);
    if (found) {
      updateCard(found);
    } else {
      installBtn.setAttribute('manifest', selectedManifest);
    }
  });

  initVersionTracker();
})();

/* Setup-code reader - runs the device's own `gwcfg-show-setup-secret`
 * console command over a fresh Web Serial connection and shows the result,
 * so an operator unfamiliar with a serial terminal doesn't have to be one to
 * find the one-time code the web UI's first-use form asks for
 * (main/web_ui.html's authSetupSecret field, main/auth.c/.h,
 * main/provisioning.c's cmd_gwcfg_show_setup_secret()). This is not a new
 * way to *get* the code - it's still read directly off the device's own USB
 * serial connection, the same physical-presence proof a terminal program
 * would give; it's just typed and parsed here instead of by hand. The code
 * itself never leaves this machine, and this never touches the device's
 * Wi-Fi/network side at all - a completely separate connection (Web Serial)
 * from the SoftAP the setup guide describes. */
(function() {
  const btn = document.getElementById('setupCodeBtn');
  const result = document.getElementById('setupCodeResult');
  if (!btn || !result) return;

  if (!('serial' in navigator)) {
    btn.disabled = true;
    btn.textContent = 'Web Serial not supported in this browser';
    result.innerHTML = '<p class="setup-code-note warn">Use Chrome or Edge on desktop, or read the ' +
      'code with a serial terminal instead (115200 baud, <code>gwcfg-show-setup-secret</code>).</p>';
    return;
  }

  function showMessage(text, warn) {
    result.innerHTML = '<p class="setup-code-note' + (warn ? ' warn' : '') + '"></p>';
    result.querySelector('p').textContent = text;
  }

  function showCode(code) {
    const wrap = document.createElement('div');
    wrap.className = 'setup-code-value';
    const codeEl = document.createElement('code');
    codeEl.textContent = code;
    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'setup-code-copy';
    copyBtn.textContent = 'Copy';
    copyBtn.addEventListener('click', function() {
      navigator.clipboard.writeText(code).then(function() {
        copyBtn.textContent = 'Copied';
        setTimeout(function() { copyBtn.textContent = 'Copy'; }, 1500);
      }).catch(function() { /* clipboard permission denied - code is still selectable text */ });
    });
    wrap.appendChild(codeEl);
    wrap.appendChild(copyBtn);
    result.innerHTML = '';
    result.appendChild(wrap);
    const hint = document.createElement('p');
    hint.className = 'setup-code-note';
    hint.textContent = 'Paste this into the config page’s "Setup Code" field, alongside your new password.';
    result.appendChild(hint);
  }

  // Reads and accumulates decoded text from the port for up to timeoutMs,
  // returning early the moment one of the three known response shapes
  // (cmd_gwcfg_show_setup_secret()'s own three printf() branches,
  // main/provisioning.c) shows up in what's been read so far - the command
  // itself is one printf() call, effectively instant, so this rarely runs
  // anywhere near the full timeout in practice.
  async function readResponse(reader, timeoutMs) {
    let buf = '';
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const remaining = deadline - Date.now();
      const { value, done } = await Promise.race([
        reader.read(),
        new Promise((resolve) => setTimeout(() => resolve({ value: undefined, done: false, timedOut: true }), remaining)),
      ]);
      if (done) break;
      if (value) buf += value;
      if (/device setup code:\s*[0-9a-fA-F]{32}/.test(buf) ||
          /already claimed/.test(buf) ||
          /onboarding is closed/.test(buf)) {
        return buf;
      }
    }
    return buf;
  }

  btn.addEventListener('click', async function() {
    btn.disabled = true;
    const originalText = btn.textContent;
    btn.textContent = 'Connecting…';
    showMessage('Connecting to the device over USB…', false);

    let port = null;
    try {
      port = await navigator.serial.requestPort();
      await port.open({ baudRate: 115200 });

      const textDecoder = new TextDecoderStream();
      const readableClosed = port.readable.pipeTo(textDecoder.writable);
      const reader = textDecoder.readable.getReader();

      const textEncoder = new TextEncoderStream();
      const writableClosed = textEncoder.readable.pipeTo(port.writable);
      const writer = textEncoder.writable.getWriter();

      try {
        btn.textContent = 'Reading…';
        // A leading newline first, in case a previous session left a
        // partial line pending - matches how a human would just press
        // Enter once before typing a command at an unfamiliar prompt.
        await writer.write('\r\n');
        await new Promise((r) => setTimeout(r, 150));
        await writer.write('gwcfg-show-setup-secret\r\n');

        const text = await readResponse(reader, 3000);
        const codeMatch = text.match(/device setup code:\s*([0-9a-fA-F]{32})/);
        if (codeMatch) {
          showCode(codeMatch[1]);
        } else if (/already claimed/.test(text)) {
          showMessage('This device already has an admin password set - there’s no setup code ' +
            'left to show. If you don’t know the password, use the factory-reset procedure under Troubleshooting ' +
            '(BOOT held 5s) and start over.', true);
        } else if (/onboarding is closed/.test(text)) {
          showMessage('This device’s setup window has closed without being claimed. Run ' +
            '“gwcfg-reopen-onboarding” from a serial terminal, or follow the factory-reset ' +
            'procedure under Troubleshooting, then try again.', true);
        } else {
          showMessage('No response from the device. Make sure no other serial terminal or monitor ' +
            'is connected to it right now (Web Serial only allows one connection at a time), then ' +
            'try again.', true);
        }
      } finally {
        // Chrome's own documented Web Serial teardown order (developer.chrome.com/articles/serial):
        // cancel the reader (propagates back through pipeTo to unlock port.readable), close the
        // writer (propagates through its own pipeTo to unlock port.writable), *then* port.close()
        // - out of order, port.close() throws because one side is still locked by an active pipe.
        await reader.cancel().catch(() => {});
        await readableClosed.catch(() => {});
        await writer.close().catch(() => {});
        await writableClosed.catch(() => {});
      }
    } catch (e) {
      if (e && e.name === 'NotFoundError') {
        // User cancelled the port picker - not an error worth showing.
        result.innerHTML = '';
      } else {
        showMessage('Couldn’t read from the device: ' + (e && e.message ? e.message : e) +
          '. Make sure it’s plugged in and not already open in another tab or program.', true);
      }
    } finally {
      if (port) {
        try { await port.close(); } catch (e) { /* already closed */ }
      }
      btn.disabled = false;
      btn.textContent = originalText;
    }
  });
})();

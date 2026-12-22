const api = globalThis.browser || globalThis.chrome
const STORAGE_KEY = 'anchor_ip_pairing_v1'
const PENDING_BINDS_KEY = 'anchor_ip_pending_binds_v1'
const PENDING_BIND_TTL_MS = 15 * 60 * 1000
const IS_EN = /^en\b/i.test(navigator.language || '')

const t = (zh, en) => (IS_EN ? en : zh)
const $ = (id) => document.getElementById(id)

function parsePairing(raw) {
  const m = /^anchor-v1:(\d{1,5}):([A-Za-z0-9_-]{8,})$/.exec(String(raw || '').trim())
  if (!m) return null
  const port = Number(m[1])
  if (!Number.isInteger(port) || port < 1 || port > 65535) return null
  return { port, token: m[2] }
}

async function loadPairing() {
  const res = await api.storage.local.get(STORAGE_KEY)
  return res?.[STORAGE_KEY] || null
}

async function savePairing(pairing) {
  if (!pairing) {
    await api.storage.local.remove(STORAGE_KEY)
    return
  }
  await api.storage.local.set({ [STORAGE_KEY]: pairing })
}

function prunePendingBinds(raw, now = Date.now()) {
  const clean = {}
  if (!raw || typeof raw !== 'object') return clean
  for (const [host, entry] of Object.entries(raw)) {
    if (
      entry &&
      typeof entry === 'object' &&
      typeof entry.boundAt === 'number' &&
      Number.isFinite(entry.boundAt) &&
      now - entry.boundAt <= PENDING_BIND_TTL_MS &&
      typeof entry.targetLineId === 'string'
    ) {
      clean[host] = entry
    }
  }
  return clean
}

async function loadPendingBind(host) {
  if (!host) return null
  try {
    const res = await api.storage.local.get(PENDING_BINDS_KEY)
    const pruned = prunePendingBinds(res?.[PENDING_BINDS_KEY])
    return pruned[host] || null
  } catch {
    return null
  }
}

async function savePendingBind(bind) {
  if (!bind?.host) return
  try {
    const res = await api.storage.local.get(PENDING_BINDS_KEY)
    const pruned = prunePendingBinds(res?.[PENDING_BINDS_KEY])
    pruned[bind.host] = bind
    await api.storage.local.set({ [PENDING_BINDS_KEY]: pruned })
  } catch {
    // Ignore storage errors so binding flow continues.
  }
}

async function localFetch(pairing, path, opts = {}) {
  const res = await fetch(`http://127.0.0.1:${pairing.port}${path}`, {
    ...opts,
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${pairing.token}`,
      ...(opts.body ? { 'Content-Type': 'application/json' } : {}),
      ...(opts.headers || {}),
    },
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`)
  return data
}

async function currentTabHost() {
  const tabs = await api.tabs.query({ active: true, currentWindow: true })
  const urlStr = tabs?.[0]?.url || ''
  try {
    const u = new URL(urlStr)
    if (u.protocol === 'http:' || u.protocol === 'https:') return u.hostname
  } catch {
    // Non-HTTP page (chrome://, about:blank, etc.)
  }
  return ''
}

function browserProcessGuess() {
  const ua = navigator.userAgent || ''
  const isWin = /Windows/i.test(ua)
  const isMac = /Macintosh|Mac OS X/i.test(ua)
  if (/Edg\//i.test(ua)) return isWin ? 'msedge.exe' : isMac ? 'Microsoft Edge' : 'msedge'
  if (/Firefox\//i.test(ua)) return isWin ? 'firefox.exe' : 'firefox'
  return isWin ? 'chrome.exe' : isMac ? 'Google Chrome' : 'chrome'
}

let state = {
  pairing: null,
  host: '',
  lines: [],
  route: null,
  observation: null,
  pendingBind: null,
}

function localizeStaticUi() {
  if (!IS_EN) return
  document.documentElement.lang = 'en'
  document.title = 'AnchorIP Browser Assistant'
  $('app-ver').textContent = 'Assistant'
  $('btn-refresh').textContent = 'Refresh'
  $('btn-pair-toggle').textContent = 'Pair'
  $('btn-save-pair').textContent = 'Save & Connect'
  $('btn-clear-pair').textContent = 'Clear'
  $('observe-title').textContent = 'Live Connection Observation'
  $('btn-observe').textContent = 'Check New Requests'
  $('btn-browser-check').textContent = 'Verify Browser Exit (IP / WebRTC)'
}

function formatClock(iso) {
  if (!iso) return ''
  try {
    return new Date(iso).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    })
  } catch {
    return ''
  }
}

function renderObservation() {
  const detailEl = $('observe-detail')
  if (!detailEl) return
  const { host, observation, pendingBind, lines } = state
  if (!host) {
    detailEl.textContent = t('当前非网页标签页，无法观测连接。', 'Open an http/https tab to observe connections.')
    return
  }
  if (!observation) {
    detailEl.textContent = pendingBind
      ? t(
          '规则已保存，等待新请求。请刷新当前网页后点「检查新连接」。',
          'Rule saved, waiting for new requests. Reload the page then click "Check New Requests".',
        )
      : t('尚未检查真实连接，点「检查新连接」查看内核活动记录。', 'Click "Check New Requests" to inspect live core connections.')
    return
  }
  if (!observation.observable) {
    detailEl.textContent =
      observation.note ||
      t(
        '客户端当前不可观测活动连接，请确认 AnchorIP 内核正在运行。',
        'Live connections are currently unavailable. Ensure AnchorIP core is running.',
      )
    return
  }

  const relevant = pendingBind
    ? (observation.items || []).filter((item) => item.isNewSince)
    : observation.items || []

  if (!relevant.length) {
    detailEl.textContent = pendingBind
      ? t(
          `尚未观察到 ${host} 在保存后的新请求（旧连接可能仍在复用）。请刷新网页后再次检查。`,
          `No new requests to ${host} observed after saving yet (older connections may still be reused). Reload the page and check again.`,
        )
      : t(
          `当前未发现 ${host} 的活动连接，请刷新或访问该站点后再检查。`,
          `No active connections observed for ${host}. Reload or interact with the site, then check again.`,
        )
    return
  }

  const outboundsByProcess = new Map()
  for (const item of relevant) {
    const procKey =
      item.processUnidentified || item.process === '未知进程'
        ? 'unknown'
        : String(item.process || '').toLowerCase()
    const set = outboundsByProcess.get(procKey) || new Set()
    set.add(item.actualLineName || item.outbound)
    outboundsByProcess.set(procKey, set)
  }
  const relevantMultiWindowAmbiguous = [...outboundsByProcess.values()].some(
    (set) => set.size > 1,
  )

  if (
    relevantMultiWindowAmbiguous ||
    (!pendingBind && observation.multiWindowAmbiguous)
  ) {
    const outbounds = [...new Set(relevant.map((i) => i.actualLineName || i.outbound))].join(' / ')
    detailEl.textContent = t(
      `同浏览器进程存在多条不同出站连接（${outbounds}），无法唯一归因到当前标签页，请在桌面端应用调度逐条核对。`,
      `Multiple distinct outbounds observed for the same browser process (${outbounds}); cannot uniquely attribute to this tab. Inspect in desktop Application Dispatch.`,
    )
    return
  }

  const identified = relevant.filter(
    (item) => !item.processUnidentified && item.process !== '未知进程',
  )
  if (!identified.length || (!pendingBind && observation.unidentifiedProcessOnly)) {
    const sample = relevant[0]
    const clock = formatClock(sample.startedAt)
    detailEl.textContent = t(
      `检测到 ${sample.host} 的活动连接（${clock || '刚刚'}，出站「${sample.actualLineName || sample.outbound}」），但内核未上报进程归属，无法确认是否来自当前浏览器，暂不计为真实命中。`,
      `Detected active connection to ${sample.host} (${clock || 'just now'}, via "${sample.actualLineName || sample.outbound}"), but the core did not report process ownership; cannot confirm it belongs to this browser.`,
    )
    return
  }

  const first = identified[0]
  const clock = formatClock(first.startedAt)
  const expectedLineId = pendingBind?.targetLineId || state.route?.lineId
  const hitExpected = expectedLineId && first.actualLineId === expectedLineId
  const matchedLine = lines.find((l) => l.id === first.actualLineId)
  const exitHint = matchedLine?.lockedExitIp
    ? t(` · 基准 ${matchedLine.lockedExitIp}`, ` · Ref ${matchedLine.lockedExitIp}`)
    : ''

  if (hitExpected) {
    detailEl.textContent = t(
      `已观察到真实命中：${first.process} → ${first.host}（${clock || '刚刚'}）走「${first.actualLineName || first.outbound}」${exitHint}。`,
      `Observed live hit: ${first.process} → ${first.host} (${clock || 'just now'}) via "${first.actualLineName || first.outbound}"${exitHint}.`,
    )
  } else if (expectedLineId) {
    detailEl.textContent = t(
      `新连接未命中预期：${first.process} → ${first.host}（${clock || '刚刚'}）实际出站为「${first.actualLineName || first.outbound}」（规则 ${first.rule || '未知'}）。`,
      `New request missed expected line: ${first.process} → ${first.host} (${clock || 'just now'}) went via "${first.actualLineName || first.outbound}" (${first.rule || 'unknown rule'}).`,
    )
  } else {
    detailEl.textContent = t(
      `观察到连接：${first.process} → ${first.host}（${clock || '刚刚'}）出站「${first.actualLineName || first.outbound}」。`,
      `Observed connection: ${first.process} → ${first.host} (${clock || 'just now'}) via "${first.actualLineName || first.outbound}".`,
    )
  }
}

function renderRoute() {
  const { host, route, lines } = state
  $('tab-host').textContent = host || t('非网页标签页', 'Non-web tab')
  const pill = $('route-pill')
  const hopList = $('hop-list')
  const warnBox = $('warn-box')
  hopList.innerHTML = ''

  if (!host || !route) {
    pill.textContent = t('仅支持网页', 'Web tabs only')
    pill.dataset.tone = ''
    $('route-line').textContent = t(
      '打开任意 http/https 网站即可查看固定 IP 规则预测与真实连接',
      'Open any http/https site to view predicted rules and live connections.',
    )
    $('route-rule').textContent = ''
    warnBox.hidden = true
  } else {
    const outcomeMap = {
      fixed_ip: [t('规则预计：固定专线', 'Predicted: Fixed IP'), 'ok'],
      paused_lock: [t('专线锁定暂停', 'Line Lock Paused'), 'err'],
      proxy: [t('规则预计：普通代理', 'Predicted: Proxy'), 'warn'],
      direct: [t('规则预计：本机直连', 'Predicted: DIRECT'), 'warn'],
      reject: [t('规则预计：拦截', 'Predicted: REJECT'), 'err'],
    }
    const [label, tone] = outcomeMap[route.outcome] || [t('规则未知', 'Unknown'), '']
    pill.textContent = label
    pill.dataset.tone = tone
    $('route-line').textContent = route.lineName
      ? t(`预计线路：${route.lineName}（${route.targetGroup}）`, `Predicted line: ${route.lineName} (${route.targetGroup})`)
      : t(`预计出站：${route.targetGroup}`, `Predicted outbound: ${route.targetGroup}`)
    $('route-rule').textContent = route.matchedRule
      ? t(`预计命中第 ${route.matchedRuleIndex ?? '-'} 条规则：${route.matchedRule}`, `Matched rule #${route.matchedRuleIndex ?? '-'}: ${route.matchedRule}`)
      : t('未命中显式规则', 'No explicit rule matched')
    for (const hop of route.hopSummary || []) {
      const li = document.createElement('li')
      li.textContent = hop
      hopList.appendChild(li)
    }
    if (route.warnings?.length) {
      warnBox.textContent = route.warnings.join(' ')
      warnBox.hidden = false
    } else {
      warnBox.hidden = true
    }
  }

  renderObservation()

  const listEl = $('lines-list')
  listEl.innerHTML = ''
  const readyLines = lines.filter((l) => l.ready)
  if (!readyLines.length) {
    listEl.textContent = t(
      '尚未启用可用固定专线，请在 AnchorIP 客户端中完成配置。',
      'No enabled fixed-IP lines available. Configure one in the AnchorIP desktop app.',
    )
    return
  }

  for (const line of readyLines) {
    const row = document.createElement('div')
    row.className = 'line-row'
    const isMatched = route?.lineId === line.id
    row.dataset.active = String(isMatched)

    const info = document.createElement('div')
    info.className = 'line-info'
    const nameEl = document.createElement('div')
    nameEl.className = 'line-name'
    nameEl.textContent = `${line.name}${line.paused ? t('（已锁定暂停）', ' (Paused)') : ''}`
    const subEl = document.createElement('div')
    subEl.className = 'line-sub'
    subEl.textContent = [
      line.lockedExitIp ? t(`基准 ${line.lockedExitIp}`, `Ref ${line.lockedExitIp}`) : null,
      line.localPort ? `:${line.localPort}` : null,
      line.exitLockMode !== 'alertOnly' ? line.exitLockMode : null,
    ]
      .filter(Boolean)
      .join(' · ') || t('固定住宅专线', 'Fixed residential line')
    info.append(nameEl, subEl)

    const btn = document.createElement('button')
    btn.type = 'button'
    btn.className = isMatched ? 'btn' : 'btn primary'
    btn.textContent = isMatched ? t('预计命中', 'Predicted') : t('始终使用', 'Always Use')
    btn.disabled = !host || isMatched
    btn.onclick = async () => {
      $('action-msg').textContent = t(`正在将 ${host} 绑定至「${line.name}」…`, `Binding ${host} to "${line.name}"…`)
      try {
        const browserProc = browserProcessGuess()
        const updated = await localFetch(state.pairing, '/api/v1/bind-domain', {
          method: 'POST',
          body: JSON.stringify({
            domain: host,
            lineId: line.id,
            process: browserProc,
          }),
        })
        // Record the post-apply timestamp returned by the backend (never click time)
        // so connections opened while Mihomo was reloading are never misclassified as post-bind hits/misses.
        const boundAt =
          typeof updated?.appliedAt === 'number' &&
          Number.isFinite(updated.appliedAt) &&
          updated.appliedAt > 0
            ? Math.trunc(updated.appliedAt)
            : Date.now()
        state.route = updated
        state.pendingBind = {
          host,
          targetLineId: line.id,
          targetLineName: line.name,
          boundAt,
        }
        await savePendingBind(state.pendingBind)
        state.observation = null
        if (updated.lineId === line.id) {
          $('action-msg').textContent = t(
            `规则已保存，等待新请求：预计命中「${line.name}」。请刷新网页后点「检查新连接」核对真实出站。`,
            `Rule saved, waiting for new requests: predicted to hit "${line.name}". Reload the page then click "Check New Requests".`,
          )
        } else {
          const actual = updated.lineName || updated.targetGroup || t('其他出口', 'another outbound')
          const reason = updated.matchedRule
            ? t(`存在更高优先级规则 ${updated.matchedRule}`, `higher-priority rule ${updated.matchedRule}`)
            : t('存在更高优先级的进程或模式规则', 'a higher-priority process or mode rule')
          $('action-msg').textContent = t(
            `规则已保存至「${line.name}」，但当前预计仍命中「${actual}」（${reason}）。请调整冲突规则后再测试新请求。`,
            `Rule saved to "${line.name}", but prediction still hits "${actual}" (${reason}). Resolve the higher-priority rule before testing.`,
          )
        }
        renderRoute()
      } catch (err) {
        $('action-msg').textContent = t(`绑定失败：${err.message}`, `Bind failed: ${err.message}`)
      }
    }

    row.append(info, btn)
    listEl.appendChild(row)
  }
}

async function checkObservation() {
  if (!state.pairing || !state.host) return
  const params = new URLSearchParams({
    domain: state.host,
    process: browserProcessGuess(),
  })
  if (state.pendingBind?.host === state.host) {
    params.set('since', String(state.pendingBind.boundAt))
  }
  try {
    state.observation = await localFetch(
      state.pairing,
      `/api/v1/observe?${params.toString()}`,
    )
  } catch (err) {
    state.observation = {
      observable: false,
      domain: state.host,
      matchedCount: 0,
      newMatchCount: 0,
      multiWindowAmbiguous: false,
      items: [],
      note: t(`检查活动连接失败：${err.message}`, `Failed to observe live connections: ${err.message}`),
    }
  }
  renderObservation()
}

async function refresh() {
  localizeStaticUi()
  const pairing = await loadPairing()
  state.pairing = pairing
  if (!pairing) {
    $('conn-dot').dataset.state = 'err'
    $('pair-panel').hidden = false
    $('main-panel').hidden = true
    return
  }

  try {
    const [status, linesData, host] = await Promise.all([
      localFetch(pairing, '/api/v1/status'),
      localFetch(pairing, '/api/v1/lines'),
      currentTabHost(),
    ])
    $('conn-dot').dataset.state = 'ok'
    $('app-ver').textContent = `V${status.version} · ${status.mode}`
    $('pair-panel').hidden = true
    $('main-panel').hidden = false
    state.host = host
    state.lines = linesData.lines || []
    state.pendingBind = host ? await loadPendingBind(host) : null
    state.observation = null
    if (host) {
      const params = new URLSearchParams({ host, process: browserProcessGuess() })
      state.route = await localFetch(pairing, `/api/v1/explain?${params.toString()}`)
      await checkObservation()
    } else {
      state.route = null
      state.observation = null
    }
    renderRoute()
  } catch (err) {
    $('conn-dot').dataset.state = 'err'
    $('pair-panel').hidden = false
    $('main-panel').hidden = true
    $('pair-msg').textContent = t(
      `无法连接本机 AnchorIP（${err.message}），请确认客户端已启动或重新粘贴配对码。`,
      `Cannot connect to local AnchorIP (${err.message}). Confirm the desktop app is running or paste a fresh pairing code.`,
    )
  }
}

$('btn-refresh').onclick = () => refresh()
$('btn-observe').onclick = () => checkObservation()
$('btn-pair-toggle').onclick = () => {
  $('pair-panel').hidden = !$('pair-panel').hidden
}
$('btn-save-pair').onclick = async () => {
  const parsed = parsePairing($('pair-input').value)
  if (!parsed) {
    $('pair-msg').textContent = t(
      '配对码格式无效，应为 anchor-v1:端口:令牌',
      'Invalid pairing code format (expected anchor-v1:port:token).',
    )
    return
  }
  await savePairing(parsed)
  $('pair-msg').textContent = t('正在连接…', 'Connecting…')
  await refresh()
}
$('btn-clear-pair').onclick = async () => {
  await savePairing(null)
  $('pair-input').value = ''
  $('pair-msg').textContent = t('已清除本机配对信息。', 'Local pairing cleared.')
  await refresh()
}
$('btn-browser-check').onclick = () => {
  const matched = state.lines.find((l) => l.id === state.route?.lineId)
  const hash = new URLSearchParams()
  if (matched?.lockedExitIp) hash.set('expected', matched.lockedExitIp)
  if (matched?.name) hash.set('line', matched.name)
  const url = `https://anchor-ip.cc/check/${hash.toString() ? `#${hash.toString()}` : ''}`
  api.tabs.create({ url })
}

refresh()

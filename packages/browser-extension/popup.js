const api = globalThis.browser || globalThis.chrome
const STORAGE_KEY = 'anchor_ip_pairing_v1'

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

let state = { pairing: null, host: '', lines: [], route: null }

function renderRoute() {
  const { host, route, lines } = state
  $('tab-host').textContent = host || '非网页标签页'
  const pill = $('route-pill')
  const hopList = $('hop-list')
  const warnBox = $('warn-box')
  hopList.innerHTML = ''

  if (!host || !route) {
    pill.textContent = '仅支持网页'
    pill.dataset.tone = ''
    $('route-line').textContent = '打开任意 http/https 网站即可查看固定 IP 命中结果'
    $('route-rule').textContent = ''
    warnBox.hidden = true
  } else {
    const outcomeMap = {
      fixed_ip: ['已命中固定专线', 'ok'],
      paused_lock: ['专线锁定暂停', 'err'],
      proxy: ['普通代理', 'warn'],
      direct: ['本机直连', 'warn'],
      reject: ['规则拦截', 'err'],
    }
    const [label, tone] = outcomeMap[route.outcome] || ['未知', '']
    pill.textContent = label
    pill.dataset.tone = tone
    $('route-line').textContent = route.lineName
      ? `${route.lineName}（${route.targetGroup}）`
      : `目标出口：${route.targetGroup}`
    $('route-rule').textContent = route.matchedRule
      ? `命中第 ${route.matchedRuleIndex ?? '-'} 条规则：${route.matchedRule}`
      : '未命中显式规则'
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

  const listEl = $('lines-list')
  listEl.innerHTML = ''
  const readyLines = lines.filter((l) => l.ready)
  if (!readyLines.length) {
    listEl.textContent = '尚未启用可用固定专线，请在 AnchorIP 客户端中完成配置。'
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
    nameEl.textContent = `${line.name}${line.paused ? '（已锁定暂停）' : ''}`
    const subEl = document.createElement('div')
    subEl.className = 'line-sub'
    subEl.textContent = [
      line.lockedExitIp ? `基准 ${line.lockedExitIp}` : null,
      line.localPort ? `:${line.localPort}` : null,
      line.exitLockMode !== 'alertOnly' ? line.exitLockMode : null,
    ]
      .filter(Boolean)
      .join(' · ') || '固定住宅专线'
    info.append(nameEl, subEl)

    const btn = document.createElement('button')
    btn.type = 'button'
    btn.className = isMatched ? 'btn' : 'btn primary'
    btn.textContent = isMatched ? '当前使用' : '始终使用'
    btn.disabled = !host || isMatched
    btn.onclick = async () => {
      $('action-msg').textContent = `正在将 ${host} 绑定至「${line.name}」…`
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
        state.route = updated
        if (updated.lineId === line.id) {
          $('action-msg').textContent = `已保存并验证：${host} 已命中「${line.name}」。`
        } else {
          const actual = updated.lineName || updated.targetGroup || '其他出口'
          const reason = updated.matchedRule
            ? `命中更高优先级规则 ${updated.matchedRule}`
            : '存在更高优先级的进程或模式规则'
          $('action-msg').textContent = `已保存域名至「${line.name}」，但当前浏览器实际仍命中「${actual}」（${reason}）。`
        }
        renderRoute()
      } catch (err) {
        $('action-msg').textContent = `绑定失败：${err.message}`
      }
    }

    row.append(info, btn)
    listEl.appendChild(row)
  }
}

async function refresh() {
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
    if (host) {
      const params = new URLSearchParams({ host, process: browserProcessGuess() })
      state.route = await localFetch(pairing, `/api/v1/explain?${params.toString()}`)
    } else {
      state.route = null
    }
    renderRoute()
  } catch (err) {
    $('conn-dot').dataset.state = 'err'
    $('pair-panel').hidden = false
    $('main-panel').hidden = true
    $('pair-msg').textContent = `无法连接本机 AnchorIP（${err.message}），请确认客户端已启动或重新粘贴配对码。`
  }
}

$('btn-refresh').onclick = () => refresh()
$('btn-pair-toggle').onclick = () => {
  $('pair-panel').hidden = !$('pair-panel').hidden
}
$('btn-save-pair').onclick = async () => {
  const parsed = parsePairing($('pair-input').value)
  if (!parsed) {
    $('pair-msg').textContent = '配对码格式无效，应为 anchor-v1:端口:令牌'
    return
  }
  await savePairing(parsed)
  $('pair-msg').textContent = '正在连接…'
  await refresh()
}
$('btn-clear-pair').onclick = async () => {
  await savePairing(null)
  $('pair-input').value = ''
  $('pair-msg').textContent = '已清除本机配对信息。'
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

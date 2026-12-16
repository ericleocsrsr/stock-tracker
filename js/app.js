/**
 * 個人台股交易紀錄本 - 主應用程式邏輯
 */

(() => {
  // ===== State =====
  let state = {
    transactions: [],
    marketPrices: {},
    quoteMeta: {},
    settings: { ...DEFAULT_SETTINGS },
    updatedAt: '',
    expandedCodes: new Set(),
    activeTab: 'holdings'
  };

  let isFetchingQuotes = false;
  let cloudPushTimer = null;
  let isSyncingCloud = false;

  let portfolio = null;
  let charts = { allocation: null, monthly: null, costVsValue: null };
  let toastTimer = null;

  // ===== Utilities =====
  const $ = (id) => document.getElementById(id);

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function fmtInt(n) {
    return Math.round(Number(n || 0)).toLocaleString('zh-TW');
  }

  function fmtMoney(n) {
    return '$' + fmtInt(n);
  }

  function fmtSignedMoney(n) {
    const val = Math.round(Number(n || 0));
    if (val > 0) return '+$' + val.toLocaleString('zh-TW');
    if (val < 0) return '-$' + Math.abs(val).toLocaleString('zh-TW');
    return '$0';
  }

  function fmtPrice(n) {
    if (n === null || n === undefined || Number.isNaN(Number(n))) return '--';
    return Number(n).toLocaleString('zh-TW', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    });
  }

  function fmtPct(n) {
    if (n === null || n === undefined || Number.isNaN(Number(n))) return '--';
    const val = Number(n);
    const sign = val > 0 ? '+' : '';
    return `${sign}${val.toFixed(2)}%`;
  }

  function pnlClass(n) {
    if (n > 0.0001) return 'text-gain';
    if (n < -0.0001) return 'text-loss';
    return 'text-muted';
  }

  function todayIso() {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function showToast(msg) {
    const el = $('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
  }

  // ===== Persistence =====
  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed.transactions)) {
          state.transactions = parsed.transactions;
          state.marketPrices = parsed.marketPrices || {};
          state.quoteMeta = parsed.quoteMeta || {};
          state.settings = { ...DEFAULT_SETTINGS, ...(parsed.settings || {}) };
          state.updatedAt = parsed.updatedAt || '';
          return;
        }
      }
    } catch (e) {
      console.warn('無法讀取 LocalStorage，改用預設資料', e);
    }
    state.transactions = INITIAL_TRANSACTIONS.map(t => ({ ...t }));
    state.marketPrices = { ...INITIAL_MARKET_PRICES };
    state.quoteMeta = {};
    state.settings = { ...DEFAULT_SETTINGS };
    state.updatedAt = '';
    saveState({ sync: false });
  }

  function saveState({ sync = true } = {}) {
    if (sync) {
      state.updatedAt = new Date().toISOString();
    }
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        transactions: state.transactions,
        marketPrices: state.marketPrices,
        quoteMeta: state.quoteMeta,
        settings: state.settings,
        updatedAt: state.updatedAt
      }));
    } catch (e) {
      console.warn('儲存失敗', e);
    }
    if (sync) {
      scheduleCloudPush();
    }
  }

  function applyThemeAndScheme() {
    document.documentElement.setAttribute('data-theme', state.settings.theme);
    document.documentElement.setAttribute('data-color-scheme', state.settings.colorScheme);
    $('btnToggleTheme').textContent = state.settings.theme === 'dark' ? '☀️ 切換淺色模式' : '🌙 切換深色模式';
  }

  // ===== Main Render =====
  function recomputeAndRender() {
    portfolio = StockCalc.computePortfolio(
      state.transactions,
      state.marketPrices,
      state.settings
    );
    applyThemeAndScheme();
    renderKpis();
    renderHoldingsTable();
    renderClosedHoldings();
    renderKnownStocksDatalist();
  }

  function renderKpis() {
    const s = portfolio.summary;
    $('kpiTotalCost').textContent = fmtMoney(s.totalCost);
    $('kpiHoldingsMeta').textContent = `持有 ${s.activeCount} 檔・共 ${s.txCount} 筆交易`;

    const feeBadge = $('kpiFeeModeBadge');
    if (state.settings.includeFees) {
      const discText = (state.settings.feeDiscount * 10).toFixed(1).replace(/\.0$/, '');
      feeBadge.textContent = `含手續費 (${discText}折)`;
    } else {
      feeBadge.textContent = '純成交成本';
    }
    $('chkQuickFeeToggle').checked = state.settings.includeFees;

    $('kpiMarketValue').textContent = fmtMoney(s.totalMarketValue);
    if (s.pricedHoldingsCount === 0) {
      $('kpiPriceHint').textContent = '尚未輸入最新市價（暫以成本計）';
    } else if (s.pricedHoldingsCount < s.activeCount) {
      $('kpiPriceHint').textContent = `已輸入 ${s.pricedHoldingsCount}/${s.activeCount} 檔市價`;
    } else {
      $('kpiPriceHint').textContent = `已依全部 ${s.activeCount} 檔最新市價估算`;
    }

    const uPnlEl = $('kpiUnrealizedPnl');
    const uRoiEl = $('kpiUnrealizedRoi');
    if (s.pricedHoldingsCount === 0) {
      uPnlEl.textContent = '--';
      uPnlEl.className = 'kpi-value num text-muted';
      uRoiEl.textContent = '--';
      uRoiEl.className = 'num text-muted';
      $('kpiUnrealizedSub').textContent = '於持股表輸入目前股價即可試算';
    } else {
      uPnlEl.textContent = fmtSignedMoney(s.totalUnrealizedPnl);
      uPnlEl.className = `kpi-value num ${pnlClass(s.totalUnrealizedPnl)}`;
      uRoiEl.textContent = fmtPct(s.totalUnrealizedRoi);
      uRoiEl.className = `num ${pnlClass(s.totalUnrealizedPnl)}`;
      $('kpiUnrealizedSub').textContent = state.settings.includeFees
        ? '已扣除預估賣出手續費與證交稅'
        : '純價差損益（未扣賣出稅費）';
    }

    const totalBooked = s.totalRealizedPnl + s.totalDividends;
    const rEl = $('kpiRealizedTotal');
    rEl.textContent = fmtSignedMoney(totalBooked);
    rEl.className = `kpi-value num ${pnlClass(totalBooked)}`;
    $('kpiRealizedBreakdown').textContent = `已實現 ${fmtSignedMoney(s.totalRealizedPnl)}・股利 ${fmtMoney(s.totalDividends)}`;
  }

  function renderHoldingsTable() {
    const tbody = $('holdingsTableBody');
    const mobileList = $('holdingsMobileList');
    if (portfolio.holdings.length === 0) {
      tbody.innerHTML = `
        <tr>
          <td colspan="10" class="empty-state">
            目前沒有持股，點擊右上角「＋ 新增交易」開始記錄吧！
          </td>
        </tr>`;
      if (mobileList) {
        mobileList.innerHTML = `
          <div class="empty-state">
            目前沒有持股，點擊右上角「＋ 新增交易」開始記錄吧！
          </div>`;
      }
      return;
    }

    const rows = [];
    const mobileCards = [];
    portfolio.holdings.forEach((h, idx) => {
      const altClass = idx % 2 === 1 ? ' is-alt' : '';
      const expanded = state.expandedCodes.has(h.code);
      const priceVal = h.currentPrice !== null ? h.currentPrice : '';
      const hasPrice = h.currentPrice !== null;
      const meta = state.quoteMeta[h.code];
      let quoteSubHtml = '';
      if (meta && hasPrice && Number(h.currentPrice) === Number(meta.price)) {
        const sp = Number(meta.spread || 0);
        const arrow = sp > 0 ? '▲' : (sp < 0 ? '▼' : '—');
        quoteSubHtml = `<div class="${pnlClass(sp)}" style="font-size:0.78rem;margin-top:2px;">${arrow} ${Math.abs(sp).toFixed(2)} (${fmtPct(meta.changePct)})</div>`;
      }
      const pnlHtml = hasPrice
        ? `<div class="${pnlClass(h.unrealizedPnl)}" style="font-weight:700">${fmtSignedMoney(h.unrealizedPnl)}</div>
           <div class="${pnlClass(h.unrealizedPnl)}" style="font-size:0.8rem">${fmtPct(h.unrealizedRoi)}</div>`
        : `<span class="text-muted">--</span>`;

      rows.push(`
        <tr class="holding-row${altClass}">
          <td>
            <div class="stock-cell">
              <button class="expand-btn" data-action="toggle-expand" data-code="${escapeHtml(h.code)}" title="展開/收合交易明細">
                ${expanded ? '▼' : '▶'}
              </button>
              <div>
                <div style="display:flex;align-items:center;gap:6px;">
                  <span class="stock-code">${escapeHtml(h.code)}</span>
                  ${h.isEtf ? '<span class="badge badge-etf">ETF</span>' : ''}
                </div>
                <div class="stock-name">${escapeHtml(h.name)}</div>
              </div>
            </div>
          </td>
          <td class="text-right num" style="font-weight:600">${fmtInt(h.shares)}</td>
          <td class="text-right num">${fmtPrice(h.avgCost)}</td>
          <td class="text-right num">${fmtMoney(h.totalCost)}</td>
          <td class="text-right">
            <input
              type="number"
              class="price-input"
              step="0.05"
              min="0"
              placeholder="輸入股價"
              value="${priceVal}"
              data-price-code="${escapeHtml(h.code)}"
              aria-label="${escapeHtml(h.name)} 目前股價"
            />
            ${quoteSubHtml}
          </td>
          <td class="text-right num">${fmtMoney(h.marketValue)}</td>
          <td class="text-right num">${pnlHtml}</td>
          <td class="text-right num text-muted">${fmtPrice(h.breakevenPrice)}</td>
          <td class="text-right num">
            <div class="weight-bar-wrap">
              <span>${h.weight.toFixed(1)}%</span>
              <div class="weight-bar"><div class="weight-bar-fill" style="width:${Math.min(100, h.weight)}%"></div></div>
            </div>
          </td>
          <td class="text-center">
            <div class="row-actions">
              <button class="btn btn-sm" data-action="quick-buy" data-code="${escapeHtml(h.code)}" data-name="${escapeHtml(h.name)}">加碼</button>
              <button class="btn btn-sm" data-action="quick-sell" data-code="${escapeHtml(h.code)}" data-name="${escapeHtml(h.name)}">賣出</button>
              <button class="btn btn-sm" data-action="quick-div" data-code="${escapeHtml(h.code)}" data-name="${escapeHtml(h.name)}">股利</button>
            </div>
          </td>
        </tr>
      `);

      // Mobile enlarged compact card
      const mobileLotsHtml = expanded ? `
        <div class="m-lots">
          ${[...h.transactions]
            .sort((a, b) => b.date.localeCompare(a.date))
            .map(tx => `
              <div class="m-lot-item">
                <div class="m-lot-left">
                  <span class="num m-lot-date">${escapeHtml(tx.date)}</span>
                  ${renderTypeBadge(tx.type)}
                  <span class="num">${tx.type === 'dividend' ? '' : `${fmtInt(tx.shares)}股 × ${fmtPrice(tx.price)}`}</span>
                </div>
                <div style="display:flex;align-items:center;gap:6px;">
                  <span class="num m-lot-amt">${fmtMoney(tx.netAmount)}</span>
                  <button class="btn btn-sm" style="padding:2px 6px;" data-action="edit-tx" data-id="${escapeHtml(tx.id)}">改</button>
                  <button class="btn btn-sm" style="padding:2px 6px;" data-action="delete-tx" data-id="${escapeHtml(tx.id)}">刪</button>
                </div>
              </div>
            `).join('')}
        </div>
      ` : '';

      mobileCards.push(`
        <article class="m-holding-card${altClass}" data-card-code="${escapeHtml(h.code)}">
          <div class="m-card-top">
            <button class="m-stock-toggle" data-action="toggle-expand" data-code="${escapeHtml(h.code)}" aria-expanded="${expanded ? 'true' : 'false'}">
              <span class="m-arrow">${expanded ? '▼' : '▶'}</span>
              <span class="m-stock-name">${escapeHtml(h.name)}</span>
              <span class="m-stock-code num">${escapeHtml(h.code)}</span>
              ${h.isEtf ? '<span class="badge badge-etf">ETF</span>' : ''}
            </button>
            <div class="m-pnl num" data-m-pnl="${escapeHtml(h.code)}">
              ${hasPrice
                ? `<div class="m-pnl-val ${pnlClass(h.unrealizedPnl)}">${fmtSignedMoney(h.unrealizedPnl)}</div>
                   <div class="m-pnl-roi ${pnlClass(h.unrealizedPnl)}">${fmtPct(h.unrealizedRoi)}</div>`
                : '<div class="m-pnl-val text-muted">--</div>'}
            </div>
          </div>

          <div class="m-metrics-grid">
            <div class="m-metric">
              <span class="m-metric-label">持有 / 均價</span>
              <span class="m-metric-val num">${fmtInt(h.shares)}股</span>
              <span class="m-metric-sub num">均 ${fmtPrice(h.avgCost)}</span>
            </div>
            <div class="m-metric">
              <span class="m-metric-label">成本 / 市值</span>
              <span class="m-metric-val num" data-m-mv="${escapeHtml(h.code)}">${fmtMoney(h.marketValue)}</span>
              <span class="m-metric-sub num">本 ${fmtMoney(h.totalCost)}</span>
            </div>
            <div class="m-metric m-metric-price">
              <span class="m-metric-label">現價 (可微調)</span>
              <input
                type="number"
                class="price-input m-price-input"
                step="0.05"
                min="0"
                placeholder="輸入"
                value="${priceVal}"
                data-price-code="${escapeHtml(h.code)}"
                aria-label="${escapeHtml(h.name)} 目前股價"
              />
              ${quoteSubHtml}
            </div>
          </div>

          <div class="m-card-foot">
            <div class="m-foot-meta num">
              兩平 <strong>${fmtPrice(h.breakevenPrice)}</strong> ・ 佔比 <strong>${h.weight.toFixed(1)}%</strong>
            </div>
            <div class="row-actions">
              <button class="btn btn-sm" data-action="quick-buy" data-code="${escapeHtml(h.code)}" data-name="${escapeHtml(h.name)}">加碼</button>
              <button class="btn btn-sm" data-action="quick-sell" data-code="${escapeHtml(h.code)}" data-name="${escapeHtml(h.name)}">賣出</button>
              <button class="btn btn-sm" data-action="quick-div" data-code="${escapeHtml(h.code)}" data-name="${escapeHtml(h.name)}">股利</button>
            </div>
          </div>

          ${mobileLotsHtml}
        </article>
      `);

      if (expanded) {
        const lotRows = [...h.transactions]
          .sort((a, b) => b.date.localeCompare(a.date))
          .map(tx => `
            <tr>
              <td class="num">${escapeHtml(tx.date)}</td>
              <td>${renderTypeBadge(tx.type)}</td>
              <td class="text-right num">${tx.type === 'dividend' ? '--' : fmtInt(tx.shares)}</td>
              <td class="text-right num">${tx.type === 'dividend' ? fmtMoney(tx.netAmount) : fmtPrice(tx.price)}</td>
              <td class="text-right num">${fmtMoney(tx.netAmount)}</td>
              <td class="text-muted">${escapeHtml(tx.note || '')}</td>
              <td class="text-center">
                <div class="row-actions">
                  <button class="btn btn-sm" data-action="edit-tx" data-id="${escapeHtml(tx.id)}">編輯</button>
                  <button class="btn btn-sm" data-action="delete-tx" data-id="${escapeHtml(tx.id)}">刪除</button>
                </div>
              </td>
            </tr>
          `).join('');

        rows.push(`
          <tr class="lots-row">
            <td colspan="10">
              <table class="lots-mini-table">
                <thead>
                  <tr>
                    <th>日期</th>
                    <th>類別</th>
                    <th class="text-right">股數</th>
                    <th class="text-right">成交價</th>
                    <th class="text-right">淨額</th>
                    <th>備註</th>
                    <th class="text-center">操作</th>
                  </tr>
                </thead>
                <tbody>${lotRows}</tbody>
              </table>
            </td>
          </tr>
        `);
      }
    });

    tbody.innerHTML = rows.join('');
    if (mobileList) {
      mobileList.innerHTML = mobileCards.join('');
    }
  }

  function renderClosedHoldings() {
    const card = $('closedHoldingsCard');
    const tbody = $('closedHoldingsBody');
    if (portfolio.closedHoldings.length === 0) {
      card.style.display = 'none';
      return;
    }
    card.style.display = 'block';
    tbody.innerHTML = portfolio.closedHoldings.map(c => `
      <tr>
        <td>
          <strong>${escapeHtml(c.code)}</strong>
          <span class="stock-name" style="margin-left:6px;">${escapeHtml(c.name)}</span>
        </td>
        <td class="text-right num">${c.buyCount}</td>
        <td class="text-right num">${c.sellCount}</td>
        <td class="text-right num ${pnlClass(c.realizedPnl)}" style="font-weight:700">${fmtSignedMoney(c.realizedPnl)}</td>
        <td class="text-right num">${fmtMoney(c.dividends)}</td>
        <td class="text-right num">${escapeHtml(c.lastTxDate)}</td>
      </tr>
    `).join('');
  }

  function renderTypeBadge(type) {
    if (type === 'buy') return '<span class="badge badge-buy">買進</span>';
    if (type === 'sell') return '<span class="badge badge-sell">賣出</span>';
    if (type === 'dividend') return '<span class="badge badge-div">現金股利</span>';
    if (type === 'stock_dividend') return '<span class="badge badge-div">股票股利</span>';
    return escapeHtml(type);
  }

  function renderFilterOptions() {
    const sel = $('filterStock');
    const current = sel.value;
    const stocks = portfolio.allPositions
      .map(p => ({ code: p.code, name: p.name }))
      .sort((a, b) => a.code.localeCompare(b.code));

    sel.innerHTML = '<option value="all">全部股票</option>' +
      stocks.map(s => `<option value="${escapeHtml(s.code)}">${escapeHtml(s.code)} ${escapeHtml(s.name)}</option>`).join('');

    if (stocks.some(s => s.code === current)) {
      sel.value = current;
    }
  }

  function renderLedgerTable() {
    const stockFilter = $('filterStock').value;
    const typeFilter = $('filterType').value;
    const keyword = $('filterSearch').value.trim().toLowerCase();

    const list = portfolio.transactions.filter(tx => {
      if (stockFilter !== 'all' && tx.code !== stockFilter) return false;
      if (typeFilter !== 'all' && tx.type !== typeFilter) return false;
      if (keyword) {
        const hay = `${tx.code} ${tx.name} ${tx.note || ''} ${tx.date}`.toLowerCase();
        if (!hay.includes(keyword)) return false;
      }
      return true;
    });

    const tbody = $('ledgerTableBody');
    if (list.length === 0) {
      tbody.innerHTML = `
        <tr>
          <td colspan="11" class="empty-state">找不到符合條件的交易紀錄</td>
        </tr>`;
      return;
    }

    tbody.innerHTML = list.map(tx => {
      const priceText = tx.type === 'dividend'
        ? fmtMoney(tx.netAmount)
        : (tx.type === 'stock_dividend' ? '配股' : fmtPrice(tx.price));
      const sharesText = tx.type === 'dividend' ? '--' : fmtInt(tx.shares);
      const pnlHtml = tx.realizedPnl !== null
        ? `<div class="${pnlClass(tx.realizedPnl)}" style="font-weight:700">${fmtSignedMoney(tx.realizedPnl)}</div>
           <div class="${pnlClass(tx.realizedPnl)}" style="font-size:0.74rem">${fmtPct(tx.realizedRoi)}</div>`
        : '<span class="text-muted">--</span>';

      return `
        <tr>
          <td class="num">${escapeHtml(tx.date)}</td>
          <td>${renderTypeBadge(tx.type)}</td>
          <td>
            <strong>${escapeHtml(tx.code)}</strong>
            <span class="stock-name" style="margin-left:4px;">${escapeHtml(tx.name)}</span>
          </td>
          <td class="text-right num">${sharesText}</td>
          <td class="text-right num">${priceText}</td>
          <td class="text-right num text-muted">${tx.effectiveFee > 0 ? fmtMoney(tx.effectiveFee) : '--'}</td>
          <td class="text-right num text-muted">${tx.effectiveTax > 0 ? fmtMoney(tx.effectiveTax) : '--'}</td>
          <td class="text-right num" style="font-weight:600">${fmtMoney(tx.netAmount)}</td>
          <td class="text-right num">${pnlHtml}</td>
          <td class="text-muted" style="max-width:180px;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(tx.note || '')}</td>
          <td class="text-center">
            <div class="row-actions">
              <button class="btn btn-sm" data-action="edit-tx" data-id="${escapeHtml(tx.id)}">編輯</button>
              <button class="btn btn-sm" data-action="delete-tx" data-id="${escapeHtml(tx.id)}">刪除</button>
            </div>
          </td>
        </tr>
      `;
    }).join('');
  }

  function renderKnownStocksDatalist() {
    const dl = $('knownStocksList');
    dl.innerHTML = portfolio.allPositions
      .map(p => `<option value="${escapeHtml(p.code)}">${escapeHtml(p.name)}</option>`)
      .join('');
  }

  // ===== Simulators =====
  function populateSimulatorSelects() {
    const optionsHtml = '<option value="">-- 手動輸入或選擇持股 --</option>' +
      portfolio.holdings.map(h =>
        `<option value="${escapeHtml(h.code)}">${escapeHtml(h.code)} ${escapeHtml(h.name)}（${fmtInt(h.shares)}股 / 均價 ${fmtPrice(h.avgCost)}）</option>`
      ).join('');

    const sellSel = $('simSellStock');
    const avgSel = $('simAvgStock');
    const prevSell = sellSel.value;
    const prevAvg = avgSel.value;

    sellSel.innerHTML = optionsHtml;
    avgSel.innerHTML = optionsHtml;

    if (prevSell && portfolio.holdings.some(h => h.code === prevSell)) {
      sellSel.value = prevSell;
    } else if (portfolio.holdings.length > 0 && !$('simSellAvgCost').value) {
      sellSel.value = portfolio.holdings[0].code;
      applyHoldingToSellSim(portfolio.holdings[0].code);
    }

    if (prevAvg && portfolio.holdings.some(h => h.code === prevAvg)) {
      avgSel.value = prevAvg;
    } else if (portfolio.holdings.length > 0 && !$('simAvgCurCost').value) {
      avgSel.value = portfolio.holdings[0].code;
      applyHoldingToAvgSim(portfolio.holdings[0].code);
    }
  }

  function applyHoldingToSellSim(code) {
    const h = portfolio.holdings.find(x => x.code === code);
    if (!h) return;
    $('simSellAvgCost').value = h.avgCost.toFixed(2);
    $('simSellShares').value = h.shares;
    $('simSellPrice').value = (h.currentPrice || Number((h.avgCost * 1.1).toFixed(2)));
    $('simSellIsEtf').value = h.isEtf ? 'true' : 'false';
    updateSimulators();
  }

  function applyHoldingToAvgSim(code) {
    const h = portfolio.holdings.find(x => x.code === code);
    if (!h) return;
    $('simAvgCurShares').value = h.shares;
    $('simAvgCurCost').value = h.avgCost.toFixed(2);
    $('simAvgAddShares').value = h.shares < 1000 ? 100 : 1000;
    $('simAvgAddPrice').value = (h.currentPrice || Number((h.avgCost * 0.9).toFixed(2)));
    updateSimulators();
  }

  function updateSimulators() {
    // 1. Sell simulator (always uses standard fee & tax calculation so user sees realistic net proceeds)
    const simSettings = { ...state.settings, includeFees: true };
    const sAvg = Number($('simSellAvgCost').value || 0);
    const sShares = Number($('simSellShares').value || 0);
    const sPrice = Number($('simSellPrice').value || 0);
    const sIsEtf = $('simSellIsEtf').value === 'true';

    if (sShares > 0 && sPrice > 0) {
      const res = StockCalc.simulateSell({
        shares: sShares,
        sellPrice: sPrice,
        avgCost: sAvg,
        isEtf: sIsEtf,
        settings: simSettings
      });
      $('simSellResult').innerHTML = `
        <div>
          <div class="sim-metric-label">預估淨損益（扣稅費）</div>
          <div class="sim-metric-val num ${pnlClass(res.pnl)}">${fmtSignedMoney(res.pnl)} (${fmtPct(res.roi)})</div>
        </div>
        <div>
          <div class="sim-metric-label">實際入帳淨額</div>
          <div class="sim-metric-val num">${fmtMoney(res.netProceeds)}</div>
        </div>
        <div>
          <div class="sim-metric-label">預估手續費（${(simSettings.feeDiscount * 10).toFixed(1).replace(/\.0$/, '')}折）</div>
          <div class="sim-metric-val num">${fmtMoney(res.fee)}</div>
        </div>
        <div>
          <div class="sim-metric-label">預估證交稅（${sIsEtf ? '0.1%' : '0.3%'}）</div>
          <div class="sim-metric-val num">${fmtMoney(res.tax)}</div>
        </div>
      `;
    } else {
      $('simSellResult').innerHTML = '<div class="text-muted" style="grid-column:1/-1">請輸入股數與預計賣出股價</div>';
    }

    // 2. Average down simulator
    const curShares = Number($('simAvgCurShares').value || 0);
    const curCost = Number($('simAvgCurCost').value || 0);
    const addShares = Number($('simAvgAddShares').value || 0);
    const addPrice = Number($('simAvgAddPrice').value || 0);

    if (addShares > 0 && addPrice > 0) {
      const res = StockCalc.simulateAverageDown({
        currentShares: curShares,
        currentAvgCost: curCost,
        addShares,
        addPrice,
        settings: state.settings
      });
      const diffSign = res.avgDiff > 0 ? '+' : '';
      $('simAvgResult').innerHTML = `
        <div>
          <div class="sim-metric-label">加碼後新平均成本</div>
          <div class="sim-metric-val num">${fmtPrice(res.newAvgCost)} 元</div>
        </div>
        <div>
          <div class="sim-metric-label">均價變動</div>
          <div class="sim-metric-val num ${res.avgDiff <= 0 ? 'text-loss' : 'text-gain'}">${diffSign}${res.avgDiff.toFixed(2)} 元</div>
        </div>
        <div>
          <div class="sim-metric-label">加碼後總股數</div>
          <div class="sim-metric-val num">${fmtInt(res.newShares)} 股</div>
        </div>
        <div>
          <div class="sim-metric-label">本次需投入金額</div>
          <div class="sim-metric-val num">${fmtMoney(res.addGross + res.addFee)}</div>
        </div>
      `;
    } else {
      $('simAvgResult').innerHTML = '<div class="text-muted" style="grid-column:1/-1">請輸入加碼股數與預計股價</div>';
    }
  }

  // ===== Charts =====
  function renderCharts() {
    if (typeof Chart === 'undefined') return;

    const isDark = state.settings.theme === 'dark';
    const textColor = isDark ? '#cbd5e1' : '#334155';
    const gridColor = isDark ? 'rgba(148,163,184,0.14)' : 'rgba(15,23,42,0.08)';
    const palette = ['#2563eb', '#0ea5e9', '#8b5cf6', '#f59e0b', '#10b981', '#ec4899', '#ef4444', '#6366f1'];

    Object.keys(charts).forEach(k => {
      if (charts[k]) {
        charts[k].destroy();
        charts[k] = null;
      }
    });

    // 1. Portfolio Allocation Doughnut
    const allocCtx = $('chartAllocation');
    if (allocCtx && portfolio.holdings.length > 0) {
      charts.allocation = new Chart(allocCtx, {
        type: 'doughnut',
        data: {
          labels: portfolio.holdings.map(h => `${h.code} ${h.name}`),
          datasets: [{
            data: portfolio.holdings.map(h => Math.round(h.marketValue)),
            backgroundColor: portfolio.holdings.map((_, i) => palette[i % palette.length]),
            borderWidth: 2,
            borderColor: isDark ? '#111827' : '#ffffff'
          }]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: {
            legend: {
              position: 'right',
              labels: { color: textColor, font: { family: 'Noto Sans TC' } }
            },
            tooltip: {
              callbacks: {
                label: (ctx) => {
                  const total = ctx.dataset.data.reduce((a, b) => a + b, 0);
                  const pct = total > 0 ? ((ctx.raw / total) * 100).toFixed(1) : 0;
                  return ` ${ctx.label}: $${ctx.raw.toLocaleString('zh-TW')} (${pct}%)`;
                }
              }
            }
          }
        }
      });
    }

    // 2. Monthly Buy / Sell Cash Flow
    const monthCtx = $('chartMonthly');
    if (monthCtx && portfolio.monthlyStats.length > 0) {
      charts.monthly = new Chart(monthCtx, {
        type: 'bar',
        data: {
          labels: portfolio.monthlyStats.map(m => m.month),
          datasets: [
            {
              label: '買進投入',
              data: portfolio.monthlyStats.map(m => Math.round(m.buy)),
              backgroundColor: '#2563eb',
              borderRadius: 6
            },
            {
              label: '賣出回收',
              data: portfolio.monthlyStats.map(m => Math.round(m.sell)),
              backgroundColor: '#f59e0b',
              borderRadius: 6
            }
          ]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          scales: {
            x: { ticks: { color: textColor }, grid: { display: false } },
            y: {
              ticks: {
                color: textColor,
                callback: v => '$' + Number(v).toLocaleString('zh-TW')
              },
              grid: { color: gridColor }
            }
          },
          plugins: {
            legend: { labels: { color: textColor, font: { family: 'Noto Sans TC' } } }
          }
        }
      });
    }

    // 3. Cost vs Market Value by Stock
    const cvCtx = $('chartCostVsValue');
    if (cvCtx && portfolio.holdings.length > 0) {
      charts.costVsValue = new Chart(cvCtx, {
        type: 'bar',
        data: {
          labels: portfolio.holdings.map(h => `${h.code} ${h.name}`),
          datasets: [
            {
              label: '投入成本',
              data: portfolio.holdings.map(h => Math.round(h.totalCost)),
              backgroundColor: '#64748b',
              borderRadius: 6
            },
            {
              label: '預估市值',
              data: portfolio.holdings.map(h => Math.round(h.marketValue)),
              backgroundColor: '#3b82f6',
              borderRadius: 6
            }
          ]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          scales: {
            x: { ticks: { color: textColor }, grid: { display: false } },
            y: {
              ticks: {
                color: textColor,
                callback: v => '$' + Number(v).toLocaleString('zh-TW')
              },
              grid: { color: gridColor }
            }
          },
          plugins: {
            legend: { labels: { color: textColor, font: { family: 'Noto Sans TC' } } }
          }
        }
      });
    }
  }

  // ===== Modals: Add / Edit Transaction =====
  function openModal(id) {
    $(id).classList.add('open');
  }

  function closeModal(id) {
    $(id).classList.remove('open');
  }

  function openTxModal(opts = {}) {
    const isEdit = Boolean(opts.tx);
    $('txModalTitle').textContent = isEdit ? '編輯交易紀錄' : '新增交易紀錄';
    $('txId').value = isEdit ? opts.tx.id : '';
    $('txType').value = isEdit ? opts.tx.type : (opts.type || 'buy');
    $('txDate').value = isEdit ? opts.tx.date : todayIso();
    $('txCode').value = isEdit ? opts.tx.code : (opts.code || '');
    $('txName').value = isEdit ? opts.tx.name : (opts.name || '');
    $('txShares').value = isEdit ? opts.tx.shares : (opts.shares || '');
    $('txPrice').value = isEdit ? opts.tx.price : (opts.price || '');
    $('txFee').value = isEdit && opts.tx.fee > 0 ? opts.tx.fee : '';
    $('txTax').value = isEdit && opts.tx.tax > 0 ? opts.tx.tax : '';
    $('txNote').value = isEdit ? (opts.tx.note || '') : '';

    syncTxModalFields();
    openModal('txModal');
  }

  function syncTxModalFields() {
    const type = $('txType').value;
    const code = $('txCode').value.trim();
    const holding = portfolio.holdings.find(h => h.code === code);

    const sharesGroup = $('txSharesGroup');
    const priceGroup = $('txPriceGroup');
    const feeGroup = $('txFeeGroup');
    const taxGroup = $('txTaxGroup');
    const heldHint = $('txHeldHint');

    if (type === 'dividend') {
      sharesGroup.style.display = 'none';
      $('txShares').required = false;
      $('txShares').value = 0;
      priceGroup.style.display = 'flex';
      $('txPrice').required = true;
      $('txPriceLabel').textContent = '現金股利總金額（元）';
      feeGroup.style.display = 'none';
      taxGroup.style.display = 'none';
    } else if (type === 'stock_dividend') {
      sharesGroup.style.display = 'flex';
      $('txShares').required = true;
      $('txSharesLabel').textContent = '配得股數';
      priceGroup.style.display = 'none';
      $('txPrice').required = false;
      $('txPrice').value = 0;
      feeGroup.style.display = 'none';
      taxGroup.style.display = 'none';
    } else {
      sharesGroup.style.display = 'flex';
      $('txShares').required = true;
      $('txSharesLabel').textContent = '股數（1 張 = 1000 股）';
      priceGroup.style.display = 'flex';
      $('txPrice').required = true;
      $('txPriceLabel').textContent = type === 'buy' ? '買進單價（元）' : '賣出單價（元）';
      feeGroup.style.display = 'flex';
      taxGroup.style.display = type === 'sell' ? 'flex' : 'none';
    }

    if (holding && (type === 'sell' || type === 'buy')) {
      heldHint.textContent = `目前持有 ${fmtInt(holding.shares)} 股（均價 ${fmtPrice(holding.avgCost)}）`;
    } else {
      heldHint.textContent = '';
    }

    updateTxPreview();
  }

  function updateTxPreview() {
    const type = $('txType').value;
    const code = $('txCode').value.trim();
    const shares = Number($('txShares').value || 0);
    const price = Number($('txPrice').value || 0);
    const manualFee = Number($('txFee').value || 0);
    const manualTax = Number($('txTax').value || 0);
    const isEtf = StockCalc.isEtfCode(code);

    const preview = $('txPreview');
    if (type === 'dividend') {
      preview.innerHTML = `<span>現金股利入帳：<strong>${fmtMoney(price)}</strong></span>`;
      return;
    }
    if (type === 'stock_dividend') {
      preview.innerHTML = `<span>新增配股：<strong>${fmtInt(shares)} 股</strong>（自動攤薄平均成本）</span>`;
      return;
    }

    const gross = shares * price;
    const fee = manualFee > 0 ? manualFee : StockCalc.calcFee(gross, shares, state.settings);
    const tax = type === 'sell'
      ? (manualTax > 0 ? manualTax : StockCalc.calcTax(gross, isEtf, state.settings))
      : 0;
    const net = type === 'buy' ? gross + fee : gross - fee - tax;

    preview.innerHTML = `
      <span>成交金額：<strong class="num">${fmtMoney(gross)}</strong></span>
      <span>手續費：<strong class="num">${fmtMoney(fee)}</strong></span>
      ${type === 'sell' ? `<span>證交稅：<strong class="num">${fmtMoney(tax)}</strong></span>` : ''}
      <span>預估${type === 'buy' ? '付出' : '實收'}：<strong class="num">${fmtMoney(net)}</strong></span>
    `;
  }

  function handleTxSubmit(e) {
    e.preventDefault();
    const id = $('txId').value;
    const type = $('txType').value;
    const date = $('txDate').value;
    const code = $('txCode').value.trim().toUpperCase();
    const name = $('txName').value.trim();
    const shares = type === 'dividend' ? 0 : Number($('txShares').value || 0);
    const price = type === 'stock_dividend' ? 0 : Number($('txPrice').value || 0);
    const fee = Number($('txFee').value || 0);
    const tax = type === 'sell' ? Number($('txTax').value || 0) : 0;
    const note = $('txNote').value.trim();

    if (!code || !name || !date) {
      showToast('請填寫完整股票代號、名稱與日期');
      return;
    }

    // 驗證賣出股數不可超過目前持股（排除編輯同一筆時）
    if (type === 'sell') {
      const otherTxs = id ? state.transactions.filter(t => t.id !== id) : state.transactions;
      const tempPortfolio = StockCalc.computePortfolio(otherTxs, {}, state.settings);
      const pos = tempPortfolio.holdings.find(h => h.code === code);
      const available = pos ? pos.shares : 0;
      if (shares > available) {
        showToast(`賣出股數 (${fmtInt(shares)}) 超過目前持股 (${fmtInt(available)} 股)`);
        return;
      }
    }

    const record = {
      id: id || `tx-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      date,
      code,
      name,
      type,
      shares,
      price,
      fee,
      tax,
      isEtf: StockCalc.isEtfCode(code),
      note
    };

    if (id) {
      const idx = state.transactions.findIndex(t => t.id === id);
      if (idx !== -1) state.transactions[idx] = record;
      showToast('已更新交易紀錄');
    } else {
      state.transactions.push(record);
      showToast('已新增交易紀錄');
    }

    saveState();
    closeModal('txModal');
    recomputeAndRender();
    if (!state.marketPrices[code] && type === 'buy') {
      refreshLiveQuotes({ silent: true, codes: [code] });
    }
  }

  // ===== Live Quotes Auto-Fetch =====
  async function refreshLiveQuotes({ silent = false, codes = null } = {}) {
    if (isFetchingQuotes || typeof StockQuotes === 'undefined') return;
    const targetCodes = codes || portfolio.holdings.map(h => h.code);
    if (targetCodes.length === 0) {
      const statusEl = $('quoteStatusText');
      if (statusEl) statusEl.textContent = '💡 目前尚無持股，新增買進紀錄後將自動抓取台股最新報價。';
      return;
    }

    isFetchingQuotes = true;
    const statusEl = $('quoteStatusText');
    const btnHeader = $('btnRefreshQuotes');
    const btnBanner = $('btnRefreshQuotesBanner');

    if (statusEl) statusEl.textContent = `⏳ 正在取得 ${targetCodes.length} 檔台股最新報價...`;
    if (btnHeader) { btnHeader.disabled = true; btnHeader.textContent = '⏳ 更新中...'; }
    if (btnBanner) { btnBanner.disabled = true; btnBanner.textContent = '更新中...'; }

    try {
      const { quotes, failed } = await StockQuotes.fetchQuotes(targetCodes);
      const updatedCodes = Object.keys(quotes);
      let latestDate = '';

      for (const code of updatedCodes) {
        const q = quotes[code];
        state.marketPrices[code] = q.price;
        state.quoteMeta[code] = q;
        if (q.date && q.date > latestDate) latestDate = q.date;
      }

      if (updatedCodes.length > 0) {
        saveState({ sync: false });
        recomputeAndRender();
        const nowStr = new Date().toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit' });
        const failNote = failed.length > 0 ? `（${failed.join('、')} 抓取失敗，可手動輸入）` : '';
        if (statusEl) {
          statusEl.textContent = `✅ 已自動帶入台股最新報價（報價日期：${latestDate || '最新交易日'}・${nowStr} 更新，亦可直接手動微調）${failNote}`;
        }
        if (!silent) {
          showToast(`已更新 ${updatedCodes.length} 檔台股最新報價`);
        }
      } else {
        if (statusEl) {
          statusEl.textContent = '⚠️ 暫時無法連線取得自動報價，您仍可直接在「目前股價」欄位手動輸入。';
        }
        if (!silent) {
          showToast('無法取得自動報價，請稍後再試或手動輸入');
        }
      }
    } catch (err) {
      console.warn('自動抓取報價失敗:', err);
      if (statusEl) {
        statusEl.textContent = '⚠️ 報價抓取失敗，您仍可直接在「目前股價」欄位手動輸入。';
      }
      if (!silent) showToast('報價抓取失敗，請稍後再試');
    } finally {
      isFetchingQuotes = false;
      if (btnHeader) { btnHeader.disabled = false; btnHeader.textContent = '🔄 更新股價'; }
      if (btnBanner) { btnBanner.disabled = false; btnBanner.textContent = '🔄 重新抓取'; }
    }
  }

  // ===== Settings & Export / Import =====
  function updateSyncStatusUi(overrideText = null) {
    const el = $('syncStatusText');
    if (!el || typeof CloudSync === 'undefined') return;
    if (overrideText) {
      el.textContent = overrideText;
      return;
    }
    const cfg = CloudSync.loadConfig();
    if (cfg.token && cfg.gistId) {
      const timeText = cfg.lastSyncAt ? `（最後同步：${cfg.lastSyncAt}）` : '';
      el.textContent = `✅ 已啟用自動同步・檔案：${CloudSync.getFilename()}${timeText}`;
    } else {
      el.textContent = `尚未設定（將同步至私人 Gist 內的 ${CloudSync.getFilename()}）`;
    }
  }

  function openSettingsModal() {
    $('setIncludeFees').checked = state.settings.includeFees;
    $('setFeeDiscount').value = state.settings.feeDiscount;
    $('setMinFee').value = state.settings.minFee;
    $('setOddLotMinFee').value = state.settings.oddLotMinFee;
    $('setColorScheme').value = state.settings.colorScheme;
    if (typeof CloudSync !== 'undefined') {
      const cfg = CloudSync.loadConfig();
      if ($('syncToken')) $('syncToken').value = cfg.token;
      if ($('syncGistId')) $('syncGistId').value = cfg.gistId;
      updateSyncStatusUi();
    }
    openModal('settingsModal');
  }

  function buildCloudPayload() {
    return {
      version: 1,
      updatedAt: state.updatedAt || new Date().toISOString(),
      transactions: state.transactions,
      settings: state.settings
    };
  }

  function scheduleCloudPush() {
    if (typeof CloudSync === 'undefined' || !CloudSync.isConfigured()) return;
    clearTimeout(cloudPushTimer);
    cloudPushTimer = setTimeout(async () => {
      const cfg = CloudSync.loadConfig();
      if (!cfg.token || !cfg.gistId) return;
      try {
        updateSyncStatusUi('⏳ 背景上傳雲端同步中...');
        await CloudSync.push(cfg.token, cfg.gistId, buildCloudPayload());
        const nowStr = new Date().toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit' });
        CloudSync.saveConfig({ ...cfg, lastSyncAt: nowStr });
        updateSyncStatusUi();
      } catch (err) {
        console.warn('背景同步失敗:', err);
        updateSyncStatusUi('⚠️ 雲端同步失敗，請檢查 Token 或網路');
      }
    }, 600);
  }

  async function syncWithCloud({ silent = false } = {}) {
    if (typeof CloudSync === 'undefined' || !CloudSync.isConfigured() || isSyncingCloud) return;
    const cfg = CloudSync.loadConfig();
    isSyncingCloud = true;
    updateSyncStatusUi('⏳ 正在與 GitHub 私人 Gist 同步...');

    try {
      const remote = await CloudSync.pull(cfg.token, cfg.gistId);
      const localTs = state.updatedAt ? Date.parse(state.updatedAt) : 0;
      const remoteTs = remote && remote.updatedAt ? Date.parse(remote.updatedAt) : 0;

      if (!remote || !Array.isArray(remote.transactions)) {
        // 雲端尚無此使用者檔案，直接上傳本機資料
        await CloudSync.push(cfg.token, cfg.gistId, buildCloudPayload());
      } else if (remoteTs > localTs) {
        // 雲端較新 → 下載套用至本機
        state.transactions = remote.transactions;
        state.settings = { ...DEFAULT_SETTINGS, ...(remote.settings || {}) };
        state.updatedAt = remote.updatedAt;
        saveState({ sync: false });
        recomputeAndRender();
        refreshLiveQuotes({ silent: true });
      } else if (localTs > remoteTs) {
        // 本機較新 → 上傳至雲端
        await CloudSync.push(cfg.token, cfg.gistId, buildCloudPayload());
      }

      const nowStr = new Date().toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit' });
      CloudSync.saveConfig({ ...cfg, lastSyncAt: nowStr });
      updateSyncStatusUi();
      if (!silent) showToast('☁️ 雲端同步完成');
    } catch (err) {
      console.warn('雲端同步錯誤:', err);
      updateSyncStatusUi(`⚠️ 同步失敗：${err.message}`);
      if (!silent) showToast('雲端同步失敗，請確認 Token 與 Gist ID');
    } finally {
      isSyncingCloud = false;
    }
  }

  async function handleEnableSync() {
    if (typeof CloudSync === 'undefined') return;
    const token = ($('syncToken')?.value || '').trim();
    let gistId = ($('syncGistId')?.value || '').trim();
    if (!token) {
      showToast('請先貼上 GitHub Token（需勾選 gist 權限）');
      return;
    }

    const btn = $('btnEnableSync');
    if (btn) { btn.disabled = true; btn.textContent = '連線中...'; }
    updateSyncStatusUi('⏳ 正在驗證 Token 並建立／連線私人 Gist...');

    try {
      if (!gistId) {
        gistId = await CloudSync.createSecretGist(token, buildCloudPayload());
        if ($('syncGistId')) $('syncGistId').value = gistId;
        const nowStr = new Date().toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit' });
        CloudSync.saveConfig({ token, gistId, lastSyncAt: nowStr });
        updateSyncStatusUi();
        showToast('✅ 已自動建立私人 Gist 並啟用自動同步！');
      } else {
        CloudSync.saveConfig({ token, gistId, lastSyncAt: '' });
        await syncWithCloud({ silent: false });
      }
    } catch (err) {
      console.warn(err);
      updateSyncStatusUi(`⚠️ 設定失敗：${err.message}`);
      showToast('連線失敗：請確認 Token 具備 gist 權限');
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = '儲存並啟用同步'; }
    }
  }

  function saveSettingsFromModal() {
    state.settings.includeFees = $('setIncludeFees').checked;
    state.settings.feeDiscount = Math.min(1, Math.max(0.01, Number($('setFeeDiscount').value || 0.28)));
    state.settings.minFee = Math.max(0, Number($('setMinFee').value || 20));
    state.settings.oddLotMinFee = Math.max(0, Number($('setOddLotMinFee').value || 1));
    state.settings.colorScheme = $('setColorScheme').value;
    saveState();
    closeModal('settingsModal');
    recomputeAndRender();
    showToast('已更新設定');
  }

  function exportCsv() {
    const headers = ['日期', '類別', '股票代號', '股票名稱', '股數', '成交價', '手續費', '證交稅', '淨額', '已實現損益', '備註'];
    const typeLabel = { buy: '買進', sell: '賣出', dividend: '現金股利', stock_dividend: '股票股利' };
    const rows = portfolio.transactions.map(tx => [
      tx.date,
      typeLabel[tx.type] || tx.type,
      tx.code,
      tx.name,
      tx.shares,
      tx.price,
      tx.effectiveFee,
      tx.effectiveTax,
      Math.round(tx.netAmount),
      tx.realizedPnl !== null ? Math.round(tx.realizedPnl) : '',
      `"${String(tx.note || '').replace(/"/g, '""')}"`
    ]);

    const csv = '\uFEFF' + [headers.join(','), ...rows.map(r => r.join(','))].join('\n');
    downloadBlob(new Blob([csv], { type: 'text/csv;charset=utf-8;' }), `台股交易紀錄_${todayIso()}.csv`);
    showToast('已匯出 CSV 檔案');
  }

  function exportJson() {
    const payload = {
      exportedAt: new Date().toISOString(),
      version: 1,
      transactions: state.transactions,
      marketPrices: state.marketPrices,
      settings: state.settings
    };
    downloadBlob(
      new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }),
      `stock-tracker-backup_${todayIso()}.json`
    );
    showToast('已匯出 JSON 備份檔');
  }

  function importJsonFile(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(reader.result);
        if (!Array.isArray(parsed.transactions)) {
          throw new Error('格式不正確');
        }
        state.transactions = parsed.transactions;
        state.marketPrices = parsed.marketPrices || {};
        state.settings = { ...DEFAULT_SETTINGS, ...(parsed.settings || {}) };
        saveState();
        closeModal('settingsModal');
        recomputeAndRender();
        showToast(`已成功還原 ${state.transactions.length} 筆交易紀錄`);
      } catch (err) {
        showToast('匯入失敗：JSON 檔案格式不正確');
      }
    };
    reader.readAsText(file);
  }

  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  // ===== Event Wiring =====
  function bindEvents() {
    // Tabs (only button[data-tab], allow <a href="tracking.html"> to navigate normally)
    const activateTab = (tab) => {
      if (!tab) return;
      state.activeTab = tab;
      document.querySelectorAll('button.tab-btn[data-tab]').forEach(b => {
        b.classList.toggle('active', b.dataset.tab === tab);
        b.setAttribute('aria-selected', b.dataset.tab === tab ? 'true' : 'false');
      });
      document.querySelectorAll('.tab-panel').forEach(p => {
        p.classList.toggle('active', p.id === `tab-${tab}`);
      });
    };

    document.querySelectorAll('button.tab-btn[data-tab]').forEach(btn => {
      btn.addEventListener('click', () => activateTab(btn.dataset.tab));
    });

    if (window.location.hash === '#strategy') {
      activateTab('strategy');
    }

    // Header buttons & more menu
    const moreMenu = $('headerMoreMenu');
    const btnMoreMenu = $('btnMoreMenu');
    const closeMoreMenu = () => {
      if (!moreMenu) return;
      moreMenu.classList.remove('open');
      if (btnMoreMenu) btnMoreMenu.setAttribute('aria-expanded', 'false');
    };

    if (btnMoreMenu && moreMenu) {
      btnMoreMenu.addEventListener('click', (e) => {
        e.stopPropagation();
        const isOpen = moreMenu.classList.toggle('open');
        btnMoreMenu.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
      });
      document.addEventListener('click', (e) => {
        if (!moreMenu.contains(e.target)) closeMoreMenu();
      });
    }

    $('btnAddTx').addEventListener('click', () => openTxModal());
    const btnMenuSync = $('btnMenuSync');
    if (btnMenuSync) {
      btnMenuSync.addEventListener('click', () => {
        closeMoreMenu();
        if (typeof CloudSync !== 'undefined' && CloudSync.isConfigured()) {
          syncWithCloud({ silent: false });
        } else {
          openSettingsModal();
          showToast('請先在設定中輸入 GitHub Token 啟用雲端同步');
        }
      });
    }
    $('btnRefreshQuotes').addEventListener('click', () => {
      closeMoreMenu();
      refreshLiveQuotes({ silent: false });
    });
    $('btnRefreshQuotesBanner').addEventListener('click', () => refreshLiveQuotes({ silent: false }));
    $('btnExportCsv').addEventListener('click', () => {
      closeMoreMenu();
      exportCsv();
    });
    $('btnOpenSettings').addEventListener('click', () => {
      closeMoreMenu();
      openSettingsModal();
    });
    $('btnToggleTheme').addEventListener('click', () => {
      closeMoreMenu();
      state.settings.theme = state.settings.theme === 'dark' ? 'light' : 'dark';
      saveState();
      recomputeAndRender();
    });

    // Quick fee toggle
    $('chkQuickFeeToggle').addEventListener('change', (e) => {
      state.settings.includeFees = e.target.checked;
      saveState();
      recomputeAndRender();
    });

    // Clear market prices
    $('btnClearPrices').addEventListener('click', () => {
      state.marketPrices = {};
      state.quoteMeta = {};
      saveState();
      recomputeAndRender();
      const statusEl = $('quoteStatusText');
      if (statusEl) statusEl.textContent = '💡 已清除目前股價，可點擊「重新抓取」或直接手動輸入。';
      showToast('已清除輸入的最新股價');
    });

    // Holdings delegation (shared between desktop table and mobile cards)
    const handleHoldingPriceInput = (e) => {
      const code = e.target.dataset.priceCode;
      if (!code) return;
      const val = e.target.value.trim();
      if (val === '' || Number(val) <= 0) {
        delete state.marketPrices[code];
      } else {
        state.marketPrices[code] = Number(val);
      }
      saveState();
      portfolio = StockCalc.computePortfolio(state.transactions, state.marketPrices, state.settings);
      renderKpis();
      const h = portfolio.holdings.find(x => x.code === code);
      if (!h) return;

      const row = e.target.closest('tr');
      if (row) {
        const cells = row.querySelectorAll('td');
        cells[5].textContent = fmtMoney(h.marketValue);
        cells[6].innerHTML = h.currentPrice !== null
          ? `<div class="${pnlClass(h.unrealizedPnl)}" style="font-weight:700">${fmtSignedMoney(h.unrealizedPnl)}</div>
             <div class="${pnlClass(h.unrealizedPnl)}" style="font-size:0.8rem">${fmtPct(h.unrealizedRoi)}</div>`
          : '<span class="text-muted">--</span>';
      }

      const card = e.target.closest('.m-holding-card');
      if (card) {
        const mvEl = card.querySelector(`[data-m-mv="${code}"]`);
        const pnlEl = card.querySelector(`[data-m-pnl="${code}"]`);
        if (mvEl) mvEl.textContent = fmtMoney(h.marketValue);
        if (pnlEl) {
          pnlEl.innerHTML = h.currentPrice !== null
            ? `<div class="m-pnl-val ${pnlClass(h.unrealizedPnl)}">${fmtSignedMoney(h.unrealizedPnl)}</div>
               <div class="m-pnl-roi ${pnlClass(h.unrealizedPnl)}">${fmtPct(h.unrealizedRoi)}</div>`
            : '<div class="m-pnl-val text-muted">--</div>';
        }
      }
    };

    const handleHoldingPriceChange = (e) => {
      if (e.target.dataset.priceCode) {
        recomputeAndRender();
      }
    };

    const handleHoldingClick = (e) => {
      const btn = e.target.closest('button[data-action]');
      if (!btn) return;
      const { action, code, name, id } = btn.dataset;
      if (action === 'toggle-expand') {
        if (state.expandedCodes.has(code)) {
          state.expandedCodes.delete(code);
        } else {
          state.expandedCodes.add(code);
        }
        renderHoldingsTable();
      } else if (action === 'quick-buy') {
        openTxModal({ type: 'buy', code, name });
      } else if (action === 'quick-sell') {
        const h = portfolio.holdings.find(x => x.code === code);
        openTxModal({ type: 'sell', code, name, shares: h ? h.shares : '' });
      } else if (action === 'quick-div') {
        openTxModal({ type: 'dividend', code, name });
      } else if (action === 'edit-tx') {
        const tx = state.transactions.find(t => t.id === id);
        if (tx) openTxModal({ tx });
      } else if (action === 'delete-tx') {
        const tx = state.transactions.find(t => t.id === id);
        if (!tx) return;
        if (confirm(`確定要刪除 ${tx.date} ${tx.code} ${tx.name} 這筆紀錄嗎？`)) {
          state.transactions = state.transactions.filter(t => t.id !== id);
          saveState();
          recomputeAndRender();
          showToast('已刪除交易紀錄');
        }
      }
    };

    [$('holdingsTableBody'), $('holdingsMobileList')].forEach(el => {
      if (!el) return;
      el.addEventListener('input', handleHoldingPriceInput);
      el.addEventListener('change', handleHoldingPriceChange);
      el.addEventListener('click', handleHoldingClick);
    });

    // Tx Modal inputs
    $('txType').addEventListener('change', syncTxModalFields);
    $('txCode').addEventListener('input', () => {
      const code = $('txCode').value.trim().toUpperCase();
      const found = portfolio.allPositions.find(p => p.code === code);
      if (found && !$('txName').value.trim()) {
        $('txName').value = found.name;
      }
      syncTxModalFields();
    });
    ['txShares', 'txPrice', 'txFee', 'txTax'].forEach(id => {
      $(id).addEventListener('input', updateTxPreview);
    });
    $('txForm').addEventListener('submit', handleTxSubmit);

    // Cloud Sync controls in Settings Modal
    if ($('btnEnableSync')) {
      $('btnEnableSync').addEventListener('click', handleEnableSync);
    }
    if ($('btnSyncNow')) {
      $('btnSyncNow').addEventListener('click', () => {
        if (typeof CloudSync !== 'undefined' && CloudSync.isConfigured()) {
          syncWithCloud({ silent: false });
        } else {
          showToast('請先點擊「儲存並啟用同步」');
        }
      });
    }
    if ($('btnCopySyncCode')) {
      $('btnCopySyncCode').addEventListener('click', async () => {
        if (typeof CloudSync === 'undefined') return;
        const cfg = CloudSync.loadConfig();
        if (!cfg.token || !cfg.gistId) {
          showToast('請先啟用同步後再複製同步代碼');
          return;
        }
        const code = `${cfg.token}::${cfg.gistId}`;
        try {
          await navigator.clipboard.writeText(code);
          showToast('✅ 已複製同步代碼，可到另一台裝置貼上！');
        } catch (_) {
          prompt('請手動複製下方同步代碼（含 Token 與 Gist ID）：', code);
        }
      });
    }
    if ($('btnPasteSyncCode')) {
      $('btnPasteSyncCode').addEventListener('click', async () => {
        const input = prompt('請貼上從另一台裝置複製的同步代碼（格式：Token::GistID）：');
        if (!input || !input.includes('::')) {
          if (input !== null) showToast('格式不正確，應包含 :: 分隔符號');
          return;
        }
        const [token, gistId] = input.split('::').map(s => s.trim());
        if ($('syncToken')) $('syncToken').value = token;
        if ($('syncGistId')) $('syncGistId').value = gistId;
        await handleEnableSync();
      });
    }

    // Settings Modal
    $('btnSaveSettings').addEventListener('click', saveSettingsFromModal);
    $('btnExportJson').addEventListener('click', exportJson);
    $('btnImportJson').addEventListener('click', () => $('importJsonInput').click());
    $('importJsonInput').addEventListener('change', (e) => {
      importJsonFile(e.target.files[0]);
      e.target.value = '';
    });
    $('btnResetData').addEventListener('click', () => {
      const msg = INITIAL_TRANSACTIONS.length > 0
        ? '確定要將資料重置為 2026 年初始的 10 筆持股紀錄嗎？您後續新增的紀錄將會被清除。'
        : '確定要清空所有交易紀錄並重置設定嗎？此動作無法復原（建議先匯出 JSON 備份）。';
      if (confirm(msg)) {
        state.transactions = INITIAL_TRANSACTIONS.map(t => ({ ...t }));
        state.marketPrices = {};
        state.quoteMeta = {};
        state.settings = { ...DEFAULT_SETTINGS };
        saveState();
        closeModal('settingsModal');
        recomputeAndRender();
        refreshLiveQuotes({ silent: true });
        showToast(INITIAL_TRANSACTIONS.length > 0 ? '已重置為 2026 初始持股資料' : '已清空並重置所有資料');
      }
    });

    // Tracking reports filter & reload
    document.querySelectorAll('.track-filter-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        trackingCategory = btn.dataset.trackCat || 'all';
        document.querySelectorAll('.track-filter-btn').forEach(b => b.classList.toggle('active', b === btn));
        renderTrackingReports();
      });
    });
    const btnReloadReports = $('btnReloadReports');
    if (btnReloadReports) {
      btnReloadReports.addEventListener('click', () => loadTrackingReports());
    }

    // Modal close buttons & backdrop click
    document.querySelectorAll('[data-close-modal]').forEach(btn => {
      btn.addEventListener('click', () => closeModal(btn.dataset.closeModal));
    });
    document.querySelectorAll('.modal-backdrop').forEach(backdrop => {
      backdrop.addEventListener('click', (e) => {
        if (e.target === backdrop) backdrop.classList.remove('open');
      });
    });
  }

  // ===== Tracking Reports Tab =====
  let trackingData = null;
  let trackingCategory = 'all';

  function trackBadgeClass(type) {
    if (type === 'etf') return 'badge-etf';
    if (type === 'sell') return 'badge-sell';
    if (type === 'div') return 'badge-div';
    return 'badge-buy';
  }

  function renderTrackingAlerts() {
    const el = $('alertsList');
    if (!el) return;
    const list = trackingData?.upcomingAlerts || [];
    if (list.length === 0) {
      el.innerHTML = '<div class="empty-state">目前沒有待辦關鍵提醒</div>';
      return;
    }
    el.innerHTML = list.map((a, idx) => `
      <div class="strategy-item${idx % 2 === 1 ? ' is-alt' : ''}">
        <div class="strategy-item-head">
          <div class="strategy-stock">
            <strong>${escapeHtml(a.tag)}</strong>
            <span class="badge ${trackBadgeClass(a.badge)}">${escapeHtml(a.date)}</span>
          </div>
        </div>
        <p class="strategy-desc">${escapeHtml(a.detail)}</p>
      </div>
    `).join('');
  }

  function renderTrackingReports() {
    const container = $('reportsContainer');
    if (!container) return;
    const all = trackingData?.reports || [];
    const filtered = trackingCategory === 'all' ? all : all.filter(r => r.category === trackingCategory);

    if (filtered.length === 0) {
      container.innerHTML = `
        <div class="card">
          <div class="empty-state">此分類尚無追蹤報告，排程觸發後將自動新增於此。</div>
        </div>`;
      return;
    }

    container.innerHTML = filtered.map(r => `
      <article class="card">
        <div class="card-header">
          <h2 class="card-title">
            <span class="badge ${r.category === 'monthly' ? 'badge-div' : (r.category === 'alert' ? 'badge-sell' : 'badge-etf')}">${escapeHtml(r.categoryLabel || r.category)}</span>
            <span>${escapeHtml(r.title)}</span>
          </h2>
          <span class="num text-muted" style="font-size:0.84rem;">${escapeHtml(r.date)}</span>
        </div>
        <div class="card-body strategy-body">
          <div class="strategy-tip">${escapeHtml(r.summary)}</div>
          ${Array.isArray(r.items) && r.items.length > 0 ? `
            <div class="strategy-list" style="border:1px solid var(--border);border-radius:var(--radius-sm);overflow:hidden;">
              ${r.items.map((item, idx) => `
                <div class="strategy-item${idx % 2 === 1 ? ' is-alt' : ''}">
                  <div class="strategy-item-head">
                    <div class="strategy-stock">
                      <strong>${escapeHtml(item.name)}</strong>
                      <span class="text-muted num">${escapeHtml(item.code)}</span>
                    </div>
                    <span class="badge ${trackBadgeClass(item.badge)}">${escapeHtml(item.status)}</span>
                  </div>
                  <p class="strategy-desc">${escapeHtml(item.note)}</p>
                </div>
              `).join('')}
            </div>
          ` : ''}
        </div>
      </article>
    `).join('');
  }

  async function loadTrackingReports() {
    const statusEl = $('trackUpdatedText');
    if (statusEl) statusEl.textContent = '⏳ 正在載入最新追蹤報告...';
    const baseUrl = (typeof TRACKING_DATA_URL !== 'undefined') ? TRACKING_DATA_URL : 'data/tracking-reports.json';
    try {
      const res = await fetch(`${baseUrl}?t=${Date.now()}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      trackingData = await res.json();
      if (statusEl) {
        statusEl.textContent = `✅ 最後更新時間：${trackingData.updatedAt || '--'}（共 ${(trackingData.reports || []).length} 份追蹤報告）`;
      }
      renderTrackingAlerts();
      renderTrackingReports();
    } catch (err) {
      console.warn('載入追蹤報告失敗:', err);
      if (statusEl) statusEl.textContent = '⚠️ 暫時無法載入追蹤報告，請稍後重試。';
    }
  }

  // ===== Init =====
  loadState();
  bindEvents();
  recomputeAndRender();
  refreshLiveQuotes({ silent: true });
  loadTrackingReports();
  syncWithCloud({ silent: true });
})();

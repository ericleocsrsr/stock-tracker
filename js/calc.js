/**
 * 台股帳務計算引擎（移動平均成本法）
 * 支援：買進、賣出、現金股利、股票股利、手續費折數、證交稅、損益兩平價與試算
 */

const StockCalc = (() => {
  /**
   * 判斷是否為 ETF（台股 ETF 代號通常以 00 開頭）
   */
  function isEtfCode(code) {
    return /^00\d+/.test(String(code || '').trim());
  }

  /**
   * 計算單筆交易的標準手續費（無條件捨去至整數，受最低手續費限制）
   */
  function calcFee(amount, shares, settings) {
    if (!settings.includeFees || amount <= 0) return 0;
    const raw = Math.floor(amount * settings.feeRate * settings.feeDiscount);
    const minFee = shares < 1000 ? settings.oddLotMinFee : settings.minFee;
    return Math.max(minFee, raw);
  }

  /**
   * 計算賣出證交稅（無條件捨去至整數）
   */
  function calcTax(amount, isEtf, settings) {
    if (!settings.includeFees || amount <= 0) return 0;
    const rate = isEtf ? settings.etfTaxRate : settings.stockTaxRate;
    return Math.floor(amount * rate);
  }

  /**
   * 取得單筆交易實際應計入的手續費與證交稅
   * 若使用者有手動填寫 fee/tax (>0) 則優先採用；否則依設定自動計算
   */
  function getEffectiveFee(tx, settings) {
    if (tx.type === 'dividend' || tx.type === 'stock_dividend') return 0;
    if (!settings.includeFees) return 0;
    if (typeof tx.fee === 'number' && tx.fee > 0) return tx.fee;
    return calcFee(tx.shares * tx.price, tx.shares, settings);
  }

  function getEffectiveTax(tx, settings) {
    if (tx.type !== 'sell') return 0;
    if (!settings.includeFees) return 0;
    if (typeof tx.tax === 'number' && tx.tax > 0) return tx.tax;
    const etf = typeof tx.isEtf === 'boolean' ? tx.isEtf : isEtfCode(tx.code);
    return calcTax(tx.shares * tx.price, etf, settings);
  }

  /**
   * 計算損益兩平賣出價（賣出扣除手續費與證交稅後剛好等於平均成本）
   */
  function calcBreakevenPrice(avgCost, isEtf, settings) {
    if (avgCost <= 0) return 0;
    if (!settings.includeFees) return avgCost;
    const sellFeeRate = settings.feeRate * settings.feeDiscount;
    const taxRate = isEtf ? settings.etfTaxRate : settings.stockTaxRate;
    const denom = 1 - sellFeeRate - taxRate;
    return denom > 0 ? avgCost / denom : avgCost;
  }

  /**
   * 依時間順序重播所有交易，計算：
   * - 各股目前持股彙總 (holdings)
   * - 每筆交易的衍生欄位（成交金額、手續費、證交稅、已實現損益）(enrichedTransactions)
   * - 整體投資組合統計 (summary)
   * - 每月資金流向統計 (monthlyStats)
   */
  function computePortfolio(transactions, marketPrices, settings) {
    // 依日期升冪排序，同日買進優先於賣出，再依 id 排序保持穩定
    const typeOrder = { buy: 1, stock_dividend: 2, dividend: 3, sell: 4 };
    const sorted = [...transactions].sort((a, b) => {
      if (a.date !== b.date) return a.date.localeCompare(b.date);
      const ta = typeOrder[a.type] || 9;
      const tb = typeOrder[b.type] || 9;
      if (ta !== tb) return ta - tb;
      return String(a.id).localeCompare(String(b.id));
    });

    const map = new Map();
    const enriched = [];
    const monthlyMap = new Map();

    let totalRealizedPnl = 0;
    let totalDividends = 0;
    let totalFeesPaid = 0;
    let totalTaxesPaid = 0;

    for (const tx of sorted) {
      const code = String(tx.code).trim();
      const etf = typeof tx.isEtf === 'boolean' ? tx.isEtf : isEtfCode(code);
      if (!map.has(code)) {
        map.set(code, {
          code,
          name: tx.name,
          isEtf: etf,
          shares: 0,
          totalCost: 0,
          avgCost: 0,
          realizedPnl: 0,
          dividends: 0,
          buyCount: 0,
          sellCount: 0,
          lastTxDate: tx.date,
          firstBuyDate: tx.date,
          transactions: []
        });
      }

      const pos = map.get(code);
      pos.name = tx.name || pos.name;
      pos.isEtf = etf;
      pos.lastTxDate = tx.date;

      const monthKey = (tx.date || '').slice(0, 7);
      if (monthKey) {
        if (!monthlyMap.has(monthKey)) {
          monthlyMap.set(monthKey, { month: monthKey, buy: 0, sell: 0, dividend: 0 });
        }
      }
      const mStat = monthlyMap.get(monthKey);

      const fee = getEffectiveFee(tx, settings);
      const tax = getEffectiveTax(tx, settings);
      const grossAmount = tx.type === 'dividend'
        ? Number(tx.price || 0)
        : Number(tx.shares || 0) * Number(tx.price || 0);

      let netAmount = grossAmount;
      let realizedPnl = null;
      let realizedRoi = null;

      if (tx.type === 'buy') {
        netAmount = grossAmount + fee;
        pos.shares += Number(tx.shares);
        pos.totalCost += netAmount;
        pos.avgCost = pos.shares > 0 ? pos.totalCost / pos.shares : 0;
        pos.buyCount += 1;
        totalFeesPaid += fee;
        if (mStat) mStat.buy += netAmount;
      } else if (tx.type === 'sell') {
        const sellShares = Number(tx.shares);
        const costBasis = pos.avgCost * sellShares;
        netAmount = grossAmount - fee - tax;
        realizedPnl = netAmount - costBasis;
        realizedRoi = costBasis > 0 ? (realizedPnl / costBasis) * 100 : 0;

        pos.shares = Math.max(0, pos.shares - sellShares);
        pos.totalCost = pos.shares > 0 ? Math.max(0, pos.totalCost - costBasis) : 0;
        pos.avgCost = pos.shares > 0 ? pos.totalCost / pos.shares : 0;
        pos.realizedPnl += realizedPnl;
        pos.sellCount += 1;

        totalRealizedPnl += realizedPnl;
        totalFeesPaid += fee;
        totalTaxesPaid += tax;
        if (mStat) mStat.sell += netAmount;
      } else if (tx.type === 'dividend') {
        // 現金股利（以 price 欄位存放總配息金額，或 shares * price）
        const cash = tx.shares > 0 && tx.price > 0 ? tx.shares * tx.price : Number(tx.price || 0);
        netAmount = cash;
        pos.dividends += cash;
        totalDividends += cash;
        if (mStat) mStat.dividend += cash;
      } else if (tx.type === 'stock_dividend') {
        // 股票股利：股數增加、總成本不變、平均成本降低
        pos.shares += Number(tx.shares || 0);
        pos.avgCost = pos.shares > 0 ? pos.totalCost / pos.shares : 0;
        netAmount = 0;
      }

      const item = {
        ...tx,
        isEtf: etf,
        grossAmount,
        effectiveFee: fee,
        effectiveTax: tax,
        netAmount,
        realizedPnl,
        realizedRoi
      };
      pos.transactions.push(item);
      enriched.push(item);
    }

    // 整理持股陣列並結合最新市價
    const allPositions = [];
    let totalCost = 0;
    let totalMarketValue = 0;
    let totalUnrealizedPnl = 0;
    let pricedHoldingsCount = 0;

    for (const pos of map.values()) {
      const hasMarketPrice = marketPrices[pos.code] !== undefined && marketPrices[pos.code] !== '' && Number(marketPrices[pos.code]) > 0;
      const currentPrice = hasMarketPrice ? Number(marketPrices[pos.code]) : null;
      const marketValue = pos.shares > 0
        ? (currentPrice !== null ? pos.shares * currentPrice : pos.totalCost)
        : 0;

      // 估算若以目前市價賣出之預估手續費與稅，計算淨未實現損益
      let estSellFee = 0;
      let estSellTax = 0;
      if (pos.shares > 0 && currentPrice !== null && settings.includeFees) {
        estSellFee = calcFee(marketValue, pos.shares, settings);
        estSellTax = calcTax(marketValue, pos.isEtf, settings);
      }

      const unrealizedPnl = (pos.shares > 0 && currentPrice !== null)
        ? (marketValue - estSellFee - estSellTax - pos.totalCost)
        : 0;
      const unrealizedRoi = (pos.shares > 0 && currentPrice !== null && pos.totalCost > 0)
        ? (unrealizedPnl / pos.totalCost) * 100
        : null;

      const breakevenPrice = pos.shares > 0
        ? calcBreakevenPrice(pos.avgCost, pos.isEtf, settings)
        : 0;

      if (pos.shares > 0) {
        totalCost += pos.totalCost;
        totalMarketValue += marketValue;
        totalUnrealizedPnl += unrealizedPnl;
        if (currentPrice !== null) pricedHoldingsCount += 1;
      }

      allPositions.push({
        ...pos,
        currentPrice,
        marketValue,
        unrealizedPnl,
        unrealizedRoi,
        breakevenPrice,
        weight: 0
      });
    }

    const activeHoldings = allPositions
      .filter(p => p.shares > 0)
      .sort((a, b) => b.totalCost - a.totalCost);

    const closedHoldings = allPositions
      .filter(p => p.shares === 0)
      .sort((a, b) => b.lastTxDate.localeCompare(a.lastTxDate));

    for (const h of activeHoldings) {
      h.weight = totalMarketValue > 0 ? (h.marketValue / totalMarketValue) * 100 : 0;
    }

    const totalUnrealizedRoi = (totalCost > 0 && pricedHoldingsCount > 0)
      ? (totalUnrealizedPnl / totalCost) * 100
      : null;

    const monthlyStats = Array.from(monthlyMap.values()).sort((a, b) => a.month.localeCompare(b.month));

    return {
      holdings: activeHoldings,
      closedHoldings,
      allPositions,
      transactions: enriched.sort((a, b) => b.date.localeCompare(a.date)),
      monthlyStats,
      summary: {
        totalCost,
        totalMarketValue,
        totalUnrealizedPnl,
        totalUnrealizedRoi,
        totalRealizedPnl,
        totalDividends,
        totalFeesPaid,
        totalTaxesPaid,
        activeCount: activeHoldings.length,
        txCount: transactions.length,
        pricedHoldingsCount
      }
    };
  }

  /**
   * 試算工具：賣出損益試算
   */
  function simulateSell({ shares, sellPrice, avgCost, isEtf, settings }) {
    const gross = shares * sellPrice;
    const fee = calcFee(gross, shares, settings);
    const tax = calcTax(gross, isEtf, settings);
    const netProceeds = gross - fee - tax;
    const costBasis = shares * avgCost;
    const pnl = netProceeds - costBasis;
    const roi = costBasis > 0 ? (pnl / costBasis) * 100 : 0;
    return { gross, fee, tax, netProceeds, costBasis, pnl, roi };
  }

  /**
   * 試算工具：加碼攤平試算
   */
  function simulateAverageDown({ currentShares, currentAvgCost, addShares, addPrice, settings }) {
    const currentCost = currentShares * currentAvgCost;
    const addGross = addShares * addPrice;
    const addFee = calcFee(addGross, addShares, settings);
    const newShares = currentShares + addShares;
    const newTotalCost = currentCost + addGross + addFee;
    const newAvgCost = newShares > 0 ? newTotalCost / newShares : 0;
    const avgDiff = newAvgCost - currentAvgCost;
    return { addGross, addFee, newShares, newTotalCost, newAvgCost, avgDiff };
  }

  return {
    isEtfCode,
    calcFee,
    calcTax,
    calcBreakevenPrice,
    computePortfolio,
    simulateSell,
    simulateAverageDown
  };
})();

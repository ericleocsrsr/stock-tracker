/**
 * 台股最新報價抓取模組
 * 使用 FinMind Open API（原生支援瀏覽器 CORS，涵蓋上市與上櫃標的）
 */

const StockQuotes = (() => {
  const FINMIND_URL = 'https://api.finmindtrade.com/api/v4/data';

  /**
   * 取得 N 天前的 YYYY-MM-DD 字串（拉長 21 天以涵蓋春節等連續假期）
   */
  function getLookbackDate(days = 21) {
    const d = new Date();
    d.setDate(d.getDate() - days);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  /**
   * 抓取單一檔台股最新報價（含 8 秒逾時保護，避免卡住）
   */
  async function fetchSingleQuote(code, timeoutMs = 8000) {
    const cleanCode = String(code || '').trim();
    if (!cleanCode) return null;

    const startDate = getLookbackDate(21);
    const url = `${FINMIND_URL}?dataset=TaiwanStockPrice&data_id=${encodeURIComponent(cleanCode)}&start_date=${startDate}`;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const res = await fetch(url, { method: 'GET', signal: controller.signal });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const json = await res.json();
      if (!json || !Array.isArray(json.data) || json.data.length === 0) {
        return null;
      }

      const latest = json.data[json.data.length - 1];
      const close = Number(latest.close);
      const spread = Number(latest.spread || 0);
      if (!Number.isFinite(close) || close <= 0) return null;

      const prevClose = close - spread;
      const changePct = prevClose > 0 ? (spread / prevClose) * 100 : 0;

      return {
        code: cleanCode,
        price: close,
        spread,
        changePct,
        date: latest.date || '',
        source: 'FinMind'
      };
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * 並行抓取多檔台股最新報價
   * 回傳 { quotes: { [code]: quoteObj }, failed: string[] }
   */
  async function fetchQuotes(codes) {
    const unique = [...new Set(codes.map(c => String(c || '').trim()).filter(Boolean))];
    const quotes = {};
    const failed = [];

    await Promise.all(unique.map(async (code) => {
      try {
        const q = await fetchSingleQuote(code);
        if (q) {
          quotes[code] = q;
        } else {
          failed.push(code);
        }
      } catch (err) {
        console.warn(`抓取 ${code} 報價失敗:`, err);
        failed.push(code);
      }
    }));

    return { quotes, failed };
  }

  return {
    fetchSingleQuote,
    fetchQuotes
  };
})();

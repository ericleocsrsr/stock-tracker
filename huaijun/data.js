/**
 * 淮均的台股記錄本 - 獨立資料設定（空白初始持股）
 * 使用獨立 LocalStorage Key，與主頁資料完全隔離互不干擾
 */

const STORAGE_KEY = 'tw_stock_tracker_huaijun_v1';
const GIST_FILENAME = 'stock-tracker-huaijun.json';
const TRACKING_DATA_URL = '../data/tracking-reports.json';

const DEFAULT_SETTINGS = {
  feeRate: 0.001425,       // 公定手續費率 0.1425%
  feeDiscount: 0.28,       // 券商手續費折數（預設 2.8 折，可於設定中調整）
  minFee: 20,              // 最低手續費（元）
  oddLotMinFee: 1,         // 零股最低手續費（元）
  stockTaxRate: 0.003,     // 一般股票證交稅 0.3%
  etfTaxRate: 0.001,       // ETF 證交稅 0.1%
  includeFees: false,      // 預設以純成交價計算成本，可於設定切換計入手續費
  colorScheme: 'tw',       // 'tw': 紅漲綠跌 | 'us': 綠漲紅跌
  theme: 'light'           // 'light' | 'dark'
};

// 空白初始交易紀錄（由使用者自行透過「＋ 新增交易」建立）
const INITIAL_TRANSACTIONS = [];

// 手動或自動抓回的最新股價（key 為股票代號）
const INITIAL_MARKET_PRICES = {};

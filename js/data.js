/**
 * 預設初始資料與台股計算設定
 * 包含使用者 2026 年買進之 10 筆持股紀錄（皆尚未賣出）
 */

const STORAGE_KEY = 'tw_stock_tracker_v1';
const GIST_FILENAME = 'stock-tracker-eric.json';

const DEFAULT_SETTINGS = {
  feeRate: 0.001425,       // 公定手續費率 0.1425%
  feeDiscount: 0.28,       // 券商手續費折數（預設 2.8 折，可於設定中調整）
  minFee: 20,              // 最低手續費（元）
  oddLotMinFee: 1,         // 零股最低手續費（元）
  stockTaxRate: 0.003,     // 一般股票證交稅 0.3%
  etfTaxRate: 0.001,       // ETF 證交稅 0.1%
  includeFees: false,      // 預設以純成交價計算成本，方便直接對照原始買進紀錄；可於設定切換計入手續費
  colorScheme: 'tw',       // 'tw': 紅漲綠跌 | 'us': 綠漲紅跌
  theme: 'light'           // 'light' | 'dark'
};

const INITIAL_TRANSACTIONS = [
  {
    id: 'tx-20260320-2646',
    date: '2026-03-20',
    code: '2646',
    name: '星宇航空',
    type: 'buy',
    shares: 2000,
    price: 21.45,
    fee: 0,
    tax: 0,
    isEtf: false,
    note: '2026 初始建倉'
  },
  {
    id: 'tx-20260331-2207',
    date: '2026-03-31',
    code: '2207',
    name: '和泰車',
    type: 'buy',
    shares: 100,
    price: 487.5,
    fee: 0,
    tax: 0,
    isEtf: false,
    note: '2026 初始建倉（零股）'
  },
  {
    id: 'tx-20260427-2207',
    date: '2026-04-27',
    code: '2207',
    name: '和泰車',
    type: 'buy',
    shares: 100,
    price: 490,
    fee: 0,
    tax: 0,
    isEtf: false,
    note: '2026 分批買進（零股）'
  },
  {
    id: 'tx-20260729-0050',
    date: '2026-07-29',
    code: '0050',
    name: '元大台灣50',
    type: 'buy',
    shares: 1000,
    price: 96.05,
    fee: 0,
    tax: 0,
    isEtf: true,
    note: '2026 初始建倉'
  },
  {
    id: 'tx-20261120-0050',
    date: '2026-11-20',
    code: '0050',
    name: '元大台灣50',
    type: 'buy',
    shares: 1000,
    price: 86.55,
    fee: 0,
    tax: 0,
    isEtf: true,
    note: '2026 逢低加碼'
  },
  {
    id: 'tx-20261120-2207',
    date: '2026-11-20',
    code: '2207',
    name: '和泰車',
    type: 'buy',
    shares: 100,
    price: 540,
    fee: 0,
    tax: 0,
    isEtf: false,
    note: '2026 加碼（零股）'
  },
  {
    id: 'tx-20261120-5904',
    date: '2026-11-20',
    code: '5904',
    name: '寶雅',
    type: 'buy',
    shares: 1000,
    price: 70.7,
    fee: 0,
    tax: 0,
    isEtf: false,
    note: '2026 初始建倉'
  },
  {
    id: 'tx-20261209-5904',
    date: '2026-12-09',
    code: '5904',
    name: '寶雅',
    type: 'buy',
    shares: 1000,
    price: 68.5,
    fee: 0,
    tax: 0,
    isEtf: false,
    note: '2026 逢低加碼'
  },
  {
    id: 'tx-20261211-0050',
    date: '2026-12-11',
    code: '0050',
    name: '元大台灣50',
    type: 'buy',
    shares: 1000,
    price: 86,
    fee: 0,
    tax: 0,
    isEtf: true,
    note: '2026 逢低加碼'
  },
  {
    id: 'tx-20261211-2646',
    date: '2026-12-11',
    code: '2646',
    name: '星宇航空',
    type: 'buy',
    shares: 1000,
    price: 17.4,
    fee: 0,
    tax: 0,
    isEtf: false,
    note: '2026 逢低加碼'
  }
];

// 使用者手動更新的最新股價（key 為股票代號）
const INITIAL_MARKET_PRICES = {};

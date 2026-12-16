/**
 * GitHub 私人 Gist 跨裝置自動同步模組
 * - Token 僅存放於本機瀏覽器 localStorage，絕不寫入程式碼或匯出備份檔
 * - 支援同一 Gist 內依 GIST_FILENAME 區分不同使用者的帳本
 */

const CloudSync = (() => {
  const API_BASE = 'https://api.github.com/gists';

  function getConfigKey() {
    const base = (typeof STORAGE_KEY !== 'undefined') ? STORAGE_KEY : 'tw_stock_tracker_v1';
    return `${base}_gist_sync`;
  }

  function getFilename() {
    return (typeof GIST_FILENAME !== 'undefined') ? GIST_FILENAME : 'stock-tracker-data.json';
  }

  function loadConfig() {
    try {
      const raw = localStorage.getItem(getConfigKey());
      if (raw) {
        const parsed = JSON.parse(raw);
        return {
          token: String(parsed.token || '').trim(),
          gistId: String(parsed.gistId || '').trim(),
          lastSyncAt: parsed.lastSyncAt || ''
        };
      }
    } catch (_) {}
    return { token: '', gistId: '', lastSyncAt: '' };
  }

  function saveConfig(cfg) {
    try {
      localStorage.setItem(getConfigKey(), JSON.stringify({
        token: String(cfg.token || '').trim(),
        gistId: String(cfg.gistId || '').trim(),
        lastSyncAt: cfg.lastSyncAt || ''
      }));
    } catch (_) {}
  }

  function isConfigured() {
    const cfg = loadConfig();
    return Boolean(cfg.token && cfg.gistId);
  }

  function authHeaders(token) {
    return {
      'Accept': 'application/vnd.github+json',
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
      'X-GitHub-Api-Version': '2022-11-28'
    };
  }

  /**
   * 建立一個新的私人 (Secret) Gist 並存入初始資料
   */
  async function createSecretGist(token, payload) {
    const filename = getFilename();
    const res = await fetch(API_BASE, {
      method: 'POST',
      headers: authHeaders(token),
      body: JSON.stringify({
        description: '個人台股交易紀錄本 - 跨裝置雲端同步（私人）',
        public: false,
        files: {
          [filename]: {
            content: JSON.stringify(payload, null, 2)
          }
        }
      })
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`建立私人 Gist 失敗 (HTTP ${res.status}) ${errText.slice(0, 100)}`);
    }
    const json = await res.json();
    return json.id;
  }

  /**
   * 從私人 Gist 讀取本頁對應的帳本 JSON
   */
  async function pull(token, gistId) {
    const filename = getFilename();
    const res = await fetch(`${API_BASE}/${encodeURIComponent(gistId)}?t=${Date.now()}`, {
      method: 'GET',
      headers: {
        'Accept': 'application/vnd.github+json',
        'Authorization': `Bearer ${token}`,
        'X-GitHub-Api-Version': '2022-11-28'
      }
    });
    if (!res.ok) {
      throw new Error(`讀取雲端 Gist 失敗 (HTTP ${res.status})`);
    }
    const json = await res.json();
    const fileObj = json.files && json.files[filename];
    if (!fileObj) {
      return null; // 該 Gist 尚未建立此使用者的檔案（例如共用同一個 Gist 的第二位使用者）
    }
    let content = fileObj.content;
    if (fileObj.truncated && fileObj.raw_url) {
      const rawRes = await fetch(fileObj.raw_url);
      content = await rawRes.text();
    }
    return JSON.parse(content);
  }

  /**
   * 將本頁帳本 JSON 推送更新至私人 Gist（不影響同 Gist 內其他檔案）
   */
  async function push(token, gistId, payload) {
    const filename = getFilename();
    const res = await fetch(`${API_BASE}/${encodeURIComponent(gistId)}`, {
      method: 'PATCH',
      headers: authHeaders(token),
      body: JSON.stringify({
        files: {
          [filename]: {
            content: JSON.stringify(payload, null, 2)
          }
        }
      })
    });
    if (!res.ok) {
      throw new Error(`上傳雲端 Gist 失敗 (HTTP ${res.status})`);
    }
    return true;
  }

  return {
    getFilename,
    loadConfig,
    saveConfig,
    isConfigured,
    createSecretGist,
    pull,
    push
  };
})();

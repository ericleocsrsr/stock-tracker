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

  /**
   * 允許使用者直接貼上完整 Gist 網址或純 ID，皆自動萃取出純 Gist ID
   */
  function normalizeGistId(input) {
    const raw = String(input || '').trim();
    if (!raw) return '';
    const match = raw.match(/([a-f0-9]{20,32})(?:[/?#].*)?$/i);
    return match ? match[1] : raw;
  }

  function formatApiError(action, status, token) {
    if (status === 404) {
      if (String(token || '').startsWith('github_pat_')) {
        return `${action}失敗 (404)：GitHub Fine-grained Token（github_pat_）不支援 Gist API，請改用 Classic Token（ghp_ 開頭，並勾選 gist 權限）`;
      }
      return `${action}失敗 (404)：請確認 (1) 使用 Classic Token（ghp_ 開頭）且已勾選 gist 權限；(2) Gist ID 正確無誤（初次使用請留空讓系統自動建立）`;
    }
    if (status === 401) {
      return `${action}失敗 (401)：Token 無效或已過期，請重新產生`;
    }
    return `${action}失敗 (HTTP ${status})`;
  }

  function loadConfig() {
    try {
      const raw = localStorage.getItem(getConfigKey());
      if (raw) {
        const parsed = JSON.parse(raw);
        return {
          token: String(parsed.token || '').trim(),
          gistId: normalizeGistId(parsed.gistId),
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
        gistId: normalizeGistId(cfg.gistId),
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
      throw new Error(formatApiError('建立私人 Gist ', res.status, token));
    }
    const json = await res.json();
    return json.id;
  }

  /**
   * 從私人 Gist 讀取本頁對應的帳本 JSON
   */
  async function pull(token, gistId) {
    const cleanId = normalizeGistId(gistId);
    const filename = getFilename();
    const res = await fetch(`${API_BASE}/${encodeURIComponent(cleanId)}?t=${Date.now()}`, {
      method: 'GET',
      headers: {
        'Accept': 'application/vnd.github+json',
        'Authorization': `Bearer ${token}`,
        'X-GitHub-Api-Version': '2022-11-28'
      }
    });
    if (!res.ok) {
      throw new Error(formatApiError('讀取雲端 Gist ', res.status, token));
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
    const cleanId = normalizeGistId(gistId);
    const filename = getFilename();
    const res = await fetch(`${API_BASE}/${encodeURIComponent(cleanId)}`, {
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
      throw new Error(formatApiError('上傳雲端 Gist ', res.status, token));
    }
    return true;
  }

  return {
    getFilename,
    normalizeGistId,
    loadConfig,
    saveConfig,
    isConfigured,
    createSecretGist,
    pull,
    push
  };
})();

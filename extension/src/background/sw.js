/* Service worker: owns the journal DB and answers lookups. */
importScripts('db.js');

let dbPromise = null;

function getDB() {
  if (!dbPromise) {
    dbPromise = self.SS.loadDB().catch((err) => {
      dbPromise = null;
      throw err;
    });
  }
  return dbPromise;
}

chrome.runtime.onInstalled.addListener((details) => {
  if (details.reason === 'install') {
    chrome.tabs.create({ url: chrome.runtime.getURL('src/setup/setup.html') });
  }
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || typeof message.type !== 'string') return undefined;

  if (message.type === 'ss:lookup') {
    const items = Array.isArray(message.items) ? message.items : [];
    getDB()
      .then((db) => {
        const results = items.map((item) => {
          try {
            return db.resolve(item);
          } catch (err) {
            return null;
          }
        });
        sendResponse({ ok: true, results });
      })
      .catch((err) => sendResponse({ ok: false, error: String(err && err.message) }));
    return true;
  }

  if (message.type === 'ss:meta') {
    getDB()
      .then((db) => sendResponse({ ok: true, meta: db.meta, source: db.source, stats: db.stats() }))
      .catch((err) => sendResponse({ ok: false, error: String(err && err.message) }));
    return true;
  }

  if (message.type === 'ss:reload') {
    dbPromise = null;
    sendResponse({ ok: true });
    return false;
  }

  return undefined;
});

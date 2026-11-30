# Nexora Privacy Policy

_Last updated: 2026-11-30_

Nexora is a browser extension that runs entirely on your device. The developer does not operate any server for this extension, does not collect, store, or sell your personal data, and includes no analytics or tracking.

## What the extension stores

All settings — including any API keys you enter for AI translation providers — are stored only in your browser's local storage (`chrome.storage.local`) on your device. They are never sent to the developer.

## Translation

When you translate a page, the page text needed for that translation is sent directly from your browser to the translation engine you selected:

- the Google Translate free endpoint or the Microsoft Translator free endpoint, if you use the built-in free engine (the two act as automatic fallbacks for each other); or
- the AI provider endpoints you configured yourself, using your own API keys. AI translation requests are sent from the extension's background service worker directly to your provider — never from the web page's context — so the site you are browsing is not revealed to the provider as the request origin, and your API key is not sent to web pages.

This is the same data any translation tool must send to do its job. Nexora sends it only when you translate (manually, or on sites where you enabled auto-translate), and to no other destination.

## Media features

Media sniffing observes media requests made by pages you visit so it can list downloadable resources. The list is kept in memory per tab and is discarded when the browser closes. Downloads go straight from the source site to your device.

## Permissions

- `storage`: saving your settings locally.
- `activeTab`: running page actions (translate, hide element, snapshot) on the tab you are using.
- `contextMenus`: the right-click "translate this input" entry.
- `webRequest`: detecting media resources on pages you visit.
- `downloads`: saving media files and video snapshots you asked for.
- Host permissions (`http://*/*`, `https://*/*`): the content script and media detection must be able to run on the pages you choose to use Nexora on.

## Contact

Questions: open an issue at https://github.com/WRM-FW/Nexora/issues

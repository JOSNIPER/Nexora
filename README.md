# Nexora

Nexora is a Chromium browser extension for translation and everyday page controls. It brings webpage translation, video speed controls, frame capture, element hiding, and media-resource detection into one floating panel.

Built with Manifest V3 and native JavaScript ES modules. No build step or runtime package dependencies are required.

## Features

| Feature | What it does |
| --- | --- |
| **Webpage translation** | Translate page content in bilingual or replacement mode. Choose Google Translate or your own AI-compatible providers. |
| **Automatic translation** | Enable translation per site. Newly added page content is translated as it appears; domains can also be excluded. |
| **Translation controls** | Configure target language and translation direction, convert Simplified/Traditional Chinese locally, and translate text in editable fields from the context menu. |
| **Video speed** | Adjust playback speed with keyboard shortcuts. The step size and keys are configurable. |
| **Video snapshots** | Capture the current video frame as a PNG at the video's intrinsic resolution. |
| **Element hiding** | Select an element on a page to hide it. Rules are stored locally and associated with the current domain. Optional preset rules are available. |
| **Media detection** | Detect supported audio, video, and streaming resource URLs from page elements, browser performance entries, and network requests. The panel displays a count only; it does not download media. |

### Translation engines

- **Google** — free translation without an API key.
- **AI providers** — configure compatible chat-completion services. Providers are tried in list order, with automatic fallback when a provider fails.
- Translation supports bilingual and replacement display modes, configurable translation directions, and local Simplified/Traditional Chinese conversion.
- Automatic translation observes page changes, including dynamically loaded content.
- Open Shadow DOM roots are included where accessible.

AI translation sends the text being translated to the selected provider. Do not submit sensitive content unless you are comfortable sharing it with that provider.

### Controls

| Action | Default |
| --- | --- |
| Open or close the Nexora floating panel | `Alt + N` |
| Toggle translation for the current site | `Alt + F` |
| Decrease video speed | `A` |
| Increase video speed | `D` |
| Toggle between 1× and the previous speed | `S` |

Video keys can be changed in Settings. The site-translation shortcut can also be customized. Browser or operating-system shortcuts may take precedence.

## Installation

Nexora requires Chrome 116 or later, or a Chromium-based browser with Manifest V3 support, such as Microsoft Edge.

1. Download or clone this repository.
2. Open `chrome://extensions/` (or `edge://extensions/` in Edge).
3. Enable **Developer mode**.
4. Select **Load unpacked** and choose the repository directory.
5. Click the Nexora toolbar icon to open the floating panel.

No build or dependency-installation step is needed.

## Configuration

Open **Settings** from the Nexora panel to:

- Add, edit, remove, reorder, and test AI translation providers.
- Set the target language and translation display mode.
- Customize the site-translation shortcut and video-control keys.
- Enable or disable preset element-hiding rules.
- Review or clear saved element-hiding rules.

Google translation works without configuring an AI provider. AI translation requires at least one working provider.

## Development

The extension uses native JavaScript ES modules and has no runtime dependencies. Node.js is only needed to run the test suite.

Run all tests:

```bash
node --test tests/*.test.mjs
```

### Project structure

```text
.
├── _locales/          # Chinese and English extension strings
├── assets/            # Icons and logo
├── docs/              # Design and licensing documentation
├── src/
│   ├── background.js  # MV3 service worker, message routing and window controls
│   ├── content/       # Page integration and action handling
│   ├── core/          # Settings and shared logic
│   ├── features/
│   │   ├── hider/     # Element selection and hiding rules
│   │   ├── media/     # Media-resource detection
│   │   ├── translate/ # Translation engines and rendering
│   │   └── video/     # Playback speed and frame capture
│   └── ui/            # Floating panel and settings page
└── tests/             # Node.js test suite
```

### Architecture

- The background service worker handles extension messages, settings storage, context menus, keyboard commands, floating-window state, and network-level media detection.
- The content script bridges page actions to isolated feature modules. Feature modules are loaded from the extension package as needed.
- Settings are stored with `chrome.storage.local`. The floating panel's active window ID uses session storage.
- The extension requests access to HTTP and HTTPS pages for content-script injection and media-resource detection.

## Privacy

- Nexora does not operate a project-owned backend.
- Extension settings and configured API keys are stored locally in the browser.
- When AI translation is used, the selected provider receives the text submitted for translation. Google translation requests are sent to Google's translation service.
- Media detection identifies resource URLs; the current interface does not provide media downloads.
- The extension requests broad HTTP/HTTPS host access because its page-level features are designed to work across websites.

## License

Nexora is released under the [MIT License](LICENSE).

The translation engine adapts architectural ideas and prompt patterns from [Flip for X](https://github.com/alchaincyf/flip-for-x), which is MIT-licensed. See [docs/LICENSE_AUDIT.md](docs/LICENSE_AUDIT.md) for the third-party license review and attribution details.

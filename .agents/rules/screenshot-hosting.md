# Screenshots and Videos in PRs

Upload PR media to GitHub with `gh`'s `--attach` flag (`gh` 2.99 or newer). It works for images and videos on `gh pr create`, `gh pr edit`, `gh pr comment` and the matching `gh issue` commands, and it uses your GitHub login.

## Full workflow

```bash
# 1. Start the Electron app with CDP enabled (default port 9222, configurable via CDP_PORT)
cd apps/desktop && pnpm dev

# 2. Capture a screenshot of the running app
./scripts/capture-screenshot.sh /tmp/library.jpg

# 3. Reference the file in the PR body, where it should appear
gh pr view <number> --json body -q .body > /tmp/body.md
#    ![Library window](./library.jpg)
#    ![](./walkthrough.mp4)

# 4. Upload it
gh pr edit <number> --body-file /tmp/body.md --attach /tmp/library.jpg --attach /tmp/walkthrough.mp4
```

- `gh` replaces each reference with the uploaded URL. Paths are relative to the body file.
- A file the body doesn't reference is added at the end. For an image, set its alt text with `--attach '/tmp/library.jpg#Library window'`.
- Put a video reference on its own line. It becomes a player and can't have alt text.

Older PRs load their images from a Vercel Blob store, so don't delete that store.

## `scripts/capture-screenshot.sh [output-path] [--cdp-port PORT]`

Connects to the running Electron app via CDP (playwright) and saves a screenshot.

- Default output: `/tmp/gamelord-screenshot.jpg`
- Default CDP port: `9222` (reads `CDP_PORT` env var, then `--cdp-port` flag)
- Saves JPEG (quality 80), or PNG if the path ends in `.png`
- Uses `playwright` (project dev dependency)

## Storybook screenshots (component-level)

For UI component changes visible in Storybook, capture directly with Playwright:

```bash
# Storybook must be running (pnpm --filter @gamelord/ui exec storybook dev -p 6009 --ci)
node -e "
const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 400, height: 500 } });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('http://localhost:6009/iframe.html?id=<story-id>&viewMode=story');
  await page.waitForTimeout(1000);
  await page.screenshot({ path: '/tmp/component.jpg', type: 'jpeg', quality: 80 });
  await browser.close();
})();
"

# Upload
gh pr edit <number> --attach '/tmp/component.jpg#Component in dark mode'
```

Use the iframe URL (`/iframe.html?id=...&viewMode=story`) for clean captures without Storybook chrome. Find story IDs in the Storybook sidebar or derive from the story file (e.g., `components-discswapoverlay--missing-disc-with-browse`).

## App screenshots (full Electron runtime)

For changes requiring the running app (IPC, game window, full integration), use the CDP-based capture script — see "Full workflow" above.

## When to use

Follow the guidance in `pull-requests.md` for when screenshots are needed. Use this workflow whenever you need to include screenshots in a PR.

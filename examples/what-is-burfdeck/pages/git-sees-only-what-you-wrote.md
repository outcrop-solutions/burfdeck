---
type: title-body-side
---
# Git sees only what you wrote

- **The app never writes its own layout into your files.** A spilled page's extra screens exist only in the app
- **Page order lives in `deck.toml`.** Moving a page is a one-line change, with no renames
- **Exports keep themselves out of git**, in an `exports/` folder that ignores itself
- **BurfDeck never commits.** The title bar shows your branch and how many files changed

::: callout
If a commit changes a slide, somebody changed that slide.
:::

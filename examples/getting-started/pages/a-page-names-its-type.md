---
type: title-body
---
# A page names its type, and that is all

- The lines at the top of this file say `type: title-body`
- **The theme decides everything else:** fonts, sizes, colours, where each box goes
- This deck's theme has 15 page types: `title`, `section`, `title-body`, `two-columns`, `text-image`, `full-image`, `quote` and `code`, and other looks for some of them
- A page without a type gets the theme file's `default-page-type`
- **All of them are listed in the theme's file**, under `[page-types]`. More on where it lives near the end

::: callout
**Try it:** at the top of this file, change `title-body` to `title-body-dark`, then to `title-body-accent`.
:::

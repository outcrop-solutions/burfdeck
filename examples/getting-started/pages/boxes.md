# Boxes

- A page's text goes in the box that flows: here, under the title
- **`::: name`** on a line, then **`:::`** on another, puts what is between them in the layout's box of that name
- **Each layout's file names its boxes:** this one, `layouts/presentation/title-body.toml`, has `title`, `body`, `callout` and `curious`
- A box the page leaves empty is not drawn

::: callout
This sentence is in the `callout` box. **Try it:** delete this box's three lines with `dd`, then `u`.
:::

::: curious
And this line is in the `curious` box, for a pointer to read more.
:::

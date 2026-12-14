---
type: code
---
# How a project is laid out

```text
sample/                    one git repository
  layouts/                 presentation, paper, phone
    presentation/          one file per layout: its boxes
  themes/
    burfdeck/              fonts, sizes, colours
      theme.toml           [page-types] near the end
    burfdeck-brand/        builds on burfdeck: the logo
  getting-started/         this deck
    deck.toml              title, theme, pages in order
    pages/                 one markdown file per page
    images/                its pictures
    demos/first-demo/      its live demo
  my-talk/                 your next deck, beside it
```

::: notes
A project is the folder that holds layouts/ and themes/. Every deck in it is a folder beside them, with a deck.toml and a pages/ folder. The deck.toml names its theme by the theme's folder name, and lists its pages by file name, without .md, in the order they are shown. A page points at a picture from its own folder, as ../images/file.svg. A theme can build on another, as burfdeck-brand builds on burfdeck: its file then holds only what it changes, so the full list of page types is in burfdeck's theme.toml, with burfdeck-brand's two added. Keep the whole project in one git repository, fonts and pictures included, so every commit presents exactly as it was.
:::

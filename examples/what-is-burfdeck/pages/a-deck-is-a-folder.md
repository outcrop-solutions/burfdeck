---
type: code
---
# A deck is a folder

```text
lectures/
  layouts/                   presentation, paper, phone
  themes/
    personal-brand/          fonts, sizes, page types
    personal-brand-emerald/  only lecture 2's colours
  innovation-sprint-lab/
    01-intro-ai-for-software-development/
    02-github/               one lecture
      deck.toml              title, theme, 62 pages in order
      pages/                 one markdown file per page
      images/
      demos/git-workflow/    its live demo
    03-scrum/  04-planning-and-specs/  …
```

::: notes
A real repository: the one the Innovation Sprint Lab's lectures are written in, a lecture a week. Each lecture is a folder, and every lecture shares the layouts and the series' theme; a lecture's own theme only changes its colours. Fonts and pictures are in the repository too, so presenting never needs the network, and an old commit presents exactly as it was given.
:::

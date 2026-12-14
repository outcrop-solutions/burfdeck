---
type: code
---
# A demo is a file you can review

```toml
title   = "The Git workflow, for real"
network = true

[[ask]]
question = "Where is your SSH key for GitHub?"
mount    = "/root/.ssh/github_key"

[[step]]
page = "resolving-a-merge-conflict"
run  = "cat settings.toml"
note = "The markers, as on the slide: ours above, dev's below."
```

::: notes
Part of the Git lecture's own demo: 42 steps on a private GitHub repository it makes at Setup and deletes afterwards. It asks the presenter for their key once, before the lecture; each step names the slide it belongs to. It is in git with the slides, so it changes and gets reviewed with them.
:::

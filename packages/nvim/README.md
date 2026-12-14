# How do I use the burfdeck plugin in my nvim?

The plugin is nvim's half of the live loop: while a page of a deck is open, every change is sent
to the burfdeck server as you type, before you save, so the slide in the window refits as you
write. The server's warnings for the page (a title too long even at the smallest size, say) come
back and show on their lines, like any other diagnostic. The window follows your cursor: it shows
the page you are in, and outlines the screen your cursor's line is on.

## Adding it

With lazy.nvim, point it at this folder in your checkout:

```lua
{
  dir = "~/projects/burfdeck/packages/nvim",
  config = function()
    require("burfdeck").setup()
  end,
}
```

Without a plugin manager, add the folder to the runtime path and call setup:

```lua
vim.opt.runtimepath:append("~/projects/burfdeck/packages/nvim")
require("burfdeck").setup()
```

## The app's own nvim

The burfdeck app's editor panel does not run your nvim configuration. It runs nvim with
`app/init.lua` in this folder: core nvim with wrapped lines, spell checking and lists that
continue on Enter, this plugin, and the `burfdeck` colour scheme (`app/colors/`), which matches
the app. It keeps its own data and history apart from yours (`NVIM_APPNAME=burfdeck`), so it never
reads or changes your configuration. A few personal settings can go in
`~/.config/burfdeck/init.lua`, which it reads last.

It adds one key of its own. In normal mode, Ctrl W then l, → or Ctrl L gives the keyboard to the
slide beside nvim, as if the slide were nvim's window to the right. While nvim has a window of its
own on the right, the keys move to that window as usual. On the slide, Ctrl W then h or ← comes
back. In insert mode Ctrl W still deletes a word.

If you want your own plugins, keys and look, use your own nvim with this plugin, as above, beside
the app's window. The app needs nvim 0.9 or newer for the slide to follow your typing; with an
older nvim the panel says so and stays a plain editor.

## Using it

Start the server on a deck, alone or with the window:

```sh
pnpm serve examples/mcp-lecture   # the server, for nvim
pnpm app examples/mcp-lecture     # the server and the window
```

Then open any page of that deck (`examples/mcp-lecture/pages/*.md`) in nvim. A page is a `.md`
file in a folder named `pages` beside a `deck.toml`; nothing else is sent. `:BurfdeckStatus` says
whether the plugin is connected.

The plugin never writes a file; saving is yours. If the server is not running, the plugin keeps
trying while a page is open, and sends your unsaved pages when it connects. If you quit without
saving, the window goes back to what the files hold.

## Settings

`setup({ port = 7330 })` sets the server's port, which is 7330 unless you started the server
with `--port`. `BURFDECK_PORT` in the environment overrides it.

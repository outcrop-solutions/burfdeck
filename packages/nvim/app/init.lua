-- The nvim the burfdeck app runs in its editor panel: core nvim with a few writing comforts and
-- the burfdeck plugin, coloured to match the app. Not the author's own configuration: the app
-- starts nvim with this file (`-u`) and with NVIM_APPNAME=burfdeck, so it keeps its own data,
-- state and undo history, apart from any nvim configuration the author has, which it never reads
-- or changes. An author who wants their own plugins, keys and look uses their own nvim with the
-- burfdeck plugin instead, beside the app's window (packages/nvim/README.md).
--
-- Why not the author's configuration: a full one (LazyVim, say) brings a dashboard, popups, a file
-- explorer and markdown linters that crowd the panel and compete with the app, which chooses pages
-- and page types itself; it starts slowly; and someone trying burfdeck gets whatever their own
-- nvim does. This file is the same for everyone.
--
-- A few personal settings can go in ~/.config/burfdeck/init.lua, which is read last.
--
-- It must work on nvim 0.9, the oldest the app supports (Ubuntu 24.04 packages 0.9.5), so newer
-- features are only used where nvim has them.

local this = debug.getinfo(1, "S").source:sub(2)
-- nvim leaves $MYVIMRC empty when started with -u; set it, so `:echo $MYVIMRC` says which
-- configuration this nvim read.
vim.env.MYVIMRC = this

-- An older nvim (Ubuntu 22.04 packages 0.6) lacks what this file and the plugin use: say so, in
-- nvim, and stay a plain editor, rather than fail with errors the author cannot act on.
if vim.fn.has("nvim-0.9") == 0 then
  vim.api.nvim_echo({ { "burfdeck needs nvim 0.9 or newer for the slide to follow your typing; this is an older nvim. You can still edit and save.", "WarningMsg" } }, true, {})
  return
end

local here = vim.fs.dirname(this)

-- Where the burfdeck plugin is (the app says, in BURFDECK_PLUGIN), and this folder's colours.
vim.opt.runtimepath:prepend(here)
if vim.env.BURFDECK_PLUGIN ~= nil then vim.opt.runtimepath:prepend(vim.env.BURFDECK_PLUGIN) end

-- A quiet start, straight into the page.
vim.opt.shortmess:append("I")
vim.opt.termguicolors = true
vim.opt.mouse = "a"
vim.opt.number = true
vim.opt.signcolumn = "yes"
vim.opt.cursorline = true
vim.opt.laststatus = 2
vim.opt.updatetime = 300

-- Writing prose: long lines wrap at words, a wrapped bullet keeps its indent, and spelling is
-- checked. Lines are never broken by nvim itself: a page's paragraph is one line in the file.
vim.opt.wrap = true
vim.opt.linebreak = true
vim.opt.breakindent = true
vim.opt.breakindentopt = "list:-1"
vim.opt.formatlistpat = [[^\s*\%([-*+]\|\d\+[.)]\)\s\+]]
vim.opt.textwidth = 0
vim.opt.spell = true
vim.opt.spelllang = "en"
vim.opt.expandtab = true
vim.opt.shiftwidth = 2
vim.opt.tabstop = 2
vim.opt.undofile = true
vim.opt.ignorecase = true
vim.opt.smartcase = true

vim.cmd.colorscheme("burfdeck")

--- Enter in a list item starts the next item: the same bullet, or the next number. Enter on an
--- empty item ends the list instead, as in most writing tools.
local function continue_list()
  local line = vim.api.nvim_get_current_line()
  local indent, marker, rest = line:match("^(%s*)([-*+]%s+)(.*)$")
  local number
  if marker == nil then
    indent, number, rest = line:match("^(%s*)(%d+)[.)]%s+(.*)$")
    if number ~= nil then marker = (tonumber(number) + 1) .. ". " end
  end
  if marker == nil then return "<CR>" end
  if rest == "" then return "<C-u>" end
  return "<CR>" .. marker
end

vim.api.nvim_create_autocmd("FileType", {
  pattern = "markdown",
  callback = function(event)
    vim.keymap.set("i", "<CR>", continue_list, { buffer = event.buf, expr = true, desc = "Continue the list" })
    -- nvim 0.10 and later know markdown's structure; older ones keep their usual highlighting.
    pcall(vim.treesitter.start, event.buf, "markdown")
  end,
})

-- Ctrl W then l, → or Ctrl L, in normal mode, gives the keyboard to the slide beside nvim (issue
-- 157), as vim moves to the window on the right: the slide is the app's "window" to nvim's right.
-- While nvim has a window of its own there (after :vsplit), the keys keep doing what they always
-- did. Otherwise nvim writes an escape sequence to its terminal, OSC 7330 ("slide"), which shows
-- nothing; the app's terminal panel watches for it (apps/desktop/src/view/terminal.ts) and moves
-- the keyboard. A sequence through the terminal, rather than a message through the burfdeck
-- server, because the plugin is only connected while a page is open, and the keys should work in
-- deck.toml or the theme too. Insert mode is left alone, so Ctrl W there still deletes a word. On
-- the slide, Ctrl W then h or ← comes back; the app handles that itself.
local function right_or_slide()
  if vim.fn.winnr("l") ~= vim.fn.winnr() then
    vim.cmd("wincmd l")
    return
  end
  -- nvim's stderr is the terminal it draws on, also when its screen runs in a process of its own
  -- (nvim 0.10 and later), so the sequence reaches the app as if nvim had drawn it.
  vim.api.nvim_chan_send(vim.v.stderr, "\27]7330;slide\7")
end
for _, keys in ipairs({ "<C-w>l", "<C-w><Right>", "<C-w><C-l>" }) do
  vim.keymap.set("n", keys, right_or_slide, { desc = "The window to the right, or the slide" })
end

-- :BurfdeckLeave, which the app types when the author asks to open another deck (issue 60). It
-- quits nvim as :confirm qa would, asking first about any page with unsaved changes, but with exit
-- code 3: that is how the app tells "back to the start screen" from an ordinary :q, which closes
-- the app. Chosen this way, rather than closing the window from the app, because closing it would
-- end nvim at once and lose whatever was not saved. Cancel leaves everything as it was.
vim.api.nvim_create_user_command("BurfdeckLeave", function()
  local unsaved = {}
  for _, buffer in ipairs(vim.api.nvim_list_bufs()) do
    if vim.api.nvim_buf_is_loaded(buffer) and vim.bo[buffer].modified and vim.bo[buffer].buftype == "" then
      table.insert(unsaved, buffer)
    end
  end
  if #unsaved > 0 then
    local names = {}
    for _, buffer in ipairs(unsaved) do table.insert(names, vim.fn.fnamemodify(vim.api.nvim_buf_get_name(buffer), ":t")) end
    local choice = vim.fn.confirm("Save changes to " .. table.concat(names, ", ") .. " before opening another deck?", "&Save\n&Discard\n&Cancel", 3)
    if choice == 1 then
      local saved, problem = pcall(vim.cmd, "wall")
      if not saved then
        vim.notify("burfdeck: not saved, so staying: " .. tostring(problem), vim.log.levels.WARN)
        return
      end
    elseif choice ~= 2 then
      return
    end
  end
  vim.cmd("cquit 3")
end, { desc = "Quit, to open another deck in the app" })

-- The plugin: what is typed reaches the burfdeck server, and its warnings come back on their
-- lines. If it cannot start, nvim still works as an editor, and says why.
local ok, problem = pcall(function() require("burfdeck").setup() end)
if not ok then vim.notify("burfdeck: the plugin did not start: " .. tostring(problem), vim.log.levels.WARN) end

-- The author's few personal settings, if they have any.
local personal = vim.fn.stdpath("config") .. "/init.lua"
if vim.fn.filereadable(personal) == 1 and personal ~= vim.env.MYVIMRC then vim.cmd.source(personal) end

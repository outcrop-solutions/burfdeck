-- The burfdeck colour scheme: the app's dark colours (design/tokens/app/dark.json and
-- primitives.json), so nvim in the editor panel matches the panels around it. Each colour names
-- its token. Prose is what is written here, so most of the page stays in the text colour, with
-- the structure (headings, bullets, boxes, links) picked out in the accent.

vim.cmd("highlight clear")
if vim.fn.exists("syntax_on") == 1 then vim.cmd("syntax reset") end
vim.g.colors_name = "burfdeck"
vim.o.background = "dark"

local c = {
  stage = "#141114", -- bg.stage, neutral.950: the panel behind the terminal
  panel = "#201c20", -- bg.panel, neutral.850
  raised = "#2a2529", -- bg.raised, neutral.800
  border = "#3d373a", -- border.strong, neutral.700
  text = "#f6eedc", -- text.primary, neutral.50
  secondary = "#dfd5bf", -- text.secondary, neutral.200
  muted = "#a0978a", -- text.muted, neutral.400
  faint = "#5a5350", -- neutral.600
  accent = "#7c95ff", -- accent.text, cobalt.300
  accentStrong = "#2f5bff", -- accent.default, cobalt.500
  selected = "#0c1538", -- bg.selected, cobalt.950
  fits = "#6fcf9c", -- status.fits.text, green.300
  shrunk = "#f5c451", -- status.shrunk.text, amber.300
  error = "#f48a8e", -- status.error.text, red.300
}

local groups = {
  Normal = { fg = c.text, bg = c.stage },
  NormalFloat = { fg = c.text, bg = c.panel },
  FloatBorder = { fg = c.border, bg = c.panel },
  ColorColumn = { bg = c.panel },
  CursorLine = { bg = c.panel },
  CursorLineNr = { fg = c.text, bold = true },
  LineNr = { fg = c.faint },
  SignColumn = { bg = c.stage },
  VertSplit = { fg = c.raised },
  WinSeparator = { fg = c.raised },
  StatusLine = { fg = c.secondary, bg = c.panel },
  StatusLineNC = { fg = c.muted, bg = c.panel },
  Visual = { bg = c.selected },
  Search = { fg = c.stage, bg = c.shrunk },
  IncSearch = { fg = c.stage, bg = c.accent },
  CurSearch = { fg = c.stage, bg = c.accent },
  MatchParen = { fg = c.accent, bold = true },
  Pmenu = { fg = c.text, bg = c.panel },
  PmenuSel = { fg = c.text, bg = c.selected },
  PmenuSbar = { bg = c.raised },
  PmenuThumb = { bg = c.border },
  NonText = { fg = c.faint },
  Whitespace = { fg = c.faint },
  EndOfBuffer = { fg = c.stage },
  Comment = { fg = c.muted, italic = true },
  Title = { fg = c.text, bold = true },
  Directory = { fg = c.accent },
  ModeMsg = { fg = c.secondary, bold = true },
  MoreMsg = { fg = c.fits },
  Question = { fg = c.accent },
  WarningMsg = { fg = c.shrunk },
  ErrorMsg = { fg = c.error },
  SpellBad = { undercurl = true, sp = c.error },
  SpellCap = { undercurl = true, sp = c.shrunk },
  SpellRare = { undercurl = true, sp = c.accent },
  SpellLocal = { undercurl = true, sp = c.accent },
  DiagnosticError = { fg = c.error },
  DiagnosticWarn = { fg = c.shrunk },
  DiagnosticInfo = { fg = c.accent },
  DiagnosticHint = { fg = c.muted },
  DiagnosticOk = { fg = c.fits },
  DiagnosticUnderlineError = { undercurl = true, sp = c.error },
  DiagnosticUnderlineWarn = { undercurl = true, sp = c.shrunk },
  DiagnosticUnderlineInfo = { undercurl = true, sp = c.accent },
  DiagnosticUnderlineHint = { undercurl = true, sp = c.muted },
  -- Markdown, in nvim's structure names (0.10 and later) and its older syntax names.
  ["@markup.heading"] = { fg = c.text, bold = true },
  ["@markup.list"] = { fg = c.accent },
  ["@markup.link"] = { fg = c.accent },
  ["@markup.link.url"] = { fg = c.muted, underline = true },
  ["@markup.link.label"] = { fg = c.accent },
  ["@markup.strong"] = { bold = true },
  ["@markup.italic"] = { italic = true },
  ["@markup.raw"] = { fg = c.secondary, bg = c.panel },
  ["@markup.quote"] = { fg = c.secondary, italic = true },
  ["@punctuation.special"] = { fg = c.accent },
  markdownH1 = { fg = c.text, bold = true },
  markdownH2 = { fg = c.text, bold = true },
  markdownH3 = { fg = c.text, bold = true },
  markdownHeadingDelimiter = { fg = c.accent, bold = true },
  markdownListMarker = { fg = c.accent },
  markdownOrderedListMarker = { fg = c.accent },
  markdownLinkText = { fg = c.accent },
  markdownUrl = { fg = c.muted, underline = true },
  markdownCode = { fg = c.secondary, bg = c.panel },
  markdownCodeBlock = { fg = c.secondary },
  markdownBold = { bold = true },
  markdownItalic = { italic = true },
  -- The front matter and the box fences are where burfdeck's own structure is.
  yamlKey = { fg = c.accent },
  PreProc = { fg = c.accent },
  Special = { fg = c.accent },
  Statement = { fg = c.accent },
  Identifier = { fg = c.secondary },
  Constant = { fg = c.secondary },
  String = { fg = c.secondary },
  Type = { fg = c.accent },
}

for name, style in pairs(groups) do vim.api.nvim_set_hl(0, name, style) end

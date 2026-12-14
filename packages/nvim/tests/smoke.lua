-- Proves the plugin loads in a bare nvim and its setup runs. `pnpm test:nvim` runs this with
-- `nvim --headless -u NONE -l`, so none of the author's own configuration is involved, and any
-- error ends nvim with a failing exit code, which fails CI.

-- Put this package on nvim's runtime path, found from this file's own location so the test
-- works from any folder.
local here = debug.getinfo(1, "S").source:sub(2)
local package_root = vim.fn.fnamemodify(here, ":p:h:h")
vim.opt.runtimepath:prepend(package_root)

local burfdeck = require("burfdeck")
burfdeck.setup({ example = true })
assert(burfdeck.options.example == true, "setup() did not keep the options it was given")

print("burfdeck nvim smoke test: ok")

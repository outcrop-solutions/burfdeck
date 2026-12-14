-- The plugin's tests, in a bare headless nvim (`pnpm test:nvim`), against a stand-in server: a
-- WebSocket server written here in Lua that records what the plugin sends and sends what a test
-- asks it to. The real server is tested with a real nvim in packages/server/src/nvim.test.ts;
-- here, each case can be set up exactly and nothing else needs to be running.
--
-- Any failed check raises an error, which ends nvim with a failing exit code.

local here = debug.getinfo(1, "S").source:sub(2)
vim.opt.runtimepath:prepend(vim.fn.fnamemodify(here, ":p:h:h"))

-- Unsaved buffers may be left for another, as most people's nvim allows; the tests move between
-- a page with unsaved changes and another file.
vim.o.hidden = true

local uv = vim.uv
local websocket = require("burfdeck.websocket")
local burfdeck = require("burfdeck")

--- A stand-in server on `port` (0 for any free one). It answers the handshake, decodes what the
--- plugin sends (masked frames) into `received`, and sends to every connection with send().
local function stand_in(port)
  local server = { received = {}, clients = {} }
  local listener = uv.new_tcp()
  assert(listener:bind("127.0.0.1", port or 0))
  server.port = listener:getsockname().port
  listener:listen(16, function()
    local client = uv.new_tcp()
    listener:accept(client)
    table.insert(server.clients, client)
    local buffer, open = "", false
    client:read_start(function(_, chunk)
      if not chunk then return end
      buffer = buffer .. chunk
      if not open then
        local ends = buffer:find("\r\n\r\n", 1, true)
        if not ends then return end
        buffer = buffer:sub(ends + 4)
        open = true
        client:write("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: x\r\n\r\n")
      end
      while true do
        local frame, rest = websocket.decode(buffer)
        if not frame then break end
        buffer = rest
        if frame.opcode == 1 then table.insert(server.received, vim.json.decode(frame.payload)) end
      end
    end)
  end)
  function server.send(message)
    for _, client in ipairs(server.clients) do
      if not client:is_closing() then client:write(websocket.encode(1, vim.json.encode(message), false)) end
    end
  end
  function server.stop()
    for _, client in ipairs(server.clients) do
      if not client:is_closing() then client:close() end
    end
    listener:close()
  end
  --- The messages received since `from` that `match`.
  function server.matching(match, from)
    local found = {}
    for index = (from or 0) + 1, #server.received do
      if match(server.received[index]) then table.insert(found, server.received[index]) end
    end
    return found
  end
  return server
end

local function test(name, body)
  body()
  print("  ok: " .. name)
end

local function eventually(what, check, timeout)
  assert(vim.wait(timeout or 3000, check, 10), "timed out waiting for " .. what)
end

-- A deck: deck.toml, a page, and a markdown file that is not a page.
local deck = vim.fn.tempname()
vim.fn.mkdir(deck .. "/pages", "p")
vim.fn.writefile({ 'title = "Test"', 'theme = "burfdeck"', 'pages = ["first", "second"]' }, deck .. "/deck.toml")
vim.fn.writefile({ "# First", "", "- One point" }, deck .. "/pages/first.md")
vim.fn.writefile({ "# Second", "", "- A", "- B", "- C" }, deck .. "/pages/second.md")
-- Not a page: beside deck.toml, but in a folder that is not `pages`.
vim.fn.mkdir(deck .. "/drafts", "p")
vim.fn.writefile({ "# Notes" }, deck .. "/drafts/notes.md")
local page = vim.fn.fnamemodify(deck .. "/pages/first.md", ":p")
local second = vim.fn.fnamemodify(deck .. "/pages/second.md", ":p")

local server = stand_in()
burfdeck.setup({ port = server.port })

print("burfdeck nvim plugin:")

test("encodes and decodes frames of every length, masked or not", function()
  for _, length in ipairs({ 0, 5, 125, 126, 300, 65535, 70000 }) do
    local payload = string.rep("ab✓", math.ceil(length / 5)):sub(1, length)
    for _, masked in ipairs({ true, false }) do
      local frame, rest = websocket.decode(websocket.encode(1, payload, masked))
      assert(frame and frame.payload == payload and frame.fin and frame.opcode == 1 and rest == "", "round trip failed at " .. length)
    end
  end
  local whole = websocket.encode(1, string.rep("x", 300), true)
  assert(websocket.decode(whole:sub(1, 100)) == nil, "a part of a frame was decoded as a frame")
end)

test("connects when a page is opened, and sends its text as it is typed", function()
  vim.cmd.edit(page)
  local buffer = vim.api.nvim_get_current_buf()
  eventually("the connection", function() return burfdeck.status() == "connected" end)
  vim.api.nvim_buf_set_lines(buffer, 0, 1, false, { "# Typed, not saved" })
  eventually("the typed text", function()
    return #server.matching(function(message)
      return message.type == "edit" and message.file == page and message.text == "# Typed, not saved\n\n- One point\n"
    end) == 1
  end)
end)

test("sends a burst of changes once, with the last text", function()
  -- Five changes a few milliseconds apart, as a paste or a macro makes them: each one restarts
  -- the plugin's short wait, so only the last is sent.
  local buffer = vim.api.nvim_get_current_buf()
  local from = #server.received
  for i = 1, 5 do
    vim.api.nvim_buf_set_lines(buffer, 2, 3, false, { "- Point " .. i })
    vim.wait(3)
  end
  eventually("the last text", function()
    return #server.matching(function(message) return message.text and message.text:find("- Point 5", 1, true) ~= nil end, from) == 1
  end)
  vim.wait(100)
  assert(#server.matching(function(message) return message.type == "edit" end, from) == 1, "a burst was sent more than once")
end)

test("sends nothing of a markdown file that is not a page but its name, for the app's header", function()
  local from = #server.received
  vim.cmd.edit(deck .. "/drafts/notes.md")
  vim.api.nvim_buf_set_lines(0, 0, 1, false, { "# Changed notes" })
  vim.wait(200)
  local others = server.matching(function(message) return message.type ~= "buffer" end, from)
  assert(#others == 0, "something besides its name was sent for a file that is not a page")
  vim.cmd("bwipeout!")
  vim.cmd.buffer(vim.fn.bufnr(page))
end)

test("shows the server's problems on their lines, and clears them", function()
  local buffer = vim.fn.bufnr(page)
  server.send({
    type = "page", page = "first", file = page, text = "",
    fit = { problems = { { code = "title-too-long", message = "The title takes 3 lines.", line = 1 } } },
  })
  eventually("the warning", function() return #vim.diagnostic.get(buffer) == 1 end)
  local warning = vim.diagnostic.get(buffer)[1]
  assert(warning.lnum == 0 and warning.severity == vim.diagnostic.severity.WARN, "the warning is not a warning on line 1")
  assert(warning.message == "The title takes 3 lines." and warning.source == "burfdeck", "the warning says the wrong thing")
  server.send({ type = "page", page = "first", file = page, text = "", fit = { problems = {} } })
  eventually("the warning to clear", function() return #vim.diagnostic.get(buffer) == 0 end)
end)

test("shows the page's mistakes next to its fit problems", function()
  local buffer = vim.fn.bufnr(page)
  server.send({
    type = "page", page = "first", file = page, text = "",
    checks = { { code = "second-title", message = "A page has one title.", line = 3 } },
    fit = { problems = { { code = "title-too-long", message = "The title takes 3 lines.", line = 1 } } },
  })
  eventually("both warnings", function() return #vim.diagnostic.get(buffer) == 2 end)
  local lines = {}
  for _, warning in ipairs(vim.diagnostic.get(buffer)) do lines[warning.lnum] = warning.message end
  assert(lines[2] == "A page has one title." and lines[0] == "The title takes 3 lines.", "the warnings are not on their lines")
  server.send({ type = "page", page = "first", file = page, text = "", checks = {}, fit = { problems = {} } })
  eventually("the warnings to clear", function() return #vim.diagnostic.get(buffer) == 0 end)
end)

test("tells the server to go back to the file when the page is reloaded", function()
  local from = #server.received
  vim.cmd("edit!")
  eventually("the revert", function()
    return #server.matching(function(message) return message.type == "revert" and message.file == page end, from) == 1
  end)
end)

test("keeps sending what is typed after the page is reloaded", function()
  -- A reload reads the file again into the same buffer; the plugin must go on following the
  -- page, or typing after a `:e!` would silently stop reaching the slide.
  local from = #server.received
  vim.api.nvim_buf_set_lines(vim.fn.bufnr(page), 0, 1, false, { "# Typed after the reload" })
  eventually("the typed text", function()
    return #server.matching(function(message)
      return message.type == "edit" and message.text:find("# Typed after the reload", 1, true) == 1
    end, from) == 1
  end)
end)

test("keeps sending what is typed after the page changes on disk and nvim reloads it", function()
  -- An assistant saves the page while it is open in nvim, and nvim reloads it (`:checktime`, as
  -- autoread does when the editor panel gets the keyboard back). This reload comes in a different
  -- order from `:e!`'s, and once left the page followed by nobody: typing never reached the slide.
  local buffer = vim.fn.bufnr(page)
  -- Throw away the earlier tests' typing first, as nvim reloads only a page with no unsaved
  -- changes without asking; and wait for that reload's own revert, so it isn't counted below.
  local before = #server.received
  vim.cmd("edit!")
  eventually("the first revert", function()
    return #server.matching(function(message) return message.type == "revert" end, before) == 1
  end)
  local from = #server.received
  -- Longer than what is in the file now, so nvim sees the change even within the same second.
  vim.fn.writefile({ "# Changed on disk by somebody else", "", "- One point", "- And another" }, page)
  vim.cmd("checktime")
  eventually("the reload", function() return vim.api.nvim_buf_get_lines(buffer, 0, 1, false)[1] == "# Changed on disk by somebody else" end)
  eventually("the revert", function()
    return #server.matching(function(message) return message.type == "revert" and message.file == page end, from) == 1
  end)
  vim.api.nvim_buf_set_lines(buffer, 0, 1, false, { "# Typed after the change on disk" })
  eventually("the typed text", function()
    return #server.matching(function(message)
      return message.type == "edit" and message.text:find("# Typed after the change on disk", 1, true) == 1
    end, from) == 1
  end)
end)

test("sends the cursor's line when it moves to another line of a page", function()
  -- A headless nvim never fires CursorMoved on its own (it fires when nvim goes back to waiting
  -- for keys), so the test fires it after moving the cursor, as nvim would.
  local from = #server.received
  vim.api.nvim_win_set_cursor(0, { 3, 0 })
  vim.cmd("doautocmd CursorMoved")
  eventually("the cursor", function()
    return #server.matching(function(message) return message.type == "cursor" and message.file == page and message.line == 3 end, from) == 1
  end)
  -- The same line again sends nothing.
  vim.cmd("doautocmd CursorMoved")
  vim.wait(100)
  assert(#server.matching(function(message) return message.type == "cursor" end, from) == 1, "an unmoved cursor was sent again")
end)

test("sends the cursor when another page is entered", function()
  local from = #server.received
  vim.cmd.edit(second)
  vim.api.nvim_win_set_cursor(0, { 4, 0 })
  vim.cmd("doautocmd BufEnter")
  eventually("the cursor in the second page", function()
    return #server.matching(function(message) return message.type == "cursor" and message.file == second and message.line == 4 end, from) >= 1
  end)
  vim.cmd.buffer(vim.fn.bufnr(page))
end)

test("says which file it has entered, a page or any other", function()
  local from = #server.received
  local notes = vim.fn.fnamemodify(deck .. "/drafts/notes.md", ":p")
  vim.cmd.edit(notes)
  vim.cmd.buffer(vim.fn.bufnr(page))
  eventually("the other file, then the page", function()
    local entered = server.matching(function(message) return message.type == "buffer" end, from)
    return #entered >= 2 and entered[#entered - 1].file == notes and entered[#entered].file == page
  end)
end)

test("goes to a line of a page when the app asks, opening the page if another is open", function()
  vim.cmd.buffer(vim.fn.bufnr(page))
  vim.api.nvim_win_set_cursor(0, { 1, 0 })
  server.send({ type = "goto", file = second, line = 4 })
  eventually("the second page, line 4", function()
    return vim.fs.normalize(vim.api.nvim_buf_get_name(0)) == vim.fs.normalize(second) and vim.api.nvim_win_get_cursor(0)[1] == 4
  end)
  -- A line past the end goes to the last line.
  server.send({ type = "goto", file = second, line = 99 })
  eventually("the last line", function() return vim.api.nvim_win_get_cursor(0)[1] == vim.api.nvim_buf_line_count(0) end)
end)

test("reconnects after the server restarts, and sends what is still unsaved", function()
  local buffer = vim.fn.bufnr(page)
  vim.api.nvim_buf_set_lines(buffer, 0, 1, false, { "# Typed before the restart" })
  local port = server.port
  server.stop()
  eventually("the plugin to notice", function() return burfdeck.status() ~= "connected" end)
  server = stand_in(port)
  eventually("the unsaved text, sent again", function()
    return #server.matching(function(message)
      return message.type == "edit" and message.text:find("# Typed before the restart", 1, true) == 1
    end) >= 1
  end, 8000)
end)

server.stop()
vim.fn.delete(deck, "rf")
print("burfdeck nvim plugin tests: ok")

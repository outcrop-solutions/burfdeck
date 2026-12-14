-- The burfdeck plugin for nvim: the editor's half of the live loop (issue 21).
--
-- While a page of a deck is open, every change to it is sent to the burfdeck server as it is
-- typed, before it is saved, so the slide refits as the author writes (the server and the window
-- do the rest; packages/server). The server's warnings for the page, such as a title too long
-- even at the smallest size, come back and are shown on their lines with nvim's diagnostics.
--
-- A page is a .md file in a folder named `pages` next to a deck.toml. Nothing else is sent.
--
-- Changes are seen through nvim's buffer updates (nvim_buf_attach), not the TextChanged events:
-- those fire only when nvim gets back to waiting for keys, so they miss changes made by other
-- plugins and scripts, and never fire in a headless nvim. Changes are gathered for a moment
-- (15 ms) so a burst of them, from a paste or a macro, is sent once.
--
-- The plugin never writes a file; saving is the author's. If the server is not running, or
-- stops, the plugin keeps trying to connect while a page is open, and when it connects it sends
-- every page with unsaved changes, so a restarted server catches up.
--
-- The plugin also tells the server where the cursor is, whenever it moves to another line of a
-- page and whenever a page's buffer is entered, so the window shows the page and the screen being
-- edited (issue 23). Cursor moves are gathered for a moment (30 ms) too, so holding j does not
-- send a message for every line passed.
--
-- setup({ port = 7330 }) sets the server's port; BURFDECK_PORT in the environment overrides it,
-- so the app can point an nvim it starts at its own server.

-- vim.uv is nvim 0.10's name for what nvim 0.9 calls vim.loop.
local uv = vim.uv or vim.loop
local websocket = require("burfdeck.websocket")

local M = {}

M.options = {}

local namespace = vim.api.nvim_create_namespace("burfdeck")

local state = {
  socket = nil, -- the connection, while there is one
  status = "not connected",
  attached = {}, -- buffer number -> the page file it holds
  timers = {}, -- buffer number -> the timer gathering its changes
  retry = 500, -- how long to wait before the next attempt to connect, in ms
  retrying = false,
  cursor = nil, -- the page and line last sent for the cursor
  cursor_timer = nil,
}

local function port()
  return tonumber(vim.env.BURFDECK_PORT) or M.options.port or 7330
end

--- True when `file` (a full path) is a page of a deck: pages/<name>.md beside a deck.toml.
function M.is_page(file)
  if not file:match("%.md$") then return false end
  local folder = vim.fs.dirname(file)
  if vim.fs.basename(folder) ~= "pages" then return false end
  return uv.fs_stat(vim.fs.dirname(folder) .. "/deck.toml") ~= nil
end

--- The buffer's text as it would be written to its file, so a saved page and the text sent for
--- it match exactly and the server can tell a save from a change.
local function text_of(buffer)
  local text = table.concat(vim.api.nvim_buf_get_lines(buffer, 0, -1, false), "\n")
  if vim.bo[buffer].eol or vim.bo[buffer].fixeol then text = text .. "\n" end
  return text
end

local function send(message)
  return state.socket ~= nil and state.socket.send(vim.json.encode(message))
end

--- Sends where the cursor is, if it is in a page and on another line than last sent, or always
--- when `force` is true (entering a buffer, or connecting).
local function send_cursor(force)
  local buffer = vim.api.nvim_get_current_buf()
  local file = state.attached[buffer]
  if file == nil then return end
  local line = vim.api.nvim_win_get_cursor(0)[1]
  if not force and state.cursor ~= nil and state.cursor.file == file and state.cursor.line == line then return end
  if send({ type = "cursor", file = file, line = line }) then state.cursor = { file = file, line = line } end
end

--- Tells the server which file is in the current window, a page or any other (the deck file, the
--- theme, a layout), so the app's editor header names it. Only when already connected: opening a
--- file that is not a page never starts a connection.
local function send_buffer()
  local buffer = vim.api.nvim_get_current_buf()
  local name = vim.api.nvim_buf_get_name(buffer)
  if name == "" or vim.bo[buffer].buftype ~= "" then return end
  send({ type = "buffer", file = vim.fn.fnamemodify(name, ":p") })
end

--- Sends the cursor a moment after it stops moving.
local function cursor_moved(force)
  if state.cursor_timer == nil then state.cursor_timer = uv.new_timer() end
  state.cursor_timer:stop()
  state.cursor_timer:start(M.options.cursor_delay or 30, 0, vim.schedule_wrap(function()
    send_cursor(force)
  end))
end

--- Sends the text of every page with unsaved changes: after connecting, so a server that has
--- just started (or restarted) has what the author has typed.
local function send_unsaved()
  for buffer, file in pairs(state.attached) do
    if vim.api.nvim_buf_is_valid(buffer) and vim.bo[buffer].modified then
      send({ type = "edit", file = file, text = text_of(buffer) })
    end
  end
end

--- Shows a page's problems from the server as warnings on their lines, replacing the last ones:
--- the page's mistakes (`checks`: a box its layout lacks, a second title) and how it fits
--- (`fit.problems`: a title too long even at the smallest size).
local function show_problems(message)
  local problems = {}
  for _, problem in ipairs(message.checks or {}) do table.insert(problems, problem) end
  for _, problem in ipairs(message.fit.problems or {}) do table.insert(problems, problem) end
  for buffer, file in pairs(state.attached) do
    if file == message.file and vim.api.nvim_buf_is_valid(buffer) then
      local diagnostics = {}
      for _, problem in ipairs(problems) do
        table.insert(diagnostics, {
          lnum = math.max(problem.line - 1, 0),
          col = 0,
          severity = vim.diagnostic.severity.WARN,
          message = problem.message,
          source = "burfdeck",
          code = problem.code,
        })
      end
      vim.diagnostic.set(namespace, buffer, diagnostics)
    end
  end
end

--- Takes the cursor to `line` of `file`, opening the file if another is open: the author clicked
--- a problem in the app's fit report. A page with unsaved changes stays as it is, in the
--- background, as nvim keeps any buffer it leaves.
local function go_to(file, line)
  local ok, problem = pcall(function()
    if vim.fs.normalize(vim.api.nvim_buf_get_name(0)) ~= vim.fs.normalize(file) then vim.cmd.edit(vim.fn.fnameescape(file)) end
    local last = vim.api.nvim_buf_line_count(0)
    vim.api.nvim_win_set_cursor(0, { math.max(1, math.min(line, last)), 0 })
    vim.cmd("normal! zz")
  end)
  if not ok then vim.notify("burfdeck: could not go to " .. file .. ":" .. line .. ": " .. tostring(problem), vim.log.levels.WARN) end
end

local function on_message(text)
  local ok, message = pcall(vim.json.decode, text)
  if not ok or type(message) ~= "table" then return end
  if message.type == "page" and type(message.fit) == "table" then
    show_problems(message)
  elseif message.type == "goto" and type(message.file) == "string" and type(message.line) == "number" then
    go_to(message.file, message.line)
  end
end

local connect

local function retry_later()
  if state.retrying or next(state.attached) == nil then return end
  state.retrying = true
  vim.defer_fn(function()
    state.retrying = false
    connect()
  end, state.retry)
  state.retry = math.min(state.retry * 2, 5000)
end

connect = function()
  if state.socket ~= nil or next(state.attached) == nil then return end
  state.status = "connecting"
  state.socket = websocket.connect("127.0.0.1", port(), {
    on_open = vim.schedule_wrap(function()
      state.status = "connected"
      state.retry = 500
      send_unsaved()
      send_buffer()
      send_cursor(true)
    end),
    on_message = vim.schedule_wrap(on_message),
    on_close = vim.schedule_wrap(function(reason)
      state.socket = nil
      state.status = "not connected (" .. tostring(reason) .. ")"
      retry_later()
    end),
  })
end

--- Starts following `buffer` if it holds a page: sending its changes, and showing its problems.
local function attach(buffer)
  if state.attached[buffer] or not vim.api.nvim_buf_is_loaded(buffer) then return end
  local name = vim.api.nvim_buf_get_name(buffer)
  if name == "" then return end
  local file = vim.fn.fnamemodify(name, ":p")
  if not M.is_page(file) then return end
  state.attached[buffer] = file

  local function changed()
    local timer = state.timers[buffer]
    if timer == nil then
      timer = uv.new_timer()
      state.timers[buffer] = timer
    end
    timer:stop()
    timer:start(M.options.delay or 15, 0, vim.schedule_wrap(function()
      if state.attached[buffer] == nil or not vim.api.nvim_buf_is_valid(buffer) then return end
      if not send({ type = "edit", file = file, text = text_of(buffer) }) then connect() end
    end))
  end

  --- Stops a send that is waiting, of text the buffer no longer holds.
  local function cancel_send(close)
    local timer = state.timers[buffer]
    if timer == nil then return end
    timer:stop()
    if close then
      timer:close()
      state.timers[buffer] = nil
    end
  end

  --- The buffer holds what is in the file again, so any unsaved changes the server was showing
  --- are gone: it goes back to the file. If they were saved first, this changes nothing.
  local function revert()
    vim.schedule(function()
      send({ type = "revert", file = file })
    end)
  end

  vim.api.nvim_buf_attach(buffer, false, {
    on_lines = changed,
    -- Read again from disk: `:e!`, or nvim noticing the file changed (`:checktime`, or autoread
    -- when the editor panel gets the keyboard back, which is what happens when an assistant
    -- saves a page the author has open). Giving this callback keeps the watch in place across
    -- the reload, so the page goes on reaching the slide.
    --
    -- Without it, nvim ended the watch on every reload, and the plugin relied on BufReadPost to
    -- start a new one. That works for `:e!`, which ends the watch before BufReadPost, but a
    -- reload after a change on disk runs BufReadPost first: it found the page still marked as
    -- watched and skipped it, then the watch ended, and typing on the page silently stopped
    -- reaching the slide until the page was closed and opened again (#198).
    on_reload = function()
      cancel_send(false)
      revert()
    end,
    -- The buffer is unloaded, or the plugin's watch is gone for another reason. Forget the page,
    -- so that it is watched afresh if it is opened again.
    on_detach = function()
      state.attached[buffer] = nil
      cancel_send(true)
      revert()
    end,
  })
  connect()
end

--- The connection's state, for :BurfdeckStatus and the tests.
function M.status()
  return state.status
end

function M.setup(opts)
  M.options = opts or {}
  local group = vim.api.nvim_create_augroup("burfdeck", { clear = true })
  vim.api.nvim_create_autocmd({ "BufReadPost", "BufNewFile", "BufFilePost" }, {
    group = group,
    pattern = "*.md",
    callback = function(event)
      attach(event.buf)
    end,
  })
  vim.api.nvim_create_autocmd({ "CursorMoved", "CursorMovedI" }, {
    group = group,
    callback = function()
      cursor_moved(false)
    end,
  })
  vim.api.nvim_create_autocmd("BufEnter", {
    group = group,
    callback = function()
      send_buffer()
      cursor_moved(true)
    end,
  })
  vim.api.nvim_create_autocmd("VimLeavePre", {
    group = group,
    callback = function()
      if state.socket ~= nil then state.socket.close() end
    end,
  })
  vim.api.nvim_create_user_command("BurfdeckStatus", function()
    vim.notify("burfdeck: " .. M.status() .. " (port " .. port() .. ")")
  end, { force = true })
  for _, buffer in ipairs(vim.api.nvim_list_bufs()) do
    attach(buffer)
  end
end

return M

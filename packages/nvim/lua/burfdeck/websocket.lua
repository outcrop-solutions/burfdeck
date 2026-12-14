-- A small WebSocket client, enough to talk to the burfdeck server on this computer.
--
-- nvim has no WebSocket of its own. The other way to reach the server would be a helper program
-- (Node, say) that nvim starts, but its path breaks as soon as the plugin is installed anywhere
-- but this repository, so the plugin speaks the protocol itself, over nvim's own TCP (libuv).
--
-- It does only what the server needs (RFC 6455): the opening handshake, text messages in either
-- direction (split across frames or not), ping and pong, and closing. A client must mask what it
-- sends; the server never masks. The handshake's answer key is not checked: the server is on
-- this computer, and the plugin talks to nothing else.

local uv = vim.uv or vim.loop
local bit = require("bit")

local M = {}

local TEXT, CLOSE, PING, PONG, CONTINUATION = 0x1, 0x8, 0x9, 0xA, 0x0

--- XORs `payload` with the four bytes of `mask`, as WebSocket masking does.
local function apply_mask(payload, mask)
  local out = {}
  for i = 1, #payload do
    out[i] = string.char(bit.bxor(payload:byte(i), mask[(i - 1) % 4 + 1]))
  end
  return table.concat(out)
end

--- One frame, ready to write. `masked` is true for what a client sends.
function M.encode(opcode, payload, masked)
  local length = #payload
  local mask_bit = masked and 0x80 or 0
  local head = { string.char(0x80 + opcode) }
  if length < 126 then
    head[2] = string.char(mask_bit + length)
  elseif length < 65536 then
    head[2] = string.char(mask_bit + 126, bit.rshift(length, 8), bit.band(length, 0xff))
  else
    -- Eight bytes of length; the top four are always 0 for anything this plugin sends.
    head[2] = string.char(
      mask_bit + 127, 0, 0, 0, 0,
      bit.band(bit.rshift(length, 24), 0xff), bit.band(bit.rshift(length, 16), 0xff),
      bit.band(bit.rshift(length, 8), 0xff), bit.band(length, 0xff)
    )
  end
  if not masked then return table.concat(head) .. payload end
  local key = uv.random(4)
  local mask = { key:byte(1, 4) }
  return table.concat(head) .. key .. apply_mask(payload, mask)
end

--- The first whole frame in `data`, and what follows it; nil when `data` holds less than a frame.
function M.decode(data)
  if #data < 2 then return nil end
  local first, second = data:byte(1, 2)
  local frame = { fin = bit.band(first, 0x80) ~= 0, opcode = bit.band(first, 0x0f) }
  local length = bit.band(second, 0x7f)
  local at = 3
  if length == 126 then
    if #data < 4 then return nil end
    local high, low = data:byte(3, 4)
    length, at = high * 256 + low, 5
  elseif length == 127 then
    if #data < 10 then return nil end
    length = 0
    for i = 3, 10 do length = length * 256 + data:byte(i) end
    at = 11
  end
  local mask
  if bit.band(second, 0x80) ~= 0 then
    if #data < at + 3 then return nil end
    mask = { data:byte(at, at + 3) }
    at = at + 4
  end
  if #data < at + length - 1 then return nil end
  frame.payload = data:sub(at, at + length - 1)
  if mask then frame.payload = apply_mask(frame.payload, mask) end
  return frame, data:sub(at + length)
end

--- Connects to ws://host:port/. `handlers` has on_open(), on_message(text) and on_close(reason),
--- all called from libuv's callbacks (so wrap them in vim.schedule_wrap to use most of nvim's API).
--- Returns the connection: `open` is true once the handshake is done; send(text) and close().
function M.connect(host, port, handlers)
  local tcp = uv.new_tcp()
  local connection = { open = false, closed = false }
  local received = ""
  local parts = {}

  local function finish(reason)
    if connection.closed then return end
    connection.closed, connection.open = true, false
    if not tcp:is_closing() then tcp:close() end
    handlers.on_close(reason)
  end

  function connection.send(text)
    if not connection.open then return false end
    tcp:write(M.encode(TEXT, text, true))
    return true
  end

  function connection.close()
    if connection.open then tcp:write(M.encode(CLOSE, "", true)) end
    finish("closed by nvim")
  end

  local function handle(frame)
    if frame.opcode == TEXT or frame.opcode == CONTINUATION then
      table.insert(parts, frame.payload)
      if frame.fin then
        local text = table.concat(parts)
        parts = {}
        handlers.on_message(text)
      end
    elseif frame.opcode == PING then
      tcp:write(M.encode(PONG, frame.payload, true))
    elseif frame.opcode == CLOSE then
      finish("closed by the server")
    end
  end

  tcp:connect(host, port, function(error)
    if error then return finish(error) end
    local key = vim.base64.encode(uv.random(16))
    tcp:write(table.concat({
      "GET / HTTP/1.1",
      "Host: " .. host .. ":" .. port,
      "Upgrade: websocket",
      "Connection: Upgrade",
      "Sec-WebSocket-Key: " .. key,
      "Sec-WebSocket-Version: 13",
      "", "",
    }, "\r\n"))
    tcp:read_start(function(read_error, chunk)
      if read_error or not chunk then return finish(read_error or "closed by the server") end
      received = received .. chunk
      if not connection.open then
        local ends = received:find("\r\n\r\n", 1, true)
        if not ends then return end
        local status = received:match("^[^\r\n]*")
        received = received:sub(ends + 4)
        if not status:match("^HTTP/1%.1 101") then return finish("refused: " .. status) end
        connection.open = true
        handlers.on_open()
      end
      while not connection.closed do
        local frame, rest = M.decode(received)
        if not frame then break end
        received = rest
        handle(frame)
      end
    end)
  end)

  return connection
end

return M

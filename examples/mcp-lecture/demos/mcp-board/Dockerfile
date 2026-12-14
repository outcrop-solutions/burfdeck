# The lecture's demo: a small MCP server over a made-up board (server.py), and `mcp`, which sends it
# one request as an AI app would. Python's own library only, so the image needs nothing else, and
# the demo runs with no network.
FROM python:3.12-slim
WORKDIR /demo
COPY server.py board.json ./
COPY mcp /usr/local/bin/mcp
RUN chmod +x /usr/local/bin/mcp

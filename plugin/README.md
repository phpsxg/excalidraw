# OpenLabs plugin

```sh
claude plugin marketplace add phpsxg/excalidraw
claude plugin install openlabs-board@openlabs-builder
```

The repository revision containing these files must first be pushed to the marketplace's default branch. This change is currently local; the commands cannot install unpublished local work.

Codex:

```sh
codex mcp add board --url https://YOUR-DEPLOYMENT/api/mcp --bearer-token-env-var BOARD_KEY
```

Set BOARD_KEY privately in your local environment to the server MCP_KEY, then ask for board_read with boardId main.

Kimi (`~/.kimi-code/mcp.json`):

```json
{
  "mcpServers": {
    "board": {
      "url": "https://YOUR-DEPLOYMENT/api/mcp",
      "bearerTokenEnvVar": "BOARD_KEY"
    }
  }
}
```

Plugin configuration follows [Claude's manifest reference](https://code.claude.com/docs/en/plugins-reference): userConfig belongs in plugin.json, and .mcp.json references those values.

Install this repository as a Claude plugin marketplace, then select `openlabs-board`. Configure the remote `/api/mcp` HTTPS URL and the sensitive `mcp_key` input. The key is your server's `MCP_KEY`, never the OpenLabs sandbox token. The userConfig convention is supported by clients that collect plugin settings; clients without it should configure the remote HTTP MCP server with an Authorization bearer header in their local private configuration. Do not commit credentials.

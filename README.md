<p align="center">
  <img src="src-tauri/icons/128x128.png" width="88" alt="Quarry logo" />
</p>

<h1 align="center">Quarry</h1>

<p align="center">
  <b>Browse, query, and edit data in one desktop app.</b><br/>
  MySQL · MariaDB · PostgreSQL · SQL Server · MongoDB · Redis (standalone and cluster)
</p>

<p align="center">
  <a href="https://github.com/sbluemin/quarry/releases/latest"><b>Download for macOS and Windows</b></a> ·
  <a href="#quick-start">Quick start</a> ·
  <a href="#connect-an-ai-assistant">MCP</a> ·
  <a href="docs/guide.ko.md">User guide (Korean)</a>
</p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/modern-dark-console.png" />
  <img src="docs/modern-light-console.png" width="100%" alt="Quarry showing a MySQL query and its results alongside the database explorer" />
</picture>

## Quick start

Quarry runs on **macOS 13+** (Apple silicon) and **Windows 11** (x64 or ARM64). The interface is currently in Korean.

Starting with v0.5.0, Quarry checks GitHub for stable releases. Open **Settings → Check for updates** (환경 설정 → 업데이트 확인) to install a signed update or turn off automatic checks.

1. **Connect.** Press `⌘N` on macOS or `Ctrl+N` on Windows. Test and save your connection. New connections are read-only by default.
2. **Filter a SQL table.** Open a table, press `⌘L` or `Ctrl+L`, type a condition like `status = 'paid'`, and press Enter.
3. **Run the query.** Open the console from the table to keep your filters, sort order, and page limits. Edit with autocomplete and syntax highlighting, then press `⌘Enter` or `Ctrl+Enter`.
4. **Review an edit.** On a writable connection, select a cell in the table and press `F2`. Press `⌘Enter` or `Ctrl+Enter` to compare changes before saving.

Group connections into [sections](docs/source-sections.png) and pin the same database in multiple sections. Press `⌥Enter` or `Alt+Enter` in a filter to compare results in a new tab. Jump to a row with `⌘G` or `Ctrl+G`. Export selected cells, chart totals, or all matching rows to CSV or JSON.

## Connect an AI assistant

Open **MCP** in the sidebar and follow the setup steps for Codex, VS Code, or another MCP client. Ask your assistant to list databases, inspect schemas, or run queries.

To let a local assistant drive the running window, enable [quarry_use](docs/mcp.md#실행-중인-창-제어) in the MCP guide for this session. Press Esc to interrupt.

For a second device on the same private IPv4 subnet, select **다른 기기** in the MCP guide. [Streamable HTTP over HTTPS](docs/mcp.md#같은-네트워크의-다른-기기) is off by default. Each start creates a new certificate and bearer token.

The client can access **all saved connections** and receives unmasked results. It can change data and schemas on writable connections.

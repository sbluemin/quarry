<p align="center">
  <img src="src-tauri/icons/128x128.png" width="88" alt="Quarry logo" />
</p>

<h1 align="center">Quarry</h1>

<p align="center">
  <b>Browse, query, and edit data in one desktop app.</b><br/>
  MySQL · MariaDB · SQL Server · MongoDB · Redis (standalone and cluster)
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

1. **Connect.** Press `⌘N` on macOS or `Ctrl+N` on Windows. Test and save your connection. New connections are read-only by default.
2. **Filter a SQL table.** Open a table, press `⌘L` or `Ctrl+L`, type a condition like `status = 'paid'`, and press Enter.
3. **Run the query.** Open the console from the table to keep your filters, sort order, and page limits. Edit with autocomplete and syntax highlighting, then press `⌘Enter` or `Ctrl+Enter`.

Browse SQL results in separate tabs. View a grid, JSON, or a chart, then export selected rows, the current page, or all matching rows to CSV or JSON.

## Connect an AI assistant

Open **MCP** in the sidebar and follow the setup steps for Codex, VS Code, or another MCP client. Ask your assistant to list databases, inspect schemas, or run queries.

The client can access **all saved connections** and receives unmasked results. It can change data and schemas on writable connections.

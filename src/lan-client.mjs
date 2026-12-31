// Node.js 26 · npm install @modelcontextprotocol/client@2.5.0
import {
  Client,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";

const token = process.env.QUARRY_TOKEN;
if (!token) throw new Error("QUARRY_TOKEN을 설정하세요.");
const client = new Client({ name: "quarry-check", version: "1.0.0" });
try {
  await client.connect(
    new StreamableHTTPClientTransport(new URL("QUARRY_URL"), {
      requestInit: { headers: { Authorization: "Bearer " + token } },
    }),
  );
  console.log((await client.listTools()).tools.map((tool) => tool.name));
  const result = await client.callTool({
    name: "list_databases",
    arguments: { offline: true },
  });
  if (result.isError) throw new Error(result.content[0].text);
  console.log("연결 수", JSON.parse(result.content[0].text).connections.length);
} finally {
  await client.close();
}

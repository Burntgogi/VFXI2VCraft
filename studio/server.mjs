import http from "node:http";
import path from "node:path";
import { readFile, readdir } from "node:fs/promises";
export async function startStudioServer({ rootDir = process.cwd(), port = 4173 } = {}) {
  const server = http.createServer(async (req, res) => {
    try {
      let p = new URL(req.url, "http://localhost").pathname;
      if (p === "/effects") {
        const list = [];
        for (const id of await readdir(path.join(rootDir, "effects"))) {
          if (!/^[a-z0-9_]+$/.test(id)) continue;
          const dir = path.join(rootDir, "effects", id);
          if (!(await readdir(dir).catch(() => [])).includes("brief.json")) continue;
          list.push({
            ...JSON.parse(await readFile(path.join(dir, "brief.json"))),
          });
        }
        res.setHeader("Content-Type", "application/json");
        return res.end(JSON.stringify(list));
      }
      if (p === "/") p = "/studio/index.html";
      if (
        !/^\/(studio|three|core|effects|node_modules\/three\/build)\/[\w/-]+(?:\.\w+)*\.(html|mjs|js|png|json)$/.test(
          p,
        )
      )
        throw Error();
      const data = await readFile(path.join(rootDir, p));
      res.setHeader(
        "Content-Type",
        { ".html": "text/html", ".json": "application/json", ".png": "image/png" }[path.extname(p)] ??
          "text/javascript",
      );
      res.end(data);
    } catch {
      res.writeHead(404).end();
    }
  });
  await new Promise((resolve, reject) => server.once("error", reject).listen(port, "127.0.0.1", resolve));
  return {
    url: "http://127.0.0.1:" + server.address().port + "/",
    close: () =>
      new Promise((resolve) => {
        server.close(resolve);
        server.closeAllConnections();
      }),
  };
}
